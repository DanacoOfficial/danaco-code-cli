// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/memory/instructions.ts
// Responsibility:   Moduł instructions.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: memory/instructions — odkrywanie i wczytywanie plików instrukcji.
 *
 * Odpowiedzialność: moduł odkrywa pliki instrukcji w hierarchii katalogów, rozwija importy w
 * postaci `@ścieżka`, wczytuje indeks pamięci automatycznej, egzekwuje limity treści względem okna
 * kontekstu modelu, obsługuje reguły warunkowe oraz dzieli wczytane instrukcje na segmenty pamięci
 * podręcznej: stabilny, projektowy i zmienny. Moduł udostępnia także listę ścieżek obserwowanych pod kątem zmian oraz
 * budowę zdarzeń o wczytaniu plików.
 *
 * Zależności: moduł korzysta z typu wejścia zdarzenia sektora rdzenia, z dopasowania globu sektora
 * uprawnień, z typu konfiguracji `MemoryConfig` i funkcji przycinania indeksu tego sektora oraz z
 * modułów `node:crypto`, `node:fs/promises` i `node:path`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { createHash } from "node:crypto";
import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, parse, resolve, sep } from "node:path";
import type { EventInput } from "../core/index.ts";
import { matchGlob } from "../permissions/glob.ts";
import type { MemoryConfig } from "./keys.ts";
import { truncateIndex } from "./memory-file.ts";

/**
 * To pochodzenie pliku instrukcji: użytkownika, projektu, lokalne, zarządzane albo indeks pamięci automatycznej.
 */
type InstructionType = "User" | "Project" | "Local" | "Managed" | "AutoMem";

/** `globs` oznacza regułę warunkową, `parent` plik, który zaimportował ten plik. */
interface InstructionFile {
  readonly path: string;
  readonly type: InstructionType;
  readonly content: string;
  readonly globs?: readonly string[];
  readonly parent?: string;
  readonly isRule?: boolean;
  readonly contentDiffersFromDisk: boolean;
  readonly rawContent?: string;
}

/** `why` jest przyczyną zrozumiałą dla operatora. */
interface WithheldFile {
  readonly path: string;
  readonly why: string;
}

/** Pliki `loaded` są w kolejności scalania. */
interface InstructionsResult {
  readonly loaded: readonly InstructionFile[];
  readonly withheld: readonly WithheldFile[];
  readonly stats: InstructionStats;
}

/**
 * To statystyki wczytanych instrukcji: liczba plików, łączna i największa liczba znaków, liczba
 * plików według pochodzenia oraz czas wczytania w milisekundach.
 */
interface InstructionStats {
  readonly fileCount: number;
  readonly totalChars: number;
  readonly largestChars: number;
  readonly byType: Readonly<Record<InstructionType, number>>;
  readonly durationMs: number;
}

/**
 * To rodzaj wpisu systemu plików: plik, katalog, brak wpisu albo inny rodzaj.
 */
type EntryKind = "file" | "directory" | "absent" | "other";

/**
 * To informacje o wpisie systemu plików: rodzaj, rozmiar w bajtach, znacznik dowiązania
 * symbolicznego, rozwiązana ścieżka, liczba dowiązań oraz czas modyfikacji.
 */
interface EntryInfo {
  readonly kind: EntryKind;
  readonly bytes: number;
  readonly symlink: boolean;
  readonly realPath: string;
  readonly links: number;
  /** Czas modyfikacji do wykrywania zmian między turami; brak oznacza brak danych. */
  readonly mtimeMs?: number;
}

/** Wstrzykiwany, żeby ładowanie dawało się testować bez dysku. */
interface InstructionFs {
  info(path: string): Promise<EntryInfo>;
  read(path: string): Promise<string>;
  list(path: string): Promise<readonly { name: string; kind: EntryKind }[]>;
}

/** Brak pliku daje rodzaj "absent", a błąd uprawnień "other". */
const nodeInstructionFs: InstructionFs = {
  async info(path) {
    try {
      const stat = await lstat(path);
      const symlink = stat.isSymbolicLink();
      const target = symlink ? await realpath(path).catch(() => path) : path;
      const effective = symlink ? await lstat(target).catch(() => stat) : stat;
      const kind: EntryKind = effective.isFile() ? "file" : effective.isDirectory() ? "directory" : "other";
      return { kind, bytes: effective.size, symlink, realPath: target, links: effective.nlink ?? 1, mtimeMs: effective.mtimeMs };
    } catch (failure) {
      const code = (failure as NodeJS.ErrnoException).code;
      return { kind: code === "ENOENT" || code === "ENOTDIR" ? "absent" : "other", bytes: 0, symlink: false, realPath: path, links: 0 };
    }
  },
  read(path) {
    return readFile(path, "utf8");
  },
  async list(path) {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.map((entry) => ({ name: entry.name, kind: entry.isFile() ? "file" : entry.isDirectory() ? "directory" : entry.isSymbolicLink() ? "file" : "other" }));
  },
};

/** Kolejność odpowiada kolejności scalania. */
function projectFileCandidates(dir: string, config: MemoryConfig): readonly string[] {
  return [
    join(dir, config.instructionsFile),
    join(dir, config.configDirName, config.instructionsFile),
    ...config.extraInstructionFiles.flatMap((name) => [join(dir, name), join(dir, config.configDirName, name)]),
  ];
}

/**
 * Wyznacza katalog reguł warunkowych w katalogu konfiguracji produktu.
 *
 * @param dir Katalog, w którym szukany jest katalog konfiguracji.
 * @param config Konfiguracja pamięci z nazwami katalogu konfiguracji i katalogu reguł.
 * @returns Ścieżka katalogu reguł.
 */
function rulesDirOf(dir: string, config: MemoryConfig): string {
  return join(dir, config.configDirName, config.rulesDirName);
}

/**
 * To porządek od najwyższego katalogu do bieżącego; bez korzenia projektu idą aż do korzenia systemu
 * plików.
 */
function directoryChain(cwd: string, projectRoot: string | undefined, excluded: (dir: string) => boolean): readonly string[] {
  const chain: string[] = [];
  const stop = projectRoot === undefined ? parse(cwd).root : dirname(projectRoot);
  for (let dir = resolve(cwd); dir !== stop && dir !== parse(dir).root; dir = dirname(dir)) {
    if (!excluded(dir)) chain.unshift(dir);
    if (projectRoot !== undefined && dir === projectRoot) break;
  }
  return chain;
}

/**
 * Zwraca tekst poddawany skanowaniu importów: usuwa bloki kodu ogrodzone oraz kod wstawiony i
 * odsłania treść komentarzy HTML, dzięki czemu importy są rozpoznawane tylko w tekście zwykłym.
 */
function scannableText(text: string): string {
  const withoutFences = text.replace(/```[\s\S]*?```/g, " ");
  const withoutInline = withoutFences.replace(/`[^`\n]*`/g, " ");
  return withoutInline.replace(/<!--([\s\S]*?)-->/g, (_match, inner: string) => " " + inner + " ");
}

/** Odrzuca cele zaczynające się od @ (zapis @@) albo od symboli #%^&*(), które nie są ścieżką. */
function isImportTarget(target: string): boolean {
  if (target.startsWith("@")) return false;
  if (/^[#%^&*()]+/.test(target)) return false;
  return target.startsWith("./") || target.startsWith("~/") || (target.startsWith("/") && target !== "/") || /^[a-zA-Z0-9._-]/.test(target);
}

/**
 * Wyszukuje cele importów w postaci `@ścieżka`: ucina część po znaku "#", zdejmuje znaki ucieczki ze
 * spacji i rozwija przedrostek tyldy do katalogu domowego. Wynik nie zawiera powtórzeń.
 */
function parseImports(text: string, filePath: string, homeDir: string): readonly string[] {
  const found = new Set<string>();
  const pattern = /(?:^|\s)@((?:[^\s\\]|\\ )+)/g;
  const scannable = scannableText(text);
  for (const match of scannable.matchAll(pattern)) {
    let target = match[1] ?? "";
    const hash = target.indexOf("#");
    if (hash !== -1) target = target.slice(0, hash);
    target = target.replaceAll("\\ ", " ");
    if (target === "" || !isImportTarget(target)) continue;
    const expanded = target.startsWith("~/") ? join(homeDir, target.slice(2)) : target;
    found.add(isAbsolute(expanded) ? expanded : resolve(dirname(filePath), expanded));
  }
  return [...found];
}

const BRACE_RESULTS = 1000;
const BRACE_BYTES = 4194304;

/** Podział po przecinkach leżących poza nawiasami klamrowymi; puste części odpadają. */
function splitOutsideBraces(text: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  for (const char of text) {
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    if (char === "{") depth++;
    if (char === "}") depth--;
    current += char;
  }
  parts.push(current.trim());
  return parts.filter((part) => part !== "");
}

/** Rozwija nawiasy klamrowe w granicach budżetu liczby wyników i bajtów; po jego przekroczeniu wzorzec pozostaje bez rozwinięcia. */
function expandBraces(pattern: string, budget: { results: number; bytes: number }): string[] {
  if (!pattern.includes("{")) return [pattern];
  const done: string[] = [];
  const pending = [pattern];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const match = /^([^{]*)\{([^}]+)\}(.*)$/.exec(next);
    if (!match) {
      done.push(next);
      continue;
    }
    const options = (match[2] ?? "").split(",").map((option) => option.trim());
    budget.bytes -= next.length;
    const count = done.length + pending.length + options.length;
    if (budget.bytes < 0 || count > budget.results || count * pattern.length > budget.bytes) return [pattern];
    for (let index = options.length - 1; index >= 0; index--) pending.push((match[1] ?? "") + (options[index] ?? "") + (match[3] ?? ""));
  }
  budget.results -= done.length;
  budget.bytes -= done.length * pattern.length;
  return done;
}

function unquoted(text: string): string {
  return text.trim().replace(/^["']|["']$/g, "");
}

/**
 * Odczytuje frontmatter pliku instrukcji wraz z wartością `paths`, podaną jako lista, lista w
 * nawiasach albo napis. Każdy element jest dzielony po przecinkach leżących poza nawiasami
 * klamrowymi i rozwijany. Wzorzec "**" oznacza brak warunku, więc reguła pozostaje bezwarunkowa.
 */
function parseFrontmatter(text: string): { content: string; paths?: readonly string[] } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) return { content: text };
  const content = text.slice(match[0].length);
  const body = match[1] ?? "";
  const pathsLine = /^paths:[ \t]*(.*)$/m.exec(body);
  const scalar = pathsLine?.[1]?.trim() ?? "";
  const items: string[] = [];
  if (scalar.startsWith("[")) {
    items.push(...splitOutsideBraces(scalar.slice(1, scalar.lastIndexOf("]"))).map(unquoted));
  } else if (scalar !== "") {
    items.push(unquoted(scalar));
  } else if (pathsLine) {
    const after = body.slice((pathsLine.index ?? 0) + pathsLine[0].length);
    for (const line of after.split(/\r?\n/)) {
      if (line.trim() === "") continue;
      const entry = /^\s+-\s+(.+)$/.exec(line);
      if (!entry) break;
      items.push(unquoted(entry[1] ?? ""));
    }
  }
  const budget = { results: BRACE_RESULTS, bytes: BRACE_BYTES };
  const patterns = items.flatMap(splitOutsideBraces).flatMap((item) => expandBraces(item, budget));
  const paths = patterns.map((item) => (item.endsWith("/**") ? item.slice(0, -3) : item)).filter((item) => item.length > 0);
  if (paths.length === 0 || paths.every((item) => item === "**")) return { content };
  return { content, paths };
}

/**
 * To rozszerzenia plików traktowanych jako tekstowe przy rozwijaniu importów instrukcji.
 */
const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  ".md", ".txt", ".text", ".json", ".yaml", ".yml", ".toml", ".xml", ".csv", ".html", ".htm", ".css", ".scss",
  ".sass", ".less", ".js", ".ts", ".tsx", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".py", ".pyi", ".rb", ".go",
  ".rs", ".java", ".kt", ".kts", ".scala", ".c", ".cpp", ".cc", ".h", ".hpp", ".cs", ".swift", ".sh", ".bash",
  ".zsh", ".fish", ".ps1", ".bat", ".cmd", ".env", ".ini", ".cfg", ".conf", ".config", ".properties", ".sql",
  ".rst", ".adoc", ".org", ".tex", ".lock", ".log", ".diff", ".patch", ".clj", ".hs", ".elm", ".ml", ".cmake",
  ".gradle", ".sbt",
]);

/** Brak rozszerzenia (na przykład LICENSE) jest traktowany jak plik tekstowy. */
function isTextLike(path: string): boolean {
  const ext = extname(path).toLowerCase();
  return ext === "" || TEXT_EXTENSIONS.has(ext);
}

/** Wykluczenia dotyczą wyłącznie plików User, Project i Local. */
function excludeMatcher(config: MemoryConfig): (path: string, type: InstructionType) => boolean {
  const patterns = config.excludes.map((glob) => {
    const normalized = glob.replaceAll("\\", "/");
    const parts = normalized.split("**").map((part) => part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]"));
    return new RegExp("^" + parts.join(".*") + "$");
  });
  return (path, type) => (type === "User" || type === "Project" || type === "Local") && patterns.some((pattern) => pattern.test(path.replaceAll("\\", "/")));
}

/**
 * Ustala, czy ścieżka leży w podanym katalogu albo jest tym katalogiem.
 *
 * @param path Sprawdzana ścieżka.
 * @param dir Katalog nadrzędny.
 * @returns Wartość true, gdy ścieżka jest równa katalogowi albo leży w jego poddrzewie.
 */
function isWithin(path: string, dir: string): boolean {
  const base = dir.endsWith(sep) ? dir : dir + sep;
  return path === dir || path.startsWith(base);
}

/** Stan jednego przebiegu ładowania; `fileBudget` jest zużywany przez każdy załadowany plik. */
interface LoadContext {
  readonly config: MemoryConfig;
  readonly fs: InstructionFs;
  readonly homeDir: string;
  readonly projectRoots: readonly string[];
  readonly processed: Set<string>;
  readonly withheld: WithheldFile[];
  readonly exclude: (path: string, type: InstructionType) => boolean;
  fileBudget: number;
}

function inProject(ctx: LoadContext, path: string): boolean {
  return ctx.projectRoots.some((root) => isWithin(path, root));
}

/**
 * Cykle wykrywa zbiór przetworzonych ścieżek rzeczywistych. Importy spoza projektu są ładowane
 * tylko za zgodą w konfiguracji albo dla plików użytkownika.
 */
async function loadInstructionFile(ctx: LoadContext, path: string, type: InstructionType, depth: number, parent?: string): Promise<InstructionFile[]> {
  if (depth >= ctx.config.maxImportDepth) return [];
  if (ctx.processed.has(path) || ctx.exclude(path, type)) return [];
  if (ctx.fileBudget <= 0) {
    ctx.withheld.push({ path, why: "file budget exhausted" });
    return [];
  }
  const info = await ctx.fs.info(path);
  if (info.kind === "absent") return [];
  if (info.kind !== "file") {
    ctx.withheld.push({ path, why: info.kind === "directory" ? "is a directory" : "is not a regular file" });
    return [];
  }
  const external = ctx.config.includeExternal || type === "User";
  if (depth > 0 && !external && !inProject(ctx, info.realPath)) {
    ctx.withheld.push({ path, why: "import outside the project without approval" });
    return [];
  }
  if (type === "User" && !ctx.config.includeExternal && ((depth === 0 && info.symlink) || info.links > 1)) {
    ctx.withheld.push({ path, why: "user file is a link or has multiple hard links" });
    return [];
  }
  if (depth > 0 && !isTextLike(path)) {
    ctx.withheld.push({ path, why: "import is not a text file" });
    return [];
  }
  if (ctx.processed.has(info.realPath)) return [];
  ctx.processed.add(path);
  ctx.processed.add(info.realPath);
  if (info.bytes > ctx.config.maxFileBytes) {
    ctx.withheld.push({ path, why: `exceeds ${ctx.config.maxFileBytes} bytes` });
    return [];
  }
  let raw: string;
  try {
    raw = await ctx.fs.read(path);
  } catch {
    ctx.withheld.push({ path, why: "read failed" });
    return [];
  }
  const { content, paths } = parseFrontmatter(raw);
  if (content.trim() === "") return [];
  ctx.fileBudget--;
  const file: InstructionFile = {
    path,
    type,
    content,
    ...(paths !== undefined && { globs: paths }),
    ...(parent !== undefined && { parent }),
    contentDiffersFromDisk: content !== raw,
    ...(content !== raw && { rawContent: raw }),
  };
  const result: InstructionFile[] = [file];
  for (const target of parseImports(content, path, ctx.homeDir)) result.push(...(await loadInstructionFile(ctx, target, type, depth + 1, path)));
  return result;
}

/** Grupa zaczyna się plikiem reguły, za nim idą jego importy. */
async function collectRuleGroups(ctx: LoadContext, dir: string, type: InstructionType, visited = new Set<string>()): Promise<InstructionFile[][]> {
  if (visited.has(dir)) return [];
  visited.add(dir);
  const info = await ctx.fs.info(dir);
  if (info.kind !== "directory") return [];
  const groups: InstructionFile[][] = [];
  for (const entry of await ctx.fs.list(dir)) {
    const child = join(dir, entry.name);
    if (entry.kind === "directory") groups.push(...(await collectRuleGroups(ctx, child, type, visited)));
    else if (entry.kind === "file" && entry.name.endsWith(".md")) {
      const [first, ...rest] = await loadInstructionFile(ctx, child, type, 0);
      if (first) groups.push([{ ...first, isRule: true }, ...rest]);
    }
  }
  return groups;
}

/** `conditional` wybiera reguły z globami (warunkowe) albo bez nich (bezwarunkowe) razem z ich importami. */
async function loadRulesDir(ctx: LoadContext, dir: string, type: InstructionType, conditional: boolean): Promise<InstructionFile[]> {
  const groups = await collectRuleGroups(ctx, dir, type);
  return groups.filter(([rule]) => (rule?.globs !== undefined) === conditional).flat();
}

/** Glob reguły warunkowej jest dopasowywany do ścieżki względem katalogu `base` w składni gitignore. */
function ruleMatches(rule: InstructionFile | undefined, base: string, target: string): boolean {
  return rule?.globs?.some((glob) => matchGlob(glob, target, base)) === true;
}

/** Dodatkowe katalogi są traktowane jak projekt; `autoMemoryDir` wskazuje katalog indeksu pamięci automatycznej. */
interface InstructionSources {
  readonly cwd: string;
  readonly projectRoot?: string;
  readonly userConfigDir?: string;
  readonly managedDir?: string;
  readonly managedContent?: string;
  readonly additionalDirectories?: readonly string[];
  readonly homeDir: string;
  readonly excludedDirectories?: readonly string[];
  readonly autoMemoryDir?: string;
  readonly now?: () => number;
}

/** To wirtualna ścieżka treści zarządzanej z polityki, a nie z dysku. */
const MANAGED_POLICY_PATH = "<managed-settings>";

/** `known` to ścieżki już wczytane, których przebieg nie wczytuje drugi raz. */
function createLoadContext(sources: InstructionSources, config: MemoryConfig, fs: InstructionFs, known: Iterable<string> = []): LoadContext {
  return {
    config,
    fs,
    homeDir: sources.homeDir,
    projectRoots: [sources.projectRoot ?? sources.cwd, ...(sources.additionalDirectories ?? [])],
    processed: new Set(known),
    withheld: [],
    exclude: excludeMatcher(config),
    fileBudget: config.maxFiles,
  };
}

/** Wczytuje źródła zarządzane w kolejności: plik zarządzany, treść polityki `<managed-settings>`, reguły zarządzane. */
async function loadManaged(ctx: LoadContext, sources: InstructionSources): Promise<InstructionFile[]> {
  const loaded: InstructionFile[] = [];
  if (sources.managedDir !== undefined) loaded.push(...(await loadInstructionFile(ctx, join(sources.managedDir, ctx.config.instructionsFile), "Managed", 0)));
  const policy = sources.managedContent;
  if (policy !== undefined && policy.trim() !== "") loaded.push({ path: MANAGED_POLICY_PATH, type: "Managed", content: policy, contentDiffersFromDisk: true, rawContent: policy });
  if (sources.managedDir !== undefined) loaded.push(...(await loadRulesDir(ctx, rulesDirOf(sources.managedDir, ctx.config), "Managed", false)));
  return loaded;
}

async function loadUser(ctx: LoadContext, sources: InstructionSources): Promise<InstructionFile[]> {
  if (!ctx.config.allowUserFiles || sources.userConfigDir === undefined) return [];
  return [
    ...(await loadInstructionFile(ctx, join(sources.userConfigDir, ctx.config.instructionsFile), "User", 0)),
    ...(await loadRulesDir(ctx, join(sources.userConfigDir, ctx.config.rulesDirName), "User", false)),
  ];
}

/** To pliki projektu, reguły bezwarunkowe i plik lokalny jednego katalogu łańcucha. */
async function loadProjectDirectory(ctx: LoadContext, dir: string): Promise<InstructionFile[]> {
  const loaded: InstructionFile[] = [];
  if (ctx.config.allowProjectFiles) {
    for (const candidate of projectFileCandidates(dir, ctx.config)) loaded.push(...(await loadInstructionFile(ctx, candidate, "Project", 0)));
    loaded.push(...(await loadRulesDir(ctx, rulesDirOf(dir, ctx.config), "Project", false)));
  }
  if (ctx.config.allowLocalFiles) loaded.push(...(await loadInstructionFile(ctx, join(dir, ctx.config.localInstructionsFile), "Local", 0)));
  return loaded;
}

/** Wczytuje indeks pamięci automatycznej (typ AutoMem), obcięty do 200 wierszy i 25000 bajtów. */
async function loadAutoMemory(ctx: LoadContext, dir: string | undefined): Promise<InstructionFile[]> {
  if (dir === undefined || !ctx.config.autoEnabled) return [];
  const path = join(dir, ctx.config.indexFile);
  const info = await ctx.fs.info(path);
  if (info.kind !== "file") return [];
  if (info.bytes > ctx.config.maxFileBytes) {
    ctx.withheld.push({ path, why: `exceeds ${ctx.config.maxFileBytes} bytes` });
    return [];
  }
  const raw = await ctx.fs.read(path).catch(() => undefined);
  if (raw === undefined || raw.trim() === "") return [];
  const content = truncateIndex(raw, ctx.config, ctx.config.indexFile).content;
  return [{ path, type: "AutoMem", content, contentDiffersFromDisk: content !== raw, ...(content !== raw && { rawContent: raw }) }];
}

/**
 * Wczytuje komplet plików instrukcji w ustalonej kolejności scalania: źródła zarządzane, pliki
 * użytkownika, katalogi od korzenia do katalogu roboczego, katalogi dodatkowe, a na końcu indeks
 * pamięci automatycznej.
 */
async function loadInstructions(sources: InstructionSources, config: MemoryConfig, fs: InstructionFs = nodeInstructionFs): Promise<InstructionsResult> {
  const now = sources.now ?? (() => Date.now());
  const started = now();
  if (!config.instructionsEnabled) return { loaded: [], withheld: [], stats: statsOf([], 0) };
  const excludedDirs = new Set(sources.excludedDirectories ?? []);
  const ctx = createLoadContext(sources, config, fs);
  const loaded: InstructionFile[] = [...(await loadManaged(ctx, sources)), ...(await loadUser(ctx, sources))];
  for (const dir of directoryChain(sources.cwd, sources.projectRoot, (candidate) => excludedDirs.has(candidate))) loaded.push(...(await loadProjectDirectory(ctx, dir)));
  for (const dir of sources.additionalDirectories ?? []) loaded.push(...(await loadProjectDirectory(ctx, dir)));
  loaded.push(...(await loadAutoMemory(ctx, sources.autoMemoryDir)));
  return { loaded, withheld: ctx.withheld.slice(0, config.withheldReportLimit), stats: statsOf(loaded, now() - started) };
}

/**
 * Ścieżki, których czas modyfikacji i rozmiar wskazują zmianę instrukcji między turami: kandydaci
 * (także nieobecni), katalogi reguł, indeks pamięci automatycznej i katalogi wczytanych reguł.
 */
function instructionWatchList(sources: InstructionSources, config: MemoryConfig, loaded: readonly InstructionFile[]): readonly string[] {
  const paths = new Set<string>();
  const directory = (dir: string): void => {
    for (const candidate of projectFileCandidates(dir, config)) paths.add(candidate);
    paths.add(rulesDirOf(dir, config));
    paths.add(join(dir, config.localInstructionsFile));
  };
  if (sources.managedDir !== undefined) {
    paths.add(join(sources.managedDir, config.instructionsFile));
    paths.add(rulesDirOf(sources.managedDir, config));
  }
  if (sources.userConfigDir !== undefined) {
    paths.add(join(sources.userConfigDir, config.instructionsFile));
    paths.add(join(sources.userConfigDir, config.rulesDirName));
  }
  const excludedDirs = new Set(sources.excludedDirectories ?? []);
  for (const dir of directoryChain(sources.cwd, sources.projectRoot, (candidate) => excludedDirs.has(candidate))) directory(dir);
  for (const dir of sources.additionalDirectories ?? []) directory(dir);
  if (sources.autoMemoryDir !== undefined) paths.add(join(sources.autoMemoryDir, config.indexFile));
  for (const file of loaded) {
    if (file.path === MANAGED_POLICY_PATH) continue;
    paths.add(file.path);
    if (file.isRule === true) paths.add(dirname(file.path));
  }
  return [...paths];
}

/**
 * Wylicza statystyki wczytanych plików instrukcji.
 *
 * @param files Wczytane pliki instrukcji.
 * @param durationMs Czas wczytania w milisekundach.
 * @returns Statystyki liczby plików, znaków i podziału według pochodzenia.
 */
function statsOf(files: readonly InstructionFile[], durationMs: number): InstructionStats {
  const byType: Record<InstructionType, number> = { User: 0, Project: 0, Local: 0, Managed: 0, AutoMem: 0 };
  let total = 0;
  let largest = 0;
  for (const file of files) {
    byType[file.type]++;
    total += file.content.length;
    largest = Math.max(largest, file.content.length);
  }
  return { fileCount: files.length, totalChars: total, largestChars: largest, byType, durationMs };
}

/**
 * Raport limitów treści instrukcji: limit pojedynczego pliku = max(minimum, okno × udział × znaki
 * na token), limit sumy = max(minimum sumy, limit pliku); wskazuje pliki ponad limit,
 * przekroczenie sumy i trzy największe pliki.
 */
interface ContentLimitReport {
  readonly limitChars: number;
  readonly totalLimitChars: number;
  readonly totalChars: number;
  readonly filesOverLimit: readonly string[];
  readonly totalOverLimit: boolean;
  readonly largest: readonly InstructionFile[];
}

/** Rodziny modeli, dla których przyjmuje się 4 znaki na token; pozostałe modele mają 3. */
const FOUR_CHAR_FAMILIES: readonly string[] = [
  "claude-3-opus", "claude-3-sonnet", "claude-3-haiku", "claude-3-5-sonnet", "claude-3-5-haiku", "claude-3-7-sonnet",
  "claude-opus-4-0", "claude-opus-4-1", "claude-opus-4-5", "claude-opus-4-6", "claude-sonnet-4-0", "claude-sonnet-4-5",
  "claude-sonnet-4-6", "claude-haiku-4-5",
];

/** Nazwa z przedrostkiem `danaco-` odpowiada rodzinie o przedrostku `claude-`; brak modelu daje 4. */
function charsPerToken(model: string | undefined): number {
  if (model === undefined || model.trim() === "") return 4;
  const family = model.trim().toLowerCase().replace(/^danaco-/, "claude-").replace(/[._]/g, "-");
  return FOUR_CHAR_FAMILIES.some((known) => family === known || family.startsWith(known + "-")) ? 4 : 3;
}

/**
 * Wylicza raport limitów dla plików instrukcji względem okna kontekstu modelu. Pliki wirtualne
 * i indeks pamięci automatycznej nie wchodzą do raportu.
 */
function contentLimits(files: readonly InstructionFile[], config: MemoryConfig, contextWindowTokens: number, tokenChars = 4): ContentLimitReport {
  const counted = files.filter((file) => file.path !== MANAGED_POLICY_PATH && file.type !== "AutoMem");
  const limitChars = Math.max(config.contentLimitMinChars, Math.round(contextWindowTokens * config.contentLimitWindowRatio * tokenChars));
  const totalLimitChars = Math.max(config.totalLimitMinChars, limitChars);
  let totalChars = 0;
  for (const file of counted) totalChars += file.content.length;
  const withinLimit = counted.filter((file) => file.content.length <= limitChars).reduce((sum, file) => sum + file.content.length, 0);
  return {
    limitChars,
    totalLimitChars,
    totalChars,
    filesOverLimit: counted.filter((file) => file.content.length > limitChars).map((file) => file.path),
    totalOverLimit: withinLimit > totalLimitChars,
    largest: [...counted].sort((a, b) => b.content.length - a.content.length).slice(0, 3),
  };
}

/**
 * Segment cache pliku instrukcji: User i Managed należą do segmentu stabilnego, Project i Local zmieniają się
 * z projektem (segment projektowy), a indeks pamięci automatycznej tworzy segment zmienny.
 */
function segmentFor(type: InstructionType): SegmentName {
  if (type === "User" || type === "Managed") return "T0";
  if (type === "AutoMem") return "T2";
  return "T1";
}

/**
 * To nazwa segmentu pamięci podręcznej: segment stabilny, segment projektowy albo segment zmienny.
 */
type SegmentName = "T0" | "T1" | "T2";

const SEGMENT_ORDER: readonly SegmentName[] = ["T0", "T1", "T2"];

/** Tekst segmentu jest scaloną treścią jego plików, `hash` służy wykryciu unieważnienia prefiksu. */
interface InstructionSegment {
  readonly text: string;
  readonly files: readonly string[];
  readonly hash: string;
}

/**
 * Zbiór segmentów instrukcji indeksowany nazwą segmentu; segment bez plików ma wartość undefined.
 */
type InstructionSegments = Readonly<Record<SegmentName, InstructionSegment | undefined>>;

/** Dzieli pliki na segmenty stabilny, projektowy i zmienny z zachowaniem kolejności scalania w segmencie. */
function instructionSegments(files: readonly InstructionFile[]): InstructionSegments {
  const segments: Record<SegmentName, InstructionSegment | undefined> = { T0: undefined, T1: undefined, T2: undefined };
  for (const name of SEGMENT_ORDER) {
    const members = files.filter((file) => segmentFor(file.type) === name);
    if (members.length > 0) segments[name] = { text: mergeInstructions(members), files: members.map((file) => file.path), hash: hashInstructions(members) };
  }
  return segments;
}

/** Teksty niepustych segmentów w kolejności: stabilny, projektowy, zmienny; każdy trafia do osobnego bloku promptu systemowego. */
function segmentTexts(segments: InstructionSegments): string[] {
  return SEGMENT_ORDER.flatMap((name) => (segments[name] === undefined ? [] : [segments[name].text]));
}

/** To tekst instrukcji w kolejności segmentów: stabilny, projektowy, zmienny. */
function segmentsText(segments: InstructionSegments): string {
  return segmentTexts(segments).join("\n\n");
}

/**
 * Hash SHA-256 ścieżek, typów i treści plików w kolejności scalania; identyczny dla identycznego
 * zestawu, co pozwala wykryć dryf prefiksu cache.
 */
function hashInstructions(files: readonly InstructionFile[]): string {
  const hash = createHash("sha256");
  for (const file of files) hash.update(file.path + "\u0000" + file.type + "\u0000" + file.content + "\u0000");
  return hash.digest("hex");
}

/**
 * Scala treści plików w jeden tekst instrukcji z nagłówkami ścieżek; pliki wirtualne są
 * oznaczone nazwą wirtualną.
 */
function mergeInstructions(files: readonly InstructionFile[]): string {
  return files.map((file) => `# ${file.path}\n\n${file.content.trim()}`).join("\n\n");
}

/**
 * To przyczyna ładowania raportowana w zdarzeniu: start sesji, zmiana katalogu, zmiana pliku,
 * jawne odświeżenie, import z pliku nadrzędnego, dodany katalog, kompakcja, leniwe
 * wczytanie pliku zagnieżdżonego (przejście katalogów albo dopasowanie globu reguły) albo zmiana
 * trybu pamięci automatycznej.
 */
type LoadReason =
  | "session_start"
  | "cwd_changed"
  | "file_changed"
  | "manual"
  | "include"
  | "directory_added"
  | "compact"
  | "nested_traversal"
  | "path_glob_match"
  | "auto_memory_off"
  | "auto_memory_back_on"
  | "memory_paused"
  | "memory_resumed";

/**
 * To ładunek zdarzenia "memory.instructions_loaded" dla jednego pliku instrukcji, opisujący ścieżkę,
 * typ, przyczynę wczytania, ewentualne globy reguły, plik nadrzędny i wyzwalający oraz skrót treści.
 */
interface InstructionsLoadedPayload {
  readonly filePath: string;
  readonly memoryType: InstructionType;
  readonly loadReason: LoadReason;
  readonly globs?: readonly string[];
  readonly parentFilePath?: string;
  readonly triggerFilePath?: string;
  readonly contentHash: string;
}

/**
 * Wyznacza przyczynę wczytania pliku: reguła warunkowa wczytana leniwie otrzymuje `path_glob_match`,
 * plik zaimportowany `include`, a pozostałe pliki zachowują przyczynę przebiegu.
 */
function loadReasonOf(file: InstructionFile, reason: LoadReason): LoadReason {
  if (reason === "nested_traversal" && file.globs !== undefined) return "path_glob_match";
  return file.parent !== undefined ? "include" : reason;
}

/**
 * Buduje zdarzenia o załadowaniu dla plików z dysku (User, Project, Local, Managed); pliki
 * wirtualne i indeks pamięci automatycznej są pomijane. `trigger` to ścieżka, której dotknięcie
 * wczytało plik zagnieżdżony.
 */
function instructionsLoadedEvents(sessionId: string, files: readonly InstructionFile[], reason: LoadReason, trigger?: string): readonly EventInput<InstructionsLoadedPayload>[] {
  return files
    .filter((file) => file.type !== "AutoMem" && file.path !== MANAGED_POLICY_PATH)
    .map((file) => ({
      sessionId,
      type: "memory.instructions_loaded",
      actor: "system",
      payload: {
        filePath: file.path,
        memoryType: file.type,
        loadReason: loadReasonOf(file, reason),
        ...(file.globs !== undefined && { globs: file.globs }),
        ...(file.parent !== undefined && { parentFilePath: file.parent }),
        ...(trigger !== undefined && { triggerFilePath: trigger }),
        contentHash: hashInstructions([file]),
      },
    }));
}

export {
  nodeInstructionFs,
  projectFileCandidates,
  rulesDirOf,
  directoryChain,
  scannableText,
  isImportTarget,
  parseImports,
  parseFrontmatter,
  TEXT_EXTENSIONS,
  isTextLike,
  excludeMatcher,
  isWithin,
  loadInstructionFile,
  collectRuleGroups,
  loadRulesDir,
  ruleMatches,
  createLoadContext,
  loadInstructions,
  instructionWatchList,
  statsOf,
  charsPerToken,
  contentLimits,
  segmentFor,
  instructionSegments,
  segmentTexts,
  segmentsText,
  hashInstructions,
  mergeInstructions,
  loadReasonOf,
  instructionsLoadedEvents,
  MANAGED_POLICY_PATH,
};
export type {
  InstructionType,
  InstructionFile,
  WithheldFile,
  InstructionsResult,
  InstructionStats,
  EntryKind,
  EntryInfo,
  InstructionFs,
  LoadContext,
  InstructionSources,
  ContentLimitReport,
  SegmentName,
  InstructionSegment,
  InstructionSegments,
  LoadReason,
  InstructionsLoadedPayload,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
