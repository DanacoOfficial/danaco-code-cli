// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/client-hooks (sektor service Danaco Code).
// Odpowiedzialność: moduł rejestruje hooki zgłoszone przez klienta w żądaniu `initialize` w tym samym
//   łańcuchu, w którym działają hooki Code CLI. Każdy hook klienta jest rejestrowany jako handler,
//   który kieruje do klienta żądanie `hook_callback` i przekształca jego odpowiedź na decyzję łańcucha.
// Zależności: typ `HookRegistry` z rejestru hooków; typy `HookDecision`, `HookHandler` i `HookTarget`
//   z typów hooków; typ `ControlRequests` z modułu żądań sterujących sektora service.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { HookRegistry } from "../hooks/registry.ts";
import type { HookDecision, HookHandler, HookTarget } from "../hooks/types.ts";
import type { ControlRequests } from "./requests.ts";

/** Dopasowanie hooka z żądania `initialize`; `timeout` jest podawany w sekundach. */
interface ClientHookMatcher {
  matcher?: string;
  hookCallbackIds: string[];
  timeout?: number;
  onFailure?: "continue" | "block";
}

/**
 * Odpowiedź klienta na wywołanie hooka. Pola określają między innymi kontynuację łańcucha, powołanie
 * zatrzymania, decyzję zatwierdzenia albo zablokowania oraz wynik szczegółowy zdarzenia, w tym
 * decyzję uprawnienia, zmodyfikowane dane wejściowe i kontekst dodatkowy.
 */
interface HookOutput {
  continue?: boolean;
  stopReason?: string;
  decision?: "approve" | "block";
  reason?: string;
  systemMessage?: string;
  hookSpecificOutput?: {
    hookEventName?: string;
    permissionDecision?: "allow" | "deny" | "ask";
    permissionDecisionReason?: string;
    updatedInput?: Record<string, unknown>;
    additionalContext?: string;
  };
}

/**
 * Wyznacza wartość porównywaną ze wzorcem dopasowania w zależności od rodzaju zdarzenia hooka.
 *
 * Zdarzenia narzędziowe porównują nazwę narzędzia, zdarzenie rozwinięcia polecenia nazwę polecenia,
 * zdarzenie rozpoczęcia sesji źródło, a zdarzenia zagęszczania i konfiguracji wyzwalacz. Zdarzenia
 * bez takiego pola zwracają wartość niezdefiniowaną i pasują do każdego wzorca.
 *
 * @param payload Dane zdarzenia hooka.
 * @returns Wartość porównywana ze wzorcem albo wartość niezdefiniowana.
 */
function matcherSubject(payload: Record<string, unknown>): unknown {
  switch (payload.hook_event_name) {
    case "PreToolUse":
    case "PostToolUse":
    case "PostToolUseFailure":
    case "PermissionRequest":
    case "PermissionDenied":
      return payload.tool_name;
    case "UserPromptExpansion":
      return payload.command_name;
    case "SessionStart":
      return payload.source;
    case "Setup":
    case "PreCompact":
    case "PostCompact":
      return payload.trigger;
    default:
      return undefined;
  }
}

/**
 * Sprawdza, czy wzorzec dopasowania obejmuje zdarzenie hooka.
 *
 * Wzorzec pusty albo równy gwiazdce pasuje do każdego zdarzenia. Wzorzec złożony wyłącznie z nazw i
 * znaku `|` jest traktowany jako lista nazw wymagająca równości, a każdy inny wzorzec jako wyrażenie
 * regularne. Błędne wyrażenie regularne nie pasuje do żadnego zdarzenia.
 *
 * @param matcher Wzorzec dopasowania albo wartość niezdefiniowana.
 * @param payload Dane zdarzenia hooka.
 * @returns Wartość prawda, gdy wzorzec obejmuje zdarzenie.
 */
function matches(matcher: string | undefined, payload: Record<string, unknown>): boolean {
  if (!matcher || matcher === "*") return true;
  const subject = matcherSubject(payload);
  if (typeof subject !== "string") return true;
  if (/^[a-zA-Z0-9_|]+$/.test(matcher)) {
    return matcher.split("|").map((name) => name.trim()).includes(subject);
  }
  try {
    return new RegExp(matcher).test(subject);
  } catch {
    return false;
  }
}

/**
 * Przekształca odpowiedź klienta na rozstrzygnięcie łańcucha hooków.
 *
 * Działanie zatwierdzenia albo zablokowania jest ustalane na podstawie pól odpowiedzi, przy czym
 * rozstrzygnięcie uprawnienia wyniku szczegółowego oraz brak kontynuacji mają pierwszeństwo.
 * Uzasadnienie, kontekst dodatkowy, komunikat oraz zmodyfikowane dane wejściowe są przenoszone do
 * wyniku, gdy występują w odpowiedzi.
 *
 * @param output Odpowiedź klienta na wywołanie hooka.
 * @param payload Dane zdarzenia hooka, do których dołączane są zmodyfikowane dane wejściowe.
 * @returns Rozstrzygnięcie łańcucha hooków w postaci decyzji hooka.
 */
function toDecision(output: HookOutput, payload: Record<string, unknown>): HookDecision {
  const specific = output.hookSpecificOutput;
  const decision: HookDecision = {};
  if (output.decision === "approve") decision.action = "allow";
  if (output.decision === "block") decision.action = "deny";
  if (specific?.permissionDecision) decision.action = specific.permissionDecision;
  if (output.continue === false) decision.action = "deny";
  const stated = specific?.permissionDecisionReason ?? output.reason;
  const reason = output.continue === false ? output.stopReason : stated;
  if (reason !== undefined) decision.reason = reason;
  if (specific?.additionalContext) decision.context = specific.additionalContext;
  if (output.systemMessage) decision.notice = output.systemMessage;
  if (specific?.updatedInput) {
    decision.mutatedInput = { ...payload, tool_input: specific.updatedInput };
  }
  return decision;
}

/**
 * Tworzy handler łańcucha hooków kierujący wywołanie hooka do klienta.
 *
 * Handler wywołuje klienta żądaniem `hook_callback` wyłącznie wtedy, gdy wzorzec dopasowania obejmuje
 * zdarzenie. Błąd klienta przy ustawieniu `onFailure` równym `block` zatrzymuje działanie odmową, a
 * przy ustawieniu domyślnym hook nie wpływa na wynik. Limit czasu handlera wynika z pola `timeout`
 * dopasowania albo z wartości domyślnej.
 *
 * @param callbackId Identyfikator wywołania zwrotnego hooka klienta.
 * @param matcher Dopasowanie hooka zgłoszone w żądaniu inicjalizacji.
 * @param requests Kanał żądań sterujących kierowanych do klienta.
 * @param defaultTimeoutMs Domyślny limit czasu wywołania w milisekundach.
 * @returns Handler łańcucha hooków.
 */
function clientHandler(
  callbackId: string,
  matcher: ClientHookMatcher,
  requests: ControlRequests,
  defaultTimeoutMs: number,
): HookHandler {
  return {
    name: `client-hook:${callbackId}`,
    budgetMs: matcher.timeout !== undefined ? matcher.timeout * 1000 : defaultTimeoutMs,
    async run(payload, context) {
      const input = payload as Record<string, unknown>;
      if (!matches(matcher.matcher, input)) return;
      const toolUseId = typeof input.tool_use_id === "string" ? input.tool_use_id : undefined;
      const body = {
        subtype: "hook_callback" as const,
        callback_id: callbackId,
        input,
        ...(toolUseId ? { tool_use_id: toolUseId } : {}),
      };
      try {
        const output = await requests.send(body, {
          signal: context.signal,
          parse: (value) => (value ?? {}) as HookOutput,
        });
        return toDecision(output, input);
      } catch {
        if (matcher.onFailure !== "block") return;
        const cause = "the SDK host replied with an error or an invalid answer";
        return { action: "deny", reason: `Hook callback ${callbackId} failed: ${cause}.` };
      }
    },
  };
}

/**
 * Rejestruje w łańcuchu hooków handlery hooków zgłoszonych przez klienta.
 *
 * Zwracana funkcja wyrejestrowuje wszystkie zarejestrowane handlery, ponieważ ponowne żądanie
 * inicjalizacji zastępuje poprzedni zestaw hooków.
 *
 * @param registry Rejestr hooków, w którym rejestrowane są handlery.
 * @param hooks Zestaw dopasowań hooków pogrupowany według nazwy zdarzenia.
 * @param requests Kanał żądań sterujących kierowanych do klienta.
 * @param defaultTimeoutMs Domyślny limit czasu wywołania w milisekundach.
 * @returns Funkcja wyrejestrowująca wszystkie zarejestrowane handlery.
 */
function registerClientHooks(
  registry: HookRegistry,
  hooks: Record<string, ClientHookMatcher[]>,
  requests: ControlRequests,
  defaultTimeoutMs: number,
): () => void {
  const removers: (() => void)[] = [];
  for (const [event, matchers] of Object.entries(hooks)) {
    for (const matcher of matchers) {
      for (const callbackId of matcher.hookCallbackIds) {
        const handler = clientHandler(callbackId, matcher, requests, defaultTimeoutMs);
        removers.push(registry.register(event as HookTarget, handler));
      }
    }
  }
  return () => {
    for (const remove of removers) remove();
  };
}

export { matches, toDecision, registerClientHooks };
export type { ClientHookMatcher, HookOutput };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
