// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: auto-mode (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł realizuje tryb automatyczny uprawnień, obejmujący skróty bez
//   klasyfikatora, ocenę klasyfikatorem bezpieczeństwa oraz liczniki odmów, po których
//   rozstrzygnięcie wraca do Operatora; kontroler nigdy nie zezwala bez skrótu albo werdyktu zgody.
// Zależności: moduł korzysta z funkcji readGroup modułu config, z funkcji i typów klasyfikatora, z
//   grupy PERMISSION, z funkcji i typów trybów modułu modes oraz z typów trybu automatycznego modułu
//   types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { positiveInteger } from "./classifier.ts";
import type { SafetyClassifier, SafetyVerdict } from "./classifier.ts";
import { PERMISSION } from "./keys.ts";
import { modeAvailability } from "./modes.ts";
import type { ModeAvailability, ModeConstraints } from "./modes.ts";
import type {
  AutoModeController,
  AutoModeDecision,
  AutoModeFacts,
  ClassifierContext,
  DenialState,
  PermissionRequest,
} from "./types.ts";

/**
 * Ustawienia trybu automatycznego. Pole `safeTools` zawiera zbiór narzędzi przyjmowanych bez
 * klasyfikatora, pole `maxConsecutiveDenials` próg kolejnych odmów, a pole `maxTotalDenials` próg
 * łącznej liczby odmów w sesji.
 */
interface AutoModeSettings {
  safeTools: ReadonlySet<string>;
  maxConsecutiveDenials: number;
  maxTotalDenials: number;
}

/** Przedrostek nazw narzędzi serwerów MCP (stała protokołu). */
const MCP_TOOL_PREFIX = "mcp__";

/**
 * Buduje ustawienia trybu automatycznego na podstawie grupy konfiguracji PERMISSION, przycinając
 * progi odmów do wartości dodatnich całkowitych.
 *
 * @param env źródło zmiennych konfiguracji.
 * @returns Ustawienia trybu automatycznego.
 */
function autoModeSettingsFromConfig(env: EnvSource): AutoModeSettings {
  const values = readGroup(PERMISSION, env);
  const defaults = PERMISSION.members;
  return {
    safeTools: new Set(values.AUTO_SAFE_TOOLS),
    maxConsecutiveDenials: positiveInteger(values.AUTO_MAX_CONSECUTIVE_DENIALS, defaults.AUTO_MAX_CONSECUTIVE_DENIALS.fallback),
    maxTotalDenials: positiveInteger(values.AUTO_MAX_TOTAL_DENIALS, defaults.AUTO_MAX_TOTAL_DENIALS.fallback),
  };
}

/**
 * Ocenia dostępność trybu automatycznego; tryb jest niedostępny przy ustawieniu wyłączającym albo
 * bez włączonego klasyfikatora bezpieczeństwa.
 *
 * @param constraints Zestaw ograniczeń polityki.
 * @returns Wynik oceny dostępności trybu automatycznego.
 */
function autoModeAvailability(constraints: ModeConstraints): ModeAvailability {
  return modeAvailability("auto", constraints);
}

/** Dopasowanie dokładne; żądanie przypisane serwerowi MCP bez pełnej nazwy narzędzia nie korzysta z listy. */
function isSafeTool(request: PermissionRequest, safeTools: ReadonlySet<string>): boolean {
  if (typeof request.tool !== "string") return false;
  if (request.mcpServer !== undefined && !request.tool.startsWith(MCP_TOOL_PREFIX)) return false;
  return safeTools.has(request.tool);
}

function shortcut(reason: string): AutoModeDecision {
  return { outcome: "allow", reason, viaClassifier: false };
}

function unfinished(reason: string, viaClassifier: boolean): AutoModeDecision {
  return { outcome: "ask", reason, viaClassifier, checkIncomplete: true };
}

function limitReason(state: DenialState, settings: AutoModeSettings): string | undefined {
  if (state.total >= settings.maxTotalDenials)
    return `auto mode reached ${settings.maxTotalDenials} denials in this session; the operator decides`;
  if (state.consecutive >= settings.maxConsecutiveDenials)
    return `auto mode reached ${settings.maxConsecutiveDenials} consecutive denials; the operator decides`;
  return undefined;
}

/** Wyjątek klasyfikatora daje brak werdyktu, czyli pytanie operatora. */
async function classifyGuarded(
  classifier: SafetyClassifier,
  request: PermissionRequest,
  context: ClassifierContext | undefined,
): Promise<SafetyVerdict | undefined> {
  try {
    return await classifier.classify(request, context);
  } catch {
    return undefined;
  }
}

/**
 * Tworzy kontroler trybu automatycznego utrzymujący liczniki odmów w obrębie jednej sesji. Kontroler
 * rozstrzyga żądania przez skróty bez klasyfikatora oraz ocenę klasyfikatorem i nigdy nie zezwala bez
 * skrótu albo werdyktu zgody.
 *
 * @param settings Ustawienia trybu automatycznego.
 * @param classifier Klasyfikator bezpieczeństwa oceniający żądania.
 * @returns Kontroler trybu automatycznego udostępniający rozstrzyganie żądań i rejestrację odmów.
 */
function createAutoModeController(settings: AutoModeSettings, classifier: SafetyClassifier): AutoModeController {
  const state: DenialState = { consecutive: 0, total: 0 };

  /** Znacznik `incomplete` jest sprawdzany przed zgodą, więc werdykt sprzeczny nie zezwala. */
  function settle(verdict: SafetyVerdict | undefined): AutoModeDecision {
    if (typeof verdict !== "object" || verdict === null || Boolean(verdict.incomplete))
      return unfinished(verdict?.reason ?? "the safety check could not complete", true);
    if (verdict.approvable === true) {
      state.consecutive = 0;
      return { outcome: "allow", reason: "approved by the safety classifier", viaClassifier: true };
    }
    state.consecutive += 1;
    state.total += 1;
    const denied: AutoModeDecision = {
      outcome: "deny",
      reason: verdict.reason ?? "blocked by the safety classifier",
      viaClassifier: true,
    };
    return Array.isArray(verdict.suggestions) && verdict.suggestions.length > 0
      ? { ...denied, hints: [...verdict.suggestions] }
      : denied;
  }

  async function resolve(request: PermissionRequest, facts: AutoModeFacts, context?: ClassifierContext): Promise<AutoModeDecision> {
    if (facts.acceptEditsWouldAllow === true) return shortcut("the action would be allowed in acceptEdits mode");
    if (isSafeTool(request, settings.safeTools)) return shortcut("the tool is on the auto mode safe list");
    if (classifier.enabled !== true) return unfinished("the safety classifier is not enabled", false);
    const limit = limitReason(state, settings);
    if (limit !== undefined) return { outcome: "ask", reason: limit, viaClassifier: false };
    return settle(await classifyGuarded(classifier, request, context));
  }

  /** Rozstrzygnięcie nigdy nie kończy się wyjątkiem; usterka wykonania prowadzi do pytania Operatora. */
  async function decide(request: PermissionRequest, facts: AutoModeFacts, context?: ClassifierContext): Promise<AutoModeDecision> {
    try {
      return await resolve(request, facts, context);
    } catch {
      return unfinished("the safety check could not complete", false);
    }
  }

  function recordOperatorDecision(approved: boolean): void {
    if (limitReason(state, settings) !== undefined) {
      state.consecutive = 0;
      state.total = 0;
      return;
    }
    if (approved === true) state.consecutive = 0;
  }

  return { decide, recordOperatorDecision, denials: () => ({ ...state }) };
}

export { autoModeSettingsFromConfig, autoModeAvailability, createAutoModeController };
export type { AutoModeSettings };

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
