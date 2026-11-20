// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Nagłówki x-danaco-* opisujące sesję: rodzaj sesji, agenta, kontener, aplikację kliencką i
// użyte narzędzia.

/** Kontekst sesji; nagłówek powstaje tylko dla wartości niepustej. */
interface AppHeaderContext {
  background?: boolean;
  agentId?: string;
  parentAgentId?: string;
  remoteContainerId?: string;
  remoteSessionId?: string;
  clientApp?: string;
  toolNames?: readonly string[];
}

const TOOLS_MAX_ENTRIES = 64;

const TOOLS_MAX_BYTES = 7168;

const TOOL_NAME_MAX_BYTES = 256;

function escapeNonAscii(text: string): string {
  return text.replace(/[\u007f-\uffff]/g, (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
}

/** Lista JSON nazw narzędzi: najwyżej 64 wpisy i 7168 bajtów; nazwy puste lub zbyt długie są pomijane. */
function toolsHeaderValue(names: readonly string[]): string | undefined {
  const encoder = new TextEncoder();
  const kept: string[] = [];
  for (const name of names) {
    if (kept.length >= TOOLS_MAX_ENTRIES) break;
    if (!name || encoder.encode(name).byteLength > TOOL_NAME_MAX_BYTES) continue;
    const candidate = escapeNonAscii(JSON.stringify([...kept, name]));
    if (encoder.encode(candidate).byteLength > TOOLS_MAX_BYTES) break;
    kept.push(name);
  }
  return kept.length > 0 ? escapeNonAscii(JSON.stringify(kept)) : undefined;
}

/** Nagłówki aplikacji: rodzaj sesji zawsze, pozostałe tylko dla wartości niepustych. */
function appHeaders(context: AppHeaderContext): Record<string, string> {
  const headers: Record<string, string> = { "x-danaco-app": context.background ? "cli-bg" : "cli" };
  if (context.remoteContainerId) headers["x-danaco-remote-container-id"] = context.remoteContainerId;
  if (context.remoteSessionId) headers["x-danaco-remote-session-id"] = context.remoteSessionId;
  if (context.clientApp) headers["x-danaco-client-app"] = context.clientApp;
  if (context.agentId) headers["x-danaco-agent-id"] = context.agentId;
  if (context.parentAgentId) headers["x-danaco-parent-agent-id"] = context.parentAgentId;
  const tools = context.toolNames ? toolsHeaderValue(context.toolNames) : undefined;
  if (tools) headers["x-danaco-tools-used"] = tools;
  return headers;
}

export type { AppHeaderContext };
export { TOOLS_MAX_ENTRIES, TOOLS_MAX_BYTES, TOOL_NAME_MAX_BYTES, escapeNonAscii, toolsHeaderValue, appHeaders };
