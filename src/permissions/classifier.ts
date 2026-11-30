// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: classifier (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł definiuje klasyfikator bezpieczeństwa narzędzia, obejmujący kontrakt
//   klasyfikatora, wariant wyłączony, ustawienia odczytywane z grupy PERMISSION oraz wariant
//   wywołujący model przez port z limitem czasu; błąd, przerwanie i brak werdyktu nie są traktowane
//   jako zgoda.
// Zależności: moduł korzysta z funkcji readGroup modułu config, z funkcji err i typu Result sektora
//   współdzielonego, z funkcji budujących żądanie i interpretujących werdykt modułu classifier-prompt,
//   z grupy PERMISSION oraz z typów klasyfikatora modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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

/**
 * Werdykt klasyfikatora bezpieczeństwa. Pole `approvable` wskazuje, czy żądanie jest zatwierdzalne,
 * pole `incomplete` oznacza werdykt niedokończony, pole `reason` niesie uzasadnienie, a pole
 * `suggestions` opcjonalne podpowiedzi.
 */
interface SafetyVerdict {
  approvable: boolean;
  incomplete?: boolean;
  reason?: string;
  suggestions?: string[];
}

/**
 * Klasyfikator bezpieczeństwa. Pole `enabled` wskazuje włączenie klasyfikatora, a metoda `classify`
 * ocenia pojedyncze żądanie i zwraca werdykt.
 */
interface SafetyClassifier {
  enabled: boolean;
  classify(request: PermissionRequest, context?: ClassifierContext): Promise<SafetyVerdict>;
}

/**
 * Ustawienia klasyfikatora bezpieczeństwa. Pusty `model` oznacza model wskazany przez dostawcę
 * portu. Pozostałe pola określają włączenie, zakres oceny, limit czasu, limit tokenów, rozmiar
 * kontekstu oraz opcjonalną ścieżkę pliku instrukcji.
 */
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

/**
 * Wariant wyłączonego klasyfikatora bezpieczeństwa; wywołany mimo wyłączenia zwraca werdykt
 * niedokończony, nigdy zgodę.
 */
const disabledClassifier: SafetyClassifier = {
  enabled: false,
  classify: async () => ({ approvable: false, incomplete: true, reason: "the safety classifier is not enabled" }),
};

/**
 * Sprowadza wartość liczbową do dodatniej liczby całkowitej; wartość niedodatnia albo nieliczbowa
 * daje wartość domyślną.
 *
 * @param value Wartość poddawana sprowadzeniu.
 * @param fallback Wartość domyślna stosowana, gdy wartość jest niedodatnia albo nieliczbowa.
 * @returns Dodatnia liczba całkowita albo wartość domyślna.
 */
function positiveInteger(value: number, fallback: number): number {
  const whole = Math.floor(value);
  return Number.isFinite(whole) && whole >= 1 ? whole : fallback;
}

/**
 * Buduje ustawienia klasyfikatora bezpieczeństwa na podstawie grupy konfiguracji PERMISSION; nieznana
 * wartość zakresu oznacza zakres „auto”.
 *
 * @param env źródło zmiennych konfiguracji.
 * @returns Ustawienia klasyfikatora bezpieczeństwa.
 */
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

/**
 * Tworzy klasyfikator bezpieczeństwa wywołujący model przez port z limitem czasu. Pusty prompt, na
 * przykład po błędzie odczytu pliku instrukcji, daje zawsze werdykt niedokończony; błąd, przerwanie
 * oraz brak werdyktu nie są traktowane jako zgoda.
 *
 * @param settings Ustawienia klasyfikatora bezpieczeństwa.
 * @param port Port modelu klasyfikatora.
 * @param prompt Treść instrukcji przekazywana modelowi.
 * @returns Klasyfikator bezpieczeństwa.
 */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
