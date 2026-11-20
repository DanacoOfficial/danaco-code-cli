// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: launcher/arguments (składanie argumentów wywołania Code CLI).
// Odpowiedzialność: moduł składa ostateczny wektor argumentów Code CLI z flag profilu oraz flag
//   wywołującego: usuwa flagi konfiguracji systemowej wywołującego, stosuje reguły trybu pełnego i
//   nakładkowego, wymusza flagi profilu, zawęża wykaz narzędzi oraz wyznacza serwery relay. Flagi
//   profilu mają pierwszeństwo, ponieważ aplikacja i usługi nie mogą zmienić konfiguracji systemowej
//   ani poszerzyć zbioru narzędzi sesji.
// Zależności: moduł korzysta z modułów json, launch-file oraz session sektora launcher, a także z
//   operacji odczytu pliku biblioteki standardowej.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync } from "node:fs";
import { LaunchError, isObject } from "./json.ts";
import type { Json } from "./json.ts";
import {
  INVOCATION_APPLICATION,
  INVOCATION_TERMINAL,
  MODE_FULL,
  MODE_OVERLAY,
  PROHIBITED_PROMPT_FLAGS,
  SYSTEM_PROMPT_FLAG,
  flagName,
} from "./launch-file.ts";
import type { Launch } from "./launch-file.ts";
import { ROLE_BACKGROUND, substitute } from "./session.ts";
import type { SessionContext } from "./session.ts";

const SETTINGS_FLAG = "--settings";
const MANAGED_SETTINGS_FLAG = "--managed-settings";
const MULTI_VALUE_FLAGS: readonly string[] = [
  "--allowedTools",
  "--allowed-tools",
  "--disallowedTools",
  "--disallowed-tools",
  "--add-dir",
  "--mcp-config",
  "--betas",
  "--plugin-dir",
  "--managed-settings",
];
const ALLOWED_TOOLS_FLAGS: readonly string[] = ["--allowedTools", "--allowed-tools"];
const VALUELESS_FLAGS: readonly string[] = [
  "--strict-mcp-config",
  "--verbose",
  "-p",
  "--print",
  "--include-partial-messages",
  "--replay-user-messages",
  "--no-session-persistence",
  "--continue",
  "-c",
  "--fork-session",
];
// W trybie `full` wartość tych flag podana przez aplikację zastępuje wartość z profilu.
const APPLICATION_PROTOCOL_FLAGS: readonly string[] = [
  "--output-format",
  "--input-format",
  "--json-schema",
  "--verbose",
  "--include-partial-messages",
  "--replay-user-messages",
  "--session-id",
  "--resume",
  "--continue",
  "--fork-session",
  "--no-session-persistence",
  "--max-budget-usd",
  "--name",
];
const PRINT_FLAGS: readonly string[] = ["-p", "--print"];
// Podpolecenia Code CLI działają bez sesji, dlatego launcher nie nadaje im nazwy sesji.
const CODE_CLI_SUBCOMMANDS: ReadonlySet<string> = new Set([
  "agents",
  "attach",
  "auth",
  "auto-mode",
  "doctor",
  "gateway",
  "import",
  "install",
  "logs",
  "mcp",
  "plugin",
  "plugins",
  "purge",
  "respawn",
  "rm",
  "setup-token",
  "stop",
  "kill",
  "ultrareview",
  "update",
  "upgrade",
]);
const NO_SESSION_FLAGS: readonly string[] = ["--version", "-v", "-V", "--help", "-h"];
const RESUME_FLAGS: readonly string[] = [
  "-r",
  "--resume",
  "-c",
  "--continue",
  "--from-pr",
  "--fork-session",
];
const TOOLS_FLAG = "--tools";

/**
 * Flaga jednowartościowa bierze jedną wartość; flagi z listy wielowartościowych zbierają kolejne.
 */
function flagValues(arguments_: readonly string[], name: string): string[] {
  const values: string[] = [];
  arguments_.forEach((token, index) => {
    if (flagName(token) !== name) return;
    if (token.startsWith("--") && token.includes("=")) {
      values.push(token.slice(token.indexOf("=") + 1));
      return;
    }
    for (let cursor = index + 1; cursor < arguments_.length; cursor++) {
      const next = arguments_[cursor] as string;
      if (next.startsWith("-")) break;
      values.push(next);
      if (!MULTI_VALUE_FLAGS.includes(name)) break;
    }
  });
  return values;
}

/** Tekstowy `fragment` ogranicza usunięcie do wystąpień, których wartość zawiera ten tekst. */
function removeFlag(arguments_: string[], name: string, fragment: string | boolean = true): number {
  let removed = 0;
  let index = 0;
  const text = typeof fragment === "string" ? fragment : "";
  while (index < arguments_.length) {
    const token = arguments_[index] as string;
    if (flagName(token) !== name) {
      index++;
      continue;
    }
    let end = index + 1;
    let values: string[];
    if (token.startsWith("--") && token.includes("="))
      values = [token.slice(token.indexOf("=") + 1)];
    else if (VALUELESS_FLAGS.includes(name)) values = [];
    else {
      const limit = MULTI_VALUE_FLAGS.includes(name) ? arguments_.length : index + 2;
      while (
        end < Math.min(limit, arguments_.length) &&
        !(arguments_[end] as string).startsWith("-")
      )
        end++;
      values = arguments_.slice(index + 1, end);
    }
    if (text && !values.some((value) => value.includes(text))) {
      index++;
      continue;
    }
    arguments_.splice(index, end - index);
    removed++;
  }
  return removed;
}

/**
 * Składa tokeny flagi wymuszanej przez profil na podstawie flagi i jej wartości.
 *
 * @param flag Nazwa flagi wymuszanej przez profil.
 * @param value Wartość flagi; wartość logiczna prawda oznacza flagę bez wartości.
 * @returns Tokeny reprezentujące flagę wraz z jej wartością.
 */
function enforcedTokens(flag: string, value: string | boolean): string[] {
  return value === true ? [flag] : [`${flag}=${String(value)}`];
}

/**
 * Rozkłada nazwę narzędzia MCP na nazwę serwera oraz opcjonalną nazwę narzędzia.
 *
 * @param name Nazwa narzędzia albo serwera MCP.
 * @returns Para złożona z nazwy serwera oraz nazwy narzędzia albo wartości null przy jej braku.
 */
function mcpPattern(name: string): [string, string | null] {
  const match = /^mcp__(.+?)(?:__(.+))?$/.exec(name);
  return match ? [match[1] as string, match[2] ?? null] : [name, null];
}

/**
 * Przydział całego serwera dopuszcza każde jego narzędzie, a wpis serwera — każdy przydział na nim.
 */
function mcpAllowed(entry: string, allowed: readonly string[]): boolean {
  const [server, tool] = mcpPattern(entry);
  const whole = new Set(
    allowed.filter((item) => mcpPattern(item)[1] === null).map((item) => mcpPattern(item)[0]),
  );
  if (whole.has(server) || allowed.includes(entry)) return true;
  return tool === null && allowed.some((item) => mcpPattern(item)[0] === server);
}

/**
 * Flaga bez pozostałych wpisów znika, bo pusta lista dopuszczonych narzędzi zmieniłaby znaczenie.
 */
function filterAllowedTools(
  arguments_: readonly string[],
  allowed: readonly string[],
  notes: string[],
): string[] {
  const result = [...arguments_];
  let dropped = 0;
  for (const flag of ALLOWED_TOOLS_FLAGS) {
    const entries = flagValues(result, flag)
      .flatMap((text) => text.split(/[,\s]+/))
      .filter(Boolean);
    if (entries.length === 0) continue;
    const kept = entries.filter(
      (entry) => !entry.startsWith("mcp__") || mcpAllowed(entry, allowed),
    );
    dropped += entries.length - kept.length;
    if (kept.length === entries.length) continue;
    const position = result.findIndex((token) => flagName(token) === flag);
    removeFlag(result, flag);
    if (kept.length > 0) result.splice(position, 0, `${flag}=${kept.join(",")}`);
  }
  if (dropped) {
    notes.push(
      `The launcher removed ${dropped} MCP entries outside the ` +
        `profile assignment from the caller's --allowedTools flag.`,
    );
  }
  return result;
}

/**
 * Nazwą nowej sesji jest jej numer; wznowienie, podpolecenia i wywołanie z własną nazwą jej nie
 * dostają.
 */
function newSessionFlags(arguments_: readonly string[], newId: string): string[] {
  const skip =
    arguments_.some((arg) => NO_SESSION_FLAGS.includes(arg) || CODE_CLI_SUBCOMMANDS.has(arg)) ||
    arguments_.some((arg) => ["--name", "-n"].includes(flagName(arg))) ||
    arguments_.some((arg) => RESUME_FLAGS.includes(flagName(arg)));
  if (skip) return [];
  const given = flagValues(arguments_, "--session-id");
  if (given.length > 0) return [`--name=${given[0]}`];
  return [`--session-id=${newId}`, `--name=${newId}`];
}

/**
 * Ustawienia wywołania trafiają do pliku sesji, więc flaga `--settings` wywołania znika z
 * argumentów.
 */
function callerSettingsArgument(
  arguments_: readonly string[],
): [string[], Record<string, unknown> | null] {
  const values = flagValues(arguments_, SETTINGS_FLAG);
  if (values.length === 0) return [[...arguments_], null];
  const result = [...arguments_];
  removeFlag(result, SETTINGS_FLAG);
  const text = values.at(-1) as string;
  let data: unknown;
  try {
    const content = text.trimStart().startsWith("{") ? text : readFileSync(text, "utf8");
    data = JSON.parse(content);
  } catch (error) {
    throw new LaunchError(
      `Cannot read the caller's --settings value: ${(error as Error).message}. ` +
        "The launcher cannot merge it with the profile settings.",
    );
  }
  if (!isObject(data)) throw new LaunchError("The caller's --settings value is not a JSON object.");
  return [result, data];
}

/**
 * Zawęża wykaz narzędzi wywołującego do podzbioru dopuszczonego przez profil.
 *
 * @param profileTools Wykaz narzędzi profilu w postaci wartości rozłączonych przecinkami.
 * @param callerTools Wykaz narzędzi wywołującego w postaci wartości rozłączonych przecinkami.
 * @returns Wykaz narzędzi wspólnych dla obu zbiorów w postaci wartości rozłączonych przecinkami.
 */
function narrowTools(profileTools: string, callerTools: string): string {
  const allowed = profileTools
    .split(",")
    .map((tool) => tool.trim())
    .filter(Boolean);
  const wanted = callerTools
    .split(",")
    .map((tool) => tool.trim())
    .filter(Boolean);
  return wanted.filter((tool) => allowed.includes(tool)).join(",");
}

/** Sekcja aplikacji pliku uruchomienia: flagi wymuszane, usuwane, dopuszczone narzędzia i serwery. */
interface Application {
  enforced_flags: Record<string, string | boolean>;
  removed_flags: Record<string, string | boolean>;
  allowed_mcp_tools: string[] | null;
  application_servers: string[] | null;
}

/**
 * Stosuje reguły trybu pełnego: usuwa flagi wydruku, zastępuje flagi wywołującego wartościami
 * profilu, przyjmuje wartości flag protokołu aplikacji oraz zawęża wykaz narzędzi w roli procesu
 * w tle.
 *
 * @param profile Flagi profilu stanowiące podstawę składanego wektora argumentów.
 * @param caller Flagi wywołującego porównywane z flagami profilu.
 * @param context Kontekst sesji rozstrzygający między innymi rolę sesji.
 * @param notes Lista notatek uzupełniana o opis zastosowanych reguł.
 * @returns Flagi profilu po zastosowaniu reguł trybu pełnego.
 */
function applyFullMode(
  profile: string[],
  caller: string[],
  context: SessionContext,
  notes: string[],
): string[] {
  let result = profile;
  if (caller.some((token) => PRINT_FLAGS.includes(flagName(token)))) {
    for (const flag of PRINT_FLAGS) removeFlag(result, flag);
  }
  const names = [...new Set(result.filter((token) => token.startsWith("-")).map(flagName))].sort();
  for (const name of names) {
    if (
      APPLICATION_PROTOCOL_FLAGS.includes(name) &&
      caller.some((token) => flagName(token) === name)
    ) {
      removeFlag(result, name);
    } else if (
      name === TOOLS_FLAG &&
      context.role === ROLE_BACKGROUND &&
      flagValues(caller, TOOLS_FLAG).length > 0
    ) {
      const narrowed = narrowTools(
        flagValues(result, TOOLS_FLAG).at(-1) as string,
        flagValues(caller, TOOLS_FLAG).at(-1) as string,
      );
      removeFlag(result, TOOLS_FLAG);
      removeFlag(caller, TOOLS_FLAG);
      result = [...result, TOOLS_FLAG, narrowed];
      notes.push(
        `The caller's ${TOOLS_FLAG} flag narrows the profile ` +
          `tools to the set: ${narrowed || "no tools"}.`,
      );
    } else if (removeFlag(caller, name)) {
      notes.push(
        `The launcher replaced the caller's ${name} flag with the value from the profile.`,
      );
    }
  }
  return result;
}

/**
 * Flagi konfiguracji systemowej wywołania są usuwane zawsze, a w sesji z terminala w trybie
 * `overlay` flagi wywołania mają pierwszeństwo przed flagami profilu.
 */
function buildArguments(
  launch: Launch,
  callerArguments: readonly string[],
  context: SessionContext,
  notes: string[],
  newId: string,
): [string[], Record<string, unknown> | null] {
  const application = launch.application as unknown as Application;
  const [initial, callerSettings] = callerSettingsArgument(callerArguments);
  let caller = initial;
  for (const flag of [...PROHIBITED_PROMPT_FLAGS, SYSTEM_PROMPT_FLAG]) {
    if (removeFlag(caller, flag)) {
      notes.push(
        `The launcher skipped the caller's ${flag} flag, ` +
          `because the profile supplies the system configuration.`,
      );
    }
  }
  const terminal = launch.mode === MODE_OVERLAY && context.invocation === INVOCATION_TERMINAL;
  if (!terminal) {
    for (const [flag, fragment] of Object.entries(application.removed_flags)) {
      const count = removeFlag(caller, flag, fragment);
      if (count) {
        notes.push(
          `The launcher skipped the caller's ${flag} flag ` +
            `${count} time(s), because the profile replaces it.`,
        );
      }
    }
    if (application.allowed_mcp_tools !== null)
      caller = filterAllowedTools(caller, application.allowed_mcp_tools, notes);
  }
  let profile = substitute([...(launch.arguments as string[])], context);
  if (launch.mode === MODE_FULL) profile = applyFullMode(profile, caller, context, notes);
  const enforced: string[] = [];
  const flags = substitute(application.enforced_flags as Record<string, Json>, context);
  for (const [flag, value] of Object.entries(flags)) {
    if (value === false || (terminal && caller.some((token) => flagName(token) === flag))) continue;
    removeFlag(caller, flag);
    enforced.push(...enforcedTokens(flag, value as string | boolean));
  }
  const naming = launch.mode === MODE_OVERLAY ? newSessionFlags(caller, newId) : [];
  return [[...profile, ...enforced, ...naming, ...caller], callerSettings];
}

/** Wartość `null` oznacza uruchomienie bez relay sesji, który filtruje serwery MCP aplikacji. */
function relayServers(
  launch: Launch,
  arguments_: readonly string[],
  context: SessionContext,
): string[] | null {
  const servers = (launch.application as unknown as Application).application_servers;
  if (context.invocation !== INVOCATION_APPLICATION || servers === null) return null;
  return flagValues(arguments_, "--input-format").at(-1) === "stream-json" ? [...servers] : null;
}

export {
  SETTINGS_FLAG,
  MANAGED_SETTINGS_FLAG,
  MULTI_VALUE_FLAGS,
  ALLOWED_TOOLS_FLAGS,
  VALUELESS_FLAGS,
  APPLICATION_PROTOCOL_FLAGS,
  PRINT_FLAGS,
  CODE_CLI_SUBCOMMANDS,
  NO_SESSION_FLAGS,
  RESUME_FLAGS,
  TOOLS_FLAG,
  flagValues,
  removeFlag,
  enforcedTokens,
  mcpPattern,
  mcpAllowed,
  filterAllowedTools,
  newSessionFlags,
  callerSettingsArgument,
  narrowTools,
  buildArguments,
  relayServers,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
