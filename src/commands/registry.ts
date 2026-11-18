// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rejestr poleceń „/”. Przechowuje polecenia pod nazwą i aliasami, rozkłada wpisany wiersz na nazwę
// polecenia i jego argument oraz udostępnia listę poleceń do podpowiedzi i do polecenia /help.

import type { Command } from "./types.ts";

interface ParsedInput {
  command: Command;
  args: string;
}

/** Zwraca true, gdy wpisany wiersz zaczyna się od znaku ukośnika, czyli jest poleceniem. */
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

  /** Rozkłada wiersz „/nazwa reszta” na polecenie i argument; zwraca undefined dla nieznanej nazwy. */
  function parse(input: string): ParsedInput | undefined {
    const trimmed = input.trimStart().replace(/^\//, "");
    const space = trimmed.indexOf(" ");
    const name = space === -1 ? trimmed : trimmed.slice(0, space);
    const args = space === -1 ? "" : trimmed.slice(space + 1).trim();
    const command = byName.get(name);
    return command ? { command, args } : undefined;
  }

  return { list, find, parse };
}

export { createCommandRegistry, isCommandInput };
export type { ParsedInput };
