// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Host poleceń ukośnikowych sesji terminala: buduje migawkę stanu dla poleceń z rejestru sektora
// `commands`, uruchamia je i realizuje efekty możliwe w terminalu.

import type { Command, CommandContext, CommandEffect } from "../commands/index.ts";
import type { Engine } from "../engine/index.ts";
import type { OperatorHost } from "../operator/host.ts";
import type { PermissionRuntime } from "../permissions/context.ts";
import { sessionWorkPanel, workPanelAction } from "../tools/bridge/work-panel.ts";

interface SlashRegistry {
  list(): Command[];
  parse(input: string): { command: Command; args: string } | undefined;
}

type SlashOutcome =
  | { kind: "none" }
  | { kind: "text"; text: string }
  | { kind: "prompt"; text: string }
  | { kind: "quit" };

interface SlashHost {
  engine: Pick<Engine, "model" | "session" | "toolNames" | "skills" | "programs" | "setModel" | "reloadPlugins" | "reloadSkills" | "rewind" | "fork" | "resumeSession" | "setOutputStyle"> &
    Partial<Pick<Engine, "cache">>;
  registry: SlashRegistry;
  version: string;
  cwd: string;
  permissionMode?: string;
  permissions?: Pick<PermissionRuntime, "mode" | "setMode" | "leavePlan" | "addDirectory">;
  /** Wejście Operatora terminala; wiersz polecenia wpisany w terminalu jest kanałem atestowanym. */
  operator?: Pick<OperatorHost, "command">;
}

function snapshot(host: SlashHost): CommandContext {
  const tools = host.engine.toolNames;
  // Serwery MCP skonfigurowane: stan i liczba narzędzi wyliczona z prefiksu mcp__<serwer>__.
  const mcpServersConfigured = host.engine.programs.servers.map((server) => {
    const toolCount = tools.filter((tool) => tool.startsWith("mcp__" + server.name + "__")).length;
    return { name: server.name, status: server.status, ...(toolCount > 0 ? { toolCount } : {}) };
  });
  return {
    model: host.engine.model,
    permissionMode: host.permissions?.mode() ?? host.permissionMode ?? "default",
    cwd: host.cwd,
    sessionId: host.engine.session.id,
    danacoVersion: host.version,
    protocolVersion: "",
    tools,
    skills: host.engine.skills,
    slashCommands: host.registry.list().map((command) => command.name),
    mcpServers: host.engine.programs.servers.map((server) => ({ name: server.name, status: server.status })),
    memoryFiles: [],
    hooks: [],
    mcpServersConfigured,
    skillsManaged: host.engine.skills.map((name) => ({ name })),
    models: [],
    costUsd: 0,
    turns: 0,
    contextTokens: 0,
    contextLimit: 0,
    cache: host.engine.cache?.(),
  };
}

/** Efekty sektora uprawnień: zmiana trybu z kontrolą dostępności, wyjście z planu i katalog roboczy. */
function applyPermissionEffect(host: SlashHost, effect: CommandEffect): SlashOutcome | undefined {
  const permissions = host.permissions;
  if (permissions === undefined) return undefined;
  if (effect.kind === "setPermissionMode") {
    const changed = permissions.setMode(effect.mode);
    return { kind: "text", text: changed.ok ? `Permission mode set to ${changed.value}.` : `Permission mode not changed: ${changed.error.message}.` };
  }
  if (effect.kind === "toggle" && effect.feature === "plan") return { kind: "text", text: `Permission mode set to ${permissions.leavePlan()}.` };
  if (effect.kind !== "addDir") return undefined;
  const added = permissions.addDirectory(effect.path);
  return { kind: "text", text: added.ok ? `Working directory added: ${added.value.path}.` : `Working directory not added: ${added.error.message}.` };
}

/** Efekt możliwy w terminalu zmienia stan hosta; pozostałe zwracają komunikat o braku obsługi. */
function applyEffect(host: SlashHost, effect: CommandEffect | undefined): SlashOutcome | undefined {
  if (!effect || effect.kind === "none") return undefined;
  const permitted = applyPermissionEffect(host, effect);
  if (permitted !== undefined) return permitted;
  if (effect.kind === "quit") return { kind: "quit" };
  const panel = workPanelAction(effect);
  if (panel !== undefined) return { kind: "text", text: sessionWorkPanel(host.engine.session.dir, panel, Date.now()).text };
  if (effect.kind === "operatorTool") return { kind: "text", text: host.operator?.command(effect).text ?? "Operator commands are not available in this session." };
  if (effect.kind === "setModel") {
    host.engine.setModel(effect.model);
    return { kind: "text", text: `Model set to ${effect.model}.` };
  }
  if (effect.kind === "sendPrompt") return { kind: "prompt", text: effect.prompt };
  if (effect.kind === "reload") {
    if (effect.target === "plugins") return { kind: "text", text: host.engine.reloadPlugins() };
    if (effect.target === "skills") return { kind: "text", text: host.engine.reloadSkills() };
    return { kind: "text", text: `Unknown reload target: ${effect.target}.` };
  }
  // Sterowanie sesją przez operacje sesji Code CLI: cofnięcie tury, rozwidlenie i wznowienie.
  if (effect.kind === "rewind") return { kind: "text", text: host.engine.rewind() };
  if (effect.kind === "fork" || effect.kind === "branch") return { kind: "text", text: host.engine.fork() };
  if (effect.kind === "resume") return { kind: "text", text: host.engine.resumeSession(effect.sessionId) };
  // Styl odpowiedzi: zapis wyboru i przebudowa aktywnego stylu po stronie sesji Code CLI.
  if (effect.kind === "setOutputStyle") return { kind: "text", text: host.engine.setOutputStyle(effect.style) };
  return { kind: "text", text: `The effect "${effect.kind}" is not supported in the terminal session.` };
}

/** Zwraca `undefined`, gdy wiersz nie jest znanym poleceniem i trafia do modelu jako zwykła wiadomość. */
async function runSlash(host: SlashHost, line: string): Promise<SlashOutcome | undefined> {
  if (!line.trimStart().startsWith("/")) return undefined;
  const parsed = host.registry.parse(line);
  if (!parsed) return undefined;
  const result = await parsed.command.run(parsed.args, snapshot(host));
  if (parsed.command.kind === "prompt") return { kind: "prompt", text: result.text };
  const effect = applyEffect(host, result.effect);
  if (effect?.kind === "quit" || effect?.kind === "prompt") return effect;
  const text = [result.text, effect?.kind === "text" ? effect.text : ""].filter((part) => part !== "").join("\n");
  return text === "" ? { kind: "none" } : { kind: "text", text };
}

export { runSlash, snapshot };
export type { SlashHost, SlashOutcome, SlashRegistry };
