// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-wiring-runtime.
//
// Odpowiedzialność: moduł buduje środowisko uruchomieniowe obsługi zdarzeń, składając z jednego
// zestawu ustawień i zmiennych konfiguracyjnych zależności wspólne dla wszystkich modułów trybu pracy.
//
// Zależności: biblioteki standardowe node:crypto, node:fs, node:os i node:path, moduł config,
// moduły shared/clock i shared/file-lock, moduły session-marker oraz moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { randomBytes as systemRandomBytes } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { systemClock } from "../../../shared/clock.ts";
import type { Clock } from "../../../shared/clock.ts";
import { flockFileLock } from "../../../shared/file-lock.ts";
import type { FileLock } from "../../../shared/file-lock.ts";
import { sessionMarkerContext, supervisorResult } from "../session-marker.ts";
import type { SessionMarkerContext } from "../session-marker.ts";
import type { HookMessages } from "../messages.ts";
import { danacoMessages } from "../messages-source.ts";
import { lockKeys, locksStartupAccounts } from "./account-variables.ts";
import { accountsSnapshot } from "./gateway-accounts.ts";
import { bindGatewayRun } from "./gateway-runner.ts";
import type { GatewayDeps, GatewayRun, MarkerPort } from "./gateway-runner.ts";
import { CommandCatalog, loadDirectory } from "./commands.ts";
import type { CostDeps } from "./cost.ts";
import type { BackgroundAgentsFull } from "./event-ports.ts";
import type { AgentsPort } from "./team.ts";
import type { EvidenceDeps } from "./evidence.ts";
import { activeEvidence, directoriesSessionAboutId, everythingFinished } from "./evidence.ts";
import type { GoalDeps } from "./goal.ts";
import { sessionDirectory } from "./limits.ts";
import type { LimitsDeps } from "./limits.ts";
import { officialNotice, routeNotice } from "./notice.ts";
import type { NoticeDeps } from "./notice.ts";
import type { PyDict } from "./python-value.ts";
import { publishGate, statusLine } from "./chat-silence.ts";
import type { ChatDeps, ChatEvidence } from "./chat-silence.ts";
import { PLUGIN, Store, WORK, stateDir, teraz } from "./state.ts";
import type { RandomBytes, StateDeps } from "./state.ts";
import type { ReportsDeps } from "./reports.ts";

/** Ustawienia środowiska uruchomieniowego, które operator może podać zmiennymi środowiska. */
const WIRING = defineGroup("WIRING", {
  CODE_DIRECTORY: { kind: "optional" },
  SCRIPTS_DIRECTORY: { kind: "optional" },
  NODE_NAME: { kind: "optional" },
  STATE_FALLBACK: { kind: "optional" },
  PROFILE: { kind: "optional" },
});

/** Stała dotyczy: nazwa pliku katalogu poleceń w katalogu konfiguracji trybów pracy. */
const COMMAND_CATALOG_FILE = "command-catalog.json";

/** Nazwa pliku konfiguracji ciszy czatu w katalogu konfiguracji trybów pracy. */
const CHAT_SILENCE_FILE = "chat-silence.json";

/** Stała dotyczy: nazwa podkatalogu skryptów w katalogu konfiguracji trybów pracy. */
const SCRIPTS_SUBDIRECTORY = "scripts";

/** Opcje budowy środowiska; każda pominięta wartość ma domyślne źródło opisane przy polu. */
interface WiringOptions {
  readonly env: EnvSource;
  /** Zegar systemowy, gdy nie podano innego. */
  readonly clock?: Clock;
  /** Pole dotyczy: numer procesu hooka. */
  readonly pid?: number;
  /** Katalog komunikatów wbudowany w pakiet, gdy nie podano innego. */
  readonly messages?: HookMessages;
  /** Pole dotyczy: katalog konfiguracji trybów pracy; bez niego zmienna `DANACO_WIRING_CODE_DIRECTORY`. */
  readonly codeDirectory?: string;
  /** Pole dotyczy: katalog skryptów; bez niego podkatalog `scripts` katalogu konfiguracji. */
  readonly scriptsDirectory?: string;
  /** Pole dotyczy: nazwa hosta; bez niej zmienna `DANACO_WIRING_NODE_NAME`, a potem nazwa systemowa. */
  readonly nodeName?: string;
  /** Katalog stanu, gdy ani `DANACO_WORK_STATE`, ani katalog danych pluginu nie wskazują innego. */
  readonly stateFallback?: string;
  /** Pole dotyczy: konto procesu; bez niego konto o efektywnym identyfikatorze użytkownika z pliku haseł. */
  readonly account?: () => string;
  readonly randomBytes?: RandomBytes;
  /** Pole dotyczy: moduł agentów w tle; bez niego brak modułu, jak przy nieudanym imporcie w serwerze. */
  readonly backgroundAgents?: () => BackgroundAgentsFull | null;
  /** Moduł agentów w widoku zespołu ról; bez niego zespół nie widzi agentów w tle. */
  readonly agents?: () => AgentsPort | null;
  /** Pole dotyczy: wpis diagnostyczny obsługi zdarzeń. */
  readonly diagnostics?: (description: string) => void;
  /** Pole dotyczy: blokada plikowa między procesami. */
  readonly lock?: FileLock;
  /** Pole dotyczy: źródło liczb losowych do wyboru wariantów komunikatów; domyślnie losowość systemowa. */
  readonly random?: () => number;
}

/** Typ dotyczy: zależności wspólne dla modułów trybów pracy, zbudowane z opcji. */
interface WiringRuntime {
  readonly env: EnvSource;
  readonly clock: Clock;
  readonly pid: number;
  readonly messages: HookMessages;
  readonly codeDirectory: string;
  readonly scriptsDirectory: string;
  readonly nodeName: string;
  readonly profile: string;
  readonly account: () => string;
  readonly randomBytes: RandomBytes;
  readonly lock: FileLock;
  readonly catalog: CommandCatalog;
  readonly notice: NoticeDeps;
  readonly route: (key: string, params?: Record<string, string | number>, group?: string | null) => string;
  readonly official: (key: string, group: string, values: Record<string, string | number>) => string;
  readonly cost: CostDeps;
  readonly limits: LimitsDeps;
  readonly goal: GoalDeps;
  readonly sessionDir: (sessionId: string) => string;
  readonly marker: MarkerPort | null;
  readonly markerContext: SessionMarkerContext;
  readonly gatewayDeps: GatewayDeps;
  readonly gatewayRun: GatewayRun;
  readonly evidence: EvidenceDeps;
  readonly chatEvidence: ChatEvidence;
  readonly chat: ChatDeps;
  readonly stateDeps: StateDeps;
  readonly reports: ReportsDeps;
  readonly stateDirectory: () => string;
  readonly openStore: (directory?: string) => Store;
  readonly backgroundAgents: () => BackgroundAgentsFull | null;
  readonly agents: () => AgentsPort | null;
  readonly diagnostics: (description: string) => void;
  readonly sleep: (seconds: number) => void;
}

/** Funkcja zwraca nazwę konta procesu z pliku haseł według efektywnego identyfikatora użytkownika. */
function processAccount(): string {
  const uid = typeof process.geteuid === "function" ? process.geteuid() : -1;
  try {
    const row = readFileSync("/etc/passwd", "utf8").split("\n").filter((line) => line !== "" && !line.startsWith("#")).map((line) => line.split(":")).find((fields) => Number(fields[2]) === uid && fields[2] !== "");
    return row?.[0] ?? "";
  } catch {
    return "";
  }
}

/** Wymagana ścieżka: wartość z opcji albo ze zmiennej, a gdy żadnej nie ma, wyjątek z nazwą zmiennej. */
function requiredPath(value: string | undefined, variable: string): string {
  if (value) return value;
  throw new Error(`Brak katalogu: podaj opcję albo zmienną ${variable}.`);
}

/** Oczekiwanie synchroniczne na liczbę sekund, bo nadzorca i debuger sprawdzają stan między przebiegami. */
function sleepSeconds(seconds: number): void {
  if (seconds <= 0) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);
}

/** Buduje zależności wspólne dla modułów trybów pracy z opcji i zmiennych środowiska. */
function createRuntime(options: WiringOptions): WiringRuntime {
  const env = options.env;
  const settings = readGroup(WIRING, env);
  const clock = options.clock ?? systemClock;
  const pid = options.pid ?? process.pid;
  const messages = options.messages ?? danacoMessages();
  const codeDirectory = requiredPath(options.codeDirectory ?? settings.CODE_DIRECTORY, "DANACO_WIRING_CODE_DIRECTORY");
  const scriptsDirectory = options.scriptsDirectory ?? settings.SCRIPTS_DIRECTORY ?? join(codeDirectory, SCRIPTS_SUBDIRECTORY);
  const nodeName = options.nodeName ?? settings.NODE_NAME ?? hostname();
  const profile = settings.PROFILE ?? "";
  const account = options.account ?? processAccount;
  const randomBytes: RandomBytes = options.randomBytes ?? ((length) => systemRandomBytes(length));
  const lock = options.lock ?? flockFileLock;
  const diagnostics =
    options.diagnostics ??
    ((description: string): void => {
      const file = readGroup(WORK, env).DEBUG ?? "";
      if (!file.startsWith("/")) return;
      try {
        appendFileSync(file, `${teraz(clock)} pid=${pid} ${description}\n`, "utf8");
      } catch {
        return;
      }
    });
  const catalog = new CommandCatalog(loadDirectory(join(codeDirectory, COMMAND_CATALOG_FILE)));
  const notice: NoticeDeps = { messages, modernize: (text) => catalog.modernize(text) };
  const route = (key: string, params: Record<string, string | number> = {}, group?: string | null): string => routeNotice(notice, key, params, group);
  const official = (key: string, group: string, values: Record<string, string | number>): string => officialNotice(messages, key, group, values);
  const cost: CostDeps = { env, codeDirectory };
  const limits: LimitsDeps = { notice, clock, env, codeDirectory, cost, hostname: nodeName, pid };
  const sessionDir = (sessionId: string): string => sessionDirectory(limits, sessionId);
  const goal: GoalDeps = { notice, sessionDir, clock, env, pid };
  const markerContext = sessionMarkerContext(env);
  const marker: MarkerPort = {
    directory: markerContext.directory,
    supervisorResult: (scope, directory, requireRoot) => supervisorResult(markerContext, scope, directory, requireRoot),
  };
  const gatewayDeps: GatewayDeps = { messages, env, nodeName, account, marker, randomBytes };
  const gatewayRun = bindGatewayRun(gatewayDeps);
  const evidence: EvidenceDeps = {
    messages, route, env, codeDirectory, scriptsDirectory, nodeName, account, clock, gatewayRun,
  };
  const chatEvidence: ChatEvidence = {
    active: (container) => activeEvidence(container),
    everythingFinished: (proof) => everythingFinished(proof),
    directoriesSessionAboutId: (id8) => directoriesSessionAboutId(evidence, id8),
  };
  const chat: ChatDeps = { notice, env, clock, configFile: join(codeDirectory, CHAT_SILENCE_FILE), evidence: chatEvidence, pid };
  const stateDeps: StateDeps = {
    messages, clock, randomBytes, env,
    accounts: { locksStartupAccounts: () => locksStartupAccounts(env), lockKeys },
    chatSilence: { publishGate: (state: PyDict) => publishGate(state, chat), statusLine: (state: PyDict) => statusLine(state, chat) },
    account: account(),
    lock,
  };
  const stateDirectory = (): string => {
    const fallback = options.stateFallback ?? settings.STATE_FALLBACK;
    if (!fallback && !readGroup(WORK, env).STATE && !readGroup(PLUGIN, env).DATA) requiredPath(undefined, "DANACO_WIRING_STATE_FALLBACK");
    return stateDir(env, fallback ?? "");
  };
  const reports: ReportsDeps = {
    messages, env, cost, goal, clock, pid,
    accountsSnapshot: () => accountsSnapshot(env, messages),
  };
  return {
    env, clock, pid, messages, codeDirectory, scriptsDirectory, nodeName, profile, account, randomBytes, lock, catalog, notice, route, official,
    cost, limits, goal, sessionDir, marker, markerContext, gatewayDeps, gatewayRun, evidence, chatEvidence, chat, stateDeps, reports,
    stateDirectory,
    openStore: (directory) => new Store(directory ?? stateDirectory(), stateDeps),
    backgroundAgents: options.backgroundAgents ?? (() => null),
    agents: options.agents ?? (() => null),
    diagnostics,
    sleep: sleepSeconds,
  };
}

export { WIRING, createRuntime, processAccount, sleepSeconds };
export type { WiringOptions, WiringRuntime };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
