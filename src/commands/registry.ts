// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rejestr poleceń „/”: wyszukiwanie po nazwie lub aliasie oraz rozkład wiersza na polecenie i argument.

import type { Command } from "./types.ts";

interface ParsedInput {
  command: Command;
  args: string;
}

function isCommandInput(input: string): boolean {
  return input.trimStart().startsWith("/");
}

function createCommandRegistry(commands: Command[]) {
  const byName = new Map<string, Command>();
  for (const command of commands) {
    byName.set(command.name, command);
    for (const alias of command.aliases) byName.set(alias, command);
  }

  function list(): Command[] {
    return commands.slice().sort((left, right) => left.name.localeCompare(right.name));
  }

  function find(nameOrAlias: string): Command | undefined {
    return byName.get(nameOrAlias.replace(/^\//, ""));
  }

  /** Rozkłada „/nazwa reszta” (separator: biały znak); nieznana nazwa daje undefined. */
  function parse(input: string): ParsedInput | undefined {
    const trimmed = input.trimStart().replace(/^\//, "");
    const space = trimmed.search(/\s/);
    const name = space === -1 ? trimmed : trimmed.slice(0, space);
    const args = space === -1 ? "" : trimmed.slice(space + 1).trim();
    const command = byName.get(name);
    return command ? { command, args } : undefined;
  }

  return { list, find, parse };
}

export { createCommandRegistry, isCommandInput };
export type { ParsedInput };
