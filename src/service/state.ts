// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł stanu sesji trybu usługi. Odpowiada za zmienny stan sesji prowadzonej przez klienta: tryb
// uprawnień, model, budżet myślenia, hooki i serwery MCP zgłoszone przy inicjalizacji, odmowy
// uprawnień zebrane w turze oraz znacznik zakończenia sesji.

import type { PermissionDenial, PermissionMode } from "./protocol.ts";

// --- Stan sesji ---
/** Dopasowanie hooka zgłoszone przez klienta: wzorzec i identyfikatory wywołań zwrotnych. */
interface HookMatcher {
  matcher?: string;
  hookCallbackIds: string[];
  timeout?: number;
  onFailure?: "continue" | "block";
}

/** Stan sesji usługi zmieniany żądaniami sterującymi klienta. */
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
  endRequested: boolean;
}

/** Tworzy stan początkowy sesji z modelem i trybem uprawnień z uruchomienia. */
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
    endRequested: false,
  };
}

/** Zwraca odmowy zebrane w turze i czyści ich listę przed kolejną turą. */
function takeDenials(state: SessionState): PermissionDenial[] {
  const denials = state.denials;
  state.denials = [];
  return denials;
}

export { createSessionState, takeDenials };
export type { HookMatcher, SessionState };
