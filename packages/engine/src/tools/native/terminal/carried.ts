// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/terminal/carried.ts
// Responsibility:   moduł odczytuje stan trwałej sesji powłoki bash zapisany w migawce (zmienne, aliasy i funkcje) oraz rozwija aliasy i funkcje sesji na polecenia, które strażnica ocenia razem z poleceniem agenta.
// Dependencies:     moduły systemu plików i ścieżek środowiska wykonawczego (node:fs, node:path).
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Stan trwałej sesji bash zapisany przez wcześniejsze wywołania: zmienne, aliasy i funkcje. */
interface Carried {
  variables: Record<string, string>;
  aliases: Record<string, string>;
  functions: Record<string, string>;
}

const NOTHING: Carried = { variables: {}, aliases: {}, functions: {} };
const STATE_BYTES_MAX = 2 * 1024 * 1024;
const VARIABLE_LINE = /^declare -[A-Za-z-]+ ([A-Za-z_][A-Za-z0-9_]*)="((?:[^"\\]|\\[^])*)"$/;
const ALIAS_LINE = /^alias ([^=\s]+)='([^]*)'$/;
const FUNCTION_LINE = /^([A-Za-z_][\w.:-]*) \(\) ?$/;
const RESERVED_VARIABLE = /^(?:DANACO_|HOME$|TMPDIR$|PATH$)/;

/** Dopisuje zmienną albo alias zapisany w jednym wierszu migawki; zmienne zastrzeżone są pomijane. */
function noteAssigned(carried: Carried, line: string): void {
  const variable = VARIABLE_LINE.exec(line);
  if (variable !== null && !RESERVED_VARIABLE.test(variable[1] ?? "")) carried.variables[variable[1] ?? ""] = (variable[2] ?? "").replace(/\\([^])/g, "$1");
  const alias = ALIAS_LINE.exec(line);
  if (alias !== null) carried.aliases[alias[1] ?? ""] = (alias[2] ?? "").replace(/'\\''/g, "'");
}

/**
 * Odczytuje stan trwałej sesji powłoki bash z migawki `state` i zwraca zapisane zmienne, aliasy
 * oraz funkcje. Brak pliku migawki albo plik przekraczający dopuszczalną wielkość skutkuje stanem pustym.
 *
 * @param stateDir Ścieżka katalogu stanu sesji terminala zawierającego plik migawki.
 * @returns Stan sesji z wyodrębnionymi zmiennymi, aliasami i funkcjami.
 */
function readCarried(stateDir: string): Carried {
  const path = join(stateDir, "state");
  if (!existsSync(path) || statSync(path).size > STATE_BYTES_MAX) return NOTHING;
  const carried: Carried = { variables: {}, aliases: {}, functions: {} };
  const lines = readFileSync(path, "utf8").split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    noteAssigned(carried, line);
    if (!FUNCTION_LINE.test(line) || lines[index + 1] !== "{ ") continue;
    const end = lines.indexOf("}", index + 2);
    if (end === -1) break;
    carried.functions[FUNCTION_LINE.exec(line)?.[1] ?? ""] = lines.slice(index + 2, end).join("\n");
    index = end;
  }
  return carried;
}

const quoted = (word: string): string => "'" + word.replace(/'/g, "'\\''") + "'";

/** Treść funkcji z parametrami pozycyjnymi zastąpionymi argumentami wywołania. */
function applied(body: string, args: readonly string[]): string {
  const all = args.map(quoted).join(" ");
  return body.replace(/"?\$(?:\{([0-9@*])\}|([0-9@*]))"?/g, (_match, braced: string | undefined, plain: string | undefined) => {
    const name = braced ?? plain ?? "";
    if (name === "@" || name === "*") return all;
    const value = args[Number(name) - 1];
    return value === undefined ? "''" : quoted(value);
  });
}

/** Polecenia wykonywane po rozwinięciu aliasów i funkcji sesji; strażnica ocenia je razem z poleceniem agenta. */
function expansions(programs: ReadonlyArray<{ name: string; args: string[] }>, carried: Carried): string[] {
  const found: string[] = [];
  for (const program of programs) {
    if (Object.hasOwn(carried.aliases, program.name)) found.push((carried.aliases[program.name] ?? "") + " " + program.args.map(quoted).join(" "));
    else if (Object.hasOwn(carried.functions, program.name)) found.push(applied(carried.functions[program.name] ?? "", program.args));
  }
  return found;
}

export { readCarried, expansions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
export type { Carried };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
