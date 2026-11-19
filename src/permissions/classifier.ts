// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Klasyfikator bezpieczeństwa narzędzia: kontrakt, wariant wyłączony, ustawienia z grupy PERMISSION
// i wariant wywołujący model przez port z limitem czasu. Błąd, przerwanie i brak werdyktu nie są zgodą.

import { readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { err } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import { actionIsReadable, buildClassifierRequest, parseClassifierVerdict } from "./classifier-prompt.ts";
import { PERMISSION } from "./keys.ts";
import type {
  ClassifierContext,
  ClassifierModelPort,
  ClassifierModelRequest,
  ClassifierPortError,
  ClassifierPortErrorCode,
  PermissionRequest,
} from "./types.ts";

/** Werdykt kontroli: czy zatwierdzalne, czy niedokończone, powód i podpowiedzi. */
interface SafetyVerdict {
  approvable: boolean;
  incomplete?: boolean;
  reason?: string;
  suggestions?: string[];
}

/** Klasyfikator bezpieczeństwa: znacznik włączenia i ocena pojedynczego żądania. */
interface SafetyClassifier {
  enabled: boolean;
  classify(request: PermissionRequest, context?: ClassifierContext): Promise<SafetyVerdict>;
}

/** Ustawienia klasyfikatora; pusty `model` oznacza model wskazany przez dostawcę portu. */
interface ClassifierSettings {
  enabled: boolean;
  scope: "auto" | "all";
  model: string;
  timeoutMs: number;
  maxTokens: number;
  contextItems: number;
  contextChars: number;
  promptPath?: string;
}

type ModelOutcome = Result<string, ClassifierPortError>;

/** Największe opóźnienie przyjmowane przez zegar środowiska uruchomieniowego. */
const MAX_TIMER_MS = 2147483647;

const PORT_FAILURES: Readonly<Record<ClassifierPortErrorCode, string>> = {
  timeout: "the safety classifier timed out",
  aborted: "the safety classifier request was interrupted",
  unavailable: "the safety classifier is unavailable",
  failed: "the safety classifier request failed",
};

/** Klasyfikator wyłączony; wywołany mimo wyłączenia zwraca werdykt niedokończony, nigdy zgodę. */
const disabledClassifier: SafetyClassifier = {
  enabled: false,
  classify: async () => ({ approvable: false, incomplete: true, reason: "the safety classifier is not enabled" }),
};

/** Wartość niedodatnia albo nieliczbowa daje wartość domyślną. */
function positiveInteger(value: number, fallback: number): number {
  const whole = Math.floor(value);
  return Number.isFinite(whole) && whole >= 1 ? whole : fallback;
}

/** Nieznana wartość CLASSIFIER_SCOPE oznacza zakres `auto`. */
function classifierSettingsFromConfig(env: EnvSource): ClassifierSettings {
  const values = readGroup(PERMISSION, env);
  const defaults = PERMISSION.members;
  const settings: ClassifierSettings = {
    enabled: values.CLASSIFIER_ENABLED,
    scope: values.CLASSIFIER_SCOPE.trim().toLowerCase() === "all" ? "all" : "auto",
    model: values.CLASSIFIER_MODEL.trim(),
    timeoutMs: Math.min(positiveInteger(values.CLASSIFIER_TIMEOUT_MS, defaults.CLASSIFIER_TIMEOUT_MS.fallback), MAX_TIMER_MS),
    maxTokens: positiveInteger(values.CLASSIFIER_MAX_TOKENS, defaults.CLASSIFIER_MAX_TOKENS.fallback),
    contextItems: positiveInteger(values.CLASSIFIER_CONTEXT_ITEMS, defaults.CLASSIFIER_CONTEXT_ITEMS.fallback),
    contextChars: positiveInteger(values.CLASSIFIER_CONTEXT_CHARS, defaults.CLASSIFIER_CONTEXT_CHARS.fallback),
  };
  const promptPath = values.CLASSIFIER_PROMPT_PATH?.trim();
  return promptPath === undefined || promptPath === "" ? settings : { ...settings, promptPath };
}

function unfinished(reason: string): SafetyVerdict {
  return { approvable: false, incomplete: true, reason };
}

function failure(code: ClassifierPortErrorCode): ModelOutcome {
  return err({ code, message: PORT_FAILURES[code] });
}

/** Wynik portu ściga się z limitem czasu i przerwaniem; przy limicie niepoprawnym port nie jest wywoływany. */
async function completeWithin(
  port: ClassifierModelPort,
  request: ClassifierModelRequest,
  timeoutMs: number,
  outer: AbortSignal | undefined,
): Promise<ModelOutcome> {
  if (outer?.aborted === true) return failure("aborted");
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return failure("timeout");
  const controller = new AbortController();
  const interrupted = Promise.withResolvers<ModelOutcome>();
  const stop = (code: ClassifierPortErrorCode): void => {
    controller.abort();
    interrupted.resolve(failure(code));
  };
  const onAbort = (): void => stop("aborted");
  const timer = setTimeout(() => stop("timeout"), Math.min(timeoutMs, MAX_TIMER_MS));
  outer?.addEventListener("abort", onAbort, { once: true });
  try {
    const completed = Promise.resolve()
      .then(() => port.complete(request, controller.signal))
      .catch((): ModelOutcome => failure("failed"));
    return await Promise.race([completed, interrupted.promise]);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", onAbort);
  }
}

function failureReason(error: ClassifierPortError | undefined): string {
  const code = error?.code;
  return code !== undefined && Object.hasOwn(PORT_FAILURES, code) ? PORT_FAILURES[code] : PORT_FAILURES.failed;
}

/** Pusty `prompt`, na przykład po błędzie odczytu pliku, daje zawsze werdykt niedokończony. */
function createSafetyClassifier(settings: ClassifierSettings, port: ClassifierModelPort, prompt: string): SafetyClassifier {
  const enabled = settings.enabled === true;
  async function assess(request: PermissionRequest, context: ClassifierContext): Promise<SafetyVerdict> {
    if (!enabled) return unfinished("the safety classifier is not enabled");
    if (typeof prompt !== "string" || prompt.trim() === "") return unfinished("the safety classifier has no instructions");
    if (!actionIsReadable(request)) return unfinished("the action could not be described to the safety classifier");
    const modelRequest = buildClassifierRequest(request, context, settings, prompt);
    const outcome = await completeWithin(port, modelRequest, settings.timeoutMs, context.signal);
    if (outcome?.ok !== true) return unfinished(failureReason(outcome?.error));
    return parseClassifierVerdict(outcome.value);
  }
  return {
    enabled,
    classify: async (request, context = {}) => {
      try {
        return await assess(request, context);
      } catch {
        return unfinished(PORT_FAILURES.failed);
      }
    },
  };
}

export { disabledClassifier, positiveInteger, classifierSettingsFromConfig, createSafetyClassifier };
export type { SafetyVerdict, SafetyClassifier, ClassifierSettings };
