// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: złożenie wbudowanych poleceń wiersza poleceń „/” Danaco Code.
// Odpowiedzialność: moduł zbiera definicje poleceń z grup tematycznych w jedną listę, dołącza
// polecenie pomocy wypisujące wszystkie polecenia oraz udostępnia funkcje budujące listę poleceń
// i ich rejestr; polecenie pomocy powstaje w tym module, ponieważ wymaga pełnej listy poleceń.
// Zależności: moduł korzysta z typu Command i funkcji rejestru poleceń oraz z modułów grup poleceń
// wbudowanych: informacyjnych, sterujących, zasobów, uzupełniających, rozszerzających, Operatora,
// cache i samoaktualizacji.

import type { Command } from "./types.ts";
import { createCommandRegistry, isCommandInput } from "./registry.ts";
import { contextSnapshot, infoCommands } from "./builtin/info.ts";
import { controlCommands } from "./builtin/control.ts";
import { resourceCommands } from "./builtin/resources.ts";
import { extraCommands } from "./builtin/extra.ts";
import { moreCommands } from "./builtin/more.ts";
import { operatorCommands } from "./builtin/operator.ts";
import { cacheCommands } from "./builtin/cache.ts";
import { updateCommands } from "./builtin/update.ts";
import { hostCommands } from "./builtin/host.ts";
import { cloudCommands } from "./builtin/cloud.ts";
import { remoteControlCommands } from "./builtin/remote-control.ts";

/**
 * Buduje tekst pomocy wypisujący polecenia uporządkowane po nazwie, z podpowiedzią argumentów i
 * opisem każdego polecenia.
 *
 * @param commands Lista definicji poleceń do przedstawienia w pomocy.
 * @returns Wielowierszowy tekst pomocy, po jednym wierszu na polecenie.
 */
function formatHelp(commands: Command[]): string {
  return commands
    .slice()
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((command) => "/" + command.name + (command.argumentHint ? " " + command.argumentHint : "") + " — " + command.description)
    .join("\n");
}

/**
 * Składa pełną listę wbudowanych poleceń, dołączając polecenie pomocy oraz definicje ze wszystkich
 * grup tematycznych. Polecenie pomocy odwołuje się do wspólnej listy, dzięki czemu obejmuje również
 * polecenia dodane po nim.
 *
 * @returns Lista definicji wbudowanych poleceń gotowa do zarejestrowania.
 */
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
  commands.push(help, ...infoCommands(), ...controlCommands(), ...resourceCommands(), ...extraCommands(), ...moreCommands(), ...operatorCommands(), ...cacheCommands(), ...updateCommands(), ...hostCommands(), ...cloudCommands(), ...remoteControlCommands());
  return commands;
}

/**
 * Tworzy rejestr poleceń na podstawie pełnej listy poleceń wbudowanych.
 *
 * @returns Rejestr poleceń wbudowanych z operacjami wyszukiwania, zestawienia i rozkładu wiersza.
 */
function createBuiltinRegistry() {
  return createCommandRegistry(createBuiltinCommands());
}

export { contextSnapshot, createBuiltinCommands, createBuiltinRegistry, createCommandRegistry, formatHelp, isCommandInput };
export type { Command } from "./types.ts";
export type { CommandContext, CommandEffect, CommandResult, CommandKind, ContextSnapshot } from "./types.ts";
export type { McpServerInfo, HookConfigInfo, MemoryFileInfo, SkillInfo } from "./types.ts";

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
