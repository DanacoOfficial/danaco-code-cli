// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/rules-files.
//
// Odpowiedzialność: moduł obejmuje reguły blokad trybu pracy dotyczące plików — zapisu, operacji
// repozytorium, ochrony produkcji, zakresu zapisu, kopii zapasowych oraz usuwania. Każda reguła
// zwraca powód odmowy albo wartość null.
//
// Zależności: biblioteka standardowa node:fs, moduł config, moduły gate/difflib i gate/python oraz
// moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { statSync } from "node:fs";
import { defineGroup, readGroup } from "../../../config/index.ts";
import { SequenceMatcher } from "../gate/difflib.ts";
import { PyAttributeError, fnmatch, isDict, isFile, pyGet, pyIn, pyIter, pyTruthy, readTextReplacing } from "../gate/python.ts";
import type { EnvSource } from "../../../config/index.ts";
import { isServerProfile } from "../../../config/profile.ts";
import { hostPath } from "../host-slots.ts";
import { pythonSplit, pythonStrip, pythonStripChars } from "../python-format.ts";
import { expandUser, joinPath, normalizePath } from "../python-path.ts";
import { pythonRegex } from "../python-regex.ts";
import { realPath } from "../state.ts";
import { parsePythonJson } from "./python-value.ts";
import type { PyDict } from "./python-value.ts";
import { msg, route, stringField, textOf } from "./rules-deps.ts";
import type { RulesDeps } from "./rules-deps.ts";
import {
  MISSING_TARGET, assignments, builtinCode, commands, expandTarget, gitSubcommand, isSystemError, name, positionalArguments, redirects, scriptFiles,
} from "./rules-parse.ts";
import { WRITE_CODE, allowedManualTarget } from "./rules-shell.ts";
import { commandWriteTargets, editInPlace } from "./rules-writes.ts";
import { lastSegment } from "./rules-text.ts";

const re = pythonRegex;

/** Stała dotyczy: grupa PRODUCTION: plik zbioru poleceń wdrożeniowych. */
const PRODUCTION = defineGroup("PRODUCTION", { SET: { kind: "optional" } });

/** Stała dotyczy: podpolecenia gita zmieniające repozytorium albo drzewo robocze. */
const GIT_CHANGE: ReadonlySet<string> = new Set([
  "commit", "add", "rm", "mv", "reset", "restore", "checkout", "switch", "merge", "rebase", "cherry-pick", "revert", "stash", "apply", "am", "clean", "init",
  "gc", "tag", "pull", "clone", "fetch", "branch", "worktree",
]);
const GIT_LIST: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["branch", new Set(["-l", "--list", "-a", "--all", "-r", "--remotes", "-v", "-vv", "--show-current", "--contains", "--merged", "--no-merged", "--format"])],
  ["tag", new Set(["-l", "--list", "-n", "--contains", "--points-at", "--format"])],
  ["stash", new Set(["list", "show"])],
  ["worktree", new Set(["list"])],
]);
const GIT_LOCKED: ReadonlySet<string> = new Set(["commit", "push", "reset", "rebase", "merge", "cherry-pick", "clean", "filter-branch", "filter-repo"]);
const GIT_CODE = re(
  String.raw`\bgit\s+(-\S+\s+)*(commit|push|reset|rebase|merge|cherry-pick|clean|filter-branch|branch\s+-[a-zA-Z]*[dD])\b|` +
    String.raw`['"]git['"]\s*,\s*(['"]-\S+['"]\s*,\s*)*['"](commit|push|reset|rebase|merge|cherry-pick|clean|filter-branch)['"]`,
);
const WRITE_SQL = re(String.raw`(?i)\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|REPLACE|VACUUM|ATTACH|IMPORT)\b|^\.(import|restore|save)\b`);
const CURL_REMOTE_NAME = re(String.raw`^-[a-zA-Z]*[OJ][a-zA-Z]*$`);
const TAR_CLUSTER = re(String.raw`^-[a-zA-Z]+$`);
const LETTERS_ONLY = re(String.raw`^[a-zA-Z]+\Z`);
const TAR_CREATE_CLUSTER = re(String.raw`^[a-zA-Z]*[cru][a-zA-Z]*\Z`);
const BRANCH_DELETE_CLUSTER = re(String.raw`^-[a-zA-Z]*[dD][a-zA-Z]*\Z`);
const TAR_C_ONLY = re(String.raw`^[a-zA-Z]*c[a-zA-Z]*$`);
const WRITE_CREATE: ReadonlySet<string> = new Set([
  "mkdir", "mkfifo", "mknod", "touch", "ln", "install", "sponge", "chmod", "chown", "chgrp", "setfacl", "chattr", "unzip", "7z", "7za", "unrar", "gunzip",
  "bunzip2", "unxz", "unzstd",
]);
const REMOVING: ReadonlySet<string> = new Set(["rm", "rmdir", "unlink", "shred", "srm", "wipe", "trash", "trash-put", "trash-rm", "gio-trash"]);
const COPYING_PROGRAMS: ReadonlySet<string> = new Set(["cp", "mv", "install", "rsync", "scp", "ln"]);

const DEFAULT_PRODUCTION: readonly PyDict[] = [
  { name: "danaco-config-deploy", allow_args: ["--check", "--dry-run", "--status", "--help"] },
  { name: "danaco-managed-deploy", allow_args: ["--check", "--dry-run", "--status", "--help"] },
  { name: "danaco-diagnostic-release", subcommands: ["wydaj"], allow_args: ["--check", "--dry-run"] },
  { name: "danaco-code-cli", subcommands: ["render"], allow_args: ["--check", "--dry-run"] },
  {
    name: "systemctl",
    subcommands: ["restart", "stop", "start", "reload", "reload-or-restart", "try-restart", "try-reload-or-restart", "disable", "mask", "kill", "daemon-reload", "reboot", "poweroff", "halt"],
    allow_args: ["--dry-run"],
  },
  {
    name: "docker",
    subcommands: ["restart", "rm", "stop", "kill", "container restart", "container rm", "container stop", "container kill", "compose down", "compose restart", "compose rm", "compose stop", "compose kill"],
    allow_args: ["--dry-run"],
  },
  { name: "docker-compose", subcommands: ["down", "restart", "rm", "stop", "kill"], allow_args: ["--dry-run"] },
  { name: "podman", subcommands: ["restart", "rm", "stop", "kill", "container restart", "container rm"], allow_args: ["--dry-run"] },
  { name: "tofu", subcommands: ["apply", "destroy"], allow_args: [] },
  { name: "ansible-playbook", allow_args: ["--check", "-C", "--syntax-check", "--list-tasks", "--list-hosts"] },
  { name: "reboot", allow_args: [] },
  { name: "shutdown", allow_args: ["-c"] },
  { name: "poweroff", allow_args: [] },
  { name: "halt", allow_args: [] },
];
/** Stała dotyczy: wzorce ścieżek wdrożeniowych względem katalogu projektów serwera. */
const PRODUCTION_PROJECT_PATTERNS: readonly string[] = [
  "danaco-projects/*/releases/",
  "danaco-projects/*/environments/production/",
  "danaco-projects/*/environments/staging/releases/",
  "danaco-projects/*/environments/rollback/",
];
const SYSTEM_PRODUCTION_PATHS: readonly string[] = ["/etc/systemd/system/", "/etc/caddy/", "/usr/local/sbin/", "/usr/local/bin/"];

/** Stała dotyczy: zmienna DANACO_PRODUCTION_PATHS: lista wzorców ścieżek wdrożeniowych rozdzielonych przecinkami. */
const PRODUCTION_PATHS_GROUP = defineGroup("PRODUCTION", {
  PATHS: { kind: "list", fallback: [] },
});

/**
 * Funkcja dotyczy: domyślne ścieżki wdrożeniowe: jawna lista z `DANACO_PRODUCTION_PATHS`; bez niej w profilu `server`
 * wzorce pod slotami obu serwerów (puste sloty pomijane) i ścieżki systemowe, a poza nim lista pusta.
 */
function defaultProductionPaths(env: EnvSource): string[] {
  const listed = readGroup(PRODUCTION_PATHS_GROUP, env).PATHS;
  if (listed.length > 0) return listed;
  if (!isServerProfile({ env })) return [];
  const projects = PRODUCTION_PROJECT_PATTERNS.flatMap((pattern) =>
    [hostPath("server", pattern, env), hostPath("nexus", pattern, env)].filter((path) => path !== ""),
  );
  return [...projects, ...SYSTEM_PRODUCTION_PATHS];
}
const CREATION_SCOPE: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["mkdir", new Set(["-m", "--mode", "-Z", "--context"])],
  ["mkfifo", new Set(["-m", "--mode"])],
  ["mknod", new Set(["-m", "--mode"])],
  ["touch", new Set(["-d", "--date", "-r", "--reference", "-t"])],
  ["rmdir", new Set()],
]);
const PERMISSIONS_SCOPE: ReadonlySet<string> = new Set(["chmod", "chown", "chgrp", "setfacl", "chattr"]);
const TRAILING_REDIRECT = re(String.raw`^\d*(>>?|>\|)$`);

const BACKUP_NAME = re(
  String.raw`(?i)(\.(bak|backup|bkp|old|orig|save|sav|prev|kopia)(\.[\w-]+)?$|~$` +
    String.raw`|[._-](backup|bak|kopia|copy|snapshot|migawka|stary|stara|old|przed-[\w.-]+|before[\w.-]*)(\.[\w-]+)*$` +
    String.raw`|(^|/)(backups?|kopie|kopia|snapshots?|migawki)(/|$))`,
);
const BACKUP_DIRECTORY = re(String.raw`(?i)(^|/)(backups?|kopie|kopia|snapshots?|migawki)(/|$)`);
const BACKUP_EXTENSION = re(String.raw`(?i)(\.(bak|backup|bkp|old|orig|save|sav|prev|kopia)(\.[\w-]+)?$|~$)`);
const BACKUP_MEMBER = re(
  String.raw`(?i)^(?P<baza>.+?)[._-](?P<slowo>backup|bak|kopia|copy|snapshot|migawka|stary|stara|old|przed-[\w.-]+?|before[\w.-]*?)` +
    String.raw`(?P<koniec>(\.[\w-]+)*)$`,
);
const WORDS_FEATURE: ReadonlySet<string> = new Set(["backup", "kopia", "copy", "snapshot", "migawka"]);

/** Najmniejsze podobieństwo treści, od którego nowy plik jest uznawany za kopię oryginału. */
const BACKUP_SIMILARITY_THRESHOLD = 0.8;

/** Stała dotyczy: największy rozmiar pliku porównywanego z zapisywaną treścią. */
const COMPARE_BYTE_LIMIT = 512 * 1024;

/** Stała dotyczy: największa długość zapisywanej treści porównywanej z oryginałem. */
const COMPARE_CONTENT_LIMIT = 256 * 1024;

const BACKUP_PROGRAMS: ReadonlySet<string> = new Set([
  "pg_dump", "pg_dumpall", "pg_basebackup", "mysqldump", "mariadb-dump", "mariadb-backup", "mariabackup", "xtrabackup", "mongodump", "borg", "borgmatic",
  "restic", "duplicity", "rdiff-backup", "rsnapshot", "timeshift", "kopia", "rclone-backup", "etckeeper",
]);
const OPTIONS_BACKUP = re(String.raw`^(-b|--backup(=.*)?|-[a-zA-Z]*b[a-zA-Z]*)$`);
const CODE_BACKUP = re(String.raw`\bshutil\.make_archive\s*\(|\.backup\s*\(|\bVACUUM\s+INTO\b|\bzipfile\.ZipFile\s*\([^)]*['"]w`, { ignoreCase: true });
const COPYING_CODE = re(String.raw`\bshutil\.(copy|copy2|copyfile|copytree|move)\s*\(|\bfs\.(copyFile|cp)(Sync)?\s*\(|\.copy\s*\(`);
const REMOVAL_CODE = re(
  String.raw`\bos\.(remove|unlink|rmdir|removedirs)\s*\(|\bshutil\.rmtree\s*\(|\.(unlink|rmdir|rm)(Sync)?\s*\(` +
    String.raw`|\bfs\.(unlink|rm|rmdir)(Sync)?\s*\(|\bsend2trash\b|\bFile\.delete|\bunlink\s*\(|\brmtree\s*\(`,
);
const TRASH = re(String.raw`(^|/)(danaco[\w-]*trash|\.?[Tt]rash|kosz)(/|$)`);
const SED_SUFFIX = re(String.raw`^(-[a-zA-Z]*i[^\s=]+|--in-place=.+)$`);
const TAR_CREATE_FLAG = re(String.raw`^-[a-zA-Z]*c`);
const DATABASE_DUMP = re(String.raw`\.(backup|dump|clone|save)\b|VACUUM\s+INTO`, { ignoreCase: true });
const QUOTED_STRING = re(String.raw`['"]([^'"\n]+)['"]`, { global: true });

/** Czy podpolecenie gita (od nazwy podpolecenia) zmienia repozytorium albo drzewo robocze. */
function gitChanges(git: readonly string[]): boolean {
  if (git.length === 0 || !GIT_CHANGE.has(git[0] as string)) return false;
  const lists = GIT_LIST.get(git[0] as string);
  if (lists === undefined) return true;
  const args = git.slice(1);
  if (args.length === 0) return git[0] === "stash";
  return !args.some((word) => lists.has(word.split("=", 1)[0] as string));
}

/** Funkcja dotyczy: wartość opcji programu: `-o plik`, `-sSo plik`, `-oplik`, `--output plik`, `--output=plik`. */
function optionValue(words: readonly string[], short: string, long: readonly string[]): string | null {
  const shortPattern = re(`^-[a-zA-Z]*${short}(.*)$`);
  for (let index = 1; index < words.length; index++) {
    const word = words[index] as string;
    if (long.includes(word) && index + 1 < words.length) return words[index + 1] as string;
    if (long.some((option) => word.startsWith(option + "="))) return word.slice(word.indexOf("=") + 1);
    const match = shortPattern.exec(word);
    if (match && !word.startsWith("--")) return (match[1] as string) || (index + 1 < words.length ? (words[index + 1] as string) : "");
  }
  return null;
}

/** Funkcja dotyczy: opis celu pobrania w komunikacie. */
function downloadedText(deps: RulesDeps, downloaded: string): string {
  if (downloaded === "plik z adresu") return msg(deps, "work_mode.detail.url_file");
  if (downloaded === "rozpakowane pliki") return msg(deps, "work_mode.detail.extracted_files");
  return downloaded;
}

/**
 * Plik, który zapisze program pobierający albo pakujący (`curl -o`, `wget`, `tar -x/-c`), albo
 * null.
 */
function writeDownload(words: readonly string[]): string | null {
  const program = name(words);
  if (program === "curl") {
    const target = optionValue(words, "o", ["--output"]);
    if (target !== null) return target;
    if (words.slice(1).some((word) => ["--remote-name", "--remote-name-all", "--remote-header-name"].includes(word) || CURL_REMOTE_NAME.test(word))) return "plik z adresu";
    return null;
  }
  if (program === "wget") {
    if (words.includes("--spider")) return null;
    const target = optionValue(words, "O", ["--output-document"]);
    return target !== null ? target : "plik z adresu";
  }
  if (program === "tar" || program === "bsdtar") {
    const mode = (words.length > 1 ? (words[1] as string) : "").replace(/^-+/, "");
    const clusters = [mode, ...words.slice(2).filter((word) => TAR_CLUSTER.test(word)).map((word) => word.replace(/^-+/, ""))];
    if (words.includes("--extract") || words.includes("--get") || clusters.some((cluster) => LETTERS_ONLY.test(cluster) && cluster.includes("x"))) {
      return optionValue(words, "C", ["--directory"]) || "rozpakowane pliki";
    }
    if (words.some((word) => ["--create", "--append", "--update"].includes(word)) || clusters.some((cluster) => cluster !== "" && TAR_CREATE_CLUSTER.test(cluster))) {
      let target = optionValue(words, "f", ["--file"]);
      if (target === null && mode.includes("f") && words.length > 2) target = words[2] as string;
      return target !== null && target !== "-" ? target : null;
    }
  }
  return null;
}

/** Funkcja dotyczy: blokada zapisu (`/danaco-write-off`). */
function writeLock(deps: RulesDeps, text: string, cwd = "", depth = 0): string | null {
  const locked = (detailKey: string, values: Record<string, string> = {}): string => route(deps, "work_mode.lock.write", { detail: msg(deps, detailKey, values) });
  for (const [rest, , segment] of commands(text)) {
    const program = name(rest);
    if (rest.length === 0) continue;
    if (editInPlace(rest) !== null) return locked("work_mode.detail.in_place", { name: program });
    if (["rm", "shred", "unlink", "truncate", "dd", "patch"].includes(program) || REMOVING.has(program)) return locked("work_mode.detail.program", { name: program });
    if (program === "find" && rest.slice(1).some((word) => ["-delete", "-fprint", "-fprintf", "-fls"].includes(word))) return locked("work_mode.detail.program", { name: "find -delete" });
    if (program === "gio" && rest.length > 1 && ["trash", "remove", "copy", "move", "rename", "mkdir", "save", "set"].includes(rest[1] as string)) return locked("work_mode.detail.gio", { sub: rest[1] as string });
    if ((program === "sqlite3" || program === "duckdb") && WRITE_SQL.test(rest.slice(2).map((word) => pythonStripChars(word, "'\"")).join(" "))) return locked("work_mode.detail.database_write", { name: program });
    if (WRITE_CREATE.has(program)) return locked("work_mode.detail.program", { name: program });
    if (program === "mv" || program === "cp" || program === "tee" || program === "rsync") {
      let targets = program !== "tee" ? positionalArguments(rest.slice(1), new Set(["-t", "--target-directory"])) : positionalArguments(rest.slice(1), new Set(["-p"]));
      if (program === "mv" || program === "cp" || program === "rsync") targets = targets.length > 1 ? targets.slice(1) : targets;
      if (targets.some((target) => !allowedManualTarget(target, deps.env)) || targets.length === 0) return locked("work_mode.detail.program", { name: program });
    }
    const git = gitSubcommand(rest);
    if (gitChanges(git)) return locked("work_mode.detail.git_sub", { sub: git[0] as string });
    const downloaded = writeDownload(rest);
    if (downloaded && downloaded !== "-" && !(allowedManualTarget(downloaded, deps.env) || allowedManualTarget(downloaded.replace(/\/+$/, "") + "/", deps.env))) {
      return locked("work_mode.detail.download_writes", { name: program, target: downloadedText(deps, downloaded) });
    }
    for (const target of redirects(segment)) if (!allowedManualTarget(target, deps.env)) return locked("work_mode.detail.write_to", { path: target });
  }
  const [codes, shells] = builtinCode(text);
  for (const code of codes) if (WRITE_CODE.test(code) || REMOVAL_CODE.test(code)) return locked("work_mode.detail.inline_code_writes");
  for (const code of shells) {
    const result = writeLock(deps, code, cwd, depth + 1);
    if (result) return result;
  }
  if (depth < 2) {
    for (const [path, body, shell] of scriptFiles(text, cwd, deps, true)) {
      if (shell) {
        if (writeLock(deps, body, cwd, depth + 1)) return locked("work_mode.detail.script_changes", { path });
      } else if (WRITE_CODE.test(body) || REMOVAL_CODE.test(body)) {
        return locked("work_mode.detail.script_changes", { path });
      }
    }
  }
  return null;
}

/** Funkcja dotyczy: blokada zmieniających poleceń gita (`/danaco-git-off`). */
function lockGit(deps: RulesDeps, text: string, depth = 0): string | null {
  const locked = (detailKey: string, values: Record<string, string> = {}): string => route(deps, "work_mode.lock.git", { detail: msg(deps, detailKey, values) });
  for (const [rest] of commands(text)) {
    const git = gitSubcommand(rest);
    if (git.length === 0) continue;
    if (GIT_LOCKED.has(git[0] as string)) return locked("work_mode.detail.git_sub", { sub: git[0] as string });
    if (git[0] === "branch" && git.slice(1).some((word) => ["-d", "-D", "--delete"].includes(word) || BRANCH_DELETE_CLUSTER.test(word))) return locked("work_mode.detail.git_sub", { sub: "branch -d" });
  }
  const [codes, shells] = builtinCode(text);
  for (const code of codes) if (GIT_CODE.test(code)) return locked("work_mode.detail.inline_code_git");
  for (const code of shells) {
    const result = lockGit(deps, code, depth + 1);
    if (result) return result;
  }
  return null;
}

/** Funkcja dotyczy: zawartość pliku `production.json` jako słownik albo pusty słownik. */
function productionFile(deps: RulesDeps): PyDict {
  const file = readGroup(PRODUCTION, deps.env).SET || joinPath(deps.codeDirectory, "production.json");
  try {
    const data = parsePythonJson(readTextReplacing(file));
    return isDict(data) ? (data as PyDict) : {};
  } catch (failure) {
    const failureName = (failure as Error).name;
    if (isSystemError(failure) || failureName === "JSONDecodeError" || failureName === "ValueError" || failureName === "UnicodeDecodeError") return {};
    throw failure;
  }
}

/** Polecenia ze `production.json` (zły plik daje zbiór domyślny). */
function productionSet(deps: RulesDeps): PyDict[] {
  const fromFile = productionFile(deps)["commands"];
  if (Array.isArray(fromFile) && fromFile.length > 0 && fromFile.every((item) => isDict(item) && typeof (item as PyDict)["name"] === "string")) return fromFile as PyDict[];
  return DEFAULT_PRODUCTION as PyDict[];
}

/** Wzorce ścieżek wdrożeniowych ze `production.json` (zły plik daje ścieżki domyślne). */
function productionPaths(deps: RulesDeps): string[] {
  const paths = productionFile(deps)["paths"];
  if (Array.isArray(paths) && paths.length > 0 && paths.every((item) => typeof item === "string" && item.startsWith("/"))) return paths as string[];
  return defaultProductionPaths(deps.env);
}

/** Funkcja dotyczy: odmowa zapisu w ścieżkach wdrożeniowych przy `/danaco-production-off`. */
function writeLockProduction(deps: RulesDeps, targets: readonly string[], cwd = "", patterns: readonly string[] | null = null): string | null {
  const list = patterns !== null ? patterns : productionPaths(deps);
  for (const original of targets) {
    const target = expandTarget(original, null, deps.env);
    if (!target || target.includes(MISSING_TARGET)) continue;
    const full = realPath(target.startsWith("/") ? target : joinPath(cwd || process.cwd(), target));
    for (const pattern of list) {
      const directory = pattern.replace(/\/+$/, "");
      if (fnmatch(full, directory) || fnmatch(full, directory + "/*")) return route(deps, "work_mode.lock.production_path", { path: full });
    }
  }
  return null;
}

/** Funkcja dotyczy: wynik `entry.get("allow_args", ())` użyty w operatorze `in`. */
function allowedArgument(entry: PyDict, word: string): boolean {
  const container = Object.hasOwn(entry, "allow_args") ? entry["allow_args"] : [];
  return pyIn(word.split("=", 1)[0], container) || pyIn(word, container);
}

/** Funkcja dotyczy: wdrożenia i restarty ze zbioru `production.json` (`/danaco-production-off`). */
function lockProduction(deps: RulesDeps, text: string, set: readonly PyDict[] | null = null, depth = 0): string | null {
  const collection = set !== null ? set : productionSet(deps);
  const locked = (label: string): string => route(deps, "work_mode.lock.production", { detail: msg(deps, "work_mode.detail.program", { name: label }) });
  for (const [rest] of commands(text)) {
    const program = name(rest);
    for (const entry of collection) {
      if (program !== entry["name"]) continue;
      const args = rest.slice(1);
      if (args.some((word) => allowedArgument(entry, word))) continue;
      const entrySubcommands = pyGet(entry, "subcommands", null);
      if (!pyTruthy(entrySubcommands)) return locked(program);
      const positional = args.filter((word) => !word.startsWith("-"));
      for (const phrase of pyIter(entrySubcommands)) {
        if (typeof phrase !== "string") throw new PyAttributeError(`'${typeof phrase}' object has no attribute 'split'`);
        const words = pythonSplit(phrase);
        const limit = Math.min(3, positional.length);
        for (let index = 0; index < limit; index++) {
          const slice = positional.slice(index, index + words.length);
          if (slice.length === words.length && slice.every((word, position) => word === words[position])) return locked(`${program} ${phrase}`);
        }
      }
    }
  }
  const shells = builtinCode(text)[1];
  for (const code of shells) {
    const result = lockProduction(deps, code, collection, depth + 1);
    if (result) return result;
  }
  return null;
}

/** Katalog, w którym zadziała `git` (`-C katalog`), albo `.`. */
function gitDirectory(words: readonly string[]): string {
  for (let index = 1; index < words.length; index++) {
    if (words[index] === "-C" && index + 1 < words.length) return pythonStripChars(words[index + 1] as string, "'\"");
  }
  return ".";
}

/** Cele zapisu polecenia i powód, dla którego celu nie da się ustalić statycznie. */
function scopeTargets(deps: RulesDeps, text: string, depth = 0, cwd = ""): [string[], string | null] {
  const variables = assignments(text);
  const targets: string[] = [];
  let reason: string | null = null;
  const all = commands(text);
  const changesDirectory = all.some(([rest]) => ["cd", "pushd", "popd"].includes(name(rest)));
  for (const [rest, , segment] of all) {
    if (rest.length === 0) continue;
    const program = name(rest);
    targets.push(...commandWriteTargets(rest, segment));
    if (TRAILING_REDIRECT.test(segment.at(-1) as string)) reason = reason || msg(deps, "work_mode.detail.scope_substitution");
    if (CREATION_SCOPE.has(program)) {
      targets.push(...positionalArguments(rest.slice(1), CREATION_SCOPE.get(program)));
    } else if (PERMISSIONS_SCOPE.has(program)) {
      targets.push(...positionalArguments(rest.slice(1), new Set(["--reference"])).slice(1));
    }
    const git = gitSubcommand(rest);
    if (gitChanges(git)) targets.push(gitDirectory(rest));
    const downloaded = writeDownload(rest);
    if (downloaded && downloaded !== "-") targets.push(downloaded === "plik z adresu" || downloaded === "rozpakowane pliki" ? "." : downloaded);
    if (["unzip", "7z", "7za", "unrar"].includes(program) && !rest.slice(1).some((word) => ["-l", "-t", "-v"].includes(word))) {
      const directory = program === "unzip" ? optionValue(rest, "d", ["--output-dir"]) : null;
      targets.push(directory || ".");
    }
  }
  const expanded: string[] = [];
  for (const target of targets) {
    const full = expandTarget(target, variables, deps.env);
    if (full.includes(MISSING_TARGET)) reason = reason || msg(deps, "work_mode.detail.scope_shell_value", { target });
    else if (changesDirectory && !full.startsWith("/")) reason = reason || msg(deps, "work_mode.detail.scope_relative_cd", { target });
    else expanded.push(full);
  }
  const [codes, shells] = builtinCode(text);
  for (const code of codes) if (WRITE_CODE.test(code)) reason = reason || msg(deps, "work_mode.detail.scope_inline_code");
  for (const code of shells) {
    const [subTargets, subReason] = scopeTargets(deps, code, depth + 1, cwd);
    expanded.push(...subTargets);
    reason = reason || subReason;
  }
  if (depth < 2) {
    for (const [path, body, shell] of scriptFiles(text, cwd, deps, true)) {
      if (shell) {
        const [subTargets, subReason] = scopeTargets(deps, body, depth + 1, cwd);
        expanded.push(...subTargets);
        reason = reason || (subReason ? msg(deps, "work_mode.detail.script_inner", { path, inner: subReason }) : null);
      } else if (WRITE_CODE.test(body)) {
        reason = reason || msg(deps, "work_mode.detail.scope_script", { path });
      }
    }
  }
  return [expanded, reason];
}

/** Odmowa, gdy cel zapisu leży poza katalogami zakresu albo nie da się go ustalić. */
function scopeLock(
  deps: RulesDeps,
  targets: readonly string[],
  directories: readonly string[],
  cwd = "",
  additional: readonly string[] = [],
  undetermined: string | null = null,
  source = "",
): string | null {
  const denial = (detail: string, dirs: string): string =>
    source ? route(deps, "work_mode.lock.scope_team", { source, detail, dirs }) : route(deps, "work_mode.lock.scope", { detail, dirs });
  const allowed = [...directories, ...additional].filter((directory) => directory).map((directory) => realPath(directory));
  const listed = directories.join(", ");
  if (undetermined) return denial(msg(deps, "work_mode.detail.scope_undetermined", { reason: undetermined }), listed);
  for (const original of targets) {
    const target = expandTarget(original, null, deps.env);
    if (!target) continue;
    if (target.includes(MISSING_TARGET)) return denial(msg(deps, "work_mode.detail.scope_target_undetermined", { target: target.replaceAll(MISSING_TARGET, "?") }), listed);
    if (target.startsWith("/dev/")) continue;
    const full = realPath(target.startsWith("/") ? target : joinPath(cwd || process.cwd(), target));
    if (!allowed.some((directory) => full === directory || full.startsWith(directory.replace(/\/+$/, "") + "/"))) return denial(msg(deps, "work_mode.detail.scope_outside", { path: full }), listed);
  }
  return null;
}

/** Czy zapisywana treść jest (prawie) treścią istniejącego pliku. */
function contentIsOriginal(path: string, content: string): boolean {
  let original: string;
  try {
    if (!isFile(path) || statSync(path).size > COMPARE_BYTE_LIMIT) return false;
    original = readTextReplacing(path);
  } catch (failure) {
    if (isSystemError(failure)) return false;
    throw failure;
  }
  if (pythonStrip(original) === pythonStrip(content)) return true;
  if (Array.from(content).length > COMPARE_CONTENT_LIMIT) return false;
  return new SequenceMatcher(null, Array.from(original), Array.from(content), false).ratio() >= BACKUP_SIMILARITY_THRESHOLD;
}

/** Czy nazwa wygląda na kopię zapasową, migawkę albo wersję „przed zmianą”. */
function looksLikeBackup(path: string): boolean {
  const trimmed = pythonStripChars(path, "'\"").replace(/\/+$/, "");
  return trimmed !== "" && BACKUP_NAME.test(trimmed);
}

/** Funkcja dotyczy: pełna ścieżka z rozwiniętym `~` i katalogiem roboczym. */
function fullPath(deps: RulesDeps, path: string, cwd: string): string {
  const expanded = expandUser(pythonStripChars(path, "'\""), deps.env["HOME"]);
  return expanded.startsWith("/") || !cwd ? expanded : joinPath(cwd, expanded);
}

/**
 * Czy zapis pod ścieżką jest kopią istniejącego pliku lub katalogu, a nie zwykłym nowym plikiem.
 */
function backupExisting(deps: RulesDeps, path: string, cwd = "", otherWords: readonly string[] | null = null, content: string | null = null): boolean {
  const trimmed = pythonStripChars(path, "'\"").replace(/\/+$/, "");
  if (trimmed === "" || !BACKUP_NAME.test(trimmed)) return false;
  const expanded = expandTarget(trimmed, null, deps.env);
  if (!expanded.includes("\x00") && isFile(fullPath(deps, expanded, cwd))) return false;
  const fileName = lastSegment(trimmed, "/");
  const directory = trimmed.slice(0, trimmed.length - fileName.length);
  const member = BACKUP_MEMBER.exec(fileName);
  if (BACKUP_DIRECTORY.test(directory) || BACKUP_EXTENSION.test(fileName) || !member) return true;
  const groups = member.groups as Record<string, string>;
  const original = directory + (groups["baza"] as string) + (groups["koniec"] as string);
  const full = fullPath(deps, original, cwd);
  const given = (otherWords ?? []).some((word) => normalizePath(fullPath(deps, word, cwd)) === normalizePath(full));
  if (WORDS_FEATURE.has((groups["slowo"] as string).toLowerCase())) return given || (content !== null && contentIsOriginal(full, content));
  return pathExists(full) || given;
}

/** Czy ścieżka istnieje (z podążaniem za dowiązaniem). */
function pathExists(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Narzędzia plikowe zapisujące kopię istniejącego pliku. */
function backupLockFile(deps: RulesDeps, tool: string, input: PyDict, cwd = ""): string | null {
  const content = stringField(input, "content");
  for (const key of ["file_path", "notebook_path", "path"]) {
    const path = textOf(input, key);
    if (path && backupExisting(deps, path, cwd, null, content !== null ? content : "")) return route(deps, "work_mode.lock.copies_file", { tool, path });
  }
  return null;
}

/** Funkcja dotyczy: nazwy nowej gałęzi, znacznika albo drzewa roboczego tworzonych poleceniem gita. */
function newGitNames(git: readonly string[]): string[] {
  if (git.length === 0 || !["branch", "tag", "checkout", "switch", "worktree"].includes(git[0] as string)) return [];
  let rest = git.slice(1);
  if (rest.includes("--")) rest = rest.slice(0, rest.indexOf("--"));
  const options = rest.filter((word) => word.startsWith("-"));
  const positional = rest.filter((word) => !word.startsWith("-"));
  const creating = ["-b", "-B", "-c", "-C", "--orphan", "--create", "--force-create"];
  const fromOptions = rest.slice(0, -1).flatMap((word, index) => (creating.includes(word) ? [rest[index + 1] as string] : []));
  if (git[0] === "checkout" || git[0] === "switch") return fromOptions;
  if (git[0] === "worktree") return [...fromOptions, ...(positional[0] === "add" ? positional.slice(1, 2) : [])];
  if (options.some((option) => ["-d", "-D", "--delete", "-l", "--list", "-v", "-a", "-r"].includes(option))) return [];
  if (options.some((option) => ["-m", "-M", "--move"].includes(option))) return positional.slice(-1);
  return positional.slice(0, 1);
}

/** Kopie zapasowe, migawki, zrzuty i archiwa w poleceniu powłoki (`/danaco-copy-off`). */
function backupLock(deps: RulesDeps, text: string, cwd: string, depth = 0): string | null {
  const copies = (detailKey: string, values: Record<string, string> = {}): string => route(deps, "work_mode.lock.copies", { detail: msg(deps, detailKey, values) });
  for (const [rest, , segment] of commands(text)) {
    const program = name(rest);
    if (!program) continue;
    if (BACKUP_PROGRAMS.has(program)) return copies("work_mode.detail.program", { name: program });
    if (["cp", "mv", "install", "ln", "rsync", "scp", "dd"].includes(program) && rest.slice(1).some((word) => OPTIONS_BACKUP.test(word)) && program !== "scp" && program !== "dd") return copies("work_mode.detail.copy_overwrite", { name: program });
    if (["sed", "perl", "ruby"].includes(program) && rest.slice(1).some((word) => SED_SUFFIX.test(word))) return copies("work_mode.detail.copy_suffix", { name: program });
    if (program === "tar" && rest.length > 1 && (rest.slice(1).some((word) => word === "-c" || word === "--create" || TAR_CREATE_FLAG.test(word)) || TAR_C_ONLY.test(rest[1] as string))) return copies("work_mode.detail.archive_tar");
    if (["zip", "7z", "7za", "7zz", "rar"].includes(program) && (program === "zip" || rest.slice(1, 2).includes("a"))) return copies("work_mode.detail.archive", { name: program });
    if (program === "lvcreate" && rest.slice(1).some((word) => word === "-s" || word === "--snapshot")) return copies("work_mode.detail.snapshot_lvm");
    if (program === "zfs" && rest.slice(1, 2).includes("snapshot")) return copies("work_mode.detail.snapshot_zfs");
    if (program === "btrfs" && rest.slice(1, 4).includes("snapshot")) return copies("work_mode.detail.snapshot_btrfs");
    if (program === "virsh" && rest.slice(1).some((word) => word.startsWith("snapshot-create"))) return copies("work_mode.detail.snapshot_vm");
    if (program === "qemu-img" && rest.slice(1, 2).includes("snapshot") && rest.includes("-c")) return copies("work_mode.detail.snapshot_qemu");
    if ((program === "sqlite3" || program === "duckdb") && DATABASE_DUMP.test(segment.join(" "))) return copies("work_mode.detail.database_dump", { name: program });
    const git = gitSubcommand(rest);
    if (git.length > 0) {
      if (git[0] === "stash" && (git.length === 1 || ["push", "save", "-u", "--include-untracked", "-k", "--keep-index", "-a", "--all", "-m"].includes(git[1] as string))) return copies("work_mode.detail.git_sub", { sub: "stash" });
      if (git[0] === "bundle" && git.slice(1, 2).includes("create")) return copies("work_mode.detail.git_sub", { sub: "bundle create" });
      if (newGitNames(git).some((item) => looksLikeBackup(item))) return copies("work_mode.detail.git_copy_name", { sub: git[0] as string });
    }
  }
  for (const [rest, , segment] of commands(text)) {
    const program = name(rest);
    if (COPYING_PROGRAMS.has(program)) {
      const positional = positionalArguments(rest.slice(1), new Set(["-t", "--target-directory", "-S", "--suffix"]));
      for (const target of positional.length > 1 ? positional.slice(1) : positional) {
        if (looksLikeBackup(target)) return copies("work_mode.detail.copy_target", { path: target });
      }
    } else if (!REMOVING.has(program)) {
      for (const target of commandWriteTargets(rest, segment)) {
        if (backupExisting(deps, target, cwd, segment.map((word) => pythonStripChars(word, "'\"")))) return copies("work_mode.detail.copy_target", { path: target });
      }
    }
  }
  const [codes, shells] = builtinCode(text);
  for (const code of codes) {
    if (CODE_BACKUP.test(code) || (COPYING_CODE.test(code) && [...code.matchAll(QUOTED_STRING)].some((match) => looksLikeBackup(match[1] as string)))) return copies("work_mode.detail.inline_code_copy");
  }
  for (const code of shells) {
    const result = backupLock(deps, code, cwd, depth + 1);
    if (result) return result;
  }
  if (depth < 2) {
    for (const [path, body, shell] of scriptFiles(text, cwd, deps)) {
      const result = shell ? backupLock(deps, body, cwd, depth + 1) : CODE_BACKUP.test(body) ? copies("work_mode.detail.script_copy", { path }) : null;
      if (result) return result;
    }
  }
  return null;
}

/** Funkcja dotyczy: usuwanie plików i katalogów w poleceniu powłoki, także do kosza (`/danaco-remove-off`). */
function removalLock(deps: RulesDeps, text: string, cwd: string, depth = 0): string | null {
  const removal = (detailKey: string, values: Record<string, string> = {}): string => route(deps, "work_mode.lock.remove", { detail: msg(deps, detailKey, values) });
  for (const [rest] of commands(text)) {
    const program = name(rest);
    if (!program) continue;
    if (REMOVING.has(program)) return removal("work_mode.detail.program", { name: program });
    if (program === "gio" && rest.length > 1 && ["trash", "remove"].includes(rest[1] as string)) return removal("work_mode.detail.gio", { sub: rest[1] as string });
    if (program === "find" && rest.includes("-delete")) return removal("work_mode.detail.program", { name: "find -delete" });
    if (program === "rsync" && rest.some((word) => word.startsWith("--delete") || word === "--remove-source-files")) return removal("work_mode.detail.rsync_delete");
    if (program === "mv" && rest.slice(1).some((word) => TRASH.test(pythonStripChars(word, "'\"")))) return removal("work_mode.detail.move_to_trash");
    const git = gitSubcommand(rest);
    if (git.length > 0 && (git[0] === "rm" || git[0] === "clean")) return removal("work_mode.detail.git_sub", { sub: git[0] });
  }
  const [codes, shells] = builtinCode(text);
  for (const code of codes) if (REMOVAL_CODE.test(code)) return removal("work_mode.detail.inline_code_remove");
  for (const code of shells) {
    const result = removalLock(deps, code, cwd, depth + 1);
    if (result) return result;
  }
  if (depth < 2) {
    for (const [path, body, shell] of scriptFiles(text, cwd, deps)) {
      const result = shell ? removalLock(deps, body, cwd, depth + 1) : REMOVAL_CODE.test(body) ? removal("work_mode.detail.script_remove", { path }) : null;
      if (result) return result;
    }
  }
  return null;
}

export {
  PRODUCTION, REMOVAL_CODE, REMOVING, DEFAULT_PRODUCTION, defaultProductionPaths, gitChanges, optionValue, downloadedText, writeDownload, writeLock,
  lockGit, productionSet, productionPaths, writeLockProduction, lockProduction, scopeTargets, scopeLock, looksLikeBackup, backupExisting,
  backupLockFile, newGitNames, backupLock, removalLock,
};

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
