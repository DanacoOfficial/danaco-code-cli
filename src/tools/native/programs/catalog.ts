// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { allows, loadAssignment } from "./assignment.ts";
import type { Assignment } from "./assignment.ts";
import type { ProgramsSettings } from "./settings.ts";
import { fold, queryWords } from "./text.ts";

const FRONTMATTER_BYTES = 8192;

interface Entry {
  name: string;
  category: string;
  file: string;
  path: string;
  version: string;
  verified: string;
  purpose: string;
  short: string;
  detailed: string;
  invocation: string;
  whenToUse: string;
  whenNot: string[];
  declaredSkill: string;
  optional: boolean;
}

interface Skill {
  name: string;
  file: string;
}

interface Subcategory {
  key: string;
  tool: string;
  description: string;
  programs: string[];
}

interface CategoryInfo {
  description: string;
  count: number;
}

interface Hit {
  points: number;
  name: string;
  category: string;
  description: string;
  kind: "program" | "skill";
  /** Zamiennik z pola „Kiedy nie używać”, gdy zapytanie opisuje zadanie, do którego program nie służy. */
  instead: string;
}

type JsonRecord = Record<string, unknown>;

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function record(value: unknown): JsonRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as JsonRecord) : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function textList(value: unknown): string[] {
  if (typeof value === "string") return value.split(";").map((item) => item.trim()).filter((item) => item !== "");
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function mtime(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

function listDirectory(path: string): string[] {
  try {
    return readdirSync(path).sort();
  } catch {
    return [];
  }
}

/** Wiersz „Kiedy nie używać” opisu szczegółowego jako lista pozycji, gdy wpis nie ma osobnego pola. */
function avoidItems(raw: JsonRecord, detailed: string): string[] {
  const declared = textList(raw["when_not_to_use"]);
  if (declared.length > 0) return declared;
  const line = detailed.split("\n").find((item) => item.startsWith("Kiedy nie używać:"));
  return line === undefined ? [] : textList(line.slice(line.indexOf(":") + 1));
}

function toEntry(raw: JsonRecord, category: string, file: string): Entry {
  const detailed = text(raw["detailed_description"]) || text(raw["short_description"]) || text(raw["purpose"]);
  return {
    name: text(raw["command"]),
    category,
    file,
    path: text(raw["path"]),
    version: text(raw["version"]),
    verified: text(raw["verified"]),
    purpose: text(raw["purpose"]),
    short: text(raw["short_description"]) || text(raw["purpose"]),
    detailed,
    invocation: text(raw["invocation"]),
    whenToUse: textList(raw["when_to_use"]).join(" "),
    whenNot: avoidItems(raw, detailed),
    declaredSkill: text(raw["skill"]),
    optional: raw["skill_optional"] === true,
  };
}

/** Pole `description` nagłówka SKILL.md; czytany jest wyłącznie początek pliku. */
function skillDescription(file: string): string {
  let head = "";
  try {
    const descriptor = openSync(file, "r");
    const buffer = Buffer.alloc(FRONTMATTER_BYTES);
    head = buffer.toString("utf8", 0, readSync(descriptor, buffer, 0, FRONTMATTER_BYTES, 0));
    closeSync(descriptor);
  } catch {
    return "";
  }
  if (!head.startsWith("---")) return "";
  const end = head.indexOf("\n---", 3);
  const match = /^description:\s*(.*)$/m.exec(end < 0 ? head : head.slice(0, end));
  return match === null ? "" : (match[1] ?? "").trim().replace(/^"|"$/g, "");
}

/** Skille maszyn, których pul przydział maszyn profilu nie obejmuje. */
function machineHiddenSkills(vmsFile: string, assignmentFile: string): Set<string> {
  const data = record(readJson(vmsFile));
  const machines = record(data?.["vms"]);
  if (data === null || machines === null) return new Set();
  const groups = record(data["groups"]) ?? {};
  const allowed = allowedPools(Object.keys(machines), groups, assignmentFile);
  const skillOf = (pool: string): string => text(record(machines[pool])?.["skill"]);
  const hidden = new Set(Object.keys(machines).filter((pool) => !allowed.has(pool)).map(skillOf).filter((name) => name !== ""));
  for (const pool of allowed) hidden.delete(skillOf(pool));
  if (allowed.size === 0 && text(data["common_skill"]) !== "") hidden.add(text(data["common_skill"]));
  return hidden;
}

function allowedPools(pools: string[], groups: JsonRecord, assignmentFile: string): Set<string> {
  if (assignmentFile === "") return new Set(pools);
  const data = record(readJson(assignmentFile));
  if (data === null) return new Set();
  if (data["vms"] === undefined || data["vms"] === null) return new Set(pools);
  const section = record(data["vms"]);
  if (section === null) return new Set();
  if (section["all"] === true) return new Set(pools);
  const wanted = new Set(textList(section["zones"]).map((zone) => zone.trim().toLowerCase()));
  for (const [name, members] of Object.entries(groups)) if (wanted.has(name.toLowerCase())) for (const member of textList(members)) wanted.add(member);
  return new Set(pools.filter((pool) => wanted.has(pool)));
}

function loadSubcategories(file: string): Map<string, Subcategory[]> {
  const result = new Map<string, Subcategory[]>();
  for (const [key, value] of Object.entries(record(readJson(file)) ?? {})) {
    if (!Array.isArray(value)) continue;
    const items = value.map(record).filter((item): item is JsonRecord => item !== null);
    result.set(fold(key), items.map((item) => ({ key: text(item["key"]), tool: text(item["tool"]), description: text(item["description"]), programs: textList(item["programs"]) })));
  }
  return result;
}

/** Indeks katalogu programów w pamięci procesu: rejestr, wrappery, skille, kategorie i podkategorie. */
class Catalog {
  readonly fullEntries = new Map<string, Entry>();
  readonly entries = new Map<string, Entry>();
  readonly aliases = new Map<string, string>();
  readonly skills = new Map<string, Skill>();
  readonly categories = new Map<string, CategoryInfo>();
  readonly linkedSkills = new Set<string>();
  readonly hiddenSkills = new Set<string>();
  readonly machineHidden: Set<string>;
  readonly subcategories: Map<string, Subcategory[]>;
  readonly assignment: Assignment;
  readonly stamp: number;
  readonly #descriptions = new Map<string, string>();
  readonly #fields = new Map<string, string[]>();

  constructor(settings: ProgramsSettings) {
    this.assignment = loadAssignment(settings.assignmentFile);
    this.#loadRegistry(join(settings.catalog, "registry"));
    this.#loadCategoryDescriptions(join(settings.catalog, "categories.json"));
    this.#loadAliases(join(settings.catalog, "aliases.json"));
    for (const name of listDirectory(join(settings.catalog, "skills"))) {
      const file = join(settings.catalog, "skills", name, "SKILL.md");
      if (existsSync(file)) this.skills.set(name, { name, file });
    }
    for (const name of this.fullEntries.keys()) {
      const skill = this.entrySkill(name);
      if (skill === null) continue;
      this.linkedSkills.add(skill);
      if (!this.entries.has(name)) this.hiddenSkills.add(skill);
    }
    for (const name of this.entries.keys()) this.hiddenSkills.delete(this.entrySkill(name) ?? "");
    this.machineHidden = machineHiddenSkills(join(settings.catalog, "vms.json"), settings.assignmentFile);
    this.subcategories = loadSubcategories(settings.subcategoriesFile);
    this.stamp = catalogStamp(settings);
  }

  #loadRegistry(directory: string): void {
    for (const fileName of listDirectory(directory).filter((name) => name.endsWith(".json"))) {
      const file = join(directory, fileName);
      const data = record(readJson(file));
      const tools = Array.isArray(data?.["tools"]) ? (data["tools"] as unknown[]) : [];
      for (const raw of tools.map(record)) {
        if (raw === null || text(raw["command"]) === "") continue;
        const entry = toEntry(raw, text(raw["category"]) || text(data?.["category"]) || "other", file);
        this.fullEntries.set(entry.name, entry);
        for (const alias of textList(raw["aliases"])) this.aliases.set(alias, entry.name);
        if (!allows(this.assignment, entry.name, entry.category)) continue;
        this.entries.set(entry.name, entry);
        const info = this.categories.get(entry.category) ?? { description: "", count: 0 };
        info.count += 1;
        this.categories.set(entry.category, info);
      }
    }
  }

  #loadCategoryDescriptions(file: string): void {
    for (const [name, description] of Object.entries(record(readJson(file)) ?? {})) {
      if (!this.assignment.all && !this.categories.has(name)) continue;
      const info = this.categories.get(name) ?? { description: "", count: 0 };
      info.description = text(description);
      this.categories.set(name, info);
    }
  }

  #loadAliases(file: string): void {
    for (const [alias, data] of Object.entries(record(record(readJson(file))?.["aliases"]) ?? {})) {
      const main = text(record(data)?.["alias_of"]);
      if (this.fullEntries.has(main)) this.aliases.set(alias, main);
    }
  }

  /** Katalog skilla programu: pole `skill` wpisu albo katalog o nazwie programu. */
  entrySkill(name: string): string | null {
    const declared = this.fullEntries.get(name)?.declaredSkill ?? "";
    if (declared !== "" && this.skills.has(declared)) return declared;
    return this.skills.has(name) ? name : null;
  }

  /** Nazwa pozycji katalogu: dokładna albo pozycja główna wrappera. */
  resolveName(name: string): string {
    if (this.entries.has(name)) return name;
    const main = this.aliases.get(name);
    return main !== undefined && this.entries.has(main) ? main : name;
  }

  skillVisible(name: string): boolean {
    return this.skills.has(name) && !this.hiddenSkills.has(name) && !this.machineHidden.has(name);
  }

  describeSkill(name: string): string {
    const known = this.#descriptions.get(name);
    if (known !== undefined) return known;
    const skill = this.skills.get(name);
    const description = skill === undefined ? "" : skillDescription(skill.file);
    this.#descriptions.set(name, description);
    return description;
  }

  categoryName(requested: string): string | null {
    const key = fold(requested);
    return [...this.categories.keys()].find((name) => fold(name) === key) ?? null;
  }

  inCategory(category: string): Entry[] {
    const key = fold(category);
    return [...this.entries.values()].filter((entry) => fold(entry.category) === key).sort((left, right) => (left.name < right.name ? -1 : 1));
  }

  #entryFields(entry: Entry): string[] {
    let fields = this.#fields.get(entry.name);
    if (fields === undefined) {
      fields = [fold(entry.name), fold(entry.whenToUse), fold(entry.purpose), fold(entry.category), fold(this.describeSkill(this.entrySkill(entry.name) ?? ""))];
      this.#fields.set(entry.name, fields);
    }
    return fields;
  }

  #points(entry: Entry, words: string[]): number {
    const [name = "", when = "", purpose = "", category = "", skill = ""] = this.#entryFields(entry);
    let points = 0;
    for (const word of words) {
      if (word === name) points += 100;
      else if (name.startsWith(word)) points += 40;
      else if (name.includes(word)) points += 20;
      points += 8 * Number(when.includes(word)) + 5 * Number(purpose.includes(word)) + 5 * Number(category.includes(word)) + 3 * Number(skill.includes(word));
    }
    const everywhere = words.every((word) => name.includes(word) || when.includes(word) || purpose.includes(word) || category.includes(word) || skill.includes(word));
    return words.length > 0 && everywhere ? points + 15 : points;
  }

  /** Wyszukiwanie w przydziale: programy według punktów pól wpisu, skille samodzielne według nazwy i opisu. */
  search(query: string, category: string | null, limit: number): Hit[] {
    const words = queryWords(query);
    const hits: Hit[] = [];
    const key = category === null ? null : fold(category);
    for (const entry of this.entries.values()) {
      if (key !== null && fold(entry.category) !== key) continue;
      const points = this.#points(entry, words);
      if (points === 0) continue;
      const instead = substitute(entry, words);
      hits.push({ points: instead === "" ? points : Math.max(1, points - AVOID_PENALTY), name: entry.name, category: entry.category, description: entry.purpose, kind: "program", instead });
    }
    if (key === null) hits.push(...this.#skillHits(words));
    hits.sort((left, right) => right.points - left.points || (left.name < right.name ? -1 : 1));
    return hits.slice(0, limit);
  }

  /** Nazwy podobne do nieznanej: trafienia wyszukiwania, a potem nazwy różniące się najwyżej o trzecią część znaków. */
  similar(requested: string, limit: number): string[] {
    const names = new Set(this.search(requested, null, limit).map((hit) => hit.name));
    const wanted = fold(requested);
    const allowed = Math.max(1, Math.floor(wanted.length / 3));
    const near = [...this.entries.keys(), ...this.aliases.keys()]
      .map((name) => ({ name, distance: editDistance(wanted, fold(name)) }))
      .filter((item) => item.distance <= allowed)
      .sort((left, right) => left.distance - right.distance || (left.name < right.name ? -1 : 1));
    for (const item of near) names.add(item.name);
    return [...names].slice(0, limit);
  }

  #skillHits(words: string[]): Hit[] {
    const hits: Hit[] = [];
    for (const name of this.skills.keys()) {
      if (this.fullEntries.has(name) || this.linkedSkills.has(name) || this.machineHidden.has(name)) continue;
      const foldedName = fold(name);
      const description = this.describeSkill(name);
      const foldedDescription = fold(description);
      const points = words.reduce((sum, word) => sum + 30 * Number(foldedName.includes(word)) + 4 * Number(foldedDescription.includes(word)), 0);
      if (points > 0) hits.push({ points, name, category: "skill", description, kind: "skill", instead: "" });
    }
    return hits;
  }
}

const AVOID_PENALTY = 30;

function editDistance(left: string, right: string): number {
  if (Math.abs(left.length - right.length) > 3) return 99;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      const change = (previous[column - 1] ?? 0) + Number(left[row - 1] !== right[column - 1]);
      current.push(Math.min((previous[column] ?? 0) + 1, (current[column - 1] ?? 0) + 1, change));
    }
    previous = current;
  }
  return previous[right.length] ?? 99;
}

/** Zamiennik programu, gdy wszystkie słowa zapytania opisują sytuację z pola „Kiedy nie używać”. */
function substitute(entry: Entry, words: string[]): string {
  if (words.length === 0 || words.includes(fold(entry.name))) return "";
  for (const item of entry.whenNot) {
    const [situation = "", replacement = ""] = item.split(" — ");
    const folded = fold(situation);
    if (replacement !== "" && words.every((word) => folded.includes(word))) return replacement.trim().replace(/\.$/, "");
  }
  return "";
}

/** Znacznik aktualności katalogu: najnowszy czas zmiany plików, z których powstaje indeks. */
function catalogStamp(settings: ProgramsSettings): number {
  const registry = join(settings.catalog, "registry");
  const paths = [registry, join(settings.catalog, "skills"), join(settings.catalog, "aliases.json"), join(settings.catalog, "categories.json"), join(settings.catalog, "vms.json"), settings.subcategoriesFile];
  if (settings.assignmentFile !== "") paths.push(settings.assignmentFile);
  for (const name of listDirectory(registry)) if (name.endsWith(".json")) paths.push(join(registry, name));
  return paths.reduce((newest, path) => Math.max(newest, mtime(path)), 0);
}

const CACHE = new Map<string, Catalog>();

/** Zwraca indeks z pamięci procesu; odczyt z dysku następuje po zmianie plików katalogu albo przydziału. */
function openCatalog(settings: ProgramsSettings): Catalog {
  const key = [settings.catalog, settings.assignmentFile, settings.subcategoriesFile].join("\n");
  const cached = CACHE.get(key);
  if (cached !== undefined && cached.fullEntries.size > 0 && catalogStamp(settings) <= cached.stamp) return cached;
  const fresh = new Catalog(settings);
  CACHE.set(key, fresh);
  return fresh;
}

export { Catalog, openCatalog, catalogStamp };
export type { Entry, Skill, Subcategory, CategoryInfo, Hit };
