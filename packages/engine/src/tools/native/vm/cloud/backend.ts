// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/cloud/backend.ts
// Responsibility:   Moduł backend.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/cloud/backend — backend puli chmurowej.
 *
 * Odpowiedzialność: moduł realizuje backend puli chmurowej: ocenia zdolność puli na podstawie adresu i
 * poświadczeń, wykonuje operację na łączu z limitem czasu żądania oraz zatrzymaniem zadania, odwzorowuje błędy
 * wymiany na wynik oraz utrwala wynik w rozliczeniu.
 *
 * Zależności: moduł korzysta z typu kontekstu narzędzia, z typów wywołania i wyniku backendu, z typu identyfikatora
 * puli, z rozliczenia, z obsługi błędów połączenia, z rozpoznania adresu, z łącza, z wykonania operacji oraz z
 * konfiguracji chmurowej.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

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

/**
 * Wyprowadza komunikat błędu z dowolnej wartości wyjątku.
 *
 * @param error Wartość wyjątku.
 * @returns Komunikat błędu.
 */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Składa cel połączenia dla ustawień puli chmurowej, przechwytując wyjątek i zwracając go jako przyczynę niedostępności.
 *
 * @param settings Ustawienia puli chmurowej.
 * @returns Cel połączenia albo lista przyczyn niedostępności.
 */
function resolveSafely(settings: CloudSettings): Resolved {
  try {
    return resolveTarget(settings);
  } catch (error) {
    return { reasons: [errorText(error)] };
  }
}

/**
 * Ocenia zdolność puli chmurowej: poprawność adresu, dostępność gniazda uniksowego albo czytelność tokenu i
 * certyfikatów, bez nawiązywania połączenia.
 *
 * @param environment Identyfikator puli.
 * @param context Kontekst narzędzia dostarczający środowisko.
 * @returns Opis zdolności puli wraz z przyczynami niedostępności, gdy pula nie jest dostępna.
 */
async function cloudCapability(environment: Pool, context: ToolContext): Promise<FormCapability> {
  const resolved = resolveSafely(readCloudSettings(context.env, environment));
  if (resolved.target === undefined) return { form: "cloud", environment, available: false, reasons: resolved.reasons, details: {} };
  const endpoint = resolved.target.endpoint;
  return { form: "cloud", environment, available: true, reasons: [], details: { połączenie: endpoint.text, ...(endpoint.kind === "unix" ? {} : { uwierzytelnienie: "token" }) } };
}

/**
 * Odwzorowuje błąd wymiany na wynik operacji: przekroczenie czasu otrzymuje kod przekroczenia czasu, brak
 * połączenia, odrzucony certyfikat oraz odmowa uwierzytelnienia kod niedostępności, a pozostałe błędy kod błędu.
 *
 * @param error Wartość wyjątku wymiany.
 * @param link Łącze puli chmurowej dostarczające wyjście oraz ustawienia.
 * @param call Wywołanie backendu dostarczające konfigurację kodów wyniku.
 * @returns Wynik operacji odpowiadający rodzajowi błędu.
 */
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

/**
 * Łączy niepuste fragmenty tekstu znakami końca wiersza.
 *
 * @param parts Fragmenty tekstu.
 * @returns Połączony tekst bez pustych fragmentów.
 */
function joined(...parts: string[]): string {
  return parts.filter((part) => part !== "").join("\n");
}

/**
 * Sprawdza uprawnienie połączenia z pulą chmurową dla transportu szyfrowanego; pozostałe transporty nie wymagają
 * sprawdzenia.
 *
 * @param call Wywołanie backendu dostarczające kontrolę uprawnień.
 * @param target Cel połączenia.
 * @returns Ciąg pusty przy zgodzie albo opis przyczyny odmowy.
 */
async function permitted(call: BackendCall, target: Target): Promise<string> {
  if (target.endpoint.kind !== "tls") return "";
  const decision = await call.context.permission({ tool: call.context.call.tool, sideEffects: "network", input: {}, target: target.endpoint.text });
  return decision.behavior === "allow" ? "" : "brak zgody na połączenie z chmurą " + target.endpoint.text + (decision.reason === undefined ? "" : ": " + decision.reason);
}

/**
 * Wykonuje operację na łączu puli chmurowej z limitem czasu żądania na zegarze rdzenia oraz zatrzymaniem zadania;
 * wynik jest maskowany i utrwalany w rozliczeniu.
 *
 * @param call Wywołanie backendu dostarczające kontekst, zegar oraz żądanie.
 * @param settings Ustawienia puli chmurowej.
 * @param target Cel połączenia.
 * @param started Monotoniczny znacznik rozpoczęcia operacji.
 * @returns Wynik operacji wraz z czasem trwania.
 */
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

/**
 * Wykonuje operację puli chmurowej: odczytuje ustawienia, składa cel połączenia, sprawdza uprawnienie oraz
 * uruchamia operację na łączu, zwracając wynik niedostępności przy niepowodzeniu rozpoznania albo odmowie.
 *
 * @param call Wywołanie backendu dostarczające kontekst, zegar oraz żądanie.
 * @returns Wynik operacji puli chmurowej.
 */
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

/**
 * Tworzy backend puli chmurowej udostępniający ocenę zdolności oraz wykonanie operacji; każda pula korzysta z
 * własnego adresu usługi wskazanego zmienną środowiskową.
 */
const createCloudBackend = (): VmBackend => ({
  form: "cloud",
  capability: (environment, context) => cloudCapability(environment, context),
  execute: (call) => executeCloud(call),
});

export { createCloudBackend, cloudCapability, executeCloud };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
