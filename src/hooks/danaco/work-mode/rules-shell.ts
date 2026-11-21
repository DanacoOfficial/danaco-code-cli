// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/rules-shell.
//
// Odpowiedzialność: moduł obejmuje reguły blokad trybu pracy dotyczące poleceń powłoki —
// uprawnień, kodu interpretowanego, czekania, pracy masowej, pisania ręcznego, agentów podrzędnych,
// klienta Code CLI oraz sieci. Każda reguła zwraca powód odmowy albo wartość null.
//
// Zależności: moduł config, moduł gate/python oraz moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { join } from "node:path";
import { configHome } from "../../../config/platform.ts";
import { serverRootOf } from "../host-slots.ts";
import { isDict, isDirectory, pyStr, pyTruthy, readTextReplacing } from "../gate/python.ts";
import { pythonStrip, pythonStripChars } from "../python-format.ts";
import { expandUser, joinPath } from "../python-path.ts";
import { pythonRegex } from "../python-regex.ts";
import { messagesOrchestrator } from "./account-variables.ts";
import { PythonFloat, parsePythonJson, pyNumber } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { FloatConversionError, field, floatOf, innerOfParentheses, msg, route, stringField, textOf } from "./rules-deps.ts";
import type { RulesDeps } from "./rules-deps.ts";
import {
  INTERPRETERS, SHELL, SUDO, VARIABLE_SHELL, assignments, builtinCode, commands, gitSubcommand, heredocuments, inBackground, isSystemError,
  loopVariables, loops, manyFiles, name, positionalArguments, redirects, redirectsWithOperator, scriptFiles, subcommands,
} from "./rules-parse.ts";
import { parseFloatText } from "./rules-text.ts";
import { EXCHANGE, editInPlace, textWrites, writes } from "./rules-writes.ts";
import { AttributeFailure } from "./state.ts";

const re = pythonRegex;

/** Stała dotyczy: grupa WORKFLOW: lista narzędzi orkiestratora. */
const WORKFLOW = defineGroup("WORKFLOW", { ORCHESTRATOR_TOOLS: { kind: "string", fallback: "" } });

/** Grupa CODE_CLI: plik rejestru zmiennych klienta. */
const GATEWAY_VARIABLES = defineGroup("CODE_CLI", { VARIABLES_FILE: { kind: "optional" } });

const PYTHON = re(
  String.raw`^(python[0-9.]*(-config)?|pypy[0-9.]*|ipython[0-9]*|pip[0-9.]*|pipx|uvx|pytest|py\.test|tox|nox|jupyter(-\w+)?|pdm|hatch|pipenv|poetry|rye)$`,
);
const UV_PYTHON: ReadonlySet<string> = new Set(["run", "pip", "tool", "sync", "add", "x", "venv", "python", "init"]);

const WRITE_CODE = re(
  String.raw`open\s*\([^)]*?,\s*(mode\s*=\s*)?['"][^'"]*[wax+]|\.write_(text|bytes)\s*\(|\.writelines\s*\(|` +
    String.raw`writeFileSync|writeFile\s*\(|appendFile|createWriteStream|os\.(replace|rename|remove|unlink)\s*\(|` +
    String.raw`shutil\.(move|copy\w*|rmtree)\s*\(|fs\.(rm|rmSync|unlink\w*|rename\w*)\s*\(|json\.dump\s*\(|` +
    String.raw`\.to_(csv|json|parquet|excel)\s*\(|\bprint\s*\([^)]*\bfile\s*=|File\.(write|open\([^)]*['"]w)|` +
    String.raw`IO\.write|file_put_contents|fopen\s*\([^)]*['"][wa]|\bsed\s+-i|\bperl\s+-p?i|\$\^I`,
);
const LOOP_CODE = re(
  String.raw`\bfor\b[^\n]*\bin\b|\bfor\s*\(|\bwhile\b|\.forEach\s*\(|\bos\.walk\b|\.r?glob\s*\(|\bglob\.i?glob\s*\(|` +
    String.raw`\bmap\s*\(|\.each\b|\bforeach\b|readdirSync|readdir\s*\(|\$\^I|-p?i\b`,
);
const SLEEP_CODE = re(
  String.raw`\b(time\.sleep|asyncio\.sleep|sleep|usleep|setTimeout|setInterval|Thread\.sleep)\s*\(|` +
    String.raw`(?:^|[;{}\n]|\b(?:do|then|and|or|if|unless|until)\b)\s*sleep\s+[\d$]`,
);
const KILL_CODE = re(
  String.raw`\bos\.kill(pg)?\s*\(|\bsignal\.SIG(TERM|KILL|HUP|INT|QUIT)\b|\bprocess\.kill\s*\(|` +
    String.raw`\bProcess\.kill\b|\bposix_kill\s*\(|\bProcessHandle\b[^\n]*\bdestroy|` +
    String.raw`\b(pkill|killall|skill|taskkill)\b|\bkill\s+-(9|15|1|TERM|KILL|HUP|INT)\b`,
);
const DESCRIPTOR_PROCESS = re(String.raw`/proc/(\d+|self|\$[A-Za-z_{][A-Za-z0-9_}]*|\$\(|` + "`" + String.raw`)[^\s"';|&]*/fd/`);

const POLLING = re(
  String.raw`\b(pgrep|pidof|kill\s+-0|test\s+!?\s*-[efsdpS]|\[\[?\s*!?\s*-[efsdpS]|curl|wget|nc|ps|ss|lsof|` +
    String.raw`systemctl\s+is-\w+|docker\s+(inspect|ps)|kubectl\s+get|ls|grep\s+-q|true|:)\b|^\s*:\s*$|!\s`,
);
const TIME_UNITS: Readonly<Record<string, number>> = { "": 1, s: 1, m: 60, h: 3600, d: 86400 };
const SLEEP_ARGUMENT = re(String.raw`^(\d+(?:\.\d*)?|\.\d+)([smhd]?)\Z`);
const READ_TIMEOUT = re(String.raw`^-[a-zA-Z]*t(.*)$`);
const TAIL_FOLLOW = re(String.raw`^-[a-zA-Z0-9]*[fF][a-zA-Z0-9]*$`);
const WORD_READ = re(String.raw`\bread\b`);
const DONE_APPEND = re(String.raw`done\s*>>`);
const MCP_WAIT_NAME = re(String.raw`(?i)(^|[_-])(wait|sleep|await)([_-]|$)`);
const PYTHON_HEAD = re(String.raw`\bpython[0-9.]*\b`);
const CONSTANT_BREAKERS = re(String.raw`\$\(|` + "`" + String.raw`|[*?\[{]`);

const TOOLS_WAITING: ReadonlySet<string> = new Set(["ScheduleWakeup", "Monitor", "CronCreate", "Sleep", "Wait"]);
const RECEIPT_RESULT: ReadonlySet<string> = new Set(["TaskOutput", "BashOutput", "AgentOutputTool", "BashOutputTool"]);
const TOOLS_WAITING_STRICT_ONLY: ReadonlySet<string> = new Set(["Monitor", "CronCreate"]);

/** Stała dotyczy: domyślny czas czekania narzędzia MCP z `wait_for` albo `until` bez `wait_s`. */
const MCP_WAIT_DEFAULT_S = 120;

/** Stała dotyczy: domyślny próg krótkiego czekania na pierwszym planie (sekundy). */
const INLINE_THRESHOLD_DEFAULT = 5;

/**
 * Znacznik uruchomienia w pliku jednostki (złożony z dwóch części, bo jest wzorcem wykrywania).
 */
const UNIT_LAUNCH_MARKER = "Exec" + "Start";

const LAUNCHERS_PACKAGES: ReadonlySet<string> = new Set(["npx", "bunx", "pnpx", "uvx"]);
const NONE: ReadonlySet<string> = new Set();
const FORMATTERS: ReadonlyMap<string, readonly [ReadonlySet<string> | null, ReadonlySet<string>]> = new Map([
  ["prettier", [new Set(["--write", "-w"]), NONE]],
  ["black", [null, new Set(["--check", "--diff"])]],
  ["isort", [null, new Set(["--check", "--check-only", "-c", "--diff"])]],
  ["eslint", [new Set(["--fix"]), NONE]],
  ["gofmt", [new Set(["-w"]), NONE]],
  ["goimports", [new Set(["-w"]), NONE]],
  ["clang-format", [new Set(["-i"]), NONE]],
  ["autopep8", [new Set(["-i", "--in-place"]), NONE]],
  ["autoflake", [new Set(["-i", "--in-place"]), NONE]],
  ["biome", [new Set(["--write", "--apply", "--fix"]), NONE]],
  ["stylelint", [new Set(["--fix"]), NONE]],
  ["rustfmt", [null, new Set(["--check"])]],
  ["shfmt", [new Set(["-w", "--write"]), NONE]],
]);
const DATABASE_CLIENTS: ReadonlySet<string> = new Set(["sqlite3", "psql", "mysql", "mariadb", "duckdb", "clickhouse-client", "mongosh"]);
const SQL_UPDATE = re(String.raw`\bUPDATE\b.*\bSET\b`, { ignoreCase: true, dotAll: true });
const SQL_WHERE = re(String.raw`\bWHERE\b`, { ignoreCase: true });
const SQL_REPLACE = re(String.raw`\bREPLACE\s*\(`, { ignoreCase: true });
const SQL_DELETE = re(String.raw`\bDELETE\s+FROM\b`, { ignoreCase: true });
const AWK_WRITE = re(String.raw`\bprintf?\b[^;{}\n]*?>>?\s*("[^"]*"|[A-Za-z_$][\w$]*)`, { global: true });
const SED_WRITE = re(
  String.raw`(?:^|[;\n{}])\s*(?:\d+|\$|/(?:[^/\\\n]|\\.)*/)?(?:,(?:\d+|\$|/(?:[^/\\\n]|\\.)*/))?\s*!?\s*[wW]\s+([^\s;}]+)` +
    String.raw`|(?:^|[;\n{}\s])s/(?:[^/\\\n]|\\.)*/(?:[^/\\\n]|\\.)*/[gpiImMe0-9]*w\s+([^\s;}]+)`,
  { global: true },
);

const TOOLS_SUBAGENTS: ReadonlySet<string> = new Set([
  "Agent", "Task", "Workflow", "TeamCreate", "Team", "SpawnAgent", "SpawnTeam",
  "mcp__danaco-agents-mcp__danaco_agent_start", "mcp__danaco-agents-mcp__danaco_agent_send",
  "mcp__danaco-agents-mcp__agent_run", "mcp__danaco-agents-mcp__agent_message",
  "mcp__Danaco__AgentStart", "mcp__Danaco__AgentSend",
]);
const CODE_CLI_PROGRAM_NAMES: ReadonlySet<string> = new Set([
  "claude", "danaco-official-launcher", "claude-code", "danaco-official-engine-production", "danaco-official-engine-staging",
  "danaco-code-cli-sesja", "danaco-code-cli-launcher", "claude-z-miejsca", "claude-z-miejsca-produkcja", "claude-z-miejsca-przedsionek",
]);
const CODE_CLI_PATH_PATTERN = re(String.raw`/ccd-cli/|/claude-code/|/danaco-services/danaco-code-cli/(?:bin|versions|wersje)/`);
const ID_AGENT = re(String.raw`^a[0-9a-f][0-9a-f-]{7,}(\s*\[[^\]]*\])?$`, { ignoreCase: true });
const TOOLS_ORDERING_WORK: ReadonlySet<string> = new Set(["RemoteTrigger", "CronCreate"]);
const PARENT_ADDRESSEES: ReadonlySet<string> = new Set(["main", "parent"]);
const CLIENT_IN_TEXT = re(
  String.raw`(?<![\w.-])(?:claude(?:-[a-z-]+)?|codex|danaco-code-cli-(?:silnik|sesja|launcher)|danaco-official-(?:launcher|engine)[\w-]*)(?![\w.-])` +
    String.raw`|/ccd-cli/|/claude-code/|/danaco-services/danaco-code-cli/(?:bin|versions|wersje)/|\.local/bin/claude` +
    String.raw`|danaco-code-cli\s+run\b`,
);
const ONLY_CLIENT_VERSION = re(String.raw`^\s*\S*(?:claude|codex)\S*\s+(?:--version|-v|--help|-h)\s*$`);
const GATEWAY_REGISTRY_PATH = "danaco-code-cli-config/code-cli/danaco-code-cli-variables.json";
const GATEWAY_LOOPBACK_HOSTS: readonly string[] = ["127.0.0.1", "localhost", "0.0.0.0", "[::1]", "::1"];
const GATEWAY_URL_FILE_PATTERN = "code-cli-gateway/api-url";
const ONLY_READ: ReadonlySet<string> = new Set([
  "grep", "egrep", "fgrep", "rg", "cat", "less", "head", "tail", "wc", "ls", "stat", "file", "jq", "sort", "uniq", "cut", "awk", "sed",
  "diff", "git", "find", "realpath", "readlink", "basename", "dirname", "echo", "printf", "true", "test", "[",
]);
const TOOLS_REQUESTING_AGENT: ReadonlySet<string> = new Set([
  ...TOOLS_SUBAGENTS, "RemoteTrigger", "CronCreate", "ScheduleWakeup", "Workflow", "TeamCreate", "Team", "SpawnAgent", "SpawnTeam",
]);
const FILE_WRITE_TOOLS: ReadonlySet<string> = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const MCP_FILE_WRITE_TOOLS: ReadonlySet<string> = new Set(["Write", "Edit", "NotebookEdit", "danaco_write", "danaco_edit", "danaco_notebook_edit"]);
const REDIRECT_OR_TEE = re(String.raw`(?<![<>&0-9])>{1,2}(?!&)|\btee\b`);
const LAUNCH_FILE_PATH = re(String.raw`\.(service|timer|socket|path)$|/systemd/|cron|/at/|\.sh$|\.py$|\.js$|\.mjs$|\.bash$`);
const TOOLS_ORCHESTRATOR_DEFAULT: readonly string[] = ["Agent", "Task", "Workflow"];

const NETWORK_CLIENTS: ReadonlySet<string> = new Set([
  "curl", "wget", "nc", "ncat", "netcat", "telnet", "ssh", "sftp", "ftp", "lftp", "aria2c", "httpie", "http", "xh", "yt-dlp", "youtube-dl", "svn", "gh",
  "rclone", "socat", "mosh", "s3cmd",
]);
const NETWORK_REMOTE: ReadonlySet<string> = new Set(["scp", "sftp"]);
const PACKAGE_INSTALL = ["install", "update", "upgrade"];
const NETWORK_PACKAGES: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["pip", new Set(["install", "download", "wheel"])], ["pip3", new Set(["install", "download", "wheel"])],
  ["uv", new Set(["add", "sync"])], ["pipx", new Set(["install", "upgrade", "run"])],
  ["npm", new Set(["install", "i", "ci", "add", "update", "up"])], ["yarn", new Set(["install", "add", "up"])], ["bun", new Set(["install", "i", "add", "update"])],
  ["cargo", new Set(["install", "add", "fetch", "update"])], ["go", new Set(["get", "install"])],
  ["gem", new Set(["install", "update", "fetch"])], ["apt", new Set([...PACKAGE_INSTALL, "download"])],
  ["apt-get", new Set([...PACKAGE_INSTALL, "download"])], ["dnf", new Set(PACKAGE_INSTALL)],
  ["yum", new Set(PACKAGE_INSTALL)], ["brew", new Set(["install", "upgrade", "update", "fetch"])],
  ["conda", new Set(["install", "update", "create"])], ["mamba", new Set(["install", "update", "create"])],
  ["hf", new Set(["download", "upload"])], ["huggingface-cli", new Set(["download", "upload"])],
  ["docker", new Set(["pull", "push", "login", "search"])], ["podman", new Set(["pull", "push", "login", "search"])],
  ["pnpm", new Set(["install", "i", "add", "update", "dlx"])],
]);
const NETWORK_GIT: ReadonlySet<string> = new Set(["clone", "fetch", "pull", "push", "ls-remote", "submodule"]);
const NETWORK_GIT_REMOTE: ReadonlySet<string> = new Set(["update", "prune", "show", "set-head"]);
const REMOTE_TARGET = re(String.raw`[\w.-]+@[\w.-]+:|^[\w.-]+:`);
const SLOT_SHELL = re(String.raw`/dev/(tcp|udp)/`);
const NETWORK_CODE = re(
  String.raw`\burllib[23]?\.request\b|\burlopen\s*\(|\brequests\.(get|post|put|patch|delete|head|request|Session)\b|\bhttpx\.|` +
    String.raw`\baiohttp\b|\bhttp\.client\b|\bsocket\.(socket|create_connection)\s*\(|\bfetch\s*\(|\bXMLHttpRequest\b|` +
    String.raw`\bhttps?\.(get|request)\s*\(|\bNet::HTTP\b|\bLWP::|\bIO::Socket::INET\b|\bcurl_init\s*\(|` +
    String.raw`\bfile_get_contents\s*\(\s*['"]https?:|\bftplib\b|\bsmtplib\b|\bparamiko\b|\bwebsockets?\.connect\b`,
);
const ADDRESS_REMOTE = re(
  String.raw`^(https?|ftps?|wss?|sftp|rsync)://(?!(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)(:\d+)?(/|$))`,
  { ignoreCase: true },
);
const ADDRESS_SCHEMA = re(String.raw`^(https?|ftps?|wss?|sftp|rsync)://`, { ignoreCase: true });
const NAME_HOST = re(String.raw`^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(:\d+)?(/|$)`, { ignoreCase: true });
const CLIENTS_HTTP: ReadonlySet<string> = new Set(["curl", "wget", "http", "https", "xh", "httpie"]);
const PROGRAMS_TEXT: ReadonlySet<string> = new Set([
  "echo", "printf", "grep", "egrep", "fgrep", "rg", "ugrep", "sed", "awk", "gawk", "cat", "git", "jq", "yq", "test", "[", "export", "local", "declare",
  "read", "sort", "uniq", "wc", "head", "tail", "tr", "cut", "column", "true", ":", "basename", "dirname", "realpath", "tee",
]);

/**
 * Funkcja dotyczy: tekst polecenia narzędzia wykonującego powłokę (`Bash`, `PowerShell`, `Monitor`, narzędzia MCP)
 * albo null.
 */
function commandShell(tool: string, input: PyDict): string | null {
  if (tool === "Bash" || tool === "PowerShell" || tool === "Monitor") return textOf(input, "command");
  if (tool.startsWith("mcp__")) {
    for (const key of ["command", "cmd", "script", "exec", "execute", "shell"]) {
      const value = stringField(input, key);
      if (value !== null) return value;
    }
  }
  return null;
}

/** Funkcja dotyczy: blokada podnoszenia uprawnień (`sudo`, `su`). */
function lockSudo(deps: RulesDeps, text: string): string | null {
  for (const [rest, prefixes] of commands(text)) {
    const program = name(rest);
    if (prefixes.some((prefix) => SUDO.has(prefix)) || SUDO.has(program)) return route(deps, "work_mode.lock.sudo", { detail: msg(deps, "work_mode.detail.sudo") });
    if (program === "su") return route(deps, "work_mode.lock.sudo", { detail: msg(deps, "work_mode.detail.su") });
  }
  return null;
}

/** Funkcja dotyczy: pierwszy wiersz pliku (do 200 znaków) albo null przy błędzie odczytu. */
function firstLine(path: string): string | null {
  try {
    const text = readTextReplacing(path);
    const index = text.indexOf("\n");
    return Array.from(index < 0 ? text : text.slice(0, index + 1)).slice(0, 200).join("");
  } catch (failure) {
    if (isSystemError(failure)) return null;
    throw failure;
  }
}

/** Funkcja dotyczy: blokada Pythona (`/danaco-python-off`). */
function lockPython(deps: RulesDeps, text: string, cwd: string): string | null {
  const python = (detail: string): string => route(deps, "work_mode.lock.python", { detail });
  for (const [rest, , segment] of commands(text)) {
    const program = name(rest);
    if (rest.length === 0) continue;
    if (PYTHON.test(program)) return python(msg(deps, "work_mode.detail.program", { name: program }));
    if (program === "uv" && rest.length > 1 && UV_PYTHON.has(rest[1] as string)) return python(msg(deps, "work_mode.detail.program", { name: `uv ${rest[1]}` }));
    if (["conda", "mamba", "micromamba"].includes(program) && rest.length > 1 && ["run", "install"].includes(rest[1] as string)) {
      return python(msg(deps, "work_mode.detail.program", { name: `${program} ${rest[1]}` }));
    }
    if (program.endsWith(".py") || program.endsWith(".pyw")) return python(msg(deps, "work_mode.detail.script", { path: program }));
    if ((rest[0] as string).includes("/")) {
      let path = expandUser(pythonStripChars(rest[0] as string, "'\""), deps.env["HOME"]);
      if (!path.startsWith("/") && cwd) path = joinPath(cwd, path);
      const first = firstLine(path);
      if (first !== null && first.startsWith("#!") && first.includes("python")) return python(msg(deps, "work_mode.detail.python_script", { path: rest[0] as string }));
    }
    const targets = [...redirects(segment), ...(program === "tee" ? positionalArguments(rest.slice(1)) : [])];
    for (const target of targets) {
      if (target.endsWith(".py") || target.endsWith(".pyw")) return python(msg(deps, "work_mode.detail.file_creation", { path: target }));
    }
  }
  for (const [head] of heredocuments(text)) {
    if (PYTHON_HEAD.test(head.split("<<")[0] as string)) return python(msg(deps, "work_mode.detail.python_heredoc"));
  }
  return null;
}

/** Funkcja dotyczy: tworzenie plików Pythona narzędziami plikowymi. */
function lockPythonFile(deps: RulesDeps, tool: string, input: PyDict): string | null {
  const python = (detail: string): string => route(deps, "work_mode.lock.python_file", { detail });
  if (tool === "NotebookEdit") return python(msg(deps, "work_mode.detail.jupyter_notebook"));
  if (tool === "Write") {
    const path = textOf(input, "file_path");
    const content = textOf(input, "content");
    if (path.endsWith(".py") || path.endsWith(".pyw")) return python(msg(deps, "work_mode.detail.python_file", { path }));
    const first = content.split("\n", 1)[0] as string;
    if (first.startsWith("#!") && first.includes("python")) return python(msg(deps, "work_mode.detail.python_shebang_file", { path }));
  }
  return null;
}

/** Funkcja dotyczy: pętla w tle zapisująca do dziennika (`>>`) — monitoring, nie czekanie modelu. */
function monitoring(text: string, input: PyDict): boolean {
  if (!inBackground(text, input)) return false;
  return loops(text).some(([, , body]) => body.includes(">>") || DONE_APPEND.test(text));
}

/**
 * Czas `sleep` z argumentów; `infinity` i nieczytelne argumenty liczą się jako nieskończoność.
 */
function sleepSeconds(args: readonly string[]): number {
  let total = 0;
  for (const argument of args) {
    if (argument.startsWith("-")) continue;
    const match = SLEEP_ARGUMENT.exec(argument);
    if (!match) return Number.POSITIVE_INFINITY;
    total += (parseFloatText(match[1] as string) as number) * (TIME_UNITS[match[2] as string] as number);
  }
  return total;
}

/**
 * Funkcja dotyczy: próg krótkiego czekania dopuszczanego na pierwszym planie: `sleep_s` z `wait-limits.json`,
 * domyślnie 5.
 */
function inlineThresholdSeconds(deps: RulesDeps): number {
  try {
    const data = parsePythonJson(readTextReplacing(joinPath(deps.codeDirectory, "wait-limits.json")));
    if (!isDict(data)) throw new AttributeFailure("object has no attribute 'get'");
    const value = field(data as PyDict, "sleep_s");
    if ((typeof value === "number" || value instanceof PythonFloat) && pyNumber(value) > 0) return pyNumber(value);
  } catch (failure) {
    if (failure instanceof AttributeFailure) throw failure;
    const failureName = (failure as Error).name;
    if (!isSystemError(failure) && failureName !== "JSONDecodeError" && failureName !== "ValueError" && failureName !== "UnicodeDecodeError") throw failure;
  }
  return INLINE_THRESHOLD_DEFAULT;
}

/** Funkcja dotyczy: wartość `read -t N` w sekundach (nieskończoność, gdy nieczytelna albo brak limitu). */
function readTimeout(words: readonly string[]): number {
  for (let index = 1; index < words.length; index++) {
    const word = words[index] as string;
    const match = READ_TIMEOUT.exec(word);
    if (!match || word.startsWith("--")) continue;
    const parsed = parseFloatText((match[1] as string) || (index + 1 < words.length ? (words[index + 1] as string) : ""));
    return parsed === null ? Number.POSITIVE_INFINITY : parsed;
  }
  return Number.POSITIVE_INFINITY;
}

/** `read -t N` z N > 0 czeka do N sekund na wejście. */
function waitsRead(words: readonly string[]): boolean {
  for (let index = 1; index < words.length; index++) {
    const word = words[index] as string;
    const match = READ_TIMEOUT.exec(word);
    if (!match || word.startsWith("--")) continue;
    const parsed = parseFloatText((match[1] as string) || (index + 1 < words.length ? (words[index + 1] as string) : ""));
    return parsed === null ? true : parsed > 0;
  }
  return false;
}

/** Funkcja wykrywa polecenia `sleep`, `wait`, pętle oczekiwania i odpytywanie. */
function waitingLock(deps: RulesDeps, text: string, input: PyDict, strict = true, movesToBackground = false): string | null {
  const background = inBackground(text, input);
  if ((background || movesToBackground) && !strict) return null;
  const watching = monitoring(text, input);
  const threshold = inlineThresholdSeconds(deps);
  const wait = (detailName: string): string => route(deps, "work_mode.lock.wait", { detail: msg(deps, "work_mode.detail.program", { name: detailName }) });
  for (const [rest] of commands(text)) {
    const program = name(rest);
    if ((program === "sleep" || program === "usleep") && !watching && (strict || sleepSeconds(rest.slice(1)) >= threshold)) return wait(rest.slice(0, 2).join(" "));
    if (program === "wait" || program === "inotifywait" || program === "inotifywatch" || (program === "watch" && !watching)) return wait(program);
    if (program === "read" && waitsRead(rest) && (strict || readTimeout(rest) >= threshold)) return wait("read -t");
    if (
      program === "tail" && !watching &&
      rest.slice(1).some((word) => ["-f", "-F", "--follow", "--retry"].includes(word) || word.startsWith("--follow") || word.startsWith("--pid") || TAIL_FOLLOW.test(word))
    ) {
      return wait("tail -f");
    }
    if (["docker", "podman", "kubectl"].includes(program) && rest.slice(1, 3).includes("wait")) return wait(`${program} wait`);
    if (program === "gh" && (rest.slice(1, 3).includes("watch") || rest.includes("--watch"))) return wait("gh … watch");
    if (program === "systemd-run" && rest.includes("--wait")) return wait("systemd-run --wait");
  }
  for (const [kind, condition] of loops(text)) {
    if (watching) break;
    if (kind === "until") return route(deps, "work_mode.lock.wait", { detail: msg(deps, "work_mode.detail.until_loop") });
    if (kind === "while" && !WORD_READ.test(condition) && POLLING.test(condition)) return route(deps, "work_mode.lock.wait", { detail: msg(deps, "work_mode.detail.while_polling") });
  }
  const [codes, shells] = builtinCode(text);
  for (const code of codes) {
    if (SLEEP_CODE.test(code) && !watching) return route(deps, "work_mode.lock.wait", { detail: msg(deps, "work_mode.detail.inline_sleep") });
  }
  for (const code of shells) {
    const result = waitingLock(deps, code, {}, strict, movesToBackground);
    if (result) return result;
  }
  return null;
}

/**
 * Czas czekania z parametrów narzędzia MCP i jego zapis do komunikatu; niepoprawna wartość to
 * czekanie bez końca.
 */
function mcpWaitSeconds(input: PyDict): [number, string] {
  const raw = field(input, "wait_s");
  let waited: number;
  try {
    waited = floatOf(pyTruthy(raw) ? raw : 0);
  } catch (failure) {
    if (failure instanceof FloatConversionError) return [Number.POSITIVE_INFINITY, pyStr(raw)];
    throw failure;
  }
  if (waited <= 0 && (pyTruthy(field(input, "wait_for")) || pyTruthy(field(input, "until")))) {
    return [MCP_WAIT_DEFAULT_S, `default (wait_for/until: ${MCP_WAIT_DEFAULT_S} s)`];
  }
  return [waited, pyStr(raw)];
}

/** Funkcja dotyczy: narzędzia odkładające pracę. */
function waitingLockTool(deps: RulesDeps, tool: string, input: PyDict, strict = true): string | null {
  if (TOOLS_WAITING_STRICT_ONLY.has(tool) && !strict) return null;
  const wait = (detail: string): string => route(deps, "work_mode.lock.wait_tool", { detail });
  if (TOOLS_WAITING.has(tool)) return wait(msg(deps, "work_mode.detail.tool", { tool }));
  if (RECEIPT_RESULT.has(tool) && field(input, "block") !== false) return wait(msg(deps, "work_mode.detail.blocking_result", { tool }));
  const tail = tool.split("__").at(-1) as string;
  if (tool.startsWith("mcp__") || ["danaco_agent_result", "agent_result", "AgentResult"].includes(tail)) {
    const [seconds, value] = mcpWaitSeconds(input);
    const threshold = inlineThresholdSeconds(deps);
    if (seconds > 0 && (strict || seconds >= threshold)) {
      return wait(msg(deps, "work_mode.detail.agent_result_wait", { tool, wait: value, limit: Math.trunc(threshold) }));
    }
  }
  if (MCP_WAIT_NAME.test(tail)) return wait(msg(deps, "work_mode.detail.tool", { tool }));
  return null;
}

/** Czy cały zapis w ciele pętli to dopisywanie do plików o stałej nazwie. */
function appendsOnlyToLog(body: string, dynamic: ReadonlySet<string>): boolean {
  const constant = (target: string): boolean => {
    const names = [...target.matchAll(VARIABLE_SHELL)].map((match) => (match[1] || match[2]) as string);
    return !CONSTANT_BREAKERS.test(target) && !names.some((variable) => dynamic.has(variable)) && !target.replace(VARIABLE_SHELL, "").includes("$");
  };
  for (const [rest, , segment] of commands(body)) {
    const program = name(rest);
    if (program === "tee" && rest.slice(1).some((word) => word === "-a" || word === "--append")) {
      if (!positionalArguments(rest.slice(1), new Set(["-p"])).every(constant)) return false;
    } else if (editInPlace(rest) !== null || EXCHANGE.has(program) || (program === "find" && rest.includes("-delete"))) {
      return false;
    }
    for (const [operator, target] of redirectsWithOperator(segment)) {
      if (target.startsWith("/dev/")) continue;
      if (operator !== ">>" || !constant(target)) return false;
    }
  }
  return true;
}

/** Nazwa formatera albo poprawiacza kodu, który przepisze więcej niż `limit` plików. */
function bulkFormatter(deps: RulesDeps, words: readonly string[], cwd: string, limit: number, remote = false): string | null {
  let rest = [...words];
  let program = name(rest);
  if (LAUNCHERS_PACKAGES.has(program)) {
    const remainder = rest.slice(1).filter((word) => !word.startsWith("-"));
    if (remainder.length === 0) return null;
    rest = [remainder[0] as string, ...rest.slice(rest.indexOf(remainder[0] as string) + 1)];
    program = name(rest);
  }
  const args = rest.slice(1);
  let targets: string[];
  if (program === "ruff") {
    if (args[0] === "format" && !args.some((word) => word === "--check" || word === "--diff")) {
      targets = positionalArguments(args.slice(1));
    } else if (args[0] === "check" && args.some((word) => word === "--fix" || word === "--unsafe-fixes") && !args.includes("--diff")) {
      targets = positionalArguments(args.slice(1));
    } else {
      return null;
    }
  } else if (program === "cargo" && args[0] === "fmt") {
    return args.includes("--check") ? null : "cargo fmt";
  } else if (program === "go" && args[0] === "fmt") {
    return "go fmt";
  } else if (FORMATTERS.has(program)) {
    const [writeOptions, checkOptions] = FORMATTERS.get(program) as readonly [ReadonlySet<string> | null, ReadonlySet<string>];
    if (args.some((word) => checkOptions.has(word))) return null;
    if (writeOptions !== null && !args.some((word) => writeOptions.has(word) || writeOptions.has(word.split("=", 1)[0] as string))) return null;
    targets = positionalArguments(args.filter((word) => !["format", "check", "lint"].includes(word)));
  } else {
    return null;
  }
  if (targets.length === 0) return program;
  for (const target of targets) {
    let path = expandUser(pythonStripChars(target, "'\""), deps.env["HOME"]);
    if (!path.startsWith("/") && cwd) path = joinPath(cwd, path);
    if (["", ".", ".."].includes(target.replace(/\/+$/, "")) || target.endsWith("/") || isDirectory(path)) return program;
  }
  return manyFiles(targets, limit, cwd, new Set(), null, remote, deps.env) ? program : null;
}

/** Funkcja dotyczy: praca masowa (`/danaco-bulk-off`). */
function lockBulk(deps: RulesDeps, text: string, cwd: string, limit: number, depth = 0, remote = false): string | null {
  const dynamic = loopVariables(text);
  const variables = assignments(text);
  const bulk = (detailKey: string, values: Record<string, string> = {}): string => msg(deps, "work_mode.lock.bulk", { detail: msg(deps, detailKey, values) });
  const program_ = (detailName: string): string => bulk("work_mode.detail.program", { name: detailName });
  for (const [rest] of commands(text)) {
    const program = name(rest);
    const edit = editInPlace(rest);
    if (edit !== null && (edit[2] || manyFiles(edit[1], limit, cwd, dynamic, variables, remote, deps.env))) return bulk("work_mode.detail.in_place_many", { name: edit[0] });
    const formatter = bulkFormatter(deps, rest, cwd, limit, remote);
    if (formatter) return bulk("work_mode.detail.formatter_many", { name: formatter });
    if (program === "find") {
      if (rest.includes("-delete")) return program_("find -delete");
      for (const sub of subcommands(rest)) if (writes(sub, sub) || SHELL.has(name(sub))) return program_(`find -exec ${name(sub)}`);
    }
    if (program === "xargs" || program === "parallel") {
      for (const sub of subcommands(rest)) if (writes(sub, sub) || SHELL.has(name(sub))) return program_(`${program} ${name(sub)}`);
    }
    const git = gitSubcommand(rest);
    if (program === "patch") return bulk("work_mode.detail.patch_bulk");
    if (git[0] === "apply" || git[0] === "am") return bulk("work_mode.detail.git_apply_bulk", { sub: git[0] });
    if (git.length > 0) {
      if (git[0] === "reset" && git.includes("--hard")) return program_("git reset --hard");
      if (git[0] === "clean" && git.slice(1).some((word) => word.startsWith("-") && word.includes("f"))) return program_("git clean -f");
      if ((git[0] === "checkout" || git[0] === "restore") && git.slice(1).some((word) => [".", "*", ":/"].includes(word) || /[*?]/.test(word))) {
        return bulk("work_mode.detail.git_many", { sub: git[0] });
      }
    }
    if (program === "rsync" && rest.some((word) => word.startsWith("--delete"))) return program_("rsync --delete");
  }
  for (const [, , body] of loops(text)) {
    if (textWrites(body) && !appendsOnlyToLog(body, dynamic)) return bulk("work_mode.detail.write_loop");
  }
  const [codes, shells] = builtinCode(text);
  for (const code of codes) if (LOOP_CODE.test(code) && WRITE_CODE.test(code)) return bulk("work_mode.detail.inline_code_write_loop");
  for (const code of shells) {
    const result = lockBulk(deps, code, cwd, limit, depth + 1, remote);
    if (result) return result;
  }
  if (depth < 2) {
    for (const [path, body, shell] of scriptFiles(text, cwd, deps, true)) {
      if (shell) {
        const result = lockBulk(deps, body, cwd, limit, depth + 1);
        if (result) return bulk("work_mode.detail.script_inner", { path, inner: innerOfParentheses(result) });
      } else if (LOOP_CODE.test(body) && WRITE_CODE.test(body)) {
        return bulk("work_mode.detail.script_write_loop", { path });
      }
    }
  }
  if (commands(text).some(([rest]) => DATABASE_CLIENTS.has(name(rest)))) {
    for (const sentence of text.split(";")) {
      if (SQL_UPDATE.test(sentence) && (!SQL_WHERE.test(sentence) || SQL_REPLACE.test(sentence))) return bulk("work_mode.detail.bulk_update");
      if (SQL_DELETE.test(sentence) && !SQL_WHERE.test(sentence)) return bulk("work_mode.detail.delete_without_where");
    }
  }
  return null;
}

/** Wyjście programów do dzienników i plików tymczasowych nie jest pisaniem treści. */
function allowedManualTarget(target: string, env: EnvSource): boolean {
  const tmpdir = (env["TMPDIR"] ?? "/tmp").replace(/\/+$/, "");
  const starts = ["/dev/", "/tmp/", "/proc/self/", "$TMPDIR", "${TMPDIR}", tmpdir + "/"];
  return starts.some((start) => target.startsWith(start)) || [".log", ".out", ".err"].some((end) => target.endsWith(end));
}

/**
 * Plik, do którego zapisuje program awk albo sed podany w poleceniu (poza `/dev/`), albo null.
 */
function writeProgramText(words: readonly string[]): string | null {
  const program = name(words);
  const args = words.slice(1);
  if (["awk", "gawk", "mawk", "nawk"].includes(program)) {
    const positional = positionalArguments(args, new Set(["-v", "-F", "-f", "--assign", "--field-separator", "--file"]));
    const programs = args.some((word) => word === "-f" || word === "--file") ? [] : positional.slice(0, 1);
    for (const source of programs) {
      for (const match of pythonStripChars(source, "'\"").matchAll(AWK_WRITE)) {
        const target = pythonStripChars(match[1] as string, '"');
        if (!target.startsWith("/dev/")) return target;
      }
    }
  }
  if (program === "sed" || program === "gsed") {
    let scripts = args.slice(0, -1).flatMap((word, index) => (word === "-e" || word === "--expression" ? [args[index + 1] as string] : []));
    if (scripts.length === 0) scripts = positionalArguments(args, new Set(["-f", "--file", "-l", "--line-length"])).slice(0, 1);
    for (const script of scripts) {
      for (const match of pythonStripChars(script, "'\"").matchAll(SED_WRITE)) {
        const target = (match[1] as string | undefined) || (match[2] as string | undefined) || "";
        if (!target.startsWith("/dev/")) return target;
      }
    }
  }
  return null;
}

/** Funkcja dotyczy: ręczne pisanie treści (`/danaco-manual-off`). */
function lockManual(deps: RulesDeps, text: string, cwd: string, depth = 0): string | null {
  const manual = (detailKey: string, values: Record<string, string> = {}): string => route(deps, "work_mode.lock.manual", { detail: msg(deps, detailKey, values) });
  for (const [rest, , segment] of commands(text)) {
    const program = name(rest);
    const edit = editInPlace(rest);
    if (edit !== null) return manual("work_mode.detail.in_place", { name: edit[0] });
    if (["truncate", "patch", "sponge"].includes(program) || (program === "dd" && rest.some((word) => word.startsWith("of=")))) return manual("work_mode.detail.program", { name: program });
    const programTarget = writeProgramText(rest);
    if (programTarget && !allowedManualTarget(programTarget, deps.env)) return manual("work_mode.detail.program_writes", { name: program, path: programTarget });
    const git = gitSubcommand(rest);
    if (git[0] === "apply" || git[0] === "am") return manual("work_mode.detail.git_sub", { sub: git[0] });
    const targets = [...redirects(segment), ...(program === "tee" ? positionalArguments(rest.slice(1), new Set(["-p"])) : [])];
    for (const target of targets) if (!allowedManualTarget(target, deps.env)) return manual("work_mode.detail.redirect_write", { path: target });
  }
  const [codes, shells] = builtinCode(text);
  for (const code of codes) if (WRITE_CODE.test(code)) return manual("work_mode.detail.inline_code_writes");
  for (const code of shells) {
    const result = lockManual(deps, code, cwd, depth + 1);
    if (result) return result;
  }
  if (depth < 2) {
    for (const [path, body, shell] of scriptFiles(text, cwd, deps, true)) {
      if (shell) {
        if (lockManual(deps, body, cwd, depth + 1)) return manual("work_mode.detail.script_writes", { path });
      } else if (WRITE_CODE.test(body)) {
        return manual("work_mode.detail.script_writes", { path });
      }
    }
  }
  return null;
}

/** Czy słowa polecenia wskazują klienta Code CLI. */
function isCodeCliCommand(words: readonly string[]): boolean {
  return words.length > 0 && (CODE_CLI_PROGRAM_NAMES.has(name(words)) || CODE_CLI_PATH_PATTERN.test(words[0] as string));
}

/** Funkcja dotyczy: odmowa narzędzi uruchamiających albo wznawiających podagentów. */
function denySubagentTool(deps: RulesDeps, tool: string, input: PyDict | null = null): string | null {
  const subagents = (detail: string): string => route(deps, "work_mode.lock.subagents", { detail });
  if (TOOLS_SUBAGENTS.has(tool) || tool === "RemoteTrigger") return subagents(msg(deps, "work_mode.detail.tool", { tool }));
  if (tool === "SendMessage" && ID_AGENT.test(pythonStrip(textOf(input, "to")))) return subagents(msg(deps, "work_mode.detail.agent_resume_message"));
  return null;
}

/** Odmowa polecenia powłoki uruchamiającego agenta (klient Code CLI, `codex`, pakiety). */
function subagentsLockShell(deps: RulesDeps, text: string): string | null {
  const subagents = (detailKey: string): string => route(deps, "work_mode.lock.subagents", { detail: msg(deps, detailKey) });
  for (const [rest] of commands(text)) {
    const program = name(rest);
    if (isCodeCliCommand(rest) && rest.slice(1).some((word) => ["-p", "--print", "--agent", "--agents"].includes(word) || word.startsWith("--print"))) return subagents("work_mode.detail.code_cli_print");
    if (program === "codex" && rest.slice(1).includes("exec")) return subagents("work_mode.detail.codex_exec");
    if (program === "danaco-code-cli" && rest.slice(1).includes("run")) return subagents("work_mode.detail.code_cli_run");
    if (["npx", "bunx", "pnpm", "yarn"].includes(program) && rest.slice(1).some((word) => word.includes("claude-code"))) return subagents("work_mode.detail.code_cli_package");
  }
  return null;
}

/** Funkcja dotyczy: odmowa drugiego poziomu z opisem. */
function secondLevelDenial(deps: RulesDeps, detail: string): string {
  return route(deps, "work_mode.lock.second_level", { detail });
}

/** Plik rejestru zmiennych Danaco Code CLI. */
function gatewayRegistryFile(deps: RulesDeps): string {
  const explicit = readGroup(GATEWAY_VARIABLES, deps.env).VARIABLES_FILE;
  if (explicit) return explicit;
  const root = serverRootOf(deps.hostname.split(".")[0] ?? "", deps.env);
  return root === "" ? join(configHome({ env: deps.env }), GATEWAY_REGISTRY_PATH) : `${root}/danaco-config/${GATEWAY_REGISTRY_PATH}`;
}

/** Funkcja dotyczy: wartość zmiennej z rejestru: `value`, a gdy brak, `default`. */
function registryValue(entries: PyDict, variable: string): PyValue | null {
  const entry = field(entries, variable);
  if (entry === undefined || !isDict(entry)) return null;
  const value = (entry as PyDict)["value"];
  return value === null || value === undefined ? ((entry as PyDict)["default"] ?? null) : value;
}

/** Funkcja dotyczy: wzorzec wywołania bramy API: adres i port wyłącznie z rejestru zmiennych. */
function gatewayPattern(deps: RulesDeps): RegExp {
  let entries: PyValue = {};
  try {
    const data = parsePythonJson(readTextReplacing(gatewayRegistryFile(deps)));
    if (!isDict(data)) throw new AttributeFailure("object has no attribute 'get'");
    const variables = (data as PyDict)["variables"];
    entries = pyTruthy(variables) ? (variables as PyValue) : {};
  } catch (failure) {
    const failureName = (failure as Error).name;
    if (!isSystemError(failure) && failureName !== "JSONDecodeError" && failureName !== "ValueError" && failureName !== "UnicodeDecodeError" && failureName !== "AttributeError") throw failure;
    entries = {};
  }
  if (!isDict(entries)) throw new AttributeFailure("object has no attribute 'get'");
  const address = registryValue(entries as PyDict, "DANACO_API_GATEWAY_ADDRESS");
  const port = registryValue(entries as PyDict, "DANACO_API_GATEWAY_PORT");
  const alternatives = [GATEWAY_URL_FILE_PATTERN];
  if (pyTruthy(address) && typeof port === "number" && Number.isInteger(port)) {
    const text = pyStr(address);
    const hosts = new Set([text, ...(GATEWAY_LOOPBACK_HOSTS.includes(text) ? GATEWAY_LOOPBACK_HOSTS : [])]);
    const escaped = [...hosts]
      .sort((left, right) => Array.from(right).length - Array.from(left).length)
      .map((host) => host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    alternatives.unshift(`(?:${escaped.join("|")}):${port}(?!\\p{Nd})`);
  }
  return new RegExp(alternatives.join("|"), "u");
}

/** Czy każde polecenie potoku tylko czyta (nazwa klienta jest wtedy tekstem). */
function segmentsOnlyRead(text: string): boolean {
  let parsed: ReturnType<typeof commands>;
  try {
    parsed = commands(text);
  } catch {
    return false;
  }
  if (parsed.length === 0) return false;
  for (const [rest] of parsed) {
    const program = name(rest);
    if (!ONLY_READ.has(program)) return false;
    if (program === "find" && rest.slice(1).some((word) => ["-exec", "-execdir", "-ok", "-delete"].includes(word))) return false;
    if (program === "sed" && rest.slice(1).some((word) => word.startsWith("-i") || word === "--in-place")) return false;
    if (program === "awk" && rest.slice(1).some((word) => word.includes("system(") || word.includes("|"))) return false;
    if (program === "git" && rest.length > 1 && !["log", "show", "diff", "grep", "status", "blame", "ls-files"].includes(rest[1] as string)) return false;
    if ((program === "echo" || program === "printf") && parsed.length > 1) return false;
  }
  return true;
}

/** Funkcja dotyczy: zapis pliku: wbudowane `Write`/`Edit` albo odpowiedniki MCP. */
function fileWriteTool(tool: string): boolean {
  return FILE_WRITE_TOOLS.has(tool) || (tool.startsWith("mcp__") && MCP_FILE_WRITE_TOOLS.has(tool.split("__").at(-1) as string));
}

/**
 * Zasada bezwzględna: agent nie powołuje agentów (narzędzia, powłoka, MCP, jednostki i
 * harmonogramy).
 */
function banAgentAbsolute(deps: RulesDeps, tool: string, input: PyDict | null, shell: string | null): string | null {
  const data = input ?? {};
  const tail = tool.split("__").at(-1) as string;
  if (TOOLS_REQUESTING_AGENT.has(tool) || ["danaco_agent_start", "danaco_agent_send", "agent_run", "agent_message", "AgentStart", "AgentSend"].includes(tail)) {
    return msg(deps, "work_mode.detail.tool", { tool });
  }
  if (shell) {
    if (gatewayPattern(deps).test(shell) && !segmentsOnlyRead(shell)) return msg(deps, "work_mode.detail.gateway_call");
    if (CLIENT_IN_TEXT.test(shell) && !ONLY_CLIENT_VERSION.test(shell)) {
      if (REDIRECT_OR_TEE.test(shell) || !segmentsOnlyRead(shell)) return msg(deps, "work_mode.detail.code_cli_in_command");
    }
  }
  if (fileWriteTool(tool)) {
    let content = ["content", "new_string", "new_source"].map((key) => textOf(data, key)).join(" ");
    const editsValue = field(data, "edits");
    const edits = Array.isArray(editsValue) ? editsValue : [];
    content += " " + edits.filter((edit) => isDict(edit)).map((edit) => textOf(edit as PyDict, "new_string")).join(" ");
    const source = stringField(data, "content_from");
    if (source !== null) {
      try {
        content += " " + Array.from(readTextReplacing(source)).slice(0, 1_000_000).join("");
      } catch (failure) {
        if (!isSystemError(failure)) throw failure;
      }
    }
    const path = textOf(data, "file_path") || textOf(data, "notebook_path");
    if ((CLIENT_IN_TEXT.test(content) || gatewayPattern(deps).test(content)) && (LAUNCH_FILE_PATH.test(path) || content.includes(UNIT_LAUNCH_MARKER))) {
      return msg(deps, "work_mode.detail.code_cli_launch_file");
    }
  }
  return null;
}

/** Funkcja dotyczy: narzędzia orkiestratora z `DANACO_WORKFLOW_ORCHESTRATOR_TOOLS` albo domyślne. */
function toolsOrchestrator(deps: RulesDeps): Set<string> {
  const list = readGroup(WORKFLOW, deps.env)
    .ORCHESTRATOR_TOOLS.split(",")
    .map((item) => pythonStrip(item))
    .filter((item) => item !== "");
  return new Set(list.length > 0 ? list : TOOLS_ORCHESTRATOR_DEFAULT);
}

/** Odmowa dla zdarzeń agenta pobocznego: nie tworzy ani nie wznawia innych agentów. */
function denyNestedAgents(deps: RulesDeps, tool: string, input: PyDict | null, shell: string | null, orchestrator = false): string | null {
  if (orchestrator && (toolsOrchestrator(deps).has(tool) || (tool === "SendMessage" && messagesOrchestrator(deps.env)))) return null;
  const absolute = banAgentAbsolute(deps, tool, input, shell);
  if (absolute) return secondLevelDenial(deps, absolute);
  if (TOOLS_SUBAGENTS.has(tool)) return secondLevelDenial(deps, msg(deps, "work_mode.detail.tool", { tool }));
  if (TOOLS_ORDERING_WORK.has(tool)) return secondLevelDenial(deps, msg(deps, "work_mode.detail.tool", { tool }));
  if (tool === "SendMessage" && !PARENT_ADDRESSEES.has(pythonStrip(textOf(input, "to")))) return secondLevelDenial(deps, msg(deps, "work_mode.detail.send_message_other"));
  if (shell) {
    for (const [rest] of commands(shell)) {
      if (name(rest) === "danaco-code-cli" && rest.slice(1).includes("run")) return secondLevelDenial(deps, msg(deps, "work_mode.detail.code_cli_run"));
      if (["npx", "bunx", "pnpm", "yarn"].includes(name(rest)) && rest.slice(1).some((word) => word.includes("claude-code"))) return secondLevelDenial(deps, msg(deps, "work_mode.detail.code_cli_package"));
      if (isCodeCliCommand(rest) && rest.slice(1).some((word) => ["-p", "--print", "--agent", "--agents", "--resume", "-r", "--continue", "-c"].includes(word) || word.startsWith("--print"))) {
        return secondLevelDenial(deps, msg(deps, "work_mode.detail.code_cli_print"));
      }
      if (name(rest) === "codex" && rest.slice(1).includes("exec")) return secondLevelDenial(deps, msg(deps, "work_mode.detail.codex_exec"));
    }
  }
  return null;
}

/** Czy polecenie powłoki uruchamia klienta Code CLI albo `codex`. */
function startsAgent(text: string): boolean {
  return commands(text).some(([rest]) => isCodeCliCommand(rest) || name(rest) === "codex");
}

/** Funkcja dotyczy: wznowienie sesji klienta z wnętrza sesji. */
function resumeSession(deps: RulesDeps, text: string): string | null {
  const flags = new Set(["-r", "--resume", "-c", "--continue", "--session-id", "--fork-session", "--from-pr"]);
  for (const [rest] of commands(text)) {
    if (isCodeCliCommand(rest) && rest.slice(1).some((word) => flags.has(word) || word.startsWith("--resume=") || word.startsWith("--session-id="))) {
      return route(deps, "work_mode.lock.session_resume");
    }
  }
  return null;
}

/** Klient HTTP wskazuje wyłącznie localhost. */
function onlyLocalHttpClient(words: readonly string[]): boolean {
  const unquoted = words.slice(1).map((word) => pythonStripChars(word, "'\""));
  const addresses = unquoted.filter((word) => ADDRESS_SCHEMA.test(word));
  return (
    addresses.length > 0 &&
    !addresses.some((word) => ADDRESS_REMOTE.test(word)) &&
    !words.slice(1).some((word) => !word.startsWith("-") && !ADDRESS_SCHEMA.test(pythonStripChars(word, "'\"")) && NAME_HOST.test(pythonStripChars(word, "'\"")))
  );
}

/** Funkcja dotyczy: blokada sieci (`/danaco-web-off`). */
function networkLock(deps: RulesDeps, text: string, cwd = "", depth = 0): string | null {
  const network = (detailKey: string, values: Record<string, string> = {}): string => msg(deps, "work_mode.lock.network", { detail: msg(deps, detailKey, values) });
  if (SLOT_SHELL.test(text)) return network("work_mode.detail.dev_tcp");
  for (const [rest] of commands(text)) {
    const program = name(rest);
    if (rest.length === 0) continue;
    if (CLIENTS_HTTP.has(program) && onlyLocalHttpClient(rest)) continue;
    if (NETWORK_CLIENTS.has(program) && !(rest.length === 2 && ["--version", "--help", "-h", "-V"].includes(rest[1] as string))) return network("work_mode.detail.program", { name: program });
    if (program === "uv" && ((rest[1] === "pip" && rest[2] !== undefined && ["install", "download", "sync", "compile"].includes(rest[2])) || (rest[1] === "tool" && (rest[2] === "install" || rest[2] === "upgrade")))) {
      return network("work_mode.detail.program", { name: "uv " + rest.slice(1, 3).join(" ") });
    }
    if (!PROGRAMS_TEXT.has(program)) {
      const remote = rest.slice(1).map((word) => pythonStripChars(word, "'\"")).find((word) => ADDRESS_REMOTE.test(word));
      if (remote) return network("work_mode.detail.remote_address", { name: program, address: Array.from(remote).slice(0, 80).join("") });
    }
    if (INTERPRETERS.test(program) && rest.includes("-m")) {
      const module = rest.slice(rest.indexOf("-m") + 1, rest.indexOf("-m") + 3);
      if (module[0] === "pip" && module[1] !== undefined && (NETWORK_PACKAGES.get("pip") as ReadonlySet<string>).has(module[1])) return network("work_mode.detail.download", { name: `${program} -m pip ${module[1]}` });
    }
    if (NETWORK_REMOTE.has(program)) return network("work_mode.detail.program", { name: program });
    if (program === "rsync" && rest.slice(1).some((word) => REMOTE_TARGET.test(word))) return network("work_mode.detail.remote_rsync");
    const git = gitSubcommand(rest);
    if (git.length > 0 && (NETWORK_GIT.has(git[0] as string) || (git[0] === "remote" && git.slice(1).some((word) => NETWORK_GIT_REMOTE.has(word))))) return network("work_mode.detail.git_sub", { sub: git[0] as string });
    const packages = NETWORK_PACKAGES.get(program);
    if (packages !== undefined && rest.slice(1, 3).some((word) => packages.has(word))) return network("work_mode.detail.download", { name: program });
    if (program === "go" && rest[1] === "mod" && rest[2] === "download") return network("work_mode.detail.program", { name: "go mod download" });
  }
  const [codes, shells] = builtinCode(text);
  for (const code of codes) if (NETWORK_CODE.test(code)) return network("work_mode.detail.inline_code_network");
  for (const code of shells) {
    const result = networkLock(deps, code, cwd, depth + 1);
    if (result) return result;
  }
  if (depth < 2) {
    for (const [path, body, shell] of scriptFiles(text, cwd, deps, true)) {
      if (shell) {
        const result = networkLock(deps, body, cwd, depth + 1);
        if (result) return network("work_mode.detail.script_inner", { path, inner: innerOfParentheses(result) });
      } else if (NETWORK_CODE.test(body)) {
        return network("work_mode.detail.script_network", { path });
      }
    }
  }
  return null;
}

export {
  WORKFLOW, WRITE_CODE, LOOP_CODE, SLEEP_CODE, KILL_CODE, DESCRIPTOR_PROCESS, TOOLS_SUBAGENTS, CODE_CLI_PROGRAM_NAMES, CLIENT_IN_TEXT,
  MCP_WAIT_DEFAULT_S, commandShell, lockSudo, lockPython, lockPythonFile, monitoring, sleepSeconds, inlineThresholdSeconds, readTimeout,
  waitsRead, waitingLock, mcpWaitSeconds, waitingLockTool, appendsOnlyToLog, bulkFormatter, lockBulk, allowedManualTarget, writeProgramText,
  lockManual, isCodeCliCommand, denySubagentTool, subagentsLockShell, secondLevelDenial, gatewayRegistryFile, gatewayPattern, segmentsOnlyRead,
  fileWriteTool, banAgentAbsolute, toolsOrchestrator, denyNestedAgents, startsAgent, resumeSession, networkLock, onlyLocalHttpClient,
};

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
