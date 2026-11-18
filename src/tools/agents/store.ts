// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł magazynu stanu agentów w tle. Odpowiada za katalogi sesji i agenta, zapis i odczyt
// pliku `agent.json` w układzie pierwowzoru, skrzynkę wiadomości, plik wyniku, czas pracy
// i poprawkę stanu po śmierci procesu w tle.

import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { ToolError } from "../tool.ts";
import type { EnvSource } from "../../config/index.ts";
import type { AgentsSettings } from "./config.ts";

// --- Stany agenta i ich zapis na dysku ---
/** Stan agenta w kodzie (nazwy angielskie). */
type AgentState = "starting" | "working" | "ready" | "finished" | "error" | "stopped";

/** Stany, w których proces w tle pracuje. */
const WORKING_STATES: readonly AgentState[] = ["starting", "working"];

/** Stany końcowe (czas pracy liczony do czasu końca). */
const FINAL_STATES: readonly AgentState[] = ["ready", "finished", "error", "stopped"];

/** Odwzorowanie stanu na wartość zapisaną w `agent.json` pierwowzoru. */
const STATE_ON_DISK: Record<AgentState, string> = {
  starting: "uruchamianie",
  working: "pracuje",
  ready: "gotowy",
  finished: "zakonczony",
  error: "blad",
  stopped: "zatrzymany",
};

/** Odczyt stanu z wartości na dysku; nieznana wartość daje `error`. */
function stateFromDisk(value: unknown): AgentState {
  const found = (Object.keys(STATE_ON_DISK) as AgentState[]).find((key) => STATE_ON_DISK[key] === value);
  return found ?? "error";
}

// --- Wpis agenta ---
/** Jedna wiadomość skrzynki agenta: nadawca, czas ISO i treść. */
interface MailboxMessage {
  from: string;
  at: string;
  text: string;
}

/** Wpis agenta w tle: stan, zadanie, proces, koszty i parametry zespołu. */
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
  totalCostUsd: number;
  notify: string;
  resumes: number;
  cliSession: string;
  cliSessionCreated: boolean;
  channelKey: string;
  lastRequest: { at: string; text: string } | null;
}

/** Klucze pliku `agent.json` pierwowzoru odpowiadające polom wpisu. */
const DISK_KEYS: Record<keyof AgentRecord, string> = {
  number: "nr", id: "id", session: "sesja", type: "typ", model: "model", description: "opis", task: "zadanie",
  state: "stan", startedAt: "start", endedAt: "koniec", systemAccount: "konto_systemowe", modelAccount: "konto_modelu",
  workingDirectory: "katalog_roboczy", lastStep: "ostatni_krok", result: "wynik", error: "blad", turns: "tur",
  runnerPid: "pid_runnera", processPid: "pid_procesu", role: "rola", roleName: "rola_nazwa", effort: "effort",
  maxTurns: "max_turns", budgetUsd: "budget_usd", writeScope: "write_scope", worktree: "worktree",
  totalCostUsd: "koszt_laczny_usd", notify: "notify", resumes: "wznowien", cliSession: "sesja_cli",
  cliSessionCreated: "sesja_zalozona", channelKey: "channel_key", lastRequest: "ostatnia_prosba",
};

/** Zamienia wpis na obiekt w układzie `agent.json` pierwowzoru. */
function toDisk(record: AgentRecord): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(DISK_KEYS) as (keyof AgentRecord)[]) {
    const value = record[key];
    if (key === "state") out[DISK_KEYS[key]] = STATE_ON_DISK[record.state];
    else if (key === "lastRequest") out[DISK_KEYS[key]] = record.lastRequest === null ? null : { czas: record.lastRequest.at, tekst: record.lastRequest.text };
    else out[DISK_KEYS[key]] = value;
  }
  return out;
}

/** Odtwarza wpis z obiektu `agent.json`; braki pól dostają wartości puste. */
function fromDisk(raw: Record<string, unknown>): AgentRecord {
  const text = (key: string): string => (typeof raw[key] === "string" ? (raw[key] as string) : "");
  const count = (key: string): number => (typeof raw[key] === "number" ? (raw[key] as number) : 0);
  const pid = (key: string): number | null => (typeof raw[key] === "number" ? (raw[key] as number) : null);
  const request = raw["ostatnia_prosba"];
  return {
    number: count("nr"), id: text("id"), session: text("sesja"), type: text("typ"), model: text("model"),
    description: text("opis"), task: text("zadanie"), state: stateFromDisk(raw["stan"]), startedAt: text("start"),
    endedAt: typeof raw["koniec"] === "string" ? (raw["koniec"] as string) : null, systemAccount: text("konto_systemowe"),
    modelAccount: typeof raw["konto_modelu"] === "string" ? (raw["konto_modelu"] as string) : null,
    workingDirectory: text("katalog_roboczy"), lastStep: text("ostatni_krok"), result: text("wynik"), error: text("blad"),
    turns: count("tur"), runnerPid: pid("pid_runnera"), processPid: pid("pid_procesu"), role: text("rola"),
    roleName: text("rola_nazwa"), effort: text("effort"), maxTurns: count("max_turns"), budgetUsd: count("budget_usd"),
    writeScope: Array.isArray(raw["write_scope"]) ? (raw["write_scope"] as unknown[]).map(String) : [],
    worktree: raw["worktree"] === true, totalCostUsd: count("koszt_laczny_usd"), notify: text("notify"),
    resumes: count("wznowien"), cliSession: text("sesja_cli"), cliSessionCreated: raw["sesja_zalozona"] === true,
    channelKey: text("channel_key"),
    lastRequest: request !== null && typeof request === "object"
      ? { at: String((request as Record<string, unknown>)["czas"] ?? ""), text: String((request as Record<string, unknown>)["tekst"] ?? "") }
      : null,
  };
}

// --- Katalogi i ścieżki ---
/** Nazwy plików i katalogów w katalogu agenta. */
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
} as const;

/** Konto systemowe: `USER` z przekazanego środowiska, inaczej wpis uid w `/etc/passwd`. */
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

/** Katalog bazowy stanu agentów konta: szablon z `{host}` i `{user}`. */
function baseDir(settings: AgentsSettings, account: string): string {
  const host = hostname().split(".")[0] ?? "";
  return settings.BASE_DIR_TEMPLATE.replace("{host}", host).replace("{user}", account);
}

/** Bezpieczna nazwa katalogu sesji. */
function safeSession(session: string): string {
  const cleaned = session.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 120).replace(/^\.+|\.+$/g, "");
  return cleaned.length > 0 ? cleaned : "bez-sesji";
}

/** Katalog sesji zlecającej. */
function sessionDir(settings: AgentsSettings, account: string, session: string): string {
  return join(baseDir(settings, account), safeSession(session));
}

/** Katalog agenta `NNN` w katalogu sesji. */
function agentDir(settings: AgentsSettings, account: string, session: string, number: number): string {
  return join(sessionDir(settings, account, session), String(number).padStart(3, "0"));
}

/** Ścieżka pliku wyniku agenta. */
function resultPath(settings: AgentsSettings, account: string, session: string, number: number): string {
  return join(agentDir(settings, account, session, number), FILES.result);
}

// --- Odczyt i zapis JSON ---
/** Czyta plik JSON; brak pliku albo błąd składni daje `null`. */
function readJson(path: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Zapisuje JSON atomowo (plik tymczasowy i zamiana), z prawami 0600. */
function writeJson(path: string, data: unknown): void {
  const temporary = path + "." + String(process.pid) + ".nowy";
  writeFileSync(temporary, JSON.stringify(data, null, 1) + "\n", { encoding: "utf8", mode: 0o600 });
  renameSync(temporary, path);
}

/** Tworzy katalog z prawami 0700 wraz z brakującymi rodzicami. */
function makeDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
}

// --- Proces w tle: żywotność ---
/** Czy proces o podanym pid żyje i nie jest zombie. */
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

// --- Czas ---
/** Czas ISO bez ułamków sekund, jak `teraz()` pierwowzoru. */
function isoNow(nowMs: number): string {
  return new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Sekundy epoki z czasu ISO pierwowzoru; inny format daje `null`. */
function secondsOf(iso: string | null | undefined): number | null {
  if (iso === null || iso === undefined || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(iso)) return null;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? null : parsed / 1000;
}

/** Czas pracy jako `M:SS` albo `H:MM:SS`; `-` bez czasu początku. */
function duration(record: AgentRecord, nowMs: number): string {
  const start = secondsOf(record.startedAt);
  if (start === null) return "-";
  const end = FINAL_STATES.includes(record.state) ? secondsOf(record.endedAt) : null;
  const seconds = Math.max(Math.floor((end ?? nowMs / 1000) - start), 0);
  const pad = (value: number): string => String(value).padStart(2, "0");
  if (seconds >= 3600) return String(Math.floor(seconds / 3600)) + ":" + pad(Math.floor((seconds % 3600) / 60)) + ":" + pad(seconds % 60);
  return String(Math.floor(seconds / 60)) + ":" + pad(seconds % 60);
}

// --- Agenci całego serwera ---
/** Liczba pracujących agentów we wszystkich sesjach konta. */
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

// --- Tekst ---
/** Łączy białe znaki w odstępy i obcina do `limit−1` znaków plus `…`. */
function truncate(text: unknown, limit: number): string {
  const flat = String(text ?? "").split(/\s+/).filter((part) => part.length > 0).join(" ");
  const points = Array.from(flat);
  return points.length <= limit ? flat : points.slice(0, Math.max(limit - 1, 1)).join("") + "…";
}

// --- Magazyn agentów sesji ---
/** Magazyn stanu agentów jednej sesji: wpisy, skrzynka i plik wyniku. */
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

  /** Konto systemowe magazynu. */
  get account(): string {
    return this.#account;
  }

  /** Identyfikator sesji zlecającej. */
  get session(): string {
    return this.#session;
  }

  /** Katalog sesji zlecającej. */
  sessionDir(): string {
    return sessionDir(this.#settings, this.#account, this.#session);
  }

  /** Katalog agenta o podanym numerze. */
  agentDir(number: number): string {
    return agentDir(this.#settings, this.#account, this.#session, number);
  }

  /** Ścieżka pliku wyniku agenta. */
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

  /** Czyta wpis bez poprawki stanu; brak pliku daje `null`. */
  peek(number: number): AgentRecord | null {
    const raw = readJson(join(this.agentDir(number), FILES.record));
    return raw === null ? null : fromDisk(raw);
  }

  /** Czyta wpis i poprawia stan; nieznany numer rzuca `not_found`. */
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

  /** Wszyscy agenci sesji po poprawce stanu. */
  all(nowMs: number): AgentRecord[] {
    const records: AgentRecord[] = [];
    for (const number of this.numbers()) {
      const record = this.peek(number);
      if (record !== null) records.push(this.refresh(record, nowMs));
    }
    return records;
  }

  /** Zapisuje wpis do `agent.json` agenta. */
  save(record: AgentRecord): void {
    makeDir(this.agentDir(record.number));
    writeJson(join(this.agentDir(record.number), FILES.record), toDisk(record));
  }

  /** Usuwa katalog agenta (po nieudanym uruchomieniu). */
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

  /** Czy plik wyniku agenta istnieje. */
  hasResultFile(number: number): boolean {
    return existsSync(this.resultPath(number));
  }

  /** Zapisuje pełny wynik do `wynik.txt` (0600, atomowo) i zwraca ścieżkę. */
  writeResultFile(number: number, content: string): string {
    const path = this.resultPath(number);
    const temporary = path + "." + String(process.pid) + ".nowy";
    writeFileSync(temporary, content, { encoding: "utf8", mode: 0o600 });
    chmodSync(temporary, 0o600);
    renameSync(temporary, path);
    return path;
  }

  /** Zapisuje znacznik w katalogu agenta (np. `zatrzymaj`). */
  writeMarker(number: number, name: string, content: string): void {
    writeFileSync(join(this.agentDir(number), name), content, { encoding: "utf8", mode: 0o600 });
  }

  /** Usuwa znacznik, jeśli istnieje. */
  removeMarker(number: number, name: string): void {
    rmSync(join(this.agentDir(number), name), { force: true });
  }

  /** Czy znacznik istnieje. */
  hasMarker(number: number, name: string): boolean {
    return existsSync(join(this.agentDir(number), name));
  }
}

export {
  AgentStore, FILES, FINAL_STATES, STATE_ON_DISK, WORKING_STATES, agentDir, baseDir, countRunningOnServer, duration, fromDisk, isoNow, makeDir,
  processAlive, readJson, safeSession, secondsOf, sessionDir, stateFromDisk, systemAccount, toDisk, truncate, writeJson,
};
export type { AgentRecord, AgentState, MailboxMessage };
