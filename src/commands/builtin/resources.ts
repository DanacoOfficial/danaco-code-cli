// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Polecenia zasobów wypisują zasoby wczytane do bieżącej sesji: hooki, serwery MCP, pliki
// instrukcji i wpisy pamięci. Dane pochodzą z migawki stanu, a działania na pamięci `/memory`
// zleca hostowi efektem.

import type { Command, MemoryAction } from "../types.ts";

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

const MEMORY_HINT = "[add [--scope project|user|session] [--type user|feedback|project|reference] <tekst> | forget <id> | on | off | pause | resume]";
const MEMORY_MODES: readonly string[] = ["on", "off", "pause", "resume"];
const MEMORY_OPTION = /^--(scope|type)\s+(\S+)\s*/;

/** Opcje `--scope` i `--type` stoją przed treścią wpisu; zakres domyślny to projekt. */
function parseMemoryAdd(args: string): MemoryAction | string {
  let rest = args;
  let scope = "project";
  let type: string | undefined;
  for (let option = MEMORY_OPTION.exec(rest); option !== null; option = MEMORY_OPTION.exec(rest)) {
    if (option[1] === "scope") scope = option[2] ?? "";
    else type = option[2];
    rest = rest.slice(option[0].length);
  }
  if (scope !== "project" && scope !== "user" && scope !== "session") return "Zakres wpisu musi być jednym z: project, user, session.";
  if (rest.trim() === "") return "Podaj treść wpisu pamięci.";
  return { kind: "add", scope, text: rest.trim(), ...(type !== undefined && { type }) };
}

function parseMemoryAction(args: string): MemoryAction | string {
  const trimmed = args.trim();
  const head = trimmed.split(/\s+/)[0] ?? "";
  const rest = trimmed.slice(head.length).trim();
  if (head === "" || head === "show") return { kind: "show" };
  if (head === "add") return parseMemoryAdd(rest);
  if (head === "forget") return rest === "" ? "Podaj identyfikator wpisu pamięci." : { kind: "forget", id: rest };
  if (MEMORY_MODES.includes(head) && rest === "") return { kind: "mode", mode: head as "on" | "off" | "pause" | "resume" };
  return "Użycie: /memory " + MEMORY_HINT;
}

/** Pliki instrukcji pochodzą z migawki sesji, a wpisy i tryb pamięci podaje host z magazynu pamięci. */
const memory: Command = {
  name: "memory",
  aliases: [],
  description: "Pokazuje pliki instrukcji i wpisy pamięci, dodaje i usuwa wpisy oraz włącza, wyłącza i wstrzymuje pamięć automatyczną.",
  argumentHint: MEMORY_HINT,
  kind: "local",
  run: (args, ctx) => {
    const action = parseMemoryAction(args);
    if (typeof action === "string") return { text: action };
    const files = action.kind === "show" ? listOrEmpty(ctx.memoryFiles, "Brak wczytanych plików pamięci.") : "";
    return { text: files, effect: { kind: "memory", action } };
  },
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
