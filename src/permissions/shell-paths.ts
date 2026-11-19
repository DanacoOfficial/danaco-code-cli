// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Ścieżki polecenia powłoki: argumenty, katalog polecenia i ścieżki chronione.

import { optionValues, patternBase } from "./shell-safety.ts";
import type { CommandAnalysis } from "./types.ts";

/** `hidden`: celu nie da się ustalić przed uruchomieniem; `pattern`: wzorzec nazw. */
interface ShellOperand {
  raw: string;
  path: string;
  hidden: boolean;
  pattern: boolean;
  pathLike: boolean;
}

const EXPANSION = /^=|[$`{]/;
const PATTERN = /[*?[]/;
const SEPARATOR = "/";
const HOME = "~";
const PARENT = "..";
const OPTION = "-";

function looksLikePath(value: string): boolean {
  return value.includes(SEPARATOR) || value.startsWith(HOME) || value === PARENT;
}

/** Ścieżka względna jest liczona od katalogu polecenia. */
function anchorPath(path: string, base: string | undefined): string {
  if (base === undefined || path.startsWith(SEPARATOR) || path.startsWith(HOME)) return path;
  return base.endsWith(SEPARATOR) ? `${base}${path}` : `${base}${SEPARATOR}${path}`;
}

function candidates(argument: string): string[] {
  return argument.startsWith(OPTION) ? optionValues(argument) : [argument];
}

function operandOf(raw: string, base: string | undefined): ShellOperand {
  const pathLike = looksLikePath(raw);
  const at = raw.search(PATTERN);
  const pattern = at !== -1;
  const hidden = EXPANSION.test(raw) || (pattern && raw.slice(at).split(SEPARATOR).includes(PARENT));
  return { raw, path: hidden ? raw : anchorPath(patternBase(raw, at), base), hidden, pattern, pathLike };
}

/** Argumenty poleceń razem z wartościami opcji. */
function shellOperands(analysis: CommandAnalysis, base: string | undefined): ShellOperand[] {
  const texts = analysis.commands.flatMap((simple) => simple.args.flatMap(candidates)).filter((text) => text !== "");
  return [...new Set(texts)].map((text) => operandOf(text, base));
}

/** Katalog polecenia z pierwszego niepustego pola z listy. */
function shellBase(input: unknown, fields: readonly string[]): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const record = input as Record<string, unknown>;
  for (const field of fields) {
    const value = Object.hasOwn(record, field) ? record[field] : undefined;
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return undefined;
}

/** Ścieżka chroniona ma człon o nazwie z listy. */
function isProtectedPath(path: string, names: ReadonlySet<string>): boolean {
  return path.split(SEPARATOR).some((segment) => names.has(segment));
}

export { anchorPath, shellOperands, shellBase, isProtectedPath };
export type { ShellOperand };
