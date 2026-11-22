// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: rejestr poleceń wiersza poleceń „/” Danaco Code.
// Odpowiedzialność: moduł buduje indeks poleceń po nazwach oraz aliasach, udostępnia wyszukiwanie
// polecenia, posortowane zestawienie poleceń oraz rozkład wiersza wejściowego na nazwę polecenia i
// jego argument.
// Zależności: moduł korzysta z typu Command modułu typów poleceń.

import type { Command } from "./types.ts";

/**
 * Wynik rozkładu wiersza wejściowego na polecenie. Pole `command` wskazuje dopasowane polecenie, a
 * pole `args` zawiera pozostałą część wiersza przekazywaną poleceniu jako argument.
 */
interface ParsedInput {
  command: Command;
  args: string;
}

/**
 * Rozstrzyga, czy wiersz wejściowy jest wywołaniem polecenia wiersza poleceń.
 *
 * @param input Wiersz wejściowy wprowadzony przez użytkownika.
 * @returns Wartość prawda, gdy po pominięciu początkowych znaków odstępu wiersz rozpoczyna się
 *   znakiem ukośnika; w przeciwnym razie wartość fałsz.
 */
function isCommandInput(input: string): boolean {
  return input.trimStart().startsWith("/");
}

/**
 * Tworzy rejestr poleceń na podstawie przekazanej listy definicji. Rejestr indeksuje polecenia po
 * nazwie oraz po każdym aliasie i udostępnia operacje odczytu: zestawienie, wyszukiwanie i rozkład
 * wiersza wejściowego.
 *
 * @param commands Lista definicji poleceń do zarejestrowania.
 * @returns Obiekt z metodami `list`, `find` oraz `parse` operującymi na zarejestrowanych
 *   poleceniach.
 */
function createCommandRegistry(commands: Command[]) {
  const byName = new Map<string, Command>();
  for (const command of commands) {
    byName.set(command.name, command);
    for (const alias of command.aliases) byName.set(alias, command);
  }

  /**
   * Zwraca kopię listy poleceń uporządkowaną rosnąco według nazwy.
   *
   * @returns Nowa tablica definicji poleceń posortowana po nazwie.
   */
  function list(): Command[] {
    return commands.slice().sort((left, right) => left.name.localeCompare(right.name));
  }

  /**
   * Wyszukuje polecenie po nazwie albo aliasie, pomijając opcjonalny początkowy znak ukośnika.
   *
   * @param nameOrAlias Nazwa polecenia albo jego alias, opcjonalnie poprzedzone znakiem ukośnika.
   * @returns Dopasowana definicja polecenia albo wartość undefined, gdy brak dopasowania.
   */
  function find(nameOrAlias: string): Command | undefined {
    return byName.get(nameOrAlias.replace(/^\//, ""));
  }

  /**
   * Rozkłada wiersz wejściowy postaci „/nazwa reszta” na nazwę polecenia oraz argument, przyjmując
   * pierwszy znak odstępu jako separator nazwy od reszty wiersza.
   *
   * @param input Wiersz wejściowy rozpoczynający się nazwą polecenia.
   * @returns Para dopasowanego polecenia i jego argumentu albo wartość undefined, gdy nazwa nie
   *   odpowiada żadnemu zarejestrowanemu poleceniu.
   */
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

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
