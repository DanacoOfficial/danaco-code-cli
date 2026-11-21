// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/rules-parse.
//
// Odpowiedzialność: moduł realizuje rozbiór poleceń powłoki na potrzeby reguł blokad trybu pracy —
// wyodrębnia słowa, przedrostki, pętle, dokumenty wejściowe, kod przekazany interpreterowi wprost,
// pliki skryptów oraz zbiory plików.
//
// Zależności: biblioteki standardowe node:crypto i node:fs, moduł config oraz moduły pomocnicze
// work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { isFile, readTextReplacing } from "../gate/python.ts";
import { hostPath } from "../host-slots.ts";
import { fragments, segments, withoutHeredoc } from "../shell-fragments.ts";
import { pythonSplit, pythonStrip, pythonStripChars } from "../python-format.ts";
import { expandUser, joinPath } from "../python-path.ts";
import { pythonRegex } from "../python-regex.ts";
import { realPath } from "../state.ts";
import { globPaths, lastSegment, leftStripChars } from "./rules-text.ts";

/** Typ dotyczy: wynik rozbioru: rdzeń polecenia, przedrostki i surowe słowa odcinka. */
type ParsedCommand = readonly [core: string[], prefixes: string[], words: string[]];

/** Typ dotyczy: środowisko i zaufane skróty treści używane przy odczycie plików skryptów. */
interface ParseDeps {
  readonly env: EnvSource;
  readonly trustedContent?: Readonly<Record<string, string>>;
}

/** Stała dotyczy: grupa WORK: próg długości polecenia poddawanego analizie. */
const WORK_ANALYSIS = defineGroup("WORK", { ANALYSIS_LIMIT: { kind: "optional" } });

/** Stała dotyczy: grupa RULES: pary `ścieżka=skrót SHA-256` narzędzi zaufanych po treści. */
const RULES = defineGroup("RULES", { TRUSTED_CONTENT: { kind: "list", fallback: [] } });

/** Stała dotyczy: domyślny próg długości polecenia (bajty). */
const ANALYSIS_LIMIT_DEFAULT = 256 * 1024;

/** Stała dotyczy: najmniejszy dopuszczalny próg długości polecenia. */
const ANALYSIS_LIMIT_MINIMUM = 4096;

/** Stała dotyczy: największy rozmiar pliku skryptu czytanego przy rozbiorze. */
const SCRIPT_BYTE_LIMIT = 512 * 1024;

const KEYWORDS: ReadonlySet<string> = new Set(["do", "then", "else", "elif", "if", "while", "until", "!", "{", "}", "time", "coproc"]);
const HEADERS: ReadonlySet<string> = new Set(["for", "select", "case", "function", "esac", "fi", "done", "in"]);
const PREFIXES: ReadonlySet<string> = new Set([
  "sudo", "doas", "pkexec", "run0", "nice", "ionice", "nohup", "time", "command", "exec", "stdbuf", "setsid", "timeout", "env", "chrt",
  "taskset", "unbuffer", "builtin", "busybox", "sudo-rs", "sudo.ws", "sudoedit-rs",
]);

/** Stała dotyczy: polecenia podnoszące uprawnienia. */
const SUDO: ReadonlySet<string> = new Set(["sudo", "doas", "pkexec", "run0", "sudoedit", "sudo-rs", "sudo.ws", "sudoedit-rs"]);

const OPTIONS_SUDO: ReadonlySet<string> = new Set(["-u", "-g", "-h", "-p", "-C", "-D", "-r", "-t", "-U", "--user", "--group", "--chdir"]);
const OPTIONS_PREFIXES: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["sudo", OPTIONS_SUDO],
  ["sudo-rs", OPTIONS_SUDO],
  ["sudo.ws", OPTIONS_SUDO],
  ["doas", new Set(["-u", "-C"])],
  ["pkexec", new Set(["--user"])],
  ["run0", new Set(["-u", "--user", "-D", "--chdir"])],
  ["timeout", new Set(["-s", "--signal", "-k", "--kill-after"])],
  ["nice", new Set(["-n", "--adjustment"])],
  ["ionice", new Set(["-c", "-n", "-p", "-t", "--class", "--classdata"])],
  ["env", new Set(["-u", "--unset", "-C", "--chdir", "-S", "--split-string"])],
  ["stdbuf", new Set(["-i", "-o", "-e"])],
]);
const SHELL: ReadonlySet<string> = new Set(["bash", "sh", "dash", "zsh", "ksh", "fish", "busybox"]);

const INTERPRETERS = pythonRegex(
  String.raw`^(python[0-9.]*|pypy[0-9.]*|node|nodejs|deno|bun|perl[0-9.]*|ruby|php[0-9.]*|lua[0-9.]*|Rscript|tclsh|osascript)$`,
);
const ASSIGNMENT = pythonRegex(String.raw`^[A-Za-z_][A-Za-z0-9_]*=`);
const OPTION_VALUE_TIME = pythonRegex(String.raw`^[\d.x]+[smhd]?$`);
const DESCRIPTOR_DUPLICATE = pythonRegex(String.raw`\d*>&(\d+|-)`, { global: true });
const REDIRECT_BOTH_APPEND = pythonRegex("&>>", { global: true });
const REDIRECT_BOTH = pythonRegex("&>", { global: true });
const REDIRECT_OPERATOR = pythonRegex(String.raw`^(\d*)(>>?|>\|)(.*)$`);
const REDIRECT_OR_INPUT = pythonRegex(String.raw`^\d*(>>?|<)`);
const BACKGROUND_AMPERSAND = pythonRegex(String.raw`(?<![&>|])&\s*($|\n|\))`);
const WORD_LOOP = pythonRegex(String.raw`(?<![\w-])(for|while|until|select|do|done)(?![\w-])`, { global: true });
const HEREDOC_START = pythonRegex(String.raw`<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?`);
const PERL_EVAL = pythonRegex(String.raw`^-[a-zA-Z]*[eE]$`);
const SHEBANG_SHELL = pythonRegex(String.raw`\b(ba|da|z|k)?sh\b`);
const GLOB_ANY = pythonRegex(String.raw`[*?\[]`);
const BRACES_OR_SUBSTITUTION = pythonRegex(String.raw`\{\}|\$\(|` + "`");
const VARIABLE_START = pythonRegex(String.raw`\$[A-Za-z_{]`);
const NAME_VARIABLE = pythonRegex(String.raw`^[A-Za-z_][A-Za-z0-9_]*$`);
const ASSIGNMENT_IN_TEXT = pythonRegex(String.raw`(?<![\w$])([A-Za-z_][A-Za-z0-9_]*)=`, { global: true });
const ASSIGNMENT_WORD = pythonRegex(String.raw`^([A-Za-z_][A-Za-z0-9_]*)=(.*)$`);
const VALUE_COMPLEX = pythonRegex(String.raw`[\s*?\[{` + "`" + String.raw`]|\$\(`);
const VALUE_UNSAFE = pythonRegex(String.raw`[\s*?\[{$` + "`" + "]");
const SUBSTITUTION_IN_TARGET = pythonRegex(String.raw`\$\(.*?\)|` + "`[^`]*`", { global: true });
const MISSING_SLOT = pythonRegex(String.raw`\x00/[^/\x00]`);

/** Stała dotyczy: zmienna powłoki w tekście: `${nazwa}` albo `$nazwa`. */
const VARIABLE_SHELL = pythonRegex(String.raw`\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))`, { global: true });

/** Znak oznaczający cel zapisu, którego nie da się ustalić statycznie. */
const MISSING_TARGET = "\x00";

/** Stała dotyczy: opcje globalne gita z wartością, stojące przed podpoleceniem. */
const GIT_OPTIONS_WITH_VALUE: ReadonlySet<string> = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env", "--super-prefix"]);

/** Stała dotyczy: zmienna DANACO_TRUSTED_BIN_DIRS: katalogi programów zaufanych, rozdzielone przecinkami. */
const TRUSTED_BIN = defineGroup("TRUSTED", {
  BIN_DIRS: { kind: "list", fallback: ["/usr/local/sbin", "/usr/local/bin"] },
});

/** Funkcja dotyczy: korzenie narzędzi Danaco Official: katalogi z `DANACO_TRUSTED_BIN_DIRS` oraz katalogi ze slotów serwera (puste sloty pomijane). */
function trustedRoots(env: EnvSource): readonly string[] {
  const slots = [
    hostPath("nexus", "danaco-services/danaco-code-cli/bin", env),
    hostPath("server", "danaco-config", env),
    hostPath("nexus", "danaco-config", env),
  ];
  return [...readGroup(TRUSTED_BIN, env).BIN_DIRS, ...slots.filter((root) => root !== "")];
}

/**
 * Funkcja dotyczy: pary ścieżki i skrótu treści z konfiguracji (`DANACO_RULES_TRUSTED_CONTENT`: `ścieżka=skrót`,
 * rozdzielone przecinkami).
 */
function trustedContentFromEnv(env: EnvSource): Record<string, string> {
  const result: Record<string, string> = {};
  for (const item of readGroup(RULES, env).TRUSTED_CONTENT) {
    const index = item.indexOf("=");
    if (index > 0) result[item.slice(0, index)] = item.slice(index + 1);
  }
  return result;
}

/**
 * Funkcja dotyczy: próg długości polecenia: `DANACO_WORK_ANALYSIS_LIMIT` (domyślnie 256 kB), nie mniej niż 4096.
 */
function analysisLimit(env: EnvSource): number {
  const raw = readGroup(WORK_ANALYSIS, env).ANALYSIS_LIMIT;
  const text = raw === undefined || raw === "" ? String(ANALYSIS_LIMIT_DEFAULT) : raw;
  if (!/^\s*[+-]?\d+(?:_\d+)*\s*$/.test(text)) throw new Error(`invalid literal for int() with base 10: '${text}'`);
  return Math.max(ANALYSIS_LIMIT_MINIMUM, Number(text.replaceAll("_", "")) || ANALYSIS_LIMIT_DEFAULT);
}

/** Nazwa programu bez ścieżki i cudzysłowów (`\rm` to dalej `rm`). */
function name(words: readonly string[]): string {
  const first = words[0];
  return first === undefined ? "" : lastSegment(leftStripChars(pythonStripChars(first, "'\""), "\\"), "/");
}

/** Właściwe polecenie odcinka i lista poprzedzających je przedrostków. */
function core(words: readonly string[]): [string[], string[]] {
  const prefixes: string[] = [];
  let index = 0;
  while (index < words.length) {
    const word = words[index] as string;
    const base = lastSegment(leftStripChars(pythonStripChars(word, "'\""), "\\"), "/");
    if (KEYWORDS.has(word) || ASSIGNMENT.test(word)) {
      index++;
      continue;
    }
    if (!PREFIXES.has(base)) break;
    prefixes.push(base);
    index++;
    const withValue = OPTIONS_PREFIXES.get(base) ?? new Set<string>();
    while (index < words.length) {
      const next = words[index] as string;
      if (withValue.has(next) && index + 1 < words.length) {
        index += 2;
      } else if (
        (next.startsWith("-") && next !== "-") ||
        (["timeout", "nice", "chrt", "taskset"].includes(base) && OPTION_VALUE_TIME.test(next)) ||
        (base === "env" && ASSIGNMENT.test(next))
      ) {
        index++;
      } else {
        break;
      }
    }
  }
  return [words.slice(index), prefixes];
}

function normalize(text: string): string {
  return text.replace(DESCRIPTOR_DUPLICATE, " ").replace(REDIRECT_BOTH_APPEND, " >>").replace(REDIRECT_BOTH, " >");
}

/** Funkcja dotyczy: polecenia uruchamiane przez `find -exec`, `xargs` i `parallel`. */
function subcommands(words: readonly string[]): string[][] {
  const program = name(words);
  const result: string[][] = [];
  if (program === "find") {
    let index = 0;
    while (index < words.length) {
      if (["-exec", "-execdir", "-ok", "-okdir"].includes(words[index] as string)) {
        let end = index + 1;
        while (end < words.length && ![";", "\\;", "+"].includes(pythonStripChars(words[end] as string, "'\""))) end++;
        result.push(words.slice(index + 1, end));
        index = end;
      }
      index++;
    }
  } else if (program === "xargs" || program === "parallel") {
    const withValue = new Set(["-I", "-n", "-P", "-L", "-l", "-d", "-E", "-s", "-a", "-j", "--jobs", "--arg-file", "--delimiter", "--max-args", "--max-procs", "--replace"]);
    let index = 1;
    while (index < words.length && (words[index] as string).startsWith("-")) index += withValue.has(words[index] as string) ? 2 : 1;
    let rest = words.slice(index);
    const marker = rest.indexOf(":::");
    if (marker >= 0) rest = rest.slice(0, marker);
    if (rest.length > 0) result.push(rest);
  }
  return result.filter((part) => part.length > 0);
}

/**
 * Funkcja dotyczy: rdzeń, przedrostki i surowe słowa każdego polecenia, także z `bash -c`, `ssh`, `$(…)`,
 * `find -exec` oraz `xargs`.
 */
function commands(text: string): ParsedCommand[] {
  const result: ParsedCommand[] = [];
  for (const fragment of fragments(normalize(withoutHeredoc(text)))) {
    for (const words of segments(fragment)) {
      const first = words[0] as string;
      if (HEADERS.has(first) || first.endsWith("()")) continue;
      const [rest, prefixes] = core(words);
      if (rest.length === 0 && prefixes.length === 0) continue;
      result.push([rest, prefixes, words]);
      for (const sub of subcommands(rest)) {
        const [subRest, subPrefixes] = core(sub);
        result.push([subRest, subPrefixes, sub]);
      }
    }
  }
  return result;
}

/** Funkcja dotyczy: słowa gita od podpolecenia, z pominięciem opcji globalnych. */
function gitSubcommand(words: readonly string[]): string[] {
  if (name(words) !== "git") return [];
  let index = 1;
  while (index < words.length) {
    const word = words[index] as string;
    if (GIT_OPTIONS_WITH_VALUE.has(word)) index += 2;
    else if (word.startsWith("-")) index++;
    else return words.slice(index);
  }
  return [];
}

/** Funkcja dotyczy: operator i cel przekierowań wyjścia z pominięciem duplikacji deskryptorów. */
function redirectsWithOperator(words: readonly string[]): [string, string][] {
  const result: [string, string][] = [];
  words.forEach((word, index) => {
    const found = REDIRECT_OPERATOR.exec(word);
    if (!found) return;
    const target = pythonStripChars(found[3] || (index + 1 < words.length ? (words[index + 1] as string) : ""), "'\"");
    if (target && !target.startsWith("&")) result.push([found[2] as string, target]);
  });
  return result;
}

/** Funkcja dotyczy: cele przekierowań wyjścia. */
function redirects(words: readonly string[]): string[] {
  return redirectsWithOperator(words).map(([, target]) => target);
}

/** Funkcja dotyczy: argumenty pozycyjne z pominięciem opcji i ich wartości. */
function positionalArguments(words: readonly string[], withValue: ReadonlySet<string> = new Set()): string[] {
  const result: string[] = [];
  let index = 0;
  while (index < words.length) {
    const word = words[index] as string;
    if (withValue.has(word)) {
      index += 2;
      continue;
    }
    if (word === "--") {
      result.push(...words.slice(index + 1));
      break;
    }
    if ((!word.startsWith("-") || word === "-") && !REDIRECT_OR_INPUT.test(word)) result.push(word);
    index++;
  }
  return result;
}

/** Czy polecenie działa w tle (`run_in_background` albo `&` na końcu). */
function inBackground(text: string, input: Record<string, unknown>): boolean {
  if (input["run_in_background"] === true) return true;
  return BACKGROUND_AMPERSAND.test(normalize(withoutHeredoc(text)));
}

/** Czy polecenie jest zbyt długie, by je bezpiecznie przeanalizować. */
function tooLargeToAnalyse(text: string, env: EnvSource): boolean {
  return Array.from(text).length > analysisLimit(env);
}

/** Funkcja dotyczy: rodzaj, warunek i ciało pętli powłoki w tekście polecenia (także z wnętrza `bash -c`). */
function loops(text: string): [string, string, string][] {
  const result: [string, string, string][] = [];
  const starts = new Set(["for", "while", "until", "select"]);
  for (const fragment of fragments(normalize(withoutHeredoc(text)))) {
    const stack: { kind: string; afterWord: number; bodyStart: number | null; condition: string }[] = [];
    for (const match of fragment.matchAll(WORD_LOOP)) {
      const word = match[1] as string;
      const begin = match.index as number;
      const end = begin + match[0].length;
      if (starts.has(word)) {
        stack.push({ kind: word, afterWord: end, bodyStart: null, condition: "" });
      } else if (word === "do") {
        for (let index = stack.length - 1; index >= 0; index--) {
          const frame = stack[index] as (typeof stack)[number];
          if (frame.bodyStart === null) {
            frame.condition = fragment.slice(frame.afterWord, begin);
            frame.bodyStart = end;
            break;
          }
        }
      } else {
        for (let index = stack.length - 1; index >= 0; index--) {
          if ((stack[index] as (typeof stack)[number]).bodyStart !== null) {
            const frame = stack.splice(index, 1)[0] as (typeof stack)[number];
            result.push([frame.kind, frame.condition, fragment.slice(frame.bodyStart as number, begin)]);
            break;
          }
        }
      }
    }
  }
  return result;
}

/** Funkcja dotyczy: wiersz z `<<` i treść każdego dokumentu „here”. */
function heredocuments(text: string): [string, string][] {
  const result: [string, string][] = [];
  const lines = text.split("\n");
  let index = 0;
  while (index < lines.length) {
    const found = HEREDOC_START.exec(lines[index] as string);
    if (found) {
      const marker = found[1] as string;
      const head = lines[index] as string;
      const body: string[] = [];
      index++;
      while (index < lines.length && pythonStrip(lines[index] as string) !== marker) {
        body.push(lines[index] as string);
        index++;
      }
      result.push([head, body.join("\n")]);
    }
    index++;
  }
  return result;
}

/** Funkcja dotyczy: kod podany interpreterowi wprost oraz kod powłoki z dokumentu „here” do powłoki. */
function builtinCode(text: string): [string[], string[]] {
  const codes: string[] = [];
  const shells: string[] = [];
  for (const [rest] of commands(text)) {
    const program = name(rest);
    if (!INTERPRETERS.test(program)) continue;
    for (let index = 1; index < rest.length; index++) {
      const word = rest[index] as string;
      const perlEval = (program.startsWith("perl") || program.startsWith("ruby")) && PERL_EVAL.test(word);
      if ((["-c", "-e", "-E", "-r", "--eval", "-p", "--print"].includes(word) || perlEval) && index + 1 < rest.length) {
        codes.push(pythonStripChars(rest[index + 1] as string, "'\""));
      }
    }
  }
  for (const [head, body] of heredocuments(text)) {
    const clean = (head.split("<<")[0] as string).replaceAll("|", " ");
    const words = pythonSplit(clean).map((word) => name([word]));
    if (words.some((word) => INTERPRETERS.test(word))) codes.push(body);
    else if (words.some((word) => SHELL.has(word) || word === "ssh" || word === "eval")) shells.push(body);
  }
  return [codes, shells];
}

/** Funkcja dotyczy: skrót SHA-256 treści pliku albo null (brak pliku, za duży albo błąd odczytu). */
function contentDigest(path: string): string | null {
  try {
    if (!isFile(path) || statSync(path).size > SCRIPT_BYTE_LIMIT) return null;
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch {
    return null;
  }
}

/**
 * Czy plik jest narzędziem Danaco Official (korzeń zaufany, konto root, brak zapisu grupy i
 * innych) albo ma zaufany skrót treści.
 */
function trustedTool(path: string, deps: ParseDeps): boolean {
  try {
    const real = realPath(path);
    const trusted = deps.trustedContent ?? {};
    if (Object.hasOwn(trusted, real)) return contentDigest(real) === trusted[real];
    if (!trustedRoots(deps.env).some((root) => real.startsWith(root + "/"))) return false;
    for (const element of [real, real.slice(0, Math.max(real.lastIndexOf("/"), 0)) || "/"]) {
      const info = statSync(element);
      if (info.uid !== 0 || (info.mode & 0o022) !== 0) return false;
    }
  } catch {
    return false;
  }
  return true;
}

/** Funkcja dotyczy: ścieżka, treść i znacznik powłoki pliku uruchamianego jako program (do 512 kB). */
function scriptFiles(text: string, cwd: string, deps: ParseDeps, skipTrusted = false): [string, string, boolean][] {
  const result: [string, string, boolean][] = [];
  for (const [rest] of commands(text)) {
    if (rest.length === 0) continue;
    const program = name(rest);
    let candidate: string | undefined;
    let shell = SHELL.has(program);
    if (INTERPRETERS.test(program) || shell) {
      const arguments_ = rest.slice(1);
      if (arguments_.some((word) => ["-c", "-e", "-m", "-E", "--eval"].includes(word))) continue;
      candidate = arguments_.filter((word) => !word.startsWith("-"))[0];
    } else if ((rest[0] as string).includes("/")) {
      candidate = rest[0];
    }
    if (!candidate) continue;
    let path = expandUser(pythonStripChars(candidate, "'\""), deps.env["HOME"]);
    if (!path.startsWith("/") && cwd) path = joinPath(cwd, path);
    let body: string;
    try {
      if (!isFile(path) || statSync(path).size > SCRIPT_BYTE_LIMIT) continue;
      if (skipTrusted && trustedTool(path, deps)) continue;
      body = readTextReplacing(path);
    } catch (failure) {
      if (isSystemError(failure)) continue;
      throw failure;
    }
    const first = body.split("\n", 1)[0] as string;
    if (!shell && !INTERPRETERS.test(program)) {
      shell = first.startsWith("#!") && SHEBANG_SHELL.test(first);
      if (!first.startsWith("#!") && candidate.endsWith(".sh")) shell = true;
    }
    result.push([path, body, shell]);
  }
  return result;
}

/** Czy błąd pochodzi z systemu plików. */
function isSystemError(failure: unknown): boolean {
  return failure instanceof Error && typeof (failure as NodeJS.ErrnoException).code === "string";
}

/** Funkcja dotyczy: zmienne przypisywane w pętlach (zmienna pętli, `read`, przypisania w nagłówku i ciele). */
function loopVariables(text: string): Set<string> {
  const names = new Set<string>();
  for (const [kind, condition, body] of loops(text)) {
    const words = pythonSplit(condition);
    if ((kind === "for" || kind === "select") && words.length > 0 && NAME_VARIABLE.test(words[0] as string)) names.add(words[0] as string);
    const readIndex = words.indexOf("read");
    if (readIndex >= 0) for (const word of words.slice(readIndex + 1)) if (NAME_VARIABLE.test(word)) names.add(word);
    for (const source of [condition, body]) for (const match of source.matchAll(ASSIGNMENT_IN_TEXT)) names.add(match[1] as string);
  }
  return names;
}

/**
 * Wartość zmiennej przypisanej w poleceniu albo samo wystąpienie, gdy wartość nie jest prostym
 * słowem.
 */
function assignedValue(variables: ReadonlyMap<string, string> | null, whole: string, first: string | undefined, second: string | undefined): string {
  const value = variables?.get((first || second) as string);
  if (value && !VALUE_COMPLEX.test(value)) return value;
  return whole;
}

/**
 * Ścieżka po rozwinięciu zmiennych, gdy słowo wskazuje jeden plik, albo null, gdy plików może być
 * więcej.
 */
function onePathFromVariable(raw: string, path: string, dynamic: ReadonlySet<string>, variables: ReadonlyMap<string, string> | null, env: EnvSource): string | null {
  const assigned = new Map([...(variables ?? new Map<string, string>())].filter(([key]) => !dynamic.has(key)));
  let current = path;
  for (let round = 0; round < 3; round++) {
    const next = current.replace(VARIABLE_SHELL, (whole: string, first?: string, second?: string) => assignedValue(assigned, whole, first, second));
    if (next === current) break;
    current = next;
  }
  const names = [...current.matchAll(VARIABLE_SHELL)].map((match) => (match[1] || match[2]) as string);
  if (names.some((variable) => dynamic.has(variable))) return null;
  const rest = current.replace(VARIABLE_SHELL, "");
  if (rest.includes("$")) return null;
  let unknown = false;
  const expanded = current.replace(VARIABLE_SHELL, (_whole: string, first?: string, second?: string) => {
    const value = env[(first || second) as string] ?? "";
    if (value && !VALUE_UNSAFE.test(value)) return value;
    unknown = true;
    return "\x00";
  });
  if (!unknown) return expanded;
  if (GLOB_ANY.test(rest)) return null;
  if (raw.startsWith('"') || MISSING_SLOT.test(expanded)) return expanded.replaceAll("\x00", "_zmienna_");
  return null;
}

/** Czy polecenie obejmuje więcej niż `limit` plików (wzorce liczone w katalogu roboczym). */
function manyFiles(
  files: readonly string[],
  limit: number,
  cwd: string,
  dynamic: ReadonlySet<string>,
  variables: ReadonlyMap<string, string> | null,
  remote: boolean,
  env: EnvSource,
): boolean {
  let counter = 0;
  for (const original of files) {
    const raw = pythonStrip(original);
    let path = pythonStripChars(raw, "'\"");
    if (BRACES_OR_SUBSTITUTION.test(path)) return true;
    if (VARIABLE_START.test(path)) {
      const resolved = onePathFromVariable(raw, path, dynamic, variables, env);
      if (resolved === null) return true;
      path = resolved;
    }
    if (GLOB_ANY.test(path)) {
      if (remote) return true;
      let expanded = expandUser(path, env["HOME"]);
      if (!expanded.startsWith("/") && cwd) expanded = joinPath(cwd, expanded);
      counter += globPaths(expanded, expanded.includes("**")).length;
    } else {
      counter++;
    }
    if (counter > limit) return true;
  }
  return false;
}

/** Funkcja dotyczy: przypisania zmiennych napisane w poleceniu (`X=wartość`, `export X=…`). */
function assignments(text: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const fragment of fragments(normalize(withoutHeredoc(text)))) {
    for (const words of segments(fragment)) {
      for (const word of words) {
        const found = ASSIGNMENT_WORD.exec(word);
        if (found) result.set(found[1] as string, pythonStripChars(found[2] as string, "'\""));
      }
    }
  }
  return result;
}

/**
 * Funkcja dotyczy: cel zapisu po rozwinięciu `~` i zmiennych (z przypisań polecenia, potem ze środowiska hooka).
 */
function expandTarget(target: string, variables: ReadonlyMap<string, string> | null, env: EnvSource): string {
  const home = env["HOME"];
  let current = expandUser(pythonStripChars(target, "'\""), home);
  for (let round = 0; round < 3; round++) {
    const next = expandUser(
      current.replace(VARIABLE_SHELL, (_whole: string, first?: string, second?: string) => {
        const variable = (first || second) as string;
        const value = variables?.has(variable) ? (variables.get(variable) as string) : env[variable];
        return value !== undefined && !value.includes("\x00") ? value : "\x00";
      }),
      home,
    );
    if (next === current) break;
    current = next;
  }
  return current.replace(SUBSTITUTION_IN_TARGET, "\x00");
}

export {
  MISSING_TARGET,
  SUDO,
  SHELL,
  INTERPRETERS,
  VARIABLE_SHELL,
  REDIRECT_OR_INPUT,
  trustedContentFromEnv,
  analysisLimit,
  name,
  core,
  normalize,
  subcommands,
  commands,
  gitSubcommand,
  redirectsWithOperator,
  redirects,
  positionalArguments,
  inBackground,
  tooLargeToAnalyse,
  loops,
  heredocuments,
  builtinCode,
  trustedTool,
  scriptFiles,
  loopVariables,
  manyFiles,
  assignments,
  expandTarget,
  isSystemError,
};
export type { ParsedCommand, ParseDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
