// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: hooks/user-hooks (hooki użytkownika z plików ustawień).
// Odpowiedzialność: moduł wczytuje hooki zapisane w kluczu `hooks` plików ustawień użytkownika i
//   projektu (`danaco.settings.json` w katalogu konfiguracji użytkownika oraz w katalogach `.danaco`
//   projektu) i rejestruje je w rejestrze hooków. Hook jest poleceniem powłoki, które dostaje
//   ładunek zdarzenia w formacie JSON na standardowym wejściu. Kod wyjścia 2 odmawia działania z
//   tekstem błędów jako powodem; kod 0 z obiektem JSON na wyjściu może wydać decyzję, dołączyć
//   kontekst dla modelu albo komunikat dla użytkownika. Zdarzenia hooków są takie same jak w
//   poprzednich wersjach Code CLI: PreToolUse, PostToolUse, UserPromptSubmit, SessionStart, Stop i
//   pozostałe z listy zdarzeń.
// Zależności: lista zdarzeń hooków, rejestr i typy hooków oraz biblioteka standardowa
//   (node:child_process).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { spawn } from "node:child_process";
import { join } from "node:path";
import { isHookEvent } from "./events.ts";
import type { HookEvent } from "./events.ts";
import type { HookRegistry } from "./registry.ts";
import type { HookAction, HookContext, HookDecision, HookHandler } from "./types.ts";

/** Stała zawiera nazwę pliku ustawień z kluczem `hooks`. */
const SETTINGS_FILE = "danaco.settings.json";

/** Stała zawiera nazwę katalogu ustawień projektu. */
const PROJECT_SETTINGS_DIRECTORY = ".danaco";

/** Stała zawiera domyślny limit czasu polecenia hooka w sekundach. */
const DEFAULT_TIMEOUT_SECONDS = 60;

/** Stała zawiera zdarzenia, których ładunek niesie nazwę narzędzia, więc wzorzec hooka dotyczy narzędzia. */
const TOOL_EVENTS: ReadonlySet<string> = new Set(["PreToolUse", "PostToolUse", "PostToolUseFailure", "PermissionRequest"]);

/** Ten opis zawiera jeden hook użytkownika: zdarzenie, wzorzec narzędzia, polecenie, limit czasu i plik źródłowy. */
interface UserHookSpec {
  event: HookEvent;
  matcher: string | null;
  command: string;
  timeoutSeconds: number;
  origin: string;
}

/** Ten opis zawiera wynik wczytania hooków: poprawne wpisy oraz opisy odrzuconych wpisów. */
interface LoadedUserHooks {
  specs: UserHookSpec[];
  problems: string[];
}

/** Ten opis zawiera wynik uruchomienia polecenia hooka. */
interface CommandResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Ten opis zawiera parametry uruchomienia polecenia hooka. */
interface CommandRequest {
  command: string;
  input: string;
  cwd: string;
  env: Record<string, string | undefined>;
  timeoutMs: number;
  signal?: AbortSignal;
}

/** Ta funkcja uruchamia polecenie hooka; testy podstawiają własną implementację. */
type CommandRunner = (request: CommandRequest) => Promise<CommandResult>;

/** Ten opis zawiera środowisko wykonania hooków: katalog roboczy, zmienne środowiska i uruchamianie poleceń. */
interface UserHookRuntime {
  cwd: string;
  env: Record<string, string | undefined>;
  run?: CommandRunner;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textOf(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * Funkcja odczytuje hooki z zawartości jednego pliku ustawień. Wpisy o nieznanym zdarzeniu, typie
 * innym niż `command` albo bez polecenia trafiają na listę problemów i nie są rejestrowane.
 */
function parseUserHooks(content: string, origin: string): LoadedUserHooks {
  const specs: UserHookSpec[] = [];
  const problems: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return { specs, problems };
  }
  const hooks = isRecord(parsed) ? parsed["hooks"] : undefined;
  if (hooks === undefined) return { specs, problems };
  if (!isRecord(hooks)) return { specs, problems: [`${origin}: klucz hooks musi być obiektem`] };
  for (const [event, groups] of Object.entries(hooks)) {
    if (!isHookEvent(event)) {
      problems.push(`${origin}: nieznane zdarzenie hooka ${event}`);
      continue;
    }
    if (!Array.isArray(groups)) {
      problems.push(`${origin}: zdarzenie ${event} musi zawierać listę`);
      continue;
    }
    for (const group of groups) {
      const matcher = isRecord(group) ? (textOf(group["matcher"]) ?? null) : null;
      const entries = isRecord(group) && Array.isArray(group["hooks"]) ? group["hooks"] : [];
      for (const entry of entries) {
        const command = isRecord(entry) ? textOf(entry["command"]) : undefined;
        if (!isRecord(entry) || entry["type"] !== "command" || command === undefined) {
          problems.push(`${origin}: hook zdarzenia ${event} musi mieć typ command i niepuste polecenie`);
          continue;
        }
        const timeout = typeof entry["timeout"] === "number" && entry["timeout"] > 0 ? entry["timeout"] : DEFAULT_TIMEOUT_SECONDS;
        specs.push({ event, matcher, command, timeoutSeconds: timeout, origin });
      }
    }
  }
  return { specs, problems };
}

/** Ten opis zawiera położenie plików ustawień: katalog konfiguracji użytkownika, katalog projektu i czytnik plików. */
interface UserHookSources {
  configDirectory: string;
  cwd: string;
  read: (path: string) => string | undefined;
}

/**
 * Funkcja wylicza pliki ustawień z hookami w kolejności od ogólnych do szczegółowych: plik w katalogu
 * konfiguracji użytkownika, a następnie pliki `.danaco/danaco.settings.json` kolejnych katalogów od
 * korzenia do katalogu roboczego.
 */
function userHookFiles(sources: Pick<UserHookSources, "configDirectory" | "cwd">): string[] {
  const files = [join(sources.configDirectory, SETTINGS_FILE)];
  const parts = sources.cwd.split("/").filter((part) => part.length > 0);
  let prefix = sources.cwd.startsWith("/") ? "" : ".";
  for (const part of parts) {
    prefix = `${prefix}/${part}`;
    files.push(`${prefix}/${PROJECT_SETTINGS_DIRECTORY}/${SETTINGS_FILE}`);
  }
  return files;
}

/** Funkcja wczytuje hooki ze wszystkich plików ustawień użytkownika i projektu. */
function loadUserHooks(sources: UserHookSources): LoadedUserHooks {
  const loaded: LoadedUserHooks = { specs: [], problems: [] };
  for (const path of userHookFiles(sources)) {
    const content = sources.read(path);
    if (content === undefined) continue;
    const part = parseUserHooks(content, path);
    loaded.specs.push(...part.specs);
    loaded.problems.push(...part.problems);
  }
  return loaded;
}

/** Funkcja uruchamia polecenie w powłoce systemu, przekazuje ładunek na standardowe wejście i zabija proces po przekroczeniu limitu czasu. */
function spawnCommand(request: CommandRequest): Promise<CommandResult> {
  return new Promise((resolve) => {
    const windows = process.platform === "win32";
    const child = windows
      ? spawn(process.env["ComSpec"] ?? "cmd.exe", ["/d", "/s", "/c", request.command], { cwd: request.cwd, env: request.env as NodeJS.ProcessEnv, windowsVerbatimArguments: true })
      : spawn("sh", ["-c", request.command], { cwd: request.cwd, env: request.env as NodeJS.ProcessEnv, detached: true });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let finished = false;
    const finish = (exitCode: number | null): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({ exitCode, stdout, stderr, timedOut });
    };
    const stop = (): void => {
      try {
        if (!windows && child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
      setTimeout(() => finish(null), 500);
    }, request.timeoutMs);
    request.signal?.addEventListener("abort", stop, { once: true });
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => void (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => void (stderr += chunk));
    child.once("error", () => finish(null));
    child.once("close", (code) => finish(code));
    child.stdin.on("error", () => undefined);
    child.stdin.end(request.input);
  });
}

function actionOf(value: unknown): HookAction | undefined {
  return value === "allow" || value === "ask" || value === "deny" ? value : undefined;
}

/** Funkcja wyznacza rozstrzygnięcie i powód: kod 2 odmawia, a w obiekcie JSON pierwszeństwo ma decyzja uprawnienia, decyzja zdarzenia zgody i `decision: "block"`. */
function verdictOf(result: CommandResult, output: Record<string, unknown> | undefined): { action?: HookAction; reason?: string } {
  if (result.exitCode === 2) return { action: "deny", reason: result.stderr.trim() };
  if (output === undefined) return {};
  const specific = isRecord(output["hookSpecificOutput"]) ? output["hookSpecificOutput"] : {};
  const permission = actionOf(specific["permissionDecision"]);
  if (permission !== undefined) {
    const reason = textOf(specific["permissionDecisionReason"]);
    return reason === undefined ? { action: permission } : { action: permission, reason };
  }
  const decision = isRecord(specific["decision"]) ? specific["decision"] : undefined;
  const granted = actionOf(decision?.["behavior"]);
  if (granted !== undefined) {
    const message = textOf(decision?.["message"]);
    return message === undefined ? { action: granted } : { action: granted, reason: message };
  }
  if (output["decision"] === "block") {
    const reason = textOf(output["reason"]);
    return reason === undefined ? { action: "deny" } : { action: "deny", reason };
  }
  return {};
}

/** Funkcja odczytuje obiekt JSON z wyjścia polecenia; wyjście niebędące obiektem JSON daje wartość pustą. */
function outputOf(stdout: string): Record<string, unknown> | undefined {
  const trimmed = stdout.trim();
  if (!trimmed.startsWith("{")) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Funkcja przekłada wynik polecenia na decyzję łańcucha hooków. Treść `additionalContext` trafia do
 * kontekstu modelu, a `systemMessage` i tekst błędów przy kodzie 0 do komunikatów dla użytkownika.
 */
function decisionFromResult(result: CommandResult, payload: unknown, event: string): HookDecision | undefined {
  const output = outputOf(result.stdout);
  const decision: HookDecision = { ...verdictOf(result, output) };
  const specific = isRecord(output?.["hookSpecificOutput"]) ? output["hookSpecificOutput"] : {};
  const context = textOf(specific["additionalContext"]) ?? textOf(output?.["additionalContext"]);
  if (context !== undefined) decision.context = context;
  const notice = textOf(output?.["systemMessage"]) ?? (result.exitCode === 0 && output === undefined ? textOf(result.stdout.trim() === "" ? result.stderr.trim() : undefined) : undefined);
  if (notice !== undefined) decision.notice = notice;
  const title = textOf(specific["sessionTitle"]);
  if (title !== undefined) decision.title = title;
  const updated = specific["updatedInput"];
  if (event === "PreToolUse" && isRecord(updated) && isRecord(payload)) decision.mutatedInput = { ...payload, tool_input: updated };
  const granted = isRecord(specific["decision"]) ? specific["decision"] : undefined;
  if (event === "PermissionRequest" && granted?.["behavior"] === "allow" && isRecord(payload)) {
    const input = granted["updatedInput"];
    const updates = granted["updatedPermissions"];
    if (isRecord(input) || Array.isArray(updates)) {
      decision.mutatedInput = { ...payload, ...(isRecord(input) ? { tool_input: input } : {}), ...(Array.isArray(updates) ? { updated_permissions: updates } : {}) };
    }
  }
  return Object.keys(decision).length === 0 ? undefined : decision;
}

/** Funkcja sprawdza, czy wzorzec hooka obejmuje wywołanie: wzorzec dotyczy wyłącznie zdarzeń z nazwą narzędzia, a wzorzec pusty i `*` obejmują wszystkie. */
function matcherCovers(spec: UserHookSpec, payload: unknown): boolean {
  if (!TOOL_EVENTS.has(spec.event) || spec.matcher === null || spec.matcher === "*") return true;
  const tool = isRecord(payload) ? payload["tool_name"] : undefined;
  if (typeof tool !== "string") return false;
  try {
    return new RegExp(spec.matcher).test(tool);
  } catch {
    return false;
  }
}

/** Funkcja tworzy handler łańcucha hooków wykonujący polecenie hooka użytkownika. */
function handlerFor(spec: UserHookSpec, runtime: UserHookRuntime): HookHandler {
  const run = runtime.run ?? spawnCommand;
  return {
    name: `user:${spec.event}:${spec.command}`,
    budgetMs: spec.timeoutSeconds * 1000 + 1000,
    async run(payload: unknown, context: HookContext): Promise<HookDecision | undefined> {
      if (!matcherCovers(spec, payload)) return undefined;
      const body = isRecord(payload) && typeof payload["hook_event_name"] !== "string" ? { ...payload, hook_event_name: context.target } : payload;
      const result = await run({
        command: spec.command,
        input: JSON.stringify(body),
        cwd: runtime.cwd,
        env: { ...runtime.env, DANACO_PROJECT_DIR: runtime.cwd },
        timeoutMs: spec.timeoutSeconds * 1000,
        signal: context.signal,
      });
      if (result.timedOut) return { notice: `hook użytkownika przekroczył limit ${spec.timeoutSeconds} s: ${spec.command}` };
      return decisionFromResult(result, payload, context.target);
    },
  };
}

/**
 * Funkcja rejestruje hooki użytkownika w rejestrze i zwraca funkcję wycofującą wszystkie rejestracje.
 */
function registerUserHooks(registry: HookRegistry, specs: readonly UserHookSpec[], runtime: UserHookRuntime): () => void {
  const forgets = specs.map((spec) => registry.register(spec.event, handlerFor(spec, runtime)));
  return () => {
    for (const forget of forgets) forget();
  };
}

export { DEFAULT_TIMEOUT_SECONDS, decisionFromResult, loadUserHooks, matcherCovers, parseUserHooks, registerUserHooks, spawnCommand, userHookFiles };
export type { CommandRequest, CommandResult, CommandRunner, LoadedUserHooks, UserHookRuntime, UserHookSources, UserHookSpec };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
