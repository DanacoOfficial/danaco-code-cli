// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł guardu sekretów (hook PreToolUse, grupa GUARD). Odpowiada za rozpoznanie typowych dróg
// wypisania sekretu: podglądu pliku z kluczem, wyszukiwania w nim, wypisania zmiennych środowiska
// i odczytu pliku poświadczeń. Dostarcza też prymitywy rozbioru polecenia powłoki wspólne dla
// pozostałych guardów. Port `guards/secrets_guard.py` serwera.

import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import type { EnvSource } from "../../../config/index.ts";
import { codePointLength } from "../../../shared/index.ts";
import { answered, passed } from "../hook-run.ts";
import type { HookRun } from "../hook-run.ts";
import type { HookMessages, HookOutput } from "../messages.ts";
import { expandUser, joinPath } from "../python-path.ts";
import {
  PYTHON_SPACE_CLASS,
  PYTHON_WORD_CLASS,
  pythonSplit,
  pythonStr,
  pythonStrip,
  pythonStripChars,
} from "../python-format.ts";

// --- Wyrażenia regularne w składni Pythona ---
/** Znaki, których ucieczka zostaje także w trybie Unicode wyrażeń JavaScript. */
const SYNTAX_CHARACTERS = "^$\\.*+?()[]{}|/";

/**
 * Tłumaczy wzorzec modułu `re` Pythona na wzorzec JavaScript w trybie Unicode: `\s`, `\w`, `\d`
 * i `\b` dostają klasy Pythona, `.` pomija tylko `\n`, a `$` dopuszcza końcowy `\n`.
 */
function translatePattern(source: string): string {
  const space = PYTHON_SPACE_CLASS;
  const word = PYTHON_WORD_CLASS;
  const boundary = `(?:(?<=[${word}])(?![${word}])|(?<![${word}])(?=[${word}]))`;
  const notBoundary = `(?:(?<=[${word}])(?=[${word}])|(?<![${word}])(?![${word}]))`;
  let out = "";
  let inClass = false;
  for (let index = 0; index < source.length; index++) {
    const char = source[index] ?? "";
    if (char === "\\") {
      const next = source[index + 1] ?? "";
      index++;
      if (next === "s") out += inClass ? space : `[${space}]`;
      else if (next === "S") out += inClass ? "\\S" : `[^${space}]`;
      else if (next === "w") out += inClass ? word : `[${word}]`;
      else if (next === "W") out += inClass ? "\\W" : `[^${word}]`;
      else if (next === "d") out += "\\p{Nd}";
      else if (next === "D") out += "\\P{Nd}";
      else if (next === "b" && !inClass) out += boundary;
      else if (next === "B" && !inClass) out += notBoundary;
      else if (next === "-") out += inClass ? "\\-" : "-";
      else if (SYNTAX_CHARACTERS.includes(next) || /[A-Za-z0-9]/.test(next)) out += "\\" + next;
      else out += next;
      continue;
    }
    if (inClass) {
      if (char === "]") inClass = false;
      out += char;
      continue;
    }
    if (char === "[") {
      inClass = true;
      out += char;
      if (source[index + 1] === "^") {
        out += "^";
        index++;
      }
      if (source[index + 1] === "]") {
        out += "\\]";
        index++;
      }
      continue;
    }
    if (char === ".") out += "[^\\n]";
    else if (char === "$") out += "(?=\\n?(?![\\s\\S]))";
    else out += char;
  }
  return out;
}

/** Buduje wyrażenie JavaScript ze wzorca Pythona; flagę `u` dodaje zawsze. */
function pyRe(source: string, flags = ""): RegExp {
  return new RegExp(translatePattern(source), flags.includes("u") ? flags : flags + "u");
}

/** Zwraca kopię wyrażenia z flagą `g` do wyszukiwania wszystkich trafień. */
function globalRe(pattern: RegExp): RegExp {
  return new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g");
}

/** Dopasowuje od początku tekstu, jak `re.match` Pythona. */
function pyMatch(pattern: RegExp, text: string): RegExpExecArray | null {
  const sticky = new RegExp(pattern.source, pattern.flags.replace("g", "") + "y");
  return sticky.exec(text);
}

/** Dopasowuje cały tekst, jak `re.fullmatch` Pythona. */
function pyFullMatch(pattern: RegExp, text: string): boolean {
  return new RegExp("^(?:" + pattern.source + ")(?![\\s\\S])", pattern.flags.replace("g", "")).test(text);
}

/** Zwraca ostatni człon po ukośniku, jak `tekst.rsplit("/", 1)[-1]`. */
function lastPart(text: string): string {
  return text.slice(text.lastIndexOf("/") + 1);
}

/** Obcina końcowe ukośniki, jak `tekst.rstrip("/")`. */
function stripTrailingSlashes(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === "/") end--;
  return text.slice(0, end);
}

/** Zwraca katalog ścieżki jak `os.path.dirname`. */
function directoryName(path: string): string {
  const head = path.slice(0, path.lastIndexOf("/") + 1);
  return head && !/^\/+$/.test(head) ? stripTrailingSlashes(head) : head;
}

/** Czy wartość z JSON jest prawdziwa w rozumieniu Pythona (`x or domyślna`). */
function pythonTruthy(value: unknown): boolean {
  if (value === null || value === undefined || value === false || value === 0 || value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}

/** Czy wartość jest słownikiem JSON. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// --- Zależności systemowe guardów ---
/** Dostęp guardów do systemu plików i gita; w testach zastępowany przez mock. */
interface GuardSystem {
  /** Czy ścieżka jest zwykłym plikiem (jak `os.path.isfile`). */
  isFile(path: string): boolean;
  /** Czy ścieżka jest katalogiem (jak `os.path.isdir`). */
  isDir(path: string): boolean;
  /** Czy ścieżka istnieje (jak `os.path.exists`). */
  exists(path: string): boolean;
  /** Tryb pliku z `os.stat` albo `undefined` przy błędzie. */
  mode(path: string): number | undefined;
  /** Czy git śledzi plik `name` w katalogu `directory` (`git ls-files --error-unmatch`). */
  gitTracked(directory: string, name: string): boolean;
  /** Treść pliku tekstowego; błąd odczytu zgłasza wyjątek. */
  readText(path: string): string;
}

/** Kontekst oceny: komunikaty, środowisko, system i katalog roboczy zdarzenia. */
interface GuardContext {
  messages: HookMessages;
  env: EnvSource;
  system: GuardSystem;
  cwd: string;
}

/** Zwraca dane `stat` ścieżki albo `undefined` przy błędzie. */
function statOf(path: string): ReturnType<typeof statSync> | undefined {
  try {
    return statSync(path);
  } catch {
    return undefined;
  }
}

/** Zwraca dostęp do prawdziwego systemu plików i gita (limit gita 3 s, jak na serwerze). */
function nodeGuardSystem(): GuardSystem {
  return {
    isFile: (path) => statOf(path)?.isFile() ?? false,
    isDir: (path) => statOf(path)?.isDirectory() ?? false,
    exists: (path) => statOf(path) !== undefined,
    mode: (path) => {
      const found = statOf(path);
      return found === undefined ? undefined : Number(found.mode);
    },
    gitTracked: (directory, name) => {
      try {
        const run = spawnSync("git", ["-C", directory, "ls-files", "--error-unmatch", name], {
          stdio: "ignore",
          timeout: 3000,
        });
        return run.status === 0;
      } catch {
        return false;
      }
    },
    readText: (path) => readFileSync(path, "utf8"),
  };
}

// --- Polecenia i nazwy sekretów ---
/** Polecenia, które wypisują zawartość pliku podanego w argumencie. */
const PREVIEWS: ReadonlySet<string> = new Set([
  "cat", "tac", "less", "more", "head", "tail", "bat", "batcat", "nl", "strings",
  "xxd", "hexdump", "od", "base64", "zcat", "zless", "column", "jq", "yq",
  "sort", "uniq", "paste", "diff", "rev", "fold", "pr", "expand", "iconv", "awk", "gawk", "mawk",
]);
/** Program awk wypisujący tylko nazwy (pierwsze pole), np. `awk -F= '{print $1}' plik.env`. */
const AWK_NAMES_ONLY = pyRe(String.raw`^\s*(/[^/]*/\s*)?\{\s*print\s+\$1\s*;?\s*\}\s*$`);
/** Wyszukiwarki: wypisują pasujące wiersze, więc sekret wycieka, gdy wzorzec go dotyczy. */
const SEARCHERS: ReadonlySet<string> = new Set(["grep", "egrep", "fgrep", "rg", "ag"]);
/** Przełączniki wyszukiwarek, przy których nie wypisuje się treści wierszy. */
const WITHOUT_CONTENT: ReadonlySet<string> = new Set([
  "-c", "--count", "-l", "--files-with-matches", "-L", "--files-without-match", "-q", "--quiet", "--silent",
]);
/** Przedrostki, po których dopiero stoi właściwe polecenie. */
const PREFIXES: ReadonlySet<string> = new Set([
  "sudo", "doas", "nice", "ionice", "nohup", "time", "command", "exec", "stdbuf", "setsid", "timeout",
]);
/** Opcje przedrostków, po których stoi wartość (`sudo -u konto`, `nice -n 5`). */
const PREFIX_OPTIONS_WITH_VALUE: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["sudo", new Set(["-u", "-g", "-C", "-h", "-p", "-r", "-t", "-T", "-U", "-D", "-R", "--user", "--group",
    "--close-from", "--host", "--prompt", "--role", "--type", "--command-timeout", "--other-user", "--chdir",
    "--chroot"])],
  ["doas", new Set(["-u", "-C"])],
  ["nice", new Set(["-n", "--adjustment"])],
  ["ionice", new Set(["-c", "-n", "-p", "-P", "-u", "--class", "--classdata"])],
  ["timeout", new Set(["-s", "-k", "--signal", "--kill-after"])],
  ["stdbuf", new Set(["-i", "-o", "-e"])],
  ["time", new Set(["-f", "-o", "--format", "--output"])],
  ["exec", new Set(["-a"])],
]);

/** Nazwa sekretu w tekście (zmienna, wzorzec wyszukiwania). */
const RAW_SECRET_NAME = pyRe(
  String.raw`(TOKEN|SECRET|SEKRET|KLUCZ|HASLO|HASŁO|PASSWORD|PASSWD|PASS\b|API_?KEY|PRIVATE)`,
  "i",
);
/** Zmienna ze ścieżką do sekretu (`…_KLUCZ_PLIK`, `…_TOKEN_FILE`) sama sekretem nie jest. */
const VARIABLE_WITH_PATH = pyRe(
  String.raw`(TOKEN|SECRETS?|SEKRETY?|KLUCZE?|HASLO|PASSWORD)_(FILE|PLIK|DIR|PATH|SCIEZKA|KATALOG)`,
  "gi",
);

/** Czy tekst zawiera nazwę sekretu z pominięciem nazw zmiennych wskazujących ścieżkę. */
function secretName(text: string): boolean {
  return RAW_SECRET_NAME.test(text.replace(VARIABLE_WITH_PATH, ""));
}

/** Rozszerzenia wzorców i szablonów, które nie są sekretami. */
const EXPLICIT_PATTERNS = pyRe(String.raw`\.(example|szablon|template|wzor|wzór|sample|dist)$`, "i");
/** Rozszerzenia plików kodu i dokumentacji. */
const CODE_FILES = pyRe(String.raw`\.(py|ts|tsx|js|mjs|cjs|md|sh|go|rs|java|kt|html|css|lock)$`, "i");
/** Słowo-sekret jako osobny człon nazwy pliku (`huggingface-token`, `db-haslo`, `sekrety.log`). */
const SECRET_FILE_NAME = pyRe(
  String.raw`(^|[-_.])(klucz|haslo|hasło|sekret|sekrety|secret|secrets|token|credential|credentials|password|passwd)([-_.]|$)`,
  "i",
);
/** Jawne pliki katalogu `.ssh`. */
const SSH_EXPLICIT: ReadonlySet<string> = new Set(["config", "known_hosts", "known_hosts.old", "authorized_keys"]);
/** Wykazy i opisy katalogów sekretów: zawierają tylko ścieżki i role, bez wartości. */
const SECRET_DESCRIPTIONS: ReadonlySet<string> = new Set([
  "key-index.md", "key-index-short.md", "key-indeks.md", "key-indeks-krotki.md", "README.md",
  "secrets-descriptions.tsv",
]);

/** Wzorce ścieżek używane w ocenie pliku sekretu. */
const PATH_RULES = {
  secretsDirectory: pyRe(String.raw`(^|/)(sekrety|secrets)(/|$)`),
  serviceConfig: pyRe(String.raw`^/danaco-[a-z]+/danaco-services/[^/]+/config/`),
  sshDirectory: pyRe(String.raw`(^|/)\.ssh/?$`),
  hiddenSecrets: pyRe(String.raw`(^|/)\.?sekrety(/|$)`),
  sshFile: pyRe(String.raw`(^|/)\.ssh/`),
  envFile: pyRe(String.raw`(^|/)(\.env(\.[^/]+)?|[^/]+\.env)$`),
  keyFile: pyRe(String.raw`\.(pem|key|p12|pfx|jks|keystore)$`, "i"),
  claudeSettings: pyRe(String.raw`(^|/)\.claude/settings(\.local)?\.json$|(^|/)\.claude\.json$`),
  credentials: pyRe(String.raw`(^|/)(\.credentials\.json|\.claude-custom-oauth\.json)$`),
  netrc: pyRe(
    String.raw`(^|/)(\.netrc|\.pgpass|\.git-credentials|\.npmrc)$|/\.config/gh/hosts\.yml$|/\.docker/config\.json$`,
  ),
  procEnviron: pyRe(String.raw`^/proc/[^/]+/environ$`),
  envName: pyRe(String.raw`\.env$`),
  keysDirectory: pyRe(String.raw`/(klucze|sekrety|secrets|keys)/`, "i"),
};

// --- Ocena ścieżki pliku ---
/** Czy argument wskazuje plik z sekretem (klucz, hasło, plik środowiska, poświadczenia). */
function secretPath(argument: string, context: GuardContext): boolean {
  const arg = pythonStripChars(pythonStrip(argument), "'\"");
  if (!arg || arg.startsWith("-")) return false;
  if (EXPLICIT_PATTERNS.test(arg)) return false;
  const name = lastPart(stripTrailingSlashes(arg));
  if (SECRET_DESCRIPTIONS.has(name) && PATH_RULES.secretsDirectory.test(arg)) return false;
  if (arg.startsWith("/etc/danaco/") || pyMatch(PATH_RULES.serviceConfig, arg)) return !explicitForAll(arg, name, context);
  if (arg === "/etc/shadow" || arg === "/etc/gshadow" || arg.startsWith("/etc/ssl/private/")) return true;
  if (arg === "/etc/passwd" || arg === "/etc/group" || arg.startsWith("/etc/pam.d/")) return false;
  if (PATH_RULES.sshDirectory.test(arg) || PATH_RULES.hiddenSecrets.test(arg)) return true;
  if (PATH_RULES.sshFile.test(arg)) return !(SSH_EXPLICIT.has(name) || name.endsWith(".pub"));
  if (PATH_RULES.envFile.test(arg)) return !trackedInGit(arg, context);
  if (PATH_RULES.keyFile.test(arg)) return true;
  if (PATH_RULES.claudeSettings.test(arg)) return true;
  if (PATH_RULES.credentials.test(arg)) return true;
  if (PATH_RULES.netrc.test(arg)) return true;
  if (PATH_RULES.procEnviron.test(arg)) return true;
  if (!CODE_FILES.test(name) && SECRET_FILE_NAME.test(name)) return !trackedInGit(arg, context);
  return false;
}

/**
 * Czy plik w `/etc/danaco` albo w `config/` usługi jest czytelny dla każdego konta (plik jawny).
 */
function explicitForAll(arg: string, name: string, context: GuardContext): boolean {
  if (PATH_RULES.envName.test(name) || (!CODE_FILES.test(name) && SECRET_FILE_NAME.test(name))) return false;
  if (PATH_RULES.keysDirectory.test(arg)) return false;
  if (!context.system.isFile(arg)) return false;
  const mode = context.system.mode(arg);
  return mode !== undefined && (mode & 0o004) !== 0;
}

/** Czy git śledzi plik: plik w repozytorium to konfiguracja, nie sekret. */
function trackedInGit(arg: string, context: GuardContext): boolean {
  let path = expandUser(arg, context.env["HOME"]);
  if (!path.startsWith("/") && context.cwd) path = joinPath(context.cwd, path);
  if (!context.system.isFile(path)) return false;
  return context.system.gitTracked(directoryName(path) || ".", lastPart(path));
}

// --- Rozbiór polecenia powłoki ---
/** Znacznik dokumentu „here” w wierszu polecenia. */
const HEREDOC_MARKER = pyRe(String.raw`<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?`, "g");

/** Usuwa treść dokumentów „here” (to, co idzie do pliku, nie jest wykonywane). */
function withoutHeredoc(text: string): string {
  const result: string[] = [];
  const lines = text.split("\n");
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    result.push(line);
    for (const found of line.matchAll(HEREDOC_MARKER)) {
      const marker = found[1] ?? "";
      index++;
      while (index < lines.length && pythonStrip(lines[index] ?? "") !== marker) index++;
    }
    index++;
  }
  return result.join("\n");
}

/** Polecenia, które wykonują swój argument jako kod powłoki (`ssh host '…'`, `bash -c "…"`). */
const EXECUTORS = pyRe(String.raw`(^|[\s/])(ssh|bash|sh|zsh|dash|ksh|su|runuser|eval|watch|parallel)(\s|$)`);
/** Podstawienie polecenia `$(…)` albo w odwrotnych apostrofach. */
const SUBSTITUTION = pyRe(String.raw`\$\(([^()]*)\)|` + "`([^`]*)`", "g");
/** Napis w apostrofach albo w cudzysłowie. */
const QUOTED = pyRe(String.raw`'([^']*)'|"((?:[^"\\]|\\.)*)"`, "g");
/** Znaki, po których zaczyna się nowe polecenie. */
const COMMAND_STARTS = ["|", ";", "&", "\n", "("];

/**
 * Zwraca tekst polecenia i fragmenty, które powłoka naprawdę wykona: podstawienia zawsze,
 * zawartość cudzysłowu tylko po wykonawcy (ssh, bash -c, eval …).
 */
function fragments(text: string, depth = 0): string[] {
  const result = [text];
  if (depth >= 3) return result;
  for (const found of text.matchAll(SUBSTITUTION)) {
    const inner = found[1] !== undefined ? found[1] : found[2];
    if (inner && pythonStrip(inner)) result.push(...fragments(inner, depth + 1));
  }
  for (const found of text.matchAll(QUOTED)) {
    const before = text.slice(0, found.index);
    const start = Math.max(...COMMAND_STARTS.map((char) => before.lastIndexOf(char))) + 1;
    if (!EXECUTORS.test(before.slice(start))) continue;
    const inner = found[1] !== undefined ? found[1] : (found[2] ?? "").replaceAll('\\"', '"');
    if (inner && codePointLength(pythonStrip(inner)) > 1) result.push(...fragments(inner, depth + 1));
  }
  return result;
}

/** Zamiana znaków dzielących polecenie na znaki zastępcze wewnątrz cudzysłowów. */
const HIDE: Readonly<Record<string, string>> = {
  " ": "\x00", "|": "\x01", ";": "\x02", "&": "\x03", "(": "\x04", ")": "\x05", "\n": "\x06", "`": "\x07",
  "$": "\x08",
};
/** Zamiana odwrotna do `HIDE`. */
const REVEAL: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(HIDE).map(([a, b]) => [b, a]));
/** Napis w cudzysłowie do ukrycia operatorów. */
const QUOTED_WHOLE = pyRe(String.raw`'[^']*'|"(?:[^"\\]|\\.)*"`, "g");
/** Operatory powłoki dzielące polecenia. */
const OPERATORS = pyRe(String.raw`\|\||&&|[|;&\n()` + "`" + String.raw`]|\$\(`);

/** Zamienia znaki według słownika. */
function translateChars(text: string, table: Readonly<Record<string, string>>): string {
  let out = "";
  for (const char of text) out += table[char] ?? char;
  return out;
}

/** Zwraca pojedyncze polecenia (po operatorach powłoki) jako listy słów. */
function segments(text: string): string[][] {
  const hidden = text.replace(QUOTED_WHOLE, (match) => translateChars(match, HIDE));
  const result: string[][] = [];
  for (const part of hidden.split(OPERATORS)) {
    const words = pythonSplit(part).map((word) => translateChars(word, REVEAL));
    if (words.length > 0) result.push(words);
  }
  return result;
}

/** Przypisanie zmiennej na początku słowa. */
const ASSIGNMENT = pyRe(String.raw`^[A-Za-z_][A-Za-z0-9_]*=`);
/** Liczba albo czas (`30`, `5s`) jako argument przedrostka. */
const DURATION = pyRe(String.raw`^\d+[smhd]?$`);

/** Pomija przypisania zmiennych i przedrostki (sudo, timeout, env X=1 …). */
function properCommand(words: string[]): string[] {
  let index = 0;
  while (index < words.length) {
    const word = words[index] ?? "";
    const name = lastPart(word);
    if (pyMatch(ASSIGNMENT, word)) {
      index++;
    } else if (PREFIXES.has(name)) {
      index++;
      const withValue = PREFIX_OPTIONS_WITH_VALUE.get(name) ?? new Set<string>();
      while (index < words.length && ((words[index] ?? "").startsWith("-") || pyMatch(DURATION, words[index] ?? ""))) {
        if (words[index] === "--") {
          index++;
          break;
        }
        if (withValue.has(words[index] ?? "") && index + 1 < words.length) index++;
        index++;
      }
    } else if (
      name === "env" &&
      index + 1 < words.length &&
      (pyMatch(ASSIGNMENT, words[index + 1] ?? "") || words[index + 1] === "-i" || words[index + 1] === "-u")
    ) {
      index++;
    } else {
      break;
    }
  }
  return words.slice(index);
}

// --- Rozbiór wyszukiwania ---
/** Opcje wyszukiwarek, po których stoi wartość. */
const OPTIONS_WITH_VALUE: ReadonlySet<string> = new Set([
  "-A", "-B", "-C", "-m", "--max-count", "--include", "--exclude", "--exclude-dir", "-g", "--glob", "-t",
  "--type", "-T", "--type-not", "--color", "--colour", "-d", "-D",
]);
/** Skupione opcje krótkie z `-e` albo `-f`. */
const CLUSTERED_PATTERN_OPTION = pyRe(String.raw`^-[A-Za-z]*[ef]`);

/** Wynik rozbioru wyszukiwania: wzorce, pliki i flagi. */
interface ParsedSearch {
  patterns: string[];
  files: string[];
  flags: Set<string>;
}

/**
 * grep/rg: wzorce (pierwszy argument albo `-e`), pliki (reszta) i flagi (`-c`, `-v`, `--count` …).
 */
function parseSearch(args: string[]): ParsedSearch {
  const patterns: string[] = [];
  const positional: string[] = [];
  const flags = new Set<string>();
  let fromOption = false;
  let index = 0;
  while (index < args.length) {
    const arg = args[index] ?? "";
    if (arg === "--") {
      positional.push(...args.slice(index + 1));
      break;
    }
    if ((arg === "-e" || arg === "--regexp") && index + 1 < args.length) {
      patterns.push(args[index + 1] ?? "");
      fromOption = true;
      index += 2;
      continue;
    }
    if (arg === "-f" || arg === "--file") {
      fromOption = true;
      index += 2;
      continue;
    }
    if (arg.startsWith("--regexp=")) {
      patterns.push(arg.slice(arg.indexOf("=") + 1));
      fromOption = true;
    } else if (arg.startsWith("--file=")) {
      fromOption = true;
    } else if (pyMatch(CLUSTERED_PATTERN_OPTION, arg) && !arg.startsWith("--")) {
      const position = Math.min(...[arg.indexOf("e", 1), arg.indexOf("f", 1)].filter((found) => found > 0));
      for (const char of arg.slice(1, position)) flags.add(char);
      let value = arg.slice(position + 1);
      if (!value && index + 1 < args.length) {
        index++;
        value = args[index] ?? "";
      }
      if (arg[position] === "e") patterns.push(value);
      fromOption = true;
    } else if (OPTIONS_WITH_VALUE.has(arg)) {
      index += 2;
      continue;
    } else if (arg.startsWith("--")) {
      flags.add(arg.split("=")[0] ?? arg);
    } else if (arg.startsWith("-") && codePointLength(arg) > 1) {
      for (const char of Array.from(arg).slice(1)) flags.add(char);
    } else {
      positional.push(arg);
    }
    index++;
  }
  if (!fromOption && positional.length > 0) patterns.push(positional.shift() ?? "");
  return { patterns, files: positional, flags };
}

// --- Ocena pojedynczego polecenia ---
/** Decyzja guardu: rodzaj (`deny`) i powód. */
type GuardVerdict = [string, string];

/** Flagi wyszukiwarki wypisujące wyłącznie liczbę albo nazwy plików. */
const COUNT_FLAGS = [
  "c", "l", "L", "q", "--count", "--files-with-matches", "--files-without-match", "--quiet", "--silent",
];
/** Katalogi kluczy i sekretów, w których każdy wzorzec może wypisać sekret. */
const KEY_DIRECTORIES = pyRe(
  String.raw`(^|/)\.ssh(/|$)|(^|/)\.?sekrety(/|$)|^/etc/danaco/(secrets|klucze|keys)(/|$)`,
);
/** Test obecności zmiennej (`[ -n "$TOKEN" ]`) usuwany przed oceną echo. */
const PRESENCE_TEST = pyRe(String.raw`(\[\[?|test)\s+-[nz]\s+"?\$\{?[A-Za-z_][A-Za-z0-9_]*\}?"?`, "g");
/** Odwołanie do zmiennej w argumencie echo. */
const VARIABLE_REFERENCE = pyRe(String.raw`\$\{?([A-Za-z_][A-Za-z0-9_]*)`, "g");
/** Przekierowania wyniku do `/dev/null` zapisane jednym słowem. */
const NULL_REDIRECTS = [">/dev/null", "1>/dev/null", "&>/dev/null"];
/** Operatory przekierowania wyniku stojące przed osobnym słowem celu. */
const REDIRECT_OPERATORS = [">", "1>", "&>"];

/** Ocenia jedno polecenie (listę słów); zwraca decyzję albo `null`. */
function evaluateSegment(words: string[], context: GuardContext): GuardVerdict | null {
  const command = properCommand(words);
  if (command.length === 0) return null;
  const msg = (key: string, values: Record<string, string> = {}): string => context.messages.text(key, values);
  const name = lastPart(command[0] ?? "");
  const args = command.slice(1).map((arg) => pythonStripChars(arg, "'\""));

  if (name === "jq" || name === "yq") {
    const filters = args.filter((arg) => !arg.startsWith("-") && !secretPath(arg, context));
    const filter = filters.length > 0 ? (filters[0] ?? "") : ".";
    const stripped = pythonStrip(filter);
    if (stripped !== "." && stripped !== "" && !secretName(filter) && !filter.includes("env")) return null;
  }
  const toNull =
    args.some((arg) => NULL_REDIRECTS.includes(arg)) ||
    args.some((arg, index) => REDIRECT_OPERATORS.includes(arg) && index + 1 < args.length && args[index + 1] === "/dev/null");
  if ((PREVIEWS.has(name) || name === "sed") && toNull) return null;
  if (PREVIEWS.has(name) || (name === "sed" && !args.some((arg) => arg.startsWith("-i") || arg === "--in-place"))) {
    if (name === "cat" && args.some((arg) => arg.startsWith(">"))) return null;
    if (name === "awk" || name === "gawk" || name === "mawk") {
      const program = args.filter((arg) => !arg.startsWith("-") && !secretPath(arg, context)).slice(0, 1);
      if (program.length > 0 && pyMatch(AWK_NAMES_ONLY, program[0] ?? "")) return null;
    }
    for (const arg of args)
      if (secretPath(arg, context)) return ["deny", msg("guard.secrets.preview", { program: name, path: arg })];
  }
  if (SEARCHERS.has(name)) {
    const { patterns, files, flags } = parseSearch(args);
    const secret = files.filter((file) => secretPath(file, context));
    const countOnly = COUNT_FLAGS.some((flag) => flags.has(flag));
    const inverted = flags.has("v") || flags.has("--invert-match");
    const keys = secret.some((file) => KEY_DIRECTORIES.test(file));
    const anyPattern = keys || inverted || patterns.length === 0 || patterns.some((pattern) => secretName(pattern));
    if (secret.length > 0 && !countOnly && anyPattern)
      return ["deny", msg("guard.secrets.search", { program: name, path: secret[0] ?? "" })];
  }

  if ((name === "env" || name === "printenv") && args.filter((arg) => !arg.startsWith("-")).length === 0)
    return ["deny", msg("guard.secrets.environment")];
  const showsToken =
    (args[0] === "auth" && args[1] === "token") ||
    (args[0] === "auth" && args[1] === "status" && args.slice(2).some((arg) => arg === "-t" || arg === "--show-token"));
  if (name === "gh" && showsToken) return ["deny", msg("guard.secrets.gh_token")];
  if (name === "printenv" && args.some((arg) => secretName(arg))) return ["deny", msg("guard.secrets.printenv")];
  const withoutNames = args.filter((arg) => !arg.startsWith("-")).length === 0;
  if (
    (name === "set" && args.length === 0) ||
    (name === "export" && withoutNames && args.every((arg) => arg === "-p")) ||
    ((name === "declare" || name === "typeset") && withoutNames && args.every((arg) => ["-p", "-x", "-px", "-xp"].includes(arg)))
  )
    return ["deny", msg("guard.secrets.all_variables", { command: command.join(" ") })];
  if (name === "echo" || name === "printf") {
    for (const original of args) {
      const arg = original.replace(PRESENCE_TEST, "");
      for (const found of arg.matchAll(VARIABLE_REFERENCE)) {
        const variable = found[1] ?? "";
        if (secretName(variable) && !arg.includes("${#" + variable))
          return ["deny", msg("guard.secrets.echo", { program: name, variable })];
      }
    }
  }
  return null;
}

// --- Odczyt sekretu w kodzie ---
/** Odczyt treści pliku w kodzie (Python, Node, Ruby, PHP, Perl, powłoka). */
const CODE_READ = pyRe(
  String.raw`\.read(lines|_text|_bytes)?\s*\(|readFileSync|readFile\s*\(|createReadStream|File\.read|IO\.read|` +
    String.raw`file_get_contents|\bslurp\b|\bjson\.load\s*\(|\byaml\.(safe_)?load\s*\(|\btomllib\.load\s*\(|` +
    String.raw`\bfor\s+\w+\s+in\s+open\s*\(|<\s*\$|\bcat\s`,
);
/** Ścieżka w kodzie: napis w cudzysłowie albo słowo ze znakiem `/` lub kropką na początku. */
const PATH_IN_CODE = pyRe(String.raw`['"]([^'"\n]{1,300})['"]|(?<![\w$])((?:~|\.{0,2})/[\w./@+-]+|\.env\b)`, "g");
/** Wypisanie na ekran w kodzie. */
const CODE_PRINTING = pyRe(
  String.raw`\b(print|console\.(log|info|error)|puts|echo|printf|sys\.stdout\.write|pprint|say)\b`,
);
/** Postać kandydata na ścieżkę w kodzie. */
const CODE_PATH_SHAPE = pyRe(String.raw`[~\w./@+-]*/[\w./@+-]*|[\w./@+-]*\.env`);

/**
 * Zwraca ścieżkę pliku z sekretem, którego treść kod podany wprost wypisuje na ekran, albo `null`.
 */
function codeReadsSecret(code: string, context: GuardContext): string | null {
  for (const statement of (code || "").split(/[\n;]/)) {
    if (!(CODE_READ.test(statement) && CODE_PRINTING.test(statement))) continue;
    for (const found of statement.matchAll(PATH_IN_CODE)) {
      const candidate = pythonStrip(found[1] || found[2] || "");
      if (!pyFullMatch(CODE_PATH_SHAPE, candidate)) continue;
      if (candidate.startsWith("/")) {
        const first = candidate.replace(/^\/+/, "").split("/")[0] ?? "";
        if (!context.system.isDir("/" + first)) continue;
      }
      if (!candidate.startsWith("-") && secretPath(candidate, context)) return candidate;
    }
  }
  return null;
}

// --- Plik poświadczeń i ocena całego polecenia ---
/** Plik poświadczeń Code CLI w katalogu konfiguracji konta albo sesji. */
const CREDENTIALS_FILE = pyRe(String.raw`(?:^|[\s/'"=:(` + "`" + String.raw`])(\.credentials\.json)(?![\w.-])`);
/** Programy, które sprawdzają wyłącznie obecność albo metadane pliku. */
const METADATA_ONLY: ReadonlySet<string> = new Set(["ls", "stat", "test", "[", "[[", "file", "du"]);

/** Zwraca słowo z plikiem poświadczeń, gdy polecenie czyta, kopiuje albo przetwarza plik. */
function credentialsAccess(text: string): string | null {
  if (!CREDENTIALS_FILE.test(text)) return null;
  for (const fragment of fragments(text)) {
    if (!CREDENTIALS_FILE.test(fragment)) continue;
    for (const words of segments(fragment)) {
      if (!words.some((word) => CREDENTIALS_FILE.test(" " + word))) continue;
      const proper = properCommand(words);
      const command = proper.length > 0 ? proper : words;
      if (command.length > 0 && METADATA_ONLY.has(lastPart(command[0] ?? ""))) continue;
      return words.find((word) => CREDENTIALS_FILE.test(" " + word)) ?? null;
    }
  }
  return null;
}

/** Ocenia całe polecenie powłoki; odmowa ma pierwszeństwo przed innymi wynikami. */
function evaluate(command: string, context: GuardContext): GuardVerdict | null {
  const text = withoutHeredoc(command);
  const credentials = credentialsAccess(command);
  if (credentials) return ["deny", context.messages.text("guard.secrets.credentials", { path: credentials })];
  let strongest: GuardVerdict | null = null;
  for (const fragment of fragments(text)) {
    for (const words of segments(fragment)) {
      const result = evaluateSegment(words, context);
      if (result && result[0] === "deny") return result;
      if (result && strongest === null) strongest = result;
    }
  }
  return strongest;
}

// --- Hook PreToolUse ---
/** Zależności hooka guardu: komunikaty, środowisko i opcjonalny dostęp do systemu. */
interface GuardHookDeps {
  messages: HookMessages;
  env: EnvSource;
  system?: GuardSystem;
}

/** Narzędzia powłoki, których pole `command` jest oceniane. */
const SHELL_TOOLS: ReadonlySet<string> = new Set(["Bash", "PowerShell", "Monitor"]);
/** Pola poleceń narzędzi MCP w kolejności sprawdzania. */
const MCP_COMMAND_FIELDS = ["command", "cmd", "script", "polecenie"];

/** Zwraca polecenie z wejścia narzędzia powłoki albo MCP; inne narzędzia dają `null`. */
function commandOfTool(tool: string, input: Record<string, unknown>): string | null {
  if (SHELL_TOOLS.has(tool)) return pythonStr(pythonTruthy(input["command"]) ? input["command"] : "");
  if (tool.startsWith("mcp__")) {
    for (const field of MCP_COMMAND_FIELDS) {
      const value = input[field];
      if (typeof value === "string") return value;
    }
  }
  return null;
}

/** Zwraca pierwszą prawdziwą wartość pól, jak łańcuch `a or b or c` Pythona. */
function firstTruthy(input: Record<string, unknown>, fields: string[]): unknown {
  let value: unknown = undefined;
  for (const field of fields) {
    value = input[field];
    if (pythonTruthy(value)) return value;
  }
  return value;
}

/** Zwraca napis pola zdarzenia według `str(x or "")` Pythona. */
function textField(source: Record<string, unknown>, field: string): string {
  return pythonStr(pythonTruthy(source[field]) ? source[field] : "");
}

/** Czy narzędzie czyta plik (Read, NotebookRead albo odczyt przez MCP). */
function isReadTool(tool: string): boolean {
  if (tool === "Read" || tool === "NotebookRead") return true;
  return tool.startsWith("mcp__") && ["Read", "danaco_read"].includes(tool.slice(tool.lastIndexOf("__") + 2));
}

/** Buduje wynik decyzji hooka w kształcie PreToolUse. */
function decisionOutput(decision: string, reason: string): HookOutput {
  return {
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: decision, permissionDecisionReason: reason },
  };
}

/** Odczytuje ze zdarzenia nazwę narzędzia, jego wejście (słownik) i kontekst oceny. */
function eventParts(event: unknown, deps: GuardHookDeps): [string, Record<string, unknown>, GuardContext] {
  if (!isRecord(event)) throw new TypeError("event is not an object");
  const rawInput = pythonTruthy(event["tool_input"]) ? event["tool_input"] : {};
  const context: GuardContext = {
    messages: deps.messages,
    env: deps.env,
    system: deps.system ?? nodeGuardSystem(),
    cwd: textField(event, "cwd"),
  };
  return [textField(event, "tool_name"), isRecord(rawInput) ? rawInput : {}, context];
}

/**
 * Uruchamia guard sekretów dla zdarzenia PreToolUse. Usterka przepuszcza polecenie bez treści,
 * tak jak samodzielny guard na serwerze.
 */
function secretsGuardHook(event: unknown, deps: GuardHookDeps): HookRun {
  let result: GuardVerdict | null;
  try {
    const [tool, input, context] = eventParts(event, deps);
    const command = commandOfTool(tool, input);
    if (command !== null) {
      result = evaluate(command, context);
    } else if (isReadTool(tool)) {
      const found = firstTruthy(input, ["file_path", "notebook_path", "path"]);
      const path = pythonStr(pythonTruthy(found) ? found : "");
      result =
        path && secretPath(path, context)
          ? ["deny", deps.messages.text("guard.secrets.read_tool_short", { tool, path })]
          : null;
    } else {
      return passed();
    }
  } catch {
    return passed();
  }
  if (!result) return passed();
  const [decision, reason] = result;
  return answered(decisionOutput(decision, deps.messages.text("guard.secrets.hook_reason", { reason })));
}

/** Wiąże ocenę polecenia i ścieżki z zależnościami; katalog roboczy podaje wywołujący. */
function bindSecretsGuard(deps: GuardHookDeps): {
  evaluate(command: string, cwd: string): GuardVerdict | null;
  secretPath(path: string, cwd: string): boolean;
} {
  const system = deps.system ?? nodeGuardSystem();
  const context = (cwd: string): GuardContext => ({ messages: deps.messages, env: deps.env, system, cwd });
  return {
    evaluate: (command, cwd) => evaluate(command, context(cwd)),
    secretPath: (path, cwd) => secretPath(path, context(cwd)),
  };
}

export {
  PREVIEWS,
  PREFIXES,
  PREFIX_OPTIONS_WITH_VALUE,
  SEARCHERS,
  WITHOUT_CONTENT,
  CODE_FILES,
  SECRET_FILE_NAME,
  EXECUTORS,
  translatePattern,
  pyRe,
  globalRe,
  pyMatch,
  pyFullMatch,
  lastPart,
  stripTrailingSlashes,
  directoryName,
  pythonTruthy,
  isRecord,
  firstTruthy,
  textField,
  commandOfTool,
  isReadTool,
  decisionOutput,
  eventParts,
  nodeGuardSystem,
  secretName,
  secretPath,
  explicitForAll,
  trackedInGit,
  withoutHeredoc,
  fragments,
  segments,
  properCommand,
  parseSearch,
  evaluateSegment,
  codeReadsSecret,
  credentialsAccess,
  evaluate,
  secretsGuardHook,
  bindSecretsGuard,
};
export type { GuardSystem, GuardContext, GuardVerdict, ParsedSearch, GuardHookDeps };
