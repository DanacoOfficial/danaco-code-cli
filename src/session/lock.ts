// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session-lock (sektor session Danaco Code).
// Odpowiedzialność: moduł zapewnia wyłączność otwarcia pojedynczej sesji przez plik blokady o
//   ograniczonych prawach dostępu, zakładany atomowo przez dowiązanie pliku tymczasowego. Rekord
//   blokady wskazuje komputer stabilnym identyfikatorem niezależnym od nazwy hosta; nazwa hosta
//   pozostaje polem informacyjnym. Blokada założona na tym samym komputerze przez proces
//   nieistniejący jest rozpoznawana jako martwa i może zostać przejęta. Blokada innego komputera
//   jest oceniana ostrożnie według wieku. Rekordy sprzed wprowadzenia identyfikatora komputera są
//   nadal odczytywane. Moduł udostępnia także komunikat odmowy otwarcia oraz jego rozpoznanie w
//   strumieniu błędów innego procesu.
// Zależności: funkcje systemu plików, nazwa komputera i operacje na ścieżkach ze standardowej
//   biblioteki środowiska uruchomieniowego, identyfikator komputera z modułu machine-id oraz typ
//   błędu dziedziny z sektora współdzielonego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { linkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { DanacoError } from "../shared/index.ts";
import { machineId } from "./machine-id.ts";

/** Nazwa pliku blokady zakładanego w katalogu sesji. */
const LOCK_FILE = "session.lock";
/** Kod błędu dziedziny zgłaszanego przy próbie otwarcia sesji zajętej przez inny żywy proces. */
const LOCKED_CODE = "ERR_SESSION_LOCKED";
const LOCKED_PATTERN = /^Error: Session (\S+) is open in process (\d+)\.$/m;

/** Wiek blokady innego komputera, po przekroczeniu którego uznaje się ją za nieaktualną (24 godziny). */
const FOREIGN_LOCK_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Zawartość pliku blokady: identyfikator procesu, znacznik czasu otwarcia, nazwa komputera
 * (pole informacyjne), identyfikator sesji oraz identyfikator komputera. Rekordy zapisane przed
 * wprowadzeniem identyfikatora komputera nie zawierają ostatniego pola.
 */
interface LockRecord {
  readonly pid: number;
  readonly startedAt: string;
  readonly hostname: string;
  readonly sessionId: string;
  readonly machineId?: string;
}

/**
 * Otoczenie oceny blokady: identyfikator bieżącego komputera, nazwa hosta, zegar, sprawdzenie
 * istnienia procesu i graniczny wiek blokady innego komputera. Pola pominięte przyjmują wartości
 * rzeczywiste; pozostałe służą do deterministycznych testów.
 */
interface LockContext {
  readonly machineId?: string;
  readonly hostname?: string;
  readonly now?: () => number;
  readonly alive?: (pid: number) => boolean;
  readonly foreignMaxAgeMs?: number;
}

/** Rozstrzygnięcie oceny blokady: trzymana przez żywy proces albo nieaktualna i możliwa do przejęcia. */
type LockVerdict = "held" | "stale";

/** Rozpoznana odmowa otwarcia sesji: identyfikator sesji oraz identyfikator procesu, który sesję trzyma. */
interface LockRefusal {
  readonly sessionId: string;
  readonly pid: number;
}

/**
 * Składa komunikat odmowy otwarcia sesji zajętej przez inny proces.
 *
 * @param sessionId Identyfikator sesji, której dotyczy odmowa.
 * @param pid Identyfikator procesu trzymającego sesję.
 * @returns Tekst komunikatu odmowy w formacie rozpoznawanym przez funkcję rozpoznającą odmowę.
 */
function lockedMessage(sessionId: string, pid: number): string {
  return `Error: Session ${sessionId} is open in process ${pid}.`;
}

/**
 * Rozpoznaje odmowę otwarcia sesji w strumieniu błędów innego procesu Code CLI.
 *
 * @param text Tekst strumienia błędów do przeszukania.
 * @returns Rozpoznana odmowa z identyfikatorem sesji i procesu albo wartość `undefined`, gdy tekst
 *   nie zawiera komunikatu odmowy.
 */
function lockRefusal(text: string): LockRefusal | undefined {
  const match = LOCKED_PATTERN.exec(text);
  return match ? { sessionId: match[1] as string, pid: Number(match[2]) } : undefined;
}

/**
 * Sprawdza, czy proces o podanym identyfikatorze nadal działa.
 *
 * @param pid Identyfikator sprawdzanego procesu.
 * @returns Wartość logiczna prawda, gdy proces istnieje; brak uprawnień do procesu także jest
 *   traktowany jako jego istnienie.
 */
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (failure) {
    return (failure as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Odczytuje i weryfikuje zawartość pliku blokady.
 *
 * @param path Ścieżka pliku blokady.
 * @returns Kompletny rekord blokady albo wartość `undefined`, gdy pliku nie da się odczytać lub jego
 *   zawartość nie zawiera wszystkich wymaganych pól.
 */
function readRecord(path: string): LockRecord | undefined {
  let raw: Partial<LockRecord>;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as Partial<LockRecord>;
  } catch {
    return undefined;
  }
  const complete =
    typeof raw.pid === "number" && typeof raw.startedAt === "string" && typeof raw.hostname === "string" && typeof raw.sessionId === "string";
  if (!complete) return undefined;
  const base = { pid: raw.pid as number, startedAt: raw.startedAt as string, hostname: raw.hostname as string, sessionId: raw.sessionId as string };
  return typeof raw.machineId === "string" && raw.machineId !== "" ? { ...base, machineId: raw.machineId } : base;
}

/**
 * Ocenia blokadę założoną przez inny komputer wyłącznie według jej wieku.
 *
 * @param record Rekord blokady.
 * @param context Otoczenie oceny.
 * @returns Rozstrzygnięcie `stale`, gdy blokada jest starsza niż graniczny wiek albo gdy znacznik
 *   czasu jest nieczytelny; w pozostałych przypadkach `held`.
 */
function assessByAge(record: LockRecord, context: LockContext): LockVerdict {
  const started = Date.parse(record.startedAt);
  if (Number.isNaN(started)) return "stale";
  const now = (context.now ?? Date.now)();
  return now - started > (context.foreignMaxAgeMs ?? FOREIGN_LOCK_MAX_AGE_MS) ? "stale" : "held";
}

/**
 * Ocenia, czy blokada nadal chroni sesję.
 *
 * Ten sam identyfikator komputera i nieistniejący proces oznaczają blokadę martwą. Inny identyfikator
 * komputera oznacza ostrożną ocenę według wieku. Rekord bez identyfikatora komputera (starszy
 * format) jest porównywany po nazwie hosta: zgodna nazwa daje ocenę po procesie, niezgodna ocenę
 * według wieku.
 *
 * @param record Rekord blokady.
 * @param context Otoczenie oceny.
 * @returns Rozstrzygnięcie `held` albo `stale`.
 */
function assessLock(record: LockRecord, context: LockContext = {}): LockVerdict {
  const alive = context.alive ?? processAlive;
  const sameMachine =
    record.machineId === undefined ? record.hostname === (context.hostname ?? hostname()) : record.machineId === (context.machineId ?? machineId());
  if (!sameMachine) return assessByAge(record, context);
  return alive(record.pid) ? "held" : "stale";
}

/**
 * Zwraca rekord aktualnej blokady sesji, jeżeli należy ona do żywego procesu bieżącego komputera.
 *
 * Blokada martwa, blokada innego komputera starsza niż graniczny wiek oraz plik nieczytelny są
 * traktowane jako brak aktualnej blokady. Ocenę opisuje funkcja oceniająca blokadę.
 *
 * @param dir Katalog sesji zawierający plik blokady.
 * @param context Otoczenie oceny; domyślnie wartości rzeczywiste.
 * @returns Rekord aktualnej blokady albo wartość `undefined`, gdy aktualnej blokady nie ma.
 */
function lockHolder(dir: string, context: LockContext = {}): LockRecord | undefined {
  const record = readRecord(join(dir, LOCK_FILE));
  if (record === undefined) return undefined;
  return assessLock(record, context) === "held" ? record : undefined;
}

/**
 * Zakłada plik blokady atomowo przez dowiązanie pliku tymczasowego pod ścieżkę docelową.
 *
 * Dowiązanie zapewnia niepodzielność założenia blokady: operacja albo tworzy plik docelowy w całości,
 * albo kończy się niepowodzeniem, gdy plik już istnieje. Plik tymczasowy jest usuwany niezależnie od
 * wyniku.
 *
 * @param path Docelowa ścieżka pliku blokady.
 * @param record Rekord blokady zapisywany do pliku.
 * @returns Wartość logiczna prawda, gdy blokada została założona; fałsz, gdy plik blokady już istnieje.
 */
function place(path: string, record: LockRecord): boolean {
  const temporary = `${path}.${record.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  try {
    linkSync(temporary, path);
    return true;
  } catch (failure) {
    if ((failure as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw failure;
  } finally {
    rmSync(temporary, { force: true });
  }
}

/**
 * Blokada pojedynczej sesji utrzymywana w obrębie bieżącego procesu.
 *
 * Obiekt pamięta plik blokady założony metodą zakładającą blokadę i zwalnia wyłącznie ten plik, pod
 * warunkiem że nadal należy do tego obiektu. Dzięki temu zwolnienie nie usuwa blokady przejętej w
 * międzyczasie przez inny proces.
 */
class SessionLock {
  #path: string | undefined;
  #record: LockRecord | undefined;
  readonly #context: LockContext;

  /**
   * @param context Otoczenie oceny blokady; domyślnie wartości rzeczywiste bieżącego procesu.
   */
  constructor(context: LockContext = {}) {
    this.#context = context;
  }

  /**
   * Zakłada blokadę sesji w katalogu sesji.
   *
   * Gdy istnieje blokada aktualna, otwarcie jest odrzucane. Blokada nieaktualna jest usuwana, po czym
   * podejmowana jest ponowna próba założenia.
   *
   * @param dir Katalog sesji, w którym zakładany jest plik blokady.
   * @param sessionId Identyfikator blokowanej sesji.
   * @throws Błąd dziedziny o kodzie blokady, gdy sesja jest już otwarta w innym żywym procesie.
   */
  acquire(dir: string, sessionId: string): void {
    const path = join(dir, LOCK_FILE);
    const own = this.#context.machineId ?? machineId();
    const record: LockRecord = {
      pid: process.pid,
      startedAt: new Date((this.#context.now ?? Date.now)()).toISOString(),
      hostname: this.#context.hostname ?? hostname(),
      sessionId,
      machineId: own,
    };
    if (!place(path, record)) {
      const holder = lockHolder(dir, { ...this.#context, machineId: own });
      if (holder !== undefined) throw new DanacoError(LOCKED_CODE, lockedMessage(sessionId, holder.pid));
      rmSync(path, { force: true });
      if (!place(path, record)) throw new DanacoError(LOCKED_CODE, lockedMessage(sessionId, readRecord(path)?.pid ?? 0));
    }
    this.#path = path;
    this.#record = record;
  }

  /**
   * Zwalnia blokadę założoną przez ten obiekt, usuwając plik blokady wyłącznie wtedy, gdy nadal
   * odpowiada on rekordowi zapisanemu przez ten obiekt. Wywołanie bez wcześniejszego założenia
   * blokady nie wywołuje żadnego skutku.
   */
  release(): void {
    const path = this.#path;
    const own = this.#record;
    this.#path = undefined;
    this.#record = undefined;
    if (path === undefined || own === undefined) return;
    const current = readRecord(path);
    if (current?.pid === own.pid && current.startedAt === own.startedAt) rmSync(path, { force: true });
  }
}

export { FOREIGN_LOCK_MAX_AGE_MS, LOCK_FILE, LOCKED_CODE, SessionLock, assessLock, lockHolder, lockRefusal, lockedMessage };
export type { LockContext, LockRecord, LockRefusal, LockVerdict };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
