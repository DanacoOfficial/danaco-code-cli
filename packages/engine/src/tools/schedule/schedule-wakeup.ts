// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/schedule/schedule-wakeup.ts
// Responsibility:   Moduł schedule-wakeup.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/schedule/schedule-wakeup — narzędzie ScheduleWakeup.
 *
 * Odpowiedzialność: moduł definiuje narzędzie ScheduleWakeup, które zleca wybudzenie sesji po
 * upływie czasu albo po zdarzeniu. Narzędzie wyłącznie planuje: buduje żądanie, ogranicza termin do
 * okna konfiguracji, a wykonanie realizuje port WakeupScheduler powiązany z podsystemem cron albo z
 * obserwatorem zdarzeń hooków.
 *
 * Zależności: moduł korzysta z konfiguracji harmonogramu oraz z typów narzędzi Code CLI.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { err, newId, ok } from "@danaco-code-cli/shared/index.ts";
import type { RandomBytes, Result } from "@danaco-code-cli/shared/index.ts";
import { keyValue, panel, viewModel } from "../../view/index.ts";
import type { KeyValueEntry, ViewNode } from "../../view/index.ts";
import { expandAutonomousLoop } from "../../engine/autonomous-loop.ts";
import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { resolveScheduleConfig } from "./keys.ts";
import type { ScheduleConfig } from "./keys.ts";
import type { ScheduleHandle, ScheduleRequest } from "../../agents/shared-types.ts";

/** To nazwa narzędzia (PascalCase, parytet z referencją). */
const WAKEUP = "ScheduleWakeup";

/** Port wykonawcy wybudzeń: narzędzie zleca, implementacja (cron albo hook) wykonuje. */
interface WakeupScheduler {
  schedule(request: ScheduleRequest): Promise<ScheduleHandle>;
  cancelAll(): Promise<number>;
  list(): Promise<ScheduleHandle[]>;
}

/** To funkcja wybierająca wykonawcę wybudzeń dla kontekstu wywołania (po katalogu sesji). */
type WakeupResolver = (context: ToolContext) => WakeupScheduler;

/** To wynik ograniczenia opóźnienia do granic konfiguracji. */
interface ClampedDelay {
  delaySeconds: number;
  wasClamped: boolean;
}

/** To rozkaz wyprowadzony z wejścia: zatrzymanie pętli albo zaplanowanie wybudzenia. */
type WakeupCommand =
  | { kind: "stop" }
  | { kind: "schedule"; request: ScheduleRequest; delay?: ClampedDelay };

/** To kształt zlecenia dla crona z żądania czasowego (bez importu typów crona). */
interface CronWakeupSpec {
  schedule: string;
  message: string;
  max_runs: 1;
  name: string;
}

/** To domyślna nazwa jednorazowego zadania crona powstałego z wybudzenia. */
const CRON_JOB_NAME = "wakeup";

/** Wykonawca pamięciowy: trzyma uchwyty w mapie; domyślny dla testów i wiązania przez integratora. */
class InMemoryWakeupScheduler implements WakeupScheduler {
  readonly #handles = new Map<string, ScheduleHandle>();
  readonly #now: () => number;
  readonly #random: RandomBytes | undefined;

  constructor(now: () => number = Date.now, random?: RandomBytes) {
    this.#now = now;
    this.#random = random;
  }

  async schedule(request: ScheduleRequest): Promise<ScheduleHandle> {
    const id = this.#random === undefined ? newId("wake-") : newId("wake-", this.#random);
    const handle: ScheduleHandle = { id, trigger: request.trigger, createdAt: this.#now() };
    this.#handles.set(id, handle);
    return handle;
  }

  async cancelAll(): Promise<number> {
    const count = this.#handles.size;
    this.#handles.clear();
    return count;
  }

  async list(): Promise<ScheduleHandle[]> {
    return [...this.#handles.values()];
  }
}

/** To resolver z pamięcią per sesja: jeden wykonawca na identyfikator sesji. */
function cachedWakeupResolver(now: () => number = Date.now): WakeupResolver {
  const bySession = new Map<string, WakeupScheduler>();
  return (context) => {
    const existing = bySession.get(context.session.id);
    if (existing !== undefined) return existing;
    const created = new InMemoryWakeupScheduler(now);
    bySession.set(context.session.id, created);
    return created;
  };
}

/** To przycięty napis z pola albo pusty napis dla braku wartości. */
function textValue(value: unknown): string {
  return value === undefined || value === null ? "" : String(value).trim();
}

/** Ogranicza opóźnienie do `[minAheadS, maxAheadS]`; `wasClamped` sygnalizuje korektę wejścia. */
function clampDelay(delaySeconds: number, config: ScheduleConfig): ClampedDelay {
  const floored = Math.floor(delaySeconds);
  const bounded = Math.min(config.maxAheadS, Math.max(config.minAheadS, floored));
  return { delaySeconds: bounded, wasClamped: bounded !== floored };
}

/** Składa zlecenie czasowe: po przycięciu opóźnienia wyznacza chwilę `atMs`. */
function timeCommand(delayRaw: unknown, reason: string, prompt: string, routine: string, nowMs: number, config: ScheduleConfig): Result<WakeupCommand, ToolError> {
  if (delayRaw === undefined || delayRaw === null || reason === "")
    return err(new ToolError("invalid_argument", "`delaySeconds` and `reason` are required when `stop` is not true."));
  if (typeof delayRaw !== "number" || !Number.isInteger(delayRaw))
    return err(new ToolError("invalid_argument", "Field delaySeconds must be an integer number of seconds."));
  if (reason.length > config.reasonMax)
    return err(new ToolError("invalid_argument", "Field reason may have up to " + config.reasonMax + " characters."));
  const delay = clampDelay(delayRaw, config);
  const request: ScheduleRequest = { trigger: { kind: "time", atMs: nowMs + delay.delaySeconds * 1000 }, prompt };
  if (routine !== "") request.routine = routine;
  return ok({ kind: "schedule", request, delay });
}

/**
 * Przetwarza wejście na rozkaz. `stop` ma pierwszeństwo; `event` daje wyzwalacz zdarzeniowy
 * (rozszerzenie), w innym razie wymagane są `delaySeconds` i `reason` jak w referencji.
 */
function parseWakeupInput(input: Record<string, unknown>, nowMs: number, config: ScheduleConfig): Result<WakeupCommand, ToolError> {
  const stop = input["stop"];
  if (stop === true) return ok({ kind: "stop" });
  if (stop !== undefined && stop !== false) return err(new ToolError("invalid_argument", "Field stop must be a boolean."));
  const prompt = textValue(input["prompt"]);
  if (prompt === "") return err(new ToolError("invalid_argument", "`prompt` is required when `stop` is not true."));
  if (prompt.length > config.promptMax) return err(new ToolError("invalid_argument", "Field prompt may have up to " + config.promptMax + " characters."));
  const routine = textValue(input["routine"]);
  const event = textValue(input["event"]);
  if (event !== "") {
    if (event.length > config.eventMax) return err(new ToolError("invalid_argument", "Field event may have up to " + config.eventMax + " characters."));
    const request: ScheduleRequest = { trigger: { kind: "event", event }, prompt };
    if (routine !== "") request.routine = routine;
    return ok({ kind: "schedule", request });
  }
  return timeCommand(input["delaySeconds"], textValue(input["reason"]), prompt, routine, nowMs, config);
}

/** Mapuje żądanie czasowe na jednorazowe zadanie crona; zdarzenia nie mają odpowiednika crona. */
function buildCronSpecForRequest(request: ScheduleRequest, nowMs: number): Result<CronWakeupSpec, ToolError> {
  if (request.trigger.kind !== "time")
    return err(new ToolError("invalid_argument", "Only time triggers map to a cron job; event triggers are handled by the hook watcher."));
  const seconds = Math.max(1, Math.round((request.trigger.atMs - nowMs) / 1000));
  return ok({ schedule: "every " + seconds + "s", message: expandAutonomousLoop(request.prompt ?? ""), max_runs: 1, name: CRON_JOB_NAME });
}

/** Pyta bramkę o zgodę; odmowa i pytanie bez zgody kończą się błędem narzędzia. */
async function requirePermission(context: ToolContext, input: Record<string, unknown>, target: string): Promise<void> {
  const decision = await context.permission({ tool: WAKEUP, sideEffects: "write", input, target });
  if (decision.behavior === "deny") throw new ToolError("permission_denied", decision.reason ?? "Permission denied for " + WAKEUP + ".");
  if (decision.behavior === "ask") throw new ToolError("permission_required", decision.reason ?? "Operator approval is required for " + WAKEUP + ".", "Ask the operator to approve the action.");
}

/** To opis narzędzia dla modelu w układzie przyjętym dla narzędzi (instrukcje, zakaz, przykład). */
const WAKEUP_DESCRIPTION = `Planuje wybudzenie sesji po zadanym czasie albo zdarzeniu; samo nie wykonuje pracy — zleca ją podsystemowi cron albo obserwatorowi zdarzeń.

# Instrukcje
- delaySeconds to liczba sekund od teraz; wartość jest ograniczana do okna [DANACO_CODE_CLI_SCHEDULE_MIN_AHEAD_S, DANACO_CODE_CLI_SCHEDULE_MAX_AHEAD_S], a pole wasClamped mówi, czy korekta nastąpiła.
- prompt opisuje, co zrobić po wybudzeniu; reason uzasadnia termin (oba wymagane, gdy stop nie jest true, a wyzwalaczem jest czas).
- event zamiast delaySeconds planuje wybudzenie na nazwane zdarzenie (rozszerzenie ponad referencję); wtedy reason nie jest wymagany.
- stop=true anuluje oczekujące wybudzenia i nic nowego nie planuje; zwraca liczbę anulowanych w cancelledWakeups.
- routine wskazuje nazwaną rutynę do uruchomienia zamiast zwykłej tury.
- prompt „<<autonomous-loop>>” uruchamia turę trybu autonomicznego /loop (posuwanie rozpoczętej pracy pod nieobecność użytkownika); „<<autonomous-loop>> persistent” oznacza pętlę, w której każda tura sama planuje kolejne wybudzenie; tekst po znaczniku jest zadaniem tury.

NIE należy używać do jednorazowego odczekania w obrębie tury ani do zadań cyklicznych; służą do tego Bash i CronCreate.

Przykład: delaySeconds 300, reason „sprawdzić wynik budowania”, prompt „Odczytaj log i zamknij PR, gdy CI jest zielone”.`;

/** To schemat wejścia narzędzia. */
const WAKEUP_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    delaySeconds: { type: "integer", minimum: 0, description: "Sekundy od teraz do wybudzenia; ograniczane do okna konfiguracji. Wymagane, gdy stop nie jest true i brak event." },
    reason: { type: "string", description: "Uzasadnienie terminu. Wymagane z wyzwalaczem czasowym, gdy stop nie jest true." },
    prompt: { type: "string", description: "Zadanie wykonywane po wybudzeniu. Wymagane, gdy stop nie jest true." },
    event: { type: "string", description: "Nazwa zdarzenia wyzwalającego wybudzenie zamiast czasu. Domyślnie brak." },
    routine: { type: "string", description: "Nazwana rutyna uruchamiana zamiast zwykłej tury. Domyślnie brak." },
    stop: { type: "boolean", description: "Anuluje oczekujące wybudzenia i nic nie planuje. Domyślnie false." },
  },
  additionalProperties: false,
};

/** Buduje widok wyniku z par klucz–wartość danych. */
function wakeupView(title: string, data: Record<string, unknown>): ViewNode {
  const entries: KeyValueEntry[] = Object.entries(data).map(([key, value]) => ({ key, value: String(value) }));
  return { ...panel(WAKEUP + ": " + title), children: [keyValue(entries)] };
}

/**
 * Tworzy definicję narzędzia ScheduleWakeup na przekazanym resolverze wykonawcy. Domyślny resolver
 * utrzymuje wykonawcę pamięciowego per sesja; integrator podstawia wariant spięty z cronem.
 */
function createScheduleWakeupTool(resolve: WakeupResolver = cachedWakeupResolver()): ToolDefinition {
  return {
    name: WAKEUP,
    title: "Zaplanowanie wybudzenia sesji",
    description: WAKEUP_DESCRIPTION,
    inputSchema: WAKEUP_SCHEMA,
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context): Promise<ToolResult> {
      const config = resolveScheduleConfig(context.env);
      const parsed = parseWakeupInput(input, context.clock.now(), config);
      if (!parsed.ok) throw parsed.error;
      const scheduler = resolve(context);
      if (parsed.value.kind === "stop") {
        await requirePermission(context, input, "stop");
        const cancelledWakeups = await scheduler.cancelAll();
        const data = { scheduledFor: 0, clampedDelaySeconds: 0, wasClamped: false, stopped: true, cancelledWakeups };
        return { view: viewModel(wakeupView("stop", data)), data, text: "ScheduleWakeup stopped: cancelled " + cancelledWakeups + " pending wakeup(s)." };
      }
      await requirePermission(context, input, parsed.value.request.trigger.kind);
      const handle = await scheduler.schedule(parsed.value.request);
      return scheduleResult(handle, parsed.value);
    },
  };
}

/** Składa wynik zaplanowanego wybudzenia (dane maszynowe, widok, tekst zapasowy). */
function scheduleResult(handle: ScheduleHandle, command: { request: ScheduleRequest; delay?: ClampedDelay }): ToolResult {
  const scheduledFor = command.request.trigger.kind === "time" ? command.request.trigger.atMs : 0;
  const data: Record<string, unknown> = {
    id: handle.id,
    scheduledFor,
    clampedDelaySeconds: command.delay ? command.delay.delaySeconds : 0,
    wasClamped: command.delay ? command.delay.wasClamped : false,
    triggerKind: command.request.trigger.kind,
  };
  const text = "ScheduleWakeup " + handle.id + ": " + (command.request.trigger.kind === "time" ? "fires at " + scheduledFor : "waits for event") + ".";
  return { view: viewModel(wakeupView(handle.id, data)), data, text };
}

export {
  WAKEUP,
  InMemoryWakeupScheduler,
  cachedWakeupResolver,
  clampDelay,
  parseWakeupInput,
  buildCronSpecForRequest,
  createScheduleWakeupTool,
};
export type { WakeupScheduler, WakeupResolver, WakeupCommand, ClampedDelay, CronWakeupSpec };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
