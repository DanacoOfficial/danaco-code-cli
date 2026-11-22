// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: app-headers (sektor SDK Danaco Code).
// Odpowiedzialność: moduł buduje nagłówki `x-danaco-*` opisujące sesję, obejmujące rodzaj sesji,
//   identyfikatory agenta, kontenera oraz sesji zdalnej, aplikację kliencką i listę użytych
//   narzędzi, z ograniczeniem liczby wpisów oraz łącznego rozmiaru.
// Zależności: brak zależności modułowych; moduł operuje wyłącznie na typach standardowych.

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

/** Największa liczba narzędzi ujmowanych w nagłówku aplikacji. */
const TOOLS_MAX_ENTRIES = 64;

/** Największy rozmiar w bajtach listy narzędzi w nagłówku aplikacji. */
const TOOLS_MAX_BYTES = 7168;

/** Największy rozmiar w bajtach nazwy pojedynczego narzędzia w nagłówku aplikacji. */
const TOOL_NAME_MAX_BYTES = 256;

/** Zastępuje znaki spoza zestawu ASCII sekwencjami zapisu szesnastkowego. */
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

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
