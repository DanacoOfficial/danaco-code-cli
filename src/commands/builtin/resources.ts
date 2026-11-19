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

const mcp: Command = {
  name: "mcp",
  aliases: [],
  description: "Pokazuje serwery MCP i ich stan.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => ({
    text: listOrEmpty(
      ctx.mcpServers.map((server) => server.name + " — " + server.status),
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
