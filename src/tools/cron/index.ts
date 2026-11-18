// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Punkt wejścia podsystemu cron. Odpowiada za zestaw narzędzi CronCreate, CronList, CronDelete,
// rejestrację w rejestrze narzędzi oraz nazwane eksporty składników podsystemu.

import type { Result } from "../../shared/index.ts";
import { ok } from "../../shared/index.ts";
import type { ToolDefinition, ToolError, ToolRegistry } from "../tool.ts";
import { createCronTools } from "./tools.ts";

// --- Zestaw narzędzi i rejestracja ---
/**
 * Narzędzia podsystemu cron na domyślnej usłudze: katalog sesji i środowisko z kontekstu wywołania,
 * granice schematu z wartości domyślnych grupy `TOOLS_CRON`.
 */
const CRON_TOOLS: ToolDefinition[] = createCronTools({});

/**
 * Rejestruje narzędzia cron w rejestrze; zatrzymuje się na pierwszej kolizji nazwy i zwraca jej
 * błąd.
 */
function registerCron(registry: ToolRegistry, tools: ToolDefinition[] = CRON_TOOLS): Result<void, ToolError> {
  for (const tool of tools) {
    const result = registry.register(tool);
    if (!result.ok) return result;
  }
  return ok(undefined);
}

export { CRON_TOOLS, registerCron };
export { createCronTools, cachedResolver, CREATE, LIST, DELETE, STATES, jobRow, jobView } from "./tools.ts";
export type { ServiceResolver } from "./tools.ts";
export { createCronService } from "./service.ts";
export type { CronService, CronServiceOptions } from "./service.ts";
export { TOOLS_CRON, readCronSettings } from "./settings.ts";
export type { CronSettings } from "./settings.ts";
export { ScheduleError, parseSchedule, nextAfter, parseExpiry } from "./schedule.ts";
export type { Schedule, ScheduleLimits } from "./schedule.ts";
export { CronStore, Document, StoreError } from "./store.ts";
export type { BashAction, CronAction, CronJob, JobState, MessageAction } from "./store.ts";
export { CronActions, RUN_TOOL } from "./actions.ts";
export type { ClaimedJob, RunHandle, MessageHandle } from "./actions.ts";
export { CronScheduler } from "./scheduler.ts";
export { CronJobs, actionText } from "./jobs.ts";
export type { CreateSpec, ListFilter } from "./jobs.ts";
export { MemorySink, silentSink } from "./sink.ts";
export type { CronEvent, CronSink, CronAuditRecord } from "./sink.ts";
export { defaultPathGuard } from "./guard.ts";
export type { PathGuard } from "./guard.ts";
export { formatTime, parseTime } from "./time.ts";
export { acquireLock, tryLock, LockError } from "./locks.ts";
export type { FileLock } from "./locks.ts";
