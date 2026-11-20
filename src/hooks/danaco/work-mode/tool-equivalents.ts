// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/tool-equivalents.
//
// Odpowiedzialność: moduł utrzymuje odwzorowanie nazw narzędzi protokołu MCP na odpowiadające im
// nazwy narzędzi wbudowanych oraz udostępnia funkcję wyznaczającą nazwę wbudowaną dla zadanej
// nazwy narzędzia.
//
// Zależności: brak zależności zewnętrznych.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

/** Niemodyfikowalne odwzorowanie nazw narzędzi protokołu MCP na nazwy narzędzi wbudowanych. */
const EQUIVALENTS: ReadonlyMap<string, string> = new Map([
  ["mcp__Danaco__Bash", "Bash"],
  ["mcp__Danaco__PowerShell", "PowerShell"],
  ["mcp__Danaco__Monitor", "Monitor"],
  ["mcp__Danaco__Read", "Read"],
  ["mcp__Danaco__Write", "Write"],
  ["mcp__Danaco__Edit", "Edit"],
  ["mcp__Danaco__NotebookEdit", "NotebookEdit"],
  ["mcp__Danaco__SearchFile", "Glob"],
  ["mcp__Danaco__SearchContent", "Grep"],
  ["mcp__Danaco__Fetch", "WebFetch"],
  ["mcp__Danaco__SearchWeb", "WebSearch"],
]);

/**
 * Wyznacza nazwę narzędzia wbudowanego odpowiadającego narzędziu protokołu MCP.
 *
 * @param name Nazwa narzędzia protokołu MCP albo dowolna inna nazwa narzędzia.
 * @returns Nazwa narzędzia wbudowanego z odwzorowania, a dla nazwy spoza odwzorowania przekazana
 *   nazwa bez zmian.
 */
function nativeToolName(name: string): string {
  return EQUIVALENTS.get(name) ?? name;
}

export { EQUIVALENTS, nativeToolName };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
