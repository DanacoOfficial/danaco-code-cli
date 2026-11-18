// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Polecenie lokalne nie uruchamia tury modelu, a polecenie promptu staje się treścią tury.

import type { Command, CommandContext, CommandEffect } from "../commands/index.ts";

interface CommandRegistry {
  list(): Command[];
  parse(input: string): { command: Command; args: string } | undefined;
}

type CommandOutcome =
  | { kind: "output"; text: string; effect: CommandEffect | undefined }
  | { kind: "prompt"; text: string };

// Nieznane polecenie trafia do modelu bez zmian, jak w oryginale.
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
  return { kind: "output", text: result.text, effect: result.effect };
}

export { runCommand };
export type { CommandRegistry, CommandOutcome };
