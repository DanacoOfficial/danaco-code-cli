// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia VmCatalog. Odpowiada za wykaz pul maszyn wirtualnych z vms.json katalogu
// programów, szczegóły jednej puli albo grupy pul ze skillem maszyny oraz odnośniki do skilli.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { markdown, viewModel } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { boolArg, invalid, textArg } from "./arguments.ts";
import type { Input } from "./arguments.ts";
import { catalogDir, programsEnabled, skillPath, VMS_FILE } from "./catalog-dir.ts";
import { uniquePath } from "./client.ts";
import { vmRuntime } from "./config.ts";
import { POOLS } from "./names.ts";
import { clipLine } from "./preview.ts";
import { READ_ONLY, schema } from "./schemas.ts";
import { syncOwnCopy } from "./sync.ts";
import type { VmRuntime } from "./types.ts";
import { allowedPools } from "./zones.ts";

// --- Dane wykazu maszyn ---
/** Jedna maszyna z vms.json; pola są luźne, bo plik generuje build katalogu. */
type Machine = Record<string, unknown>;

/**
 * Wykaz maszyn po ograniczeniu do przydziału: maszyny, grupy, polecenie, kolejka i skill wspólny.
 */
interface VmsData {
  vms: Record<string, Machine>;
  groups: Record<string, string[]>;
  command: string;
  queue: string[];
  commonSkill: string;
}

/** Odnośnik wyniku: adres, opis i typ treści. */
interface CatalogLink {
  uri: string;
  description: string;
  mimeType: string;
  name: string;
}

/** Nazwa narzędzia wykazu i narzędzia opisu programów, do których odsyła tekst. */
const CATALOG_TOOL = "VmCatalog";
/** Narzędzie karty programu wspominane, gdy program Programs jest włączony. */
const DESCRIBE_TOOL = "ProgramsDescribe";
/** Adres zasobu wykazu maszyn w przestrzeni programów. */
const VMS_URI = "danaco://programs/vms";
/** Typ treści skilli. */
const MARKDOWN = "text/markdown";

/** Czyta vms.json i ogranicza maszyny do przydziału; brak albo zły plik daje `undefined`. */
function loadVms(runtime: VmRuntime): VmsData | undefined {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(join(catalogDir(runtime), VMS_FILE), "utf8"));
  } catch {
    return undefined;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const record = data as Record<string, unknown>;
  const vms = record["vms"];
  if (typeof vms !== "object" || vms === null || Array.isArray(vms)) return undefined;
  const rawGroups = (record["groups"] ?? {}) as Record<string, string[]>;
  const allowed = new Set(allowedPools(runtime.env, Object.keys(vms), rawGroups));
  const groups: Record<string, string[]> = {};
  for (const [name, pools] of Object.entries(rawGroups)) {
    const kept = pools.filter((pool) => allowed.has(pool));
    if (kept.length > 0) groups[name] = kept;
  }
  const machines: Record<string, Machine> = {};
  for (const [pool, machine] of Object.entries(vms as Record<string, Machine>)) if (allowed.has(pool)) machines[pool] = machine;
  return { vms: machines, groups, command: String(record["command"] ?? "danaco-vm"), queue: Array.isArray(record["queue"]) ? record["queue"].map(String) : [], commonSkill: String(record["common_skill"] ?? "") };
}

// --- Wykaz maszyn ---
/** Tekst wartości pola maszyny albo zastępnik. */
function field(machine: Machine, key: string, fallback = ""): string {
  const value = machine[key];
  return value === undefined || value === null ? fallback : String(value);
}

/** Lista profili maszyny albo pusta lista. */
function profilesOf(machine: Machine): string[] {
  const value = machine["profiles"];
  return Array.isArray(value) ? value.map(String) : [];
}

/** Wiersz jednej maszyny w wykazie. */
function vmLine(pool: string, machine: Machine, limit: number): string {
  const wrapper = field(machine, "wrapper") !== "" ? ", wrapper `" + field(machine, "wrapper") + "`" : "";
  const profiles = profilesOf(machine).length > 0 ? ", profiles " + profilesOf(machine).join(", ") : "";
  return "- " + pool + " — " + field(machine, "system") + ", " + field(machine, "slots", "?") + " slots" + profiles + ", skill `" + field(machine, "skill") + "`" + wrapper + ": " + clipLine(field(machine, "description"), limit);
}

/** Wiersz grupy pul wspólnej nazwy: pule z profilami, wspólny skill i opis pierwszej puli. */
function groupLine(name: string, pools: string[], machines: Record<string, Machine>, limit: number): string {
  const first = machines[pools[0] ?? ""] ?? {};
  const listing = pools.map((pool) => pool + (profilesOf(machines[pool] ?? {}).length > 0 ? " (profiles " + profilesOf(machines[pool] ?? {}).join(", ") + ")" : "")).join("; ");
  return "- " + name + " — " + field(first, "system") + ", pools: " + listing + ", " + field(first, "slots", "?") + " slots each, skill `" + field(first, "skill") + "`: " + clipLine(field(first, "description"), limit);
}

/** Zasady wspólne wykazu maszyn. */
function intro(data: VmsData, runtime: VmRuntime): string {
  const describePart = programsEnabled(runtime.env) ? " or `" + DESCRIBE_TOOL + "` with the skill" : "";
  return "Virtual machines (vm-pools, command `" + data.command + " <pool> <operation>`): every session starts from a clean template and after `stop` disappears entirely — fetch results earlier; slots and a priority queue (" + data.queue.join(" > ") + "). Machine details (programs in the template and gaps, access, limits) come from tool `" + CATALOG_TOOL + "` with field pool. Before entering a machine (start and every operation other than `status`) you must read its skill in this session: `" + CATALOG_TOOL + "` with field pool (skill included by default)" + describePart + " — without it the command is blocked. Rules shared by all machines: skill `" + data.commonSkill + "`.";
}

/**
 * Zasady i jeden wiersz na maszynę; pule wspólnej nazwy tworzą jeden wiersz. Pusty napis bez
 * maszyn.
 */
function vmsListing(data: VmsData, runtime: VmRuntime): string {
  const machines = data.vms;
  if (Object.keys(machines).length === 0) return "";
  const limit = runtime.settings.GROUP_LIMIT;
  const inGroup = new Map<string, string>();
  for (const [group, pools] of Object.entries(data.groups)) for (const pool of pools) if (pool in machines) inGroup.set(pool, group);
  const lines: string[] = [];
  const shown = new Set<string>();
  for (const [pool, machine] of Object.entries(machines)) {
    const group = inGroup.get(pool);
    if (group === undefined) lines.push(vmLine(pool, machine, limit));
    else if (!shown.has(group)) {
      shown.add(group);
      lines.push(groupLine(group, (data.groups[group] ?? []).filter((item) => item in machines), machines, limit));
    }
  }
  return [intro(data, runtime), "", "Machines (" + lines.length + "):", ...lines].join("\n");
}

// --- Szczegóły puli ---
/** Czas w sekundach jako `h`, `min` albo `s`; wartość niecałkowita daje `?`. */
function secondsText(seconds: unknown): string {
  if (typeof seconds !== "number" || !Number.isInteger(seconds)) return "?";
  if (seconds % 3600 === 0) return seconds / 3600 + " h";
  return seconds % 60 === 0 ? seconds / 60 + " min" : seconds + " s";
}

/** Szczegółowy wykaz jednej maszyny: dostęp, zasoby, limity ról, programy we wzorcu. */
function vmDetails(data: VmsData, pool: string): string {
  const m = data.vms[pool] ?? {};
  const limits = (m["limits"] ?? {}) as Record<string, unknown>;
  const resources = (m["resources"] ?? {}) as Record<string, unknown>;
  const slotKind = profilesOf(m).length > 0 ? "each is one sandbox of one project" : "each is a separate machine layered over the shared template";
  const lines = [
    "Machine " + pool + " — " + field(m, "system"), field(m, "description"), "",
    "Access (server accounts): `" + data.command + " " + pool + " <operation>`" + (field(m, "wrapper") !== "" ? " or wrapper `" + field(m, "wrapper") + " <operation>`" : "") + ". Operations and flow: skill `" + field(m, "skill") + "`.",
    "Slots: " + field(m, "slots") + " (" + slotKind + "; reserve: " + String(limits["reserve"] ?? 0) + ").",
    "Machine resources: CPU " + String(resources["cpu"]) + (resources["ram"] !== undefined && resources["ram"] !== "" ? ", RAM up to " + String(resources["ram"]) : "") + ".",
    "Permissions inside the machine (administrator, ending at the machine boundary): " + (field(m, "permissions") || "?") + ".",
    "Limits: command up to " + secondsText(limits["command_max_s"]) + ", upload up to " + String(limits["upload_max_mb"] ?? "?") + " MB, results up to " + String(limits["results_max_mb"] ?? "?") + " MB" + (limits["program_max_mb"] !== undefined ? ", program (przeslij-program) up to " + String(limits["program_max_mb"]) + " MB." : "."),
    "Roles (queue order; slots at once, session / idle):",
  ];
  for (const [role, raw] of Object.entries((m["role_limits"] ?? {}) as Record<string, Record<string, unknown>>)) {
    lines.push("- " + role + ": " + String(raw["slots_max"]) + " slots, " + secondsText(raw["session_max_s"]) + " / " + secondsText(raw["idle_s"]));
  }
  const template = (m["template"] ?? {}) as Record<string, unknown>;
  if (template["tools"] !== undefined && template["tools"] !== "") lines.push("", "Programs in the template and gaps — " + String(template["header"] ?? "") + ":", String(template["tools"]));
  return lines.join("\n");
}

/** Pula o podanej nazwie albo pule wspólnej nazwy; pusta lista dla nazwy nieznanej. */
function poolsNamed(data: VmsData, name: string): string[] {
  if (name in data.vms) return [name];
  return (data.groups[name] ?? []).filter((pool) => pool in data.vms);
}

/** Wspólna nazwa pul: wiersz każdej puli, potem pełny wykaz pierwszej z nich. */
function groupDetails(data: VmsData, name: string, pools: string[]): string {
  const lines = ["Shared name `" + name + "` covers pools:"];
  for (const pool of pools) {
    const m = data.vms[pool] ?? {};
    lines.push("- " + pool + ": " + (field(m, "kind") || field(m, "system")) + (profilesOf(m).length > 0 ? ", profiles " + profilesOf(m).join(", ") : "") + ", " + field(m, "slots", "?") + " slots");
  }
  return [...lines, "", vmDetails(data, pools[0] ?? "")].join("\n");
}

/** Skill maszyny w granicach wyniku po uwzględnieniu już pokazanych części. */
function skillSection(path: string, shown: string[], runtime: VmRuntime): string {
  const { RESULT_LIMIT, SKILL_MARGIN, SKILL_MIN_ROOM } = runtime.settings;
  let text = readFileSync(path, "utf8");
  const room = Math.max(RESULT_LIMIT - shown.reduce((sum, part) => sum + part.length, 0) - SKILL_MARGIN, SKILL_MIN_ROOM);
  if (text.length > room) text = text.slice(0, room) + "\n\n[… showing " + room + " characters of the skill; full text: " + path + " (read the file with `Read`)]";
  return "--- SKILL: " + path + " ---\n" + text;
}

/** Odnośniki szczegółów puli: skill każdej puli (raz na skill), skill wspólny i vms.json. */
function linksOf(data: VmsData, pools: string[], runtime: VmRuntime): CatalogLink[] {
  const links: CatalogLink[] = [];
  const seen = new Set<string>();
  for (const pool of pools) {
    const skill = field(data.vms[pool] ?? {}, "skill");
    const path = skill !== "" ? skillPath(runtime, skill) : "";
    if (path !== "" && !seen.has(skill) && existsSync(path)) {
      seen.add(skill);
      links.push({ uri: pathToFileURL(path).href, description: "skill of pool " + pool, mimeType: MARKDOWN, name: skill });
    }
  }
  const commonPath = data.commonSkill !== "" ? skillPath(runtime, data.commonSkill) : "";
  if (commonPath !== "" && !seen.has(data.commonSkill) && existsSync(commonPath)) links.push({ uri: pathToFileURL(commonPath).href, description: "shared skill of virtual machines", mimeType: MARKDOWN, name: data.commonSkill });
  const definition = join(catalogDir(runtime), VMS_FILE);
  if (existsSync(definition)) links.push({ uri: pathToFileURL(definition).href, description: "pool definition", mimeType: "application/json", name: VMS_FILE });
  return links;
}

// --- Wynik w granicach limitu ---
/** Tekst w granicach RESULT_LIMIT; dłuższy ucięty na granicy wiersza, a całość zapisana w pliku. */
function deliver(text: string, runtime: VmRuntime, ctx: ToolContext): string {
  const limit = runtime.settings.RESULT_LIMIT;
  if (text.length <= limit) return text;
  let cut = text.slice(0, limit);
  if (cut.slice(Math.floor(limit / 2)).includes("\n")) cut = cut.slice(0, cut.lastIndexOf("\n"));
  const path = uniquePath(runtime, ctx.clock, POOLS[0], "catalog", "txt");
  let where = "the full text was not saved";
  try {
    writeFileSync(path, text, "utf8");
    where = "full text: " + path + " (read the file with `Read`)";
  } catch {
    where = "the full text was not saved";
  }
  return cut + "\n[… showing " + cut.length + " of " + text.length + " characters; " + where + "]";
}

// --- Narzędzie VmCatalog ---
/** Opis narzędzia VmCatalog w układzie kontraktu. */
const CATALOG_TEXT = "Returns the list of Danaco virtual machines or, with `pool`, the details of one pool together with the machine skill.\n\n# Instructions\n- Without `pool`: shared rules (clean template, disappearance after stop, priority queue) and one line per pool: system, slots, skill.\n- With `pool`: access, resources, permissions, role limits, programs in the template and gaps, and the machine skill.\n- Reading the machine skill is mandatory before start and every operation other than status.\n- Use before working on Windows, Android, Linux with root or in the design-studio sandbox.\n\nDo NOT use for operations on a machine; the `Vm<Pool><Operation>` tools (e.g. `VmLinuxExec`) do that.\n\nExamples: no arguments; pool „windows”; pool „design-studio”, include_skill false.";

/** Tekst wykazu albo informacja o braku vms.json. */
function listingText(runtime: VmRuntime): string {
  const data = loadVms(runtime);
  const text = data === undefined ? "" : vmsListing(data, runtime);
  return text !== "" ? text : "the catalog has no machine listing (vms.json) — pools are not described here";
}

/**
 * Szczegóły puli albo grupy ze skillem; nieznana nazwa jest błędem argumentu z listą dostępnych.
 */
function detailsText(runtime: VmRuntime, requested: string, includeSkill: boolean): { text: string; pools: string[]; data: VmsData } {
  const data = loadVms(runtime);
  const pools = data === undefined ? [] : poolsNamed(data, requested);
  if (data === undefined || pools.length === 0) {
    const available = data === undefined ? [] : [...Object.keys(data.vms), ...Object.keys(data.groups)];
    throw invalid("machine „" + requested + "” does not exist. Available pools: " + (available.length > 0 ? available.join(", ") : "none"));
  }
  const parts = [requested in data.vms ? vmDetails(data, requested) : groupDetails(data, requested, pools)];
  const skill = field(data.vms[pools[0] ?? ""] ?? {}, "skill");
  const path = skill !== "" ? skillPath(runtime, skill) : "";
  if (includeSkill && path !== "" && existsSync(path)) parts.push(skillSection(path, parts, runtime));
  else if (includeSkill) parts.push("(machine skill `" + skill + "` unavailable in the catalog)");
  return { text: parts.join("\n\n"), pools, data };
}

/** Buduje definicję narzędzia VmCatalog; każde wywołanie czyta środowisko z kontekstu. */
function buildCatalogTool(): ToolDefinition {
  return {
    name: CATALOG_TOOL,
    title: "Danaco virtual machines",
    description: CATALOG_TEXT,
    inputSchema: schema({
      pool: { type: "string", description: "Machine pool or shared pool name for the detailed description. Default none (list of all machines).", examples: ["windows"] },
      include_skill: { type: "boolean", default: true, description: "Includes the machine skill; works only with pool. Default true." },
    }),
    sideEffects: "read",
    annotations: READ_ONLY,
    async run(input: Input, ctx: ToolContext): Promise<ToolResult> {
      const runtime = vmRuntime(ctx.env);
      const pool = textArg(input, "pool", runtime.settings.KEY_MAX_CHARS).trim().toLowerCase();
      if (pool === "") {
        if ("include_skill" in input) throw new ToolError("invalid_argument", "field include_skill works only together with field pool");
        await syncOwnCopy(runtime, ctx, CATALOG_TOOL);
        const text = listingText(runtime);
        const links: CatalogLink[] = [{ uri: VMS_URI, description: "list of virtual machines", mimeType: MARKDOWN, name: "vms" }];
        return { view: viewModel({ ...markdown(text), title: "Virtual machines" }), data: { links }, text };
      }
      await syncOwnCopy(runtime, ctx, CATALOG_TOOL);
      const details = detailsText(runtime, pool, boolArg(input, "include_skill", true));
      const text = deliver(details.text, runtime, ctx);
      return { view: viewModel({ ...markdown(text), title: "Machine " + pool }), data: { pool, links: linksOf(details.data, details.pools, runtime) }, text };
    },
  };
}

export { CATALOG_TOOL, VMS_URI, loadVms, vmsListing, vmDetails, poolsNamed, groupDetails, linksOf, deliver, buildCatalogTool };
export type { VmsData, CatalogLink };
