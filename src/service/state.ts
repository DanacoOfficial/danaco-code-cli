// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zmienny stan sesji prowadzonej przez klienta: tryb uprawnień, model, budżet myślenia, hooki i
// serwery MCP z inicjalizacji, odmowy uprawnień z tury oraz znacznik zakończenia sesji.

import type { PermissionDenial, PermissionMode } from "./protocol.ts";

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
