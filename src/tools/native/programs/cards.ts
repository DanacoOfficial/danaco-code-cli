// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ToolContext } from "../core/index.ts";
import type { Catalog, Entry, Skill } from "./catalog.ts";
import { fold, queryWords } from "./text.ts";

const STATE_FILE = "cards.json";
const SECTION_START = /^[A-ZĄĆĘŁŃÓŚŹŻ][^:\n]{2,40}:/;
const PRIORITY_LABELS = ["Wywołanie", "Pułapki"];
const SKIPPED_LABELS = ["Pełna instrukcja"];
const QUERY_SECTIONS = 3;
const WRAPPERS = new Set(["sudo", "env", "time", "nice", "nohup", "exec", "command", "builtin", "xargs", "timeout", "if", "then", "else", "elif", "do", "while", "until", "!"]);

interface CardMark {
  at: number;
  etag: string;
}

type CardMarks = Record<string, CardMark>;

interface Section {
  heading: string;
  body: string;
}

/** Stan odczytu kart programów w sesji: `$DANACO_SESSION/native/programs/cards.json`. */
function readMarks(context: ToolContext): CardMarks {
  try {
    const data: unknown = JSON.parse(readFileSync(join(context.session.area("programs"), STATE_FILE), "utf8"));
    return typeof data === "object" && data !== null ? (data as CardMarks) : {};
  } catch {
    return {};
  }
}

function writeMarks(context: ToolContext, added: ReadonlyMap<string, string>): void {
  if (added.size === 0) return;
  const marks = readMarks(context);
  for (const [name, etag] of added) marks[name] = { at: context.clock.now(), etag };
  context.session.write("programs/" + STATE_FILE, JSON.stringify(marks));
}

function fileSignature(path: string): string {
  try {
    const info = statSync(path);
    return String(info.mtimeMs) + ":" + String(info.size);
  } catch {
    return "";
  }
}

/** Skrót karty i skilla; zmienia się po zmianie wpisu rejestru albo pliku SKILL.md. */
function cardEtag(entry: Entry | null, skill: Skill | null): string {
  const parts = [entry?.detailed ?? "", entry?.path ?? "", entry?.version ?? "", entry?.verified ?? "", skill === null ? "" : fileSignature(skill.file)];
  return createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 8);
}

/** Dzieli opis szczegółowy wpisu na sekcje „Etykieta: treść”. */
function cardSections(detailed: string): Section[] {
  const sections: Section[] = [];
  for (const line of detailed.split("\n")) {
    const last = sections.at(-1);
    if (SECTION_START.test(line) || last === undefined) {
      const colon = SECTION_START.test(line) ? line.indexOf(":") : -1;
      sections.push({ heading: colon < 0 ? "" : line.slice(0, colon), body: line });
    } else last.body += "\n" + line;
  }
  return sections;
}

function isPriority(section: Section): boolean {
  return PRIORITY_LABELS.some((label) => section.heading.startsWith(label));
}

function headLine(entry: Entry, etag: string): string {
  const parts = [entry.name, "[" + entry.category + "]"];
  if (entry.optional) parts.push("[karta opcjonalna]");
  if (entry.version !== "") parts.push(entry.version);
  parts.push(entry.path === "" ? "-" : entry.path, "etag=" + etag);
  return parts.join(" ");
}

/** Karta skrócona: nagłówek, wywołanie przykładowe i pułapki. */
function compactCard(entry: Entry, etag: string): string {
  const sections = cardSections(entry.detailed);
  const lines = [headLine(entry, etag)];
  if (entry.invocation !== "" && !sections.some((section) => section.heading.startsWith("Wywołanie"))) lines.push("Wywołanie: " + entry.invocation);
  for (const label of PRIORITY_LABELS) for (const section of sections) if (section.heading.startsWith(label)) lines.push(section.body);
  return lines.join("\n");
}

/** Pozostałe sekcje karty w kolejności wpisu, bez odesłania do pliku skilla. */
function cardRest(entry: Entry): string {
  return cardSections(entry.detailed)
    .filter((section) => !isPriority(section) && !SKIPPED_LABELS.some((label) => section.heading.startsWith(label)))
    .map((section) => section.body)
    .join("\n");
}

function withoutFrontmatter(text: string): string {
  if (!text.startsWith("---")) return text;
  const end = text.indexOf("\n---", 3);
  if (end < 0) return text;
  const rest = text.indexOf("\n", end + 1);
  return rest < 0 ? "" : text.slice(rest + 1).replace(/^\n+/, "");
}

function readSkill(skill: Skill): string {
  try {
    return withoutFrontmatter(readFileSync(skill.file, "utf8")).trimEnd();
  } catch {
    return "";
  }
}

/** Sekcje skilla według nagłówków drugiego poziomu; treść sprzed pierwszego nagłówka ma nagłówek pusty. */
function skillSections(body: string): Section[] {
  const sections: Section[] = [];
  let fenced = false;
  for (const line of body.split("\n")) {
    if (line.startsWith("```")) fenced = !fenced;
    const last = sections.at(-1);
    if (!fenced && line.startsWith("## ")) sections.push({ heading: line.slice(3).trim(), body: line });
    else if (last === undefined) sections.push({ heading: "", body: line });
    else last.body += "\n" + line;
  }
  return sections;
}

function outlineLine(skill: Skill, body: string): string {
  const headings = skillSections(body).map((section) => section.heading).filter((heading) => heading !== "");
  return "Skill " + skill.file + " (" + String(body.length) + " zn.)" + (headings.length === 0 ? "" : " sekcje: " + headings.join(" | "));
}

function referencesLine(skill: Skill): string {
  const directory = join(dirname(skill.file), "references");
  try {
    const files = readdirSync(directory).sort();
    return files.length === 0 ? "" : "Materiały dodatkowe (" + directory + "): " + files.join(", ");
  } catch {
    return "";
  }
}

function findSection(sections: readonly Section[], wanted: string): Section | null {
  const key = fold(wanted).replace(/^#+\s*/, "");
  return sections.find((section) => fold(section.heading) === key) ?? sections.find((section) => section.heading !== "" && fold(section.heading).includes(key)) ?? null;
}

/** Sekcje najlepiej pasujące do słów zadania; nagłówek liczy się trzykrotnie. */
function matchSections(sections: readonly Section[], query: string): Section[] {
  const words = queryWords(query);
  const scored = sections.map((section, index) => {
    const heading = fold(section.heading);
    const body = fold(section.body);
    const points = words.reduce((sum, word) => sum + 3 * Number(heading.includes(word)) + Number(body.includes(word)), 0);
    return { section, points, index };
  });
  return scored
    .filter((item) => item.points > 0)
    .sort((left, right) => right.points - left.points || left.index - right.index)
    .slice(0, QUERY_SECTIONS)
    .map((item) => item.section);
}

function commandWord(segment: string): string {
  const tokens = segment.trim().split(/\s+/);
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index] ?? "";
    const wrapper = WRAPPERS.has(token);
    if (!wrapper && !/^\w+=/.test(token) && !(index > 0 && /^-|^\d/.test(token))) break;
    index += 1;
  }
  const word = tokens[index] ?? "";
  return word.slice(word.lastIndexOf("/") + 1);
}

/** Nazwy programów katalogu na pozycji polecenia; argumenty i treść napisów nie są brane pod uwagę. */
function commandPrograms(catalog: Catalog, command: string): string[] {
  const bare = command.replace(/'[^']*'/g, "''").replace(/"(?:[^"\\]|\\.)*"/g, '""');
  const names = new Set<string>();
  for (const segment of bare.split(/\$\(|[;&|\n(){}`]/)) {
    const name = catalog.resolveName(commandWord(segment));
    if (catalog.entries.has(name)) names.add(name);
  }
  return [...names].sort();
}

/** Programy polecenia wymagające karty, której w tej sesji nie odczytano. */
function missingCards(catalog: Catalog, command: string, marks: CardMarks): string[] {
  return commandPrograms(catalog, command).filter((name) => catalog.entries.get(name)?.optional !== true && marks[name] === undefined);
}

export { readMarks, writeMarks, cardEtag, cardSections, compactCard, cardRest, readSkill, skillSections, outlineLine, referencesLine, findSection, matchSections, commandPrograms, missingCards };
export type { CardMark, CardMarks, Section };
