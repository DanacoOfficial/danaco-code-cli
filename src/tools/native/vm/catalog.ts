// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { defineTool, ToolError } from "../core/index.ts";
import type { EnvSource, ToolContext, ToolDefinition, ToolResult } from "../core/index.ts";
import { flagOf, invalid, listOf, textOf } from "./call.ts";
import type { Input } from "./call.ts";
import { resolveClient } from "./client.ts";
import type { VmClient } from "./client.ts";
import { CLIENT_OPERATIONS, COMMON_SKILL, POOL_SKILLS, WORK_DIRECTORIES } from "./names.ts";
import { isRecord, parseJson } from "./output.ts";
import type { Json } from "./output.ts";
import { readVmSettings } from "./settings.ts";
import type { VmSettings } from "./settings.ts";
import { AREA, loadState, updateState } from "./state.ts";

type Machine = Record<string, unknown>;

/** Wykaz maszyn po ograniczeniu do przydziału profilu. */
interface VmsData {
  vms: Record<string, Machine>;
  groups: Record<string, string[]>;
  queue: string[];
  commonSkill: string;
}

/** Zajętość puli z odpowiedzi klienta: gniazda, sesje i długość kolejki. */
interface Occupancy {
  slots: number;
  used: number;
  queued: number;
}

const VMS_FILE = "vms.json";
const SKILLS_DIR = "skills";
const STAMP_FILE = ".synced-vm";
const ASSIGNMENT_VARIABLE = "DANACO_ASSIGNMENT";
/** Klucz wykazu pul w sekcji `vms` pliku przydziału (format pliku przydziału profilu). */
const ASSIGNMENT_LIST = "zones";
const DESCRIPTION_CHARS = 160;
const REMOTE_COMMAND = "ssh -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=30";

function isLocal(settings: VmSettings): boolean {
  if (settings.catalogMode !== "") return settings.catalogMode === "local";
  return hostname() === settings.nexusHost;
}

/** Katalog programów: ustawienie Operatora, katalog nexusa albo kopia w pamięci podręcznej konta. */
function catalogDir(settings: VmSettings, env: EnvSource): string {
  if (settings.catalogDir !== "") return settings.catalogDir;
  if (isLocal(settings)) return settings.nexusCatalog;
  return join(env["XDG_CACHE_HOME"] || join(env["HOME"] ?? "/tmp", ".cache"), "danaco-programs", "catalog");
}

function skillPath(settings: VmSettings, env: EnvSource, skill: string): string {
  return join(catalogDir(settings, env), SKILLS_DIR, skill, "SKILL.md");
}

/** Sekcja `vms` pliku przydziału: wszystkie pule, żadna albo zbiór nazw. */
function readAssignment(env: EnvSource): "all" | "none" | Set<string> {
  const path = env[ASSIGNMENT_VARIABLE];
  if (path === undefined || path === "") return "all";
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return "none";
  }
  if (!isRecord(data)) return "none";
  const section = data["vms"];
  if (section === undefined || section === null) return "all";
  if (!isRecord(section)) return "none";
  const everything = section["all"] ?? false;
  const names = section[ASSIGNMENT_LIST] ?? [];
  if (typeof everything !== "boolean" || !Array.isArray(names) || !names.every((name) => typeof name === "string")) return "none";
  return everything ? "all" : new Set((names as string[]).map((name) => name.trim().toLowerCase()));
}

/** Pule objęte przydziałem; nazwa grupy w przydziale obejmuje wszystkie pule grupy. */
function allowedPools(env: EnvSource, pools: readonly string[], groups: Record<string, readonly string[]> = {}): string[] {
  const assignment = readAssignment(env);
  if (assignment === "all") return [...pools];
  if (assignment === "none") return [];
  const wanted = new Set(assignment);
  for (const [name, members] of Object.entries(groups)) if (wanted.has(name.toLowerCase())) for (const member of members) wanted.add(member);
  return pools.filter((pool) => wanted.has(pool));
}

/** Czy pula narzędzi należy do przydziału profilu; nazwa puli obejmuje także jej pule składowe. */
function isAssigned(env: EnvSource, pool: string): boolean {
  const assignment = readAssignment(env);
  if (assignment === "all" || assignment === "none") return assignment === "all";
  return [...assignment].some((name) => name === pool || name.startsWith(pool + "-"));
}

function loadVms(settings: VmSettings, env: EnvSource): VmsData | undefined {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(join(catalogDir(settings, env), VMS_FILE), "utf8"));
  } catch {
    return undefined;
  }
  if (!isRecord(data) || !isRecord(data["vms"])) return undefined;
  const rawGroups = (isRecord(data["groups"]) ? data["groups"] : {}) as Record<string, string[]>;
  const allowed = new Set(allowedPools(env, Object.keys(data["vms"]), rawGroups));
  const groups: Record<string, string[]> = {};
  for (const [name, pools] of Object.entries(rawGroups)) {
    const kept = pools.filter((pool) => allowed.has(pool));
    if (kept.length > 0) groups[name] = kept;
  }
  const vms: Record<string, Machine> = {};
  for (const [pool, machine] of Object.entries(data["vms"] as Record<string, Machine>)) if (allowed.has(pool)) vms[pool] = machine;
  const queue = Array.isArray(data["queue"]) ? data["queue"].map(String) : [];
  return { vms, groups, queue, commonSkill: String(data["common_skill"] ?? COMMON_SKILL) };
}

/** Odświeża kopię wykazu i skilli z nexusa, gdy katalog jest zdalny i kopia jest starsza niż odstęp Operatora. */
async function syncCatalog(context: ToolContext, settings: VmSettings): Promise<void> {
  if (isLocal(settings) || settings.catalogDir !== "") return;
  const directory = catalogDir(settings, context.env);
  const stamp = join(directory, STAMP_FILE);
  try {
    if (context.clock.now() - Math.floor(statSync(stamp).mtimeMs) < settings.numbers.SYNC_INTERVAL_S * 1000) return;
  } catch {
    mkdirSync(directory, { recursive: true });
  }
  const source = settings.nexusHost + ":" + settings.nexusCatalog + "/";
  const decision = await context.permission({ tool: context.call.tool, sideEffects: "network", input: {}, target: source });
  if (decision.behavior !== "allow") return;
  const includes = ["/" + VMS_FILE, "/" + SKILLS_DIR + "/", "/" + SKILLS_DIR + "/*/", "/" + SKILLS_DIR + "/*/SKILL.md"].map((item) => "--include=" + item);
  const outcome = await context.spawn({ argv: ["rsync", "-a", "-e", REMOTE_COMMAND, ...includes, "--exclude=*", source, directory + "/"], timeoutMs: settings.numbers.SYNC_TIMEOUT_S * 1000 });
  if (outcome.exitCode === 0) writeFileSync(stamp, "");
}

function field(machine: Machine, key: string, fallback = ""): string {
  const value = machine[key];
  return value === undefined || value === null ? fallback : String(value);
}

function clip(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= limit ? flat : flat.slice(0, limit - 1) + "…";
}

function secondsText(seconds: unknown): string {
  if (typeof seconds !== "number" || !Number.isInteger(seconds)) return "?";
  if (seconds % 3600 === 0) return seconds / 3600 + " h";
  return seconds % 60 === 0 ? seconds / 60 + " min" : seconds + " s";
}

function occupancyOf(record: Record<string, Json>): Occupancy {
  const sessions = record["sesje"];
  const queue = record["kolejka"];
  return { slots: Number(record["gniazda"] ?? 0), used: Array.isArray(sessions) ? sessions.length : 0, queued: Array.isArray(queue) ? queue.length : 0 };
}

/** Zajętość pul z odpowiedzi klienta na wykaz pul; kształt odpowiedzi może być listą albo obiektem. */
function occupancyIndex(json: Json | undefined): Record<string, Occupancy> {
  const index: Record<string, Occupancy> = {};
  const source = isRecord(json) && json["strefy"] !== undefined ? json["strefy"] : json;
  const items = Array.isArray(source) ? source : isRecord(source) ? Object.values(source) : [];
  for (const item of items) if (isRecord(item) && typeof item["strefa"] === "string") index[item["strefa"]] = occupancyOf(item);
  return index;
}

async function liveOccupancy(context: ToolContext, settings: VmSettings, client: VmClient): Promise<Record<string, Occupancy>> {
  const result = await client.run(context, { pool: "", vmSession: "", operation: [CLIENT_OPERATIONS.pools], timeoutS: settings.numbers.STATUS_TIMEOUT_S });
  return result.code === 0 ? occupancyIndex(parseJson(result.stdout)) : {};
}

function slotsText(machine: Machine, live: Occupancy | undefined): string {
  if (live === undefined) return "gniazda " + field(machine, "slots", "?");
  return "gniazda wolne " + Math.max(live.slots - live.used, 0) + "/" + live.slots + ", kolejka " + live.queued;
}

/** Wykaz pul: wiersz zasad wspólnych i jeden wiersz na pulę. */
function overview(data: VmsData, live: Record<string, Occupancy>, readSkills: Record<string, number>): string {
  const groupOf = new Map<string, string>();
  for (const [group, pools] of Object.entries(data.groups)) for (const pool of pools) groupOf.set(pool, group);
  const lines = ["Sesja startuje z czystego wzorca i znika po Stop (wyniki pobierz wcześniej). Kolejka: " + data.queue.join(" > ") + ". Przed Start i Exec odczytaj skill puli (Info albo VmCatalog z pool)."];
  for (const [pool, machine] of Object.entries(data.vms)) {
    const skill = field(machine, "skill");
    const group = groupOf.get(pool);
    const mark = readSkills[skill] === undefined ? "" : " (odczytany)";
    lines.push(pool + " — " + field(machine, "system") + ", " + slotsText(machine, live[pool]) + ", skill " + skill + mark + (group === undefined ? "" : ", grupa " + group));
  }
  return lines.join("\n");
}

function rolesText(machine: Machine): string {
  const roles = isRecord(machine["role_limits"]) ? machine["role_limits"] : {};
  const parts = Object.entries(roles).map(([role, raw]) => {
    const limits = isRecord(raw) ? raw : {};
    return role + " " + String(limits["slots_max"] ?? "?") + "×" + secondsText(limits["session_max_s"]) + "/" + secondsText(limits["idle_s"]);
  });
  return parts.join("; ");
}

/** Skrócony opis puli: system, gniazda, zasoby, limity, role i katalog pracy. */
function summaryLines(pool: string, machine: Machine): string[] {
  const limits = isRecord(machine["limits"]) ? machine["limits"] : {};
  const resources = isRecord(machine["resources"]) ? machine["resources"] : {};
  const base = Object.keys(POOL_SKILLS).find((name) => pool === name || pool.startsWith(name + "-")) as keyof typeof WORK_DIRECTORIES | undefined;
  const profiles = Array.isArray(machine["profiles"]) ? ", profile " + machine["profiles"].map(String).join(", ") : "";
  return [
    pool + " — " + field(machine, "system") + profiles + ": " + clip(field(machine, "description"), DESCRIPTION_CHARS),
    "gniazda " + field(machine, "slots", "?") + " (rezerwa " + String(limits["reserve"] ?? 0) + "); CPU " + String(resources["cpu"] ?? "?") + ", RAM " + String(resources["ram"] ?? "?"),
    "limity: polecenie " + secondsText(limits["command_max_s"]) + ", wysyłka " + String(limits["upload_max_mb"] ?? "?") + " MB, wyniki " + String(limits["results_max_mb"] ?? "?") + " MB",
    "role (gniazda×sesja/bezczynność): " + rolesText(machine),
    ...(base === undefined ? [] : ["katalog pracy: " + WORK_DIRECTORIES[base]]),
  ];
}

/** Pełny opis puli do pliku sesji: opis, uprawnienia i programy we wzorcu wraz z brakami. */
function fullDescription(pool: string, machine: Machine): string {
  const template = isRecord(machine["template"]) ? machine["template"] : {};
  const lines = ["# Pula " + pool, "", field(machine, "description"), "", ...summaryLines(pool, machine).slice(1), "uprawnienia: " + field(machine, "permissions", "?")];
  if (template["tools"] !== undefined && template["tools"] !== "") lines.push("", "## Programy we wzorcu i braki — " + String(template["header"] ?? ""), "", String(template["tools"]));
  return lines.join("\n");
}

/** Nagłówki sekcji drugiego poziomu skilla. */
function sectionNames(skill: string): string[] {
  return skill
    .split("\n")
    .filter((line) => line.startsWith("## "))
    .map((line) => line.slice(3).trim());
}

/** Treść sekcji skilla, której nagłówek zawiera podany tekst; `undefined`, gdy takiej sekcji nie ma. */
function sectionBody(skill: string, wanted: string): string | undefined {
  const lines = skill.split("\n");
  const start = lines.findIndex((line) => line.startsWith("## ") && line.toLowerCase().includes(wanted.toLowerCase()));
  if (start < 0) return undefined;
  const length = lines.slice(start + 1).findIndex((line) => line.startsWith("## "));
  return lines.slice(start, length < 0 ? undefined : start + 1 + length).join("\n").trim();
}

function poolsNamed(data: VmsData, name: string): string[] {
  if (name in data.vms) return [name];
  return (data.groups[name] ?? []).filter((pool) => pool in data.vms);
}

interface DescribeOptions {
  includeSkill: boolean;
  section: string;
}

function readSkill(settings: VmSettings, env: EnvSource, skill: string): string | undefined {
  try {
    return readFileSync(skillPath(settings, env, skill), "utf8");
  } catch {
    return undefined;
  }
}

/** Opis jednej puli: skrót w wyniku, pełny opis ze skillem w pliku sesji; odczyt skilla trafia do stanu sesji. */
function describePool(context: ToolContext, settings: VmSettings, data: VmsData, pool: string, options: DescribeOptions): string {
  const machine = data.vms[pool] ?? {};
  const skillName = field(machine, "skill");
  const skill = options.includeSkill || options.section !== "" ? readSkill(settings, context.env, skillName) : undefined;
  const lines = summaryLines(pool, machine);
  if (skill === undefined) {
    lines.push(options.includeSkill ? "skill " + skillName + ": plik nieczytelny (" + skillPath(settings, context.env, skillName) + ")" : "skill " + skillName + ": pominięty (include_skill=false)");
    return lines.join("\n");
  }
  updateState(context, (state) => {
    state.skills[skillName] = context.clock.now();
  });
  if (options.section !== "") {
    const body = sectionBody(skill, options.section);
    if (body === undefined) throw new ToolError("not_found", "Skill " + skillName + " nie ma sekcji „" + options.section + "”.", "Sekcje: " + sectionNames(skill).join("; ") + ".");
    return body;
  }
  const document = fullDescription(pool, machine) + "\n\n" + skill;
  const path = context.session.write(AREA + "/pools/" + pool + ".md", document);
  lines.push("opis pełny i skill " + skillName + ": " + path + " (" + document.length + " zn.)", "sekcje skilla (parametr section): " + sectionNames(skill).join("; "));
  return lines.join("\n");
}

function missingCatalog(settings: VmSettings, env: EnvSource): ToolError {
  return new ToolError("catalog_unavailable", "Wykaz maszyn " + join(catalogDir(settings, env), VMS_FILE) + " jest nieczytelny albo przydział profilu nie obejmuje żadnej puli.");
}

/** Opis pul o podanych nazwach (pula albo wspólna nazwa pul); nazwa nieznana jest błędem z wykazem nazw. */
function describePools(context: ToolContext, settings: VmSettings, names: string[], options: DescribeOptions): ToolResult {
  const data = loadVms(settings, context.env);
  if (data === undefined || Object.keys(data.vms).length === 0) throw missingCatalog(settings, context.env);
  const pools: string[] = [];
  for (const name of names) {
    const found = poolsNamed(data, name);
    if (found.length === 0) throw invalid("Nieznana pula „" + name + "”.", "Pule: " + [...Object.keys(data.vms), ...Object.keys(data.groups)].join(", ") + ".");
    for (const pool of found) if (!pools.includes(pool)) pools.push(pool);
  }
  const shownSkills = new Set<string>();
  const blocks = pools.map((pool) => {
    const skill = field(data.vms[pool] ?? {}, "skill");
    const repeat = shownSkills.has(skill) && options.section !== "";
    shownSkills.add(skill);
    return repeat ? "" : describePool(context, settings, data, pool, options);
  });
  return { text: blocks.filter((block) => block !== "").join("\n\n"), data: { pools } };
}

interface CatalogInput extends Input {
  pool?: string;
  pools?: string[];
  include_skill?: boolean;
  section?: string;
  occupancy?: boolean;
}

const vmCatalog: ToolDefinition = defineTool<CatalogInput>({
  name: "VmCatalog",
  title: "Wykaz maszyn wirtualnych",
  description:
    "Zwraca wykaz pul maszyn wirtualnych: jeden wiersz na pulę z systemem, liczbą gniazd i znacznikiem odczytu skilla; occupancy=true dodaje wolne gniazda i długość kolejki każdej puli. Z pool albo pools zwraca skrócony opis puli (zasoby, limity, role, katalog pracy); pełny opis i skill maszyny zapisuje w pliku sesji, a section zwraca jedną sekcję skilla. Odczyt skilla jest wymagany przed Start i Exec puli. NIE należy używać do operacji na maszynie; służą do tego narzędzia Vm<Pula><Operacja>.",
  sideEffects: "read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  inputSchema: {
    type: "object",
    properties: {
      pool: { type: "string", minLength: 1, maxLength: 60, description: "Pula maszyn albo wspólna nazwa pul do opisu szczegółowego. Domyślnie brak (wykaz wszystkich pul)." },
      pools: { type: "array", items: { type: "string", minLength: 1, maxLength: 60 }, minItems: 1, maxItems: 10, description: "Kilka pul do opisu szczegółowego w jednym wywołaniu. Domyślnie brak." },
      include_skill: { type: "boolean", description: "Zapisuje skill maszyny w pliku sesji i oznacza go jako odczytany; działa z pool albo pools. Domyślnie true." },
      section: { type: "string", minLength: 1, maxLength: 120, description: "Fragment nagłówka sekcji skilla zwracanej w wyniku zamiast opisu puli. Domyślnie brak." },
      occupancy: { type: "boolean", description: "Dołącza do wykazu bieżącą zajętość pul (wolne gniazda, kolejka) jednym zapytaniem zamiast odczytu stanu każdej puli; działa bez pool i pools. Domyślnie false." },
    },
    additionalProperties: false,
  },
  async run(input, context) {
    const settings = readVmSettings(context.env);
    await syncCatalog(context, settings);
    const names = [...(textOf(input, "pool") === "" ? [] : [textOf(input, "pool")]), ...listOf(input, "pools")];
    if (names.length > 0) return describePools(context, settings, names, { includeSkill: flagOf(input, "include_skill", true), section: textOf(input, "section") });
    if (textOf(input, "section") !== "") throw invalid("Pole section wymaga pola pool albo pools.");
    const data = loadVms(settings, context.env);
    if (data === undefined || Object.keys(data.vms).length === 0) throw missingCatalog(settings, context.env);
    const live = flagOf(input, "occupancy") ? await liveOccupancy(context, settings, resolveClient(context, settings)) : {};
    return { text: overview(data, live, loadState(context).skills), data: { pools: Object.keys(data.vms) } };
  },
});

export {
  VMS_FILE, ASSIGNMENT_VARIABLE, isLocal, catalogDir, skillPath, allowedPools, isAssigned, loadVms, syncCatalog, occupancyIndex, overview, summaryLines, sectionNames, sectionBody,
  describePools, vmCatalog,
};
export type { VmsData, Occupancy, DescribeOptions };
