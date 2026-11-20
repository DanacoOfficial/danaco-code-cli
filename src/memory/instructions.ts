// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pliki instrukcji: odkrywanie w hierarchii katalogów, importy @ścieżka, limity i reguły
// warunkowe.

import { createHash } from "node:crypto";
import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import { lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, parse, resolve, sep } from "node:path";
import type { EventInput } from "../core/index.ts";
import type { MemoryConfig } from "./keys.ts";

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

interface InstructionStats {
  readonly fileCount: number;
  readonly totalChars: number;
  readonly largestChars: number;
  readonly byType: Readonly<Record<InstructionType, number>>;
  readonly durationMs: number;
}

type EntryKind = "file" | "directory" | "absent" | "other";

interface EntryInfo {
  readonly kind: EntryKind;
  readonly bytes: number;
  readonly symlink: boolean;
  readonly realPath: string;
  readonly links: number;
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
      return { kind, bytes: effective.size, symlink, realPath: target, links: effective.nlink ?? 1 };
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

function rulesDirOf(dir: string, config: MemoryConfig): string {
  return join(dir, config.configDirName, config.rulesDirName);
}

/**
 * Porządek od najwyższego katalogu do bieżącego; bez korzenia projektu idą aż do korzenia systemu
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
 * Importy są rozpoznawane tylko w tekście zwykłym (poza kodem), jak skan tokenów markdown w
 * pierwowzorze.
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
 * Wzorzec i obróbka (ucięcie po "#", zdjęcie znaków ucieczki ze spacji) pochodzą z pierwowzoru;
 * wynik nie zawiera powtórzeń.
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

/** Samo "**" w polu paths oznacza brak warunku, więc reguła jest bezwarunkowa. */
function parseFrontmatter(text: string): { content: string; paths?: readonly string[] } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) return { content: text };
  const content = text.slice(match[0].length);
  const body = match[1] ?? "";
  const pathsLine = /^paths:[ \t]*(.*)$/m.exec(body);
  const inlineList = pathsLine?.[1]?.trim() ?? "";
  const items: string[] = [];
  if (inlineList.startsWith("[")) {
    for (const item of inlineList.slice(1, inlineList.lastIndexOf("]")).split(",")) items.push(item.trim().replace(/^["']|["']$/g, ""));
  } else if (pathsLine) {
    const after = body.slice((pathsLine.index ?? 0) + pathsLine[0].length);
    for (const line of after.split(/\r?\n/)) {
      if (line.trim() === "") continue;
      const entry = /^\s+-\s+(.+)$/.exec(line);
      if (!entry) break;
      items.push((entry[1] ?? "").trim().replace(/^["']|["']$/g, ""));
    }
  }
  const paths = items.map((item) => (item.endsWith("/**") ? item.slice(0, -3) : item)).filter((item) => item.length > 0);
  if (paths.length === 0 || paths.every((item) => item === "**")) return { content };
  return { content, paths };
}

const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  ".md", ".txt", ".text", ".json", ".yaml", ".yml", ".toml", ".xml", ".csv", ".html", ".htm", ".css", ".scss",
  ".sass", ".less", ".js", ".ts", ".tsx", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".py", ".pyi", ".rb", ".go",
  ".rs", ".java", ".kt", ".kts", ".scala", ".c", ".cpp", ".cc", ".h", ".hpp", ".cs", ".swift", ".sh", ".bash",
  ".zsh", ".fish", ".ps1", ".bat", ".cmd", ".env", ".ini", ".cfg", ".conf", ".config", ".properties", ".sql",
  ".rst", ".adoc", ".org", ".tex", ".lock", ".log", ".diff", ".patch", ".clj", ".hs", ".elm", ".ml", ".cmake",
  ".gradle", ".sbt",
]);

/** Brak rozszerzenia (np. LICENSE) jest traktowany jak plik tekstowy. */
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

/** `conditional` wybiera reguły z globami (warunkowe) albo bez nich (bezwarunkowe). */
async function loadRulesDir(ctx: LoadContext, dir: string, type: InstructionType, conditional: boolean, visited = new Set<string>()): Promise<InstructionFile[]> {
  if (visited.has(dir)) return [];
  visited.add(dir);
  const info = await ctx.fs.info(dir);
  if (info.kind !== "directory") return [];
  const out: InstructionFile[] = [];
  for (const entry of await ctx.fs.list(dir)) {
    const child = join(dir, entry.name);
    if (entry.kind === "directory") out.push(...(await loadRulesDir(ctx, child, type, conditional, visited)));
    else if (entry.kind === "file" && entry.name.endsWith(".md")) {
      const loaded = await loadInstructionFile(ctx, child, type, 0);
      const [first, ...rest] = loaded;
      if (first) out.push({ ...first, isRule: true }, ...rest);
    }
  }
  return out.filter((file) => (conditional ? file.globs !== undefined : file.globs === undefined));
}

/** Dodatkowe katalogi są traktowane jak projekt. */
interface InstructionSources {
  readonly cwd: string;
  readonly projectRoot?: string;
  readonly userConfigDir?: string;
  readonly managedDir?: string;
  readonly managedContent?: string;
  readonly additionalDirectories?: readonly string[];
  readonly homeDir: string;
  readonly excludedDirectories?: readonly string[];
  readonly now?: () => number;
}

/** Wirtualna ścieżka treści zarządzanej z polityki, a nie z dysku. */
const MANAGED_POLICY_PATH = "<managed-settings>";

/**
 * Kolejność jak w pierwowzorze: zarządzane, użytkownika, katalogi od korzenia do cwd, na końcu
 * dodatkowe katalogi.
 */
async function loadInstructions(sources: InstructionSources, config: MemoryConfig, fs: InstructionFs = nodeInstructionFs): Promise<InstructionsResult> {
  const now = sources.now ?? (() => Date.now());
  const started = now();
  const empty: InstructionsResult = { loaded: [], withheld: [], stats: statsOf([], 0) };
  if (!config.instructionsEnabled) return empty;
  const excludedDirs = new Set(sources.excludedDirectories ?? []);
  const roots = [sources.projectRoot ?? sources.cwd, ...(sources.additionalDirectories ?? [])];
  const ctx: LoadContext = {
    config,
    fs,
    homeDir: sources.homeDir,
    projectRoots: roots,
    processed: new Set(),
    withheld: [],
    exclude: excludeMatcher(config),
    fileBudget: config.maxFiles,
  };
  const loaded: InstructionFile[] = [];
  if (sources.managedDir !== undefined) {
    loaded.push(...(await loadInstructionFile(ctx, join(sources.managedDir, config.instructionsFile), "Managed", 0)));
    loaded.push(...(await loadRulesDir(ctx, rulesDirOf(sources.managedDir, config), "Managed", false)));
  }
  if (sources.managedContent !== undefined && sources.managedContent.trim() !== "") {
    loaded.push({ path: MANAGED_POLICY_PATH, type: "Managed", content: sources.managedContent, contentDiffersFromDisk: true, rawContent: sources.managedContent });
  }
  if (config.allowUserFiles && sources.userConfigDir !== undefined) {
    loaded.push(...(await loadInstructionFile(ctx, join(sources.userConfigDir, config.instructionsFile), "User", 0)));
    loaded.push(...(await loadRulesDir(ctx, join(sources.userConfigDir, config.rulesDirName), "User", false)));
  }
  for (const dir of directoryChain(sources.cwd, sources.projectRoot, (candidate) => excludedDirs.has(candidate))) {
    if (config.allowProjectFiles) {
      for (const candidate of projectFileCandidates(dir, config)) loaded.push(...(await loadInstructionFile(ctx, candidate, "Project", 0)));
      loaded.push(...(await loadRulesDir(ctx, rulesDirOf(dir, config), "Project", false)));
    }
    if (config.allowLocalFiles) loaded.push(...(await loadInstructionFile(ctx, join(dir, config.localInstructionsFile), "Local", 0)));
  }
  for (const dir of sources.additionalDirectories ?? []) {
    if (config.allowProjectFiles) {
      for (const candidate of projectFileCandidates(dir, config)) loaded.push(...(await loadInstructionFile(ctx, candidate, "Project", 0)));
      loaded.push(...(await loadRulesDir(ctx, rulesDirOf(dir, config), "Project", false)));
    }
    if (config.allowLocalFiles) loaded.push(...(await loadInstructionFile(ctx, join(dir, config.localInstructionsFile), "Local", 0)));
  }
  return { loaded, withheld: ctx.withheld.slice(0, config.withheldReportLimit), stats: statsOf(loaded, now() - started) };
}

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
 * Raport limitów treści instrukcji: limit pojedynczego pliku = max(minimum, udział okna
 * kontekstu), limit sumy = max(minimum sumy, limit pliku); wskazuje pliki ponad limit,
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

/**
 * Wylicza raport limitów dla plików instrukcji względem okna kontekstu modelu. Pliki wirtualne
 * i indeks pamięci automatycznej nie wchodzą do raportu.
 */
function contentLimits(files: readonly InstructionFile[], config: MemoryConfig, contextWindowTokens: number): ContentLimitReport {
  const counted = files.filter((file) => file.path !== MANAGED_POLICY_PATH && file.type !== "AutoMem");
  const limitChars = Math.max(config.contentLimitMinChars, Math.round(contextWindowTokens * config.contentLimitWindowRatio));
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
 * Segment cache pliku instrukcji: User i Managed są stabilne (T0), Project i Local zmieniają się
 * z projektem (T1), indeks pamięci automatycznej jest zmienny (T2).
 */
function segmentFor(type: InstructionType): "T0" | "T1" | "T2" {
  if (type === "User" || type === "Managed") return "T0";
  if (type === "AutoMem") return "T2";
  return "T1";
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
 * Przyczyna ładowania raportowana w zdarzeniu: start sesji, zmiana katalogu, zmiana pliku,
 * jawne odświeżenie albo import z pliku nadrzędnego.
 */
type LoadReason = "session_start" | "cwd_changed" | "file_changed" | "manual" | "include";

/**
 * Ładunek zdarzenia "memory.instructions_loaded" dla jednego pliku; odpowiednik pól hooka
 * InstructionsLoaded z pierwowzoru.
 */
interface InstructionsLoadedPayload {
  readonly filePath: string;
  readonly memoryType: InstructionType;
  readonly loadReason: LoadReason;
  readonly globs?: readonly string[];
  readonly parentFilePath?: string;
  readonly contentHash: string;
}

/**
 * Buduje zdarzenia o załadowaniu dla plików z dysku (User, Project, Local, Managed); pliki
 * zaimportowane otrzymują przyczynę "include", pliki wirtualne są pomijane.
 */
function instructionsLoadedEvents(sessionId: string, files: readonly InstructionFile[], reason: LoadReason): readonly EventInput<InstructionsLoadedPayload>[] {
  return files
    .filter((file) => file.type !== "AutoMem" && file.path !== MANAGED_POLICY_PATH)
    .map((file) => ({
      sessionId,
      type: "memory.instructions_loaded",
      actor: "system",
      payload: {
        filePath: file.path,
        memoryType: file.type,
        loadReason: file.parent !== undefined ? "include" : reason,
        ...(file.globs !== undefined && { globs: file.globs }),
        ...(file.parent !== undefined && { parentFilePath: file.parent }),
        contentHash: hashInstructions([file]),
      },
    }));
}

/** Synchroniczny odpowiednik `InstructionFs` dla ponownego ładowania przy zmianie cwd. */
interface InstructionFsSync {
  info(path: string): EntryInfo;
  read(path: string): string;
  list(path: string): readonly { name: string; kind: EntryKind }[];
}

/** Zachowanie identyczne z `nodeInstructionFs`, lecz na wywołaniach synchronicznych. */
const nodeInstructionFsSync: InstructionFsSync = {
  info(path) {
    try {
      const stat = lstatSync(path);
      const symlink = stat.isSymbolicLink();
      let target = path;
      if (symlink) {
        try {
          target = realpathSync(path);
        } catch {
          target = path;
        }
      }
      let effective = stat;
      if (symlink) {
        try {
          effective = lstatSync(target);
        } catch {
          effective = stat;
        }
      }
      const kind: EntryKind = effective.isFile() ? "file" : effective.isDirectory() ? "directory" : "other";
      return { kind, bytes: effective.size, symlink, realPath: target, links: effective.nlink ?? 1 };
    } catch (failure) {
      const code = (failure as NodeJS.ErrnoException).code;
      return { kind: code === "ENOENT" || code === "ENOTDIR" ? "absent" : "other", bytes: 0, symlink: false, realPath: path, links: 0 };
    }
  },
  read(path) {
    return readFileSync(path, "utf8");
  },
  list(path) {
    return readdirSync(path, { withFileTypes: true }).map((entry) => ({ name: entry.name, kind: entry.isFile() ? "file" : entry.isDirectory() ? "directory" : entry.isSymbolicLink() ? "file" : "other" }));
  },
};

/** Jak `LoadContext`, lecz z synchronicznym systemem plików. */
interface LoadContextSync {
  readonly config: MemoryConfig;
  readonly fs: InstructionFsSync;
  readonly homeDir: string;
  readonly projectRoots: readonly string[];
  readonly processed: Set<string>;
  readonly withheld: WithheldFile[];
  readonly exclude: (path: string, type: InstructionType) => boolean;
  fileBudget: number;
}

function inProjectSync(ctx: LoadContextSync, path: string): boolean {
  return ctx.projectRoots.some((root) => isWithin(path, root));
}

/** Synchroniczny odpowiednik `loadInstructionFile`; decyzje zgodne z wariantem asynchronicznym. */
function loadInstructionFileSync(ctx: LoadContextSync, path: string, type: InstructionType, depth: number, parent?: string): InstructionFile[] {
  if (depth >= ctx.config.maxImportDepth) return [];
  if (ctx.processed.has(path) || ctx.exclude(path, type)) return [];
  if (ctx.fileBudget <= 0) {
    ctx.withheld.push({ path, why: "file budget exhausted" });
    return [];
  }
  const info = ctx.fs.info(path);
  if (info.kind === "absent") return [];
  if (info.kind !== "file") {
    ctx.withheld.push({ path, why: info.kind === "directory" ? "is a directory" : "is not a regular file" });
    return [];
  }
  const external = ctx.config.includeExternal || type === "User";
  if (depth > 0 && !external && !inProjectSync(ctx, info.realPath)) {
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
    raw = ctx.fs.read(path);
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
  for (const target of parseImports(content, path, ctx.homeDir)) result.push(...loadInstructionFileSync(ctx, target, type, depth + 1, path));
  return result;
}

/** Synchroniczny odpowiednik `loadRulesDir`. */
function loadRulesDirSync(ctx: LoadContextSync, dir: string, type: InstructionType, conditional: boolean, visited = new Set<string>()): InstructionFile[] {
  if (visited.has(dir)) return [];
  visited.add(dir);
  const info = ctx.fs.info(dir);
  if (info.kind !== "directory") return [];
  const out: InstructionFile[] = [];
  for (const entry of ctx.fs.list(dir)) {
    const child = join(dir, entry.name);
    if (entry.kind === "directory") out.push(...loadRulesDirSync(ctx, child, type, conditional, visited));
    else if (entry.kind === "file" && entry.name.endsWith(".md")) {
      const loaded = loadInstructionFileSync(ctx, child, type, 0);
      const [first, ...rest] = loaded;
      if (first) out.push({ ...first, isRule: true }, ...rest);
    }
  }
  return out.filter((file) => (conditional ? file.globs !== undefined : file.globs === undefined));
}

/**
 * Synchroniczny odpowiednik `loadInstructions`: ta sama kolejność scalania i te same reguły, lecz
 * wynik zwracany bez `await`. Służy ponownemu ładowaniu portu pamięci przy zmianie katalogu.
 */
function loadInstructionsSync(sources: InstructionSources, config: MemoryConfig, fs: InstructionFsSync = nodeInstructionFsSync): InstructionsResult {
  const now = sources.now ?? (() => Date.now());
  const started = now();
  const empty: InstructionsResult = { loaded: [], withheld: [], stats: statsOf([], 0) };
  if (!config.instructionsEnabled) return empty;
  const excludedDirs = new Set(sources.excludedDirectories ?? []);
  const roots = [sources.projectRoot ?? sources.cwd, ...(sources.additionalDirectories ?? [])];
  const ctx: LoadContextSync = {
    config,
    fs,
    homeDir: sources.homeDir,
    projectRoots: roots,
    processed: new Set(),
    withheld: [],
    exclude: excludeMatcher(config),
    fileBudget: config.maxFiles,
  };
  const loaded: InstructionFile[] = [];
  if (sources.managedDir !== undefined) {
    loaded.push(...loadInstructionFileSync(ctx, join(sources.managedDir, config.instructionsFile), "Managed", 0));
    loaded.push(...loadRulesDirSync(ctx, rulesDirOf(sources.managedDir, config), "Managed", false));
  }
  if (sources.managedContent !== undefined && sources.managedContent.trim() !== "") {
    loaded.push({ path: MANAGED_POLICY_PATH, type: "Managed", content: sources.managedContent, contentDiffersFromDisk: true, rawContent: sources.managedContent });
  }
  if (config.allowUserFiles && sources.userConfigDir !== undefined) {
    loaded.push(...loadInstructionFileSync(ctx, join(sources.userConfigDir, config.instructionsFile), "User", 0));
    loaded.push(...loadRulesDirSync(ctx, join(sources.userConfigDir, config.rulesDirName), "User", false));
  }
  for (const dir of directoryChain(sources.cwd, sources.projectRoot, (candidate) => excludedDirs.has(candidate))) {
    if (config.allowProjectFiles) {
      for (const candidate of projectFileCandidates(dir, config)) loaded.push(...loadInstructionFileSync(ctx, candidate, "Project", 0));
      loaded.push(...loadRulesDirSync(ctx, rulesDirOf(dir, config), "Project", false));
    }
    if (config.allowLocalFiles) loaded.push(...loadInstructionFileSync(ctx, join(dir, config.localInstructionsFile), "Local", 0));
  }
  for (const dir of sources.additionalDirectories ?? []) {
    if (config.allowProjectFiles) {
      for (const candidate of projectFileCandidates(dir, config)) loaded.push(...loadInstructionFileSync(ctx, candidate, "Project", 0));
      loaded.push(...loadRulesDirSync(ctx, rulesDirOf(dir, config), "Project", false));
    }
    if (config.allowLocalFiles) loaded.push(...loadInstructionFileSync(ctx, join(dir, config.localInstructionsFile), "Local", 0));
  }
  return { loaded, withheld: ctx.withheld.slice(0, config.withheldReportLimit), stats: statsOf(loaded, now() - started) };
}

export {
  nodeInstructionFs,
  nodeInstructionFsSync,
  loadInstructionsSync,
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
  loadRulesDir,
  loadInstructions,
  statsOf,
  contentLimits,
  segmentFor,
  hashInstructions,
  mergeInstructions,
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
  InstructionFsSync,
  LoadContext,
  InstructionSources,
  ContentLimitReport,
  LoadReason,
  InstructionsLoadedPayload,
};
