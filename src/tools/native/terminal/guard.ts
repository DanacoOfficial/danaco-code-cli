// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: guard (program Danaco Terminal w sektorze narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł stanowi strażnicę poleceń terminala; odrzuca polecenia czekające i
//   interaktywne, egzekwuje korzenie tylko do odczytu oraz wyznacza pliki, których stan sprzed polecenia
//   trafia do migawki cofanej przez Undo.
// Zależności: wyrażenia i funkcje strażnicy wspólnej (POWER_EXPRESSIONS, ToolError, rejectWaitingCommand)
//   oraz typy EnvSource i PathGuard z modułu wspólnego narzędzi natywnych, moduł safety, moduły carried,
//   readonly programu Danaco Terminal, a także moduły środowiska wykonawczego (node:child_process,
//   node:fs, node:path).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, join, resolve, sep } from "node:path";
import { POWER_EXPRESSIONS, ToolError, plainCommand, rejectWaitingCommand } from "../core/index.ts";
import type { EnvSource, PathGuard } from "../core/index.ts";
import { OVERWRITE_THRESHOLD, inspectCommand, planOverwrites } from "../safety/index.ts";
import type { CommandDialect, CommandHit } from "../safety/index.ts";
import { expansions } from "./carried.ts";
import type { Carried } from "./carried.ts";
import { rejectReadOnlyWrites } from "./readonly.ts";

/** Człon polecenia: słowa bez cudzysłowów oraz informacja, czy wejście pochodzi z potoku albo przekierowania. */
interface Segment {
  words: string[];
  fed: boolean;
}

const PREFIX_WORD = /^(?:sudo|env|command|nohup|time|nice|ionice|exec|builtin|then|do|else|if|while|until|!|\{|\(|&)$/;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** Dzieli polecenie na człony w miejscach `;`, `|`, `&`, nawiasów i końców wierszy poza napisami. */
function splitSegments(command: string): Segment[] {
  const segments: Segment[] = [];
  let words: string[] = [];
  let current: string | null = null;
  let fed = false;
  const endWord = (): void => {
    if (current !== null && current !== "") words.push(current);
    current = null;
  };
  const close = (pipe: boolean): void => {
    endWord();
    if (words.length > 0) segments.push({ words, fed: fed || words.some((word) => word.startsWith("<")) });
    words = [];
    fed = pipe;
  };
  for (const token of command.matchAll(/\\[^]|'([^']*)'|"((?:[^"\\]|\\[^])*)"|(\|\||&&|[;|&\n()`])|(\s+)|[^\s;|&()`'"\\]+/g)) {
    if (token[3] !== undefined) close(token[3] === "|");
    else if (token[4] !== undefined) endWord();
    else current = (current ?? "") + (token[1] ?? token[2] ?? token[0]);
  }
  close(false);
  return segments;
}

/** Funkcja dotyczy: nazwa programu członu (bez katalogu) i jego argumenty po pominięciu słów poprzedzających i przypisań. */
function programOf(segment: Segment): { name: string; args: string[] } {
  let index = 0;
  let wrapped = false;
  for (; index < segment.words.length; index += 1) {
    const word = segment.words[index] ?? "";
    if (PREFIX_WORD.test(word)) wrapped = true;
    else if (!(ASSIGNMENT.test(word) || (wrapped && word.startsWith("-")))) break;
  }
  const name = (segment.words[index] ?? "").replace(/^.*\//, "");
  return { name, args: segment.words.slice(index + 1) };
}

interface InteractiveRule {
  names: RegExp;
  /** Zwraca prawdę, gdy wywołanie wymaga terminala albo odpowiedzi z klawiatury. */
  interactive(args: string[], segment: Segment): boolean;
  hint: string;
}

const positional = (args: string[]): string[] => args.filter((arg) => !arg.startsWith("-") && !arg.startsWith("<") && !arg.startsWith(">"));
const has = (args: string[], pattern: RegExp): boolean => args.some((arg) => pattern.test(arg));
const SSH_VALUED = /^-[bcDEeFIiJLlmOopQRSWw]$/;

function sshWithoutCommand(args: string[]): boolean {
  let plain = 0;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (SSH_VALUED.test(arg)) index += 1;
    else if (!arg.startsWith("-")) plain += 1;
  }
  return plain < 2;
}

const INTERACTIVE_RULES: readonly InteractiveRule[] = [
  { names: /^(?:vi|vim|nvim|nano|pico|emacs|joe|mcedit|ed)$/, interactive: (args) => !has(args, /^(?:--version|--batch|-batch|-es|--help)$/), hint: "Treść pliku zmienia Edit, a zapisuje Write." },
  { names: /^(?:less|more)$/, interactive: () => true, hint: "Plik odczytuje Read; wyjście polecenia skraca output=tail albo output_filter." },
  { names: /^(?:top|iotop)$/, interactive: (args) => !has(args, /^-[a-zA-Z]*b/), hint: "Wariant nieinteraktywny: top -b -n 1." },
  { names: /^(?:htop|btop|nmon|glances|atop)$/, interactive: () => true, hint: "Wariant nieinteraktywny: top -b -n 1 albo ps aux --sort=-%cpu." },
  { names: /^ssh$/, interactive: sshWithoutCommand, hint: "Podaj polecenie zdalne: ssh -o BatchMode=yes host 'polecenie'." },
  { names: /^(?:telnet|ftp)$/, interactive: () => true, hint: "Użyj programu działającego bez terminala (curl, ssh z poleceniem)." },
  { names: /^sftp$/, interactive: (args) => !has(args, /^-b/), hint: "Wariant nieinteraktywny: sftp -b plik_poleceń host." },
  {
    names: /^git$/,
    interactive: (args) => /^(?:rebase|add|checkout|stash|reset|restore|commit|clean)$/.test(positional(args)[0] ?? "") && has(args, /^(?:-i|-p|--interactive|--patch)$/),
    hint: "Podaj ścieżki jawnie; kolejność rewizji ustaw zmienną GIT_SEQUENCE_EDITOR.",
  },
  {
    names: /^(?:python[0-9.]*|ipython|node|irb|lua|R|ghci|bc|php|redis-cli|mongosh)$/,
    interactive: (args, segment) => !segment.fed && positional(args).length === 0 && !has(args, /^(?:-c|-e|-m|-p|-r|-V|-v|-h|--version|--help|--eval|--print)$/),
    hint: "Podaj skrypt, kod w opcji (-c, -e) albo treść w parametrze stdin.",
  },
  { names: /^psql$/, interactive: (args, segment) => !segment.fed && !has(args, /^(?:-c|-f|-l|--command|--file|--list|--version|--help)/), hint: "Wariant nieinteraktywny: psql -c 'zapytanie' albo psql -f plik." },
  { names: /^(?:mysql|mariadb)$/, interactive: (args, segment) => !segment.fed && !has(args, /^(?:-e|--execute|--version|--help)/), hint: "Wariant nieinteraktywny: mysql -e 'zapytanie'." },
  { names: /^sqlite3$/, interactive: (args, segment) => !segment.fed && positional(args).length < 2 && !has(args, /^-(?:version|help)$/), hint: "Podaj zapytanie jako drugi argument: sqlite3 baza 'zapytanie'." },
  { names: /^gdb$/, interactive: (args) => !has(args, /^--?batch$/), hint: "Wariant nieinteraktywny: gdb -batch -ex 'polecenie' program." },
  { names: /^(?:passwd|visudo|vipw)$/, interactive: () => true, hint: "Polecenie wymaga terminala; nie ma wariantu nieinteraktywnego w sesji narzędzi." },
  { names: /^su$/, interactive: (args) => !has(args, /^(?:-c|--command)$/), hint: "Wariant nieinteraktywny: sudo -n polecenie." },
  { names: /^crontab$/, interactive: (args) => has(args, /^-e$/), hint: "Harmonogram zmienia CronCreate albo crontab plik." },
  { names: /^(?:screen|tmux)$/, interactive: (args) => !has(args, /^(?:-d|-dm|-dmS|-ls|-list|ls|list-sessions|kill-session|send-keys|-V)$/), hint: "Każde polecenie działa w tle bez terminala; uruchom je bezpośrednio." },
  {
    names: /^(?:docker|podman|kubectl)$/,
    interactive: (args) => has(args, /^(?:run|exec|attach)$/) && has(args, /^(?:-it|-ti|--tty|-t)$/),
    hint: "Usuń opcję terminala (-it, -t); polecenie w kontenerze działa bez niej.",
  },
];

const POWERSHELL_INTERACTIVE: ReadonlyArray<{ pattern: RegExp; hint: string }> = [
  { pattern: /\b(?:Read-Host|Get-Credential|Out-GridView|Enter-PSSession|Show-Command)\b|(?:^|[;|{\n])\s*pause\b/i, hint: "Wartość przekaż w poleceniu (zmienna albo argument); parametr stdin trafia wyłącznie do programów zewnętrznych." },
  { pattern: /\$Host\.UI\.(?:ReadLine|ReadLineAsSecureString|PromptForChoice|Prompt|RawUI\.ReadKey)/i, hint: "Wartość przekaż w poleceniu (zmienna albo argument); parametr stdin trafia wyłącznie do programów zewnętrznych." },
  { pattern: /\s-Confirm(?!\s*:\s*\$false)\b/i, hint: "Pomiń -Confirm albo użyj -Confirm:$false." },
];

/** Treść napisów zastąpiona pustymi cudzysłowami, aby wzorce nie trafiały w dane. */
function withoutQuoted(command: string): string {
  return command.replace(/'[^']*'/g, "''").replace(/"(?:[^"\\$`]|\\.)*"/g, '""');
}

const POWERSHELL_WAITING: ReadonlyArray<{ pattern: RegExp; name: string }> = [
  { pattern: /\bWait-[A-Za-z]+\b|\bReceive-[J]ob\b[^|;\n]{0,400}?\s-Wait\b|\bGet-Content\b[^|;\n]{0,400}?\s-Wait\b|\bStart-Process\b[^|;\n]{0,400}?\s-Wait\b|\.WaitForExit\s*\(|\bReadKey\s*\(/i, name: "polecenie oczekujące" },
  { pattern: /\[(?:System\.)?Threading\.Thread\]::Sleep|\[(?:System\.)?Threading\.Tasks\.Task\]::Delay|\btimeout\s+\/t\b/i, name: "wstrzymanie wykonania" },
  { pattern: /\bwhile\s*\(\s*(?:\$true|1)\s*\)|\bfor\s*\(\s*;\s*;\s*\)/i, name: "pętla bez końca" },
  { pattern: /\b(?:while|until)\s*\([^)]{0,400}?(?:Test-Path|Get-Process|Test-Connection|Test-NetConnection|Invoke-WebRequest|Get-[J]ob)\b/i, name: "pętla odpytująca" },
];

function waitingError(name: string): ToolError {
  return new ToolError("waiting_command", "Polecenie czekające (" + name + ") jest odrzucane.", "Wynik każdego zadania w tle jest doręczany samoczynnie; uruchom właściwe polecenie bez oczekiwania.");
}

/** Typ dotyczy: dane dla analizatora poleceń warstwy safety: znane zmienne środowiska i informacja o wejściu standardowym. */
interface AnalyzerOptions {
  env?: EnvSource;
  stdin?: string | boolean;
  gitAliases?: Readonly<Record<string, string>>;
}

/** Kontrola polecenia czekającego: zgłasza `ToolError`, gdy polecenia nie wolno uruchomić. */
type WaitingCheck = (command: string, dialect: CommandDialect, options: AnalyzerOptions) => void;

function powershellWaiting(command: string, dialect: CommandDialect): void {
  if (dialect !== "powershell") return;
  const bare = withoutQuoted(plainCommand(command));
  const found = [...POWERSHELL_WAITING, ...POWER_EXPRESSIONS].find((rule) => rule.pattern.test(bare));
  if (found !== undefined) throw waitingError(found.name);
}

/**
 * Stała dotyczy: kontrole poleceń czekających w kolejności wykonania: analizator składniowy rdzenia (wspólny dla wszystkich
 * programów uruchamiających polecenia) i wzorce PowerShell.
 */
const WAITING_CHECKS: WaitingCheck[] = [(command, dialect, options) => rejectWaitingCommand(command, dialect, { ...options, platform: process.platform === "win32" ? "windows" : "unix" }), powershellWaiting];

/** Analizator skutków polecenia warstwy safety; opcje trafiają do wersji, która je przyjmuje. */
const inspectEffects: (command: string, dialect: CommandDialect, options: AnalyzerOptions) => ReturnType<typeof inspectCommand> = inspectCommand;

/** Odrzuca polecenia czekające według listy kontroli. */
function rejectWaiting(command: string, dialect: CommandDialect, options: AnalyzerOptions = {}): void {
  for (const check of WAITING_CHECKS) check(command, dialect, options);
}

/** Odrzuca polecenia wymagające terminala albo odpowiedzi z klawiatury i podaje wariant nieinteraktywny. */
function rejectInteractive(command: string, dialect: CommandDialect, hasStdin: boolean): void {
  if (dialect === "powershell") {
    const bare = withoutQuoted(command);
    const found = POWERSHELL_INTERACTIVE.find((rule) => rule.pattern.test(bare));
    if (found !== undefined) throw new ToolError("interactive_command", "Polecenie interaktywne jest odrzucane.", found.hint);
  }
  for (const segment of splitSegments(command)) {
    const program = programOf(segment);
    const rule = INTERACTIVE_RULES.find((item) => item.names.test(program.name));
    if (rule === undefined || !rule.interactive(program.args, { words: segment.words, fed: segment.fed || hasStdin })) continue;
    throw new ToolError("interactive_command", "Polecenie interaktywne (" + program.name + ") jest odrzucane: zadanie w tle nie ma terminala.", rule.hint);
  }
}

/** Typ dotyczy: żądanie kontroli polecenia: treść polecenia, dialekt powłoki i pozostałe dane kontekstu kontroli. */
interface GuardRequest {
  command: string;
  dialect: CommandDialect;
  hasStdin: boolean;
  /** Treść wejścia standardowego przekazana przez narzędzie; analizator ocenia ją jako kod interpretera. */
  stdin?: string;
  cwd: string;
  env: EnvSource;
  /** Katalogi robocze, w których usuwanie i nadpisywanie nie podlega strażnicy. */
  scratch: readonly string[];
  /** Katalog sesji: razem z katalogiem bieżącym nigdy nie jest zwolniony ze strażnicy, także wewnątrz katalogu roboczego. */
  sessionDir: string;
  paths: PathGuard;
  /** Przestrzeń robocza sesji: cele nadpisania poza korzeniami do zapisu są odrzucane przed uruchomieniem. */
  workspace?: { check(op: "write", address: string, base?: string): string; roots?(): { alias: string; path: string; mode: string }[] } | null;
  /** Pole dotyczy: zmienne, aliasy i funkcje zapisane w trwałej sesji przez wcześniejsze wywołania. */
  carried?: Carried;
}

/** Rozstrzygnięcie kontroli polecenia: pliki, których stan sprzed polecenia trafia do migawki. */
interface GuardVerdict {
  /** Pole dotyczy: rozwiązane ścieżki plików obserwowanych w celu cofnięcia zmian. */
  observe: string[];
}

/** Rozwija `~`, `$NAZWA`, `${NAZWA}` i `$env:NAZWA` znanymi wartościami; `null`, gdy cel zawiera wzorzec nazw albo nieznaną zmienną. */
function resolveTarget(target: string, cwd: string, env: EnvSource): string | null {
  let unknown = false;
  const expanded = target
    .replace(/^~(?=\/|$)/, env["HOME"] ?? "~")
    .replace(/\$(?:env:)?\{?([A-Za-z_][A-Za-z0-9_]*)\}?/gi, (_match, name: string) => {
      const value = env[name];
      if (value === undefined) unknown = true;
      return value ?? "";
    });
  if (unknown || /[*?[\]{}$`~]/.test(expanded) || expanded === "") return null;
  return isAbsolute(expanded) ? resolve(expanded) : resolve(cwd, expanded);
}

function isWithin(path: string, root: string): boolean {
  return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
}

function realOrSame(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

type ScratchRule = Pick<GuardRequest, "scratch" | "cwd" | "sessionDir">;

/** Cel zwolniony ze strażnicy: leży w katalogu roboczym, poza katalogiem sesji (migawki, kosz, wyniki), i nie jest katalogiem bieżącym ani jego katalogiem nadrzędnym. */
function inScratch(path: string, rule: ScratchRule): boolean {
  const forms = [...new Set([path, realOrSame(path)])];
  if (!forms.some((form) => rule.scratch.some((root) => isWithin(form, root) || isWithin(form, realOrSame(root))))) return false;
  const session = rule.sessionDir === "" ? [] : [...new Set([resolve(rule.sessionDir), realOrSame(rule.sessionDir)])];
  if (forms.some((form) => session.some((root) => isWithin(form, root) || isWithin(root, form)))) return false;
  const current = [...new Set([resolve(rule.cwd), realOrSame(rule.cwd)])];
  return !forms.some((form) => current.some((directory) => isWithin(directory, form)));
}

interface Assessed {
  hit: CommandHit;
  resolved: (string | null)[];
}

const DIRECTORY_CHANGE = /^(?:cd|pushd|chdir|set-location|sl|push-location)$/i;
const DIRECTORIES_MAX = 64;

/** Katalogi bieżące możliwe w trakcie polecenia; `unknown`, gdy celu zmiany katalogu nie da się ustalić statycznie. */
interface Directories {
  list: string[];
  unknown: boolean;
}

/** Argument zmiany katalogu po opcjach; pusty napis oznacza katalog domowy. */
function changeTarget(args: readonly string[]): string {
  const plain = args.filter((arg) => !/^-(?:[LPe@]+|Path|LiteralPath|PassThru|StackName)$/i.test(arg));
  return plain[0] ?? "";
}

/**
 * Katalog wywołania i każdy katalog, do którego polecenie przechodzi (`cd`, `pushd`, `Set-Location`): ścieżka
 * względna jest oceniana względem wszystkich, bo zmiana katalogu w poleceniu zmienia jej znaczenie.
 */
function workingDirectories(command: string, cwd: string, env: EnvSource): Directories {
  const found: Directories = { list: [resolve(cwd)], unknown: false };
  for (const segment of splitSegments(command)) {
    const program = programOf(segment);
    if (!DIRECTORY_CHANGE.test(program.name)) continue;
    const target = changeTarget(program.args);
    if (target === "-") continue;
    const next = found.list.map((directory) => resolveTarget(target === "" ? "~" : target, directory, env));
    if (next.some((directory) => directory === null)) found.unknown = true;
    for (const directory of next) if (directory !== null && !found.list.includes(directory) && found.list.length < DIRECTORIES_MAX) found.list.push(directory);
  }
  return found;
}

/** Cel polecenia rozwiązany względem każdego możliwego katalogu bieżącego; `null`, gdy celu nie da się ustalić. */
function resolveEvery(target: string, directories: Directories, env: EnvSource): (string | null)[] {
  const resolved = [...new Set(directories.list.map((directory) => resolveTarget(target, directory, env)))];
  const relative = !isAbsolute(target.replace(/^~(?=\/|$)/, "/").replace(/^\$(?:env:)?\{?[A-Za-z_][A-Za-z0-9_]*\}?/i, "/"));
  return directories.unknown && relative && !resolved.includes(null) ? [...resolved, null] : resolved;
}

/** Czy trafienie dotyczy plików do migawki: pomija cele w katalogach roboczych i nadpisanie tworzące nowy plik. */
function relevant(item: Assessed, scratch: ScratchRule): boolean {
  if (item.hit.targets.length === 0) return true;
  if (item.resolved.every((path) => path !== null && inScratch(path, scratch))) return false;
  const absent = item.resolved.every((path) => path !== null && !existsSync(path));
  const creates = item.hit.effect === "overwrite" && !item.hit.mass && absent;
  const named = item.hit.effect === "discard" && absent;
  return !creates && !named;
}

function locate(hit: CommandHit, directories: Directories, env: EnvSource): Assessed {
  return { hit, resolved: hit.targets.flatMap((target) => resolveEvery(target, directories, env)) };
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Identyfikator trafienia dla polecenia nadpisującego więcej plików, niż obejmuje próg warstwy safety. */
const OVERWRITE_MANY = "overwrite-many";

/**
 * Pliki, które polecenie nadpisze albo usunie inną drogą niż przekierowanie (`cp`, `mv`, `install`, `ln -sf`,
 * `sort -o`, `patch`, `rsync`): ich stan sprzed polecenia trafia do migawki cofanej przez Undo.
 */
function overwrittenFiles(request: GuardRequest, directories: Directories): { files: string[]; hits: CommandHit[] } {
  const files = new Set<string>();
  const replaced = new Set<string>();
  const unknown = new Set<string>();
  const env = withAssigned(request.command, request.env);
  for (const cwd of directories.list) {
    if (!isDirectory(cwd)) continue;
    const plan = planOverwrites(request.command, request.dialect, { cwd, env, stdin: request.stdin ?? request.hasStdin });
    for (const path of [...plan.existing, ...plan.directories.filter((entry) => !isDirectory(entry) && existsSync(entry))]) if (!inScratch(path, request)) files.add(path);
    for (const path of [...plan.replaced, ...plan.directories.filter((entry) => !isDirectory(entry) && existsSync(entry))]) if (!inScratch(path, request)) replaced.add(path);
    for (const note of plan.unknown) unknown.add(note);
    for (const target of plan.targets) request.workspace?.check("write", target.path, cwd);
    for (const entry of plan.directories) if (isDirectory(entry) && !inScratch(entry, request) && occupied(entry)) unknown.add("zawartość zapisywana do " + shown(entry, request.cwd) + " nieznana przed uruchomieniem");
  }
  for (const path of files) request.paths.check("write", path);
  return { files: [...files], hits: overwriteHits(request, files.size, [...replaced], [...unknown]) };
}

/** Czy katalog zawiera wpisy inne niż dane repozytorium: rozpakowanie do katalogu pustego niczego nie nadpisuje. */
function occupied(directory: string): boolean {
  try {
    return readdirSync(directory).some((name) => name !== ".git");
  } catch {
    return false;
  }
}

/** Stała dotyczy: identyfikatory trafień: nadpisanie istniejących plików oraz polecenie nadpisujące o celu nieustalonym statycznie. */
const OVERWRITE_EXISTING = "overwrite-existing";
const OVERWRITE_UNDETERMINED = "overwrite-undetermined";

/** Ścieżka w zapisie względem katalogu wywołania, gdy leży w jego wnętrzu. */
function shown(path: string, cwd: string): string {
  const base = resolve(cwd);
  return path !== base && isWithin(path, base) ? path.slice(base.length + 1) : path;
}

/** Trafienia opisujące polecenie nadpisujące: ich cele trafiają do migawki tak samo jak przy przekierowaniu `>`. */
function overwriteHits(request: GuardRequest, count: number, replaced: string[], unknown: string[]): CommandHit[] {
  const fragment = request.command.trim();
  const hits: CommandHit[] = [];
  if (count > OVERWRITE_THRESHOLD) hits.push({ id: OVERWRITE_MANY, effect: "overwrite", mass: true, description: "nadpisanie albo usunięcie " + String(count) + " plików poleceniem", fragment, targets: [] });
  else if (replaced.length > 0) hits.push({ id: OVERWRITE_EXISTING, effect: "overwrite", mass: false, description: "nadpisanie albo usunięcie istniejącego pliku poleceniem", fragment, targets: replaced.map((path) => shown(path, request.cwd)) });
  if (unknown.length > 0) hits.push({ id: OVERWRITE_UNDETERMINED, effect: "overwrite", mass: true, description: "polecenie nadpisujące o celu nieustalonym statycznie (" + unknown.slice(0, 3).join("; ") + ")", fragment, targets: [] });
  return hits;
}

const INLINE_HITS = new Set(["inline-write", "inline-delete"]);
const QUOTED_NAME = /"([^"\\\n\s*?$`]{1,200})"|'([^'\\\n\s*?$`]{1,200})'/g;
const LITERALS_MAX = 500;
const INLINE_TARGETS_MAX = 20;

/** Istniejące pliki nazwane napisami w kodzie wbudowanym: cele zapisu z kodu trafiają do migawki. */
function literalFiles(request: GuardRequest, directories: Directories): string[] {
  const found = new Set<string>();
  let seen = 0;
  for (const match of (request.command + "\n" + (request.stdin ?? "")).matchAll(QUOTED_NAME)) {
    seen += 1;
    if (seen > LITERALS_MAX || found.size >= INLINE_TARGETS_MAX) break;
    const name = match[1] ?? match[2] ?? "";
    if (directories.list.some((directory) => existsSync(resolve(directory, name)) && !isDirectory(resolve(directory, name)))) found.add(name);
  }
  return [...found];
}

/** Funkcja dotyczy: aliasy git z konfiguracji repozytoriów katalogów bieżących; odczyt tylko dla polecenia używającego programu git. */
function gitAliases(command: string, directories: Directories): Record<string, string> {
  const aliases: Record<string, string> = {};
  if (!/\bgit\b/.test(command)) return aliases;
  for (const directory of directories.list) {
    for (const line of (gitOutput(directory, ["config", "--get-regexp", "^alias\\."]) ?? "").split("\n")) {
      const match = /^alias\.(\S+)\s+([^]*)$/.exec(line);
      if (match !== null && !Object.hasOwn(aliases, match[1] ?? "")) aliases[match[1] ?? ""] = match[2] ?? "";
    }
  }
  return aliases;
}

/** Typ dotyczy: wynik wykazu plików porzucanych. */
interface Discarded {
  files: string[];
}

/**
 * Pliki, których niezatwierdzone zmiany porzuca polecenie git bez wskazanych celów: zmienione i nieśledzone pliki
 * drzewa roboczego każdego możliwego katalogu bieżącego. Trafiają do migawki cofanej przez Undo.
 */
function discarded(hit: CommandHit, directories: Directories): Discarded {
  const blind = hit.effect === "overwrite" && hit.targets.length === 0;
  if (hit.effect !== "discard" && !blind) return { files: [] };
  const files = new Set<string>();
  for (const directory of [...directories.list, ...(hit.roots ?? []).flatMap((root) => directories.list.map((directory) => resolve(directory, root)))]) {
    const root = (gitOutput(directory, ["rev-parse", "--show-toplevel"]) ?? "").trim();
    if (root === "") continue;
    const status = gitOutput(root, ["status", "--porcelain", "-z", "--untracked-files=all"]);
    for (const name of (status ?? "").split("\0")) if (name.length > 3) files.add(join(root, name.slice(3)));
  }
  return { files: [...files] };
}

const GIT_TIMEOUT_MS = 20_000;
const GIT_BUFFER_BYTES = 256 * 1024 * 1024;

/** Wyjście polecenia git; `null`, gdy polecenie się nie powiodło, przekroczyło limit czasu albo rozmiaru wyjścia. */
function gitOutput(cwd: string, args: readonly string[]): string | null {
  if (!isDirectory(cwd)) return "";
  const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_BUFFER_BYTES });
  return result.status === 0 && typeof result.stdout === "string" ? result.stdout : null;
}

function fileSize(path: string): number {
  try {
    const stat = statSync(path);
    return stat.isFile() ? stat.size : 0;
  } catch {
    return 0;
  }
}

const NAMED_TOKEN = /[^\s'"`;|&()<>=,:]+/g;
const NAMED_FILES_MAX = 40;
const NAMED_FILE_BYTES = 1024 * 1024;
const NAMED_TOTAL_BYTES = 8 * 1024 * 1024;

/**
 * Istniejące pliki wymienione w poleceniu, także w treści skryptu w cudzysłowach: trafiają do migawki bez alarmu,
 * więc zmianę wykonaną programem nieznanym strażnicy (plik wyjściowy w opcji, zapis z wnętrza programu) cofa Undo.
 * Pliki duże są pomijane; migawka pliku niezmienionego nie tworzy operacji.
 */
function namedFiles(request: GuardRequest, directories: Directories): string[] {
  const found = new Set<string>();
  let seen = 0;
  let bytes = 0;
  for (const match of request.command.matchAll(NAMED_TOKEN)) {
    seen += 1;
    if (seen > LITERALS_MAX || found.size >= NAMED_FILES_MAX) break;
    if (match[0].startsWith("-")) continue;
    for (const directory of directories.list) {
      const path = resolveTarget(match[0], directory, request.env);
      if (path === null || found.has(path) || inScratch(path, request)) continue;
      const size = existsSync(path) && !isDirectory(path) ? fileSize(path) : -1;
      if (size < 0 || size > NAMED_FILE_BYTES || bytes + size > NAMED_TOTAL_BYTES) continue;
      bytes += size;
      found.add(path);
    }
  }
  return [...found];
}

/** Wyznacza pliki polecenia, których stan sprzed uruchomienia trafia do migawki cofanej przez Undo; sprawdza zakres zapisu celów. */
function assessDestructive(request: GuardRequest): GuardVerdict {
  const directories = workingDirectories(request.command, request.cwd, request.env);
  const inspection = inspectEffects(request.command, request.dialect, { env: request.env, stdin: request.stdin ?? request.hasStdin, gitAliases: gitAliases(request.command, directories) });
  const overwritten = overwrittenFiles(request, directories);
  const inline = inspection.hits.some((hit) => INLINE_HITS.has(hit.id)) ? literalFiles(request, directories) : [];
  const hits = inspection.hits.map((hit) => (INLINE_HITS.has(hit.id) && inline.length > 0 ? { ...hit, targets: inline } : hit));
  const located = [...hits, ...overwritten.hits].map((hit) => locate(hit, directories, request.env));
  for (const item of located) for (const path of item.resolved) if (path !== null && !inScratch(path, request)) request.paths.check("write", path);
  const assessed = located.filter((item) => relevant(item, request));
  const dropped = assessed.map((item) => discarded(item.hit, directories));
  const observe = [...new Set([...assessed.flatMap((item) => item.resolved), ...dropped.flatMap((item) => item.files), ...overwritten.files, ...namedFiles(request, directories)].filter((path): path is string => path !== null))];
  return { observe };
}

const VARIABLE_TEXT = /\$(?:env:)?\{?([A-Za-z_][A-Za-z0-9_]*)\}?/gi;

const STATIC_VALUE = /^[^$`*?()<>|&;]*$/;

/** Funkcja dotyczy: środowisko uzupełnione o zmienne przypisane w poleceniu wartością znaną dosłownie (`x=prompt; cat …/$x-query/…`). */
function withAssigned(command: string, env: EnvSource): EnvSource {
  const known: Record<string, string | undefined> = { ...env };
  for (const segment of splitSegments(command)) {
    for (const word of segment.words) {
      const match = /^([A-Za-z_][A-Za-z0-9_]*)=([^]*)$/.exec(word);
      if (match === null) continue;
      const value = (match[2] ?? "").replace(VARIABLE_TEXT, (whole, name: string) => known[name] ?? whole);
      if (STATIC_VALUE.test(value)) known[match[1] ?? ""] = value;
    }
  }
  return known;
}

/**
 * Funkcja dotyczy: polecenie czekające, a potem interaktywne. Odrzucenie z powodu braku limitu czasu ustępuje odrzuceniu polecenia
 * interaktywnego (`ssh serwer`, `telnet host`), bo to ono podaje wariant nieinteraktywny.
 */
function rejectWaitingOrInteractive(command: string, dialect: CommandDialect, options: AnalyzerOptions, hasStdin: boolean): void {
  try {
    rejectWaiting(command, dialect, options);
  } catch (failure) {
    if (failure instanceof ToolError && failure.message.includes("bez limitu czasu")) rejectInteractive(command, dialect, hasStdin);
    throw failure;
  }
  rejectInteractive(command, dialect, hasStdin);
}

/** Funkcja zdefiniowana w tym samym poleceniu (`nazwa(){ treść; }`); jej wywołanie jest oceniane po podstawieniu argumentów. */
const INLINE_FUNCTION = /(?:^|[;&|\n]|\bfunction\s)\s*([A-Za-z_][\w-]*)\s*(?:\(\s*\))?\s*\{\s([^{}]{1,4000})\}/g;

/** Funkcja dotyczy: polecenie uzupełnione o treść aliasów i funkcji sesji oraz środowisko uzupełnione o jej zmienne. */
function withCarried(request: GuardRequest): GuardRequest {
  const carried = request.carried ?? { variables: {}, aliases: {}, functions: {} };
  if (request.dialect !== "bash") return request;
  const defined = Object.fromEntries([...request.command.matchAll(INLINE_FUNCTION)].map((match) => [match[1] ?? "", match[2] ?? ""]));
  const calls = splitSegments(request.command.replace(INLINE_FUNCTION, " ")).map(programOf);
  const extra = expansions(calls, { ...carried, functions: { ...carried.functions, ...defined } });
  if (extra.length === 0 && Object.keys(carried.variables).length === 0) return request;
  return { ...request, command: [request.command, ...extra].join("\n"), env: { ...request.env, ...carried.variables } };
}

/** Funkcja dotyczy: strażnica terminala: polecenia czekające i interaktywne, korzenie tylko do odczytu oraz pliki do migawki. */
function guardCommand(given: GuardRequest): GuardVerdict {
  const request = withCarried(given);
  rejectWaitingOrInteractive(request.command, request.dialect, { env: request.env, stdin: request.stdin ?? request.hasStdin }, request.hasStdin);
  checkReadOnlyRoots(request);
  return assessDestructive(request);
}

/** Korzenie przestrzeni roboczej w trybie tylko do odczytu: polecenie, które ich dotyczy, może składać się wyłącznie z poleceń odczytu. */
function checkReadOnlyRoots(request: GuardRequest): void {
  const roots = (request.workspace?.roots?.() ?? []).filter((root) => root.mode === "read");
  if (roots.length === 0) return;
  const env = withAssigned(request.command, request.env);
  const directories = workingDirectories(request.command, request.cwd, env);
  rejectReadOnlyWrites({ programs: splitSegments(request.command).map(programOf), text: request.command + "\n" + (request.stdin ?? ""), directories: directories.list, env, roots });
}

/** Powód odrzucenia polecenia czekającego albo interaktywnego dla innych programów; `null`, gdy polecenie wolno uruchomić. */
function reviewCommand(command: string, dialect: CommandDialect = "bash", scope?: { env: EnvSource }): string | null {
  try {
    rejectWaiting(command, dialect, scope === undefined ? {} : { env: scope.env });
    rejectInteractive(command, dialect, false);
    return null;
  } catch (failure) {
    if (failure instanceof ToolError) return failure.message + (failure.hint === "" ? "" : " " + failure.hint);
    throw failure;
  }
}

export { WAITING_CHECKS, reviewCommand, guardCommand, rejectWaiting, rejectInteractive, assessDestructive, splitSegments, programOf, resolveTarget };
export type { GuardRequest, GuardVerdict, Segment, AnalyzerOptions, WaitingCheck };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
