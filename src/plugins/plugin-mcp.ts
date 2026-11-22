// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: zbieranie serwerów MCP dostarczanych przez pluginy.
// Odpowiedzialność: moduł scala konfigurację serwerów MCP z manifestu pluginu z plikiem konfiguracji
// serwerów oraz podstawia tokeny katalogu głównego pluginu i katalogu projektu wraz z aliasami
// zgodności. Wynik scalenia moduł przekazuje warstwie integracyjnej do podsystemu MCP, a kolizje nazw
// serwerów gromadzi w osobnym wykazie.
// Zależności: moduł korzysta z nazw tokenów podstawień modułu keys oraz z typów modułu manifest.

import { TOKEN_PLUGIN_ROOT, TOKEN_PROJECT_DIR } from "./keys.ts";
import type { PluginFs, PluginLayout, PluginManifest } from "./manifest.ts";

/** Konfiguracja pojedynczego serwera MCP w postaci rekordu o nieokreślonym kształcie. */
type PluginMcpServer = Record<string, unknown>;

/** Wartości tokenów podstawień: katalog główny pluginu oraz katalog bieżącego projektu. */
interface SubstitutionVars {
  pluginRoot: string;
  projectDir: string;
}

/** Dane wejściowe jednego pluginu dla scalania serwerów MCP: nazwa, katalog i mapa serwerów. */
interface PluginMcpInput {
  name: string;
  dir: string;
  servers: Record<string, PluginMcpServer>;
}

/** Wynik scalania serwerów MCP: mapa serwerów, pochodzenie każdego serwera oraz lista kolizji nazw. */
interface CollectedMcp {
  servers: Record<string, PluginMcpServer>;
  provenance: Record<string, string>;
  conflicts: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tokenMap(vars: SubstitutionVars): Record<string, string> {
  return {
    [TOKEN_PLUGIN_ROOT]: vars.pluginRoot,
    [TOKEN_PROJECT_DIR]: vars.projectDir,
    CLAUDE_PLUGIN_ROOT: vars.pluginRoot,
    CLAUDE_PROJECT_DIR: vars.projectDir,
  };
}

/**
 * Podstawia w łańcuchu tokeny ujęte w nawiasy klamrowe wartościami ze słownika podstawień; token
 * nierozpoznany pozostaje bez zmiany.
 *
 * @param value Łańcuch wejściowy, w którym wykonywane jest podstawienie tokenów.
 * @param vars Wartości katalogu głównego pluginu oraz katalogu projektu.
 * @returns Łańcuch po podstawieniu rozpoznanych tokenów.
 */
function substituteTokens(value: string, vars: SubstitutionVars): string {
  const map = tokenMap(vars);
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (whole, name: string) => (Object.hasOwn(map, name) ? (map[name] ?? whole) : whole));
}

/**
 * Rekurencyjnie podstawia tokeny we wszystkich łańcuchach struktury: łańcuchy przetwarza bezpośrednio,
 * tablice i obiekty przechodzi element po elemencie, a pozostałe wartości zwraca bez zmiany.
 *
 * @param value Dowolna wartość, w której poddrzewie wykonywane jest podstawienie tokenów.
 * @param vars Wartości katalogu głównego pluginu oraz katalogu projektu.
 * @returns Struktura o tym samym kształcie z podstawionymi tokenami.
 */
function substituteDeep(value: unknown, vars: SubstitutionVars): unknown {
  if (typeof value === "string") return substituteTokens(value, vars);
  if (Array.isArray(value)) return value.map((item) => substituteDeep(item, vars));
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = substituteDeep(item, vars);
    return out;
  }
  return value;
}

/** Scala serwery z `.mcp.json` i z manifestu; wpis manifestu przesłania wpis z pliku. */
function readPluginServers(manifest: PluginManifest, layout: PluginLayout, fs: PluginFs): Record<string, PluginMcpServer> {
  const merged: Record<string, PluginMcpServer> = {};
  const file = fs.readFile(layout.mcp);
  if (file.ok) {
    try {
      const data: unknown = JSON.parse(file.value);
      if (isRecord(data) && isRecord(data["mcpServers"]))
        for (const [name, spec] of Object.entries(data["mcpServers"])) if (isRecord(spec)) merged[name] = spec;
    } catch {
      // Niepoprawny `.mcp.json` jest tu pomijany; zgłasza go walidacja pluginu.
    }
  }
  if (manifest.mcpServers !== undefined)
    for (const [name, spec] of Object.entries(manifest.mcpServers)) if (isRecord(spec)) merged[name] = spec;
  return merged;
}

/** Scala serwery wielu pluginów, podstawia tokeny i wykrywa kolizje nazw serwerów. */
function collectPluginMcpServers(plugins: readonly PluginMcpInput[], projectDir: string): CollectedMcp {
  const servers: Record<string, PluginMcpServer> = {};
  const provenance: Record<string, string> = {};
  const conflicts: string[] = [];
  for (const plugin of plugins) {
    const vars: SubstitutionVars = { pluginRoot: plugin.dir, projectDir };
    for (const [name, spec] of Object.entries(plugin.servers)) {
      if (Object.prototype.hasOwnProperty.call(servers, name)) {
        conflicts.push(name);
        continue;
      }
      servers[name] = substituteDeep(spec, vars) as PluginMcpServer;
      provenance[name] = plugin.name;
    }
  }
  return { servers, provenance, conflicts };
}

export { substituteTokens, substituteDeep, readPluginServers, collectPluginMcpServers };
export type { PluginMcpServer, SubstitutionVars, PluginMcpInput, CollectedMcp };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
