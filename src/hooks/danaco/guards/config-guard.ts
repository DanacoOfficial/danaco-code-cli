// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: config-guard (sektor guardów hooków Danaco Code).
// Odpowiedzialność: moduł stanowi guard konfiguracji serwera, uruchamiany przez guard narzędzi
//   (grupa GUARD). Chroni pliki guardów, pakiety oraz konfigurację menedżerów apt i dpkg,
//   konfigurację zarządzaną Code CLI, hasło dostępu oraz katalogi konfiguracji i sekretów.
//   Odmawia obejść konfiguracji apt i dpkg oraz wywołań programu hasła i poleceń /auth.
// Zależności: moduł konfiguracji zmiennych środowiskowych, moduły formatowania i ścieżek
//   zgodnych z Pythonem oraz wspólna warstwa guardów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineGroup, readGroup } from "../../../config/index.ts";
import { configHome } from "../../../config/platform.ts";
import { isServerProfile } from "../../../config/profile.ts";
import { pythonSplit, pythonStr, pythonStrip, pythonStripChars } from "../python-format.ts";
import { expandUser, joinPath, normalizePath } from "../python-path.ts";
import {
  commandOfTool,
  firstTruthy,
  fragments,
  lastPart,
  properCommand,
  pyMatch,
  pyRe,
  segments,
  withoutHeredoc,
} from "./secrets-guard.ts";
import type { GuardContext } from "./secrets-guard.ts";

/**
 * Grupa zmiennych GUARD_CONFIG: ścieżka gniazda usługi hasła. Wartość jest parametrem
 * konfiguracji ze zdefiniowaną wartością domyślną.
 */
const GUARD_CONFIG = defineGroup("GUARD_CONFIG", {
  PASSWORD_SOCKET: { kind: "string", fallback: "/run/danaco-password-socket" },
});

/**
 * Kontekst guardu konfiguracji: komunikaty i środowisko (HOME, zmienne do rozwinięcia, gniazdo).
 */
type ConfigContext = Pick<GuardContext, "messages" | "env">;

/** Fragmenty ścieżek chronionych przed zmianą. */
const PROTECTED: readonly string[] = [
  "danaco-package-allowlist",
  "danaco-package-approve",
  "allowed-packages",
  "apt.conf.d",
  "/etc/apt/apt.conf",
  "dpkg.cfg.d",
  "/etc/dpkg/dpkg.cfg",
  "/etc/claude-code",
  "managed-settings",
  "/etc/danaco/zasady/ustawienia-zarzadzane",
  "/etc/danaco/rules/managed-settings",
  "/etc/danaco/rules/ustawienia-zarzadzane",
  "/etc/danaco/password",
  "/run/danaco-password",
  "danaco-services/danaco-code-cli/straze",
  "danaco-services/danaco-code-cli/hooks",
  "danaco-services/danaco-code-cli/mcp",
  "danaco-services/danaco-code-cli/bin/",
  "danaco-code-cli-launcher",
  "danaco-guard-hook",
  "danaco-work-hook",
  "danaco-session-hook",
  "danaco-language-hook",
  "danaco-secrets-hook",
  "danaco-post-write-hook",
  "danaco-single-test-hook",
  "danaco-programs-hook",
  "danaco-required-review-hook",
  "danaco-required-studio-hook",
];
/**
 * Wywołanie programu `danaco-password` (wyłącznie hook wiadomości Danaco Official, nigdy model).
 */
const PASSWORD_HELPER = pyRe(
  String.raw`(^|[\s/'"])danaco-password(\s|$|['"])|(?:/danaco-[\w-]+)?/danaco-services/danaco-code-cli/straze/haslo\.py`,
);
/** Argument programu Code CLI, który jest poleceniem hasła (na przykład `claude -p "/auth-delete"`). */
const PASSWORD_COMMAND = pyRe(
  String.raw`^\s*/(?:[\w.-]+:)?(?:auth(?:-set|-new|-delete)?|password(?:-set|-remove)?|haslo(?:-nowe|-usun)?)(?:\s|$)`,
);
/** Code CLI uruchamiany ścieżką version store. */
const CODE_CLI_PATH_PATTERN = pyRe(String.raw`/ccd-cli/|/claude-code/|/danaco-services/danaco-code-cli/(?:bin|versions|wersje)/`);
/** Nazwy programu Code CLI i dowiązań etapów magazynu. */
const CODE_CLI_PROGRAM_NAMES: readonly string[] = [
  "claude", "danaco-official-launcher", "danaco-official-engine-production", "danaco-official-engine-staging",
  "danaco-code-cli-sesja", "danaco-code-cli-launcher", "claude-z-miejsca", "claude-z-miejsca-produkcja",
  "claude-z-miejsca-przedsionek",
];
/** Katalog skrótu hasła (chroniony także przed odczytem) i katalog odblokowań sesji. */
const PROTECTED_PASSWORD: readonly string[] = ["/etc/danaco/password", "/run/danaco-password"];
/** Uruchomienie programu hasła z jego podpoleceniem. */
const HELPER_EXECUTION = pyRe(
  String.raw`(?:danaco-password|straze/haslo\.py)['"]?\s+(?:unlock|set|change|delete|status|receive|send)(?=\s|$|['"])`,
);
/** Programy sprawdzające wyłącznie obecność albo metadane pliku. */
const WITHOUT_HASH_READ: ReadonlySet<string> = new Set(["ls", "stat", "test", "["]);
/** Programy zapisujące pliki wskazane w argumentach. */
const WRITING: ReadonlySet<string> = new Set([
  "tee", "cp", "mv", "install", "rm", "unlink", "ln", "truncate", "dd", "chmod", "chown", "chgrp", "chattr",
  "setfacl", "rsync", "mount", "umount", "sudoedit", "vi", "vim", "nvim", "nano", "ed", "ex", "touch", "shred",
  "patch", "sd", "danaco-package-approve",
]);
/** Programy edytujące w miejscu po opcji `-i`. */
const IN_PLACE_EDITORS: ReadonlySet<string> = new Set(["sed", "perl", "ruby"]);
/** Interpretery wykonujące kod z argumentu. */
const INTERPRETERS = pyRe(String.raw`^(python[0-9.]*|perl|ruby|node|bash|sh|dash|zsh)$`);
/** Zapis pliku w kodzie interpretera. */
const WRITE_IN_CODE = pyRe(
  String.raw`open\([^)]*['"][wax+]|\.write|write_text|write_bytes|unlink|remove|rmtree|rename|replace\(|chmod|chown|` +
    String.raw`copy|move|truncate|>|\btee\b|\brm\b|\bmv\b|\bcp\b|\bchattr\b|\binstall\b`,
  "i",
);
/** Przekierowanie wyjścia do pliku. */
const REDIRECT = pyRe(String.raw`(?:^|[^<>&0-9])[0-9&]?>>?\|?\s*(["']?)([^\s;&|"']+)\1`, "g");
/** Wzorce obejść konfiguracji apt i dpkg z kluczami opisów. */
const WORKAROUNDS: readonly [RegExp, string][] = [
  [pyRe(String.raw`\bapt(-get|itude)?\b[^|;&\n]*\s(-o|-c|--option|--config-file)(\s|=)`), "guard.config.bypass_apt_option"],
  [pyRe(String.raw`\bAPT_CONFIG\s*=`), "guard.config.bypass_apt_config"],
  [pyRe(String.raw`Dir::Etc|Pre-Install-Pkgs|DPkg::Pre-Invoke|Dpkg::Options`, "i"), "guard.config.bypass_apt_override"],
  [pyRe(String.raw`\bdpkg\b[^|;&\n]*\s--(root|instdir|admindir|pre-invoke)\b`), "guard.config.bypass_dpkg_root"],
  [pyRe(String.raw`\bDPKG_ROOT\s*=`), "guard.config.bypass_dpkg_env"],
];
/** Wbudowane narzędzia zapisu plików. */
const FILE_TOOLS: ReadonlySet<string> = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
/** Narzędzia plikowe serwerów MCP (ostatni człon nazwy). */
const MCP_WRITE_TOOLS: ReadonlySet<string> = new Set([
  "Write", "Edit", "NotebookEdit", "danaco_write", "danaco_edit", "danaco_notebook_edit",
]);
/** Narzędzia odczytu serwerów MCP (ostatni człon nazwy). */
const MCP_READ_TOOLS: ReadonlySet<string> = new Set(["Read", "danaco_read"]);
/** Przypisanie zmiennej powłoki, także wewnątrz napisu przekazanego dalej. */
const ASSIGNMENT = pyRe(
  String.raw`(?:^|[\s;&|('"])([A-Za-z_][A-Za-z0-9_]*)=('[^']*'|"(?:[^"\\]|\\.)*"|[^\s;&|)'"]*)`,
  "g",
);
/** Pętla `for N in lista`. */
const FOR_LOOP = pyRe(String.raw`\bfor\s+([A-Za-z_][A-Za-z0-9_]*)\s+in\s+([^;\n]*)`, "g");
/** Przekierowanie strumienia jako argument (`2>&1`, `>/dev/null`). */
const REDIRECT_ONLY = pyRe(String.raw`^[0-9&]?>>?(&[0-9]+|/dev/null)?$`);
/** Skupione opcje krótkie z `i` (edycja w miejscu). */
const IN_PLACE_OPTION = pyRe(String.raw`^-[a-z]*i`);
/** Biały znak albo średnik w wartości zmiennej (wartość może być kodem). */
const CODE_SEPARATOR = pyRe(String.raw`[\s;]`);
/** Największa głębokość oceny kodu w zmiennych i liczba przejść rozwinięcia. */
const VARIABLES_DEPTH = 2;
/** Słowa kluczowe powłoki przed właściwym poleceniem. */
const KEYWORDS: ReadonlySet<string> = new Set(["do", "then", "else", "elif", "!", "{"]);

/** Czy narzędzie zapisuje plik wskazany polem `file_path` albo `notebook_path`. */
function writesFile(tool: string): boolean {
  return FILE_TOOLS.has(tool) || (tool.startsWith("mcp__") && MCP_WRITE_TOOLS.has(tool.slice(tool.lastIndexOf("__") + 2)));
}

/** Czy narzędzie czyta plik. */
function readsFile(tool: string): boolean {
  if (tool === "Read" || tool === "NotebookRead") return true;
  return tool.startsWith("mcp__") && MCP_READ_TOOLS.has(tool.slice(tool.lastIndexOf("__") + 2));
}

/** Zwraca pierwszy chroniony fragment zawarty w tekście albo `null`. */
function protectedItem(text: string, patterns: readonly string[] = PROTECTED): string | null {
  for (const pattern of patterns) if (text.includes(pattern)) return pattern;
  return null;
}

/** Czy program jest Code CLI (nazwą albo ścieżką version store). */
function isCodeCliCommand(program: string): boolean {
  return CODE_CLI_PROGRAM_NAMES.includes(lastPart(program)) || CODE_CLI_PATH_PATTERN.test(program);
}

/** Czy argumenty zawierają opcję edycji w miejscu. */
function hasInPlaceOption(args: string[]): boolean {
  return args.some((arg) => arg.startsWith("-i") || arg === "--in-place" || pyMatch(IN_PLACE_OPTION, arg) !== null);
}

/** Pomija słowa kluczowe powłoki na początku polecenia. */
function withoutKeywords(words: string[]): string[] {
  let index = 0;
  while (index < words.length && KEYWORDS.has(words[index] ?? "")) index++;
  return words.slice(index);
}

/** Ocenia jedno polecenie wobec chronionych fragmentów; zwraca powód albo `null`. */
function evaluateSegment(words: string[], context: ConfigContext, patterns: readonly string[] = PROTECTED): string | null {
  const command = properCommand(withoutKeywords(words));
  if (command.length === 0) return null;
  const msg = (key: string, values: Record<string, string> = {}): string => context.messages.text(key, values);
  const name = lastPart(command[0] ?? "");
  const args = command.slice(1);
  if (isCodeCliCommand(command[0] ?? "") && args.some((arg) => pyMatch(PASSWORD_COMMAND, pythonStripChars(arg, "'\""))))
    return msg("guard.config.password_via_cli");
  const socket = readGroup(GUARD_CONFIG, context.env).PASSWORD_SOCKET;
  if (!WITHOUT_HASH_READ.has(name) && args.some((arg) => arg.includes(socket))) return msg("guard.config.password_socket");
  let hit: string | null = null;
  for (const arg of args) {
    hit = protectedItem(arg, patterns);
    if (hit) break;
  }
  if (!hit) return null;
  if (WRITING.has(name)) return msg("guard.config.changes_file", { program: name, path: hit });
  if (IN_PLACE_EDITORS.has(name) && hasInPlaceOption(args)) return msg("guard.config.changes_file_inplace", { program: name, path: hit });
  const code = args.filter((arg) => !pyMatch(REDIRECT_ONLY, arg)).join(" ");
  if (pyMatch(INTERPRETERS, name) && WRITE_IN_CODE.test(code)) return msg("guard.config.writes_file", { program: name, path: hit });
  return null;
}

function withoutQuotePair(value: string): string {
  const first = value[0];
  if (value.length >= 2 && first === value[value.length - 1] && (first === "'" || first === '"')) return value.slice(1, -1);
  return value;
}

/** Zwraca zmienne (przypisania i pętle for), których wartość zawiera chronioną ścieżkę. */
function variablesWithPath(text: string, patterns: readonly string[]): Map<string, string> {
  const variables = new Map<string, string>();
  for (const found of text.matchAll(ASSIGNMENT)) {
    const value = withoutQuotePair(found[2] ?? "");
    if (protectedItem(value, patterns)) variables.set(found[1] ?? "", value);
  }
  for (const found of text.matchAll(FOR_LOOP)) {
    if (protectedItem(found[2] ?? "", patterns)) variables.set(found[1] ?? "", pythonStrip(found[2] ?? ""));
  }
  return variables;
}

/** Wstawia wartości zmiennych w miejsce `$NAZWA` i `${NAZWA}`, żeby ocena widziała ścieżkę. */
function expandVariables(text: string, variables: Map<string, string>): string {
  let result = text;
  for (const [name, value] of variables) {
    const pattern = new RegExp(String.raw`\$\{` + name + String.raw`\}|\$` + name + "(?![A-Za-z0-9_])", "gu");
    result = result.replace(pattern, () => value);
  }
  return result;
}

/** Zwraca wartości przypisań z chronioną ścieżką i kilkoma słowami (mogą być potem wykonane). */
function codeInVariables(text: string, patterns: readonly string[]): string[] {
  const values = Array.from(text.matchAll(ASSIGNMENT), (found) => withoutQuotePair(found[2] ?? ""));
  return values.filter((value) => protectedItem(value, patterns) && CODE_SEPARATOR.test(value));
}

/** Ocenia polecenie powłoki wobec chronionych plików, obejść apt/dpkg i programu hasła. */
function evaluateCommand(command: string, context: ConfigContext, depth = 0): string | null {
  let text = withoutHeredoc(command);
  const msg = (key: string, values: Record<string, string> = {}): string => context.messages.text(key, values);
  if (PASSWORD_HELPER.test(text)) return msg("guard.config.password_helper");
  for (const [pattern, key] of WORKAROUNDS) if (pattern.test(text)) return msg("guard.config.bypass", { description: msg(key) });
  if (depth < VARIABLES_DEPTH) {
    for (const code of codeInVariables(text, PROTECTED)) {
      const reason = evaluateCommand(code, context, depth + 1);
      if (reason) return msg("guard.config.in_variable", { reason });
    }
  }
  text = expandVariables(text, variablesWithPath(text, PROTECTED));
  for (const fragment of fragments(text)) {
    for (const found of fragment.matchAll(REDIRECT)) {
      const hit = protectedItem(found[2] ?? "");
      if (hit) return msg("guard.config.redirect_protected", { path: hit });
    }
    for (const words of segments(fragment)) {
      const reason = evaluateSegment(words, context);
      if (reason) return reason;
    }
  }
  return null;
}

/** Ocenia jedno polecenie wobec plików hasła i odczytu skrótu hasła. */
function evaluatePasswordSegment(words: string[], context: ConfigContext): string | null {
  const reason = evaluateSegment(words, context, PROTECTED_PASSWORD);
  if (reason) return reason;
  const command = properCommand(words);
  if (command.length === 0 || WITHOUT_HASH_READ.has(lastPart(command[0] ?? ""))) return null;
  if (command.slice(1).some((arg) => arg.includes("/etc/danaco/password")))
    return context.messages.text("guard.config.password_hash_read");
  return null;
}

/** Ocenia polecenie powłoki wobec mechanizmu hasła. */
function evaluatePasswordCommand(command: string, context: ConfigContext, depth = 0): string | null {
  let text = withoutHeredoc(command);
  if (HELPER_EXECUTION.test(text)) return context.messages.text("guard.config.password_helper");
  if (depth < VARIABLES_DEPTH) {
    for (const code of codeInVariables(text, PROTECTED_PASSWORD)) {
      const reason = evaluatePasswordCommand(code, context, depth + 1);
      if (reason) return context.messages.text("guard.config.in_variable", { reason });
    }
  }
  text = expandVariables(text, variablesWithPath(text, PROTECTED_PASSWORD));
  for (const fragment of fragments(text)) {
    for (const found of fragment.matchAll(REDIRECT)) {
      const hit = protectedItem(found[2] ?? "", PROTECTED_PASSWORD);
      if (hit) return context.messages.text("guard.config.redirect_password", { path: hit });
    }
    for (const words of segments(fragment)) {
      const reason = evaluatePasswordSegment(words, context);
      if (reason) return reason;
    }
  }
  return null;
}

/** Zwraca napis pierwszego prawdziwego pola wejścia, jak `str(a or b or "")`. */
function inputPath(input: Record<string, unknown>, fields: string[]): string {
  return pythonStr(firstTruthy(input, fields) || "");
}

/** Zwraca powód odmowy czynności modelu na haśle Danaco Official, także w sesji odblokowanej. */
function evaluatePassword(tool: string, input: Record<string, unknown>, context: ConfigContext): string | null {
  if (writesFile(tool) || readsFile(tool)) {
    const path = inputPath(input, ["file_path", "notebook_path", "path"]);
    const patterns = writesFile(tool) ? PROTECTED_PASSWORD : PROTECTED_PASSWORD.slice(0, 1);
    if (protectedItem(path, patterns)) return context.messages.text("guard.config.password_file", { path });
    const source = inputPath(input, ["content_from"]);
    if (source && protectedItem(source, PROTECTED_PASSWORD.slice(0, 1)))
      return context.messages.text("guard.config.password_file", { path: source });
    return null;
  }
  const command = shellCommand(tool, input);
  return command ? evaluatePasswordCommand(command, context) : null;
}

/** Zwraca polecenie powłoki z wejścia narzędzia (Bash, PowerShell, Monitor, MCP) albo `null`. */
function shellCommand(tool: string, input: Record<string, unknown>): string | null {
  return commandOfTool(tool, input);
}

/** Zwraca powód odmowy albo `null`: chronione pliki, potem katalogi konfiguracji serwerów. */
function evaluate(tool: string, input: Record<string, unknown>, context: ConfigContext, cwd = ""): string | null {
  if (writesFile(tool)) {
    const path = inputPath(input, ["file_path", "notebook_path"]);
    if (protectedItem(path)) return context.messages.text("guard.config.protected_file", { path });
    return evaluateServerConfiguration(tool, input, context, cwd);
  }
  const command = shellCommand(tool, input);
  if (!command) return null;
  return evaluateCommand(command, context) || evaluateServerConfiguration(tool, input, context, cwd);
}

/** Repozytoria konfiguracji serwerów i katalog sekretów (profil `server`). */
const SERVER_CONFIGURATION = pyRe(String.raw`^(?:/danaco(?:-[a-z0-9]+)*/danaco-config|/etc/danaco/secrets)(?:/|$)`);
/** Znacznik katalogu konfiguracji serwera w tekście polecenia (profil `server`). */
const SERVER_CONFIGURATION_MARKER = "danaco-config";

/** Ucieka znaki specjalne wyrażenia regularnego w ścieżce katalogu konfiguracji produktu. */
function escapeForPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Wzorzec chronionych katalogów konfiguracji zależny od profilu: w profilu `server` repozytoria
 * konfiguracji serwerów i katalog sekretów, w pozostałych profilach katalog konfiguracji produktu
 * (`configHome`) i katalog sekretów.
 */
function configurationPattern(context: ConfigContext): ReturnType<typeof pyRe> {
  if (isServerProfile({ env: context.env })) return SERVER_CONFIGURATION;
  const home = escapeForPattern(configHome({ env: context.env }).replace(/\/+$/, ""));
  return pyRe(String.raw`^(?:${home}|/etc/danaco/secrets)(?:/|$)`);
}

/** Znaczniki katalogu konfiguracji w tekście polecenia: zależne od profilu. */
function configurationMarkers(context: ConfigContext): readonly string[] {
  const marker = isServerProfile({ env: context.env }) ? SERVER_CONFIGURATION_MARKER : configHome({ env: context.env });
  return [marker, "/etc/danaco/secrets"];
}
/** Podpolecenia git zmieniające drzewo, indeks albo historię repozytorium. */
const GIT_CHANGING: ReadonlySet<string> = new Set([
  "add", "am", "apply", "checkout", "cherry-pick", "clean", "commit", "init", "merge", "mv", "pull", "push",
  "rebase", "reset", "restore", "revert", "rm", "stash", "switch", "tag", "update-index", "update-ref",
]);
/** Polecenia zapisujące wyłącznie ostatni argument (cel). */
const WRITE_TO_TARGET: ReadonlySet<string> = new Set(["cp", "install", "rsync", "ln"]);
/** Opcje globalne git z wartością. */
const GIT_OPTIONS_WITH_VALUE_LIST: ReadonlySet<string> = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace"]);
/** Zmienna `${N:-domyślna}` albo `$N` w tekście polecenia. */
const VARIABLE_USAGE = pyRe(String.raw`\$\{([A-Za-z_][A-Za-z0-9_]*)(?::?-([^}]*))?\}|\$([A-Za-z_][A-Za-z0-9_]*)`, "g");
/**
 * Cel zapisu niewyliczalny: zmienna, podstawienie polecenia albo rozwinięcie nawiasów klamrowych.
 */
const UNCOMPUTABLE = pyRe(String.raw`\$|` + "`" + String.raw`|\{[^}]*,[^}]*\}`);
/** Najwięcej słów jednej pętli branych pod uwagę przy rozwinięciu. */
const MAX_LOOP_WORDS = 8;
/** Najwięcej wariantów rozwinięcia polecenia. */
const MAX_VARIANTS = 16;

/** Wypełnia miejsce `{}` komunikatu w obu wersjach językowych. */
function fillPattern(key: string, value: string, context: ConfigContext): string {
  return context.messages.text(key, { target: "{}" }).replaceAll("{}", value);
}

/** Zwraca powód zmiany konfiguracji serwera dla celu. */
function configurationReason(target: string, context: ConfigContext): string {
  return fillPattern("guard.config.server_config", target, context);
}

function uncomputableReason(target: string, context: ConfigContext): string {
  return fillPattern("guard.config.unresolved", target, context);
}

function absolutePath(path: string, cwd: string, context: ConfigContext): string | null {
  let result = withoutQuotePair(pythonStrip(path));
  if (!result) return null;
  if (result.startsWith("~")) result = expandUser(result, context.env["HOME"]);
  if (!result.startsWith("/")) {
    if (!cwd) return null;
    result = joinPath(cwd, result);
  }
  return normalizePath(result);
}

/** Czy ścieżka leży w katalogu konfiguracji serwera albo w katalogu sekretów. */
function inConfiguration(path: string, cwd: string, context: ConfigContext): boolean {
  const full = absolutePath(path, cwd, context);
  return Boolean(full && pyMatch(configurationPattern(context), full));
}

/**
 * Rozwija zmienne jeden raz: wartości z polecenia, potem ścieżki ze środowiska, potem domyślne.
 */
function expandOnce(text: string, values: Map<string, string>, environment: Record<string, string | undefined>): string {
  return text.replace(VARIABLE_USAGE, (match: string, braced?: string, fallback?: string, plain?: string) => {
    const name = braced || plain || "";
    const own = values.get(name);
    if (own !== undefined) return own;
    const fromEnvironment = environment[name] ?? "";
    if (fromEnvironment.startsWith("/")) return fromEnvironment;
    return fallback !== undefined ? fallback : match;
  });
}

/**
 * Zwraca warianty tekstu polecenia z podstawionymi wartościami zmiennych (wyłącznie do oceny).
 */
function variantsAfterExpansion(text: string, environment: Record<string, string | undefined>): string[] {
  const plain = new Map<string, string>();
  for (const found of text.matchAll(ASSIGNMENT)) {
    const value = withoutQuotePair(found[2] ?? "");
    if (!value.includes("$(") && !value.includes("`")) plain.set(found[1] ?? "", value);
  }
  const loops = new Map<string, string[]>();
  for (const found of text.matchAll(FOR_LOOP)) {
    const words = pythonSplit(found[2] ?? "");
    if (words.length > 0) loops.set(found[1] ?? "", words);
  }
  for (let pass = 0; pass < VARIABLES_DEPTH; pass++) {
    for (const name of Array.from(plain.keys())) {
      const others = new Map(Array.from(plain).filter(([key]) => key !== name));
      plain.set(name, expandOnce(plain.get(name) ?? "", others, environment));
    }
  }
  let combinations: Map<string, string>[] = [new Map(plain)];
  for (const [name, words] of loops) {
    const next: Map<string, string>[] = [];
    for (const combination of combinations)
      for (const word of words.slice(0, MAX_LOOP_WORDS))
        next.push(new Map(combination).set(name, expandOnce(word, plain, environment)));
    combinations = next.slice(0, MAX_VARIANTS);
  }
  const result: string[] = [];
  for (const values of combinations) {
    let expanded = text;
    for (let pass = 0; pass < VARIABLES_DEPTH; pass++) expanded = expandOnce(expanded, values, environment);
    result.push(expanded);
  }
  return result.length > 0 ? result : [text];
}

/**
 * Ocenia polecenie git: podpolecenie zmieniające w katalogu konfiguracji albo z niewyliczalnym
 * katalogiem.
 */
function evaluateGit(args: string[], directory: string, strict: boolean, context: ConfigContext): string | null {
  let gitDirectory = directory;
  let index = 0;
  let uncomputable: string | null = null;
  while (index < args.length && (args[index] ?? "").startsWith("-")) {
    const arg = args[index] ?? "";
    if (GIT_OPTIONS_WITH_VALUE_LIST.has(arg) && index + 1 < args.length) {
      if (arg === "-C" || arg === "--work-tree" || arg === "--git-dir") {
        const value = args[index + 1] ?? "";
        gitDirectory = absolutePath(value, gitDirectory, context) || gitDirectory;
        if (UNCOMPUTABLE.test(value)) uncomputable = value;
      }
      index += 2;
    } else {
      index++;
    }
  }
  const sub = index < args.length ? (args[index] ?? "") : "";
  if (GIT_CHANGING.has(sub) && gitDirectory && inConfiguration(gitDirectory, "", context))
    return context.messages.text("guard.config.git_in_config", { command: sub, path: gitDirectory });
  if (GIT_CHANGING.has(sub) && strict && uncomputable)
    return context.messages.text("guard.config.git_unresolved", { command: sub, reason: uncomputableReason(uncomputable, context) });
  return null;
}

/**
 * Ocenia jedno polecenie wobec katalogów konfiguracji; `strict` oznacza polecenie dotyczące
 * konfiguracji serwera, więc niewyliczalny cel zapisu jest odmową.
 */
function evaluateConfigurationSegment(
  command: string[],
  directory: string,
  context: ConfigContext,
  strict = false,
): string | null {
  const name = lastPart(command[0] ?? "");
  const args = command.slice(1);
  if (name === "git") return evaluateGit(args, directory, strict, context);
  let targets = args.filter((arg) => !arg.startsWith("-") && !pyMatch(REDIRECT_ONLY, arg));
  if (WRITE_TO_TARGET.has(name)) targets = targets.slice(-1);
  const writes = WRITING.has(name) || (IN_PLACE_EDITORS.has(name) && hasInPlaceOption(args));
  if (writes) {
    const hit = targets.find((target) => inConfiguration(target, directory, context));
    if (hit !== undefined) return context.messages.text("guard.config.program_target", { program: name, path: hit });
    const uncomputable = strict ? targets.find((target) => UNCOMPUTABLE.test(target)) : undefined;
    return uncomputable
      ? context.messages.text("guard.config.program_reason", { program: name, reason: uncomputableReason(uncomputable, context) })
      : null;
  }
  if (pyMatch(INTERPRETERS, name) && WRITE_IN_CODE.test(args.join(" "))) {
    if (inConfiguration(directory, "", context) || args.some((arg) => configurationMarkers(context).some((marker) => arg.includes(marker))))
      return context.messages.text("guard.config.code_writes", { program: name, path: directory });
  }
  return null;
}

/**
 * Zwraca powód odmowy zmiany w katalogu konfiguracji serwera w sesji zablokowanej albo `null`.
 */
function evaluateServerConfiguration(
  tool: string,
  input: Record<string, unknown>,
  context: ConfigContext,
  cwd = "",
): string | null {
  if (writesFile(tool)) {
    const path = inputPath(input, ["file_path", "notebook_path"]);
    return inConfiguration(path, cwd, context) ? configurationReason(path, context) : null;
  }
  const command = shellCommand(tool, input);
  if (!command) return null;
  const text = withoutHeredoc(command);
  const strict = inConfiguration(cwd, "", context) || configurationMarkers(context).some((marker) => text.includes(marker));
  for (const variant of variantsAfterExpansion(text, context.env)) {
    for (const fragment of fragments(variant)) {
      for (const found of fragment.matchAll(REDIRECT)) {
        const target = found[2] ?? "";
        if (inConfiguration(target, cwd, context))
          return configurationReason(context.messages.text("guard.config.redirect_to", { path: target }), context);
        if (strict && UNCOMPUTABLE.test(target)) {
          const reason = uncomputableReason(target, context);
          return configurationReason(context.messages.text("guard.config.redirect_unresolved", { reason }), context);
        }
      }
      let directory = cwd;
      for (const words of segments(fragment)) {
        const proper = properCommand(withoutKeywords(words));
        if (proper.length === 0) continue;
        if (proper[0] === "cd" || proper[0] === "pushd") {
          const target = proper.length > 1 ? (proper[1] ?? "") : "~";
          directory = absolutePath(target, directory, context) || directory;
          continue;
        }
        const reason = evaluateConfigurationSegment(proper, directory, context, strict);
        if (reason) return configurationReason(reason, context);
      }
    }
  }
  return null;
}

/** Wiąże funkcje guardu konfiguracji z komunikatami i środowiskiem. */
function bindConfigGuard(context: ConfigContext): {
  evaluate(tool: string, input: Record<string, unknown>, cwd: string): string | null;
  shellCommand(tool: string, input: Record<string, unknown>): string | null;
  writesFile(tool: string): boolean;
  evaluatePassword(tool: string, input: Record<string, unknown>): string | null;
} {
  return {
    evaluate: (tool, input, cwd) => evaluate(tool, input, context, cwd),
    shellCommand,
    writesFile,
    evaluatePassword: (tool, input) => evaluatePassword(tool, input, context),
  };
}

export {
  GUARD_CONFIG,
  PROTECTED,
  PROTECTED_PASSWORD,
  WRITING,
  IN_PLACE_EDITORS,
  INTERPRETERS,
  WRITE_IN_CODE,
  REDIRECT_ONLY,
  KEYWORDS,
  writesFile,
  readsFile,
  protectedItem,
  isCodeCliCommand,
  evaluateSegment,
  withoutQuotePair,
  variablesWithPath,
  expandVariables,
  codeInVariables,
  evaluateCommand,
  evaluatePasswordSegment,
  evaluatePasswordCommand,
  evaluatePassword,
  shellCommand,
  evaluate,
  absolutePath,
  inConfiguration,
  expandOnce,
  variantsAfterExpansion,
  evaluateConfigurationSegment,
  evaluateServerConfiguration,
  bindConfigGuard,
};
export type { ConfigContext };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
