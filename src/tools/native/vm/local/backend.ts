// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { join } from "node:path";
import type { ToolContext } from "../../core/index.ts";
import type { BackendCall, FormCapability, VmBackend, VmResult } from "../backend.ts";
import type { Pool } from "../names.ts";
import { hostDetails, measureHost, requirementReasons } from "./host.ts";
import type { HostMeasure } from "./host.ts";
import { chooseRuntime, createRuntime, runtimeOrder } from "./runtime.ts";
import type { RuntimeChoice } from "./runtime.ts";
import { privateDirectory, readLocalSettings, settingsOf, storageRoot } from "./settings.ts";
import type { LocalSettings } from "./settings.ts";
import type { LocalContext, LocalStack } from "./stack.ts";
import { LOCAL_STACKS } from "./stacks.ts";

type LocalStacks = Readonly<Record<Pool, LocalStack>>;

interface Assessment {
  capability: FormCapability;
  choice: RuntimeChoice;
  measure: HostMeasure;
  stateDir: string;
  settings: LocalSettings;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Zdolność hosta Code CLI do zbudowania maszyny środowiska: środowisko kontenerów i wymagania stosu. */
async function assess(stacks: LocalStacks, environment: Pool, context: ToolContext): Promise<Assessment> {
  const settings = readLocalSettings(context.env);
  const stateDir = join(storageRoot(context.env, settings), environment);
  const requirements = stacks[environment].requirements(context.env);
  const choice = await chooseRuntime(context, settings);
  const kind = choice.available ? choice.kind : (runtimeOrder(settings)[0] ?? "");
  const measure = measureHost(context.env, settings, stateDir, requirements.programs, kind !== "docker");
  const reasons = [...(choice.available ? [] : choice.reasons), ...requirementReasons(requirements, measure, stateDir)];
  const available = reasons.length === 0;
  const details = available ? hostDetails(measure.host, choice.kind + " (" + choice.program + ")", stateDir) : {};
  return { capability: { form: "local", environment, available, reasons, details }, choice, measure, stateDir, settings };
}

function failed(code: number, stderr: string, timedOut = false): VmResult {
  return { code, stdout: "", stderr, timedOut, durationMs: 0 };
}

/** Wykonanie stosu; błąd stosu albo procesu jest wynikiem z kodem `ERROR_CODE`, nigdy wyjątkiem. */
async function runStack(stack: LocalStack, local: LocalContext): Promise<VmResult> {
  try {
    return await stack.execute(local);
  } catch (error) {
    return failed(settingsOf(local).ERROR_CODE, messageOf(error));
  }
}

/** Limit `timeoutS` żądania: po jego upływie operacja jest przerywana, a wynik ma `timedOut` i kod `TIMEOUT_CODE`. */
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

/** Backend formy lokalnej: maszyny budowane na hoście Code CLI przez stosy środowisk (`LOCAL_STACKS`). */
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
