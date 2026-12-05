// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/catalog.ts
// Responsibility:   moduł rozwiązuje położenie katalogu wzorców i w razie potrzeby odświeża jego kopię, odczytuje wykaz maszyn z ograniczeniem do przydziału profilu, ustala zajętość pul z obu form, składa skrócony i pełny opis puli wraz ze skillem oraz udostępnia definicję narzędzia wykazu pul.
// Dependencies:     moduł korzysta z funkcji systemu plików i katalogu domowego środowiska wykonawczego, z funkcji defineTool i typu ToolError oraz typów rdzenia, a także z pozostałych modułów pakietu obsługujących backendy, wywołania, formy, nazewnictwo, formatowanie wyniku, ustawienia oraz stan.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { cacheHome } from "@danaco-code-cli/config/platform.ts";
import { join } from "node:path";
import { defineTool, ToolError } from "../core/index.ts";
import type { EnvSource, ToolContext, ToolDefinition, ToolResult } from "../core/index.ts";
import { resolveBackends } from "./backend.ts";
import { LOCAL_PREFIX, readBranch } from "./branches.ts";
import { catalogCandidates, CATALOG_TRANSPORT, localCatalogDir, syncTransports, VMS_FILE } from "./catalog-location.ts";
import type { CatalogTransport } from "./catalog-location.ts";
import type { FormCapability, VmBackends, VmForm } from "./backend.ts";
import { flagOf, invalid, listOf, NOTE_CHARS, textOf } from "./call.ts";
import type { Input } from "./call.ts";
import { capabilityData, capabilityText, environmentForms } from "./forms.ts";
import { COMMON_SKILL, environmentOf, POOLS, POOL_SKILLS, WORK_DIRECTORIES } from "./names.ts";
import type { Pool } from "./names.ts";
import { isRecord, parseJson } from "./output.ts";
import type { Json } from "./output.ts";
import { readVmSettings } from "./settings.ts";
import type { VmSettings } from "./settings.ts";
import { AREA, loadState, updateState } from "./state.ts";

type Machine = Record<string, unknown>;

/** Typ dotyczy: wykaz maszyn po ograniczeniu do przydziału profilu. */
interface VmsData {
  vms: Record<string, Machine>;
  groups: Record<string, string[]>;
  queue: string[];
  commonSkill: string;
}

/** Typ dotyczy: zajętość puli z odpowiedzi stanu pul: gniazda, sesje i długość kolejki. */
interface Occupancy {
  slots: number;
  used: number;
  queued: number;
}

/** Zajętość puli uzupełniona o formę, dla której została odczytana. */
interface LiveOccupancy extends Occupancy {
  form: VmForm;
}

const SKILLS_DIR = "skills";
const STAMP_FILE = ".synced-vm";
/** Wzorzec dopuszczalnej nazwy skilla pobieranego przez https; wyklucza separatory ścieżek i składowe względne. */
const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** Stała dotyczy: nazwa zmiennej środowiskowej wskazującej plik przydziału profilu. */
const ASSIGNMENT_VARIABLE = "DANACO_CODE_CLI_ASSIGNMENT";
/** Stała dotyczy: klucz wykazu pul w sekcji `vms` pliku przydziału (format pliku przydziału profilu). */
const ASSIGNMENT_LIST = "zones";

/** Typ dotyczy: funkcja pobierania adresów https; podmieniana w testach. */
type Fetcher = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/** Katalog wzorców leży na hoście Code CLI, gdy któryś z katalogów kandydujących zawiera wykaz maszyn; jest wtedy czytany wprost. */
function isLocal(settings: VmSettings, env: EnvSource = processEnvironment(), executable: string = process.execPath): boolean {
  return localCatalogDir(settings, env, executable) !== undefined;
}

function cacheDir(settings: VmSettings, env: EnvSource): string {
  if (settings.catalog.CATALOG_CACHE_DIR !== "") return settings.catalog.CATALOG_CACHE_DIR;
  return join(cacheHome({ env }), "vm-catalog");
}

/** Funkcja dotyczy: katalog wzorców: czytany wprost na hoście albo kopia w pamięci podręcznej konta. */
function catalogDir(settings: VmSettings, env: EnvSource, executable: string = process.execPath): string {
  return localCatalogDir(settings, env, executable) ?? cacheDir(settings, env);
}

/**
 * Składa ścieżkę pliku skilla w katalogu wzorców.
 *
 * @param settings Ustawienia pakietu.
 * @param env Źródło zmiennych środowiskowych.
 * @param skill Nazwa skilla.
 * @returns Ścieżka pliku dokumentu skilla.
 */
function skillPath(settings: VmSettings, env: EnvSource, skill: string): string {
  return join(catalogDir(settings, env), SKILLS_DIR, skill, "SKILL.md");
}

/** Funkcja dotyczy: sekcja `vms` pliku przydziału: wszystkie pule, żadna albo zbiór nazw. */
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

/**
 * Funkcja odczytuje wykaz maszyn z katalogu wzorców i ogranicza go do pul objętych przydziałem profilu.
 *
 * @param settings Ustawienia pakietu.
 * @param env Źródło zmiennych środowiskowych.
 * @returns Wykaz maszyn, grup, kolejki oraz nazwy skilla wspólnego albo wartość `undefined`, gdy pliku nie da się odczytać lub nie ma on wymaganej struktury.
 */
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

/**
 * Pobiera tekst dokumentu przez https w granicy czasu.
 *
 * @param fetcher Funkcja pobierania adresów.
 * @param url Adres dokumentu.
 * @param signal Sygnał przerwania.
 * @returns Treść dokumentu albo wartość `undefined`, gdy serwer odpowiedział kodem niepowodzenia.
 */
async function fetchText(fetcher: Fetcher, url: string, signal: AbortSignal): Promise<string | undefined> {
  const response = await fetcher(url, { signal });
  return response.ok ? response.text() : undefined;
}

/**
 * Odświeża kopię wykazu i skilli przez https: pobiera wykaz maszyn, a następnie skille wskazane w wykazie. Kopia
 * zostaje zapisana dopiero po pobraniu wykazu, a skill o niedopuszczalnej nazwie jest pomijany.
 *
 * @param context Kontekst narzędzia.
 * @param settings Ustawienia pakietu.
 * @param directory Katalog kopii w pamięci podręcznej.
 * @param address Adres https katalogu wzorców.
 * @param fetcher Funkcja pobierania adresów.
 * @returns Wartość prawda, gdy kopia została odświeżona.
 */
async function syncOverHttps(context: ToolContext, settings: VmSettings, directory: string, address: string, fetcher: Fetcher): Promise<boolean> {
  let base: URL;
  try {
    base = new URL(address.endsWith("/") ? address : address + "/");
  } catch {
    return false;
  }
  if (base.protocol !== "https:") return false;
  const signal = AbortSignal.any([context.signal, AbortSignal.timeout(settings.catalog.CATALOG_SYNC_TIMEOUT_S * 1000)]);
  try {
    const vmsText = await fetchText(fetcher, new URL(VMS_FILE, base).href, signal);
    if (vmsText === undefined) return false;
    const data: unknown = JSON.parse(vmsText);
    if (!isRecord(data) || !isRecord(data["vms"])) return false;
    const names = new Set<string>([String(data["common_skill"] ?? COMMON_SKILL)]);
    for (const machine of Object.values(data["vms"])) if (isRecord(machine) && typeof machine["skill"] === "string") names.add(machine["skill"]);
    const skills = new Map<string, string>();
    for (const name of names) {
      if (!SKILL_NAME.test(name)) continue;
      const text = await fetchText(fetcher, new URL(SKILLS_DIR + "/" + name + "/SKILL.md", base).href, signal);
      if (text !== undefined) skills.set(name, text);
    }
    for (const [name, text] of skills) {
      mkdirSync(join(directory, SKILLS_DIR, name), { recursive: true });
      writeFileSync(join(directory, SKILLS_DIR, name, "SKILL.md"), text);
    }
    writeFileSync(join(directory, VMS_FILE), vmsText);
    return true;
  } catch {
    return false;
  }
}

/**
 * Odświeża kopię wykazu i skilli programem rsync przez SSH z hosta katalogu.
 *
 * @param context Kontekst narzędzia.
 * @param settings Ustawienia pakietu.
 * @param directory Katalog kopii w pamięci podręcznej.
 * @param source Źródło w postaci `host:katalog/`.
 * @returns Wartość prawda, gdy kopia została odświeżona.
 */
async function syncOverRsync(context: ToolContext, settings: VmSettings, directory: string, source: string): Promise<boolean> {
  const catalog = settings.catalog;
  const includes = ["/" + VMS_FILE, "/" + SKILLS_DIR + "/", "/" + SKILLS_DIR + "/*/", "/" + SKILLS_DIR + "/*/SKILL.md"].map((item) => "--include=" + item);
  const argv = [catalog.CATALOG_SYNC_PROGRAM, "-a", "-e", catalog.CATALOG_SYNC_SHELL, ...includes, "--exclude=*", source, directory + "/"];
  const outcome = await context.spawn({ argv, timeoutMs: catalog.CATALOG_SYNC_TIMEOUT_S * 1000 });
  return outcome.exitCode === 0;
}

/**
 * Odświeża kopię wykazu i skilli, gdy katalog nie leży na hoście Code CLI i kopia jest starsza niż odstęp Operatora.
 * Transport wybierany jest według dostępności: https przy ustawionym adresie, a przy jego niepowodzeniu rsync przez
 * SSH; każdy transport wymaga zgody na dostęp do sieci.
 *
 * @param context Kontekst narzędzia.
 * @param settings Ustawienia pakietu.
 * @param fetcher Funkcja pobierania adresów https; domyślnie funkcja środowiska wykonawczego.
 */
async function syncCatalog(context: ToolContext, settings: VmSettings, fetcher: Fetcher = fetch): Promise<void> {
  if (isLocal(settings, context.env)) return;
  const catalog = settings.catalog;
  const transports = syncTransports(settings, context.env);
  if (transports.length === 0) return;
  const directory = cacheDir(settings, context.env);
  const stamp = join(directory, STAMP_FILE);
  try {
    if (context.clock.now() - Math.floor(statSync(stamp).mtimeMs) < catalog.CATALOG_SYNC_INTERVAL_S * 1000) return;
  } catch {
    mkdirSync(directory, { recursive: true });
  }
  const address = readBranch(context.env, LOCAL_PREFIX, CATALOG_TRANSPORT).CATALOG_URL.trim();
  for (const transport of transports) {
    const source = transport === "https" ? address : catalog.CATALOG_HOST + ":" + catalog.CATALOG_DIR + "/";
    const decision = await context.permission({ tool: context.call.tool, sideEffects: "network", input: {}, target: source });
    if (decision.behavior !== "allow") continue;
    const done = transport === "https" ? await syncOverHttps(context, settings, directory, address, fetcher) : await syncOverRsync(context, settings, directory, source);
    if (done) {
      writeFileSync(stamp, "");
      return;
    }
  }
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

/** Zajętość pul z odpowiedzi na wykaz pul; kształt odpowiedzi może być listą albo obiektem. */
function occupancyIndex(json: Json | undefined): Record<string, Occupancy> {
  const index: Record<string, Occupancy> = {};
  const source = isRecord(json) && json["strefy"] !== undefined ? json["strefy"] : json;
  const items = Array.isArray(source) ? source : isRecord(source) ? Object.values(source) : [];
  for (const item of items) if (isRecord(item) && typeof item["strefa"] === "string") index[item["strefa"]] = occupancyOf(item);
  return index;
}

/** Zajętość pul z każdej dostępnej formy jednym zapytaniem na środowisko; pula spoza środowiska zapytania jest pomijana. */
async function liveOccupancy(context: ToolContext, settings: VmSettings, backends: VmBackends, capabilities: readonly FormCapability[]): Promise<Record<string, LiveOccupancy[]>> {
  const progress = (text: string): void => context.emit(text.slice(0, NOTE_CHARS));
  const asked = capabilities.filter((capability) => capability.available);
  const results = await Promise.all(
    asked.map((capability) => {
      const request = { environment: capability.environment, vmSession: "", profile: "", timeoutS: settings.numbers.STATUS_TIMEOUT_S, operation: { op: "pools" } } as const;
      return backends[capability.form].execute({ request, context, settings, progress });
    }),
  );
  const live: Record<string, LiveOccupancy[]> = {};
  results.forEach((result, index) => {
    const capability = asked[index];
    if (capability === undefined || result.code !== 0) return;
    for (const [pool, occupancy] of Object.entries(occupancyIndex(parseJson(result.stdout)))) {
      if (environmentOf(pool) !== capability.environment) continue;
      const entries = (live[pool] ??= []);
      if (!entries.some((entry) => entry.form === capability.form)) entries.push({ ...occupancy, form: capability.form });
    }
  });
  return live;
}

function slotsText(machine: Machine, live: readonly LiveOccupancy[] | undefined): string {
  if (live === undefined || live.length === 0) return "gniazda " + field(machine, "slots", "?");
  return "gniazda " + live.map((item) => "wolne " + Math.max(item.slots - item.used, 0) + "/" + item.slots + ", kolejka " + item.queued + " (" + item.form + ")").join("; ");
}

/** Funkcja dotyczy: wykaz pul: wiersz zasad wspólnych i jeden wiersz na pulę. */
function overview(data: VmsData, live: Record<string, LiveOccupancy[]>, readSkills: Record<string, number>): string {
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

/** Funkcja dotyczy: środowiska pul z wykazu w kolejności narzędzi. */
function environmentsOf(pools: readonly string[]): Pool[] {
  const found = new Set(pools.map(environmentOf));
  return POOLS.filter((pool) => found.has(pool));
}

/** Funkcja dotyczy: stan obu form w każdym środowisku: wiersz na środowisko. */
async function formsOverview(context: ToolContext, settings: VmSettings, backends: VmBackends, pools: readonly string[]): Promise<FormCapability[]> {
  const environments = environmentsOf(pools);
  return (await Promise.all(environments.map((environment) => environmentForms(backends, environment, context, settings)))).flat();
}

function formsLines(capabilities: readonly FormCapability[]): string {
  const environments = [...new Set(capabilities.map((capability) => capability.environment))];
  return environments.map((environment) => "formy " + environment + ": " + capabilities.filter((capability) => capability.environment === environment).map(capabilityText).join("; ")).join("\n");
}

function rolesText(machine: Machine): string {
  const roles = isRecord(machine["role_limits"]) ? machine["role_limits"] : {};
  const parts = Object.entries(roles).map(([role, raw]) => {
    const limits = isRecord(raw) ? raw : {};
    return role + " " + String(limits["slots_max"] ?? "?") + "×" + secondsText(limits["session_max_s"]) + "/" + secondsText(limits["idle_s"]);
  });
  return parts.join("; ");
}

/** Funkcja dotyczy: skrócony opis puli: system, gniazda, zasoby, limity, role i katalog pracy. */
function summaryLines(pool: string, machine: Machine, descriptionChars: number): string[] {
  const limits = isRecord(machine["limits"]) ? machine["limits"] : {};
  const resources = isRecord(machine["resources"]) ? machine["resources"] : {};
  const base = Object.keys(POOL_SKILLS).find((name) => pool === name || pool.startsWith(name + "-")) as keyof typeof WORK_DIRECTORIES | undefined;
  const profiles = Array.isArray(machine["profiles"]) ? ", profile " + machine["profiles"].map(String).join(", ") : "";
  return [
    pool + " — " + field(machine, "system") + profiles + ": " + clip(field(machine, "description"), descriptionChars),
    "gniazda " + field(machine, "slots", "?") + " (rezerwa " + String(limits["reserve"] ?? 0) + "); CPU " + String(resources["cpu"] ?? "?") + ", RAM " + String(resources["ram"] ?? "?"),
    "limity: polecenie " + secondsText(limits["command_max_s"]) + ", wysyłka " + String(limits["upload_max_mb"] ?? "?") + " MB, wyniki " + String(limits["results_max_mb"] ?? "?") + " MB",
    "role (gniazda×sesja/bezczynność): " + rolesText(machine),
    ...(base === undefined ? [] : ["katalog pracy: " + WORK_DIRECTORIES[base]]),
  ];
}

/** Funkcja dotyczy: pełny opis puli do pliku sesji: opis, uprawnienia i programy we wzorcu wraz z brakami. */
function fullDescription(pool: string, machine: Machine, descriptionChars: number): string {
  const template = isRecord(machine["template"]) ? machine["template"] : {};
  const lines = ["# Pula " + pool, "", field(machine, "description"), "", ...summaryLines(pool, machine, descriptionChars).slice(1), "uprawnienia: " + field(machine, "permissions", "?")];
  if (template["tools"] !== undefined && template["tools"] !== "") lines.push("", "## Programy we wzorcu i braki — " + String(template["header"] ?? ""), "", String(template["tools"]));
  return lines.join("\n");
}

/** Funkcja dotyczy: nagłówki sekcji drugiego poziomu skilla. */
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

/** Opcje opisu puli: czy dołączyć skill oraz nazwa żądanej sekcji skilla (pusta oznacza pełny opis). */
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
  const lines = summaryLines(pool, machine, settings.numbers.DESCRIPTION_CHARS);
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
  const document = fullDescription(pool, machine, settings.numbers.DESCRIPTION_CHARS) + "\n\n" + skill;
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

/** Funkcja dotyczy: wykaz pul albo opis wskazanych pul z wierszami stanu obu form dla ich środowisk. */
async function catalogResult(input: CatalogInput, context: ToolContext, settings: VmSettings, names: string[]): Promise<ToolResult> {
  const backends = resolveBackends(context);
  if (names.length > 0) {
    const described = describePools(context, settings, names, { includeSkill: flagOf(input, "include_skill", true), section: textOf(input, "section") });
    const pools = isRecord(described.data) && Array.isArray(described.data["pools"]) ? described.data["pools"].map(String) : [];
    if (textOf(input, "section") !== "") return described;
    const forms = await formsOverview(context, settings, backends, pools);
    return { text: described.text + "\n" + formsLines(forms), data: { pools, forms: forms.map(capabilityData) } };
  }
  const data = loadVms(settings, context.env);
  if (data === undefined || Object.keys(data.vms).length === 0) throw missingCatalog(settings, context.env);
  const forms = await formsOverview(context, settings, backends, Object.keys(data.vms));
  const live = flagOf(input, "occupancy") ? await liveOccupancy(context, settings, backends, forms) : {};
  return { text: overview(data, live, loadState(context).skills) + "\n" + formsLines(forms), data: { pools: Object.keys(data.vms), forms: forms.map(capabilityData) } };
}

/** Stała dotyczy: definicja narzędzia wykazu pul maszyn wirtualnych wraz z opisem oraz schematem pól wejścia. */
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
    if (names.length === 0 && textOf(input, "section") !== "") throw invalid("Pole section wymaga pola pool albo pools.");
    return catalogResult(input, context, settings, names);
  },
});

export {
  VMS_FILE, ASSIGNMENT_VARIABLE, CATALOG_TRANSPORT, catalogCandidates, localCatalogDir, syncTransports, isLocal, catalogDir, skillPath, allowedPools, isAssigned, loadVms, syncCatalog, occupancyIndex, overview, summaryLines, sectionNames, sectionBody,
  describePools, environmentsOf, vmCatalog,
};
export type { VmsData, Occupancy, LiveOccupancy, DescribeOptions, CatalogTransport, Fetcher };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
