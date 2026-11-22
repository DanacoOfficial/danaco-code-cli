// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: seal (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł chroni integralność plików stanu Operatora w obrębie sesji. Utrzymuje kopie
//   wzorcowe uwierzytelnione kodem opartym na kluczu losowanym w pamięci procesu, wykrywa zmiany
//   wprowadzone poza uprawnionym kodem, przywraca ostatnią wersję zapieczętowaną, prowadzi dziennik
//   zdarzeń pieczęci oraz rozstrzyga, który proces pełni rolę posiadacza pieczęci sesji.
// Zależności: moduł `node:crypto`, moduł `node:fs`, zegar systemowy i kontrakt zegara, klasa błędu i
//   typ dostępu do sesji z modułu kontraktu oraz znacznik startu procesu z modułu usług.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { systemClock } from "./clock.ts";
import type { Clock } from "./clock.ts";
import { ToolError } from "./contract.ts";
import type { SessionAccess } from "./contract.ts";
import { processStamp } from "./service.ts";

/** Obszar katalogu sesji z kopiami wzorcowymi, dziennikiem pieczęci i treściami odrzuconymi. */
const SEAL_AREA = "seal";
const HOLDER_FILE = "holder.json";
const JOURNAL_FILE = "journal.jsonl";
const REJECTED_DIRECTORY = "rejected";
const MASTER_SUFFIX = ".master";
const KEY_BYTES = 32;
const VIOLATIONS_KEPT = 100;
const ELECTION_TRIES = 3;

/** Przyczyna zdarzenia pieczęci; `adopted` jest przyjęciem stanu bez kopii wzorcowej i nie jest naruszeniem. */
type SealReason = "modified" | "removed" | "created" | "restart_mismatch" | "master_unreadable" | "adopted";

/** Zdarzenie pieczęci: plik zmieniony poza uprawnionym kodem albo stan przyjęty po starcie procesu. */
interface SealViolation {
  /** Ścieżka względem `$DANACO_SESSION/native`. */
  file: string;
  path: string;
  reason: SealReason;
  at: number;
  /** Czy stan przywrócono z ostatniej wersji zapieczętowanej. */
  restored: boolean;
  /** Plik z odrzuconą treścią albo `null`, gdy pliku nie było. */
  rejectedPath: string | null;
  /** `true` oznacza naruszenie zgłaszane Operatorowi; `false` wpis informacyjny dziennika. */
  escalate: boolean;
  text: string;
}

/** Odbiorca zdarzeń pieczęci wywoływany dla każdego wykrytego zdarzenia. */
type SealListener = (violation: SealViolation) => void;

/** Stan pieczęci: rola procesu, numer procesu posiadacza, lista plików objętych pieczęcią oraz liczba naruszeń. */
interface SealStatus {
  /** `holder` pieczętuje stan; `guest` jest procesem obok działającego posiadacza pieczęci i stanu nie zmienia. */
  mode: "holder" | "guest";
  holderPid: number;
  files: string[];
  violations: number;
}

/** Plik stanu Operatora z pieczęcią: odczyt weryfikuje, zapis pieczętuje. */
interface SealedFile {
  readonly file: string;
  readonly path: string;
  /** Treść zweryfikowana albo `null`, gdy pliku nie ma; treść o niezgodnej pieczęci jest odrzucana i zastępowana wersją zapieczętowaną. */
  read(): string | null;
  write(text: string): string;
  /** Uprawnione odłożenie pliku obok pod nazwą z przyrostkiem; stan zapieczętowany staje się pusty. */
  retire(suffix: string): string | null;
}

/** Opcje pieczęci: zegar oraz żądanie przejęcia roli posiadacza przez proces Code CLI. */
interface SealOptions {
  clock?: Clock;
  /** `true` wyłącznie dla procesu Code CLI: przejmuje pieczęć sesji bez względu na zapis posiadacza w katalogu sesji. */
  claim?: boolean;
}

interface Sealed {
  present: boolean;
  content: string;
  mac: Buffer;
}

interface Master {
  present: boolean;
  content: string;
}

const REASON_TEXT: Record<SealReason, string> = {
  modified: "plik zmieniono poza uprawnionym kodem",
  removed: "plik usunięto poza uprawnionym kodem",
  created: "plik utworzono poza uprawnionym kodem",
  restart_mismatch: "plik różni się od kopii wzorcowej po starcie procesu",
  master_unreadable: "kopia wzorcowa jest nieczytelna po starcie procesu",
  adopted: "stan bez kopii wzorcowej przyjęto i zapieczętowano",
};

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function flatName(file: string): string {
  return file.replace(/[^A-Za-z0-9._-]/g, "__");
}

/** Kopia wzorcowa z pliku; `undefined` oznacza plik nieczytelny, `null` brak pliku. */
function parseMaster(text: string | null, file: string): Master | null | undefined {
  if (text === null) return null;
  try {
    const row = JSON.parse(text) as Record<string, unknown>;
    if (row["version"] !== 1 || row["file"] !== file || typeof row["present"] !== "boolean" || typeof row["content"] !== "string") return undefined;
    return { present: row["present"], content: row["content"] };
  } catch {
    return undefined;
  }
}

function sameState(master: Master, disk: string | null): boolean {
  return master.present ? disk === master.content : disk === null;
}

function mismatchReason(sealed: Sealed, disk: string | null): SealReason {
  if (disk === null) return "removed";
  return sealed.present ? "modified" : "created";
}

/**
 * Pieczęć integralności stanu Operatora jednej sesji. Klucz jest losowany w pamięci procesu i nigdy nie trafia
 * na dysk ani do środowiska procesów potomnych; kopia wzorcowa każdego pliku istnieje w pamięci i w pliku obszaru `seal`.
 */
class SealAuthority {
  readonly #session: SessionAccess;
  readonly #clock: Clock;
  readonly #key: Buffer = randomBytes(KEY_BYTES);
  readonly #records = new Map<string, Sealed>();
  readonly #files = new Map<string, SealedFile>();
  readonly #listeners = new Set<SealListener>();
  readonly #backlog: SealViolation[] = [];
  readonly #violations: SealViolation[] = [];
  #mode: "holder" | "guest" = "holder";
  #holderPid: number = process.pid;
  #rejected = 0;

  constructor(session: SessionAccess, options: SealOptions = {}) {
    this.#session = session;
    this.#clock = options.clock ?? systemClock;
    session.area(SEAL_AREA);
    mkdirSync(session.path(SEAL_AREA, REJECTED_DIRECTORY), { recursive: true, mode: 0o700 });
    this.#elect(options.claim === true);
  }

  /** Zwraca rolę procesu wobec pieczęci sesji: posiadacz pieczęci albo proces towarzyszący. */
  get mode(): "holder" | "guest" {
    return this.#mode;
  }

  /** Zwraca bieżący stan pieczęci: rolę, numer procesu posiadacza, listę plików oraz liczbę naruszeń. */
  status(): SealStatus {
    return { mode: this.#mode, holderPid: this.#holderPid, files: [...this.#records.keys()], violations: this.#violations.filter((item) => item.escalate).length };
  }

  /** Ostatnie zdarzenia pieczęci tego procesu, od najstarszego. */
  violations(): SealViolation[] {
    return [...this.#violations];
  }

  /** Przejęcie pieczęci przez proces Code CLI; stan odczytany wcześniej jako gość jest weryfikowany przy następnym odczycie. */
  claim(): void {
    this.#elect(true);
  }

  /** Odbiorca zdarzeń pieczęci; zdarzenia sprzed podłączenia są doręczane od razu. Zwraca funkcję odłączenia. */
  onViolation(listener: SealListener): () => void {
    this.#listeners.add(listener);
    for (const violation of this.#backlog.splice(0)) listener(violation);
    return () => void this.#listeners.delete(listener);
  }

  /** Plik stanu pod pieczęcią; `file` jest ścieżką względem `$DANACO_SESSION/native`. */
  file(file: string): SealedFile {
    const known = this.#files.get(file);
    if (known !== undefined) return known;
    const path = this.#session.path(file);
    const sealed: SealedFile = { file, path, read: () => this.#read(file, path), write: (text) => this.#write(file, text), retire: (suffix) => this.#retire(file, path, suffix) };
    this.#files.set(file, sealed);
    return sealed;
  }

  /** Zwalnia zapis posiadacza przy zamknięciu procesu; stan w pamięci pozostaje ważny. */
  release(): void {
    if (this.#mode !== "holder") return;
    const holder = this.#holder();
    if (holder?.pid === process.pid) rmSync(this.#session.path(SEAL_AREA, HOLDER_FILE), { force: true });
  }

  #holder(): { pid: number; stamp: string } | null {
    try {
      const row = JSON.parse(readFileSync(this.#session.path(SEAL_AREA, HOLDER_FILE), "utf8")) as Record<string, unknown>;
      return typeof row["pid"] === "number" && typeof row["stamp"] === "string" ? { pid: row["pid"], stamp: row["stamp"] } : null;
    } catch {
      return null;
    }
  }

  /** Inny żyjący proces, który pieczętuje stan tej sesji, albo `null`. */
  #foreign(): number | null {
    const holder = this.#holder();
    if (holder === null || holder.pid === process.pid) return null;
    const stamp = processStamp(holder.pid);
    return stamp !== "" && stamp === holder.stamp ? holder.pid : null;
  }

  #become(foreign: number | null): void {
    this.#mode = foreign === null ? "holder" : "guest";
    this.#holderPid = foreign ?? process.pid;
  }

  /** Ustala posiadacza pieczęci: proces Code CLI przejmuje ją zawsze, inny proces tylko bez żyjącego posiadacza. */
  #elect(claim: boolean): void {
    const path = this.#session.path(SEAL_AREA, HOLDER_FILE);
    const own = JSON.stringify({ pid: process.pid, stamp: processStamp(process.pid), at: this.#clock.now() }) + "\n";
    if (claim) {
      this.#session.write(SEAL_AREA + "/" + HOLDER_FILE, own);
      return this.#become(null);
    }
    for (let attempt = 0; attempt < ELECTION_TRIES; attempt += 1) {
      const foreign = this.#foreign();
      if (foreign !== null) return this.#become(foreign);
      if (this.#holder()?.pid === process.pid) return this.#become(null);
      rmSync(path, { force: true });
      try {
        writeFileSync(path, own, { mode: 0o600, flag: "wx" });
      } catch {
        /* Zapis posiadacza założył w tej chwili inny proces; ocena jest ponawiana. */
      }
    }
    this.#become(this.#foreign());
  }

  #mac(file: string, present: boolean, content: string): Buffer {
    return createHmac("sha256", this.#key).update(file + "\0" + (present ? "1" : "0") + "\0" + content, "utf8").digest();
  }

  #masterFile(file: string): string {
    return SEAL_AREA + "/" + flatName(file) + MASTER_SUFFIX;
  }

  /** Zapisuje kopię wzorcową z kodem uwierzytelniającym i zapamiętuje stan zapieczętowany. */
  #seal(file: string, content: string | null): Sealed {
    const present = content !== null;
    const sealed: Sealed = { present, content: content ?? "", mac: this.#mac(file, present, content ?? "") };
    this.#session.write(this.#masterFile(file), JSON.stringify({ version: 1, file, present, content: sealed.content, mac: sealed.mac.toString("hex"), sealed_at: this.#clock.now() }) + "\n");
    this.#records.set(file, sealed);
    return sealed;
  }

  #matches(file: string, sealed: Sealed, disk: string | null): boolean {
    if (disk === null) return !sealed.present;
    return sealed.present && timingSafeEqual(this.#mac(file, true, disk), sealed.mac);
  }

  #quarantine(file: string, disk: string | null): string | null {
    if (disk === null) return null;
    this.#rejected += 1;
    return this.#session.write(SEAL_AREA + "/" + REJECTED_DIRECTORY + "/" + flatName(file) + "-" + this.#clock.now() + "-" + this.#rejected + ".txt", disk);
  }

  /** Przywraca wersję zapieczętowaną; wpis podstawiony w miejsce pliku (także dowiązanie) jest najpierw usuwany. */
  #restore(file: string, path: string, sealed: Sealed): void {
    rmSync(path, { force: true, recursive: true });
    if (sealed.present) this.#session.write(file, sealed.content);
  }

  #report(file: string, path: string, reason: SealReason, restored: boolean, rejectedPath: string | null): void {
    const escalate = reason !== "adopted";
    const text = "Pieczęć stanu Operatora: " + REASON_TEXT[reason] + ": " + path + (restored ? "; przywrócono ostatnią wersję zapieczętowaną" : "") + (rejectedPath === null ? "" : "; odrzucona treść: " + rejectedPath) + ".";
    const violation: SealViolation = { file, path, reason, at: this.#clock.now(), restored, rejectedPath, escalate, text };
    this.#violations.push(violation);
    if (this.#violations.length > VIOLATIONS_KEPT) this.#violations.shift();
    appendFileSync(this.#session.path(SEAL_AREA, JOURNAL_FILE), JSON.stringify({ at: violation.at, pid: process.pid, file, reason, restored, rejected: rejectedPath }) + "\n", { mode: 0o600 });
    if (this.#listeners.size === 0) this.#backlog.push(violation);
    else for (const listener of this.#listeners) listener(violation);
  }

  /** Pierwszy odczyt po starcie procesu: weryfikacja pliku z kopią wzorcową i ponowne zapieczętowanie nowym kluczem. */
  #adopt(file: string, path: string): Sealed {
    const disk = readText(path);
    const master = parseMaster(readText(this.#session.path(this.#masterFile(file))), file);
    if (master === undefined || master === null) {
      const sealed = this.#seal(file, disk);
      if (master === undefined) this.#report(file, path, "master_unreadable", false, null);
      else if (disk !== null) this.#report(file, path, "adopted", false, null);
      return sealed;
    }
    if (sameState(master, disk)) return this.#seal(file, disk);
    const rejectedPath = this.#quarantine(file, disk);
    const sealed = this.#seal(file, master.present ? master.content : null);
    this.#restore(file, path, sealed);
    this.#report(file, path, "restart_mismatch", true, rejectedPath);
    return sealed;
  }

  #read(file: string, path: string): string | null {
    if (this.#mode === "guest") return readText(path);
    const sealed = this.#records.get(file) ?? this.#adopt(file, path);
    const current = readText(path);
    if (this.#matches(file, sealed, current)) return current;
    const rejectedPath = this.#quarantine(file, current);
    this.#seal(file, sealed.present ? sealed.content : null);
    this.#restore(file, path, sealed);
    this.#report(file, path, mismatchReason(sealed, current), true, rejectedPath);
    return sealed.present ? sealed.content : null;
  }

  #requireHolder(): void {
    if (this.#mode === "holder") return;
    throw new ToolError("seal_foreign", "Stan Operatora tej sesji pieczętuje działający proces Code CLI (PID " + this.#holderPid + "); zmiana z innego procesu byłaby odrzucona.", "Wykonaj polecenie w Code CLI albo po zakończeniu jego procesu.");
  }

  #write(file: string, text: string): string {
    this.#requireHolder();
    this.#seal(file, text);
    return this.#session.write(file, text);
  }

  #retire(file: string, path: string, suffix: string): string | null {
    this.#requireHolder();
    const aside = readText(path) === null ? null : path + suffix;
    this.#seal(file, null);
    if (aside !== null) renameSync(path, aside);
    return aside;
  }
}

/** Pieczęcie według katalogu sesji; jedna na sesję w procesie. */
const authorities = new Map<string, SealAuthority>();

/** Pieczęć stanu Operatora sesji; kolejne wywołania w procesie zwracają tę samą pieczęć. */
function sealAuthority(session: SessionAccess, options: SealOptions = {}): SealAuthority {
  const known = authorities.get(session.dir);
  if (known !== undefined) {
    if (options.claim === true) known.claim();
    return known;
  }
  const created = new SealAuthority(session, options);
  authorities.set(session.dir, created);
  return created;
}

/** Plik stanu Operatora pod pieczęcią sesji. */
function sealedFile(session: SessionAccess, file: string): SealedFile {
  return sealAuthority(session).file(file);
}

/** Usuwa pieczęć z pamięci procesu jak po jego zakończeniu: następne użycie losuje nowy klucz i weryfikuje stan z kopią wzorcową. */
function forgetSeal(sessionDir: string): void {
  authorities.delete(sessionDir);
}

export { SEAL_AREA, SealAuthority, sealAuthority, sealedFile, forgetSeal };
export type { SealReason, SealViolation, SealListener, SealStatus, SealedFile, SealOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
