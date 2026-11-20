// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Host poleceń ukośnikowych sesji terminala: buduje migawkę stanu dla poleceń z rejestru sektora
// `commands`, uruchamia je i realizuje efekty możliwe w terminalu.

import { resolve } from "node:path";
import { contextSnapshot } from "../commands/index.ts";
import type { Command, CommandContext, CommandEffect } from "../commands/index.ts";
import type { Engine } from "../engine/index.ts";
import type { OperatorHost } from "../operator/host.ts";
import type { PermissionRuntime } from "../permissions/context.ts";
import { sessionWorkPanel, workPanelAction } from "../tools/bridge/work-panel.ts";
import { memoryActionOf } from "../memory/auto-memory.ts";

interface SlashRegistry {
  list(): Command[];
  parse(input: string): { command: Command; args: string } | undefined;
}

type SlashOutcome =
  | { kind: "none" }
  | { kind: "text"; text: string }
  | { kind: "prompt"; text: string }
  | { kind: "compact"; instructions: string }
  | { kind: "quit" };

interface SlashHost {
  engine: Pick<
    Engine,
    | "model"
    | "session"
    | "toolNames"
    | "skills"
    | "programs"
    | "setModel"
    | "context"
    | "setAutoCompact"
    | "compact"
    | "reloadPlugins"
    | "reloadSkills"
    | "instructions"
    | "memory"
  >;
  registry: SlashRegistry;
  version: string;
  cwd: string;
  permissionMode?: string;
  permissions?: Pick<PermissionRuntime, "mode" | "setMode" | "leavePlan" | "addDirectory">;
  /** Wejście Operatora terminala; wiersz polecenia wpisany w terminalu jest kanałem atestowanym. */
  operator?: Pick<OperatorHost, "command">;
}

function snapshot(host: SlashHost): CommandContext {
  const report = host.engine.context();
  return {
    model: host.engine.model,
    permissionMode: host.permissions?.mode() ?? host.permissionMode ?? "default",
    cwd: host.cwd,
    sessionId: host.engine.session.id,
    danacoVersion: host.version,
    protocolVersion: "",
    tools: host.engine.toolNames,
    skills: host.engine.skills,
    slashCommands: host.registry.list().map((command) => command.name),
    mcpServers: host.engine.programs.servers.map((server) => ({ name: server.name, status: server.status })),
    memoryFiles: host.engine.instructions.files().map((file) => file.path),
    hooks: [],
    models: [],
    costUsd: 0,
    turns: 0,
    contextTokens: report.usedTokens,
    contextLimit: report.contextWindow,
    context: contextSnapshot(report),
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
  if (added.ok) void host.engine.instructions.addDirectory(added.value.path);
  return { kind: "text", text: added.ok ? `Working directory added: ${added.value.path}.` : `Working directory not added: ${added.error.message}.` };
}

/** Efekty kontekstu: okno autokompakcji sesji i kompakcja na żądanie, którą host terminala wykonuje jak turę. */
function applyContextEffect(host: SlashHost, effect: CommandEffect): SlashOutcome | undefined {
  if (effect.kind === "setAutoCompact") return { kind: "text", text: host.engine.setAutoCompact(effect.tokens) };
  return effect.kind === "compact" ? { kind: "compact", instructions: effect.instructions } : undefined;
}

/** Efekt możliwy w terminalu zmienia stan hosta; pozostałe zwracają komunikat o braku obsługi. */
function applyEffect(host: SlashHost, effect: CommandEffect | undefined): SlashOutcome | undefined {
  if (!effect || effect.kind === "none") return undefined;
  const permitted = applyPermissionEffect(host, effect) ?? applyContextEffect(host, effect);
  if (permitted !== undefined) return permitted;
  if (effect.kind === "quit") return { kind: "quit" };
  const panel = workPanelAction(effect);
  if (panel !== undefined) return { kind: "text", text: sessionWorkPanel(host.engine.session.dir, panel, Date.now()).text };
  if (effect.kind === "operatorTool") return { kind: "text", text: host.operator?.command(effect).text ?? "Operator commands are not available in this session." };
  if (effect.kind === "setCwd") {
    void host.engine.instructions.setCwd(effect.path);
    return { kind: "text", text: `Instruction files follow ${resolve(host.engine.instructions.cwd(), effect.path)}.` };
  }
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
  return { kind: "text", text: `The effect "${effect.kind}" is not supported in the terminal session.` };
}

/** Działania `/memory` i `/pause-memory` wykonuje magazyn pamięci sesji. */
async function applyMemoryEffect(host: SlashHost, effect: CommandEffect | undefined): Promise<SlashOutcome | undefined> {
  const action = memoryActionOf(effect);
  return action === undefined ? undefined : { kind: "text", text: await host.engine.memory.run(action) };
}

/** Zwraca `undefined`, gdy wiersz nie jest znanym poleceniem i trafia do modelu jako zwykła wiadomość. */
async function runSlash(host: SlashHost, line: string): Promise<SlashOutcome | undefined> {
  if (!line.trimStart().startsWith("/")) return undefined;
  const parsed = host.registry.parse(line);
  if (!parsed) return undefined;
  const result = await parsed.command.run(parsed.args, snapshot(host));
  if (parsed.command.kind === "prompt") return { kind: "prompt", text: result.text };
  const effect = (await applyMemoryEffect(host, result.effect)) ?? applyEffect(host, result.effect);
  if (effect?.kind === "quit" || effect?.kind === "prompt" || effect?.kind === "compact") return effect;
  const text = [result.text, effect?.kind === "text" ? effect.text : ""].filter((part) => part !== "").join("\n");
  return text === "" ? { kind: "none" } : { kind: "text", text };
}

export { runSlash, snapshot };
export type { SlashHost, SlashOutcome, SlashRegistry };
