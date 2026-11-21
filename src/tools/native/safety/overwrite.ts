// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: kontrola nadpisań istniejącej treści.
// Odpowiedzialność: moduł planuje operacje zapisu wobec istniejących plików, wykrywa nadpisanie treści
// przekraczające próg bezpieczeństwa oraz wymaga potwierdzenia dla takich zapisów, zanim treść zostanie
// zastąpiona.
// Zależności: moduł korzysta z operacji systemu plików modułu node:fs, z operacji ścieżki modułu node:path,
// z narzędzia rdzenia i analizy poleceń oraz z kontekstu modułów plans i store.

import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from "node:path";
import { ToolError } from "../core/index.ts";
import type { CommandDialect, Word } from "../core/index.ts";
import { analyzeCommand, hasOption, operands, optionValue } from "../core/index.ts";
import type { AnalysisOptions, CommandAnalysis, Invocation } from "../core/index.ts";
import type { PlanStore } from "./plans.ts";
import { entryStat } from "./store.ts";
import type { ChangeStore, Observation } from "./store.ts";

/** Rodzaj działania polecenia na ścieżce docelowej: nadpisanie, usunięcie, dopisanie albo zmiana praw. */
type OverwriteAction = "overwrite" | "remove" | "append" | "attributes";

/** Ścieżka, którą polecenie nadpisze, usunie, uzupełni albo której zmieni prawa. */
interface OverwriteTarget {
  path: string;
  action: OverwriteAction;
  program: string;
  /** Czy ścieżka istniała w chwili analizy. */
  exists: boolean;
}

/** Plan nadpisań polecenia: cele, pliki istniejące i katalogi, miejsca nierozstrzygnięte oraz pliki wymagające potwierdzenia wraz z uwagami. */
interface OverwritePlan {
  targets: OverwriteTarget[];
  /** Istniejące pliki, których treść polecenie nadpisze albo usunie (katalogi rozwinięte do plików). */
  existing: string[];
  /** Katalogi docelowe o zawartości nieznanej przed uruchomieniem (rozpakowanie archiwum, synchronizacja). */
  directories: string[];
  /** Miejsca, w których celu nie da się wyznaczyć statycznie. */
  undetermined: string[];
  /** Istniejące pliki, których treść polecenie zastąpi albo usunie; ich nadpisanie wymaga potwierdzenia przed uruchomieniem. */
  replaced: string[];
  /** Polecenia nadpisujące, których ścieżki zawierają rozwinięcie o nieznanej wartości (`cp a "$f"`). */
  unknown: string[];
  /** Uwagi o skutkach poza plikami roboczymi (na przykład usunięcie gałęzi). */
  notes: string[];
}

/** Parametry planowania nadpisań: opcje analizy poleceń rozszerzone o katalog bieżący, względem którego rozwiązywane są ścieżki. */
interface PlanOptions extends AnalysisOptions {
  cwd: string;
}

const TREE_FILES_MAX = 5000;
/** Parametr pozycyjny (`$1`, `$@`): wartość nadaje dopiero wywołanie funkcji, oceniane po podstawieniu argumentów. */
const POSITIONAL = /^(?:\d+|[@*])$/;
const PATCH_BYTES_MAX = 2 * 1024 * 1024;
const GLOB_MATCHES_MAX = 2000;

/** Zbiera cele jednego polecenia i rozwija ścieżki względem katalogu roboczego. */
class Collector {
  readonly plan: OverwritePlan = { targets: [], existing: [], directories: [], undetermined: [], replaced: [], unknown: [], notes: [] };
  readonly cwd: string;
  readonly #env: Readonly<Record<string, string | undefined>>;
  readonly #seen = new Set<string>();
  /** Wartości zmiennych pętli `for` obejmujących oceniane wywołanie; `null`, gdy listy nie da się ustalić. */
  #loops = new Map<string, string[] | null>();

  constructor(options: PlanOptions) {
    this.cwd = options.cwd;
    this.#env = options.env ?? {};
  }

  /** Ustawia zmienne pętli `for nazwa in lista` obejmujących wywołanie: lista dosłowna albo wzorzec nazw daje znane wartości. */
  enter(invocation: Invocation): void {
    this.#loops = new Map();
    for (const id of invocation.unit.loops) {
      const match = /^for\s+([A-Za-z_]\w*)\s+in\s+([^]*)$/.exec(invocation.line.loops[id]?.header.trim() ?? "");
      if (match === null) continue;
      const words = (match[2] ?? "").trim().split(/\s+/).filter((word) => word !== "");
      const dynamic = words.some((word) => /[$`(){}\\]/.test(word));
      this.#loops.set(match[1] ?? "", dynamic ? null : words.flatMap((word) => (/[*?[]/.test(word) ? this.#matches(word.replace(/["']/g, "")) : [word.replace(/["']/g, "")])));
    }
  }

  /** Warianty wartości jednej części słowa; `null`, gdy wartości nie da się ustalić, `undefined` dla parametru pozycyjnego definicji funkcji. */
  #pieces(part: Word["parts"][number]): string[] | null | undefined {
    if (part.kind === "literal") return [part.value];
    if (part.kind === "pattern") return /^[*?[]/.test(part.raw) ? [part.raw] : null;
    if (part.kind !== "variable") return null;
    if (POSITIONAL.test(part.name)) return undefined;
    if (this.#loops.has(part.name)) return this.#loops.get(part.name) ?? null;
    const value = this.#env[part.name] ?? part.fallback;
    return value === null || value === undefined ? null : [value];
  }

  /** Ścieżki bezwzględne słowa; `null`, gdy słowo zawiera rozwinięcie o nieznanej wartości. */
  paths(word: Word | undefined, program: string): string[] | null {
    if (word === undefined) return null;
    let texts = [""];
    let pattern = false;
    for (const part of word.parts) {
      const pieces = this.#pieces(part);
      if (pieces === undefined) return null;
      if (pieces === null) {
        this.plan.undetermined.push(program + ": cel " + word.raw.slice(0, 80) + " nieustalony statycznie");
        this.plan.unknown.push(program + " " + word.raw.slice(0, 80));
        return null;
      }
      pattern = pattern || part.kind === "pattern";
      texts = texts.flatMap((text) => pieces.map((piece) => text + piece)).slice(0, GLOB_MATCHES_MAX);
    }
    const home = this.#env["HOME"] ?? "~";
    return [...new Set(texts.flatMap((text) => (pattern ? this.#glob(text.replace(/^~(?=\/|$)/, home)) : [this.absolute(text.replace(/^~(?=\/|$)/, home))])))];
  }

  /** Nazwy pasujące do wzorca względem katalogu roboczego, w zapisie użytym we wzorcu. */
  #matches(pattern: string): string[] {
    const found: string[] = [];
    for (const match of new Bun.Glob(isAbsolute(pattern) ? pattern.slice(1) : pattern).scanSync({ cwd: isAbsolute(pattern) ? "/" : this.cwd, onlyFiles: false, dot: false })) {
      found.push(isAbsolute(pattern) ? "/" + match : match);
      if (found.length >= GLOB_MATCHES_MAX) break;
    }
    return found.sort();
  }

  absolute(path: string): string {
    return isAbsolute(path) ? resolve(path) : resolve(this.cwd, path);
  }

  #glob(pattern: string): string[] {
    const found: string[] = [];
    const base = isAbsolute(pattern) ? "/" : this.cwd;
    for (const match of new Bun.Glob(isAbsolute(pattern) ? pattern.slice(1) : pattern).scanSync({ cwd: base, onlyFiles: false, dot: false })) {
      found.push(join(base, match));
      if (found.length >= GLOB_MATCHES_MAX) break;
    }
    return found.sort();
  }

  /** Jedna ścieżka słowa; `null`, gdy słowo rozwija się do innej liczby ścieżek. */
  single(word: Word | undefined, program: string): string | null {
    const paths = this.paths(word, program);
    return paths !== null && paths.length === 1 ? (paths[0] ?? null) : null;
  }

  /** `kept` oznacza usunięcie, po którym treść pozostaje pod inną nazwą (źródło przeniesienia): bez potwierdzenia. */
  add(path: string, action: OverwriteAction, program: string, kept = false): void {
    const key = action + "\n" + path;
    if (this.#seen.has(key)) return;
    this.#seen.add(key);
    const stat = entryStat(path);
    this.plan.targets.push({ path, action, program, exists: stat !== null });
    if (stat === null || action === "attributes") return;
    const files: string[] = [];
    if (stat.isDirectory()) treeFiles(path, files);
    else files.push(path);
    const loud = !kept && (action === "overwrite" || action === "remove");
    for (const file of files) {
      if (!this.plan.existing.includes(file)) this.plan.existing.push(file);
      if (loud && !this.plan.replaced.includes(file)) this.plan.replaced.push(file);
    }
  }

  directory(path: string, note: string): void {
    if (!this.plan.directories.includes(path)) this.plan.directories.push(path);
    this.plan.undetermined.push(note);
  }
}

function treeFiles(directory: string, files: string[]): void {
  for (const name of readdirSync(directory).sort()) {
    if (files.length >= TREE_FILES_MAX) return;
    const child = join(directory, name);
    const stat = entryStat(child);
    if (stat === null) continue;
    if (stat.isDirectory()) treeFiles(child, files);
    else if (!files.includes(child)) files.push(child);
  }
}

const isDirectory = (path: string): boolean => entryStat(path)?.isDirectory() === true;

/** Cele kopiowania drzewa: pliki źródła odwzorowane w katalogu docelowym. */
function mirrored(source: string, destination: string, collector: Collector, program: string): void {
  if (!isDirectory(source)) return collector.add(destination, "overwrite", program);
  const inside: string[] = [];
  treeFiles(source, inside);
  for (const file of inside) collector.add(join(destination, file.slice(source.length + 1)), "overwrite", program);
}

interface TransferSpec {
  valued: RegExp;
  /** Opcja, przy której istniejący cel nie jest nadpisywany. */
  keep: RegExp;
  /** Opcja wskazująca katalog docelowy. */
  into: RegExp;
  /** Czy źródła znikają po wykonaniu (przeniesienie). */
  moves: boolean;
}

/** Kopiowanie i przenoszenie: `źródło… cel` albo `-t katalog źródło…`. */
function transfer(invocation: Invocation, args: readonly Word[], spec: TransferSpec, collector: Collector): void {
  const program = invocation.program;
  const into = optionValue(args, spec.into);
  const at = args.findIndex((word) => spec.into.test(word.text));
  const plain = operands(at === -1 ? args : [...args.slice(0, at), ...args.slice(at + 2)], spec.valued);
  const destinationWord = into ?? plain.pop();
  if (destinationWord === undefined || plain.length === 0) return;
  const sources = plain.flatMap((word) => collector.paths(word, program) ?? []);
  if (spec.moves) for (const source of sources) collector.add(source, "remove", program, true);
  const destinations = collector.paths(destinationWord, program);
  if (destinations === null || hasOption(args, spec.keep)) return;
  for (const destination of destinations) {
    const nested = isDirectory(destination) && !hasOption(args, /^(?:-T|--no-target-directory)$/);
    for (const source of sources) mirrored(source, nested ? join(destination, basename(source)) : destination, collector, program);
  }
}

const COPY: TransferSpec = { valued: /^(?:-S|--suffix|--backup|--sparse|--reflink|-Z|--context)$/, keep: /^(?:-[a-zA-Z]*n[a-zA-Z]*|--no-clobber|--update=none)$/, into: /^(?:-t|--target-directory)$/, moves: false };
const MOVE: TransferSpec = { ...COPY, moves: true };
const INSTALL: TransferSpec = { valued: /^(?:-[mogSZ]|--mode|--owner|--group|--suffix|--strip-program)$/, keep: /^--never$/, into: /^(?:-t|--target-directory)$/, moves: false };
const POWER_TRANSFER_VALUED = /^-(?:Include|Exclude|Filter|Credential|ToSession|FromSession)$/i;
const POWER_COPY: TransferSpec = { valued: POWER_TRANSFER_VALUED, keep: /^$/, into: /^-Destination$/i, moves: false };
const POWER_MOVE: TransferSpec = { ...POWER_COPY, moves: true };

type Handler = (invocation: Invocation, collector: Collector) => void;

/** Argumenty PowerShell bez nazw parametrów ścieżki (`-Path a` znaczy to samo co `a`). */
function withoutPathNames(args: readonly Word[]): Word[] {
  return args.filter((word) => !/^-(?:Path|LiteralPath)$/i.test(word.text));
}

const linkHandler: Handler = (invocation, collector) => {
  if (!hasOption(invocation.args, /^(?:-[a-zA-Z]*f[a-zA-Z]*|--force)$/)) return;
  const plain = operands(invocation.args, /^(?:-S|--suffix|-t|--target-directory)$/);
  const directory = optionValue(invocation.args, /^(?:-t|--target-directory)$/);
  const last = directory ?? (plain.length > 1 ? plain.pop() : undefined);
  const base = last === undefined ? collector.cwd : collector.single(last, "ln");
  if (base === null) return;
  const nested = last === undefined || (isDirectory(base) && !hasOption(invocation.args, /^(?:-[a-zA-Z]*[nT][a-zA-Z]*|--no-dereference|--no-target-directory)$/));
  for (const source of plain) collector.add(nested ? join(base, basename(source.text)) : base, "overwrite", "ln");
};

const each = (action: OverwriteAction, valued?: RegExp, skip = 0): Handler => {
  return (invocation, collector) => {
    for (const word of operands(invocation.args, valued).slice(skip)) for (const path of collector.paths(word, invocation.program) ?? []) collector.add(path, action, invocation.program);
  };
};

const outputOption = (option: RegExp, action: OverwriteAction = "overwrite"): Handler => {
  return (invocation, collector) => {
    const value = optionValue(invocation.args, option);
    const path = value === undefined || value.text === "-" ? null : collector.single(value, invocation.program);
    if (path !== null) collector.add(path, action, invocation.program);
  };
};

/**
 * Plik wynikowy programu budującego: ponowna budowa nadpisuje własny wynik, więc celem wymagającym potwierdzenia jest
 * tylko plik o rozszerzeniu pliku wejściowego (`bun build a.ts --outfile b.ts`); pozostałe wyniki obejmuje migawka.
 */
const builtOutput = (option: RegExp): Handler => {
  return (invocation, collector) => {
    const value = optionValue(invocation.args, option);
    const kind = value === undefined ? "" : extname(value.text);
    if (kind !== "" && operands(invocation.args, option).some((word) => word !== value && word.text !== value?.text && extname(word.text) === kind)) outputOption(option)(invocation, collector);
  };
};

const curlHandler: Handler = (invocation, collector) => {
  outputOption(/^(?:-o|--output)$/)(invocation, collector);
  if (!hasOption(invocation.args, /^(?:-[a-zA-Z]*O[a-zA-Z]*|--remote-name|--remote-name-all)$/)) return;
  const directory = optionValue(invocation.args, /^--output-dir$/)?.text ?? ".";
  for (const word of operands(invocation.args, /^(?:-[oHdXAeubFTxKwm]|--\w[\w-]*)$/)) {
    const name = /^[a-z][a-z0-9+.-]*:\/\/[^?#]*\/([^/?#]+)/i.exec(word.text)?.[1];
    if (name !== undefined) collector.add(collector.absolute(join(directory, name)), "overwrite", "curl");
  }
};

const teeHandler: Handler = (invocation, collector) => {
  if (hasOption(invocation.args, /^(?:-[a-zA-Z]*a[a-zA-Z]*|--append)$/)) each("append")(invocation, collector);
};

const compressHandler: Handler = (invocation, collector) => {
  if (hasOption(invocation.args, /^(?:-[a-zA-Z0-9]*[cklt][a-zA-Z0-9]*|--stdout|--keep|--list|--test)$/)) return;
  each("remove", /^(?:-S|--suffix|-o|-T|--threads)$/)(invocation, collector);
};

const attributeHandler: Handler = (invocation, collector) => {
  if (!hasOption(invocation.args, /^(?:-[a-zA-Z]*R[a-zA-Z]*|--recursive)$/)) return;
  each("attributes", /^--(?:reference|from)$/, hasOption(invocation.args, /^--reference/) ? 0 : 1)(invocation, collector);
};

/** Pliki wymienione w łatce w wierszach `+++`; `strip` to liczba usuwanych członów ścieżki (`null` — sama nazwa pliku). */
function patchedFiles(text: string, strip: number | null): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(/^\+\+\+ ([^\t\n]+)/gm)) {
    const name = (match[1] ?? "").trim();
    if (name === "/dev/null") continue;
    const parts = name.split("/");
    names.push(strip === null ? (parts[parts.length - 1] ?? name) : parts.slice(strip).join("/"));
  }
  return [...new Set(names.filter((name) => name !== ""))];
}

/** Treść łatki z pliku, przekierowania albo dokumentu wbudowanego; `null`, gdy pochodzi z potoku. */
function patchText(invocation: Invocation, files: readonly Word[], collector: Collector): string | null {
  const chunks: string[] = [];
  const redirected = invocation.unit.redirects.find((redirect) => redirect.operator === "<")?.target;
  for (const word of redirected === undefined || redirected === null ? files : [...files, redirected]) {
    const path = collector.single(word, invocation.program);
    const stat = path === null ? null : entryStat(path);
    if (path === null || stat === null || !stat.isFile() || stat.size > PATCH_BYTES_MAX) return null;
    chunks.push(readFileSync(path, "utf8"));
  }
  const body = invocation.unit.redirects.find((redirect) => redirect.body !== null)?.body;
  if (body !== undefined && body !== null) chunks.push(body);
  return chunks.length === 0 ? null : chunks.join("\n");
}

function applyPatch(invocation: Invocation, files: readonly Word[], strip: number | null, directory: string, collector: Collector): void {
  const text = patchText(invocation, files, collector);
  if (text === null) {
    collector.plan.undetermined.push(invocation.program + ": treść łatki nieznana przed uruchomieniem (potok albo brak pliku)");
    collector.plan.unknown.push(invocation.program + ": łatka ze strumienia");
    return;
  }
  for (const name of patchedFiles(text, strip)) collector.add(resolve(directory, name), "overwrite", invocation.program);
}

const stripOf = (args: readonly Word[]): number | undefined => {
  const value = args.map((word) => /^(?:-p|--strip=)(\d+)$/.exec(word.text)?.[1]).find((item) => item !== undefined) ?? (hasOption(args, /^(?:-p|--strip)$/) ? optionValue(args, /^(?:-p|--strip)$/)?.text : undefined);
  return value === undefined ? undefined : Number(value);
};

const patchHandler: Handler = (invocation, collector) => {
  const args = invocation.args;
  if (hasOption(args, /^(?:--dry-run|--check|-C)$/)) return;
  const plain = operands(args, /^(?:-[pidoDFBYzrV]|--strip|--input|--directory|--output|--fuzz)$/);
  if (plain[0] !== undefined) return each("overwrite", /^(?:-[pidoDFBYzrV]|--strip|--input|--directory|--output|--fuzz)$/)({ ...invocation, args: [plain[0]] }, collector);
  const input = optionValue(args, /^(?:-i|--input)$/);
  const directory = optionValue(args, /^(?:-d|--directory)$/)?.text ?? ".";
  applyPatch(invocation, input === undefined ? [] : [input], stripOf(args) ?? null, collector.absolute(directory), collector);
};

const GIT_VALUED = /^(?:-C|-c|--git-dir|--work-tree|--namespace|--exec-path)$/;

/** Katalog danych repozytorium git dla katalogu roboczego; `null`, gdy katalog nie leży w repozytorium. */
function gitDirectory(start: string): string | null {
  for (let directory = start; ; directory = dirname(directory)) {
    const marker = join(directory, ".git");
    const stat = entryStat(marker);
    if (stat?.isDirectory() === true) return marker;
    if (stat?.isFile() === true) {
      const linked = /^gitdir:\s*(.+)$/m.exec(readFileSync(marker, "utf8"))?.[1]?.trim();
      if (linked === undefined) return null;
      const own = resolve(directory, linked);
      const common = join(own, "commondir");
      return existsSync(common) ? resolve(own, readFileSync(common, "utf8").trim()) : own;
    }
    if (dirname(directory) === directory) return null;
  }
}

function branchTip(cwd: string, name: string): string | null {
  const directory = gitDirectory(cwd);
  if (directory === null || !/^[\w./-]+$/.test(name)) return null;
  const loose = join(directory, "refs", "heads", name);
  if (existsSync(loose)) return readFileSync(loose, "utf8").trim();
  const packed = join(directory, "packed-refs");
  if (!existsSync(packed)) return null;
  return new RegExp("^([0-9a-f]{40,64}) refs/heads/" + name.replace(/[.]/g, "\\.") + "$", "m").exec(readFileSync(packed, "utf8"))?.[1] ?? null;
}

function branchRemoval(rest: readonly Word[], collector: Collector): void {
  const forced = hasOption(rest, /^-D$/) || (hasOption(rest, /^(?:-d|--delete)$/) && hasOption(rest, /^(?:-f|--force)$/));
  if (!forced) return;
  for (const word of operands(rest)) {
    const tip = branchTip(collector.cwd, word.text);
    collector.plan.notes.push("git branch -D usuwa gałąź " + word.text + (tip === null ? "; migawka plików nie obejmuje repozytorium" : "; wskazywała " + tip + " (przywrócenie: git branch " + word.text + " " + tip + ")"));
  }
}

const gitHandler: Handler = (invocation, collector) => {
  const args = invocation.args;
  let index = 0;
  while (index < args.length && (args[index]?.text ?? "").startsWith("-")) index += GIT_VALUED.test(args[index]?.text ?? "") ? 2 : 1;
  const name = args[index]?.text ?? "";
  const rest = args.slice(index + 1);
  if (name === "mv") return transfer(invocation, rest, { valued: /^$/, keep: /^(?:-n|--dry-run)$/, into: /^$/, moves: true }, collector);
  if (name === "branch") return branchRemoval(rest, collector);
  if (name !== "apply" || hasOption(rest, /^--(?:check|stat|numstat|summary|cached)$/)) return;
  applyPatch(invocation, operands(rest, /^(?:-p|-C|--directory|--exclude|--include|--whitespace)$/), stripOf(rest) ?? 1, gitDirectory(collector.cwd)?.replace(/[\\/]\.git$/, "") ?? collector.cwd, collector);
};

const renameHandler: Handler = (invocation, collector) => {
  const plain = operands(invocation.args, /^(?:-e|-E)$/);
  const scripted = /^(?:s|y|tr)\W/.test(plain[0]?.text ?? "") || hasOption(invocation.args, /^-[eE]$/);
  const from = plain[0]?.text ?? "";
  const to = plain[1]?.text ?? "";
  for (const word of plain.slice(scripted ? (hasOption(invocation.args, /^-[eE]$/) ? 0 : 1) : 2)) {
    for (const path of collector.paths(word, "rename") ?? []) {
      collector.add(path, "remove", "rename");
      if (!scripted) collector.add(join(dirname(path), basename(path).replace(from, to)), "overwrite", "rename");
    }
  }
  if (scripted) collector.plan.undetermined.push("rename: nazwy docelowe wynikają z wyrażenia i nie są znane przed uruchomieniem");
};

const archiveHandler: Handler = (invocation, collector) => {
  const args = invocation.args;
  const first = args[0]?.text ?? "";
  const extracts = /^-?[a-zA-Z]*x/.test(first) || hasOption(args, /^(?:-[a-zA-Z]*x[a-zA-Z]*|--extract|--get)$/);
  if (!extracts || hasOption(args, /^(?:-[a-zA-Z]*[kO][a-zA-Z]*|--keep-old-files|--skip-old-files|--to-stdout)$/) || /^[a-zA-Z]*x[a-zA-Z]*[kO]|^[a-zA-Z]*[kO][a-zA-Z]*x/.test(first)) return;
  const directory = optionValue(args, /^(?:-C|--directory)$/)?.text ?? ".";
  collector.directory(collector.absolute(directory), "tar: zawartość archiwum nieznana przed uruchomieniem; migawka nie obejmuje rozpakowanych plików");
};

const unzipHandler: Handler = (invocation, collector) => {
  if (!hasOption(invocation.args, /^-[a-zA-Z]*o[a-zA-Z]*$/) || hasOption(invocation.args, /^-[a-zA-Z]*[lptZvn][a-zA-Z]*$/)) return;
  const directory = optionValue(invocation.args, /^-d$/)?.text ?? ".";
  collector.directory(collector.absolute(directory), "unzip -o: zawartość archiwum nieznana przed uruchomieniem; migawka nie obejmuje rozpakowanych plików");
};

/** Rozpakowanie programem `cpio`, `7z` albo modułem archiwów interpretera: zawartość archiwum nie jest znana przed uruchomieniem. */
const cpioHandler: Handler = (invocation, collector) => {
  const args = invocation.args;
  if (!hasOption(args, /^(?:-[a-zA-Z]*i[a-zA-Z]*|--extract)$/) || hasOption(args, /^(?:-[a-zA-Z]*t[a-zA-Z]*|--list)$/)) return;
  const directory = optionValue(args, /^(?:-D|--directory)$/)?.text ?? ".";
  collector.directory(collector.absolute(directory), "cpio: zawartość archiwum nieznana przed uruchomieniem; migawka nie obejmuje rozpakowanych plików");
};

const sevenHandler: Handler = (invocation, collector) => {
  const args = invocation.args;
  if (!/^[xe]$/.test(operands(args)[0]?.text ?? "") || hasOption(args, /^-(?:aos|aou|so)$/)) return;
  const directory = args.map((word) => /^-o(.+)$/.exec(word.text)?.[1]).find((value) => value !== undefined) ?? ".";
  collector.directory(collector.absolute(directory), "7z: zawartość archiwum nieznana przed uruchomieniem; migawka nie obejmuje rozpakowanych plików");
};

const pythonHandler: Handler = (invocation, collector) => {
  const args = invocation.args;
  const module = optionValue(args, /^-m$/)?.text ?? "";
  if (!/^(?:tarfile|zipfile|shutil)$/.test(module) || !hasOption(args, /^(?:-e|--extract)$/)) return;
  const plain = operands(args.slice(args.findIndex((word) => /^(?:-e|--extract)$/.test(word.text)) + 1));
  collector.directory(collector.absolute(plain[1]?.text ?? "."), "python -m " + module + ": zawartość archiwum nieznana przed uruchomieniem; migawka nie obejmuje rozpakowanych plików");
};

/** Plik wyjściowy podany argumentem pozycyjnym: `index` liczony od zera, wartość ujemna od końca; `when` ogranicza regułę do wywołań z opcją. */
const outputOperand = (index: number, valued?: RegExp, when?: RegExp, least = 1): Handler => {
  return (invocation, collector) => {
    if (when !== undefined && !hasOption(invocation.args, when)) return;
    const plain = operands(invocation.args, valued);
    if (plain.length < least) return;
    const path = collector.single(plain.at(index), invocation.program);
    if (path !== null) collector.add(path, "overwrite", invocation.program);
  };
};

/** Nazwy plików zapisywanych z wnętrza programu, wybierane wzorcem z tekstu skryptu (`print > "plik"`, `w plik`, `.output plik`). */
const scriptedOutput = (pattern: RegExp, action: OverwriteAction = "overwrite"): Handler => {
  return (invocation, collector) => {
    const body = invocation.unit.redirects.find((redirect) => redirect.body !== null)?.body ?? "";
    for (const text of [...invocation.args.map((word) => word.text), body]) {
      for (const match of text.matchAll(pattern)) {
        const name = match[1] ?? match[2] ?? "";
        if (name !== "" && !name.startsWith("/dev/")) collector.add(collector.absolute(name), action, invocation.program);
      }
    }
  };
};

const AWK_OUTPUT = /\bprintf?\b[^;}>\n]*>{1,2}\s*"([^"]+)"|\|\s*"(?:cat|tee)\s*>?\s*([^"\s|;]+)"/g;
const AWK_VARIABLE_OUTPUT = /\bprintf?\b[^;}>\n]*>{1,2}\s*[A-Za-z_]/;

/** `awk` zapisujący do pliku z treści programu; nazwa w zmiennej z `-v` jest celem, gdy program przekierowuje wyjście do zmiennej. */
const awkHandler: Handler = (invocation, collector) => {
  scriptedOutput(AWK_OUTPUT)(invocation, collector);
  if (!invocation.args.some((word) => AWK_VARIABLE_OUTPUT.test(word.text))) return;
  invocation.args.forEach((word, index) => {
    const value = /^(?:-v)?[A-Za-z_]\w*=(.+)$/.exec(word.text)?.[1];
    if (value !== undefined && (word.text.startsWith("-v") || invocation.args[index - 1]?.text === "-v")) collector.add(collector.absolute(value), "overwrite", invocation.program);
  });
};

const SED_WRITE = /(?:^|[;{}\s\d$/])w\s+([^\s;}'"]+)/g;
const SQLITE_OUTPUT = /\.(?:output|once|backup|save|dump\s+>)\s+(?:-\S+\s+)*([^\s;'"]+)/g;

const sedHandler: Handler = (invocation, collector) => {
  if (hasOption(invocation.args, /^(?:-[a-zA-Z]*i|--in-place)/)) return;
  scriptedOutput(SED_WRITE)(invocation, collector);
};

const syncHandler: Handler = (invocation, collector) => {
  if (hasOption(invocation.args, /^(?:-[a-zA-Z]*n[a-zA-Z]*|--dry-run)$/)) return;
  const destination = operands(invocation.args, /^(?:-e|--rsh|--exclude|--include|--filter|--files-from|--exclude-from|--include-from)$/).pop();
  if (destination === undefined || /^[\w.@-]+:/.test(destination.text)) return;
  const path = collector.single(destination, "rsync");
  if (path !== null) collector.directory(path, "rsync: zestaw nadpisywanych plików zależy od źródła i nie jest znany przed uruchomieniem");
};

const powerNewItem: Handler = (invocation, collector) => {
  const args = invocation.args;
  if (!hasOption(args, /^-Fo(?:r(?:ce?)?)?$/i) || /^(?:Directory|Container|SymbolicLink|Junction)$/i.test(optionValue(args, /^-(?:ItemType|Type)$/i)?.text ?? "")) return;
  const base = collector.single(operands(withoutPathNames(args), /^-(?:ItemType|Type|Value|Name|Credential)$/i)[0], "new-item");
  const name = optionValue(args, /^-Name$/i)?.text;
  if (base !== null) collector.add(name === undefined ? base : join(base, name), "overwrite", "new-item");
};

const powerRename: Handler = (invocation, collector) => {
  const plain = operands(withoutPathNames(invocation.args), /^-(?:NewName|Credential)$/i);
  const path = collector.single(plain[0], "rename-item");
  const name = optionValue(invocation.args, /^-NewName$/i)?.text ?? plain[1]?.text;
  if (path === null) return;
  collector.add(path, "remove", "rename-item");
  if (name !== undefined) collector.add(join(dirname(path), name), "overwrite", "rename-item");
};

const powerOutput = (option: RegExp, action: OverwriteAction, unless: RegExp = /^$/): Handler => {
  return (invocation, collector) => {
    if (hasOption(invocation.args, unless)) return;
    const word = optionValue(invocation.args, option) ?? operands(withoutPathNames(invocation.args), /^-(?:Value|Encoding|Stream|Delimiter|InputObject|Uri|Method|Body|Headers|Credential)$/i)[0];
    const path = collector.single(word, invocation.program);
    if (path !== null) collector.add(path, action, invocation.program);
  };
};

const powerExpand: Handler = (invocation, collector) => {
  if (!hasOption(invocation.args, /^-Fo(?:r(?:ce?)?)?$/i)) return;
  const destination = optionValue(invocation.args, /^-DestinationPath$/i) ?? operands(withoutPathNames(invocation.args))[1];
  collector.directory(destination === undefined ? collector.cwd : collector.absolute(destination.text), "Expand-Archive -Force: zawartość archiwum nieznana przed uruchomieniem");
};

const HANDLERS = new Map<string, Handler>(
  Object.entries({
    cp: (invocation, collector) => transfer(invocation, invocation.args, COPY, collector),
    mv: (invocation, collector) => transfer(invocation, invocation.args, MOVE, collector),
    install: (invocation, collector) => (hasOption(invocation.args, /^(?:-[a-zA-Z]*d[a-zA-Z]*|--directory)$/) ? undefined : transfer(invocation, invocation.args, INSTALL, collector)),
    ln: linkHandler,
    sponge: each("overwrite"),
    sort: outputOption(/^(?:-o|--output)$/),
    shuf: outputOption(/^(?:-o|--output)$/),
    wget: outputOption(/^(?:-O|--output-document)$/),
    curl: curlHandler,
    tee: teeHandler,
    patch: patchHandler,
    git: gitHandler,
    rename: renameHandler, prename: renameHandler, "perl-rename": renameHandler,
    tar: archiveHandler, bsdtar: archiveHandler,
    unzip: unzipHandler,
    rsync: syncHandler,
    cpio: cpioHandler, "7z": sevenHandler, "7za": sevenHandler, "7zr": sevenHandler, "7zz": sevenHandler, python: pythonHandler,
    iconv: outputOption(/^(?:-o|--output)$/), pandoc: outputOption(/^(?:-o|--output)$/), gpg: outputOption(/^(?:-o|--output)$/), gpg2: outputOption(/^(?:-o|--output)$/),
    openssl: outputOption(/^-(?:out|keyout|certout)$/), "ssh-keygen": outputOption(/^-f$/), jq: outputOption(/^--output-file$/), xsltproc: outputOption(/^(?:-o|--output)$/),
    bun: builtOutput(/^--outfile$/), esbuild: builtOutput(/^--outfile$/), gcc: builtOutput(/^-o$/), cc: builtOutput(/^-o$/), "g++": builtOutput(/^-o$/), clang: builtOutput(/^-o$/), go: builtOutput(/^-o$/),
    uniq: outputOperand(1, /^(?:-[fsw]|--skip-fields|--skip-chars|--check-chars)$/, undefined, 2),
    objcopy: outputOperand(1, /^(?:-[OIBFjRNKLGWSs]|--\w[\w-]*)$/, undefined, 2),
    ffmpeg: outputOperand(-1, /^-(?!y$|n$|nostdin$|hide_banner$|an$|vn$|sn$|shortest$)[a-zA-Z_:0-9]+$/, /^-y$/),
    convert: outputOperand(-1, undefined, undefined, 2), magick: outputOperand(-1, undefined, undefined, 2),
    script: outputOperand(0, /^(?:-[cEoIOBTtm]|--command|--echo|--output-limit|--log-\w+|--timing|--logging-format)$/),
    fallocate: outputOperand(-1, /^(?:-[olx]|--offset|--length)$/, /^(?:-[a-zA-Z]*[pdzc][a-zA-Z]*|--punch-hole|--dig-holes|--zero-range|--collapse-range)$/),
    awk: awkHandler, gawk: awkHandler, mawk: awkHandler, nawk: awkHandler,
    sed: sedHandler, gsed: sedHandler,
    sqlite3: scriptedOutput(SQLITE_OUTPUT),
    "export-clixml": powerOutput(/^-(?:Path|LiteralPath)$/i, "overwrite", /^-NoClobber$/i),
    "start-transcript": powerOutput(/^-(?:Path|LiteralPath)$/i, "overwrite", /^-(?:Append|NoClobber)$/i),
    gzip: compressHandler, gunzip: compressHandler, bzip2: compressHandler, bunzip2: compressHandler, xz: compressHandler, unxz: compressHandler, zstd: (invocation, collector) => (hasOption(invocation.args, /^--rm$/) ? compressHandler(invocation, collector) : undefined),
    chmod: attributeHandler, chown: attributeHandler, chgrp: attributeHandler,
    "move-item": (invocation, collector) => transfer(invocation, withoutPathNames(invocation.args), POWER_MOVE, collector),
    "copy-item": (invocation, collector) => transfer(invocation, withoutPathNames(invocation.args), POWER_COPY, collector),
    "rename-item": powerRename,
    "new-item": powerNewItem,
    "add-content": powerOutput(/^-(?:Path|LiteralPath)$/i, "append"),
    "tee-object": powerOutput(/^-(?:FilePath|LiteralPath)$/i, "overwrite", /^-Append$/i),
    "export-csv": powerOutput(/^-(?:Path|LiteralPath)$/i, "overwrite", /^-(?:Append|NoClobber)$/i),
    "invoke-webrequest": outputOption(/^-OutFile$/i),
    "invoke-restmethod": outputOption(/^-OutFile$/i),
    "expand-archive": powerExpand,
    "compress-archive": (invocation, collector) => (hasOption(invocation.args, /^-(?:Force|Update)$/i) ? outputOption(/^-DestinationPath$/i)(invocation, collector) : undefined),
  } satisfies Record<string, Handler>),
);

/** Przekierowania dopisujące (`>>`) wchodzą do migawki; otwarcie do odczytu i zapisu na deskryptorze wyjścia (`1<> plik`) nadpisuje treść od początku. */
function appended(analysis: CommandAnalysis, collector: Collector): void {
  for (const line of analysis.lines) {
    for (const unit of line.units) {
      for (const redirect of unit.redirects) {
        const both = redirect.operator === "<>" && /^[1-9]\d*$/.test(redirect.descriptor);
        if (redirect.operator !== ">>" && redirect.operator !== "&>>" && !both) continue;
        if (redirect.target === null || /^(?:\/dev\/|\$null$|nul$)/i.test(redirect.target.text)) continue;
        const known = collector.plan.unknown.length;
        for (const path of collector.paths(redirect.target, ">>") ?? []) collector.add(path, both ? "overwrite" : "append", both ? "<>" : ">>");
        collector.plan.unknown.length = known;
      }
    }
  }
}

/**
 * Wyznacza pliki, które polecenie nadpisze, usunie albo uzupełni inną drogą niż narzędzia edycji
 * (`cp`, `mv`, `git mv`, `install`, `ln -sf`, `sponge`, `patch`, `git apply`, `rename`, `curl -o`, `wget -O`,
 * `tar x`, `unzip -o`, `chmod -R`, `chown -R`, `Move-Item`, `Rename-Item`, `New-Item -Force`, `Add-Content`, `Copy-Item`).
 */
function planOverwrites(command: string, dialect: CommandDialect, options: PlanOptions): OverwritePlan {
  const analysis = analyzeCommand(command, dialect, options);
  const collector = new Collector(options);
  for (const invocation of analysis.invocations) {
    const handler = HANDLERS.get(invocation.program);
    if (handler === undefined) continue;
    collector.enter(invocation);
    handler(invocation, collector);
  }
  appended(analysis, collector);
  for (const item of analysis.unresolved) collector.plan.undetermined.push(item.reason + ": " + item.fragment.slice(0, 80));
  return collector.plan;
}

/** Żądanie kontroli nadpisań: treść i dialekt polecenia, strażnica ścieżek, magazyny zmian i planów, katalog sesji oraz progi potwierdzenia. */
interface OverwriteRequest extends PlanOptions {
  command: string;
  dialect?: CommandDialect;
  /** Strażnica ścieżek kontekstu wywołania. */
  guard: { check(operation: string, path: unknown, cwd?: string): string };
  changes: ChangeStore;
  plans: PlanStore;
  /** Katalog sesji; cele wewnątrz niego są odrzucane. */
  sessionDir: string;
  tool: string;
  /** Identyfikator planu z pierwszego kroku, gdy liczba nadpisywanych plików przekracza próg. */
  plan?: string;
  /** Największa liczba nadpisywanych albo usuwanych plików bez podglądu. */
  threshold?: number;
}

/** Rozstrzygnięcie kontroli nadpisań: stan decyzji, treść komunikatu, obserwacja do zakończenia, plan oraz ostrzeżenia. */
interface OverwriteVerdict {
  /** `clear` — brak celów; `observed` — migawka założona; `preview` — wymagany drugi krok; `denied` — odmowa. */
  status: "clear" | "observed" | "preview" | "denied";
  text: string;
  /** Obserwacja do zakończenia (`finish()`) po wykonaniu polecenia; operacja z dziennika jest cofana przez `Undo`. */
  observation: Observation | null;
  plan: OverwritePlan;
  planId: string | null;
  warnings: string[];
}

/** Domyślna największa liczba nadpisywanych plików, po której przekroczeniu zapis wymaga potwierdzenia planu. */
const THRESHOLD = 20;
const PLAN_KIND = "command-overwrite";

function within(path: string, root: string): boolean {
  return root !== "" && (path === root || path.startsWith(root.endsWith(sep) ? root : root + sep));
}

function realOrSame(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** Przyczyna odmowy dla ścieżki celu albo `null`, gdy cel jest dozwolony. */
function denial(path: string, request: OverwriteRequest): string | null {
  const forms = [path, realOrSame(path)];
  if (forms.some((form) => form.split(/[\\/]/).includes(".git"))) return "wnętrze repozytorium (.git)";
  const session = [resolve(request.sessionDir), realOrSame(request.sessionDir)];
  if (forms.some((form) => session.some((root) => within(form, root)))) return "katalog sesji";
  try {
    request.guard.check("write", path, request.cwd);
    return null;
  } catch (failure) {
    if (failure instanceof ToolError) return "ścieżka chroniona";
    throw failure;
  }
}

function listing(paths: readonly string[], limit = 20): string {
  return paths.slice(0, limit).map((path) => "  " + path).join("\n") + (paths.length > limit ? "\n  … oraz " + (paths.length - limit) + " dalszych" : "");
}

function threshold(request: OverwriteRequest): number {
  const configured = Number(request.threshold ?? request.env?.["DANACO_TOOLS_SAFETY_OVERWRITE_MAX_FILES"] ?? THRESHOLD);
  return Number.isFinite(configured) && configured >= 0 ? configured : THRESHOLD;
}

/** Drugi krok operacji masowej: plan musi dotyczyć tego samego polecenia i niezmienionych plików. */
function confirmed(request: OverwriteRequest): boolean {
  if (request.plan === undefined) return false;
  const stored = request.plans.redeem<{ command: string }>(request.plan, request.tool);
  if (stored.kind !== PLAN_KIND || stored.payload.command !== request.command) throw new ToolError("plan_mismatch", "Plan " + request.plan + " dotyczy innego polecenia.", "Wykonaj podgląd ponownie.");
  return true;
}

/**
 * Ocenia polecenie przed wykonaniem: odmawia, gdy cel leży w ścieżce chronionej, w `.git` albo w katalogu sesji,
 * wymaga podglądu w dwóch krokach ponad progiem liczby plików, a w pozostałych przypadkach zakłada migawkę celów.
 */
function guardOverwrites(request: OverwriteRequest): OverwriteVerdict {
  const plan = planOverwrites(request.command, request.dialect ?? "bash", request);
  const warnings = [...plan.undetermined.map((note) => "cel nieustalony: " + note), ...plan.notes];
  const base = { observation: null, plan, planId: null, warnings };
  const refused = [...plan.targets.map((target) => target.path), ...plan.directories].map((path) => ({ path, reason: denial(path, request) })).filter((item) => item.reason !== null);
  if (refused.length > 0) {
    const text = "Polecenie odrzucone: cel zapisu poza dozwolonym zakresem.\n" + refused.slice(0, 20).map((item) => "  " + item.path + " — " + String(item.reason)).join("\n");
    return { ...base, status: "denied", text };
  }
  if (plan.existing.length > threshold(request) && !confirmed(request)) {
    const stored = request.plans.create({ tool: request.tool, kind: PLAN_KIND, summary: request.command.slice(0, 200), files: plan.existing, payload: { command: request.command } });
    const text = "Polecenie nadpisze albo usunie " + plan.existing.length + " istniejących plików (próg " + threshold(request) + "). Polecenie nie zostało uruchomione.\n" + listing(plan.existing) + "\nWykonanie wymaga powtórzenia wywołania z plan=" + stored.id + ".";
    return { ...base, status: "preview", text, planId: stored.id };
  }
  const watched = plan.targets.filter((target) => target.action !== "attributes").map((target) => target.path);
  const observation = watched.length === 0 ? null : request.changes.observe(watched, { tool: request.tool, summary: request.command.slice(0, 200) });
  if (observation !== null && observation.incomplete.length > 0) warnings.push("bez migawki: " + observation.incomplete.length + " plików (limit obserwacji)");
  if (plan.targets.some((target) => target.action === "attributes")) warnings.push("zmiana praw albo konta i grupy plików nie jest cofana przez Undo");
  const text = warnings.length === 0 ? "" : "OSTRZEŻENIE: " + warnings.join("; ") + ".";
  return { ...base, status: observation === null ? "clear" : "observed", text, observation };
}

export { planOverwrites, guardOverwrites, THRESHOLD as OVERWRITE_THRESHOLD };
export type { OverwriteAction, OverwriteTarget, OverwritePlan, PlanOptions, OverwriteRequest, OverwriteVerdict };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
