// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Klucze konfiguracji sektora planu: grupa PLAN i jej odczyt z wstrzykiwanego środowiska.

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

const PLAN = defineGroup("PLAN", {
  DIRECTORY: { kind: "string", fallback: ".danaco/plans" },
  FILE_SUFFIX: { kind: "string", fallback: ".md" },
  MAX_STEPS: { kind: "number", fallback: 200 },
  MAX_PLAN_BYTES: { kind: "number", fallback: 32768 },
  MAX_SHOWN_BYTES: { kind: "number", fallback: 200000 },
  SLUG_WORDS: { kind: "number", fallback: 4 },
  SLUG_MAX_LENGTH: { kind: "number", fallback: 40 },
  SLUG_COLLISION_RETRIES: { kind: "number", fallback: 10 },
  FULL_REMINDER_EVERY: { kind: "number", fallback: 5 },
  TURNS_BETWEEN_REMINDERS: { kind: "number", fallback: 3 },
  APPROVAL_REQUIRED: { kind: "boolean", fallback: true },
  AUTO_EXIT_ON_APPROVE: { kind: "boolean", fallback: true },
  RETURN_MODE: { kind: "string", fallback: "default" },
});

/** returnMode to tryb uprawnień przywracany po wyjściu z planu. */
interface PlanConfig {
  readonly directory: string;
  readonly fileSuffix: string;
  readonly maxSteps: number;
  readonly maxPlanBytes: number;
  readonly maxShownBytes: number;
  readonly slugWords: number;
  readonly slugMaxLength: number;
  readonly slugCollisionRetries: number;
  readonly fullReminderEvery: number;
  readonly turnsBetweenReminders: number;
  readonly approvalRequired: boolean;
  readonly autoExitOnApprove: boolean;
  readonly returnMode: string;
}

/** Środowisko jest zawsze parametrem (bez process.env); brak wartości daje domyślne z grupy. */
function resolvePlanConfig(env: EnvSource): PlanConfig {
  const plan = readGroup(PLAN, env);
  return {
    directory: plan.DIRECTORY,
    fileSuffix: plan.FILE_SUFFIX,
    maxSteps: plan.MAX_STEPS,
    maxPlanBytes: plan.MAX_PLAN_BYTES,
    maxShownBytes: plan.MAX_SHOWN_BYTES,
    slugWords: plan.SLUG_WORDS,
    slugMaxLength: plan.SLUG_MAX_LENGTH,
    slugCollisionRetries: plan.SLUG_COLLISION_RETRIES,
    fullReminderEvery: plan.FULL_REMINDER_EVERY,
    turnsBetweenReminders: plan.TURNS_BETWEEN_REMINDERS,
    approvalRequired: plan.APPROVAL_REQUIRED,
    autoExitOnApprove: plan.AUTO_EXIT_ON_APPROVE,
    returnMode: plan.RETURN_MODE,
  };
}

export { PLAN, resolvePlanConfig };
export type { PlanConfig };
