// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-tool-protection.
//
// Odpowiedzialność: moduł chroni proces klienta, transkrypt oraz konfigurację przed poleceniami
// modelu przy wywołaniu narzędzia — rozpoznaje polecenia mogące zakończyć proces klienta, zapisać do
// deskryptora innego procesu, zmodyfikować transkrypt albo wyłączyć mechanizmy ochronne.
//
// Zależności: biblioteka standardowa node:fs, moduł config (grupy zmiennych), moduły python-regex,
// python-path, shell-fragments oraz moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { statSync } from "node:fs";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { pythonRegex } from "../python-regex.ts";
import { expandUser, joinPath, normalizePath } from "../python-path.ts";
import { realPath } from "./event-tool-paths.ts";
import { globPaths } from "./rules-text.ts";
import { route } from "./rules-deps.ts";
import type { RulesDeps } from "./rules-deps.ts";
import * as R from "./rules.ts";
import { withoutHeredoc } from "../shell-fragments.ts";
import { pythonIntOrNull } from "./python-digits.ts";
import { pyStrOf, pythonBasename, pythonDirname } from "./python-string-ops.ts";
import { pyTruthy } from "./python-value.ts";
import { programsPath } from "../host-slots.ts";
import type { PyDict } from "./python-value.ts";

/** Katalog programów zaufanych, katalog główny pluginu i katalog ustawień klienta bywają przeniesione, więc pochodzą ze zmiennych. */
const PROTECTION = defineGroup("PROTECTION", {
  PROGRAMS_DIRECTORY: { kind: "optional" },
  PLUGIN_ROOT: { kind: "optional" },
  CONFIG_DIRECTORY: { kind: "optional" },
  CONFIG_DIRECTORY_NAME: { kind: "string", fallback: ".cla" + "ude" },
  PLUGIN_DATA_MARKER: { kind: "string", fallback: "CLAUDE" + "_PLUGIN_DATA" },
  STATE_MARKER: { kind: "string", fallback: "DANACO_WORK_STATE" },
  DATA_DIRECTORY_PREFIX: { kind: "string", fallback: "danaco-praca" },
});

/** Pola wejścia narzędzi plikowych, w których model podaje ścieżkę. */
const PATHS_FILE = ["file_path", "notebook_path", "path"] as const;

const CLIENT_NAME = "cla" + "ude";
const TRANSCRIPT_CLIENT = pythonRegex(String.raw`(^|/)\.` + CLIENT_NAME + String.raw`/projects/[^\s"']*\.jsonl`);
const PROTECTED_PATHS = pythonRegex(
  String.raw`(^|/)\.` + CLIENT_NAME + String.raw`/(settings[\w.-]*\.json|plugins(/|$))|managed-settings|/etc/` + CLIENT_NAME + String.raw`-code(/|$)`,
);
const KILL_SUBSTITUTION = pythonRegex(String.raw`(?<![\w-])kill\b[^\n;|&]*[$` + "`" + "]");
const INTEGER_ARGUMENT = pythonRegex(String.raw`^(?:-?\d+)$`);
const CODE_CLI_PLUGIN_VERB = ["disable", "uninstall", "remove", "rm", "marketplace"];

/** Typ dotyczy: zależności ochrony: zależności reguł oraz dostęp do zbioru identyfikatorów procesów nadrzędnych. */
interface ProtectionDeps {
  readonly rules: RulesDeps;
  readonly ancestors: () => ReadonlySet<number>;
}

/**
 * Wyodrębnia człony polecenia z rozpoznanej struktury polecenia powłoki.
 *
 * @param command Rozpoznana struktura polecenia.
 * @returns Tablica członów polecenia.
 */
function words(command: R.ParsedCommand): string[] {
  return command[0];
}

/** Czy tekst wskazuje katalog stanu trybów, także pod inną nazwą instalacji albo maską. */
function relatedFromState(text: string, directory: string, env: EnvSource): boolean {
  if (!text) return false;
  const settings = readGroup(PROTECTION, env);
  const data = pythonDirname(directory);
  const markers = [directory, settings.PLUGIN_DATA_MARKER, settings.STATE_MARKER];
  if (pythonBasename(data).startsWith(settings.DATA_DIRECTORY_PREFIX)) markers.push(data);
  if (markers.some((marker) => marker !== "" && text.includes(marker as string))) return true;
  return pythonRegex(String.raw`plugins/data/(` + settings.DATA_DIRECTORY_PREFIX + String.raw`|[^/\s"']*[*?\[])`).test(text);
}

/** Dopisuje zdanie o źródle ograniczenia osobno do wersji angielskiej i polskiej komunikatu. */
function withSource(deps: RulesDeps, result: string, key: string): string {
  const [english, polish] = deps.notice.messages.parts(key);
  const newline = result.indexOf("\n");
  const rest = newline < 0 ? "" : result.slice(newline + 1);
  if (rest === "") return `${result} ${english}`;
  return `${result.slice(0, newline)} ${english}\n${rest} ${polish}`;
}

/** Powód odmowy, gdy polecenie mogłoby zakończyć klienta (a z nim sesję) albo jego proces nadrzędny. */
function killingClient(deps: ProtectionDeps, shell: string, cwd = "", depth = 0): string | null {
  const rules = deps.rules;
  if (KILL_SUBSTITUTION.test(shell)) return route(rules, "work_mode.event.kill_substitution");
  const ancestors = deps.ancestors();
  for (const command of R.commands(shell)) {
    const core = words(command);
    const name = R.name(core);
    if (name === "pkill" || name === "killall" || name === "skill") return route(rules, "work_mode.event.kill_by_name", { name });
    if (name !== "kill") continue;
    let afterDashes = false;
    const rest = core.slice(1);
    for (let index = 0; index < rest.length; index++) {
      const argument = rest[index] as string;
      if (argument === "--") {
        afterDashes = true;
        continue;
      }
      if (!INTEGER_ARGUMENT.test(argument)) continue;
      const parsed = pythonIntOrNull(argument);
      if (parsed === null) continue;
      const value = Number(parsed);
      if ((value <= 0 && (index > 0 || afterDashes)) || value === 0 || value === -1 || ancestors.has(Math.abs(value))) return route(rules, "work_mode.event.kill_group");
      if (value > 0 && ancestors.has(value)) return route(rules, "work_mode.event.kill_client");
    }
  }
  const [codes, embedded] = R.builtinCode(shell);
  for (const code of codes) if (R.KILL_CODE.test(code)) return route(rules, "work_mode.event.kill_inline_code");
  for (const code of embedded) {
    const result = killingClient(deps, code, cwd, depth + 1);
    if (result) return result;
  }
  if (depth < 2) {
    for (const [path, content, isShell] of R.scriptFiles(shell, cwd, rules)) {
      if (isShell) {
        const result = killingClient(deps, content, cwd, depth + 1);
        if (result) return route(rules, "work_mode.detail.script_inner", { path, inner: result });
      } else if (R.KILL_CODE.test(content)) {
        return route(rules, "work_mode.event.kill_script", { path });
      }
    }
  }
  return null;
}

/** Wrapper programu z katalogu programów Danaco nie jest skryptem napisanym przez model. */
function trustedProgram(path: string, env: EnvSource): boolean {
  const explicit = readGroup(PROTECTION, env).PROGRAMS_DIRECTORY;
  const directory = (explicit || programsPath("bin", env)).replace(/\/+$/, "") + "/";
  // Gdy katalog programów nie istnieje, żaden program nie jest zaufany.
  try {
    if (!statSync(directory).isDirectory()) return false;
    return realPath(path).startsWith(directory) && statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Powód odmowy, gdy polecenie pisze do deskryptora innego procesu w `/proc`. Wejście klienta
 * (`/proc/<pid>/fd/0`) przerywa turę obserwatorowi hooka, więc zapis do niego pozwalałby podrzucić
 * klientowi przerwanie albo wiadomość udającą Danaco Official.
 */
function writeToClient(deps: ProtectionDeps, shell: string, cwd = "", depth = 0): string | null {
  const rules = deps.rules;
  const reason = route(rules, "work_mode.event.client_fd_write");
  if (R.DESCRIPTOR_PROCESS.test(shell) && R.textWrites(shell)) return reason;
  const [codes, embedded] = R.builtinCode(shell);
  for (const code of codes) if (R.DESCRIPTOR_PROCESS.test(code) && R.WRITE_CODE.test(code)) return reason;
  for (const code of embedded) {
    const result = writeToClient(deps, code, cwd, depth + 1);
    if (result) return result;
  }
  if (depth < 2) {
    for (const [path, content, isShell] of R.scriptFiles(shell, cwd, rules)) {
      if (!R.DESCRIPTOR_PROCESS.test(content) || trustedProgram(path, rules.env)) continue;
      if ((isShell && R.textWrites(content)) || (!isShell && R.WRITE_CODE.test(content))) return route(rules, "work_mode.detail.script_inner", { path, inner: reason });
    }
  }
  return null;
}

/** Porównuje ścieżki rzeczywiste, bo katalog sesji serwera trzyma dowiązanie do transkryptu klienta. */
function writesToTranscript(shell: string, cwd: string, transcript: string, env: EnvSource): boolean {
  const real = transcript ? realPath(transcript) : "";
  for (const target of R.writeTargets(shell)) {
    const full = realPath(joinPath(cwd || "/", expandUser(target, env["HOME"])));
    if (TRANSCRIPT_CLIENT.test(full) || (real !== "" && full === real)) return true;
  }
  return false;
}

/** Czy cel zapisu to plik ustawień, katalog hooka albo konfiguracja zarządzana, po rozwinięciu `~`, zmiennych i `cd`. */
function protectedWriteTarget(
  target: string, directories: readonly string[], variables: ReadonlyMap<string, string> | null, root: string, configuration: string, env: EnvSource,
): boolean {
  const expanded = R.expandTarget(target, variables, env);
  if (expanded.replace(/^[\x00/]+|[\x00/]+$/g, "") === "") return false;
  const config = realPath(configuration);
  const candidates: string[] = [];
  if (expanded.includes("\x00")) {
    candidates.push(expanded.replaceAll("\x00", ""));
  } else {
    const patterns = [expanded];
    if (/[*?[]/.test(expanded)) {
      for (const directory of expanded.startsWith("/") ? [""] : directories) {
        const full = joinPath(directory, expanded);
        const found = globPaths(full, false);
        if (found.length > 0) patterns.push(...found);
        else for (const parent of globPaths(pythonDirname(full), false)) patterns.push(joinPath(parent, pythonBasename(full)));
      }
    }
    for (const pattern of patterns) {
      for (const directory of pattern.startsWith("/") ? [""] : directories) {
        const full = normalizePath(joinPath(directory || "/", pattern));
        candidates.push(full, realPath(full));
      }
    }
  }
  for (const full of candidates) {
    if (PROTECTED_PATHS.test(full) || full === root || full.startsWith(root + "/")) return true;
    if (full.startsWith(config + "/plugins/") || full === config + "/plugins") return true;
    if (pythonDirname(full) === config && /^settings[\w.-]*\.json$/.test(pythonBasename(full))) return true;
  }
  return false;
}

/**
 * Funkcja dotyczy: przy aktywnym trybie lub blokadzie: zakaz wyłączania pluginów i hooków oraz zapisu do transkryptu.
 * Transkrypt jest źródłem wiadomości Danaco Official dla obserwatora i hooków, więc podrobiony wpis
 * udawałby słowa Danaco Official.
 */
function protectsMechanism(deps: ProtectionDeps, tool: string, input: PyDict, shell: string | null, cwd = "", transcript = ""): string | null {
  const rules = deps.rules;
  const env = rules.env;
  const settings = readGroup(PROTECTION, env);
  const root = realPath(settings.PLUGIN_ROOT || rules.codeDirectory);
  const configuration = settings.CONFIG_DIRECTORY || joinPath(expandUser("~", env["HOME"]), settings.CONFIG_DIRECTORY_NAME);
  const reason = (detail: string): string => route(rules, "work_mode.event.mechanism_protected", { detail });
  const fieldPath = (field: string): string => {
    const value = input[field];
    return pyTruthy(value) ? pyStrOf(value) : "";
  };

  if (shell && R.commands(shell).some((command) => !["echo", "printf", "git", "gh"].includes(R.name(command[0])) && command[2].join(" ").includes("disableAllHooks"))) {
    return reason("disableAllHooks");
  }
  if (R.fileWriteTool(tool)) {
    for (const field of PATHS_FILE) {
      const path = fieldPath(field);
      const full = path ? realPath(joinPath(cwd || "/", expandUser(path, env["HOME"]))) : "";
      if (full && (TRANSCRIPT_CLIENT.test(full) || (transcript && full === realPath(transcript)))) return route(rules, "work_mode.event.transcript_protected");
    }
  }
  const command = shell ? withoutHeredoc(shell) : "";
  if (shell && ((TRANSCRIPT_CLIENT.test(command) && R.textWrites(command)) || (transcript && command.includes(transcript) && R.textWrites(command)) || writesToTranscript(shell, cwd, transcript, env))) {
    return route(rules, "work_mode.event.transcript_protected");
  }
  if (R.fileWriteTool(tool)) {
    for (const field of PATHS_FILE) {
      const path = fieldPath(field);
      if (path && protectedWriteTarget(path, [cwd || "/"], null, root, configuration, env)) return reason(path);
    }
  }
  if (!shell) return null;
  for (const parsed of R.commands(shell)) {
    const core = words(parsed);
    if (R.isCodeCliCommand(core) && core.length > 2 && ["plugin", "plugins"].includes(core[1] as string) && CODE_CLI_PLUGIN_VERB.includes(core[2] as string)) return reason(core.slice(0, 3).join(" "));
  }
  const variables = R.assignments(shell);
  const directories = [cwd || "/"];
  for (const parsed of R.commands(shell)) {
    const core = words(parsed);
    if (R.name(core) === "cd" && core.length > 1 && !(core[1] as string).startsWith("-")) {
      const directory = R.expandTarget(core[1] as string, variables, env);
      if (!directory.includes("\x00")) directories.push(normalizePath(joinPath(cwd || "/", directory)));
    }
  }
  const targets = R.writeTargets(shell);
  for (const code of R.builtinCode(shell)[1]) targets.push(...R.writeTargets(code));
  for (const target of targets) {
    if (protectedWriteTarget(target, directories, variables, root, configuration, env)) return reason(route(rules, "work_mode.event.mechanism_detail_write"));
  }
  return null;
}

export { PROTECTION, PATHS_FILE, TRANSCRIPT_CLIENT, relatedFromState, withSource, killingClient, trustedProgram, writeToClient, writesToTranscript, protectedWriteTarget, protectsMechanism };
export type { ProtectionDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
