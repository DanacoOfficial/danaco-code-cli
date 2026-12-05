// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/agents/store.ts
// Responsibility:   moduł zarządza stanem agentów w tle na dysku: ustala katalogi sesji i agenta, serializuje i odczytuje wpis agenta w pliku stanu, obsługuje skrzynkę wiadomości i plik wyniku, oblicza czas pracy oraz koryguje stan agenta po zakończeniu procesu w tle.
// Dependencies:     moduł korzysta z funkcji systemu plików, z nazwy hosta i łączenia ścieżek, z typu błędu narzędzia, z typu źródła środowiska oraz z ustawień podsystemu agentów.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { ToolError } from "../tool.ts";
import { dataHome } from "@danaco-code-cli/config/platform.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import type { AgentsSettings } from "./config.ts";

/** To stan agenta w kodzie (nazwy angielskie). */
type AgentState = "queued" | "starting" | "working" | "ready" | "finished" | "error" | "stopped";

/** Stany, w których proces w tle pracuje. */
const WORKING_STATES: readonly AgentState[] = ["starting", "working"];

/** Stany agenta zakwalifikowanego do uruchomienia, który oczekuje w kolejce na wolne miejsce na celu zdalnym. */
const QUEUED_STATES: readonly AgentState[] = ["queued"];

/** To stany agenta niezakończonego: oczekującego w kolejce na uruchomienie albo pracującego. */
const LIVE_STATES: readonly AgentState[] = ["queued", "starting", "working"];

/** To stany końcowe (czas pracy liczony do czasu końca). */
const FINAL_STATES: readonly AgentState[] = ["ready", "finished", "error", "stopped"];

/** To odwzorowanie stanu agenta na wartość zapisywaną w pliku stanu na dysku. */
const STATE_ON_DISK: Record<AgentState, string> = {
  queued: "w_kolejce",
  starting: "uruchamianie",
  working: "pracuje",
  ready: "gotowy",
  finished: "zakonczony",
  error: "blad",
  stopped: "zatrzymany",
};

/**
 * Odczytuje stan agenta z wartości zapisanej na dysku; wartość nieznana daje stan błędu.
 *
 * @param value Wartość stanu zapisana na dysku.
 * @returns Stan agenta odpowiadający wartości albo stan błędu.
 */
function stateFromDisk(value: unknown): AgentState {
  const found = (Object.keys(STATE_ON_DISK) as AgentState[]).find((key) => STATE_ON_DISK[key] === value);
  return found ?? "error";
}

/** Jedna wiadomość skrzynki agenta: nadawca, czas ISO i treść. */
interface MailboxMessage {
  from: string;
  at: string;
  text: string;
}

/** Etap połączenia agenta z celem zdalnym zapisywany w stanie zdalnym wpisu agenta. */
type RemoteStage = "queued" | "connecting" | "running" | "reconnecting" | "finished" | "failed" | "stopped";

/** To dozwolone wartości etapu połączenia z celem zdalnym. */
const REMOTE_STAGES: readonly RemoteStage[] = ["queued", "connecting", "running", "reconnecting", "finished", "failed", "stopped"];

/**
 * To stan agenta uruchamianego na celu zdalnym.
 *
 * Pole `target` zawiera czytelną etykietę celu bez danych uwierzytelniających. Pole `stage` wskazuje
 * etap połączenia. Pole `binaryPath` zawiera ścieżkę Code CLI na hoście docelowym po zapewnieniu jego
 * obecności. Pole `reconnects` zawiera liczbę wznowień połączenia po jego utracie. Pole `lastError`
 * zawiera opis ostatniego błędu połączenia. Pole `updatedAt` zawiera czas ostatniej zmiany w formacie ISO.
 */
interface RemoteState {
  target: string;
  stage: RemoteStage;
  binaryPath: string;
  reconnects: number;
  lastError: string;
  updatedAt: string;
}

/** To wpis agenta w tle: stan, zadanie, proces, koszty i parametry zespołu. */
interface AgentRecord {
  number: number;
  id: string;
  session: string;
  type: string;
  model: string;
  description: string;
  task: string;
  state: AgentState;
  startedAt: string;
  endedAt: string | null;
  systemAccount: string;
  modelAccount: string | null;
  workingDirectory: string;
  lastStep: string;
  result: string;
  error: string;
  turns: number;
  runnerPid: number | null;
  processPid: number | null;
  role: string;
  roleName: string;
  effort: string;
  maxTurns: number;
  budgetUsd: number;
  writeScope: string[];
  worktree: boolean;
  remote?: boolean;
  remoteState?: RemoteState;
  totalCostUsd: number;
  notify: string;
  resumes: number;
  cliSession: string;
  cliSessionCreated: boolean;
  channelKey: string;
  lastRequest: { at: string; text: string } | null;
}

/** To odwzorowanie pól wpisu agenta na klucze pliku stanu zapisywanego na dysku. */
const DISK_KEYS: Record<keyof AgentRecord, string> = {
  number: "nr", id: "id", session: "sesja", type: "typ", model: "model", description: "opis", task: "zadanie",
  state: "stan", startedAt: "start", endedAt: "koniec", systemAccount: "konto_systemowe", modelAccount: "konto_modelu",
  workingDirectory: "katalog_roboczy", lastStep: "ostatni_krok", result: "wynik", error: "blad", turns: "tur",
  runnerPid: "pid_runnera", processPid: "pid_procesu", role: "rola", roleName: "rola_nazwa", effort: "effort",
  maxTurns: "max_turns", budgetUsd: "budget_usd", writeScope: "write_scope", worktree: "worktree", remote: "remote", remoteState: "zdalny",
  totalCostUsd: "koszt_laczny_usd", notify: "notify", resumes: "wznowien", cliSession: "sesja_cli",
  cliSessionCreated: "sesja_zalozona", channelKey: "channel_key", lastRequest: "ostatnia_prosba",
};

/**
 * Serializuje stan zdalny agenta do obiektu zapisywanego w pliku stanu agenta.
 *
 * @param state Stan zdalny agenta.
 * @returns Obiekt z polskimi kluczami pliku stanu.
 */
function remoteToDisk(state: RemoteState): Record<string, unknown> {
  return { cel: state.target, etap: state.stage, program: state.binaryPath, wznowien_polaczenia: state.reconnects, ostatni_blad: state.lastError, zmiana: state.updatedAt };
}

/**
 * Odtwarza stan zdalny agenta z wartości zapisanej w pliku stanu; wartość niepoprawna daje wartość
 * niezdefiniowaną, a nieznany etap jest sprowadzany do etapu połączenia.
 *
 * @param value Wartość odczytana z pliku stanu agenta.
 * @returns Stan zdalny agenta albo wartość niezdefiniowana.
 */
function remoteFromDisk(value: unknown): RemoteState | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const text = (key: string): string => (typeof raw[key] === "string" ? (raw[key] as string) : "");
  const stage = REMOTE_STAGES.find((item) => item === raw["etap"]) ?? "connecting";
  const reconnects = typeof raw["wznowien_polaczenia"] === "number" ? (raw["wznowien_polaczenia"] as number) : 0;
  return { target: text("cel"), stage, binaryPath: text("program"), reconnects, lastError: text("ostatni_blad"), updatedAt: text("zmiana") };
}

/**
 * Serializuje wpis agenta do obiektu pliku stanu, odwzorowując pola na klucze dyskowe oraz stan i
 * ostatnią prośbę na ich postać dyskową.
 *
 * @param record Wpis agenta.
 * @returns Obiekt pliku stanu agenta.
 */
function toDisk(record: AgentRecord): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(DISK_KEYS) as (keyof AgentRecord)[]) {
    const value = record[key];
    if (key === "state") out[DISK_KEYS[key]] = STATE_ON_DISK[record.state];
    else if (key === "lastRequest") out[DISK_KEYS[key]] = record.lastRequest === null ? null : { czas: record.lastRequest.at, tekst: record.lastRequest.text };
    else if (key === "remoteState") {
      if (record.remoteState !== undefined) out[DISK_KEYS[key]] = remoteToDisk(record.remoteState);
    } else out[DISK_KEYS[key]] = value;
  }
  return out;
}

/**
 * Odtwarza wpis agenta z obiektu pliku stanu; brakujące pola otrzymują wartości puste.
 *
 * @param raw Obiekt pliku stanu agenta.
 * @returns Odtworzony wpis agenta.
 */
function fromDisk(raw: Record<string, unknown>): AgentRecord {
  const text = (key: string): string => (typeof raw[key] === "string" ? (raw[key] as string) : "");
  const count = (key: string): number => (typeof raw[key] === "number" ? (raw[key] as number) : 0);
  const pid = (key: string): number | null => (typeof raw[key] === "number" ? (raw[key] as number) : null);
  const request = raw["ostatnia_prosba"];
  const remoteState = remoteFromDisk(raw["zdalny"]);
  return {
    ...(remoteState !== undefined ? { remoteState } : {}),
    number: count("nr"), id: text("id"), session: text("sesja"), type: text("typ"), model: text("model"),
    description: text("opis"), task: text("zadanie"), state: stateFromDisk(raw["stan"]), startedAt: text("start"),
    endedAt: typeof raw["koniec"] === "string" ? (raw["koniec"] as string) : null, systemAccount: text("konto_systemowe"),
    modelAccount: typeof raw["konto_modelu"] === "string" ? (raw["konto_modelu"] as string) : null,
    workingDirectory: text("katalog_roboczy"), lastStep: text("ostatni_krok"), result: text("wynik"), error: text("blad"),
    turns: count("tur"), runnerPid: pid("pid_runnera"), processPid: pid("pid_procesu"), role: text("rola"),
    roleName: text("rola_nazwa"), effort: text("effort"), maxTurns: count("max_turns"), budgetUsd: count("budget_usd"),
    writeScope: Array.isArray(raw["write_scope"]) ? (raw["write_scope"] as unknown[]).map(String) : [],
    worktree: raw["worktree"] === true, remote: raw["remote"] === true, totalCostUsd: count("koszt_laczny_usd"), notify: text("notify"),
    resumes: count("wznowien"), cliSession: text("sesja_cli"), cliSessionCreated: raw["sesja_zalozona"] === true,
    channelKey: text("channel_key"),
    lastRequest: request !== null && typeof request === "object"
      ? { at: String((request as Record<string, unknown>)["czas"] ?? ""), text: String((request as Record<string, unknown>)["tekst"] ?? "") }
      : null,
  };
}

/** To nazwy plików i katalogów w katalogu agenta. */
const FILES = {
  record: "agent.json",
  mailbox: "skrzynka",
  result: "wynik.txt",
  stream: "przebieg.jsonl",
  runnerLog: "runner.log",
  environment: "srodowisko.json",
  stopMarker: "zatrzymaj",
  notifiedMarker: "powiadomiono",
  requests: "prosby",
  lock: ".blokada",
  dequeued: "wyjety-z-kolejki",
} as const;

/**
 * Ustala konto systemowe: nazwę konta ze zmiennej środowiskowej, a w razie jej braku nazwę
 * powiązaną z identyfikatorem użytkownika w bazie kont systemu.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Nazwa konta systemowego albo wartość wskazująca konto nieznane.
 */
function systemAccount(env: EnvSource): string {
  const named = env["USER"];
  if (named !== undefined && named.length > 0) return named;
  const uid = String(process.getuid?.() ?? "");
  try {
    const entry = readFileSync("/etc/passwd", "utf8").split("\n").map((line) => line.split(":")).find((fields) => fields[2] === uid);
    if (entry?.[0] !== undefined && entry[0].length > 0) return entry[0];
  } catch {
    return "unknown";
  }
  return "unknown";
}

/**
 * Ustala katalog bazowy stanu agentów konta na podstawie szablonu z podstawieniem katalogu danych
 * produktu właściwego dla systemu operacyjnego ({data}), nazwy hosta bez domeny ({host}) i konta
 * ({user}).
 *
 * @param settings Ustawienia podsystemu agentów z szablonem katalogu bazowego.
 * @param account Nazwa konta systemowego.
 * @returns Ścieżka katalogu bazowego stanu agentów konta.
 */
function baseDir(settings: AgentsSettings, account: string): string {
  const host = hostname().split(".")[0] ?? "";
  return settings.BASE_DIR_TEMPLATE.replace("{data}", dataHome()).replace("{host}", host).replace("{user}", account);
}

/**
 * Buduje bezpieczną nazwę katalogu sesji, zastępując znaki niedozwolone oraz ograniczając długość;
 * wartość pusta daje nazwę domyślną.
 *
 * @param session Identyfikator sesji.
 * @returns Bezpieczna nazwa katalogu sesji.
 */
function safeSession(session: string): string {
  const cleaned = session.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 120).replace(/^\.+|\.+$/g, "");
  return cleaned.length > 0 ? cleaned : "bez-sesji";
}

/**
 * Ustala katalog sesji zlecającej w katalogu bazowym konta.
 *
 * @param settings Ustawienia podsystemu agentów.
 * @param account Nazwa konta systemowego.
 * @param session Identyfikator sesji.
 * @returns Ścieżka katalogu sesji zlecającej.
 */
function sessionDir(settings: AgentsSettings, account: string, session: string): string {
  return join(baseDir(settings, account), safeSession(session));
}

/**
 * Ustala katalog agenta o podanym numerze w katalogu sesji.
 *
 * @param settings Ustawienia podsystemu agentów.
 * @param account Nazwa konta systemowego.
 * @param session Identyfikator sesji.
 * @param number Numer agenta.
 * @returns Ścieżka katalogu agenta.
 */
function agentDir(settings: AgentsSettings, account: string, session: string, number: number): string {
  return join(sessionDir(settings, account, session), String(number).padStart(3, "0"));
}

/**
 * Ustala ścieżkę pliku wyniku agenta o podanym numerze.
 *
 * @param settings Ustawienia podsystemu agentów.
 * @param account Nazwa konta systemowego.
 * @param session Identyfikator sesji.
 * @param number Numer agenta.
 * @returns Ścieżka pliku wyniku agenta.
 */
function resultPath(settings: AgentsSettings, account: string, session: string, number: number): string {
  return join(agentDir(settings, account, session, number), FILES.result);
}

/**
 * Odczytuje obiekt w formacie JSON z pliku; brak pliku, błąd odczytu albo wartość inna niż obiekt
 * dają wartość pustą.
 *
 * @param path Ścieżka pliku.
 * @returns Odczytany obiekt albo wartość pusta.
 */
function readJson(path: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Zapisuje dane w formacie JSON do pliku w sposób niepodzielny, przez zapis do pliku tymczasowego i
 * zmianę nazwy na docelową.
 *
 * @param path Ścieżka pliku docelowego.
 * @param data Dane do zapisania.
 * @returns Wartość pusta po zapisaniu pliku.
 */
function writeJson(path: string, data: unknown): void {
  const temporary = path + "." + String(process.pid) + ".nowy";
  writeFileSync(temporary, JSON.stringify(data, null, 1) + "\n", { encoding: "utf8", mode: 0o600 });
  renameSync(temporary, path);
}

/**
 * Tworzy katalog wraz z katalogami nadrzędnymi i ograniczonymi prawami dostępu.
 *
 * @param path Ścieżka katalogu.
 * @returns Wartość pusta po utworzeniu katalogu.
 */
function makeDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
}

/**
 * Sprawdza, czy proces o podanym identyfikatorze żyje i nie jest procesem zakończonym oczekującym na
 * odczyt kodu wyjścia.
 *
 * @param pid Identyfikator procesu albo wartość pusta.
 * @returns Wartość logiczna wskazująca, czy proces żyje.
 */
function processAlive(pid: number | null | undefined): boolean {
  if (pid === null || pid === undefined || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    const stat = readFileSync("/proc/" + String(pid) + "/stat", "utf8");
    const after = stat.slice(stat.lastIndexOf(")") + 1).trim().split(/\s+/);
    return after[0] !== "Z";
  } catch {
    return false;
  }
}

/**
 * Formatuje czas w postaci ISO bez ułamków sekund.
 *
 * @param nowMs Czas w milisekundach.
 * @returns Czas w formacie ISO bez ułamków sekund.
 */
function isoNow(nowMs: number): string {
  return new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * Przelicza czas w formacie ISO na sekundy epoki; niewłaściwy format daje wartość pustą.
 *
 * @param iso Czas w formacie ISO albo wartość pusta.
 * @returns Liczba sekund epoki albo wartość pusta przy niewłaściwym formacie.
 */
function secondsOf(iso: string | null | undefined): number | null {
  if (iso === null || iso === undefined || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(iso)) return null;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? null : parsed / 1000;
}

/**
 * Oblicza czas pracy agenta w postaci minut i sekund albo godzin, minut i sekund; brak czasu
 * rozpoczęcia daje znak zastępczy.
 *
 * @param record Wpis agenta.
 * @param nowMs Bieżący czas w milisekundach.
 * @returns Tekstowy czas pracy agenta albo znak zastępczy.
 */
function duration(record: AgentRecord, nowMs: number): string {
  const start = secondsOf(record.startedAt);
  if (start === null) return "-";
  const end = FINAL_STATES.includes(record.state) ? secondsOf(record.endedAt) : null;
  const seconds = Math.max(Math.floor((end ?? nowMs / 1000) - start), 0);
  const pad = (value: number): string => String(value).padStart(2, "0");
  if (seconds >= 3600) return String(Math.floor(seconds / 3600)) + ":" + pad(Math.floor((seconds % 3600) / 60)) + ":" + pad(seconds % 60);
  return String(Math.floor(seconds / 60)) + ":" + pad(seconds % 60);
}

/**
 * Zlicza pracujących agentów we wszystkich sesjach konta.
 *
 * @param settings Ustawienia podsystemu agentów.
 * @param account Nazwa konta systemowego.
 * @param nowMs Bieżący czas w milisekundach.
 * @returns Liczba pracujących agentów we wszystkich sesjach konta.
 */
function countRunningOnServer(settings: AgentsSettings, account: string, nowMs: number): number {
  let running = 0;
  let sessions: string[] = [];
  try {
    sessions = readdirSync(baseDir(settings, account));
  } catch {
    return 0;
  }
  for (const name of sessions) {
    const store = new AgentStore(settings, name, account);
    running += store.all(nowMs).filter((record) => WORKING_STATES.includes(record.state)).length;
  }
  return running;
}

/**
 * Normalizuje białe znaki do pojedynczych odstępów i skraca tekst do podanego limitu znaków,
 * dołączając znak wielokropka, gdy tekst przekracza limit.
 *
 * @param text Tekst do skrócenia.
 * @param limit Maksymalna liczba znaków wyniku.
 * @returns Skrócony tekst o znormalizowanych odstępach.
 */
function truncate(text: unknown, limit: number): string {
  const flat = String(text ?? "").split(/\s+/).filter((part) => part.length > 0).join(" ");
  const points = Array.from(flat);
  return points.length <= limit ? flat : points.slice(0, Math.max(limit - 1, 1)).join("") + "…";
}

/** To magazyn stanu agentów jednej sesji: wpisy, skrzynka i plik wyniku. */
class AgentStore {
  readonly #settings: AgentsSettings;
  readonly #session: string;
  readonly #account: string;

  /** Wiąże magazyn z ustawieniami, sesją zlecającą i kontem systemowym. */
  constructor(settings: AgentsSettings, session: string, account: string) {
    this.#settings = settings;
    this.#session = session;
    this.#account = account;
  }

  /** To konto systemowe magazynu. */
  get account(): string {
    return this.#account;
  }

  /** To identyfikator sesji zlecającej. */
  get session(): string {
    return this.#session;
  }

  /** To katalog sesji zlecającej. */
  sessionDir(): string {
    return sessionDir(this.#settings, this.#account, this.#session);
  }

  /** To katalog agenta o podanym numerze. */
  agentDir(number: number): string {
    return agentDir(this.#settings, this.#account, this.#session, number);
  }

  /** To ścieżka pliku wyniku agenta. */
  resultPath(number: number): string {
    return resultPath(this.#settings, this.#account, this.#session, number);
  }

  /** Numery agentów sesji rosnąco; brak katalogu daje listę pustą. */
  numbers(): number[] {
    try {
      return readdirSync(this.sessionDir())
        .filter((name) => /^\d+$/.test(name))
        .map((name) => Number.parseInt(name, 10))
        .sort((a, b) => a - b);
    } catch {
      return [];
    }
  }

  /**
   * Odczytuje wpis agenta o podanym numerze bez korekty stanu; brak pliku stanu daje wartość pustą.
   *
   * @param number Numer agenta.
   * @returns Wpis agenta albo wartość pusta.
   */
  peek(number: number): AgentRecord | null {
    const raw = readJson(join(this.agentDir(number), FILES.record));
    return raw === null ? null : fromDisk(raw);
  }

  /**
   * Odczytuje wpis agenta o podanym numerze i stosuje korektę stanu po zakończeniu procesu w tle.
   *
   * @param number Numer agenta.
   * @param nowMs Bieżący czas w milisekundach.
   * @returns Wpis agenta po korekcie stanu.
   * @throws Błąd wyszukania, gdy agent o podanym numerze nie istnieje w sesji.
   */
  load(number: number, nowMs: number): AgentRecord {
    const record = this.peek(number);
    if (record === null)
      throw new ToolError("not_found", "Agent #" + String(number) + " does not exist in this session.", "List agents with AgentList.");
    return this.refresh(record, nowMs);
  }

  /** Pracujący agent z martwym procesem staje się błędem. */
  refresh(record: AgentRecord, nowMs: number): AgentRecord {
    if (WORKING_STATES.includes(record.state) && !processAlive(record.runnerPid))
      return { ...record, state: "error", error: record.error || "the background process ended without saving its state", endedAt: record.endedAt ?? isoNow(nowMs) };
    return record;
  }

  /**
   * Odczytuje wszystkich agentów sesji po korekcie stanu.
   *
   * @param nowMs Bieżący czas w milisekundach.
   * @returns Lista wpisów agentów sesji.
   */
  all(nowMs: number): AgentRecord[] {
    const records: AgentRecord[] = [];
    for (const number of this.numbers()) {
      const record = this.peek(number);
      if (record !== null) records.push(this.refresh(record, nowMs));
    }
    return records;
  }

  /**
   * Zapisuje wpis agenta do pliku stanu, tworząc w razie potrzeby katalog agenta.
   *
   * @param record Wpis agenta.
   * @returns Wartość pusta po zapisaniu wpisu.
   */
  save(record: AgentRecord): void {
    makeDir(this.agentDir(record.number));
    writeJson(join(this.agentDir(record.number), FILES.record), toDisk(record));
  }

  /**
   * Usuwa katalog agenta o podanym numerze wraz z zawartością.
   *
   * @param number Numer agenta.
   * @returns Wartość pusta po usunięciu katalogu agenta.
   */
  remove(number: number): void {
    rmSync(this.agentDir(number), { recursive: true, force: true });
  }

  /** Dopisuje wiadomość do skrzynki; zwraca ścieżkę pliku. */
  appendMessage(number: number, from: string, text: string, nowMs: number): string {
    const mailbox = join(this.agentDir(number), FILES.mailbox);
    makeDir(mailbox);
    const count = readdirSync(mailbox).filter((name) => name.endsWith(".json") || name.endsWith(".odebrane")).length;
    const path = join(mailbox, String(count + 1).padStart(4, "0") + ".json");
    writeJson(path, { od: from, czas: isoNow(nowMs), tekst: text });
    return path;
  }

  /** Czy w skrzynce leży wiadomość nieodebrana przez proces w tle. */
  hasPendingMessage(number: number): boolean {
    try {
      return readdirSync(join(this.agentDir(number), FILES.mailbox)).some((name) => name.endsWith(".json"));
    } catch {
      return false;
    }
  }

  /**
   * Oznacza wszystkie nieodebrane wiadomości skrzynki agenta jako odebrane, aby agent, który nie
   * zostanie uruchomiony, nie był traktowany jako mający oczekującą pracę.
   *
   * @param number Numer agenta.
   * @returns Liczba wiadomości oznaczonych jako odebrane.
   */
  discardPending(number: number): number {
    const mailbox = join(this.agentDir(number), FILES.mailbox);
    let discarded = 0;
    try {
      for (const name of readdirSync(mailbox).filter((entry) => entry.endsWith(".json"))) {
        renameSync(join(mailbox, name), join(mailbox, name.slice(0, -".json".length) + ".odebrane"));
        discarded += 1;
      }
    } catch {
      return discarded;
    }
    return discarded;
  }

  /** Czy plik wyniku agenta istnieje. */
  hasResultFile(number: number): boolean {
    return existsSync(this.resultPath(number));
  }

  /**
   * Zapisuje plik wyniku agenta w sposób niepodzielny i zwraca jego ścieżkę.
   *
   * @param number Numer agenta.
   * @param content Treść wyniku.
   * @returns Ścieżka zapisanego pliku wyniku.
   */
  writeResultFile(number: number, content: string): string {
    const path = this.resultPath(number);
    const temporary = path + "." + String(process.pid) + ".nowy";
    writeFileSync(temporary, content, { encoding: "utf8", mode: 0o600 });
    chmodSync(temporary, 0o600);
    renameSync(temporary, path);
    return path;
  }

  /**
   * Zapisuje znacznik o podanej nazwie w katalogu agenta.
   *
   * @param number Numer agenta.
   * @param name Nazwa znacznika.
   * @param content Treść znacznika.
   * @returns Wartość pusta po zapisaniu znacznika.
   */
  writeMarker(number: number, name: string, content: string): void {
    writeFileSync(join(this.agentDir(number), name), content, { encoding: "utf8", mode: 0o600 });
  }

  /**
   * Usuwa znacznik o podanej nazwie z katalogu agenta.
   *
   * @param number Numer agenta.
   * @param name Nazwa znacznika.
   * @returns Wartość pusta po usunięciu znacznika.
   */
  removeMarker(number: number, name: string): void {
    rmSync(join(this.agentDir(number), name), { force: true });
  }

  /** Czy znacznik istnieje. */
  hasMarker(number: number, name: string): boolean {
    return existsSync(join(this.agentDir(number), name));
  }
}

export {
  AgentStore, FILES, FINAL_STATES, LIVE_STATES, QUEUED_STATES, REMOTE_STAGES, STATE_ON_DISK, WORKING_STATES, agentDir, baseDir, countRunningOnServer, duration, fromDisk, isoNow, makeDir,
  processAlive, readJson, remoteFromDisk, remoteToDisk, safeSession, secondsOf, sessionDir, stateFromDisk, systemAccount, toDisk, truncate, writeJson,
};
export type { AgentRecord, AgentState, MailboxMessage, RemoteStage, RemoteState };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
