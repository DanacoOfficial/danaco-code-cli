// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: lsp/code/profile (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł buduje narzędzie profilu projektu. Narzędzie składa profil obejmujący udziały
//   języków, moduły, punkty wejścia, polecenia, instrukcje oraz ogniska zmian z pochodzeniem każdej
//   pozycji, przechowuje profil w pamięci podręcznej sesji i zwraca go, dopóki rewizja oraz manifesty
//   pozostają niezmienione, a wynik składa w treść według wybranych sekcji i limitu.
// Zależności: funkcje systemu plików i ścieżek środowiska wykonawczego, typ błędu narzędzia, konstruktor
//   narzędzia poleceń i typy narzędzia z sektora rdzenia, funkcja skrótu z sektora bezpieczeństwa oraz
//   moduły profile-manifests, profile-scan i rename-edits warstwy operacji na kodzie.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError, defineCommandTool } from "../../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolDefinition, ToolResult } from "../../core/index.ts";
import { sha256 } from "../../safety/index.ts";
import { collectManifestFacts } from "./profile-manifests.ts";
import type { ProfileCommand, ProfileEntry, ProjectReader } from "./profile-manifests.ts";
import { findHotspots, findInstructions, findModules, findUncommitted, headOf, languageShares, listFiles } from "./profile-scan.ts";
import type { LanguageShare, ProfileHotspots, ProfileInstruction, ProfileModule } from "./profile-scan.ts";
import { projectRoot } from "./rename-edits.ts";

/** Sekcja profilu projektu: udziały języków, moduły, punkty wejścia, polecenia, instrukcje albo ogniska zmian. */
type Section = "languages" | "modules" | "entry_points" | "commands" | "instructions" | "hotspots";

/** Profil projektu zapisywany w pamięci podręcznej sesji. */
interface Profile {
  version: number;
  root: string;
  generatedAt: number;
  head: string | null;
  days: number;
  listing: { origin: string; files: number; truncated: boolean };
  languages: LanguageShare[];
  modules: ProfileModule[];
  entryPoints: (ProfileEntry & { present: boolean })[];
  commands: ProfileCommand[];
  instructions: ProfileInstruction[];
  hotspots: ProfileHotspots;
  /** Czasy modyfikacji odczytanych manifestów; zmiana unieważnia pamięć podręczną. */
  watched: Record<string, number>;
}

/** Ustawienia narzędzia profilu: czas ważności pamięci podręcznej, limit liczby plików oraz okres historii zmian w dniach. */
interface ProfileSettings {
  ttlMs: number;
  maxFiles: number;
  days: number;
}

const TOOL = "CodeProfile";
const PREFIX = "DANACO_TOOLS_LSP_PROFILE_";
const VERSION = 1;
const SECTIONS: readonly Section[] = ["languages", "modules", "entry_points", "commands", "instructions", "hotspots"];
const TTL_S = 600;
const MAX_FILES = 50_000;
const HOTSPOT_DAYS = 90;
const STORED_ITEMS = 100;
const LIMIT = 6;
const MANIFEST_DEPTH_MAX = 4;
const MANIFEST_BYTES_MAX = 1024 * 1024;
const UNCOMMITTED_SHOWN = 5;

const SHARED: Record<string, JsonSchemaProperty> = {
  root: { type: "string", minLength: 1, description: "Korzeń projektu. Domyślnie najbliższy katalog ze znacznikiem projektu nad katalogiem roboczym." },
  sections: { type: "array", items: { type: "string", enum: [...SECTIONS] }, minItems: 1, maxItems: 6, description: "Sekcje wyniku: languages, modules, entry_points, commands, instructions, hotspots. Domyślnie wszystkie." },
  limit: { type: "integer", minimum: 1, maximum: 100, description: "Najwyższa liczba pozycji w każdej sekcji. Domyślnie 6." },
  days: { type: "integer", minimum: 1, maximum: 3650, description: "Okres historii zmian dla ognisk zmian w dniach. Domyślnie 90." },
};

function readSettings(context: ToolContext, input: Record<string, unknown>): ProfileSettings {
  const number = (name: string, fallback: number): number => {
    const value = Number(context.env[PREFIX + name]);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
  };
  return { ttlMs: number("TTL_S", TTL_S) * 1000, maxFiles: number("MAX_FILES", MAX_FILES), days: typeof input["days"] === "number" ? input["days"] : number("HOTSPOT_DAYS", HOTSPOT_DAYS) };
}

function resolveRoot(input: Record<string, unknown>, context: ToolContext): string {
  const root = typeof input["root"] === "string" ? context.guard.check("read", input["root"], context.cwd) : context.guard.check("read", projectRoot(context.cwd), context.cwd);
  if (lstatSync(root, { throwIfNoEntry: false })?.isDirectory() !== true) throw new ToolError("not_found", "Korzeń projektu nie jest katalogiem: " + root + ".");
  return root;
}

function cacheName(root: string): string {
  return "lsp/profile/" + sha256(root).slice(0, 16) + ".json";
}

function mtimeOf(path: string): number {
  return lstatSync(path, { throwIfNoEntry: false })?.mtimeMs ?? -1;
}

function readCache(context: ToolContext, root: string): Profile | null {
  const path = context.session.path(...cacheName(root).split("/"));
  if (!existsSync(path)) return null;
  try {
    const profile = JSON.parse(readFileSync(path, "utf8")) as Profile;
    return profile.version === VERSION && profile.root === root ? profile : null;
  } catch {
    return null;
  }
}

/** Profil z pamięci podręcznej jest aktualny, gdy nie upłynął czas ważności, rewizja i okres są te same, a manifesty nie zmieniły się. */
function isFresh(profile: Profile, context: ToolContext, settings: ProfileSettings, head: string | null): boolean {
  if (context.clock.now() - profile.generatedAt >= settings.ttlMs || profile.head !== head || profile.days !== settings.days) return false;
  return Object.entries(profile.watched).every(([path, mtime]) => mtimeOf(join(profile.root, path)) === mtime);
}

function manifestReader(context: ToolContext, root: string, files: ReadonlySet<string>, watched: Record<string, number>): ProjectReader {
  return {
    has: (relative) => files.has(relative),
    read(relative) {
      const absolute = join(root, relative);
      if (!files.has(relative) || context.guard.isProtected(absolute)) return null;
      const stat = lstatSync(absolute, { throwIfNoEntry: false });
      if (stat === undefined || !stat.isFile() || stat.size > MANIFEST_BYTES_MAX) return null;
      watched[relative] = stat.mtimeMs;
      return readFileSync(absolute, "utf8");
    },
  };
}

async function buildProfile(context: ToolContext, root: string, settings: ProfileSettings, head: string | null): Promise<Profile> {
  context.emit("profil: wykaz plików");
  const listing = await listFiles(context, root, settings.maxFiles);
  const files = new Set(listing.files);
  const watched: Record<string, number> = {};
  const facts = collectManifestFacts(manifestReader(context, root, files, watched), listing.files, MANIFEST_DEPTH_MAX);
  for (const manifest of facts.manifests) watched[manifest] = mtimeOf(join(root, manifest));
  context.emit("profil: historia zmian");
  const hotspots = await findHotspots(context, root, listing.files, settings.days, STORED_ITEMS);
  const visible = (path: string): boolean => !context.guard.isProtected(join(root, path));
  return {
    version: VERSION,
    root,
    generatedAt: context.clock.now(),
    head,
    days: settings.days,
    listing: { origin: listing.origin, files: listing.files.length, truncated: listing.truncated },
    languages: languageShares(listing.files),
    modules: findModules(listing.files).slice(0, STORED_ITEMS),
    entryPoints: facts.entryPoints.filter((entry) => visible(entry.path)).slice(0, STORED_ITEMS).map((entry) => ({ ...entry, present: entry.path.includes(" → ") || files.has(entry.path) })),
    commands: facts.commands.slice(0, STORED_ITEMS),
    instructions: findInstructions(context, root, listing.files).slice(0, STORED_ITEMS),
    hotspots: { ...hotspots, items: hotspots.items.filter((item) => visible(item.path)) },
    watched,
  };
}

function kilobytes(bytes: number): string {
  return bytes < 1024 ? String(bytes) + " B" : (bytes / 1024).toFixed(1) + " kB";
}

function listSection<T>(title: string, items: readonly T[], limit: number, line: (item: T) => string): string[] {
  if (items.length === 0) return [title + ": brak"];
  const lines = [title + " (" + String(items.length) + "):", ...items.slice(0, limit).map((item) => "  " + line(item))];
  if (items.length > limit) lines.push("  … oraz " + String(items.length - limit) + " kolejnych (parametr limit)");
  return lines;
}

function languagesLine(profile: Profile, limit: number): string {
  const code = profile.languages.filter((language) => language.code);
  const data = profile.languages.filter((language) => !language.code);
  const parts = code.slice(0, limit).map((language) => language.name + " " + String(language.share) + "% (" + String(language.files) + ")");
  const tail = data.length === 0 ? "" : "; dane: " + data.slice(0, limit).map((language) => language.name + " " + String(language.files)).join(", ");
  return "Języki: " + (parts.length === 0 ? "brak plików kodu" : parts.join(", ")) + tail;
}

function hotspotLines(profile: Profile, limit: number): string[] {
  const spots = profile.hotspots;
  const title = "Ogniska zmian (" + (spots.origin === "git" ? "git" : "czas modyfikacji") + ", " + String(spots.days) + " dni)";
  const lines = listSection(title, spots.items, limit, (item) => item.path + (spots.origin === "git" ? " " + String(item.changes) : ""));
  if (spots.uncommitted.length > 0) lines.push("  niezatwierdzone: " + String(spots.uncommitted.length) + " (" + spots.uncommitted.slice(0, UNCOMMITTED_SHOWN).join(", ") + (spots.uncommitted.length > UNCOMMITTED_SHOWN ? ", …" : "") + ")");
  return lines;
}

const RENDERERS: Readonly<Record<Section, (profile: Profile, limit: number) => string[]>> = {
  languages: (profile, limit) => [languagesLine(profile, limit)],
  modules: (profile, limit) => listSection("Moduły", profile.modules, limit, (module) => module.path + " — " + module.language + ", plików kodu " + String(module.files) + (module.manifest === null ? "" : " ← " + module.manifest)),
  entry_points: (profile, limit) => listSection("Punkty wejścia", profile.entryPoints, limit, (entry) => entry.path + (entry.present ? "" : " [brak w drzewie]") + " ← " + entry.source),
  commands: (profile, limit) => listSection("Polecenia", profile.commands, limit, (command) => command.kind + ": " + command.command + (command.cwd === "." ? "" : " [w " + command.cwd + "]") + " ← " + command.source),
  instructions: (profile, limit) => listSection("Instrukcje", profile.instructions, limit, (item) => item.path + " (" + kilobytes(item.bytes) + ")" + (item.title === "" ? "" : " " + item.title)),
  hotspots: hotspotLines,
};

function render(profile: Profile, sections: readonly Section[], limit: number, origin: string, cachePath: string): string {
  const revision = profile.head === null ? "bez repozytorium git" : "git " + profile.head;
  const head = "Profil " + profile.root + " — " + revision + ", plików " + String(profile.listing.files) + (profile.listing.truncated ? "+ (wykaz ucięty limitem Operatora)" : "") + " [" + origin + "]";
  return [head, ...sections.flatMap((section) => RENDERERS[section](profile, limit)), "Pełny profil: " + cachePath].join("\n");
}

function sectionsOf(input: Record<string, unknown>): Section[] {
  const requested = Array.isArray(input["sections"]) ? input["sections"] : [];
  const chosen = SECTIONS.filter((section) => requested.includes(section));
  return chosen.length > 0 ? chosen : [...SECTIONS];
}

/** Profil z pamięci podręcznej z bieżącym wykazem zmian niezatwierdzonych; pozostałe sekcje zależą od rewizji i manifestów. */
async function withCurrentChanges(profile: Profile, context: ToolContext): Promise<Profile> {
  if (profile.hotspots.origin !== "git") return profile;
  const uncommitted = await findUncommitted(context, profile.root);
  return uncommitted === null ? profile : { ...profile, hotspots: { ...profile.hotspots, uncommitted } };
}

async function runProfile(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const settings = readSettings(context, input);
  const root = resolveRoot(input, context);
  const head = await headOf(context, root);
  const cached = context.call.command === "refresh" ? null : readCache(context, root);
  const fresh = cached !== null && isFresh(cached, context, settings, head);
  const profile = fresh ? await withCurrentChanges(cached, context) : await buildProfile(context, root, settings, head);
  const cachePath = fresh ? context.session.path(...cacheName(root).split("/")) : context.session.write(cacheName(root), JSON.stringify(profile));
  const origin = fresh ? "z pamięci podręcznej sesji, wiek " + String(Math.round((context.clock.now() - profile.generatedAt) / 1000)) + " s" : "odczyt bieżący";
  const limit = typeof input["limit"] === "number" ? input["limit"] : LIMIT;
  return { text: render(profile, sectionsOf(input), limit, origin, cachePath), data: { cached: fresh, cachePath, profile } };
}

/** Narzędzie `CodeProfile`: profil projektu z pochodzeniem każdej pozycji, przechowywany w pamięci podręcznej sesji. */
const codeProfile: ToolDefinition = defineCommandTool({
  name: TOOL,
  description:
    "Zwraca profil projektu: języki z udziałem, moduły, punkty wejścia, polecenia budowania, testów i kontroli z pochodzeniem (plik i klucz albo wiersz, z którego je odczytano), instrukcje projektu oraz ogniska zmian z historii git i zmiany niezatwierdzone. Wynik trafia do pamięci podręcznej sesji i jest z niej zwracany, dopóki rewizja i manifesty się nie zmienią; pełny profil w formacie JSON leży w pliku sesji. Służy do orientacji w nieznanym repozytorium przed pierwszą zmianą zamiast serii odczytów manifestów.",
  sideEffects: "read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  defaultCommand: "show",
  shared: SHARED,
  commands: {
    show: { description: "profil z pamięci podręcznej sesji, a gdy jej brak albo jest nieaktualna — odczyt bieżący", run: runProfile },
    refresh: { description: "odczytuje profil od nowa z pominięciem pamięci podręcznej", run: runProfile },
  },
});

export { codeProfile };
export type { Profile, Section };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
