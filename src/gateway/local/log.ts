// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/log (sektor bramy Danaco Code).
// Odpowiedzialność: moduł prowadzi dziennik żądań oraz dziennik limitów kont w formacie kolejnych
//   wierszy JSON. Wpisy nie zawierają treści żądań ani odpowiedzi, tokenów kont ani poświadczeń
//   sesji, a plik dziennika jest otwierany przy każdym wpisie, aby umożliwić zewnętrzną rotację bez
//   sygnałów do procesu.
// Zależności: procedury systemu plików oraz procedury składania ścieżek środowiska wykonawczego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { chmodSync, closeSync, fstatSync, openSync, readdirSync, statSync, unlinkSync, writeSync, constants } from "node:fs";
import { basename, dirname, join } from "node:path";

const LOG_MODE = 0o640;
const ACCOUNT_PATTERN = /\baccount-\d+\b/g;

/** Czas UTC z dokładnością do sekundy w formacie ISO 8601 bez milisekund, jak w dziennikach bramy. */
function isoTime(momentSeconds?: number): string {
  const date = momentSeconds === undefined ? new Date() : new Date(momentSeconds * 1000);
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * Zdarzenia dla dziennika systemowego nie ujawniają numerów kont, bo dziennik systemowy czytają
 * osoby bez dostępu do katalogu kont.
 */
function systemEvent(text: string, sink: (line: string) => void = (line) => process.stderr.write(line + "\n")): void {
  sink(text.replace(ACCOUNT_PATTERN, "model account"));
}

/**
 * Plik jest otwierany przy każdym wpisie, dzięki czemu narzędzie rotacji dzienników może go
 * przenieść bez sygnałów do procesu. Błąd zapisu nie przerywa obsługi żądania.
 */
function appendLine(path: string, record: Record<string, unknown>): void {
  const line = JSON.stringify(record) + "\n";
  let fd: number;
  try {
    fd = openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT, LOG_MODE);
  } catch (error) {
    systemEvent(`log unavailable: file=${basename(path)}, error=${(error as Error).name}`);
    return;
  }
  try {
    if ((fstatSync(fd).mode & 0o777) !== LOG_MODE) chmodSync(path, LOG_MODE);
    writeSync(fd, line);
  } catch (error) {
    systemEvent(`log write failed: file=${basename(path)}, error=${(error as Error).name}`);
  } finally {
    closeSync(fd);
  }
}

const REQUEST_FIELDS = [
  "time",
  "uid",
  "client",
  "profile",
  "scope",
  "unit",
  "credential",
  "role",
  "session",
  "parent_session",
  "account",
  "model",
  "method",
  "path",
  "status",
  "duration_ms",
  "input_tokens",
  "output_tokens",
  "cache_read_input_tokens",
  "cache_creation_input_tokens",
] as const;

/** Zestaw pól pojedynczego wpisu dziennika żądań; wszystkie pola są opcjonalne. */
type RequestFields = Partial<Record<(typeof REQUEST_FIELDS)[number], string | number | null>>;

/**
 * Dziennik żądań utrwalany w pliku w formacie kolejnych wierszy JSON. Każdy wpis jest dopisywany na
 * końcu pliku, a przeterminowane pliki dziennika są usuwane w ramach okresowego porządkowania.
 */
class RequestLog {
  readonly path: string;
  readonly #retentionDays: number;
  #lastCleanup = 0;

  /**
   * Tworzy dziennik żądań utrwalany pod wskazaną ścieżką.
   *
   * @param path Ścieżka pliku dziennika żądań.
   * @param retentionDays Liczba dni, przez którą zachowywane są przeniesione pliki dziennika.
   */
  constructor(path: string, retentionDays = 30) {
    this.path = path;
    this.#retentionDays = retentionDays;
  }

  /** Klientem wiersza jest jednostka, a gdy jej brak, profil, a gdy i jego brak, `uid:<UID>`. */
  static clientName(fields: RequestFields): string | null {
    if (fields.client) return String(fields.client);
    if (fields.unit || fields.profile) return String(fields.unit || fields.profile);
    return fields.uid !== undefined && fields.uid !== null ? `uid:${fields.uid}` : null;
  }

  /** Ścieżka jest zapisywana bez parametrów zapytania i obcięta do 200 znaków. */
  write(fields: RequestFields, nowSeconds?: number): void {
    const record: Record<string, unknown> = {};
    for (const key of REQUEST_FIELDS) record[key] = fields[key] ?? null;
    record["client"] = RequestLog.clientName(fields);
    record["time"] = record["time"] || isoTime(nowSeconds);
    if (typeof record["path"] === "string") record["path"] = (record["path"].split("?", 1)[0] ?? "").slice(0, 200);
    appendLine(this.path, record);
    this.cleanup(nowSeconds);
  }

  /** Katalog jest przeglądany najwyżej raz na godzinę, z wyjątkiem wywołania z `force`. */
  cleanup(nowSeconds: number = Date.now() / 1000, force = false): string[] {
    if (!force && nowSeconds - this.#lastCleanup < 3600) return [];
    this.#lastCleanup = nowSeconds;
    const limit = nowSeconds - this.#retentionDays * 86400;
    const directory = dirname(this.path);
    const bases = [basename(this.path), "limits.log"];
    let names: string[];
    try {
      names = readdirSync(directory);
    } catch {
      return [];
    }
    const removed: string[] = [];
    for (const name of names) {
      const rotated = bases.some((base) => name !== base && name.startsWith(base) && "-.".includes(name.charAt(base.length)));
      if (!rotated) continue;
      try {
        const info = statSync(join(directory, name), { throwIfNoEntry: false });
        if (info?.isFile() && info.mtimeMs / 1000 < limit) {
          unlinkSync(join(directory, name));
          removed.push(name);
        }
      } catch {
        continue;
      }
    }
    return removed;
  }
}

const LIMIT_FIELDS = ["time", "event", "account", "model", "window", "reset", "until", "reason"] as const;

/** Zestaw pól pojedynczego wpisu dziennika limitów kont; wszystkie pola są opcjonalne. */
type LimitFields = Partial<Record<(typeof LIMIT_FIELDS)[number], string | number | null>>;

/**
 * Dziennik limitów kont utrwalany w pliku w formacie kolejnych wierszy JSON. Każdy wpis jest
 * dopisywany na końcu pliku, a terminy wyrażone w sekundach epoki są zapisywane jako czas
 * uniwersalny.
 */
class LimitsLog {
  readonly path: string;

  /**
   * Tworzy dziennik limitów kont utrwalany pod wskazaną ścieżką.
   *
   * @param path Ścieżka pliku dziennika limitów kont.
   */
  constructor(path: string) {
    this.path = path;
  }

  /** Terminy `reset` i `until` podane w sekundach epoki są zapisywane jako czas UTC. */
  write(fields: LimitFields, nowSeconds?: number): void {
    const record: Record<string, unknown> = {};
    for (const key of LIMIT_FIELDS) record[key] = fields[key] ?? null;
    record["time"] = record["time"] || isoTime(nowSeconds);
    for (const key of ["reset", "until"] as const) {
      const value = record[key];
      if (typeof value === "number" && Number.isFinite(value)) record[key] = isoTime(value);
    }
    appendLine(this.path, record);
  }
}

export { LimitsLog, RequestLog, appendLine, isoTime, systemEvent };
export type { LimitFields, RequestFields };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
