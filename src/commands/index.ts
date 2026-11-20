// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Złożenie wbudowanych poleceń „/” i utworzenie ich rejestru. Polecenie help wypisuje listę
// wszystkich poleceń, dlatego powstaje tu, gdzie zebrana jest pełna lista.

import type { Command } from "./types.ts";
import { createCommandRegistry, isCommandInput } from "./registry.ts";
import { contextSnapshot, infoCommands } from "./builtin/info.ts";
import { controlCommands } from "./builtin/control.ts";
import { resourceCommands } from "./builtin/resources.ts";
import { extraCommands } from "./builtin/extra.ts";
import { moreCommands } from "./builtin/more.ts";
import { operatorCommands } from "./builtin/operator.ts";
import { cacheCommands } from "./builtin/cache.ts";

function formatHelp(commands: Command[]): string {
  return commands
    .slice()
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((command) => "/" + command.name + (command.argumentHint ? " " + command.argumentHint : "") + " — " + command.description)
    .join("\n");
}

function createBuiltinCommands(): Command[] {
  const commands: Command[] = [];
  const help: Command = {
    name: "help",
    aliases: ["?"],
    description: "Pokazuje listę poleceń z opisami.",
    argumentHint: "",
    kind: "local",
    run: () => ({ text: formatHelp(commands) }),
  };
  commands.push(help, ...infoCommands(), ...controlCommands(), ...resourceCommands(), ...extraCommands(), ...moreCommands(), ...operatorCommands(), ...cacheCommands());
  return commands;
}

function createBuiltinRegistry() {
  return createCommandRegistry(createBuiltinCommands());
}

export { contextSnapshot, createBuiltinCommands, createBuiltinRegistry, createCommandRegistry, formatHelp, isCommandInput };
export type { Command } from "./types.ts";
export type { CommandContext, CommandEffect, CommandResult, CommandKind, ContextSnapshot } from "./types.ts";
export type { McpServerInfo, HookConfigInfo, MemoryFileInfo, SkillInfo } from "./types.ts";
