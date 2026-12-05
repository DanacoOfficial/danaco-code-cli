// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/backend.ts
// Responsibility:   Moduł backend.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/backend — backend puli lokalnej.
 *
 * Odpowiedzialność: moduł realizuje backend puli lokalnej: ocenia zdolność hosta do zbudowania maszyny, wybiera
 * środowisko kontenerów, przygotowuje katalog stanu, wykonuje stos puli z limitem czasu żądania oraz odwzorowuje
 * błędy na wynik zamiast zgłaszać wyjątek.
 *
 * Zależności: moduł korzysta z operacji ścieżek, z typu kontekstu narzędzia, z typów wywołania, zdolności, backendu
 * i wyniku, z typu identyfikatora puli, z pomiaru hosta, z obsługi środowiska uruchomieniowego, z konfiguracji
 * lokalnej, z typów kontekstu i stosu oraz z rejestru stosów.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { join } from "node:path";
import type { ToolContext } from "../../core/index.ts";
import type { BackendCall, FormCapability, VmBackend, VmResult } from "../backend.ts";
import type { Pool } from "../names.ts";
import { probeHostCapabilities } from "../../../../core/host-capabilities.ts";
import { localCatalogDir, syncTransports } from "../catalog-location.ts";
import { accelerationWarning, hostDetails, measureHost, requirementReasons } from "./host.ts";
import type { HostMeasure } from "./host.ts";
import { describePlan, planProvision } from "./provision.ts";
import type { ProvisionInput } from "./provision.ts";
import { chooseRuntime, createRuntime, runtimeOrder } from "./runtime.ts";
import type { RuntimeChoice } from "./runtime.ts";
import { privateDirectory, readCatalogSettings, readLocalSettings, settingsOf, storageRoot } from "./settings.ts";
import type { LocalSettings } from "./settings.ts";
import type { LocalContext, LocalStack, StackRequirements } from "./stack.ts";
import { LOCAL_STACKS } from "./stacks.ts";

/** Odwzorowanie identyfikatora puli na definicję jej stosu uruchomieniowego. */
type LocalStacks = Readonly<Record<Pool, LocalStack>>;

/**
 * Wynik oceny zdolności hosta do zbudowania maszyny puli. Pola niosą opis zdolności, wybór środowiska kontenerów,
 * pomiar hosta, katalog stanu oraz ustawienia rdzenia puli lokalnej.
 */
interface Assessment {
  capability: FormCapability;
  choice: RuntimeChoice;
  measure: HostMeasure;
  stateDir: string;
  settings: LocalSettings;
}

/**
 * Wyprowadza komunikat błędu z dowolnej wartości wyjątku.
 *
 * @param error Wartość wyjątku.
 * @returns Komunikat błędu.
 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Składa dane planowania przygotowania hosta: raport zdolności hosta (tylko odczyt, z uwzględnieniem ścieżki
 * wyszukiwania wywołania), wybraną akcelerację oraz stan katalogu wzorców.
 *
 * @param context Kontekst narzędzia dostarczający środowisko.
 * @param measure Wynik pomiaru hosta.
 * @param requirements Wymagania stosu wobec hosta.
 * @returns Dane planowania przygotowania hosta.
 */
function provisionInput(context: ToolContext, measure: HostMeasure, requirements: StackRequirements): ProvisionInput {
  const catalog = { catalog: readCatalogSettings(context.env) };
  const report = probeHostCapabilities({ which: (binary) => Bun.which(binary, { PATH: context.env["PATH"] ?? "" }) });
  return { report, acceleration: requirements.accelerated ? measure.host.acceleration : null, platform: process.platform, catalogPresent: localCatalogDir(catalog, context.env) !== undefined, catalogTransports: syncTransports(catalog, context.env).length };
}

/**
 * Ocenia zdolność hosta do zbudowania maszyny danej puli, uwzględniając dostępność środowiska kontenerów oraz
 * spełnienie wymagań stosu.
 *
 * @param stacks Rejestr stosów pul.
 * @param environment Identyfikator puli.
 * @param context Kontekst narzędzia dostarczający środowisko oraz uruchamianie procesów.
 * @returns Wynik oceny zdolności hosta wraz z opisem zdolności puli.
 */
async function assess(stacks: LocalStacks, environment: Pool, context: ToolContext): Promise<Assessment> {
  const settings = readLocalSettings(context.env);
  const stateDir = join(storageRoot(context.env, settings), environment);
  const requirements = stacks[environment].requirements(context.env);
  const choice = await chooseRuntime(context, settings);
  const kind = choice.available ? choice.kind : (runtimeOrder(settings)[0] ?? "");
  const measure = measureHost(context.env, settings, stateDir, requirements.programs, kind !== "docker");
  const reasons = [...(choice.available ? [] : choice.reasons), ...requirementReasons(requirements, measure, stateDir)];
  const available = reasons.length === 0;
  const warning = accelerationWarning(requirements, measure);
  const plan = planProvision(provisionInput(context, measure, requirements));
  const details: Record<string, string> = {
    ...(available ? hostDetails(measure.host, choice.kind + " (" + choice.program + ")", stateDir) : {}),
    ...(warning === "" ? {} : { acceleration_warning: warning }),
    ...(plan.steps.length === 0 ? {} : { provision: describePlan(plan) }),
  };
  return { capability: { form: "local", environment, available, reasons, details }, choice, measure, stateDir, settings };
}

/**
 * Składa wynik operacji oznaczający niepowodzenie z podanym kodem oraz komunikatem błędu.
 *
 * @param code Kod zakończenia wyniku.
 * @param stderr Treść komunikatu błędu.
 * @param timedOut Znacznik przekroczenia czasu; domyślnie fałsz.
 * @returns Wynik operacji oznaczający niepowodzenie.
 */
function failed(code: number, stderr: string, timedOut = false): VmResult {
  return { code, stdout: "", stderr, timedOut, durationMs: 0 };
}

/**
 * Wykonuje stos puli lokalnej, odwzorowując błąd stosu albo procesu na wynik z kodem błędu zamiast zgłaszać wyjątek.
 *
 * @param stack Stos uruchomieniowy puli.
 * @param local Kontekst wykonania puli lokalnej.
 * @returns Wynik wykonania stosu.
 */
async function runStack(stack: LocalStack, local: LocalContext): Promise<VmResult> {
  try {
    return await stack.execute(local);
  } catch (error) {
    return failed(settingsOf(local).ERROR_CODE, messageOf(error));
  }
}

/**
 * Wykonuje stos puli lokalnej z limitem czasu żądania; po jego upływie operacja jest przerywana, a wynik otrzymuje
 * znacznik przekroczenia czasu oraz kod przekroczenia czasu.
 *
 * @param call Wywołanie backendu dostarczające kontekst, zegar oraz żądanie.
 * @param stack Stos uruchomieniowy puli.
 * @param assessment Wynik oceny zdolności hosta.
 * @returns Wynik wykonania stosu w granicy czasu żądania.
 */
async function runLimited(call: BackendCall, stack: LocalStack, assessment: Assessment): Promise<VmResult> {
  const { context, request, settings } = call;
  const controller = new AbortController();
  const onAbort = (): void => controller.abort();
  context.signal.addEventListener("abort", onAbort, { once: true });
  let cancel: () => void = () => undefined;
  const limit = new Promise<VmResult>((resolve) => {
    cancel = context.clock.setTimeout(() => {
      controller.abort();
      resolve(failed(settings.numbers.TIMEOUT_CODE, "przekroczony limit operacji " + request.timeoutS + " s", true));
    }, request.timeoutS * 1000);
  });
  privateDirectory(storageRoot(context.env, assessment.settings));
  privateDirectory(assessment.stateDir);
  const runtime = createRuntime(context, assessment.choice, assessment.settings, controller.signal);
  const local: LocalContext = { call, runtime, host: assessment.measure.host, stateDir: assessment.stateDir, signal: controller.signal, settings: assessment.settings };
  try {
    return await Promise.race([runStack(stack, local), limit]);
  } finally {
    cancel();
    context.signal.removeEventListener("abort", onAbort);
  }
}

/**
 * Tworzy backend puli lokalnej budujący maszyny na hoście za pośrednictwem stosów uruchomieniowych pul.
 *
 * @param stacks Rejestr stosów pul; domyślnie wbudowany rejestr stosów.
 * @returns Backend puli lokalnej.
 */
function createLocalBackend(stacks: LocalStacks = LOCAL_STACKS): VmBackend {
  return {
    form: "local",
    async capability(environment, context) {
      try {
        return (await assess(stacks, environment, context)).capability;
      } catch (error) {
        return { form: "local", environment, available: false, reasons: [messageOf(error)], details: {} };
      }
    },
    async execute(call) {
      const clock = call.context.clock;
      const started = clock.monotonicNow();
      const finish = (result: VmResult): VmResult => ({ ...result, durationMs: Math.round(clock.monotonicNow() - started) });
      const environment = call.request.environment;
      let assessment: Assessment;
      try {
        assessment = await assess(stacks, environment, call.context);
      } catch (error) {
        return finish(failed(call.settings.numbers.UNAVAILABLE_CODE, "forma local niedostępna dla puli " + environment + ": " + messageOf(error)));
      }
      if (!assessment.capability.available) return finish(failed(call.settings.numbers.UNAVAILABLE_CODE, "forma local niedostępna dla puli " + environment + ": " + assessment.capability.reasons.join("; ")));
      return finish(await runLimited(call, stacks[environment], assessment));
    },
  };
}

export { createLocalBackend };
export type { LocalStacks };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
