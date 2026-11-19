// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Hook sesji kont Danaco Official. Przy każdym zdarzeniu sesji odnajduje albo zakłada katalog
// sesji, uaktualnia session.json pod blokadą pliku, bo zdarzenia jednej sesji przychodzą
// równolegle, i oddaje modelowi wskazanie katalogu, README i celu. Zmienne sesji wracają jako
// mapa, bo Code CLI samo ustawia środowisko narzędzi zamiast dopisywać je do pliku środowiska
// klienta.

import { basename, join } from "node:path";
import { flockFileLock } from "../../../../shared/file-lock.ts";
import { pythonJson, pythonJsonPretty } from "../../../../shared/python-json.ts";
import { errorRepr, passed } from "../../hook-run.ts";
import type { HookRun } from "../../hook-run.ts";
import type { HookOutput } from "../../messages.ts";
import { SESSION_PATTERN, buildContext, isRecord, lexists, log, msg, readJson, saveAtomically, share, teraz } from "./context.ts";
import type { SessionContext, SessionHookDeps } from "./context.ts";
import { completeReadme, createDirectoryTree, findDirectory, readTarget, takeCwdContext } from "./layout.ts";
import { handleTitle, isBackground, semanticTitle } from "./title.ts";
import { sessionName, synchronize } from "./transcript.ts";

/** Wynik hooka sesji: wynik jak z programu hooka oraz zmienne sesji (`null` usuwa zmienną). */
interface SessionHookRun extends HookRun {
  variables?: Record<string, string | null>;
}

// Oryginał woła .get na zdarzeniu, więc zdarzenie inne niż obiekt kończy się błędem
// AttributeError z nazwą typu Pythona, który trafia do dziennika systemowego.
class AttributeError extends Error {
  override name = "AttributeError";
}

function pythonTypeName(value: unknown): string {
  if (value === null) return "NoneType";
  if (Array.isArray(value)) return "list";
  if (typeof value === "string") return "str";
  if (typeof value === "boolean") return "bool";
  if (typeof value === "number") return Number.isInteger(value) ? "int" : "float";
  return "dict";
}

const CREATING_EVENTS = ["SessionStart", "SubagentStart", "UserPromptSubmit", "Stop", "StopFailure", "PreCompact"];

function updateState(ctx: SessionContext, event: string, data: Record<string, unknown>, session: Record<string, unknown>, directory: string): void {
  if (event === "StopFailure") {
    const error = data["error"] || data["error_type"] || data["reason"] || msg(ctx, "session_hook.state_api_error");
    session["stan"] = msg(ctx, "session_hook.state_interrupted", { error: Array.from(pythonJson(error)).slice(0, 300).join("") });
    log(ctx, msg(ctx, "session_hook.log_stop_failure", { directory, state: session["stan"] as string }));
  } else if (event === "SessionEnd") {
    const previous = (session["stan"] ?? "") as string;
    const reason = "reason" in data ? data["reason"] : "?";
    session["stan"] = msg(ctx, "session_hook.state_finished", { reason: typeof reason === "number" ? reason : String(reason) });
    if (previous.startsWith(msg(ctx, "session_hook.state_prefix_interrupted")))
      session["stan"] = (session["stan"] as string) + msg(ctx, "session_hook.state_after_error", { previous });
  } else if (event === "SessionStart" || event === "Stop") {
    session["stan"] = msg(ctx, "session_hook.state_active");
    if (event === "SessionStart") Object.assign(session, ctx.deps.system.marker());
  }
}

function sessionVariables(ctx: SessionContext, directory: string, sid: string, session: Record<string, unknown>): Record<string, string | null> {
  const variables: Record<string, string | null> = {};
  if (directory) variables["DANACO_SESSION"] = directory;
  if (!isBackground(ctx)) {
    variables["DANACO_CODE_CLI_SESSION_ID"] = sid;
    try {
      const title = semanticTitle(ctx, sid, session);
      variables["DANACO_SESSION_TITLE"] = title || null;
    } catch (error) {
      log(ctx, msg(ctx, "session_hook.log_title", { event: "export", directory: directory || sid, error: errorRepr(error) }));
    }
  }
  return variables;
}

function handle(ctx: SessionContext, argument: string, event: unknown): SessionHookRun {
  if (event !== undefined && !isRecord(event)) throw new AttributeError(`'${pythonTypeName(event)}' object has no attribute 'get'`);
  const data = isRecord(event) ? event : {};
  const name = (data["hook_event_name"] as string) || argument;
  const sid = data["session_id"];
  const account = ctx.deps.system.account();
  if (typeof sid !== "string" || !SESSION_PATTERN.test(sid)) return passed();
  if (!ctx.accounts.includes(account) || ctx.deps.skip === true) return passed();
  let directory = findDirectory(ctx, sid);
  if (directory === undefined || !lexists(join(directory, "session.json"))) {
    if (directory === undefined && !CREATING_EVENTS.includes(name)) return passed();
    directory = createDirectoryTree(ctx, data, account);
    if (ctx.created.includes(directory)) log(ctx, msg(ctx, "session_hook.log_new_directory", { event: name, directory }));
  }
  const folder = directory;
  const sessionFile = join(folder, "session.json");
  let session: Record<string, unknown> = {};
  let title: string | null = null;
  let titleContext = "";
  flockFileLock.exclusive(join(folder, ".blokada"), () => {
    session = readJson(sessionFile);
    const stored = "transkrypt_zrodla" in session ? session["transkrypt_zrodla"] : {};
    if (!isRecord(stored)) throw new AttributeError(`'${pythonTypeName(stored)}' object has no attribute 'get'`);
    const source = (data["transcript_path"] as string) || ((stored[account] ?? "") as string);
    if (source) {
      if (!("transkrypt_zrodla" in session)) session["transkrypt_zrodla"] = {};
      (session["transkrypt_zrodla"] as Record<string, unknown>)[account] = source;
    }
    try {
      synchronize(ctx, folder, source);
    } catch (error) {
      log(ctx, msg(ctx, "session_hook.log_sync", { event: name, directory: folder, error: errorRepr(error) }));
    }
    session["ostatnia_aktywnosc"] = teraz(ctx);
    session["ostatnie_konto"] = account;
    session["ostatnie_zdarzenie"] = name;
    session["nazwa"] = sessionName(ctx, sid, source) || session["nazwa"] || basename(folder);
    try {
      const working = { ...session };
      [title, titleContext] = handleTitle(ctx, name, data, folder, sid, source, working);
      session = working;
    } catch (error) {
      title = null;
      titleContext = "";
      log(ctx, msg(ctx, "session_hook.log_title", { event: name, directory: folder, error: errorRepr(error) }));
    }
    updateState(ctx, name, data, session, folder);
    const accounts = session["konta"];
    if (!(Array.isArray(accounts) ? accounts : []).includes(account)) {
      if (!("konta" in session)) session["konta"] = [];
      (session["konta"] as unknown[]).push(account);
    }
    saveAtomically(sessionFile, pythonJsonPretty(session, 1, false));
    share(ctx, sessionFile);
    if (name === "Stop") {
      try {
        completeReadme(ctx, folder);
      } catch (error) {
        log(ctx, msg(ctx, "session_hook.log_readme", { directory: folder, error: errorRepr(error) }));
      }
    }
  });
  const result: SessionHookRun = { exitCode: 0 };
  if (name === "SessionStart" || name === "UserPromptSubmit")
    result.variables = sessionVariables(ctx, name === "SessionStart" ? folder : "", sid, session);
  if (name === "PreCompact")
    ctx.deps.state.updateGuardState(sid, (state) => {
      state["context_sent"] = false;
    });
  const cwdContext = name === "UserPromptSubmit" ? takeCwdContext(ctx, folder) : "";
  if (name === "SessionStart" || name === "SubagentStart") {
    const parts = [
      msg(ctx, "session_hook.context_directory", { directory: folder }),
      msg(ctx, "session_hook.context_readme", { directory: folder }),
      msg(ctx, "session_hook.context_results", { directory: folder }),
    ];
    const founder = session["konto_zalozenia"];
    if (name === "SessionStart" && founder && founder !== account)
      parts.push(msg(ctx, "session_hook.context_takeover", { founder: String(founder), account, directory: folder }));
    if (name === "SessionStart" && (data["source"] === "compact" || data["source"] === "resume")) {
      const goal = readTarget(folder);
      if (goal) parts.push(msg(ctx, "session_hook.context_goal", { goal }));
    }
    if (titleContext) parts.push(titleContext);
    const specific: Record<string, unknown> = { hookEventName: name, additionalContext: parts.join("\n\n") };
    if (title) specific["sessionTitle"] = title;
    result.output = { hookSpecificOutput: specific } as HookOutput;
  } else if (title || titleContext || cwdContext) {
    const specific: Record<string, unknown> = { hookEventName: name };
    if (title) specific["sessionTitle"] = title;
    const context = [cwdContext, titleContext].filter((part) => part).join("\n\n");
    if (context) specific["additionalContext"] = context;
    result.output = { hookSpecificOutput: specific } as HookOutput;
  }
  return result;
}

/**
 * Uruchamia hook sesji. Maska uprawnień 007 obowiązuje na czas obsługi, tak jak w programie
 * serwera, żeby pliki sesji były wspólne dla grupy; usterka trafia do dziennika i nie przerywa
 * sesji.
 */
function sessionHook(argument: string, event: unknown, deps: SessionHookDeps): SessionHookRun {
  const ctx = buildContext(deps);
  const previous = typeof process.umask === "function" ? process.umask(0o007) : 0;
  try {
    return handle(ctx, argument, event);
  } catch (error) {
    log(ctx, msg(ctx, "session_hook.log_error", { error: errorRepr(error) }));
    return passed();
  } finally {
    if (typeof process.umask === "function") process.umask(previous);
  }
}

export { sessionHook };
export type { SessionHookRun, SessionHookDeps };
