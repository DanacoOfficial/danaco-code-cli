// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { formatDuration } from "./clock.ts";
import type { WorkState } from "./contract.ts";

interface EventBase {
  id: string;
  tool: string;
  command: string | null;
  at: number;
  text: string;
}

interface ResultEvent extends EventBase {
  type: "result";
  state: Exclude<WorkState, "queued" | "running">;
  isError: boolean;
  chars: number;
  omitted: number;
  resultPath: string;
  durationMs: number;
  data?: unknown;
  /** Model podglądu dla Operatora przekazany przez narzędzie (`ToolResult.view`); rdzeń go nie interpretuje. */
  view?: unknown;
  exitCode?: number | null;
  signal?: string | null;
  /** `true` oznacza zadanie utracone, którego nie zlecił odbiorca zdarzenia. */
  foreign?: boolean;
}

interface TimerEvent extends EventBase {
  type: "timer";
  elapsedMs: number;
  intervalMs: number;
}

interface StatusEvent extends EventBase {
  type: "status";
  state: WorkState;
  elapsedMs: number;
  note: string;
}

interface NoticeEvent extends EventBase {
  type: "notice";
  topic: string;
  chars: number;
  omitted: number;
  noticePath: string;
  data?: unknown;
}

/** Wiadomość Operatora dla agenta; wysyła ją wyłącznie kod Code CLI przez `Executor.operatorMessage`. */
interface OperatorEvent extends EventBase {
  type: "operator";
  chars: number;
  messagePath: string;
  data?: unknown;
}

/** Wiadomość asystenta bocznego dla agenta; nie jest wiadomością Operatora. */
interface AssistantEvent extends EventBase {
  type: "assistant";
  actor: string;
  chars: number;
  messagePath: string;
  data?: unknown;
}

/** Eskalacja do Operatora; Code CLI nie przekazuje jej agentowi. */
interface EscalationEvent extends EventBase {
  type: "escalation";
  role: "operator";
  topic: string;
  chars: number;
  data?: unknown;
}

type DefinitionReason = "first_call" | "invalid_arguments" | "explicit" | "compaction";

/** Schemat i skill narzędzia doręczane na żądanie; `id` to identyfikator zadania albo `definition-N`. */
interface DefinitionEvent extends EventBase {
  type: "definition";
  plugin: string;
  reason: DefinitionReason;
  chars: number;
  omitted: number;
  definitionPath: string;
  skill: boolean;
}

type DeliveryEvent = ResultEvent | TimerEvent | StatusEvent | NoticeEvent | OperatorEvent | DefinitionEvent | EscalationEvent | AssistantEvent;

interface DeliveryChannel {
  deliver(event: DeliveryEvent): void;
}

/** Potwierdzenie przyjęcia wywołania zwracane natychmiast; wynik nadejdzie zdarzeniem. */
interface Receipt {
  accepted: boolean;
  id: string | null;
  tool: string;
  command: string | null;
  state: "queued" | "running" | "rejected";
  text: string;
  error?: { code: string; message: string; hint: string };
  /** Plik definicji doręczonej zdarzeniem `definition`. */
  definitionPath?: string;
}

interface OperatorMessage {
  id: string;
  text: string;
  actor?: string;
  tool?: string;
  command?: string | null;
  messagePath?: string;
  data?: unknown;
}

function label(event: EventBase): string {
  return event.id + " " + event.tool + (event.command === null ? "" : " " + event.command);
}

function timerText(event: Omit<TimerEvent, "text">): string {
  return label({ ...event, text: "" }) + ": działa " + formatDuration(event.elapsedMs) + "; wynik zostanie doręczony samoczynnie, stan co " + formatDuration(event.intervalMs) + ".";
}

function statusText(event: Omit<StatusEvent, "text">): string {
  const state = event.state === "queued" ? "w kolejce" : "działa";
  return label({ ...event, text: "" }) + ": " + state + " " + formatDuration(event.elapsedMs) + (event.note === "" ? "" : "; " + event.note);
}

function eventHeading(event: DeliveryEvent): string {
  if (event.type === "operator") return "Operator " + event.id;
  if (event.type === "assistant") return "Asystent " + event.actor + " " + event.id;
  if (event.type === "escalation") return "Eskalacja do Operatora " + event.id + " [" + event.topic + "]";
  if (event.type === "notice") return label(event) + " [" + (event.topic === "" ? "notice" : event.topic) + "]";
  if (event.type === "definition") return event.id + " " + event.tool + " [definicja]";
  if (event.type !== "result") return "";
  const exit = event.exitCode === undefined || event.exitCode === null ? "" : ", kod " + event.exitCode;
  return label(event) + " [" + event.state + exit + ", " + formatDuration(event.durationMs) + "]";
}

export { timerText, statusText, eventHeading };
export type { ResultEvent, TimerEvent, StatusEvent, NoticeEvent, OperatorEvent, DefinitionEvent, EscalationEvent, AssistantEvent, DefinitionReason, OperatorMessage, DeliveryEvent, DeliveryChannel, Receipt };
