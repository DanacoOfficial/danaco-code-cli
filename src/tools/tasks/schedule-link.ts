// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Powiązanie zadań z harmonogramem: rejestr łączy numer zadania z wyzwalaczem czasowym albo
// zdarzeniowym (ScheduleWakeup) lub z identyfikatorem zadania crona. Moduł jest niezależny od
// magazynu zadań; integrator utrwala powiązanie w metadanych zadania przez enkoder i dekoder.

import { err, ok } from "../../shared/index.ts";
import type { Result } from "../../shared/index.ts";
import { ToolError } from "../tool.ts";
import type { ScheduleRequest, TaskScheduleLink, WakeTrigger } from "../../agents/shared-types.ts";

const METADATA_KEY = "scheduleLink";

function validateTrigger(trigger: WakeTrigger): Result<WakeTrigger, ToolError> {
  if (trigger.kind === "time") {
    if (!Number.isFinite(trigger.atMs) || trigger.atMs <= 0)
      return err(new ToolError("invalid_argument", "A time trigger needs a positive atMs timestamp in milliseconds."));
    return ok(trigger);
  }
  if (typeof trigger.event !== "string" || trigger.event.trim() === "")
    return err(new ToolError("invalid_argument", "An event trigger needs a non-empty event name."));
  return ok({ kind: "event", event: trigger.event.trim() });
}

function validateTaskScheduleLink(link: TaskScheduleLink): Result<TaskScheduleLink, ToolError> {
  const taskId = typeof link.taskId === "string" ? link.taskId.trim() : "";
  if (taskId === "") return err(new ToolError("invalid_argument", "Field taskId is required."));
  if (link.cronId !== undefined && (typeof link.cronId !== "string" || link.cronId.trim() === ""))
    return err(new ToolError("invalid_argument", "Field cronId must be a non-empty string when provided."));
  const clean: TaskScheduleLink = { taskId };
  if (link.cronId !== undefined) clean.cronId = link.cronId.trim();
  if (link.trigger !== undefined) {
    const checked = validateTrigger(link.trigger);
    if (!checked.ok) return checked;
    clean.trigger = checked.value;
  }
  return ok(clean);
}

function isLinkDue(link: TaskScheduleLink, nowMs: number): boolean {
  return link.trigger !== undefined && link.trigger.kind === "time" && link.trigger.atMs <= nowMs;
}

/** Zamienia powiązanie na zlecenie ScheduleWakeup; bez wyzwalacza nie ma czego zlecić. */
function linkToScheduleRequest(link: TaskScheduleLink, prompt: string): Result<ScheduleRequest, ToolError> {
  if (link.trigger === undefined)
    return err(new ToolError("invalid_argument", "The task has no trigger; attach a time or event trigger before scheduling."));
  const request: ScheduleRequest = { trigger: link.trigger };
  const text = prompt.trim();
  if (text !== "") request.prompt = text;
  return ok(request);
}

/** Serializuje powiązanie do wartości metadanych zadania (bez numeru zadania). */
function encodeScheduleLink(link: TaskScheduleLink): Record<string, unknown> {
  const value: Record<string, unknown> = {};
  if (link.trigger !== undefined) value["trigger"] = link.trigger;
  if (link.cronId !== undefined) value["cronId"] = link.cronId;
  return value;
}

/** Odczytuje powiązanie z metadanych zadania; nieznany kształt daje `undefined`. */
function decodeScheduleLink(taskId: string, metadata: Record<string, unknown> | undefined): TaskScheduleLink | undefined {
  const raw = metadata?.[METADATA_KEY];
  if (raw === undefined || raw === null || typeof raw !== "object") return undefined;
  const value = raw as Record<string, unknown>;
  const candidate: TaskScheduleLink = { taskId };
  if (typeof value["cronId"] === "string") candidate.cronId = value["cronId"];
  if (isTrigger(value["trigger"])) candidate.trigger = value["trigger"];
  const checked = validateTaskScheduleLink(candidate);
  return checked.ok ? checked.value : undefined;
}

function isTrigger(value: unknown): value is WakeTrigger {
  if (typeof value !== "object" || value === null) return false;
  const trigger = value as Record<string, unknown>;
  if (trigger["kind"] === "time") return typeof trigger["atMs"] === "number";
  return trigger["kind"] === "event" && typeof trigger["event"] === "string";
}

/** Rejestr powiązań w pamięci: jedno powiązanie na numer zadania. */
class TaskScheduleRegistry {
  readonly #links = new Map<string, TaskScheduleLink>();

  /** Zapisuje powiązanie po walidacji; nadpisuje wcześniejsze dla tego samego numeru zadania. */
  link(link: TaskScheduleLink): Result<TaskScheduleLink, ToolError> {
    const checked = validateTaskScheduleLink(link);
    if (!checked.ok) return checked;
    this.#links.set(checked.value.taskId, checked.value);
    return checked;
  }

  get(taskId: string): TaskScheduleLink | undefined {
    return this.#links.get(taskId);
  }

  unlink(taskId: string): boolean {
    return this.#links.delete(taskId);
  }

  list(): TaskScheduleLink[] {
    return [...this.#links.values()];
  }

  /** Powiązania czasowe, których termin już minął; kolejność jak przy wstawianiu. */
  due(nowMs: number): TaskScheduleLink[] {
    return this.list().filter((link) => isLinkDue(link, nowMs));
  }
}

export {
  METADATA_KEY,
  validateTaskScheduleLink,
  isLinkDue,
  linkToScheduleRequest,
  encodeScheduleLink,
  decodeScheduleLink,
  TaskScheduleRegistry,
};
