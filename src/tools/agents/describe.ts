// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł opisu tekstowego agenta. Odpowiada za komunikat o agencie w układzie pierwowzoru
// (cel, zadanie, wiadomość, podagent, konto, proces, ostatni krok, wynik skrócony albo pełny),
// wykaz agentów, nazwy stanów i zegar postępu.

import { FINAL_STATES, WORKING_STATES, duration, truncate } from "./store.ts";
import type { AgentRecord, AgentState, AgentStore, MailboxMessage } from "./store.ts";
import type { AgentsSettings } from "./config.ts";

// --- Etykiety stanów ---
/** Etykiety stanów w tekście wyniku. */
const STATE_LABELS: Record<AgentState, string> = {
  starting: "starting",
  working: "working",
  ready: "ready (waiting for a message)",
  finished: "finished",
  error: "error",
  stopped: "stopped",
};

/** Filtry `AgentList.state` i stany, które obejmują (`null` = wszystkie). */
const LIST_FILTERS: Record<string, readonly AgentState[] | null> = {
  all: null,
  working: WORKING_STATES,
  finished: ["ready", "finished"],
  failed: ["error"],
  stopped: ["stopped"],
  error: ["error"],
  starting: ["starting"],
  ready: ["ready"],
};

/** Nadawca wiadomości agenta głównego sesji zlecającej. */
const MAIN_AGENT = "main agent";

// --- Odsyłacz do pliku w zadaniu albo wiadomości ---
/** Słowa dopuszczone obok ścieżki w odsyłaczu do pliku (słownik pierwowzoru). */
const REFERENCE_WORDS = new Set(
  ("zadanie zadania zadaniu zadaniem treść treści plik pliku pliki plikiem w we z ze zob zobacz patrz opis opisu instrukcja " +
    "instrukcje instrukcji wykonaj wykonać przeczytaj przeczytać zgodnie według wg i oraz do na raport raportu wynik wyniku").split(" "),
);

/** Wzorzec ścieżki bezwzględnej albo `~/…` w tekście. */
const PATH_TOKEN = /(?:~|\/)[^\s"'`<>|]+/g;

/** Ścieżka pliku, gdy tekst jest jednowierszowym odsyłaczem do jednego pliku; inaczej `null`. */
function fileReference(text: string, settings: AgentsSettings): string | null {
  const flat = text.trim();
  if (flat.length === 0 || flat.includes("\n") || flat.length > settings.REFERENCE_MAX_CHARS) return null;
  const paths = flat.match(PATH_TOKEN) ?? [];
  const first = paths[0];
  if (paths.length !== 1 || first === undefined || !first.slice(1).includes("/")) return null;
  const others = flat.replace(first, " ").split(/\s+/).map((word) => word.replace(/^[.,:;()—–\-=>"']+|[.,:;()—–\-=>"']+$/g, "").toLowerCase());
  const meaningful = others.filter((word) => word.length > 0);
  return meaningful.every((word) => REFERENCE_WORDS.has(word)) && meaningful.length <= settings.REFERENCE_MAX_WORDS ? first : null;
}

/** Pozycja `etykieta: treść`; kolejne wiersze wcięte, żeby pozycja była jednym blokiem. */
function labeled(label: string, text: string): string {
  const lines = text.split("\n");
  const head = label + ": " + (lines[0] ?? "");
  return head + lines.slice(1).map((line) => (line.trim().length > 0 ? "\n  " + line : "\n")).join("");
}

/** Wiersz zadania: ścieżka dla odsyłacza, inaczej pełna treść. */
function taskItem(task: string, settings: AgentsSettings): string {
  const path = fileReference(task, settings);
  if (path !== null) return "task: " + path;
  return labeled("task", task.trim().length > 0 ? task.trim() : "-");
}

/** Godzina `GG:MM UTC` z czasu ISO; pusty tekst przy złym formacie. */
function clockOf(iso: string): string {
  const match = /T(\d{2}):(\d{2})/.exec(iso);
  return match === null ? "" : match[1] + ":" + match[2] + " UTC";
}

/** Wiersz wiadomości z nadawcą i godziną ze wpisu skrzynki. */
function messageItem(message: MailboxMessage, settings: AgentsSettings): string {
  const meta = [message.from.length > 0 ? "from " + message.from : "", clockOf(message.at)].filter((part) => part.length > 0);
  const label = "message" + (meta.length > 0 ? " (" + meta.join(", ") + ")" : "");
  const path = fileReference(message.text, settings);
  if (path !== null) return label + ": " + path;
  return labeled(label, message.text.trim().length > 0 ? message.text.trim() : "-");
}

// --- Skracanie wyniku ---
/** Wynik skrócony do limitu wierszy i znaków; drugi element: czy skrócono. */
function truncateResult(text: string, settings: AgentsSettings): [string, boolean] {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  let shortened = lines.slice(0, settings.RESULT_MAX_LINES).join("\n");
  if (shortened.length > settings.RESULT_MAX_CHARS) shortened = shortened.slice(0, settings.RESULT_MAX_CHARS);
  return [shortened, shortened !== text.replace(/\n+$/, "")];
}

// --- Opis agenta ---
/** Opcje opisu: z zadaniem, z wynikiem, pełny wynik, właśnie wysłana wiadomość. */
interface DescribeOptions {
  withResult: boolean;
  full?: boolean;
  withTask?: boolean;
  message?: string;
  messageFrom?: string;
  workingInSession?: number;
}

/** Wiersze nagłówka: cel, zadanie, wiadomość, podagent, konto, proces. */
function headerBlock(record: AgentRecord, settings: AgentsSettings, nowMs: number, options: DescribeOptions): string[] {
  const lines = [labeled("goal", record.description || truncate(record.task, settings.GOAL_LIMIT) || "-")];
  if (options.withTask ?? options.withResult) lines.push(taskItem(record.task, settings));
  if (options.message !== undefined && options.message.length > 0)
    lines.push(messageItem({ from: options.messageFrom ?? MAIN_AGENT, at: new Date(nowMs).toISOString(), text: options.message }, settings));
  const counters = "#" + String(record.number) + (options.workingInSession !== undefined ? " (K" + String(options.workingInSession) + ")" : "");
  lines.push("subagent: " + counters + " | type: " + record.type + " | state: " + STATE_LABELS[record.state]);
  lines.push("account: " + (record.modelAccount ?? "-") + " | model: " + settings.MODEL_LABEL + (options.full === true ? " | level: " + record.model : "") + " | system account: " + record.systemAccount);
  lines.push("process: background " + (record.runnerPid ?? "-") + ", Code CLI " + (record.processPid ?? "-") + " | time: " + duration(record, nowMs) + " | turns: " + String(record.turns));
  return lines;
}

/** Wiersze wyniku: pełny do limitu albo skrócony z odesłaniem do pliku. */
function resultLines(record: AgentRecord, store: AgentStore, settings: AgentsSettings, full: boolean): string[] {
  const lines: string[] = [];
  const content = record.result;
  if (full) {
    const shown = content.slice(0, settings.FULL_RESULT_LIMIT);
    lines.push("", "result:", shown);
    if (content.length > shown.length)
      lines.push("[shown " + String(shown.length) + " of " + String(content.length) + " characters; full content in file: " + store.writeResultFile(record.number, content) + "]");
    return lines;
  }
  const [shortened, cut] = truncateResult(content, settings);
  lines.push("", "result" + (cut ? " (truncated to " + String(settings.RESULT_MAX_LINES) + " lines / " + String(settings.RESULT_MAX_CHARS) + " characters)" : "") + ":", shortened);
  lines.push("Full result in file: " + store.writeResultFile(record.number, content) + (cut ? " (or AgentResult with full=true)." : "."));
  return lines;
}

/**
 * Komunikat o agencie dla `AgentStart`, `AgentResult`, `AgentSend` i `AgentStop`: nagłówek,
 * ostatni krok, wiersz roli, prośba, błąd i wynik (gdy `withResult`).
 */
function agentDescription(record: AgentRecord, store: AgentStore, settings: AgentsSettings, nowMs: number, options: DescribeOptions): string {
  const lines = headerBlock(record, settings, nowMs, options);
  lines.push("last step: " + (record.lastStep.length > 0 ? record.lastStep : "-"));
  if (record.role.length > 0 || record.writeScope.length > 0 || record.budgetUsd > 0 || record.effort.length > 0) {
    const cost = record.totalCostUsd.toFixed(2) + (record.budgetUsd > 0 ? " of " + String(record.budgetUsd) : "") + " USD";
    lines.push("role: " + (record.roleName || "-") + ", effort: " + (record.effort || "-") + ", max turns: " + (record.maxTurns > 0 ? String(record.maxTurns) : "-") + ", cost: " + cost);
    if (record.writeScope.length > 0) lines.push("write scope: " + record.writeScope.join(", "));
    if (record.worktree) lines.push("worktree: separate working tree");
  }
  if (record.lastRequest !== null)
    lines.push("request to the main agent (" + (record.lastRequest.at || "-") + "): " + truncate(record.lastRequest.text, settings.REQUEST_MAX));
  if (record.error.length > 0) lines.push("error: " + record.error);
  if (options.withResult && record.result.length > 0) lines.push(...resultLines(record, store, settings, options.full === true));
  else if (WORKING_STATES.includes(record.state)) lines.push("Work in progress; result: AgentResult with wait_s or a notification at the nearest step.");
  return lines.join("\n");
}

// --- Wykaz agentów ---
/** Agenci sesji w stanie z filtru `state`. */
function selectAgents(records: AgentRecord[], state: string): AgentRecord[] {
  const allowed = LIST_FILTERS[state];
  return allowed === null || allowed === undefined ? records : records.filter((record) => allowed.includes(record.state));
}

/** Tekst wykazu `AgentList` dla już przefiltrowanych agentów. */
function listRender(state: string, records: AgentRecord[], store: AgentStore, settings: AgentsSettings, nowMs: number): string {
  if (records.length === 0)
    return state !== "all" ? "Agents of this session in state " + state + ": none." : "Agents of this session: none. AgentStart starts an agent.";
  const lines = ["Agents of this session (" + String(records.length) + ", filter " + state + "); agent result: AgentResult."];
  for (const record of records) {
    const line = "- #" + String(record.number) + " " + record.state + ": " + truncate(record.description || record.task, settings.GOAL_LIMIT) +
      " | type " + (record.type || "-") + " | model " + settings.MODEL_LABEL + " | time " + duration(record, nowMs) +
      " | cost " + record.totalCostUsd.toFixed(2) + " USD" + (store.hasResultFile(record.number) ? " | result: " + store.resultPath(record.number) : "");
    lines.push(line);
  }
  return lines.join("\n");
}

// --- Zegar postępu ---
/** Czas `M:SS` albo `H:MM:SS` jako `hh:mm:ss`; inny format daje `-`. */
function resultClock(text: string): string {
  const parts = text.split(":");
  if ((parts.length !== 2 && parts.length !== 3) || !parts.every((part) => /^\d+$/.test(part))) return "-";
  const numbers = (parts.length === 2 ? [0, ...parts] : parts).map(Number);
  return numbers.map((value) => String(value).padStart(2, "0")).join(":");
}

/** Czy agent jest w stanie końcowym. */
function isFinal(state: AgentState): boolean {
  return FINAL_STATES.includes(state);
}

export { LIST_FILTERS, MAIN_AGENT, STATE_LABELS, agentDescription, fileReference, isFinal, labeled, listRender, resultClock, selectAgents, truncateResult };
export type { DescribeOptions };
