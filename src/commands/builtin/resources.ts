// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Polecenia zasobów wypisują to, co silnik wczytał do bieżącej sesji: hooki, serwery MCP oraz pliki
// pamięci projektu. Dane pochodzą z migawki stanu i polecenia tylko je przedstawiają.

import type { Command } from "../types.ts";

function listOrEmpty(items: string[], empty: string): string {
  return items.length === 0 ? empty : items.map((item) => "- " + item).join("\n");
}

const hooks: Command = {
  name: "hooks",
  aliases: [],
  description: "Pokazuje hooki wczytane w bieżącej sesji.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => ({ text: listOrEmpty(ctx.hooks, "Brak wczytanych hooków.") }),
};

// Dla każdego serwera pokazuje stan oraz nazwy jego narzędzi odczytane z wykazu narzędzi sesji.
function describeMcpServer(ctx: { tools: string[] }, server: { name: string; status: string }): string {
  const prefix = "mcp__" + server.name + "__";
  const names = ctx.tools.filter((tool) => tool.startsWith(prefix)).map((tool) => tool.slice(prefix.length));
  const suffix = names.length > 0 ? " (narzędzia: " + names.join(", ") + ")" : "";
  return server.name + " — " + server.status + suffix;
}

const mcp: Command = {
  name: "mcp",
  aliases: [],
  description: "Pokazuje serwery MCP, ich stan i narzędzia.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => ({
    text: listOrEmpty(
      ctx.mcpServers.map((server) => describeMcpServer(ctx, server)),
      "Brak skonfigurowanych serwerów MCP.",
    ),
  }),
};

const memory: Command = {
  name: "memory",
  aliases: [],
  description: "Pokazuje pliki pamięci projektu wczytane w sesji.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => ({ text: listOrEmpty(ctx.memoryFiles, "Brak wczytanych plików pamięci.") }),
};

const skills: Command = {
  name: "skills",
  aliases: [],
  description: "Wypisuje umiejętności dostępne w sesji.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => ({ text: listOrEmpty(ctx.skills, "Brak dostępnych umiejętności.") }),
};

function resourceCommands(): Command[] {
  return [hooks, mcp, memory, skills];
}

export { resourceCommands };
