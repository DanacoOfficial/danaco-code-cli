// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/ledger (sektor bramy Danaco Code).
// Odpowiedzialność: moduł prowadzi trwały licznik zużycia tokenów w rozbiciu na konto, model oraz
//   dzień kalendarzowy w strefie czasu uniwersalnego, utrwalając stan w pliku o formacie zgodnym z
//   licznikiem bramy, aby rozliczenia pochodzące z obu źródeł można było łączyć.
// Zależności: procedury systemu plików środowiska wykonawczego, procedura łączenia ścieżek, typ
//   zużycia z sektora SDK oraz procedura normalizacji zużycia z sektora pamięci podręcznej.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Usage } from "../../sdk/types.ts";
import { normalizeUsage } from "../../cache/usage.ts";

const FILE_NAME = "usage-ledger.json";
const VERSION = 1;
const RETENTION_DAYS = 400;
/** Nazwy pól zużycia tokenów rozliczanych w księdze. */
const USAGE_FIELDS = ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"] as const;
/** Nazwy liczników księgi: liczba żądań, liczba żądań o modelu nieznanym oraz pola zużycia. */
const COUNTERS = ["requests", "unknown_requests", ...USAGE_FIELDS] as const;
const UNKNOWN_MODEL = "-";

type Counter = (typeof COUNTERS)[number];
type Row = Record<Counter, number>;
type Days = Record<string, Record<string, Record<string, Row>>>;

/**
 * Wyznacza klucz dnia jako część kalendarzową znacznika czasu w standardzie ISO 8601 (rok, miesiąc
 * oraz dzień) w strefie czasu uniwersalnego dla podanej chwili.
 *
 * @param momentSeconds Chwila wyrażona w sekundach liczonych od epoki uniksowej.
 * @returns Klucz dnia obejmujący rok, miesiąc oraz dzień.
 */
function dayKey(momentSeconds: number): string {
  return new Date(momentSeconds * 1000).toISOString().slice(0, 10);
}

function emptyRow(): Row {
  return Object.fromEntries(COUNTERS.map((counter) => [counter, 0])) as Row;
}

function countable(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/**
 * Zużycie bez żadnego licznika będącego nieujemną liczbą całkowitą jest nieznane. Pozostałe
 * przechodzi przez wspólną normalizację sektora cache: wadliwe pola liczą się jako zero, a zapis
 * cache bez pola zbiorczego jest sumą koszyków 5m i 1h.
 */
function countedUsage(usage: Readonly<Record<string, unknown>> | null | undefined): Partial<Record<Counter, number>> {
  if (!USAGE_FIELDS.some((field) => countable(usage?.[field]))) return {};
  const normalized = normalizeUsage(usage as unknown as Usage);
  return {
    input_tokens: normalized.inputTokens,
    output_tokens: normalized.outputTokens,
    cache_read_input_tokens: normalized.cacheReadTokens,
    cache_creation_input_tokens: normalized.cacheCreationTokens,
  };
}

/**
 * Żądanie bez danych o zużyciu zwiększa `requests` i `unknown_requests`, ale nie pola tokenów.
 * Plik nieczytelny albo innej wersji zostaje odłożony jako `.bad`, a licznik startuje od zera,
 * żeby zapis nie zniszczył poprzedniego stanu. Zapis jest atomowy z prawami 0600.
 */
class UsageLedger {
  readonly file: string;
  readonly #clock: () => number;
  readonly #retentionDays: number;
  #days: Days = {};
  #dirty = false;

  /**
   * Tworzy licznik zużycia utrwalany w pliku w katalogu stanu. Źródło czasu oraz liczba dni
   * przechowywania mają wartości domyślne i mogą zostać podstawione, co jest wykorzystywane w testach.
   *
   * @param stateDirectory Katalog, w którym utrwalany jest plik licznika.
   * @param clock Źródło czasu zwracające bieżącą chwilę w sekundach od epoki uniksowej.
   * @param retentionDays Liczba dni, przez którą zachowywane są wpisy dzienne.
   */
  constructor(stateDirectory: string, clock: () => number = () => Date.now() / 1000, retentionDays = RETENTION_DAYS) {
    this.file = join(stateDirectory, FILE_NAME);
    this.#clock = clock;
    this.#retentionDays = retentionDays;
  }

  /**
   * Wczytuje stan licznika z pliku, pomijając wpisy o nieprawidłowej strukturze. Brak pliku jest
   * traktowany jako stan pusty, a plik nieczytelny albo niezgodnej wersji zostaje odłożony z
   * rozszerzeniem `.bad`, aby bieżący zapis nie nadpisał wcześniejszego stanu.
   *
   * @returns Liczba wczytanych dni.
   * @remarks Procedura może przenieść wadliwy plik stanu na ścieżkę zapasową.
   */
  load(): number {
    let data: unknown;
    try {
      data = JSON.parse(readFileSync(this.file, "utf8")) as unknown;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
      this.#setAside();
      return 0;
    }
    const record = data as { version?: unknown; days?: unknown } | null;
    if (!record || record.version !== VERSION || typeof record.days !== "object" || record.days === null) {
      this.#setAside();
      return 0;
    }
    const clean: Days = {};
    for (const [day, accounts] of Object.entries(record.days as Record<string, unknown>)) {
      if (typeof accounts !== "object" || accounts === null) continue;
      for (const [account, models] of Object.entries(accounts as Record<string, unknown>)) {
        if (typeof models !== "object" || models === null) continue;
        for (const [model, row] of Object.entries(models as Record<string, unknown>)) {
          if (typeof row !== "object" || row === null) continue;
          const target = ((clean[day] ??= {})[account] ??= {})[model] ??= emptyRow();
          for (const counter of COUNTERS) {
            const value = (row as Record<string, unknown>)[counter];
            if (countable(value)) target[counter] = value;
          }
        }
      }
    }
    this.#days = clean;
    return Object.keys(clean).length;
  }

  #setAside(): void {
    try {
      renameSync(this.file, this.file + ".bad");
    } catch {
      return;
    }
  }

  /** Żądanie bez konta nie jest liczone; zwracane jest zużycie, które trafiło do licznika. */
  record(account: string | null | undefined, usage: Readonly<Record<string, unknown>> | null | undefined, model?: string | null): Partial<Record<Counter, number>> {
    const counted = countedUsage(usage);
    if (!account) return counted;
    const row = ((this.#days[dayKey(this.#clock())] ??= {})[account] ??= {})[model || UNKNOWN_MODEL] ??= emptyRow();
    row.requests += 1;
    const fields = Object.entries(counted) as Array<[Counter, number]>;
    if (fields.length === 0) row.unknown_requests += 1;
    for (const [field, value] of fields) row[field] += value;
    this.#dirty = true;
    return counted;
  }

  /** Prefiks `prefix` obejmujący rok i miesiąc daje sumy miesiąca, a z dniem — sumy dnia. */
  totalsByModel(prefix: string): Record<string, Record<string, Row>> {
    const result: Record<string, Record<string, Row>> = {};
    for (const [day, accounts] of Object.entries(this.#days)) {
      if (!day.startsWith(prefix)) continue;
      for (const [account, models] of Object.entries(accounts))
        for (const [model, row] of Object.entries(models)) {
          const target = ((result[account] ??= {})[model] ??= emptyRow());
          for (const counter of COUNTERS) target[counter] += row[counter];
        }
    }
    return result;
  }

  /**
   * Oblicza sumy zużycia dla każdego konta w okresie wyznaczonym przedrostkiem klucza dnia, łącząc
   * liczniki wszystkich modeli danego konta.
   *
   * @param prefix Przedrostek klucza dnia; przedrostek roku i miesiąca daje sumy miesiąca, a pełny
   *   klucz dnia sumy pojedynczego dnia.
   * @returns Mapa kont na połączone sumy liczników zużycia.
   */
  totals(prefix: string): Record<string, Row> {
    const result: Record<string, Row> = {};
    for (const [account, models] of Object.entries(this.totalsByModel(prefix))) {
      const target = (result[account] ??= emptyRow());
      for (const row of Object.values(models)) for (const counter of COUNTERS) target[counter] += row[counter];
    }
    return result;
  }

  /**
   * Zwraca klucz bieżącego dnia wraz z sumami zużycia dla każdego konta w tym dniu.
   *
   * @returns Para złożona z klucza bieżącego dnia oraz mapy kont na sumy liczników zużycia.
   */
  day(): [string, Record<string, Row>] {
    const key = dayKey(this.#clock());
    return [key, this.totals(key)];
  }

  /**
   * Zwraca sumy zużycia bieżącego miesiąca w rozbiciu na konto oraz model.
   *
   * @returns Mapa kont na mapy modeli i ich sumy liczników zużycia w bieżącym miesiącu.
   */
  monthModels(): Record<string, Record<string, Row>> {
    return this.totalsByModel(dayKey(this.#clock()).slice(0, 7));
  }

  /**
   * Zwraca sumy zużycia bieżącego dnia w rozbiciu na konto oraz model.
   *
   * @returns Mapa kont na mapy modeli i ich sumy liczników zużycia w bieżącym dniu.
   */
  dayModels(): Record<string, Record<string, Row>> {
    return this.totalsByModel(dayKey(this.#clock()));
  }

  /**
   * Utrwala stan licznika w pliku, usuwając wpisy starsze niż okres przechowywania oraz porządkując
   * klucze dni, kont, modeli i liczników. Zapis przebiega atomowo przez plik tymczasowy z prawami
   * ograniczonymi do konta i grupy pliku; niepowodzenie zapisu zachowuje znacznik niezapisanego stanu.
   *
   * @param force Wymusza zapis nawet wtedy, gdy stan nie został zmieniony od ostatniego utrwalenia.
   * @returns Wartość logiczna informująca, czy zapis został wykonany.
   * @remarks Procedura modyfikuje zawartość katalogu stanu oraz może usuwać przeterminowane wpisy.
   */
  save(force = false): boolean {
    if (!this.#dirty && !force) return false;
    const limit = dayKey(this.#clock() - this.#retentionDays * 86400);
    for (const day of Object.keys(this.#days)) if (day < limit) delete this.#days[day];
    const days: Days = {};
    for (const day of Object.keys(this.#days).sort()) {
      const accounts = this.#days[day] ?? {};
      days[day] = {};
      for (const account of Object.keys(accounts).sort()) {
        const models = accounts[account] ?? {};
        const sortedModels: Record<string, Row> = {};
        for (const model of Object.keys(models).sort()) {
          const row = models[model] ?? emptyRow();
          sortedModels[model] = Object.fromEntries(Object.keys(row).sort().map((key) => [key, row[key as Counter]])) as Row;
        }
        days[day][account] = sortedModels;
      }
    }
    this.#dirty = false;
    const snapshot = { days, updated_at: Math.trunc(this.#clock()), version: VERSION };
    const temporary = `${this.file}.${process.pid}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(snapshot, null, 2) + "\n", { mode: 0o600 });
      renameSync(temporary, this.file);
    } catch {
      this.#dirty = true;
      return false;
    }
    return true;
  }
}

export { COUNTERS as LEDGER_COUNTERS, USAGE_FIELDS, UsageLedger, dayKey };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
