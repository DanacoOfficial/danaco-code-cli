// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolContext } from "../../core/index.ts";
import type { BackendCall, FormCapability, VmBackend, VmResult } from "../backend.ts";
import type { Pool } from "../names.ts";
import { appendBilling } from "./billing.ts";
import { CloudError } from "./connection.ts";
import { resolveTarget } from "./endpoint.ts";
import type { Resolved, Target } from "./endpoint.ts";
import { CloudLink } from "./link.ts";
import { runOperation } from "./operations.ts";
import type { Outcome } from "./outcome.ts";
import { readCloudSettings } from "./settings.ts";
import type { CloudSettings } from "./settings.ts";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function resolveSafely(settings: CloudSettings): Resolved {
  try {
    return resolveTarget(settings);
  } catch (error) {
    return { reasons: [errorText(error)] };
  }
}

/** Zdolność chmury środowiska: poprawny adres, dostępne gniazdo uniksowe albo czytelny token i certyfikaty CA; bez połączenia sieciowego. */
async function cloudCapability(environment: Pool, context: ToolContext): Promise<FormCapability> {
  const resolved = resolveSafely(readCloudSettings(context.env, environment));
  if (resolved.target === undefined) return { form: "cloud", environment, available: false, reasons: resolved.reasons, details: {} };
  const endpoint = resolved.target.endpoint;
  return { form: "cloud", environment, available: true, reasons: [], details: { połączenie: endpoint.text, ...(endpoint.kind === "unix" ? {} : { uwierzytelnienie: "token" }) } };
}

/** Błąd wymiany: limit czasu z kodem limitu, brak połączenia, odrzucony certyfikat i odmowa uwierzytelnienia z kodem niedostępności, reszta z kodem błędu. */
function errorOutcome(error: unknown, link: CloudLink, call: BackendCall): Outcome {
  link.output.finish();
  const stdout = link.output.text;
  const numbers = call.settings.numbers;
  if (!(error instanceof CloudError)) return { code: link.settings.common.FAILURE_CODE, stdout, stderr: "błąd formy chmury: " + errorText(error) };
  if (error.stage === "timeout") return { code: numbers.TIMEOUT_CODE, stdout, stderr: error.message, timedOut: true };
  if (error.stage === "connect" || error.stage === "tls") return { code: numbers.UNAVAILABLE_CODE, stdout, stderr: "chmura " + link.settings.environment + " nieosiągalna (" + link.target.endpoint.text + "): " + error.message };
  if (error.stage === "auth") return { code: numbers.UNAVAILABLE_CODE, stdout, stderr: error.message };
  return { code: link.settings.common.FAILURE_CODE, stdout, stderr: error.message };
}

function joined(...parts: string[]): string {
  return parts.filter((part) => part !== "").join("\n");
}

async function permitted(call: BackendCall, target: Target): Promise<string> {
  if (target.endpoint.kind !== "tls") return "";
  const decision = await call.context.permission({ tool: call.context.call.tool, sideEffects: "network", input: {}, target: target.endpoint.text });
  return decision.behavior === "allow" ? "" : "brak zgody na połączenie z chmurą " + target.endpoint.text + (decision.reason === undefined ? "" : ": " + decision.reason);
}

/** Operacja na łączu z limitem czasu żądania na zegarze rdzenia i zatrzymaniem zadania; wynik trafia do rozliczenia. */
async function runLinked(call: BackendCall, settings: CloudSettings, target: Target, started: number): Promise<VmResult> {
  const clock = call.context.clock;
  const controller = new AbortController();
  const onStop = (): void => controller.abort(new CloudError("aborted", "operacja przerwana"));
  const cancelTimer = clock.setTimeout(() => controller.abort(new CloudError("timeout", "przekroczono limit operacji " + call.request.timeoutS + " s")), call.request.timeoutS * 1000);
  if (call.context.signal.aborted) onStop();
  else call.context.signal.addEventListener("abort", onStop, { once: true });
  const link = new CloudLink(call, settings, target, controller.signal);
  let outcome: Outcome;
  try {
    outcome = await runOperation(link, call.request);
  } catch (error) {
    outcome = errorOutcome(error, link, call);
  } finally {
    cancelTimer();
    call.context.signal.removeEventListener("abort", onStop);
    link.cleanup();
  }
  const dropped = link.output.dropped > 0 ? "pominięto " + link.output.dropped + " początkowych znaków wyjścia" : "";
  const result: VmResult = { code: outcome.code, stdout: link.mask(outcome.stdout), stderr: link.mask(joined(outcome.stderr, dropped)), timedOut: outcome.timedOut ?? false, durationMs: clock.monotonicNow() - started };
  const note = appendBilling(call, settings, link, result);
  return note === "" ? result : { ...result, stderr: joined(result.stderr, note) };
}

async function executeCloud(call: BackendCall): Promise<VmResult> {
  const clock = call.context.clock;
  const started = clock.monotonicNow();
  const refused = (code: number, stderr: string): VmResult => ({ code, stdout: "", stderr, timedOut: false, durationMs: clock.monotonicNow() - started });
  try {
    const settings = readCloudSettings(call.context.env, call.request.environment);
    const resolved = resolveSafely(settings);
    if (resolved.target === undefined) return refused(call.settings.numbers.UNAVAILABLE_CODE, "chmura " + call.request.environment + " niedostępna: " + resolved.reasons.join("; "));
    const denied = await permitted(call, resolved.target);
    if (denied !== "") return refused(call.settings.numbers.UNAVAILABLE_CODE, denied);
    return await runLinked(call, settings, resolved.target, started);
  } catch (error) {
    return refused(call.settings.numbers.UNAVAILABLE_CODE, "błąd formy chmury: " + errorText(error));
  }
}

/** Forma chmury: cztery chmury maszyn Danaco, każda pod własnym punktem połączenia `DANACO_VM_CLOUD_<ŚRODOWISKO>_ENDPOINT`. */
const createCloudBackend = (): VmBackend => ({
  form: "cloud",
  capability: (environment, context) => cloudCapability(environment, context),
  execute: (call) => executeCloud(call),
});

export { createCloudBackend, cloudCapability, executeCloud };
