// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: mcp (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł obsługuje narzędzia serwerów MCP w bramce uprawnień, rozbierając nazwę
//   narzędzia na nazwę serwera i nazwę narzędzia, wyznaczając listy serwerów dozwolonych i
//   zabronionych z warstw ustawień oraz ustalając tryb uprawnień nadpisany dla serwera.
// Zależności: moduł korzysta z funkcji err i ok oraz z typu Result sektora współdzielonego, z funkcji
//   i typów trybów modułu modes oraz z typów MCP modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import { isPermissionMode, narrowMode, parseExternalMode } from "./modes.ts";
import type { ExternalPermissionMode, PermissionMode } from "./modes.ts";
import type {
  McpAccess,
  McpLayerLists,
  McpServerPolicy,
  McpToolName,
  PermissionRequest,
  UpdateError,
} from "./types.ts";

/** Przedrostek nazw narzędzi serwera MCP stanowiący stałą protokołu. */
const MCP_TOOL_PREFIX = "mcp__";

/** Separator oddzielający nazwę serwera MCP od nazwy narzędzia w pełnej nazwie narzędzia. */
const MCP_SEPARATOR = "__";

/**
 * Rozbiera nazwę narzędzia MCP na nazwę serwera i nazwę narzędzia. Nazwą serwera jest człon do
 * pierwszego separatora; pusta nazwa serwera daje brak wyniku.
 *
 * @param tool Pełna nazwa narzędzia MCP.
 * @returns Struktura z nazwą serwera i opcjonalną nazwą narzędzia albo wartość undefined, gdy nazwa
 *   nie jest nazwą narzędzia MCP.
 */
function parseMcpToolName(tool: string): McpToolName | undefined {
  if (!tool.startsWith(MCP_TOOL_PREFIX)) return undefined;
  const rest = tool.slice(MCP_TOOL_PREFIX.length);
  const cut = rest.indexOf(MCP_SEPARATOR);
  const server = cut === -1 ? rest : rest.slice(0, cut);
  if (server.length === 0) return undefined;
  const name = cut === -1 ? "" : rest.slice(cut + MCP_SEPARATOR.length);
  return name.length === 0 ? { server } : { server, tool: name };
}

/**
 * Ustala nazwę serwera MCP dla żądania. Pole serwera w żądaniu ma pierwszeństwo przed rozbiorem
 * nazwy narzędzia.
 *
 * @param request Żądanie uprawnień.
 * @returns Nazwa serwera MCP albo wartość undefined, gdy nazwy nie można ustalić.
 */
function mcpServerOf(request: PermissionRequest): string | undefined {
  if (typeof request.mcpServer === "string" && request.mcpServer.length > 0) return request.mcpServer;
  return parseMcpToolName(request.tool)?.server;
}

/**
 * Wyznacza listę możliwych nazw serwera MCP dla żądania. Nazwa serwera może zawierać separator,
 * dlatego bez pola serwera w żądaniu rozważany jest każdy człon kończący się przed separatorem.
 *
 * @param request Żądanie uprawnień.
 * @returns Lista możliwych nazw serwera MCP.
 */
function mcpServerCandidates(request: PermissionRequest): string[] {
  if (typeof request.mcpServer === "string" && request.mcpServer.length > 0) return [request.mcpServer];
  const parsed = parseMcpToolName(request.tool);
  if (parsed === undefined) return [];
  const rest = request.tool.slice(MCP_TOOL_PREFIX.length);
  const names = [parsed.server];
  for (let cut = rest.indexOf(MCP_SEPARATOR, parsed.server.length + 1); cut !== -1; cut = rest.indexOf(MCP_SEPARATOR, cut + 1)) {
    if (cut + MCP_SEPARATOR.length < rest.length) names.push(rest.slice(0, cut));
  }
  return names;
}

function mergeNames(lists: readonly (readonly string[] | undefined)[]): string[] {
  const merged = new Set<string>();
  for (const list of lists) for (const name of list ?? []) merged.add(name);
  return [...merged];
}

/**
 * Wyznacza politykę serwerów MCP na podstawie warstw ustawień oraz nadpisań trybu. Przy włączonym
 * ograniczeniu do serwerów zarządzanych lista dozwolonych pochodzi wyłącznie z warstwy zarządzanej.
 *
 * @param layers Lista warstw list serwerów dozwolonych i zabronionych.
 * @param managedServersOnly Znacznik ograniczenia listy dozwolonych do warstwy zarządzanej.
 * @param overrides Odwzorowanie serwerów na nadpisania trybu uprawnień.
 * @returns Polityka serwerów MCP obejmująca listy oraz nadpisania trybu.
 */
function resolveMcpPolicy(
  layers: readonly McpLayerLists[],
  managedServersOnly: boolean,
  overrides: Readonly<Record<string, ExternalPermissionMode>>,
): McpServerPolicy {
  const considered = managedServersOnly ? layers.filter((entry) => entry.layer === "managed") : layers;
  const defining = considered.filter((entry) => entry.allowed !== undefined);
  const policy: McpServerPolicy = {
    denied: mergeNames(layers.map((entry) => entry.denied)),
    modeOverrides: Object.fromEntries(Object.entries(overrides)),
  };
  if (defining.length === 0) return policy;
  return { ...policy, allowed: mergeNames(defining.map((entry) => entry.allowed)) };
}

/**
 * Sprawdza dostęp do serwera MCP wobec polityki. Lista zabronionych ma pierwszeństwo przed listą
 * dozwolonych.
 *
 * @param server Nazwa serwera MCP.
 * @param policy Polityka serwerów MCP.
 * @returns Wynik oceny dostępu wskazujący dopuszczenie albo powód odmowy.
 */
function checkMcpServer(server: string, policy: McpServerPolicy): McpAccess {
  const name = JSON.stringify(server);
  if (policy.denied.includes(server)) {
    return { allowed: false, reason: `MCP server ${name} is blocked by the deniedMcpServers setting` };
  }
  if (policy.allowed !== undefined && !policy.allowed.includes(server)) {
    return { allowed: false, reason: `MCP server ${name} is not listed in the allowedMcpServers setting` };
  }
  return { allowed: true };
}

/**
 * Sprawdza dostęp dla każdej możliwej nazwy serwera MCP; odmowa dla którejkolwiek nazwy zamyka
 * żądanie.
 *
 * @param servers Lista możliwych nazw serwera MCP.
 * @param policy Polityka serwerów MCP.
 * @returns Wynik oceny dostępu wskazujący dopuszczenie albo powód odmowy.
 */
function checkMcpServers(servers: readonly string[], policy: McpServerPolicy): McpAccess {
  for (const server of servers) {
    const access = checkMcpServer(server, policy);
    if (!access.allowed) return access;
  }
  return { allowed: true };
}

/**
 * Wyznacza tryb uprawnień obowiązujący dla serwera MCP. Nadpisanie nigdy nie poszerza trybu sesji, a
 * wpis nieznany jest traktowany jak tryb „default”.
 *
 * @param mode Bieżący tryb uprawnień sesji.
 * @param server Nazwa serwera MCP albo wartość undefined.
 * @param overrides Odwzorowanie serwerów na nadpisania trybu uprawnień.
 * @returns Tryb uprawnień obowiązujący dla serwera.
 */
function mcpEffectiveMode(
  mode: PermissionMode,
  server: string | undefined,
  overrides: Readonly<Record<string, PermissionMode>>,
): PermissionMode {
  if (server === undefined || !Object.hasOwn(overrides, server)) return mode;
  const declared: unknown = overrides[server];
  const override = typeof declared === "string" && isPermissionMode(declared) ? declared : "default";
  return narrowMode(override, mode) ?? mode;
}

/**
 * Waliduje nadpisanie trybu uprawnień dla serwera MCP. Wartość null zdejmuje nadpisanie, a tryb
 * wewnętrzny nie jest dopuszczany jako nadpisanie.
 *
 * @param mode Tekstowy zapis trybu albo wartość null.
 * @returns Wynik pomyślny z trybem zewnętrznym albo wartością undefined, albo wynik błędu z opisem.
 */
function validateModeOverride(mode: string | null): Result<ExternalPermissionMode | undefined, UpdateError> {
  if (mode === null) return ok(undefined);
  if (typeof mode !== "string") return err({ code: "invalid", message: "MCP mode override must be a string or null" });
  const parsed = parseExternalMode(mode);
  if (parsed !== undefined) return ok(parsed);
  if (isPermissionMode(mode.trim())) {
    return err({ code: "internal-mode", message: `mode ${JSON.stringify(mode.trim())} is internal and cannot be an MCP override` });
  }
  return err({ code: "invalid", message: `unknown permission mode ${JSON.stringify(mode)} in an MCP override` });
}

export {
  MCP_TOOL_PREFIX,
  MCP_SEPARATOR,
  parseMcpToolName,
  mcpServerOf,
  mcpServerCandidates,
  resolveMcpPolicy,
  checkMcpServer,
  checkMcpServers,
  mcpEffectiveMode,
  validateModeOverride,
};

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
