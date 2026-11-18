// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kluczy konfiguracji sektora planu. Odpowiada za grupę zmiennych PLAN (zmienna główna
// DANACO_CODE_CLI_PLAN, zmienne podrzędne DANACO_PLAN_<NAZWA>) i jej odczyt do typowanego obiektu
// PlanConfig z wstrzykiwanego środowiska, bez sięgania do process.env.

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

// --- Grupa zmiennych sektora planu ---
/**
 * Grupa PLAN: katalog planów, nazwa pliku planu, limit kroków, rozmiar planu, częstość przypomnień,
 * wymóg akceptacji operatora, automatyczne wyjście po zatwierdzeniu oraz tryb przywracany po
 * planie.
 */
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

// --- Typowana konfiguracja sektora ---
/**
 * Konfiguracja trybu planu po odczycie grupy PLAN. Wartości liczbowe są limitami, wartości logiczne
 * przełącznikami operatora, returnMode to tryb uprawnień przywracany po wyjściu z planu.
 */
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

// --- Odczyt konfiguracji ze wstrzykiwanego środowiska ---
/**
 * Czyta grupę PLAN z podanego środowiska i zwraca PlanConfig. Środowisko jest zawsze parametrem;
 * brak wartości daje wartości domyślne z definicji grupy.
 */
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
