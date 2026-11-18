// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł nagłówków warstwy aplikacji. Odpowiada za nagłówki x-danaco-* opisujące sesję: rodzaj
// sesji, identyfikator agenta i agenta nadrzędnego, kontener i sesję zdalną, aplikację kliencką
// oraz listę użytych narzędzi z limitami rozmiaru jak w pierwowzorze.

// --- Kontekst sesji przekazywany przez sektory rdzenia i agentów ---
/**
 * Kontekst sesji do nagłówków. Każde pole jest opcjonalne; nagłówek powstaje tylko dla wartości
 * niepustej. `background` wybiera rodzaj sesji w tle.
 */
interface AppHeaderContext {
  background?: boolean;
  agentId?: string;
  parentAgentId?: string;
  remoteContainerId?: string;
  remoteSessionId?: string;
  clientApp?: string;
  toolNames?: readonly string[];
}

// --- Limity listy użytych narzędzi ---
/** Największa liczba nazw narzędzi w nagłówku. */
const TOOLS_MAX_ENTRIES = 64;

/** Największy rozmiar wartości nagłówka narzędzi w bajtach. */
const TOOLS_MAX_BYTES = 7168;

/** Największy rozmiar jednej nazwy narzędzia w bajtach. */
const TOOL_NAME_MAX_BYTES = 256;

/** Zamienia znaki od U+007F wzwyż na sekwencje `\uXXXX` (cztery małe cyfry szesnastkowe). */
function escapeNonAscii(text: string): string {
  return text.replace(/[\u007f-￿]/g, (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
}

/**
 * Buduje wartość nagłówka narzędzi: lista JSON nazw, z pominięciem nazw pustych i dłuższych niż
 * limit bajtów, najwyżej 64 wpisy, całość najwyżej 7168 bajtów (nadmiarowe nazwy odpadają od
 * końca). Brak nazw daje `undefined`.
 */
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

// --- Budowa nagłówków ---
/**
 * Buduje nagłówki aplikacji: rodzaj sesji (`cli` albo `cli-bg`) zawsze, pozostałe tylko dla
 * wartości niepustych, w stałej kolejności.
 */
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
