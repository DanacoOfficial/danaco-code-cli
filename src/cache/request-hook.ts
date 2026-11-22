// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: request-hook (sektor cache Danaco Code).
// Odpowiedzialność: moduł udostępnia zaczep, który przed wysłaniem nakłada znaczniki bufora na
//   treść żądania: przygotowuje konfigurację systemową i wpisy transkryptu, wywołuje planistę
//   żądania i dołącza wymagane bety, pozostawiając pozostałe pola żądania bez zmian.
// Zależności: typy parametrów żądania, wiadomości i bloku tekstu oraz zestaw identyfikacji
//   z sektora usługi modelu, konfiguracja sektora, typy i funkcje modułów rozmieszczania
//   znaczników, polityki czasu życia, podziału konfiguracji systemowej oraz planisty żądania.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { MessageCreateParams, MessageParam, TextBlockParam } from "../sdk/types.ts";
import { IDENTITY_SET } from "../sdk/auth-contract.ts";
import type { CacheKeys } from "./keys.ts";
import type { Placement, PlacementInput, TranscriptEntry } from "./placement.ts";
import type { TtlContext } from "./ttl-policy.ts";
import { parseSystemPrompt } from "./system-blocks.ts";
import { planRequest } from "./planner.ts";
import type { PlannedRequest } from "./planner.ts";

/**
 * Opcje zaczepu żądania. Pola obejmują źródło zapytania, cząstkowy kontekst czasu życia, odmowę
 * zasięgu, pominięcie zapisu bufora, możliwość oznaczenia ogona konfiguracji systemowej, znacznik
 * żądania oraz opcjonalny selektor znaczników. Pole możliwości oznaczenia ogona przyjmuje wartość
 * fałsz po odmowie znacznika na ogonie konfiguracji systemowej.
 */
interface RequestHookOptions {
  querySource?: string;
  ttl?: Partial<TtlContext>;
  scopeRefused?: boolean;
  skipCacheWrite?: boolean;
  canMarkApiSystem?: boolean;
  requestLevelMarker?: boolean;
  selectMarkers?: (input: PlacementInput) => Placement;
}

/**
 * Wynik zaczepu żądania. Pole `params` zawiera parametry żądania po nałożeniu planu, a `plan`
 * zaplanowane żądanie.
 */
interface RequestHookResult {
  params: MessageCreateParams;
  plan: PlannedRequest;
}

/**
 * Przygotowana konfiguracja systemowa. Pole `parts` zawiera części konfiguracji systemowej, a
 * `instructionBlocks` zbiór bloków instrukcji projektu.
 */
interface SystemInput {
  parts: string[];
  instructionBlocks: Set<string>;
}

/** Nazwa bety wymaganej przez znacznik o zasięgu globalnym. */
const SCOPE_BETA = "prompt-caching-scope-2026-01-05";

/**
 * Przygotowuje konfigurację systemową z surowej wartości żądania. Konfiguracja tekstowa jest
 * rozdzielana według znacznika granicy, a konfiguracja blokowa przekazywana jako części bez bloków
 * instrukcji.
 *
 * @param system Konfiguracja systemowa żądania w postaci tekstu albo listy bloków.
 * @param boundaryMarker Znacznik granicy rozdzielający część statyczną od instrukcji projektu.
 * @returns Przygotowana konfiguracja systemowa z częściami oraz zbiorem bloków instrukcji.
 */
function systemInput(system: MessageCreateParams["system"], boundaryMarker: string): SystemInput {
  if (system === undefined) return { parts: [], instructionBlocks: new Set() };
  if (typeof system !== "string") return { parts: system.map((block: TextBlockParam) => block.text), instructionBlocks: new Set() };
  const parsed = parseSystemPrompt(system, boundaryMarker);
  return { parts: parsed.parts, instructionBlocks: new Set(parsed.instructions) };
}

/**
 * Przekształca parametry wiadomości w wpisy transkryptu. Wiadomość roli systemowej staje się
 * wpisem konfiguracji systemowej.
 *
 * @param messages Parametry wiadomości żądania.
 * @returns Lista wpisów transkryptu.
 */
function toEntries(messages: readonly MessageParam[]): TranscriptEntry[] {
  return messages.map((message, index) => ({ type: (message.role as string) === "system" ? "api_system" : message.role, uuid: String(index), message: { content: message.content } }));
}

/**
 * Nakłada plan bufora na parametry żądania. Pozostałe pola żądania pozostają bez zmian. Przypięcie
 * punktu rozwidlenia jest sterowane konfiguracją i domyślnie wyłączone. Beta zasięgu jest dołączana
 * przy strategii globalnej, a pomijana po odmowie zasięgu.
 *
 * @param params Parametry żądania przed nałożeniem planu.
 * @param keys Konfiguracja sektora buforowania.
 * @param options Opcje zaczepu żądania.
 * @returns Parametry żądania po nałożeniu planu wraz z zaplanowanym żądaniem.
 */
function applyRequestPlan(
  params: MessageCreateParams,
  keys: CacheKeys,
  options: RequestHookOptions = {},
): RequestHookResult {
  const system = systemInput(params.system, keys.boundaryMarker);
  const apiSystemAllowed = options.canMarkApiSystem !== false;
  const plan = planRequest(
    {
      systemParts: system.parts,
      entries: toEntries(params.messages),
      ttl: {
        querySource: options.querySource ?? "sdk",
        subscriber: false,
        usingOverage: false,
        ...options.ttl,
      },
      system: { projectBlocks: IDENTITY_SET, instructionBlocks: system.instructionBlocks, globalStrategy: true },
      placement: {
        cachingEnabled: true,
        skipCacheWrite: options.skipCacheWrite ?? false,
        canMarkApiSystem: apiSystemAllowed && !keys.simulateProxy,
        forkCachePin: keys.forkPin,
        requestLevelMarker: options.requestLevelMarker === true,
        forkPinStepBack: false,
      },
      ...(options.scopeRefused !== undefined ? { scopeRefused: options.scopeRefused } : {}),
      ...(options.selectMarkers !== undefined ? { selectMarkers: options.selectMarkers } : {}),
    },
    keys,
  );
  const scoped = plan.caching && options.scopeRefused !== true;
  const betas = [...new Set([...(params.betas ?? []), ...plan.requiredBetas, ...(scoped ? [SCOPE_BETA] : [])])];
  const next: MessageCreateParams = {
    ...params,
    system: plan.system,
    messages: plan.messages,
    ...(betas.length > 0 ? { betas } : {}),
  };
  return { params: next, plan };
}

export { SCOPE_BETA, applyRequestPlan };
export type { RequestHookOptions, RequestHookResult };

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
