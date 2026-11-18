// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyłuskiwania treści z wywołań narzędzi. Odpowiada za ustalenie, jaką treść wywołanie
// narzędzia zapisu doda do pliku (zapis całego pliku, jedna edycja albo lista edycji) oraz jaką
// treść ma commit (pole `message` albo opcje `-m` i `--message` polecenia `git commit`, także
// z dokumentu wbudowanego). Edycje są stosowane do aktualnej treści pliku; gdy się nie da,
// sprawdzany jest sam wstawiany fragment.

import { isAbsolute, join, resolve } from "node:path";
import { ShellSyntaxError, shellWords } from "../../shell-words.ts";
import type { SourceStyle } from "./comments.ts";

// --- Zmiana pliku i język ---
/** Zmiana pliku: ścieżka bezwzględna, treść przed i po zapisie oraz znacznik nowego pliku. */
interface ProposedChange {
  path: string;
  before: string | undefined;
  after: string;
  newFile: boolean;
}

/** Rozszerzenia plików z komentarzami w stylu `//`. */
const SLASH_EXTENSIONS = new Set([
  ".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".go", ".rs", ".java", ".kt", ".swift", ".c", ".h", ".cpp", ".hpp", ".cs",
]);

/** Zwraca styl komentarzy dla pliku albo `undefined`, gdy plik nie podlega kontroli. */
function sourceStyle(path: string, text: string): SourceStyle | undefined {
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot).toLowerCase() : "";
  if (SLASH_EXTENSIONS.has(extension)) return "slash";
  if (extension === ".py") return "hash";
  if (extension === "" && /^#!.*python/.test(text)) return "hash";
  return undefined;
}

// --- Zmiany z narzędzi zapisu ---
/** Zwraca pole tekstowe wejścia albo `undefined`, gdy pola nie ma albo nie jest napisem. */
function stringField(input: Record<string, unknown>, name: string): string | undefined {
  const value = input[name];
  return typeof value === "string" ? value : undefined;
}

/** Jedna edycja: stary fragment, nowy fragment i znacznik zastępowania wszystkich wystąpień. */
interface Edit {
  oldText: string;
  newText: string;
  all: boolean;
  regex: boolean;
}

/** Zwraca listę edycji z pól `old_string`, `new_string` i `edits` wejścia narzędzia. */
function editsOf(input: Record<string, unknown>): Edit[] {
  const list = Array.isArray(input["edits"]) ? input["edits"] : [input];
  const edits: Edit[] = [];
  for (const item of list) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const newText = stringField(record, "new_string");
    if (newText === undefined) continue;
    edits.push({
      oldText: stringField(record, "old_string") ?? "",
      newText,
      all: record["replace_all"] === true,
      regex: record["regex"] === true,
    });
  }
  return edits;
}

/** Stosuje edycję do treści; zwraca `undefined`, gdy fragmentu nie da się dokładnie zastąpić. */
function applyEdit(text: string, edit: Edit): string | undefined {
  if (edit.regex || edit.oldText === "" || !text.includes(edit.oldText)) return undefined;
  return edit.all ? text.split(edit.oldText).join(edit.newText) : text.replace(edit.oldText, () => edit.newText);
}

/** Zwraca zmianę dla edycji: treść po zastosowaniu albo sam wstawiany fragment. */
function editChange(path: string, current: string | undefined, edits: readonly Edit[]): ProposedChange | undefined {
  if (edits.length === 0) return undefined;
  if (current === undefined) {
    const created = edits.find((edit) => edit.oldText === "");
    return created === undefined ? undefined : { path, before: undefined, after: created.newText, newFile: true };
  }
  let text = current;
  for (const edit of edits) {
    const next = applyEdit(text, edit);
    if (next === undefined) {
      const fragment = edits.map((item) => item.newText).join("\n");
      return { path, before: edits.map((item) => item.oldText).join("\n"), after: fragment, newFile: false };
    }
    text = next;
  }
  return { path, before: current, after: text, newFile: false };
}

/**
 * Zwraca zmianę pliku wynikającą z wywołania narzędzia zapisu albo `undefined`, gdy wywołanie
 * nie niesie treści do kontroli. `readText` zwraca aktualną treść pliku albo `undefined`.
 */
function proposedChange(
  input: Record<string, unknown>,
  workingDirectory: string,
  readText: (path: string) => string | undefined,
): ProposedChange | undefined {
  const given = stringField(input, "file_path") ?? stringField(input, "path");
  if (given === undefined || given === "") return undefined;
  const path = isAbsolute(given) ? resolve(given) : resolve(join(workingDirectory, given));
  const current = readText(path);
  const content = stringField(input, "content");
  if (content !== undefined) return { path, before: current, after: content, newFile: current === undefined };
  return editChange(path, current, editsOf(input));
}

// --- Treść commitu ---
/** Operatory powłoki, które rozdzielają polecenia w jednym wierszu. */
const OPERATORS = new Set(["&&", "||", ";", "|", "&"]);

/** Ciała dokumentów wbudowanych (`<<EOF`) w poleceniu. */
function heredocBodies(command: string): string[] {
  const bodies: string[] = [];
  const pattern = /<<-?\s*['"]?(\w+)['"]?[^\n]*\n([\s\S]*?)\n[ \t]*\1(?=\s|$|\)|"|')/g;
  for (const match of command.matchAll(pattern)) bodies.push(match[2] ?? "");
  return bodies;
}

/** Zwraca wartości opcji `-m` i `--message` z słów polecenia `git commit`. */
function messageOptions(words: readonly string[]): string[] {
  const values: string[] = [];
  for (let index = 0; index < words.length; index++) {
    const word = words[index] ?? "";
    if (word === "--message" || (/^-[a-zA-Z]*m$/.test(word) && !word.startsWith("--"))) {
      const next = words[index + 1];
      if (next !== undefined) values.push(next);
      index++;
    } else if (word.startsWith("--message=")) values.push(word.slice("--message=".length));
    else if (/^-m./.test(word) && !word.startsWith("--")) values.push(word.slice(2));
  }
  return values;
}

/**
 * Zwraca teksty komunikatów commitu z polecenia powłoki: wartości opcji `-m` i `--message`
 * poleceń `git commit` oraz ciała dokumentów wbudowanych, gdy polecenie zawiera `git commit`.
 */
function commitMessagesFromCommand(command: string): string[] {
  if (!/\bgit\s+(?:-\S+\s+)*commit\b/.test(command)) return [];
  let words: string[] = [];
  try {
    words = shellWords(command);
  } catch (error) {
    if (!(error instanceof ShellSyntaxError)) throw error;
  }
  const messages: string[] = [];
  let start = -1;
  for (let index = 0; index <= words.length; index++) {
    const word = words[index];
    if (word === undefined || OPERATORS.has(word)) {
      if (start >= 0) messages.push(...messageOptions(words.slice(start, index)));
      start = -1;
    } else if (word === "commit" && words[index - 1] === "git" && start < 0) start = index + 1;
  }
  return [...messages.filter((text) => !text.includes("<<")), ...heredocBodies(command)];
}

export { commitMessagesFromCommand, heredocBodies, proposedChange, sourceStyle };
export type { ProposedChange };
