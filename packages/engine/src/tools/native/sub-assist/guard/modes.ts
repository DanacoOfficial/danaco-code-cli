// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/guard/modes.ts
// Responsibility:   Moduł modes.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { EnvSource } from "../../core/index.ts";
import { guardOf } from "../shared/profile.ts";
import type { AssistantProfile, GuardAutonomy, GuardDriver, GuardMode } from "../shared/profile.ts";
import { PREFIX, numberSetting } from "../shared/settings.ts";

/** Wybór Operatora zapisany w stanie okna; `null` oznacza wartość ze zmiennej albo z profilu. */
interface ModeChoice {
  mode: GuardMode | null;
  autonomy: GuardAutonomy | null;
  changed_at: number | null;
  /** To sposób uruchamiania ocen modelu i odstęp oceny okresowej w minutach. */
  trigger?: GuardTrigger | null;
  every_min?: number | null;
}

/** To sposób uruchamiania ocen: forma profilu albo okresowo z harmonogramu. */
type GuardTrigger = GuardDriver | "periodic";

type ModeSource = "session" | "variable" | "profile";

interface EffectiveModes {
  mode: GuardMode;
  autonomy: GuardAutonomy;
  source: { mode: ModeSource; autonomy: ModeSource };
}

interface EffectiveTrigger {
  trigger: GuardTrigger;
  every_min: number;
  source: { trigger: ModeSource; every_min: ModeSource };
}

/** Sposób działający w tym procesie; `connected` podaje, czy harmonogram i sterownik są podłączone. */
interface WorkingTrigger extends EffectiveTrigger {
  connected: boolean;
}

/** Ustawienia Operatora mechanizmu guard; żadne nie zmienia modelu ani limitu tokenów. */
interface GuardSettings {
  queueEvents: number;
  eventChars: number;
  batchChars: number;
  assessTimeS: number;
  turnsKeep: number;
  historyKeep: number;
  retryDelayMs: number;
  reportedKeep: number;
}

const MODES: readonly GuardMode[] = ["watch", "on_demand"];
const AUTONOMIES: readonly GuardAutonomy[] = ["auto", "consent"];
const MODE_LABELS: Record<GuardMode, string> = { watch: "czuwanie", on_demand: "na żądanie" };
const AUTONOMY_LABELS: Record<GuardAutonomy, string> = { auto: "samodzielnie", consent: "za zgodą Operatora" };

const PERIODIC: GuardTrigger = "periodic";
const EVERY_MIN_DEFAULT = 10;
const EVERY_MIN_MAX = 1440;
const TRIGGER_LABELS: Record<GuardTrigger, string> = { parallel: "równolegle z turą", turn_end: "po zakończonej turze", periodic: "okresowo" };

/** To sposoby dostępne dla profilu: forma domyślna i okresowy. */
function triggersOf(profile: AssistantProfile): readonly GuardTrigger[] {
  return [guardOf(profile).driver, PERIODIC];
}

/** To nazwy zmiennych sposobu uruchamiania, na przykład `DANACO_CODE_CLI_TOOLS_SUB_ASSIST_SUBCOR_TRIGGER`. */
function triggerVariables(profile: AssistantProfile): { trigger: string; every_min: string } {
  const stem = PREFIX + profile.id.toUpperCase() + "_";
  return { trigger: stem + "TRIGGER", every_min: stem + "EVERY_MIN" };
}

function minutes(raw: unknown): number | null {
  const value = typeof raw === "number" ? raw : Number(String(raw ?? "").trim() || Number.NaN);
  return Number.isInteger(value) && value >= 1 && value <= EVERY_MIN_MAX ? value : null;
}

/** To sposób obowiązujący: wybór Operatora w sesji, potem zmienna środowiska, potem forma profilu. */
function effectiveTrigger(profile: AssistantProfile, env: EnvSource, choice: ModeChoice): EffectiveTrigger {
  const names = triggerVariables(profile);
  const picked = choice.trigger ?? null;
  const fromEnv = chosen(env[names.trigger], triggersOf(profile));
  const span = minutes(choice.every_min);
  const envSpan = minutes(env[names.every_min]);
  return {
    trigger: (picked !== null && triggersOf(profile).includes(picked) ? picked : null) ?? fromEnv ?? guardOf(profile).driver,
    every_min: span ?? envSpan ?? EVERY_MIN_DEFAULT,
    source: { trigger: picked !== null ? "session" : fromEnv !== null ? "variable" : "profile", every_min: span !== null ? "session" : envSpan !== null ? "variable" : "profile" },
  };
}

function triggerText(trigger: EffectiveTrigger): string {
  return "oceny: " + TRIGGER_LABELS[trigger.trigger] + (trigger.trigger === PERIODIC ? " co " + trigger.every_min + " min" : "");
}

/** To nazwy zmiennych trybu asystenta, na przykład `DANACO_CODE_CLI_TOOLS_SUB_ASSIST_SUBCOR_MODE`. */
function modeVariables(profile: AssistantProfile): { mode: string; autonomy: string } {
  const stem = PREFIX + profile.id.toUpperCase() + "_";
  return { mode: stem + "MODE", autonomy: stem + "AUTONOMY" };
}

function chosen<T extends string>(raw: string | undefined, allowed: readonly T[]): T | null {
  const value = (raw ?? "").trim().toLowerCase();
  return allowed.includes(value as T) ? (value as T) : null;
}

/** To tryb obowiązujący: wybór Operatora w sesji, potem zmienna środowiska, potem wartość domyślna profilu. */
function effectiveModes(profile: AssistantProfile, env: EnvSource, choice: ModeChoice): EffectiveModes {
  const guard = guardOf(profile);
  const names = modeVariables(profile);
  const fromEnv = { mode: chosen(env[names.mode], MODES), autonomy: chosen(env[names.autonomy], AUTONOMIES) };
  return {
    mode: choice.mode ?? fromEnv.mode ?? guard.mode,
    autonomy: choice.autonomy ?? fromEnv.autonomy ?? guard.autonomy,
    source: {
      mode: choice.mode !== null ? "session" : fromEnv.mode !== null ? "variable" : "profile",
      autonomy: choice.autonomy !== null ? "session" : fromEnv.autonomy !== null ? "variable" : "profile",
    },
  };
}

function modesText(modes: EffectiveModes): string {
  return "tryb: " + MODE_LABELS[modes.mode] + "; interwencje: " + AUTONOMY_LABELS[modes.autonomy];
}

function readGuardSettings(env: EnvSource): GuardSettings {
  return {
    queueEvents: numberSetting(env, "GUARD_QUEUE_EVENTS", 200),
    eventChars: numberSetting(env, "GUARD_EVENT_CHARS", 2000),
    batchChars: numberSetting(env, "GUARD_BATCH_CHARS", 120_000),
    assessTimeS: numberSetting(env, "GUARD_ASSESS_TIME_S", 600),
    turnsKeep: numberSetting(env, "GUARD_TURNS_KEEP", 20),
    historyKeep: numberSetting(env, "GUARD_HISTORY_KEEP", 200),
    retryDelayMs: numberSetting(env, "GUARD_RETRY_DELAY_MS", 30_000),
    reportedKeep: numberSetting(env, "GUARD_REPORTED_KEEP", 2000),
  };
}

export { MODES, AUTONOMIES, MODE_LABELS, AUTONOMY_LABELS, PERIODIC, EVERY_MIN_DEFAULT, EVERY_MIN_MAX, TRIGGER_LABELS, modeVariables, triggerVariables, triggersOf, minutes, effectiveModes, effectiveTrigger, modesText, triggerText, readGuardSettings };
export type { ModeChoice, ModeSource, EffectiveModes, EffectiveTrigger, WorkingTrigger, GuardTrigger, GuardSettings };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
