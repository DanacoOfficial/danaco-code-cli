// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Polecenia zasobów: hooki, serwery MCP, pliki pamięci i umiejętności. Przy danych skonfigurowanych
// przez integratora pokazują pozycje zarządzane, a w ich braku listę wczytaną w bieżącej sesji.

import type { Command, McpServerInfo } from "../types.ts";

function listOrEmpty(items: string[], empty: string): string {
  return items.length === 0 ? empty : items.map((item) => "- " + item).join("\n");
}

// Opis serwera: stan, zakres i narzędzia odczytane z wykazu sesji albo liczba zadeklarowana w konfiguracji.
function describeMcpServer(tools: string[], server: McpServerInfo): string {
  const prefix = "mcp__" + server.name + "__";
  const names = tools.filter((tool) => tool.startsWith(prefix)).map((tool) => tool.slice(prefix.length));
  const scope = server.scope ? ", zakres " + server.scope : "";
  const count =
    names.length > 0
      ? " (narzędzia: " + names.join(", ") + ")"
      : server.toolCount && server.toolCount > 0
        ? " (narzędzia: " + String(server.toolCount) + ")"
        : "";
  return server.name + " — " + server.status + scope + count;
}

const MCP_ACTIONS = ["reconnect", "enable", "disable"];

const hooks: Command = {
  name: "hooks",
  aliases: [],
  description: "Pokazuje konfigurację hooków dla zdarzeń narzędzi.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => {
    const configured = ctx.hooksConfigured ?? [];
    if (configured.length === 0) return { text: listOrEmpty(ctx.hooks, "Brak skonfigurowanych hooków.") };
    const byEvent = new Map<string, string[]>();
    for (const hook of configured) {
      const detail = hook.command + (hook.matcher ? " [" + hook.matcher + "]" : "") + (hook.source ? " (" + hook.source + ")" : "");
      byEvent.set(hook.event, [...(byEvent.get(hook.event) ?? []), detail]);
    }
    const blocks = [...byEvent.entries()].map(([event, items]) => event + ":\n" + items.map((item) => "  - " + item).join("\n"));
    return { text: blocks.join("\n") };
  },
};

const mcp: Command = {
  name: "mcp",
  aliases: [],
  description: "Zarządza serwerami MCP: pokazuje skonfigurowane serwery i zleca ich przełączenie.",
  argumentHint: "[reconnect|enable|disable [<serwer>|all]]",
  kind: "local",
  run: (args, ctx) => {
    const servers: McpServerInfo[] = ctx.mcpServersConfigured ?? ctx.mcpServers;
    if (args === "") {
      const rows = servers.map((server) => describeMcpServer(ctx.tools, server));
      return { text: listOrEmpty(rows, "Brak skonfigurowanych serwerów MCP.") };
    }
    const parts = args.split(/\s+/);
    const action = parts[0] ?? "";
    if (!MCP_ACTIONS.includes(action)) return { text: "Podaj działanie: " + MCP_ACTIONS.join(", ") + " [<serwer>|all]." };
    const server = parts.slice(1).join(" ").trim() || "all";
    return { text: "Zlecono " + action + " dla serwera " + server + ".", effect: { kind: "manageMcp", action, server } };
  },
};

const memory: Command = {
  name: "memory",
  aliases: [],
  description: "Pokazuje pliki pamięci projektu i otwiera je do edycji.",
  argumentHint: "[edit]",
  kind: "local",
  run: (args, ctx) => {
    if (args === "edit") return { text: "Otwieranie plików pamięci do edycji.", effect: { kind: "editMemory", scope: "project" } };
    const managed = ctx.memoryFilesManaged ?? [];
    if (managed.length === 0) return { text: listOrEmpty(ctx.memoryFiles, "Brak plików pamięci.") };
    return { text: managed.map((file) => "- " + file.path + " (" + file.scope + ")").join("\n") };
  },
};

const skills: Command = {
  name: "skills",
  aliases: [],
  description: "Wypisuje umiejętności dostępne w sesji.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => {
    const managed = ctx.skillsManaged ?? [];
    if (managed.length === 0) return { text: listOrEmpty(ctx.skills, "Brak dostępnych umiejętności.") };
    return {
      text: managed
        .map((skill) => "- " + skill.name + (skill.source ? " (" + skill.source + ")" : "") + (skill.description ? " — " + skill.description : ""))
        .join("\n"),
    };
  },
};

function resourceCommands(): Command[] {
  return [hooks, mcp, memory, skills];
}

export { resourceCommands };
