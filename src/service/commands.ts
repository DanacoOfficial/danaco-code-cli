// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Polecenie lokalne nie uruchamia tury modelu, a nieznane trafia do modelu bez zmian.

import type { Command, CommandContext, CommandEffect } from "../commands/index.ts";

interface CommandRegistry {
  list(): Command[];
  parse(input: string): { command: Command; args: string } | undefined;
}

type CommandOutcome =
  | { kind: "output"; text: string; effect: CommandEffect | undefined; view?: unknown }
  | { kind: "prompt"; text: string };

async function runCommand(
  registry: CommandRegistry,
  text: string,
  context: CommandContext,
): Promise<CommandOutcome | undefined> {
  if (!text.trimStart().startsWith("/")) return undefined;
  const parsed = registry.parse(text);
  if (!parsed) return undefined;
  const result = await parsed.command.run(parsed.args, context);
  if (parsed.command.kind === "prompt") return { kind: "prompt", text: result.text };
  return { kind: "output", text: result.text, effect: result.effect, ...(result.view === undefined ? {} : { view: result.view }) };
}

export { runCommand };
export type { CommandRegistry, CommandOutcome };
