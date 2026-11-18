// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Równoważniki narzędzi MCP Danaco.

/** Równoważniki narzędzi MCP. */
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

/** Nazwa wbudowana. */
function nativeToolName(name: string): string {
  return EQUIVALENTS.get(name) ?? name;
}

export { EQUIVALENTS, nativeToolName };
