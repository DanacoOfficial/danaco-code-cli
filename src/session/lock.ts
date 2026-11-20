// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: session-lock (sektor session Danaco Code).
// Odpowiedzialność: moduł zapewnia wyłączność otwarcia pojedynczej sesji przez plik blokady o
//   ograniczonych prawach dostępu, zakładany atomowo przez dowiązanie pliku tymczasowego. Blokada
//   pozostawiona przez proces zakończony lub założona na innym komputerze jest rozpoznawana jako
//   nieaktualna i może zostać zastąpiona. Moduł udostępnia także komunikat odmowy otwarcia oraz jego
//   rozpoznanie w strumieniu błędów innego procesu.
// Zależności: funkcje systemu plików, nazwa komputera i operacje na ścieżkach ze standardowej
//   biblioteki środowiska uruchomieniowego oraz typ błędu dziedziny z sektora współdzielonego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { linkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { DanacoError } from "../shared/index.ts";

/** Nazwa pliku blokady zakładanego w katalogu sesji. */
const LOCK_FILE = "session.lock";
/** Kod błędu dziedziny zgłaszanego przy próbie otwarcia sesji zajętej przez inny żywy proces. */
const LOCKED_CODE = "ERR_SESSION_LOCKED";
const LOCKED_PATTERN = /^Error: Session (\S+) is open in process (\d+)\.$/m;

/** Zawartość pliku blokady: identyfikator procesu, znacznik czasu otwarcia, nazwa komputera i identyfikator sesji. */
interface LockRecord {
  readonly pid: number;
  readonly startedAt: string;
  readonly hostname: string;
  readonly sessionId: string;
}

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
  return complete ? (raw as LockRecord) : undefined;
}

/**
 * Zwraca rekord aktualnej blokady sesji, jeżeli należy ona do żywego procesu bieżącego komputera.
 *
 * Blokada pozostawiona przez proces zakończony, blokada założona na innym komputerze oraz plik
 * nieczytelny są traktowane jako brak aktualnej blokady.
 *
 * @param dir Katalog sesji zawierający plik blokady.
 * @returns Rekord aktualnej blokady albo wartość `undefined`, gdy aktualnej blokady nie ma.
 */
function lockHolder(dir: string): LockRecord | undefined {
  const record = readRecord(join(dir, LOCK_FILE));
  if (record === undefined || record.hostname !== hostname()) return undefined;
  return processAlive(record.pid) ? record : undefined;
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
    const record: LockRecord = { pid: process.pid, startedAt: new Date().toISOString(), hostname: hostname(), sessionId };
    if (!place(path, record)) {
      const holder = lockHolder(dir);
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

export { LOCK_FILE, LOCKED_CODE, SessionLock, lockHolder, lockRefusal, lockedMessage };
export type { LockRecord, LockRefusal };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
