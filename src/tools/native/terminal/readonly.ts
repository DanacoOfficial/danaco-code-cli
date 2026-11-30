// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: readonly (program Danaco Terminal w sektorze narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł egzekwuje tryb tylko do odczytu korzeni przestrzeni roboczej, odrzucając
//   polecenie obejmujące taki korzeń, gdy którykolwiek jego program nie jest poleceniem odczytu.
// Zależności: klasa ToolError oraz funkcje canonical i isUnder, a także typ EnvSource z modułu
//   wspólnego narzędzi natywnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError, canonical, isUnder } from "../core/index.ts";
import type { EnvSource } from "../core/index.ts";

/** Korzeń przestrzeni roboczej w trybie tylko do odczytu. */
interface ReadOnlyRoot {
  alias: string;
  path: string;
}

/** Pojedynczy program członu polecenia: jego nazwa bez katalogu oraz lista argumentów. */
interface Program {
  name: string;
  args: string[];
}

/** Dane polecenia oceniane wobec korzeni tylko do odczytu: programy członów, treść, możliwe katalogi bieżące, środowisko i korzenie. */
interface ReadOnlyRequest {
  programs: readonly Program[];
  /** Tekst polecenia razem z wejściem standardowym. */
  text: string;
  /** Katalogi bieżące możliwe w trakcie polecenia. */
  directories: readonly string[];
  env: EnvSource;
  roots: readonly ReadOnlyRoot[];
}

/** Programy, które nie zapisują plików niezależnie od argumentów. */
const READ_PROGRAMS: ReadonlySet<string> = new Set([
  ...["", ":", "[", "[[", "]]", "{", "}", "true", "false", "test", "echo", "printf", "pwd", "cd", "pushd", "popd", "exit", "return", "break", "continue", "shift"],
  ...["for", "done", "fi", "case", "esac", "export", "set", "unset", "local", "declare", "readonly", "read", "type", "which", "printenv", "date", "id", "whoami", "uname", "hostname"],
  ...["ls", "ll", "dir", "tree", "cat", "tac", "head", "tail", "wc", "nl", "od", "xxd", "hexdump", "strings", "stat", "file", "du", "df", "readlink", "realpath", "basename", "dirname"],
  ...["grep", "egrep", "fgrep", "rg", "ag", "diff", "cmp", "comm", "uniq", "cut", "tr", "column", "jq", "md5sum", "sha1sum", "sha224sum", "sha256sum", "sha384sum", "sha512sum", "b2sum", "cksum"],
  ...["get-childitem", "gci", "get-content", "gc", "select-string", "sls", "test-path", "get-item", "gi", "get-itemproperty", "write-output", "write-host", "set-location", "sl", "push-location", "pop-location"],
  ...["get-location", "gl", "resolve-path", "measure-object", "select-object", "where-object", "sort-object", "format-table", "format-list", "out-string", "get-filehash", "join-path", "split-path", "convertfrom-json", "convertto-json"],
]);

/** Programy zapisu, których cele wyznacza i sprawdza strażnica nadpisań (`planOverwrites`). */
const CHECKED_PROGRAMS: ReadonlySet<string> = new Set(["cp", "sed", "tee", "dd", "install", "truncate", "rm"]);

const FIND_WRITES = /^-(?:delete|exec|execdir|ok|okdir|fprint|fprintf|fprint0|fls)$/;
const SORT_WRITES = /^(?:-[A-Za-z]*o.*|--output(?:=.*)?)$/;
const AWK_WRITES = />|\||system\s*\(|inplace/;
const XARGS_VALUED = /^-[IiLnPsdEea]$/;

const GIT_VALUED = /^(?:-C|-c|--git-dir|--work-tree|--namespace|--exec-path|--super-prefix|--config-env)$/;
const GIT_READ: ReadonlySet<string> = new Set([
  ...["status", "log", "diff", "show", "rev-parse", "rev-list", "ls-files", "ls-tree", "cat-file", "blame", "describe", "shortlog", "grep", "merge-base", "name-rev", "show-ref"],
  ...["for-each-ref", "diff-tree", "diff-files", "diff-index", "count-objects", "var", "version", "help", "whatchanged", "check-ignore", "check-attr"],
]);
/** Podpolecenia git o trybie odczytu wyłącznie z argumentami wykazu. */
const GIT_LISTING: Readonly<Record<string, RegExp>> = {
  branch: /^(?:-a|-r|-v|-vv|--all|--remotes|--list|--show-current|--verbose|--no-color)$/,
  tag: /^(?:-l|--list|-n\d*)$/,
  remote: /^(?:-v|--verbose)$/,
  stash: /^list$/,
  worktree: /^list$/,
  config: /^(?:-l|--list|--get|--get-all|--get-regexp|--local|--global|--system|[A-Za-z][\w.-]*)$/,
};

function gitReads(args: readonly string[]): boolean {
  let index = 0;
  while (index < args.length && (args[index] ?? "").startsWith("-")) index += GIT_VALUED.test(args[index] ?? "") ? 2 : 1;
  const sub = args[index] ?? "";
  const rest = args.slice(index + 1);
  if (GIT_READ.has(sub)) return !rest.some((arg) => /^--output(?:=|$)/.test(arg));
  const listing = GIT_LISTING[sub];
  if (listing === undefined) return sub === "";
  return sub === "config" ? rest.some((arg) => /^(?:-l|--list|--get|--get-all|--get-regexp)$/.test(arg)) && rest.every((arg) => listing.test(arg)) : rest.every((arg) => listing.test(arg));
}

/** Polecenie przekazane programowi `xargs` po jego opcjach. */
function xargsCommand(args: readonly string[]): Program {
  let index = 0;
  while (index < args.length && (args[index] ?? "").startsWith("-")) index += XARGS_VALUED.test(args[index] ?? "") ? 2 : 1;
  return { name: (args[index] ?? "echo").replace(/^.*\//, ""), args: args.slice(index + 1) };
}

const CONDITIONAL: Readonly<Record<string, (args: readonly string[]) => boolean>> = {
  find: (args) => !args.some((arg) => FIND_WRITES.test(arg)),
  sort: (args) => !args.some((arg) => SORT_WRITES.test(arg)),
  awk: (args) => !AWK_WRITES.test(args.join(" ")),
  gawk: (args) => !AWK_WRITES.test(args.join(" ")),
  mawk: (args) => !AWK_WRITES.test(args.join(" ")),
  git: gitReads,
  xargs: (args) => reads(xargsCommand(args)),
};

/** Czy program wyłącznie czyta; cele programu uruchamianego przez `xargs` nie są znane, więc musi on być poleceniem odczytu. */
function reads(program: Program): boolean {
  const name = program.name.toLowerCase();
  return READ_PROGRAMS.has(name) || (CONDITIONAL[name]?.(program.args) ?? false);
}

/** Czy program jest poleceniem odczytu albo poleceniem zapisu o celach sprawdzanych przez strażnicę nadpisań. */
function permitted(program: Program): boolean {
  return reads(program) || CHECKED_PROGRAMS.has(program.name.toLowerCase());
}

function expandKnown(text: string, env: EnvSource): string {
  return text.replace(/\$(?:env:)?\{?([A-Za-z_][A-Za-z0-9_]*)\}?/gi, (match, name: string) => env[name] ?? match);
}

function mentions(text: string, root: string): boolean {
  for (let index = text.indexOf(root); index !== -1; index = text.indexOf(root, index + 1)) {
    if (!/[A-Za-z0-9_.-]/.test(text[index + root.length] ?? "")) return true;
  }
  return false;
}

/** Ścieżka słowa polecenia względem katalogu; wzorzec nazw jest ucinany do części stałej. */
function wordPath(word: string, directory: string, env: EnvSource): string | null {
  const fixed = expandKnown(word.replace(/^[<>]+/, ""), env).replace(/[*?[{].*$/, "");
  if (fixed === "" || /[$`\0]/.test(fixed)) return null;
  try {
    return canonical(fixed, directory, env)[1];
  } catch {
    return null;
  }
}

function wordForms(word: string): string[] {
  const value = word.indexOf("=");
  return value === -1 ? [word] : [word, word.slice(value + 1)];
}

function directoryRoot(request: ReadOnlyRequest): ReadOnlyRoot | null {
  for (const directory of request.directories) {
    const path = wordPath(directory, directory, request.env);
    const root = request.roots.find((item) => path !== null && isUnder(path, item.path));
    if (root !== undefined) return root;
  }
  return null;
}

function wordRoot(request: ReadOnlyRequest): ReadOnlyRoot | null {
  const words = request.programs.flatMap((program) => [program.name, ...program.args]).flatMap(wordForms);
  for (const word of words) {
    for (const directory of request.directories) {
      const path = wordPath(word, directory, request.env);
      const root = request.roots.find((item) => path !== null && isUnder(path, item.path));
      if (root !== undefined) return root;
    }
  }
  return null;
}

/** Korzeń tylko do odczytu, którego dotyczy polecenie: katalog bieżący, ścieżka w tekście albo słowo polecenia. */
function touchedRoot(request: ReadOnlyRequest): ReadOnlyRoot | null {
  const text = expandKnown(request.text, request.env);
  return directoryRoot(request) ?? request.roots.find((root) => mentions(text, root.path)) ?? wordRoot(request);
}

/**
 * Odrzuca polecenie obejmujące korzeń tylko do odczytu, gdy którykolwiek jego program nie jest poleceniem odczytu:
 * zapisu dowolnego programu (`touch`, `mkdir`, `git commit`, interpreter) nie da się ograniczyć po uruchomieniu.
 */
function rejectReadOnlyWrites(request: ReadOnlyRequest): void {
  if (request.roots.length === 0) return;
  const root = touchedRoot(request);
  if (root === null) return;
  const denied = request.programs.find((program) => !permitted(program));
  if (denied === undefined) return;
  throw new ToolError(
    "workspace_read_only",
    "Korzeń " + root.alias + " jest w trybie tylko do odczytu, a polecenie " + denied.name + " nie jest poleceniem odczytu: " + root.path + ".",
    "W korzeniu tylko do odczytu terminal uruchamia wyłącznie polecenia odczytu (ls, cat, grep, find, git log) i kopiowanie z celem poza korzeniem. Tryb zmienia Operator: SessionWorkspace action=set alias=" + root.alias + " mode=write.",
  );
}

export { rejectReadOnlyWrites, permitted };
export type { ReadOnlyRequest, ReadOnlyRoot, Program };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
