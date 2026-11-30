// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/code/profile-scan (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł przeszukuje drzewo projektu na potrzeby profilu. Wyznacza wykaz plików z
//   interfejsu plików projektu, z repozytorium git albo z przejścia po katalogach, wylicza udziały
//   języków, wskazuje moduły i instrukcje projektu, ustala ogniska zmian z historii git albo z czasu
//   modyfikacji oraz odczytuje bieżącą rewizję i zmiany niezatwierdzone.
// Zależności: funkcje systemu plików i ścieżek środowiska wykonawczego, typ kontekstu z sektora rdzenia
//   oraz nazwa i typ usługi plików projektu z modułu services warstwy operacji na kodzie.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import type { ToolContext } from "../../core/index.ts";
import { PROJECT_FILES_SERVICE, optionalService } from "./services.ts";
import type { ProjectFilesService } from "./services.ts";

/** Typ dotyczy: wykaz plików projektu: ścieżki względem korzenia, pochodzenie wykazu oraz oznaczenie ucięcia limitem. */
interface FileListing {
  /** Pole dotyczy: ścieżki względem korzenia, z ukośnikami. */
  files: string[];
  origin: "files" | "git" | "walk";
  truncated: boolean;
}

/** Typ dotyczy: udział języka w projekcie: nazwa języka, liczba plików, udział procentowy oraz oznaczenie języka programowania. */
interface LanguageShare {
  name: string;
  files: number;
  /** Pole dotyczy: udział w plikach kodu w procentach; dla formatów danych 0. */
  share: number;
  code: boolean;
}

/** Moduł projektu: ścieżka katalogu, liczba plików kodu, dominujący język oraz ścieżka manifestu, gdy istnieje. */
interface ProfileModule {
  path: string;
  files: number;
  language: string;
  manifest: string | null;
}

/** Instrukcja projektu: ścieżka pliku, rozmiar w bajtach oraz nagłówek pierwszego poziomu, gdy występuje. */
interface ProfileInstruction {
  path: string;
  bytes: number;
  title: string;
}

/** Typ dotyczy: ogniska zmian projektu: pochodzenie danych, okres w dniach, najczęściej zmieniane pliki oraz zmiany niezatwierdzone. */
interface ProfileHotspots {
  origin: "git" | "mtime";
  days: number;
  items: { path: string; changes: number }[];
  uncommitted: string[];
}

const SKIPPED_DIRECTORIES = new Set([".git", "node_modules", "dist", "build", "target", ".venv", "venv", "__pycache__", ".cache", "coverage", ".next", ".worktrees", "vendor", ".idea", ".vscode"]);
const CODE_LANGUAGES: Readonly<Record<string, string>> = {
  ".ts": "TypeScript", ".tsx": "TypeScript", ".mts": "TypeScript", ".cts": "TypeScript", ".js": "JavaScript", ".jsx": "JavaScript", ".mjs": "JavaScript", ".cjs": "JavaScript",
  ".py": "Python", ".pyi": "Python", ".go": "Go", ".rs": "Rust", ".java": "Java", ".kt": "Kotlin", ".kts": "Kotlin", ".cs": "C#", ".c": "C", ".h": "C", ".cc": "C++", ".cpp": "C++", ".cxx": "C++", ".hpp": "C++",
  ".rb": "Ruby", ".php": "PHP", ".swift": "Swift", ".scala": "Scala", ".dart": "Dart", ".lua": "Lua", ".sh": "Shell", ".bash": "Shell", ".zsh": "Shell", ".ps1": "PowerShell", ".sql": "SQL",
  ".html": "HTML", ".css": "CSS", ".scss": "CSS", ".vue": "Vue", ".svelte": "Svelte",
};
const DATA_LANGUAGES: Readonly<Record<string, string>> = { ".md": "Markdown", ".json": "JSON", ".yaml": "YAML", ".yml": "YAML", ".toml": "TOML", ".xml": "XML" };
const MODULE_MANIFESTS = new Set(["package.json", "pyproject.toml", "setup.py", "go.mod", "Cargo.toml", "pom.xml", "build.gradle", "build.gradle.kts", "composer.json", "Gemfile", "PROGRAM.md"]);
const AGENT_INSTRUCTIONS = ["CLAUDE.md", "AGENTS.md", "DANACO.md", "GEMINI.md", ".cursorrules", ".github/copilot-instructions.md"];
const PROJECT_INSTRUCTIONS = ["CONTRIBUTING.md", "README.md", "PROGRAM.md"];
const MODULE_DEPTH_MAX = 4;
const INSTRUCTION_DEPTH_MAX = 3;
const TITLE_BYTES = 2048;
const GIT_CAPTURE_CHARS = 8_000_000;
const GIT_TIMEOUT_MS = 20_000;
const MTIME_STATS_MAX = 5000;
const DAY_MS = 86_400_000;

function languageOfFile(path: string): { name: string; code: boolean } | null {
  const extension = extname(path).toLowerCase();
  const code = CODE_LANGUAGES[extension];
  if (code !== undefined) return { name: code, code: true };
  const data = DATA_LANGUAGES[extension];
  return data === undefined ? null : { name: data, code: false };
}

async function git(context: ToolContext, root: string, args: readonly string[]): Promise<string | null> {
  try {
    const outcome = await context.spawn({ argv: ["git", "-C", root, ...args], env: { LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0" }, timeoutMs: GIT_TIMEOUT_MS, captureChars: GIT_CAPTURE_CHARS });
    return outcome.exitCode === 0 ? outcome.stdout : null;
  } catch {
    return null;
  }
}

function walkFiles(root: string, limit: number): { files: string[]; truncated: boolean } {
  const files: string[] = [];
  const pending = [""];
  while (pending.length > 0) {
    const directory = pending.pop() as string;
    for (const name of readdirSync(join(root, directory)).sort().reverse()) {
      const relative = directory === "" ? name : directory + "/" + name;
      const stat = lstatSync(join(root, relative), { throwIfNoEntry: false });
      if (stat === undefined || stat.isSymbolicLink()) continue;
      if (stat.isDirectory() && !SKIPPED_DIRECTORIES.has(name)) pending.push(relative);
      if (!stat.isFile()) continue;
      if (files.length >= limit) return { files, truncated: true };
      files.push(relative);
    }
  }
  return { files: files.sort(), truncated: false };
}

/** Funkcja dotyczy: wykaz plików projektu: z interfejsu programu `files`, z repozytorium git (bez plików ignorowanych), a w ostateczności z przejścia po katalogach. */
async function listFiles(context: ToolContext, root: string, limit: number): Promise<FileListing> {
  const service = optionalService<ProjectFilesService>(context, PROJECT_FILES_SERVICE);
  const provided = service === null ? null : await service.list({ root, limit });
  if (provided !== null) return { files: provided.slice(0, limit), origin: "files", truncated: provided.length > limit };
  const tracked = await git(context, root, ["ls-files", "-co", "--exclude-standard"]);
  if (tracked !== null) {
    const files = tracked.split("\n").filter((line) => line !== "");
    return { files: files.slice(0, limit), origin: "git", truncated: files.length > limit };
  }
  return { ...walkFiles(root, limit), origin: "walk" };
}

/**
 * Wylicza udziały języków w projekcie na podstawie wykazu plików.
 *
 * @param files Lista ścieżek plików projektu.
 * @returns Lista udziałów języków uporządkowana od języków programowania o największej liczbie plików.
 */
function languageShares(files: readonly string[]): LanguageShare[] {
  const counts = new Map<string, { files: number; code: boolean }>();
  for (const path of files) {
    const language = languageOfFile(path);
    if (language === null) continue;
    const entry = counts.get(language.name) ?? { files: 0, code: language.code };
    entry.files += 1;
    counts.set(language.name, entry);
  }
  const codeTotal = [...counts.values()].filter((entry) => entry.code).reduce((sum, entry) => sum + entry.files, 0);
  const shares = [...counts].map(([name, entry]) => ({ name, files: entry.files, code: entry.code, share: entry.code && codeTotal > 0 ? Math.round((entry.files / codeTotal) * 100) : 0 }));
  return shares.sort((left, right) => Number(right.code) - Number(left.code) || right.files - left.files || left.name.localeCompare(right.name));
}

function dominantLanguage(files: readonly string[]): string {
  return languageShares(files).find((share) => share.code)?.name ?? "—";
}

/** Funkcja dotyczy: moduły: katalogi z manifestem, a bez manifestów katalogi najwyższego poziomu zawierające kod. */
function findModules(files: readonly string[]): ProfileModule[] {
  const manifests = new Map<string, string>();
  for (const path of files) {
    const directory = dirname(path);
    if (MODULE_MANIFESTS.has(basename(path)) && path.split("/").length <= MODULE_DEPTH_MAX && !manifests.has(directory)) manifests.set(directory, path);
  }
  const directories = [...manifests.keys()].filter((directory) => directory !== ".");
  if (directories.length === 0) for (const path of files) if (path.includes("/") && languageOfFile(path)?.code === true) manifests.set(path.slice(0, path.indexOf("/")), "");
  const modules: ProfileModule[] = [];
  for (const [directory, manifest] of manifests) {
    const inside = directory === "." ? files : files.filter((path) => path.startsWith(directory + "/"));
    const code = inside.filter((path) => languageOfFile(path)?.code === true);
    modules.push({ path: directory, files: code.length, language: dominantLanguage(code), manifest: manifest === "" ? null : manifest });
  }
  return modules.sort((left, right) => left.path.split("/").length - right.path.split("/").length || right.files - left.files || left.path.localeCompare(right.path));
}

function headingOf(text: string): string {
  return /^#\s+(.+)$/m.exec(text)?.[1]?.trim().slice(0, 80) ?? "";
}

function instructionRank(path: string): number {
  const name = AGENT_INSTRUCTIONS.find((item) => path === item || path.endsWith("/" + item));
  if (name !== undefined) return 0;
  return PROJECT_INSTRUCTIONS.includes(basename(path)) ? 1 : 2;
}

/** Funkcja dotyczy: instrukcje projektu: pliki dla agentów, pliki projektu i dokumenty katalogu `docs` najwyższego poziomu. */
function findInstructions(context: ToolContext, root: string, files: readonly string[]): ProfileInstruction[] {
  const wanted = files.filter((path) => {
    if (path.split("/").length > INSTRUCTION_DEPTH_MAX) return false;
    return instructionRank(path) < 2 || /^docs\/[^/]+\.md$/.test(path);
  });
  const found: ProfileInstruction[] = [];
  for (const path of wanted.sort((left, right) => instructionRank(left) - instructionRank(right) || left.split("/").length - right.split("/").length || left.localeCompare(right))) {
    const absolute = join(root, path);
    try {
      const data = readFileSync(absolute);
      found.push({ path, bytes: data.length, title: headingOf(data.subarray(0, TITLE_BYTES).toString("utf8")) });
    } catch {
      continue;
    }
  }
  return found;
}

function countChanges(log: string, known: ReadonlySet<string>): { path: string; changes: number }[] {
  const counts = new Map<string, number>();
  for (const line of log.split("\n")) if (known.has(line)) counts.set(line, (counts.get(line) ?? 0) + 1);
  return [...counts].map(([path, changes]) => ({ path, changes })).sort((left, right) => right.changes - left.changes || left.path.localeCompare(right.path));
}

function recentByMtime(root: string, files: readonly string[], since: number): { path: string; changes: number }[] {
  const recent: { path: string; at: number }[] = [];
  for (const path of files.filter((item) => languageOfFile(item)?.code === true).slice(0, MTIME_STATS_MAX)) {
    const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (stat !== undefined && stat.mtimeMs >= since) recent.push({ path, at: stat.mtimeMs });
  }
  return recent.sort((left, right) => right.at - left.at).map((item) => ({ path: item.path, changes: 1 }));
}

/** Pliki blokad zależności i pliki wytwarzane: zmieniają się często, ale nie są miejscem pracy nad kodem. */
const CHURN_NOISE = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|go\.sum|poetry\.lock|uv\.lock|Pipfile\.lock|composer\.lock|Gemfile\.lock|flake\.lock)$|\.(?:min\.js|min\.css|map|snap)$/;

/** Funkcja dotyczy: zmiany niezatwierdzone repozytorium pod korzeniem; `null` poza repozytorium git. */
async function findUncommitted(context: ToolContext, root: string): Promise<string[] | null> {
  const status = await git(context, root, ["status", "--porcelain", "--", "."]);
  if (status === null) return null;
  const prefix = ((await git(context, root, ["rev-parse", "--show-prefix"])) ?? "").trim();
  return status.split("\n").filter((line) => line.length > 3).map((line) => line.slice(3).replace(/^.* -> /, "")).map((path) => (path.startsWith(prefix) ? path.slice(prefix.length) : path));
}

/** Funkcja dotyczy: ogniska zmian: pliki najczęściej zmieniane w historii git z ostatnich dni (bez plików blokad i wytwarzanych) oraz zmiany niezatwierdzone; bez repozytorium pliki ostatnio modyfikowane. */
async function findHotspots(context: ToolContext, root: string, files: readonly string[], days: number, keep: number): Promise<ProfileHotspots> {
  const log = await git(context, root, ["log", "--since=" + String(days) + ".days", "--no-merges", "--name-only", "--format=", "-n", "3000", "--", "."]);
  if (log === null) return { origin: "mtime", days, items: recentByMtime(root, files, context.clock.now() - days * DAY_MS).slice(0, keep), uncommitted: [] };
  const prefix = ((await git(context, root, ["rev-parse", "--show-prefix"])) ?? "").trim();
  const known = new Set(files.filter((path) => !CHURN_NOISE.test(path)).map((path) => prefix + path));
  const items = countChanges(log, known).slice(0, keep).map((item) => ({ path: item.path.slice(prefix.length), changes: item.changes }));
  return { origin: "git", days, items, uncommitted: (await findUncommitted(context, root)) ?? [] };
}

/** Funkcja dotyczy: skrócony identyfikator bieżącej rewizji albo `null` poza repozytorium git. */
async function headOf(context: ToolContext, root: string): Promise<string | null> {
  const head = await git(context, root, ["rev-parse", "--short", "HEAD"]);
  return head === null ? null : head.trim();
}

export { listFiles, languageShares, findModules, findInstructions, findHotspots, findUncommitted, headOf };
export type { FileListing, LanguageShare, ProfileModule, ProfileInstruction, ProfileHotspots };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
