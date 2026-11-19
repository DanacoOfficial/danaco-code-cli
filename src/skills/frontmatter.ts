// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Parser nagłówka SKILL.md: bloki > i |, listy, wartości cytowane i mapy; wiersze nieparsowalne trafiają
// do listy problemów, po której diagnostyka rozpoznaje zepsuty nagłówek.

type FrontmatterValue = string | string[] | Record<string, string>;

interface SkillFrontmatter {
  present: boolean;
  fields: Record<string, FrontmatterValue>;
  body: string;
  problems: string[];
}

const BLOCK_INDICATORS = new Set([">", ">-", "|", "|-"]);
const KEY_LINE = /^([A-Za-z0-9_-]+):\s*(.*)$/;
const BASE_KEY = /^[A-Za-z0-9_-]+:/;
const LIST_ITEM = /^\s*-\s+/;
const MAP_ENTRY = /^\s+([A-Za-z0-9_-]+):\s*(.*)$/;

function unquote(value: string): string {
  const trimmed = value.trim();
  const quoted = (trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"));
  return quoted && trimmed.length >= 2 ? trimmed.slice(1, -1) : trimmed;
}

function foldBlock(indicator: string, nested: readonly string[]): string {
  const content = nested.map((row) => row.trim());
  return indicator.startsWith(">") ? content.filter((row) => row !== "").join(" ") : content.join("\n").trim();
}

function nestedList(nested: readonly string[]): string[] | undefined {
  const items = nested.filter((row) => LIST_ITEM.test(row));
  const meaningful = nested.filter((row) => row.trim() !== "");
  if (items.length === 0 || items.length !== meaningful.length) return undefined;
  return items.map((row) => unquote(row.replace(LIST_ITEM, "")));
}

function nestedMap(nested: readonly string[]): Record<string, string> | undefined {
  const meaningful = nested.filter((row) => row.trim() !== "");
  if (meaningful.length === 0) return undefined;
  const map: Record<string, string> = {};
  for (const row of meaningful) {
    const match = MAP_ENTRY.exec(row);
    if (match === null) return undefined;
    map[match[1] ?? ""] = unquote((match[2] ?? "").trim());
  }
  return map;
}

function assignField(fields: Record<string, FrontmatterValue>, name: string, value: string, nested: readonly string[]): void {
  if (BLOCK_INDICATORS.has(value)) {
    fields[name] = foldBlock(value, nested);
    return;
  }
  if (value.startsWith("[") && value.endsWith("]")) {
    fields[name] = value.slice(1, -1).split(",").map(unquote).filter((item) => item !== "");
    return;
  }
  if (value === "") {
    const list = nestedList(nested);
    if (list !== undefined) {
      fields[name] = list;
      return;
    }
    fields[name] = nestedMap(nested) ?? "";
    return;
  }
  fields[name] = unquote([value, ...nested.map((row) => row.trim())].filter((row) => row !== "").join(" "));
}

function gatherNested(lines: readonly string[], start: number): { nested: string[]; next: number } {
  const nested: string[] = [];
  let index = start;
  while (index + 1 < lines.length) {
    const next = lines[index + 1] ?? "";
    if (BASE_KEY.test(next)) break;
    if (next.trim() === "" || /^\s/.test(next)) {
      nested.push(next);
      index++;
      continue;
    }
    break;
  }
  return { nested, next: index };
}

/** Parsuje nagłówek SKILL.md; brak bloku --- oznacza treść bez nagłówka i pusty zbiór pól. */
function parseSkillFrontmatter(text: string): SkillFrontmatter {
  const normalized = text.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(normalized);
  if (match === null) return { present: false, fields: {}, body: normalized, problems: [] };
  const lines = (match[1] ?? "").split("\n");
  const fields: Record<string, FrontmatterValue> = {};
  const problems: string[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";
    if (line.trim() === "") continue;
    const key = KEY_LINE.exec(line);
    if (key === null) {
      problems.push(line.trim());
      continue;
    }
    const gathered = gatherNested(lines, index);
    assignField(fields, key[1] ?? "", (key[2] ?? "").trim(), gathered.nested);
    index = gathered.next;
  }
  return { present: true, fields, body: normalized.slice(match[0].length), problems };
}

/** Nagłówek zepsuty: blok --- istnieje, ale zawiera wiersze niemożliwe do zinterpretowania. */
function isFrontmatterBroken(parsed: SkillFrontmatter): boolean {
  return parsed.present && parsed.problems.length > 0;
}

export { parseSkillFrontmatter, isFrontmatterBroken, unquote };
export type { SkillFrontmatter, FrontmatterValue };
