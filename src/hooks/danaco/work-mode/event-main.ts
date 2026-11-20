// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-main.
//
// Odpowiedzialność: moduł stanowi punkt wejścia obsługi zdarzeń trybu pracy — wybiera tryb na
// podstawie argumentów, wykonuje kroki wspólne przed obsługą i po niej, ocenia reguły własne na
// wyjściu oraz eksportuje sprawy do prezentacji w panelu.
//
// Zależności: moduł messages, moduł python-format oraz moduły work-mode event-modes, event-prompt,
// event-session, event-stop, event-watch, python-string-ops, python-value i state.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { tagged } from "../messages.ts";
import { pythonStrip } from "../python-format.ts";
import { route } from "./event-modes.ts";
import { HOOK_LABEL, emit } from "./event-prompt.ts";
import { MODES_WITH_RULES, handleRules, handleSessions, rulesAfterHook } from "./event-session.ts";
import type { SessionContext } from "./event-session.ts";
import { applyVerdictsAtEvent, exportDecisions, handleStop, handleVerifier } from "./event-stop.ts";
import { handleReport, handleWatch } from "./event-watch.ts";
import type { WatchDeps } from "./event-watch.ts";
import { isValueError, pyRepr } from "./python-string-ops.ts";
import { isPyDict, parsePythonJson, pyTruthy } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { safeSession } from "./state.ts";

/** Obsługa trybu zdarzenia na kontekście, do którego trafia jej wyjście; zwraca kod wyjścia. */
type ModeHandler = (ctx: MainContext, event: PyDict) => number | Promise<number>;

/** Obsługa trybów przekazywana z zewnątrz (wiadomość, narzędzie, obserwator) i kroki wspólne. */
interface MainPorts {
  readonly handlers: { readonly prompt: ModeHandler; readonly narzedzie: ModeHandler; readonly obserwuj: (ctx: MainContext, event: PyDict, client: number | null) => number | Promise<number> };
  instantCli(args: readonly string[]): number;
  armWhenSupervisionEnabled(event: PyDict): void | Promise<void>;
  beforeEvent(event: PyDict, mode: string): { komunikat: string; praca_przed: PyValue } | Promise<{ komunikat: string; praca_przed: PyValue }>;
  costReportWritten(): boolean;
  writeCostReport(event: PyDict, session: string, reason: string): void | Promise<void>;
  resumeEnabled(state: PyDict): boolean;
  resumeRefresh(state: PyDict, session: string, cwd: string): void;
}

/** Kontekst obsługi zdarzeń trybu pracy rozszerzony o porty wejścia oraz zależności czuwania. */
interface MainContext extends SessionContext {
  readonly main: MainPorts;
  readonly watch: WatchDeps;
}

/** Nowe nazwy trybów sprowadzane do dawnych, na których opiera się obsługa. */
const ALIASES_MODES: Readonly<Record<string, string>> = { tool: "narzedzie", session: "sesja", observe: "obserwuj", verify: "weryfikuj", rules: "reguly" };

/** Wyjście hooka to połączone obiekty JSON bez separatorów, tak jak zapisuje je serwer. */
const linesText = (lines: readonly string[]): string => lines.join("");

/**
 * Wyznacza tekstowy opis wyjątku na potrzeby diagnostyki.
 *
 * @param failure Przechwycony wyjątek.
 * @returns Ślad stosu wyjątku, a przy jego braku komunikat wyjątku.
 */
function failureTrace(failure: unknown): string {
  const error = failure as Error;
  return error.stack ?? error.message;
}

/** Wejście hooka: tryb z argumentów, zdarzenie ze standardowego wejścia, kroki wspólne i wynik obsługi. */
async function main(ctx: MainContext, argv: readonly string[]): Promise<number> {
  const { deps, stop, main: ports, watch } = ctx;
  const { io } = watch;
  const first = argv.length > 1 ? (argv[1] as string) : "";
  const mode = Object.hasOwn(ALIASES_MODES, first) ? (ALIASES_MODES[first] as string) : first;
  if (mode === "command") return ports.instantCli(argv.slice(2));
  if (mode === "zglos") return handleReport(watch, argv.slice(2));
  if (mode === "czuwaj") {
    let event: PyDict;
    try {
      const parsed = parsePythonJson(io.readStdin() || "{}");
      event = isPyDict(parsed) ? parsed : {};
    } catch (failure) {
      if (!isValueError(failure) && (failure as NodeJS.ErrnoException).code === undefined) throw failure;
      return 0;
    }
    try {
      return handleWatch(watch, event, null, argv.slice(2).includes("--relay"));
    } catch (failure) {
      deps.diagnostics("czuwanie agentow: wyjatek\n" + failureTrace(failure));
      return 0;
    }
  }
  const handlers: Record<string, ModeHandler> = {
    prompt: ports.handlers.prompt,
    narzedzie: ports.handlers.narzedzie,
    stop: (inner, event) => handleStop(inner, event),
    sesja: (inner, event) => handleSessions(inner, event),
    obserwuj: (inner, event) => ports.handlers.obserwuj(inner, event, null),
    weryfikuj: (inner, event) => handleVerifier(inner, event, null),
    reguly: () => handleRules(),
  };
  const handler = Object.hasOwn(handlers, mode) ? (handlers[mode] as ModeHandler) : null;
  if (handler === null) {
    io.stderr(route(ctx, "work_mode.event.unknown_mode", { label: HOOK_LABEL, mode: pyRepr(mode) }) + "\n");
    return 0;
  }
  let raw: string;
  try {
    raw = io.readStdin();
  } catch (failure) {
    if ((failure as NodeJS.ErrnoException).code === undefined) throw failure;
    return 0;
  }
  if (!pythonStrip(raw)) return 0;
  let event: PyDict;
  try {
    const parsed = parsePythonJson(raw);
    if (!isPyDict(parsed)) return 0;
    event = parsed;
  } catch (failure) {
    if (!isValueError(failure)) throw failure;
    deps.diagnostics(route(ctx, "work_mode.event.invalid_input", { mode }));
    return 0;
  }
  const flush = (lines: string[]): void => {
    if (lines.length > 0) io.stdout(linesText(lines.splice(0)));
  };
  if (["narzedzie", "stop", "sesja"].includes(mode)) {
    try {
      await ports.armWhenSupervisionEnabled(event);
    } catch (failure) {
      deps.diagnostics("uzbrojenie nadzorcy: wyjatek\n" + failureTrace(failure));
    }
  }
  if (["prompt", "narzedzie", "sesja"].includes(mode) && stop.verifier.modeDetached() && !stop.verifier.processVerifier()) {
    try {
      applyVerdictsAtEvent(ctx, event);
    } catch (failure) {
      deps.diagnostics("werdykt weryfikatora: wyjatek\n" + failureTrace(failure));
    }
  }
  const mainAgent = ["prompt", "narzedzie", "stop"].includes(mode) && !pyTruthy(event["agent_id"]) && !stop.isSubagent() && !stop.processSupervisor() && !stop.verifier.processVerifier();
  let before: { komunikat: string; praca_przed: PyValue } = { komunikat: "", praca_przed: null };
  if (mainAgent) {
    try {
      before = await ports.beforeEvent(event, mode);
      if (before.komunikat) ctx.addition.komunikat = [ctx.addition.komunikat, tagged("GUARD", before.komunikat)].filter(Boolean).join("\n\n");
    } catch (failure) {
      deps.diagnostics("krok przed zdarzeniem: wyjatek\n" + failureTrace(failure));
    }
  }
  const buffered = MODES_WITH_RULES.includes(mode);
  const target: MainContext = buffered ? { ...ctx, output: [] } : ctx;
  let code: number;
  try {
    code = await handler(target, event);
  } catch (failure) {
    if (buffered) io.stdout(linesText(target.output));
    else flush(ctx.output);
    if (deps.env["DANACO_WORK_DEBUG"]) io.stderr(failureTrace(failure) + "\n");
    else io.stderr(route(ctx, "work_mode.event.hook_error", { label: HOOK_LABEL, mode, error: `${(failure as Error).name}(${pyRepr((failure as Error).message)})` }) + "\n");
    return 0;
  }
  if (!buffered) flush(ctx.output);
  if (mainAgent) {
    try {
      if (ctx.addition.komunikat && mode !== "prompt") {
        emit(buffered ? target : ctx, mode === "stop" ? { systemMessage: "" } : { hookSpecificOutput: { hookEventName: "PreToolUse" } });
        if (!buffered) flush(ctx.output);
      }
      const mainSession = safeSession(event["session_id"]);
      const stateAfter = deps.openStore().load(mainSession);
      const work = stateAfter["praca"];
      if (pyTruthy(before.praca_przed) && !ports.costReportWritten() && !(isPyDict(work) ? pyTruthy(work["wlaczona"]) : false)) {
        await ports.writeCostReport(event, mainSession, route(ctx, "work_mode.event.cost_reason_end"));
      }
      if (ports.resumeEnabled(stateAfter) && (mode === "prompt" || mode === "stop")) {
        ports.resumeRefresh(stateAfter, pyTruthy(event["session_id"]) ? String(event["session_id"]) : mainSession, pyTruthy(event["cwd"]) ? String(event["cwd"]) : "");
      }
    } catch (failure) {
      deps.diagnostics("krok po zdarzeniu: wyjatek\n" + failureTrace(failure));
    }
  }
  if (buffered) io.stdout(rulesAfterHook(ctx, event, linesText(target.output)));
  if ((mode === "prompt" || mode === "stop") && !stop.verifier.processVerifier()) {
    try {
      exportDecisions(ctx, event);
    } catch (failure) {
      deps.diagnostics("eksport spraw: wyjatek\n" + failureTrace(failure));
    }
  }
  return code;
}

export { ALIASES_MODES, main };
export type { MainPorts, MainContext, ModeHandler };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
