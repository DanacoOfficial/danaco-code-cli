// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: guard (program Danaco Terminal w sektorze narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł stanowi strażnicę poleceń terminala; odrzuca polecenia czekające,
//   interaktywne oraz obejmujące konsolę Operatora, egzekwuje korzenie tylko do odczytu, nie dopuszcza
//   sięgnięcia do ścieżek chronionych i ocenia skutki polecenia dla plików, wstrzymując zmianę albo
//   usunięcie plików do potwierdzenia.
// Zależności: wyrażenia i funkcje strażnicy wspólnej (POWER_EXPRESSIONS, ToolError, foldCode,
//   plainCommand, rejectOperatorConsole, rejectWaitingCommand) oraz typy EnvSource, GuardRules
//   i PathGuard z modułu wspólnego narzędzi natywnych, moduł safety, moduły carried, reach, readonly
//   i settings programu Danaco Terminal, a także moduły środowiska wykonawczego (node:child_process,
//   node:fs, node:path).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, join, resolve, sep } from "node:path";
import { POWER_EXPRESSIONS, ToolError, foldCode, plainCommand, rejectOperatorConsole, rejectWaitingCommand } from "../core/index.ts";
import type { EnvSource, GuardRules, PathGuard } from "../core/index.ts";
import { OVERWRITE_THRESHOLD, commandAlarm, inspectCommand, planOverwrites } from "../safety/index.ts";
import type { CommandDialect, CommandEffect, CommandHit } from "../safety/index.ts";
import { expansions } from "./carried.ts";
import type { Carried } from "./carried.ts";
import { NameMatcher, protectedInTree, protectedMatch, protectedToken } from "./reach.ts";
import { rejectReadOnlyWrites } from "./readonly.ts";
import type { DestructivePolicy } from "./settings.ts";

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

/** Nazwa programu członu (bez katalogu) i jego argumenty po pominięciu słów poprzedzających i przypisań. */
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

/** Dane dla analizatora poleceń warstwy safety: znane zmienne środowiska i informacja o wejściu standardowym. */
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
 * Kontrole poleceń czekających w kolejności wykonania: analizator składniowy rdzenia (wspólny dla wszystkich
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

/** Wskazanie narzędzia dla skutku nieznanego tej wersji programu (nowy skutek analizatora warstwy safety). */
const DEFAULT_HINT = "Zmianę plików wykonują Edit, Write i Delete; cofnięcie przez Undo.";

const TOOL_HINT: Record<CommandEffect, string> = {
  edit: "Zmianę treści wielu plików wykonuje Edit (zamiana masowa z podglądem).",
  delete: "Pliki i katalogi usuwa Delete (kosz sesji, cofnięcie przez Undo).",
  overwrite: "Plik zapisuje Write, a zmienia Edit.",
  discard: "Zmiany cofa Undo; stan repozytorium zmieniają narzędzia rodziny Git.",
};

/**
 * Dobiera wskazanie narzędzia właściwego dla danego skutku polecenia; skutek nieznany tej wersji
 * otrzymuje wskazanie domyślne.
 *
 * @param effect Nazwa skutku polecenia rozpoznanego przez analizator warstwy safety.
 * @returns Zdanie wskazujące narzędzie właściwe dla danego skutku.
 */
function hintOf(effect: string): string {
  return (TOOL_HINT as Record<string, string | undefined>)[effect] ?? DEFAULT_HINT;
}

/** Skutki odrzucane przy polityce `reject`; pozostałe, także nieznane tej wersji, wstrzymuje alarm do potwierdzenia w `intended`. */
const REJECTED_EFFECTS: ReadonlySet<string> = new Set(["edit", "delete"]);

/** Żądanie kontroli polecenia: treść polecenia, dialekt powłoki i pozostałe dane kontekstu kontroli. */
interface GuardRequest {
  command: string;
  dialect: CommandDialect;
  hasStdin: boolean;
  /** Treść wejścia standardowego przekazana przez narzędzie; analizator ocenia ją jako kod interpretera. */
  stdin?: string;
  intended: readonly string[];
  cwd: string;
  env: EnvSource;
  policy: DestructivePolicy;
  /** Katalogi robocze, w których usuwanie i nadpisywanie nie podlega strażnicy. */
  scratch: readonly string[];
  /** Katalog sesji: razem z katalogiem bieżącym nigdy nie jest zwolniony ze strażnicy, także wewnątrz katalogu roboczego. */
  sessionDir: string;
  paths: PathGuard;
  /** Przestrzeń robocza sesji: cele nadpisania poza korzeniami do zapisu są odrzucane przed uruchomieniem. */
  workspace?: { check(op: "write", address: string, base?: string): string; roots?(): { alias: string; path: string; mode: string }[] } | null;
  /** Zmienne, aliasy i funkcje zapisane w trwałej sesji przez wcześniejsze wywołania. */
  carried?: Carried;
}

/** Rozstrzygnięcie kontroli polecenia: treść alarmu wstrzymującego polecenie albo brak alarmu oraz dane pomocnicze. */
interface GuardVerdict {
  /** Treść alarmu wstrzymującego polecenie albo `null`, gdy polecenie wolno uruchomić. */
  alarm: string | null;
  /** Rozwiązane ścieżki celów potwierdzonych, obserwowane w celu cofnięcia zmian. */
  observe: string[];
  /** Trafienia potwierdzone parametrem `intended`. */
  confirmed: CommandHit[];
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

/** Czy trafienie wymaga reakcji: pomija cele w katalogach roboczych i nadpisanie tworzące nowy plik. */
function relevant(item: Assessed, scratch: ScratchRule): boolean {
  if (item.hit.targets.length === 0) return true;
  if (item.resolved.every((path) => path !== null && inScratch(path, scratch))) return false;
  const absent = item.resolved.every((path) => path !== null && !existsSync(path));
  const creates = item.hit.effect === "overwrite" && !item.hit.mass && absent;
  const named = item.hit.effect === "discard" && absent;
  return !creates && !named;
}

const confirmKeys = (hit: CommandHit): string[] => (hit.targets.length > 0 ? hit.targets : [hit.id]);

function alarmText(hits: CommandHit[]): string {
  const targets = [...new Set(hits.flatMap((hit) => hit.targets))];
  const keys = [...new Set(hits.flatMap(confirmKeys))];
  const hints = [...new Set(hits.map((hit) => hintOf(hit.effect)))];
  return [
    commandAlarm({ hits, mass: hits.some((hit) => hit.mass), targets }),
    "Polecenie nie zostało uruchomione. " + hints.join(" "),
    "Kontynuacja wymaga powtórzenia wywołania z intended: " + JSON.stringify(keys) + ".",
  ].join("\n");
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

/** Identyfikator potwierdzenia dla polecenia nadpisującego więcej plików, niż obejmuje próg warstwy safety. */
const OVERWRITE_MANY = "overwrite-many";

/**
 * Pliki, które polecenie nadpisze albo usunie inną drogą niż przekierowanie (`cp`, `mv`, `install`, `ln -sf`,
 * `sort -o`, `patch`, `rsync`): ich stan sprzed polecenia trafia do migawki cofanej przez Undo. Liczba plików ponad
 * próg warstwy safety wstrzymuje polecenie do potwierdzenia.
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

/** Identyfikatory potwierdzenia: nadpisanie istniejących plików oraz polecenie nadpisujące o celu nieustalonym statycznie. */
const OVERWRITE_EXISTING = "overwrite-existing";
const OVERWRITE_UNDETERMINED = "overwrite-undetermined";

/** Ścieżka w zapisie względem katalogu wywołania, gdy leży w jego wnętrzu. */
function shown(path: string, cwd: string): string {
  const base = resolve(cwd);
  return path !== base && isWithin(path, base) ? path.slice(base.length + 1) : path;
}

/** Trafienia wstrzymujące polecenie nadpisujące do potwierdzenia: alarm poprzedza zapis tak samo jak przy przekierowaniu `>`. */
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

/** Istniejące pliki nazwane napisami w kodzie wbudowanym: cele zapisu z kodu trafiają do alarmu i do migawki. */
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

/** Aliasy git z konfiguracji repozytoriów katalogów bieżących; odczyt tylko dla polecenia używającego programu git. */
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

/** Wynik wykazu plików porzucanych: `failed`, gdy stanu repozytorium nie udało się odczytać. */
interface Discarded {
  files: string[];
  failed: boolean;
}

/**
 * Pliki, których niezatwierdzone zmiany porzuca polecenie git bez wskazanych celów: zmienione i nieśledzone pliki
 * drzewa roboczego każdego możliwego katalogu bieżącego. Trafiają do migawki cofanej przez Undo; wykaz jest pełny,
 * a jego rozmiar ponad limit migawki wstrzymuje polecenie alarmem.
 */
function discarded(hit: CommandHit, directories: Directories): Discarded {
  const blind = hit.effect === "overwrite" && hit.targets.length === 0;
  if (hit.effect !== "discard" && !blind) return { files: [], failed: false };
  const files = new Set<string>();
  let failed = false;
  for (const directory of [...directories.list, ...(hit.roots ?? []).flatMap((root) => directories.list.map((directory) => resolve(directory, root)))]) {
    const root = (gitOutput(directory, ["rev-parse", "--show-toplevel"]) ?? "").trim();
    if (root === "") continue;
    const status = gitOutput(root, ["status", "--porcelain", "-z", "--untracked-files=all"]);
    if (status === null) failed = true;
    for (const name of (status ?? "").split("\0")) if (name.length > 3) files.add(join(root, name.slice(3)));
  }
  return { files: [...files], failed };
}

const GIT_TIMEOUT_MS = 20_000;
const GIT_BUFFER_BYTES = 256 * 1024 * 1024;

/** Wyjście polecenia git; `null`, gdy polecenie się nie powiodło, przekroczyło limit czasu albo rozmiaru wyjścia. */
function gitOutput(cwd: string, args: readonly string[]): string | null {
  if (!isDirectory(cwd)) return "";
  const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_BUFFER_BYTES });
  return result.status === 0 && typeof result.stdout === "string" ? result.stdout : null;
}

/** Identyfikator potwierdzenia polecenia, którego skutków migawka nie obejmie w całości. */
const SNAPSHOT_INCOMPLETE = "snapshot-incomplete";
const OBSERVE_FILES_DEFAULT = 2000;
const OBSERVE_BYTES_DEFAULT = 64 * 1024 * 1024;

function fileSize(path: string): number {
  try {
    const stat = statSync(path);
    return stat.isFile() ? stat.size : 0;
  } catch {
    return 0;
  }
}

/**
 * Alarm przed porzuceniem zmian, których migawka nie obejmie: wykaz dłuższy niż limit liczby plików, treść większa
 * niż limit rozmiaru albo stan repozytorium nieodczytany. Bez alarmu polecenie zgłaszałoby migawkę, a część pracy
 * przepadałaby bez śladu.
 */
function snapshotGap(dropped: readonly Discarded[], env: EnvSource): string | null {
  const files = [...new Set(dropped.flatMap((item) => item.files))];
  const limitFiles = Number(env["DANACO_TOOLS_SAFETY_OBSERVE_MAX_FILES"] ?? OBSERVE_FILES_DEFAULT);
  const limitBytes = Number(env["DANACO_TOOLS_SAFETY_OBSERVE_MAX_BYTES"] ?? OBSERVE_BYTES_DEFAULT);
  const reasons: string[] = [];
  if (dropped.some((item) => item.failed)) reasons.push("stanu repozytorium nie udało się odczytać, więc wykaz porzucanych plików jest nieznany");
  if (files.length > limitFiles) reasons.push("porzucanych plików " + String(files.length) + ", limit migawki " + String(limitFiles));
  const bytes = files.length > limitFiles ? 0 : files.reduce((sum, path) => sum + fileSize(path), 0);
  if (bytes > limitBytes) reasons.push("rozmiar porzucanych plików " + String(bytes) + " B, limit migawki " + String(limitBytes) + " B");
  if (reasons.length === 0) return null;
  return [
    "ALARM: migawka nie obejmie wszystkich porzucanych zmian (" + reasons.join("; ") + ").",
    "Polecenie nie zostało uruchomione. Zmiany poza migawką przepadną bez możliwości cofnięcia przez Undo.",
    "Zabezpiecz pracę przed porzuceniem (GitCheckpoint create, git stash albo rewizja) lub zawęź polecenie do wskazanych plików.",
    "Kontynuacja bez pełnej migawki wymaga dodania do intended: " + JSON.stringify([SNAPSHOT_INCOMPLETE]) + ".",
  ].join("\n");
}

const NAMED_TOKEN = /[^\s'"`;|&()<>=,:]+/g;
const NAMED_FILES_MAX = 40;
const NAMED_FILE_BYTES = 1024 * 1024;
const NAMED_TOTAL_BYTES = 8 * 1024 * 1024;

/**
 * Istniejące pliki wymienione w poleceniu, także w treści skryptu w cudzysłowach: trafiają do migawki bez alarmu,
 * więc zmianę wykonaną programem nieznanym strażnicy (plik wyjściowy w opcji, zapis z wnętrza programu) cofa Undo.
 * Pliki duże i chronione są pomijane; migawka pliku niezmienionego nie tworzy operacji.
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
      if (path === null || found.has(path) || inScratch(path, request) || request.paths.isProtected(path)) continue;
      const size = existsSync(path) && !isDirectory(path) ? fileSize(path) : -1;
      if (size < 0 || size > NAMED_FILE_BYTES || bytes + size > NAMED_TOTAL_BYTES) continue;
      bytes += size;
      found.add(path);
    }
  }
  return [...found];
}

/** Ocenia skutki polecenia dla plików: odrzuca masową edycję i usuwanie, wstrzymuje nadpisanie do potwierdzenia. */
function assessDestructive(request: GuardRequest): GuardVerdict {
  const directories = workingDirectories(request.command, request.cwd, request.env);
  const inspection = inspectEffects(request.command, request.dialect, { env: request.env, stdin: request.stdin ?? request.hasStdin, gitAliases: gitAliases(request.command, directories) });
  const overwritten = overwrittenFiles(request, directories);
  const inline = inspection.hits.some((hit) => INLINE_HITS.has(hit.id)) ? literalFiles(request, directories) : [];
  const hits = inspection.hits.map((hit) => (INLINE_HITS.has(hit.id) && inline.length > 0 ? { ...hit, targets: inline } : hit));
  const located = [...hits, ...overwritten.hits].map((hit) => locate(hit, directories, request.env));
  for (const item of located) for (const path of item.resolved) if (path !== null && !inScratch(path, request)) request.paths.check("write", path);
  const assessed = located.filter((item) => relevant(item, request));
  const rejected = request.policy === "reject" ? assessed.find((item) => REJECTED_EFFECTS.has(item.hit.effect)) : undefined;
  if (rejected !== undefined) {
    throw new ToolError("destructive_command", "Polecenie odrzucone: " + rejected.hit.description + " — " + rejected.hit.fragment.slice(0, 120) + ".", hintOf(rejected.hit.effect));
  }
  const intended = new Set(request.intended);
  const pending = assessed.filter((item) => !confirmKeys(item.hit).every((key) => intended.has(key)));
  if (pending.length > 0) return { alarm: alarmText(pending.map((item) => item.hit)), observe: [], confirmed: [] };
  const dropped = assessed.map((item) => discarded(item.hit, directories));
  const gap = intended.has(SNAPSHOT_INCOMPLETE) ? null : snapshotGap(dropped, request.env);
  if (gap !== null) return { alarm: gap, observe: [], confirmed: [] };
  const observe = [...new Set([...assessed.flatMap((item) => item.resolved), ...dropped.flatMap((item) => item.files), ...overwritten.files, ...namedFiles(request, directories)].filter((path): path is string => path !== null))];
  return { alarm: null, observe, confirmed: assessed.map((item) => item.hit) };
}

const URL_TEXT = /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s'"`;|&()<>]*/g;
const PATH_TEXT = /(?:~|\$(?:env:)?\{?[A-Za-z_][A-Za-z0-9_]*\}?|\.{1,2})?(?:\/(?:[^\s'"`;|&()<>$\\,]|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?)+)+\/?/gi;
const WORD_PREFIX = /^(?:\d*[<>]{1,2}&?|-{1,2}[A-Za-z0-9_-]+[=:]|[A-Za-z_][A-Za-z0-9_]*=)/;

/** Napisy polecenia, które mogą być ścieżkami: słowa członów (bez przekierowania i nazwy opcji) oraz fragmenty z ukośnikiem w całej treści. */
function pathCandidates(command: string): string[] {
  const found = new Set<string>();
  for (const segment of splitSegments(command)) {
    for (const word of segment.words) {
      const bare = word.replace(WORD_PREFIX, "");
      if (bare !== "" && bare.search(URL_TEXT) === -1) found.add(bare);
    }
  }
  for (const match of command.replace(URL_TEXT, " ").matchAll(PATH_TEXT)) found.add(match[0]);
  return [...found];
}

type PathRequest = Pick<GuardRequest, "command" | "cwd" | "env" | "paths"> & { sessionDir?: string };

/**
 * Przepuszcza przez strażnicę ścieżek chronionych każdą ścieżkę wymienioną w poleceniu: argument, cel
 * przekierowania, wartość opcji i ścieżkę w kodzie wbudowanym. Ścieżka chroniona kończy się `ERR protected_path`.
 */
function checkCommandPaths(given: PathRequest): void {
  const request: PathRequest = { ...given, env: withAssigned(given.command, given.env) };
  const directories = workingDirectories(request.command, request.cwd, request.env);
  const scope: PathScope = { request, directories, links: createdLinks(request.command, directories, request.env), roots: rulesOf(request.paths).roots };
  const forms = commandForms(request.command);
  for (const candidate of new Set(forms.flatMap(pathCandidates))) checkCandidate(candidate, scope);
  const matcher = new NameMatcher(rulesOf(request.paths));
  const named = protectedToken(forms.map((form) => form.replace(URL_TEXT, " ")), directories.list, request.paths, matcher);
  if (named !== null) request.paths.check("read", named);
  checkDeepReads(scope, matcher);
  checkReserved(scope);
  checkComposed(scope);
  checkDerived(scope);
}

/** Polecenie dosłowne oraz bez ukośników odwrotnych: łączenie wierszy i znak ucieczki w nazwie (`.e\\⏎v`, `prompt-\\query`) nie ukrywają ścieżki. */
function commandForms(command: string): string[] {
  const joined = command.replace(/\\\n/g, "");
  return [...new Set([command, joined, joined.replace(/\\([^\n])/g, "$1")])];
}

const RECURSIVE_SEARCH = /^(?:-[a-zA-Z]*[rR][a-zA-Z]*|--(?:dereference-)?recursive)$/;
const HIDDEN_SEARCH = /^(?:--hidden|-\.|-[a-zA-Z]*uu[a-zA-Z]*|--unrestricted|--no-ignore-dot)$/;
const FIND_EXEC = /^-(?:exec|execdir|ok|okdir)$/;
/** Programy wypisujące albo przenoszące treść plików, których nazwy dostają od programu nadrzędnego. */
const CONTENT_READER = /^(?:cat|tac|head|tail|less|more|nl|grep|egrep|fgrep|zgrep|rg|ag|awk|gawk|sed|cut|sort|uniq|tr|strings|od|xxd|hexdump|base64|base32|paste|diff|tee|cp|bat|jq|yq|python[0-9.]*|node|perl|ruby|php|bash|sh|openssl|rev|column|fold|fmt|iconv|dd)$/;

/** Programy pakujące albo kopiujące drzewo katalogu: treść plików z wnętrza trafia do strumienia albo kopii bez wymieniania nazw. */
function packsTree(name: string, args: string[]): boolean {
  if (name === "tar" || name === "bsdtar") return /^-?[a-zA-Z]*[cru]/.test(args[0] ?? "") || has(args, /^(?:-[a-zA-Z]*[cru][a-zA-Z]*|--create|--append|--update)$/);
  if (name === "zip") return has(args, /^-[a-zA-Z0-9]*r/);
  if (/^7z[arz]?$/.test(name)) return positional(args)[0] === "a";
  return name === "rsync" && has(args, /^(?:-[a-zA-Z]*[ar][a-zA-Z]*|--archive|--recursive)$/);
}

const GIT_GLOBAL_VALUED = /^(?:-C|-c|--git-dir|--work-tree|--namespace|--exec-path)$/;
const INTERPRETER = /^(?:python[0-9.]*|pypy[0-9.]*|node|bun|deno|perl|ruby|php|lua)$/;

/** Polecenie podrzędne programu git po opcjach ogólnych. */
function gitSubcommand(args: string[]): string {
  let index = 0;
  while (index < args.length && (args[index] ?? "").startsWith("-")) index += GIT_GLOBAL_VALUED.test(args[index] ?? "") ? 2 : 1;
  return args[index] ?? "";
}

/**
 * Sposób, w jaki człon czyta treść plików w głąb katalogu bez wymieniania ich nazw: `implicit` — także bez wskazanego
 * katalogu (`grep -r`, `rg --hidden`, `find -exec cat`, `xargs cat`, `git grep`, kod wbudowany wyliczający katalog),
 * `named` — tylko we wskazanych katalogach (`tar -c katalog`, `zip -r`, `rsync -a`).
 */
function deepReach(name: string, args: string[], code: string): "implicit" | "named" | null {
  if (readsDeep(name, args) || (name === "git" && gitSubcommand(args) === "grep")) return "implicit";
  if (INTERPRETER.test(name) && ENUMERATION.test(code)) return "implicit";
  return packsTree(name, args) ? "named" : null;
}

/** Czy człon czyta treść plików w głąb katalogu bez wymieniania ich nazw (`grep -r`, `rg --hidden`, `find -exec cat`, `xargs cat`). */
function readsDeep(name: string, args: string[]): boolean {
  if (/^(?:grep|egrep|fgrep|zgrep)$/.test(name)) return has(args, RECURSIVE_SEARCH);
  if (name === "rg" || name === "ag") return has(args, HIDDEN_SEARCH) || (name === "ag" && has(args, /^-[a-zA-Z]*u/));
  if (name === "find") return args.some((arg, index) => FIND_EXEC.test(arg) && CONTENT_READER.test(basename(args[index + 1] ?? "")));
  return name === "xargs" && positional(args).some((arg) => CONTENT_READER.test(basename(arg)));
}

/**
 * Program czytający treść plików w głąb nie dostaje katalogu, którego drzewo zawiera ścieżkę chronioną: jej treść
 * trafiłaby do wyniku bez wymienienia nazwy w poleceniu.
 */
function checkDeepReads(scope: PathScope, matcher: NameMatcher): void {
  const { request, directories } = scope;
  const external = rulesOf(request.paths).external;
  if (matcher.empty && !external) return;
  const code = foldCode(request.command);
  for (const segment of splitSegments(request.command)) {
    const program = programOf(segment);
    const reach = deepReach(program.name, program.args, code);
    if (reach === null) continue;
    const named = program.args.flatMap((arg) => directories.list.map((directory) => looseTarget(arg, directory, request.env) ?? "")).filter((path) => path !== "" && isDirectory(path));
    for (const directory of named.length > 0 || reach === "named" ? named : directories.list) {
      const hit = protectedInTree(directory, request.paths, matcher, external);
      if (hit === null) continue;
      try {
        request.paths.check("read", hit);
      } catch {
        throw new ToolError("protected_path", "Polecenie " + program.name + " czyta w głąb katalog zawierający ścieżkę chronioną; jej treść trafiłaby do wyniku.", "Przeszukaj treść narzędziem SearchContent albo wskaż katalog bez plików chronionych.");
      }
    }
  }
}

const STATIC_VALUE = /^[^$`*?()<>|&;]*$/;

/** Środowisko uzupełnione o zmienne przypisane w poleceniu wartością znaną dosłownie (`x=prompt; cat …/$x-query/…`). */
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

const NO_RULES: GuardRules = { roots: [], segments: [], names: [], trees: [], prefixes: [], repositorySegments: [], external: false };

/** Reguły strażnicy ścieżek; strażnica bez wykazu reguł jest oceniana wyłącznie przez `isProtected`. */
function rulesOf(paths: PathGuard): GuardRules {
  return typeof paths.rules === "function" ? paths.rules() : NO_RULES;
}

interface PathScope {
  request: PathRequest;
  directories: Directories;
  /** Dowiązania tworzone w poleceniu: ścieżka dowiązania i jej cel. */
  links: Array<[string, string]>;
  /** Korzenie ścieżek chronionych z listy Operatora i obszarów stanu Operatora. */
  roots: string[];
}

const NAME_PATTERN = /[*?[\]{}]/;

/** Ścieżka oraz jej odpowiedniki przez dowiązania utworzone w tym samym poleceniu. */
function throughLinks(path: string, links: ReadonlyArray<[string, string]>): string[] {
  return [path, ...links.filter(([link]) => isWithin(path, link)).map(([link, target]) => target + path.slice(link.length))];
}

function checkCandidate(candidate: string, scope: PathScope): void {
  const { request } = scope;
  for (const directory of scope.directories.list) {
    const resolved = looseTarget(candidate, directory, request.env);
    if (resolved === null) continue;
    for (const path of throughLinks(resolved, scope.links)) if (request.paths.isProtected(path)) request.paths.check("read", path);
    if (NAME_PATTERN.test(candidate)) checkPattern(expandKnown(candidate, request.env), directory, scope);
    else if (hasUnknown(candidate, request.env)) checkUnknown(candidate, directory, scope);
  }
}

function hasUnknown(candidate: string, env: EnvSource): boolean {
  return [...candidate.matchAll(VARIABLE_TEXT)].some((match) => env[match[1] ?? ""] === undefined);
}

/**
 * Ścieżka ze zmienną o nieznanej wartości (przypisaną poza poleceniem): zmienna w środku ścieżki jest oceniana jak
 * wzorzec nazw, a zmienna na początku jak dowolny katalog nadrzędny korzenia chronionego o nazwie wymienionej dalej.
 */
function checkUnknown(candidate: string, directory: string, scope: PathScope): void {
  const { request } = scope;
  const pattern = candidate.replace(/^~(?=\/|$)/, request.env["HOME"] ?? "/_").replace(VARIABLE_TEXT, (_match, name: string) => request.env[name] ?? "*");
  const absolute = isAbsolute(pattern) ? resolve(pattern) : resolve(directory, pattern);
  for (const root of scope.roots) if (patternReaches(absolute, root)) request.paths.check("read", root);
  if (!pattern.startsWith("*")) return;
  const parts = pattern.split("/").slice(1);
  const hit = scope.roots.find((root) => parts.includes(basename(root)));
  if (hit !== undefined) request.paths.check("read", hit);
}

function expandKnown(candidate: string, env: EnvSource): string {
  return candidate.replace(/^~(?=\/|$)/, env["HOME"] ?? "/_").replace(VARIABLE_TEXT, (_match, name: string) => env[name] ?? "_");
}

function segmentMatches(pattern: string, name: string): boolean {
  if (!NAME_PATTERN.test(pattern)) return pattern === name;
  try {
    return new Bun.Glob(pattern).match(name);
  } catch {
    return true;
  }
}

/** Czy wzorzec nazw może wskazać korzeń chroniony albo ścieżkę w jego wnętrzu. */
function patternReaches(pattern: string, root: string): boolean {
  const wanted = pattern.split("/").filter((part) => part !== "");
  const parts = root.split("/").filter((part) => part !== "");
  for (let index = 0; index < wanted.length && index < parts.length; index += 1) {
    if (wanted[index] === "**") return true;
    if (!segmentMatches(wanted[index] ?? "", parts[index] ?? "")) return false;
  }
  return wanted.length >= parts.length;
}

/** Wzorzec nazw oceniany bez rozwijania na dysku: korzenie chronione oraz nazwy i człony chronione pasujące do członu wzorca. */
function checkPattern(pattern: string, directory: string, scope: PathScope): void {
  const { request } = scope;
  const absolute = isAbsolute(pattern) ? resolve(pattern) : resolve(directory, pattern);
  for (const root of scope.roots) if (patternReaches(absolute, root)) request.paths.check("read", root);
  const rules = rulesOf(scope.request.paths);
  const names = [...rules.segments, ...rules.names.filter((name) => !NAME_PATTERN.test(name))];
  for (const part of pattern.split("/")) {
    if (!NAME_PATTERN.test(part) || part.replace(/[*?[\]{},]/g, "").length < 2) continue;
    const hit = names.find((name) => segmentMatches(part, name));
    if (hit !== undefined) request.paths.check("read", join(directory, hit));
  }
  const matched = protectedMatch(pattern, directory, request.paths);
  if (matched !== null) request.paths.check("read", matched);
}

const LINK_PROGRAM = /^ln$/;

/** Dowiązania symboliczne tworzone w poleceniu (`ln -s cel nazwa`) względem każdego możliwego katalogu bieżącego. */
function createdLinks(command: string, directories: Directories, env: EnvSource): Array<[string, string]> {
  const links: Array<[string, string]> = [];
  for (const segment of splitSegments(command)) {
    const program = programOf(segment);
    if (!LINK_PROGRAM.test(program.name)) continue;
    const plain = positional(program.args);
    const target = plain[0];
    if (target === undefined) continue;
    const name = plain.length > 1 ? (plain[plain.length - 1] ?? "") : basename(target);
    for (const directory of directories.list) {
      const from = looseTarget(name, directory, env);
      const to = looseTarget(target, directory, env);
      if (from === null || to === null) continue;
      links.push([from, to], [join(from, basename(to)), to]);
    }
  }
  return links;
}

/** Programy, które nie czytają treści plików katalogu ani nie przeszukują go w głąb. */
const SHALLOW_PROGRAM = /^(?:cd|pushd|popd|chdir|ls|dir|stat|test|\[|\[\[|mkdir|echo|printf|pwd|df|realpath|readlink|dirname|basename|export|touch|set-location|sl|push-location|get-childitem|gci|test-path|resolve-path|write-output|write-host)$/i;
/** Programy, które bez wskazanej ścieżki pracują na katalogu bieżącym w głąb albo wykonują kod sięgający do niego. */
const DEEP_PROGRAM = /^(?:find|fd|grep|egrep|fgrep|rg|ag|ack|tar|zip|7z|rsync|cp|scp|xargs|bash|sh|zsh|dash|python[0-9.]*|node|perl|ruby|php|bun|deno|awk|sed|git)$/;

/**
 * Katalog sesji pochodzi ze środowiska sesji (`sessionDir`), nie ze zmiennej `DANACO_SESSION` polecenia: wartość
 * nadpisana parametrem `env` albo przypisaniem w poleceniu nie wyłącza ochrony stanu Operatora.
 */
function sessionRoots(scope: PathScope): { session: string[]; inner: string[] } {
  const given = (scope.request.sessionDir ?? "").trim();
  const raw = given === "" ? (scope.request.env["DANACO_SESSION"] ?? "").trim() : given;
  if (raw === "") return { session: [], inner: [] };
  const session = [...new Set([resolve(raw), realOrSame(resolve(raw))])];
  return { session, inner: scope.roots.filter((root) => session.some((directory) => root !== directory && isWithin(root, directory))) };
}

/**
 * Katalog sesji i jego podkatalogi zawierające obszar chroniony (stan Operatora, magazyn migawek): program, który
 * czyta treść plików albo przeszukuje katalog w głąb, nie dostaje ich jako argumentu ani katalogu bieżącego,
 * bo ścieżki chronione trafiłyby do niego bez wymienienia w poleceniu (`find … | xargs cat`, `tar`, `grep -r`).
 */
function checkReserved(scope: PathScope): void {
  const { session, inner } = sessionRoots(scope);
  if (inner.length === 0) return;
  const inside = (path: string): boolean => session.some((directory) => isWithin(path, directory));
  const reserved = (path: string, above: boolean): string | undefined => (path === "" || !(above || inside(path)) ? undefined : inner.find((root) => isWithin(root, path)));
  for (const segment of splitSegments(scope.request.command)) {
    const program = programOf(segment);
    const recursive = has(program.args, /^-[a-zA-Z]*R|^--recursive$|^-Recurse$/i);
    if (program.name === "" || (SHALLOW_PROGRAM.test(program.name) && !recursive)) continue;
    const deep = readsDeep(program.name, program.args);
    const resolved = (args: readonly string[]): string[] => args.flatMap((arg) => scope.directories.list.flatMap((directory) => throughLinks(looseTarget(arg.replace(WORD_PREFIX, ""), directory, scope.request.env) ?? "", scope.links)));
    const implicit = DEEP_PROGRAM.test(program.name) ? scope.directories.list : [];
    const copied = recursive && COPY_PROGRAM.test(program.name) ? resolved(positional(program.args).slice(0, -1)) : [];
    const candidates = [...resolved(program.args).map((path) => reserved(path, deep || packsTree(program.name, program.args))), ...copied.map((path) => reserved(path, true)), ...implicit.map((path) => reserved(path, deep))];
    const hit = candidates.find((root) => root !== undefined);
    if (hit !== undefined) scope.request.paths.check("read", hit);
  }
}

/** Programy kopiujące drzewo katalogu: katalog nadrzędny katalogu sesji podany jako źródło kopii rekurencyjnej obejmuje stan Operatora. */
const COPY_PROGRAM = /^(?:cp|scp)$/;
/** Treść podstawienia polecenia (`$(…)` z jednym poziomem nawiasów wewnętrznych albo odwrotne apostrofy). */
const SUBSTITUTION_BODY = /\$\(((?:[^()]|\([^()]*\))*)\)|`([^`]*)`/g;
/** Rozwinięcie parametru z operatorem (`${x%/*}`, `${x/a/b}`, `${x:0:3}`): wartość wynikowa nie jest znana strażnicy. */
const OPERATOR_EXPANSION = /\$\{!?([A-Za-z_][A-Za-z0-9_]*)[%#/:^,@]/g;

/**
 * Ścieżka wyliczana z katalogu sesji: podstawienie polecenia, rozwinięcie z operatorem albo `printf -v`, które
 * dostają katalog sesji albo jego katalog zawierający stan Operatora, dają ścieżkę nieznaną strażnicy, więc
 * polecenie jest odrzucane zamiast oceniane po wyniku, którego nie zna.
 */
function derivesReserved(scope: PathScope, session: readonly string[], inner: readonly string[]): boolean {
  const { request, directories } = scope;
  const holds = (path: string): boolean => path !== "" && session.some((directory) => isWithin(path, directory)) && inner.some((root) => isWithin(root, path));
  const reaches = (text: string): boolean => pathCandidates(text).some((candidate) => directories.list.some((directory) => throughLinks(looseTarget(candidate, directory, request.env) ?? "", scope.links).some(holds)));
  for (const match of request.command.matchAll(SUBSTITUTION_BODY)) if (reaches(match[1] ?? match[2] ?? "")) return true;
  for (const match of request.command.matchAll(OPERATOR_EXPANSION)) if (reaches("$" + (match[1] ?? ""))) return true;
  return splitSegments(request.command).some((segment) => {
    const program = programOf(segment);
    return program.name === "printf" && program.args.includes("-v") && reaches(program.args.join(" "));
  });
}

/**
 * Ścieżka chroniona składana z części w kodzie wbudowanym (`os.path.join(…, 'prompt'+'-query')`): polecenie, które
 * wymienia katalog sesji i nazwę obszaru chronionego w jego wnętrzu, jest odrzucane także bez pełnej ścieżki w treści.
 */
function checkComposed(scope: PathScope): void {
  const { session, inner } = sessionRoots(scope);
  if (inner.length === 0) return;
  const folded = foldCode(scope.request.command.replace(VARIABLE_TEXT, (whole, name: string) => (name === "DANACO_SESSION" ? whole : (scope.request.env[name] ?? whole))));
  if (!folded.includes("DANACO_SESSION") && !session.some((directory) => folded.includes(directory))) return;
  for (const root of inner) {
    const name = basename(root).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp("(?<![\\w-])" + name + "(?![\\w-])").test(folded)) scope.request.paths.check("read", root);
  }
  if (SPLICED_PATH.test(scope.request.command) || ENUMERATION.test(folded)) scope.request.paths.check("read", inner[0] ?? "");
}

function checkDerived(scope: PathScope): void {
  const { session, inner } = sessionRoots(scope);
  if (inner.length > 0 && derivesReserved(scope, session, inner)) scope.request.paths.check("read", inner[0] ?? "");
}

/** Ścieżka składana podstawieniem polecenia (`$(echo …/prompt-qu)ery/…`): wartości nie da się ustalić przed uruchomieniem. */
const SPLICED_PATH = /\$\([^)]{0,400}\)[\w./-]|[\w/-]\$\(|`[^`]{0,400}`[\w./-]|[\w/-]`[^`]/;
/** Kod wbudowany wyliczający zawartość katalogu: razem z katalogiem sesji sięga obszarów chronionych bez ich nazwy. */
const ENUMERATION = /\bos\.(?:walk|listdir|scandir|fwalk)\b|\b(?:glob|rglob|iglob|iterdir|scandir|readdir\w*|opendir|copytree|DirectoryIterator|RecursiveDirectoryIterator|EnumerateFiles|GetFiles|GetFileSystemEntries|walkSync|walkdir)\b|\bDir\s*[.\[]|\bFind\.find\b|\bFile::Find\b/;

const VARIABLE_TEXT = /\$(?:env:)?\{?([A-Za-z_][A-Za-z0-9_]*)\}?/gi;

/**
 * Ścieżka napisu polecenia do oceny przez strażnicę: zmienna o nieznanej wartości staje się jednym członem
 * zastępczym, a część od pierwszego znaku wzorca nazw jest pomijana, więc człony chronione pozostają widoczne.
 */
function looseTarget(candidate: string, cwd: string, env: EnvSource): string | null {
  const expanded = candidate
    .replace(/^~(?=\/|$)/, env["HOME"] ?? "/_")
    .replace(VARIABLE_TEXT, (_match, name: string) => env[name] ?? "_")
    .replace(/[*?[\]{}].*$/, "");
  if (expanded === "") return null;
  return isAbsolute(expanded) ? resolve(expanded) : resolve(cwd, expanded);
}

/**
 * Polecenie czekające, a potem interaktywne. Odrzucenie z powodu braku limitu czasu ustępuje odrzuceniu polecenia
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

/** Polecenie uzupełnione o treść aliasów i funkcji sesji oraz środowisko uzupełnione o jej zmienne. */
function withCarried(request: GuardRequest): GuardRequest {
  const carried = request.carried ?? { variables: {}, aliases: {}, functions: {} };
  if (request.dialect !== "bash") return request;
  const defined = Object.fromEntries([...request.command.matchAll(INLINE_FUNCTION)].map((match) => [match[1] ?? "", match[2] ?? ""]));
  const calls = splitSegments(request.command.replace(INLINE_FUNCTION, " ")).map(programOf);
  const extra = expansions(calls, { ...carried, functions: { ...carried.functions, ...defined } });
  if (extra.length === 0 && Object.keys(carried.variables).length === 0) return request;
  return { ...request, command: [request.command, ...extra].join("\n"), env: { ...request.env, ...carried.variables } };
}

/** Strażnica terminala: polecenia czekające, interaktywne, konsola Operatora, ścieżki chronione oraz zmiana i usuwanie plików. */
function guardCommand(given: GuardRequest): GuardVerdict {
  const request = withCarried(given);
  rejectOperatorConsole(request.command);
  rejectWaitingOrInteractive(request.command, request.dialect, { env: request.env, stdin: request.stdin ?? request.hasStdin }, request.hasStdin);
  checkReadOnlyRoots(request);
  checkCommandPaths(request);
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

/**
 * Powód odrzucenia polecenia czekającego albo interaktywnego dla innych programów; `null`, gdy polecenie wolno
 * uruchomić. Z zakresem (`cwd`, `env`, strażnica ścieżek) odrzuca także polecenie wymieniające ścieżkę chronioną.
 */
function reviewCommand(command: string, dialect: CommandDialect = "bash", scope?: Omit<PathRequest, "command">): string | null {
  try {
    rejectOperatorConsole(command);
    rejectWaiting(command, dialect, scope === undefined ? {} : { env: scope.env });
    rejectInteractive(command, dialect, false);
    if (scope !== undefined) checkCommandPaths({ command, ...scope });
    return null;
  } catch (failure) {
    if (failure instanceof ToolError) return failure.message + (failure.hint === "" ? "" : " " + failure.hint);
    throw failure;
  }
}

export { WAITING_CHECKS, reviewCommand, guardCommand, rejectOperatorConsole, rejectWaiting, rejectInteractive, assessDestructive, checkCommandPaths, pathCandidates, hintOf, splitSegments, programOf, resolveTarget };
export type { GuardRequest, GuardVerdict, Segment, AnalyzerOptions, WaitingCheck };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
