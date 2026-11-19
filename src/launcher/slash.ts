// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Host poleceń ukośnikowych sesji terminala: buduje migawkę stanu dla poleceń z rejestru
// `src/commands`, uruchamia je i realizuje efekty możliwe w terminalu.

import type { Command, CommandContext, CommandEffect } from "../commands/index.ts";
import type { Engine } from "../engine/index.ts";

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
  engine: Pick<Engine, "model" | "session" | "toolNames" | "skills" | "programs" | "setModel">;
  registry: SlashRegistry;
  version: string;
  cwd: string;
  permissionMode?: string;
}

function snapshot(host: SlashHost): CommandContext {
  return {
    model: host.engine.model,
    permissionMode: host.permissionMode ?? "default",
    cwd: host.cwd,
    sessionId: host.engine.session.id,
    danacoVersion: host.version,
    protocolVersion: "",
    tools: host.engine.toolNames,
    skills: host.engine.skills,
    slashCommands: host.registry.list().map((command) => command.name),
    mcpServers: Object.keys(host.engine.programs.failures).map((name) => ({ name, status: "failed" })),
    memoryFiles: [],
    hooks: [],
    models: [],
    costUsd: 0,
    turns: 0,
    contextTokens: 0,
    contextLimit: 0,
  };
}

/** Efekt możliwy w terminalu zmienia stan hosta; pozostałe zwracają komunikat o braku obsługi. */
function applyEffect(host: SlashHost, effect: CommandEffect | undefined): SlashOutcome | undefined {
  if (!effect || effect.kind === "none") return undefined;
  if (effect.kind === "quit") return { kind: "quit" };
  if (effect.kind === "setModel") {
    host.engine.setModel(effect.model);
    return { kind: "text", text: `Model set to ${effect.model}.` };
  }
  if (effect.kind === "sendPrompt") return { kind: "prompt", text: effect.prompt };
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
