// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł plików instrukcji. Odpowiada za odkrywanie plików instrukcji projektu, użytkownika,
// lokalnych i zarządzanych w hierarchii katalogów, rozwiązywanie importów @ścieżka z limitem
// głębokości i wykrywaniem cykli, limity rozmiaru, reguły warunkowe z frontmatteru, wykluczenia,
// hash treści do cache oraz zdarzenie o załadowaniu instrukcji.

import { createHash } from "node:crypto";
import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, parse, resolve, sep } from "node:path";
import type { EventInput } from "../core/index.ts";
import type { MemoryConfig } from "./keys.ts";

// --- Typy plików instrukcji i wynik ładowania ---
/**
 * Pochodzenie pliku instrukcji: użytkownika, projektu, lokalne nadpisanie, zarządzane przez
 * administratora albo indeks pamięci automatycznej.
 */
type InstructionType = "User" | "Project" | "Local" | "Managed" | "AutoMem";

/**
 * Jeden załadowany plik instrukcji. `globs` oznacza regułę warunkową, `parent` plik, który
 * zaimportował ten plik, `contentDiffersFromDisk` przetworzenie treści względem pliku.
 */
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

/**
 * Plik pominięty podczas ładowania wraz z przyczyną zrozumiałą dla operatora.
 */
interface WithheldFile {
  readonly path: string;
  readonly why: string;
}

/**
 * Wynik ładowania instrukcji: pliki w kolejności scalania, pliki pominięte i statystyki.
 */
interface InstructionsResult {
  readonly loaded: readonly InstructionFile[];
  readonly withheld: readonly WithheldFile[];
  readonly stats: InstructionStats;
}

/**
 * Statystyki ładowania: liczba plików, długości treści i liczby per typ.
 */
interface InstructionStats {
  readonly fileCount: number;
  readonly totalChars: number;
  readonly largestChars: number;
  readonly byType: Readonly<Record<InstructionType, number>>;
  readonly durationMs: number;
}

// --- Abstrakcja systemu plików wstrzykiwana do ładowania ---
/**
 * Rodzaj wpisu w systemie plików widziany przez ładowanie instrukcji.
 */
type EntryKind = "file" | "directory" | "absent" | "other";

/**
 * Metadane wpisu: rodzaj, rozmiar, czy to dowiązanie i gdzie prowadzi, liczba twardych dowiązań.
 */
interface EntryInfo {
  readonly kind: EntryKind;
  readonly bytes: number;
  readonly symlink: boolean;
  readonly realPath: string;
  readonly links: number;
}

/**
 * Minimalny interfejs systemu plików potrzebny do odkrywania i czytania instrukcji; pozwala
 * testować ładowanie bez dysku.
 */
interface InstructionFs {
  info(path: string): Promise<EntryInfo>;
  read(path: string): Promise<string>;
  list(path: string): Promise<readonly { name: string; kind: EntryKind }[]>;
}

/**
 * Implementacja na node:fs/promises. Dowiązania są rozwiązywane przez realpath; brak pliku daje
 * rodzaj "absent", a błąd uprawnień rodzaj "other".
 */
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

// --- Nazwy plików instrukcji i katalogi hierarchii ---
/**
 * Nazwy plików projektu sprawdzane w jednym katalogu, w kolejności scalania: plik główny, plik
 * w katalogu konfiguracji, pliki dodatkowe (np. AGENTS.md) również w katalogu konfiguracji.
 */
function projectFileCandidates(dir: string, config: MemoryConfig): readonly string[] {
  return [
    join(dir, config.instructionsFile),
    join(dir, config.configDirName, config.instructionsFile),
    ...config.extraInstructionFiles.flatMap((name) => [join(dir, name), join(dir, config.configDirName, name)]),
  ];
}

/**
 * Katalog reguł warunkowych w katalogu projektu lub użytkownika.
 */
function rulesDirOf(dir: string, config: MemoryConfig): string {
  return join(dir, config.configDirName, config.rulesDirName);
}

/**
 * Katalogi od korzenia projektu (lub korzenia systemu plików) do bieżącego katalogu, w porządku
 * od najwyższego do najniższego, z pominięciem katalogów wykluczonych.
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

// --- Importy @ścieżka i frontmatter ---
/**
 * Usuwa z treści bloki kodu i kod w linii, a z komentarzy HTML zostawia ich wnętrze, tak aby
 * importy były rozpoznawane wyłącznie w tekście zwykłym — jak skan tokenów markdown w pierwowzorze.
 */
function scannableText(text: string): string {
  const withoutFences = text.replace(/```[\s\S]*?```/g, " ");
  const withoutInline = withoutFences.replace(/`[^`\n]*`/g, " ");
  return withoutInline.replace(/<!--([\s\S]*?)-->/g, (_match, inner: string) => " " + inner + " ");
}

/**
 * Czy odwołanie po znaku @ jest ścieżką do zaimportowania: ./, ~/, bezwzględna (poza samym "/")
 * albo względna zaczynająca się literą, cyfrą, kropką, podkreśleniem lub myślnikiem; odrzuca
 * uchwyty @@ oraz symbole #%^&*().
 */
function isImportTarget(target: string): boolean {
  if (target.startsWith("@")) return false;
  if (/^[#%^&*()]+/.test(target)) return false;
  return target.startsWith("./") || target.startsWith("~/") || (target.startsWith("/") && target !== "/") || /^[a-zA-Z0-9._-]/.test(target);
}

/**
 * Wyciąga importy @ścieżka z treści pliku: wzorzec z pierwowzoru, ucięcie po "#", odescape
 * "\ ", rozwiązanie względem katalogu pliku i rozwinięcie "~/" do katalogu domowego. Zwraca
 * ścieżki bezwzględne bez duplikatów, w kolejności wystąpienia.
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

/**
 * Rozdziela frontmatter YAML (między wierszami "---") od treści i zwraca listę globów z pola
 * "paths"; "/**" na końcu jest obcinane, a samo "**" oznacza brak warunku. Frontmatter bez pola
 * paths zwraca tylko treść.
 */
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

// --- Rozszerzenia tekstowe dozwolone w importach ---
/**
 * Rozszerzenia uznawane za tekstowe przy @include; inne pliki są pomijane z komunikatem.
 */
const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  ".md", ".txt", ".text", ".json", ".yaml", ".yml", ".toml", ".xml", ".csv", ".html", ".htm", ".css", ".scss",
  ".sass", ".less", ".js", ".ts", ".tsx", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".py", ".pyi", ".rb", ".go",
  ".rs", ".java", ".kt", ".kts", ".scala", ".c", ".cpp", ".cc", ".h", ".hpp", ".cs", ".swift", ".sh", ".bash",
  ".zsh", ".fish", ".ps1", ".bat", ".cmd", ".env", ".ini", ".cfg", ".conf", ".config", ".properties", ".sql",
  ".rst", ".adoc", ".org", ".tex", ".lock", ".log", ".diff", ".patch", ".clj", ".hs", ".elm", ".ml", ".cmake",
  ".gradle", ".sbt",
]);

/**
 * Czy plik ma rozszerzenie tekstowe albo nie ma rozszerzenia (np. plik LICENSE).
 */
function isTextLike(path: string): boolean {
  const ext = extname(path).toLowerCase();
  return ext === "" || TEXT_EXTENSIONS.has(ext);
}

// --- Wykluczenia i granice projektu ---
/**
 * Dopasowanie globów wykluczeń z konfiguracji (segmenty **, * i ?) do ścieżki pliku. Wykluczenia
 * dotyczą wyłącznie plików User, Project i Local.
 */
function excludeMatcher(config: MemoryConfig): (path: string, type: InstructionType) => boolean {
  const patterns = config.excludes.map((glob) => {
    const normalized = glob.replaceAll("\\", "/");
    const parts = normalized.split("**").map((part) => part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]"));
    return new RegExp("^" + parts.join(".*") + "$");
  });
  return (path, type) => (type === "User" || type === "Project" || type === "Local") && patterns.some((pattern) => pattern.test(path.replaceAll("\\", "/")));
}

/**
 * Czy ścieżka leży wewnątrz katalogu (po normalizacji separatora).
 */
function isWithin(path: string, dir: string): boolean {
  const base = dir.endsWith(sep) ? dir : dir + sep;
  return path === dir || path.startsWith(base);
}

// --- Ładowanie jednego pliku z importami ---
/**
 * Kontekst jednego przebiegu ładowania: konfiguracja, system plików, katalog domowy, korzenie
 * projektu, zbiory odwiedzonych ścieżek i zebrane pominięcia.
 */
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

/**
 * Czy plik leży w jednym z korzeni projektu albo w katalogu domowym użytkownika.
 */
function inProject(ctx: LoadContext, path: string): boolean {
  return ctx.projectRoots.some((root) => isWithin(path, root));
}

/**
 * Ładuje plik instrukcji i rekurencyjnie jego importy: pomija ścieżki już przetworzone, pliki
 * wykluczone, pliki specjalne, pliki za duże (limit bajtów) i nietekstowe importy; importy spoza
 * projektu tylko z włączoną zgodą albo dla plików użytkownika; głębokość ograniczona konfiguracją,
 * cykle wykrywane przez zbiór przetworzonych ścieżek rzeczywistych.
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

/**
 * Ładuje reguły z katalogu reguł rekurencyjnie (tylko pliki .md), oznaczając je jako reguły;
 * `conditional` wybiera reguły z globami (warunkowe) albo bez (bezwarunkowe).
 */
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

// --- Pełne ładowanie hierarchii ---
/**
 * Źródła ładowania: bieżący katalog, korzeń projektu, katalog użytkownika, katalog zarządzany,
 * dodatkowe katalogi traktowane jak projekt, treść zarządzana z polityki oraz katalog domowy.
 */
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

/**
 * Nazwa wirtualnego pliku z treścią zarządzaną pochodzącą z polityki, a nie z dysku.
 */
const MANAGED_POLICY_PATH = "<managed-settings>";

/**
 * Ładuje wszystkie pliki instrukcji w porządku pierwowzoru: zarządzane, użytkownika (plik +
 * reguły),
 * potem każdy katalog hierarchii od korzenia do cwd (pliki projektu, reguły bezwarunkowe, plik
 * lokalny), na końcu dodatkowe katalogi. Wyłączenie konfiguracją zwraca pusty wynik.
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

// --- Statystyki, limity treści, segmenty cache i hash ---
/**
 * Liczy statystyki zestawu plików: liczbę, sumę i maksimum długości treści, liczby per typ.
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
 * Raport limitów treści instrukcji: limit pojedynczego pliku = max(minimum, udział okna
 * kontekstu), limit sumy = max(minimum sumy, limit pliku); wskazuje pliki ponad limit,
 * przekroczenie
 * sumy i trzy największe pliki.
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

// --- Zdarzenie o załadowaniu instrukcji ---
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
  LoadContext,
  InstructionSources,
  ContentLimitReport,
  LoadReason,
  InstructionsLoadedPayload,
};
