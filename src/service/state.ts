// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/state (sektor service Danaco Code).
// Odpowiedzialność: moduł definiuje zmienny stan sesji prowadzonej przez klienta oraz operacje jego
//   tworzenia i odczytu. Stan obejmuje tryb uprawnień, wybrany model, budżet myślenia, hooki i serwery
//   MCP ustalone przy inicjalizacji, odmowy uprawnień zebrane w turze oraz znacznik żądania zakończenia
//   sesji.
// Zależności: typy `PermissionDenial` oraz `PermissionMode` z modułu protokołu sektora service.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { PermissionDenial, PermissionMode } from "./protocol.ts";

/**
 * Dopasowanie hooka. Pole `matcher` zawiera opcjonalny wzorzec wyboru zdarzeń, pole `hookCallbackIds`
 * identyfikatory wywołań zwrotnych uruchamianych po dopasowaniu, pole `timeout` opcjonalny limit czasu
 * w milisekundach, a pole `onFailure` reakcję na niepowodzenie: kontynuację albo zablokowanie.
 */
interface HookMatcher {
  matcher?: string;
  hookCallbackIds: string[];
  timeout?: number;
  onFailure?: "continue" | "block";
}

/**
 * Zmienny stan pojedynczej sesji prowadzonej przez klienta. Struktura gromadzi ustawienia przyjęte
 * przy inicjalizacji oraz dane kumulowane w trakcie tury, w tym odmowy uprawnień i znacznik żądania
 * zakończenia sesji.
 */
interface SessionState {
  permissionMode: PermissionMode;
  model: string;
  maxThinkingTokens: number | null;
  thinkingDisplay: string | null;
  initialized: boolean;
  hooks: Record<string, HookMatcher[]>;
  sdkMcpServers: string[];
  skills: string[];
  title: string | undefined;
  jsonSchema: Record<string, unknown> | undefined;
  systemPrompt: string[] | undefined;
  appendSystemPrompt: string | undefined;
  denials: PermissionDenial[];
  mcpPermissionOverrides: Record<string, PermissionMode | null>;
  endRequested: boolean;
}

/**
 * Tworzy początkowy stan sesji z zadanym modelem i trybem uprawnień.
 *
 * @param model Identyfikator modelu wybranego dla sesji.
 * @param permissionMode Początkowy tryb uprawnień sesji.
 * @returns Nowy stan sesji z wartościami domyślnymi pozostałych pól.
 */
function createSessionState(model: string, permissionMode: PermissionMode): SessionState {
  return {
    permissionMode,
    model,
    maxThinkingTokens: null,
    thinkingDisplay: null,
    initialized: false,
    hooks: {},
    sdkMcpServers: [],
    skills: [],
    title: undefined,
    jsonSchema: undefined,
    systemPrompt: undefined,
    appendSystemPrompt: undefined,
    denials: [],
    mcpPermissionOverrides: {},
    endRequested: false,
  };
}

/**
 * Pobiera i zeruje listę odmów uprawnień zgromadzonych w stanie sesji.
 *
 * @param state Stan sesji, z którego pobierane są odmowy uprawnień.
 * @returns Lista odmów uprawnień zgromadzonych do chwili wywołania.
 */
function takeDenials(state: SessionState): PermissionDenial[] {
  const denials = state.denials;
  state.denials = [];
  return denials;
}

export { createSessionState, takeDenials };
export type { HookMatcher, SessionState };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
