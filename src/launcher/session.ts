// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: launcher/session (budowa środowiska i plików katalogu sesji).
// Odpowiedzialność: moduł buduje kontekst sesji, składa jej środowisko z kontrolą zmiennych klasy
//   zabronionej, materializuje pliki katalogu sesji z ustawieniami, konfiguracją systemową i
//   serwerami MCP oraz rozwiązuje warstwową konfigurację systemową. Sesja rozpoczyna pracę od
//   pustego środowiska i plików zapisanych w jej prywatnym katalogu, aby zachowanie procesu zależało
//   wyłącznie od pliku uruchomienia profilu, a nie od powłoki wywołującej.
// Zależności: moduł korzysta z modułów json, launch-file, system-prompt oraz keys sektora launcher,
//   a także z funkcji łączenia ścieżek biblioteki standardowej.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { dirname, join } from "node:path";
import { configHome } from "../config/platform.ts";
import { serverRootOf } from "../hooks/danaco/host-slots.ts";
import { LaunchError, isObject } from "./json.ts";
import type { Json } from "./json.ts";
import {
  GATEWAY_VARIABLES,
  HOME_MARK,
  MANAGED_SETTINGS_FILE,
  MCP_FILE,
  SESSION_DIR_MARK,
  SETTINGS_FILE,
  SYSTEM_PROMPT_FILE,
  INVOCATION_TERMINAL,
  renderHint,
} from "./launch-file.ts";
import type { Launch } from "./launch-file.ts";
import { PromptBuildError, generate, layerOf } from "./system-prompt.ts";
import { readLauncherConfig } from "./keys.ts";
import type { LauncherConfig } from "./keys.ts";

const ROLE_MAIN = "main";
const ROLE_BACKGROUND = "background";
const SESSION_MAX_HOURS_VARIABLE = "DANACO_MAIN_AGENT_SESSION_MAX_HOURS";
const ASSIGNMENT_FILE_PATTERN = "assignment-{server}.json";
const CODE_CLI_DIRECTORY = "code-cli";
const REPOSITORY_DIRECTORY = "danaco-config";

/** Typ dotyczy: komplet danych kontekstu sesji sterujący budową środowiska i plików katalogu sesji. */
interface SessionContext {
  sessionId: string;
  sessionDir: string;
  account: string;
  home: string;
  accountDir: string;
  tmpdir: string;
  role: string;
  parentSession?: string;
  parentScope?: string;
  term: string;
  gatewayAddress: string;
  credential: string;
  invocation: string;
  pathEntries: string[];
  extraEnvironment: Record<string, string>;
}

/** Pola pominięte przy tworzeniu kontekstu dostają wartości domyślne launchera. */
function sessionContext(
  required: Pick<
    SessionContext,
    "sessionId" | "sessionDir" | "account" | "home" | "accountDir" | "tmpdir"
  >,
  optional: Partial<SessionContext> = {},
  config: LauncherConfig = readLauncherConfig({}),
): SessionContext {
  return {
    role: ROLE_MAIN,
    term: config.DEFAULT_TERM,
    gatewayAddress: "",
    credential: "",
    invocation: INVOCATION_TERMINAL,
    pathEntries: [],
    extraEnvironment: {},
    ...required,
    ...optional,
  };
}

/** Zapisuje własną właściwość także dla klucza `__proto__`, który zwykłe przypisanie zamieniłoby na prototyp. */
function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/**
 * Podstawia znaczniki katalogu sesji i katalogu domowego w ciągach tekstowych, rekurencyjnie
 * obejmując elementy list oraz wartości słowników.
 *
 * @param value Wartość, w której podstawiane są znaczniki; wartości inne niż tekstowe pozostają bez zmian.
 * @param context Kontekst sesji dostarczający wartości katalogu sesji i katalogu domowego.
 * @returns Wartość tego samego kształtu z podstawionymi znacznikami.
 */
function substitute<T>(value: T, context: SessionContext): T {
  if (typeof value === "string") {
    return value
      .replaceAll(SESSION_DIR_MARK, context.sessionDir)
      .replaceAll(HOME_MARK, context.home) as T;
  }
  if (Array.isArray(value)) return value.map((item) => substitute(item, context)) as T;
  if (isObject(value)) {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) setOwn(result, key, substitute(item, context));
    return result as T;
  }
  return value;
}

/**
 * Składa zmienną ścieżki wyszukiwania programów z wpisów kontekstu sesji, usuwając puste i powtórzone.
 *
 * @param context Kontekst sesji dostarczający uporządkowaną listę wpisów ścieżki wyszukiwania.
 * @returns Złożona wartość zmiennej ścieżki z wpisami rozłączonymi znakiem dwukropka.
 */
function composePath(context: SessionContext): string {
  const entries: string[] = [];
  for (const entry of context.pathEntries)
    if (entry && !entries.includes(entry)) entries.push(entry);
  return entries.join(":");
}

/**
 * Ustala maksymalny czas trwania sesji w godzinach na podstawie zmiennej środowiskowej profilu albo
 * wartości domyślnej konfiguracji przygotowania sesji.
 *
 * @param launch Opis uruchomienia profilu, z którego odczytywana jest zadeklarowana wartość.
 * @param config Konfiguracja przygotowania sesji dostarczająca wartość domyślną.
 * @returns Maksymalny czas trwania sesji w godzinach jako liczba dodatnia.
 */
function sessionMaxHours(launch: Launch, config: LauncherConfig = readLauncherConfig({})): number {
  const value = (launch.environment as Record<string, string>)[SESSION_MAX_HOURS_VARIABLE] ?? "";
  return /^\d+$/.test(value) && Number(value) > 0
    ? Number(value)
    : config.SESSION_MAX_HOURS_DEFAULT;
}

/**
 * Sprawdza, czy podany zbiór nazw zmiennych zawiera zmienne klasy zabronionej, i przerywa start
 * sesji przy ich wykryciu.
 *
 * @param names Nazwy zmiennych poddawane sprawdzeniu.
 * @param forbidden Zbiór nazw zmiennych klasy zabronionej.
 * @param where Opis miejsca wystąpienia zmiennych używany w komunikacie błędu.
 * @throws LaunchError, gdy wśród podanych nazw występuje zmienna klasy zabronionej.
 */
function checkForbidden(
  names: Iterable<string>,
  forbidden: ReadonlySet<string>,
  where: string,
): void {
  const present = [...new Set(names)].filter((name) => forbidden.has(name)).sort();
  if (present.length > 0) {
    throw new LaunchError(
      `Variables of the forbid class were detected ${where}: ` +
        `${present.join(", ")}. The session start was aborted.`,
    );
  }
}

/**
 * Zmienna klasy `forbid` przerywa start, z wyjątkiem zmiennych bramy API, które ustawia wyłącznie
 * launcher; zmienne procesu w tle są dozwolone tylko dla roli background.
 */
function buildEnvironment(
  launch: Launch,
  context: SessionContext,
  forbidden: ReadonlySet<string>,
  config: LauncherConfig = readLauncherConfig({}),
): Record<string, string> {
  const declared = launch.environment as Record<string, string>;
  checkForbidden(Object.keys(declared), forbidden, "in the launch file");
  const environment: Record<string, string> = {};
  for (const [key, value] of Object.entries(declared))
    environment[key] = substitute(value, context);
  if (Object.keys(context.extraEnvironment).length > 0) {
    if (context.role !== ROLE_BACKGROUND) {
      throw new LaunchError(
        "Background process variables are allowed only for the background role.",
      );
    }
    checkForbidden(
      Object.keys(context.extraEnvironment),
      forbidden,
      "in the background process variables",
    );
    Object.assign(environment, context.extraEnvironment);
  }
  // Zmienna wskazuje plik konfiguracji zarządzanej sesji; Code CLI odczytuje jej katalog, aby
  // odnaleźć sąsiednie pliki sesji zapisane w tym samym katalogu wykonawczym.
  const managedSource = join(context.sessionDir, MANAGED_SETTINGS_FILE);
  Object.assign(environment, {
    PATH: composePath(context),
    HOME: context.home,
    USER: context.account,
    TERM: context.term || config.DEFAULT_TERM,
    LANG: config.DEFAULT_LANG,
    TMPDIR: context.tmpdir,
    // Katalog konfiguracji konta jest wspólny dla sesji konta i leży obok jego katalogu
    // tymczasowego.
    DANACO_ACCOUNT_CONFIG_DIR: join(dirname(context.tmpdir), CODE_CLI_DIRECTORY),
    DANACO_MANAGED_SOURCE: managedSource,
    DANACO_PROFILE: launch.profile as string,
    DANACO_CODE_SESSIONS_ID: context.sessionId,
    DANACO_SESSION_ROLE: context.role,
  });
  if (context.parentSession) environment.DANACO_PARENT_SESSION = context.parentSession;
  if (context.parentScope) environment.DANACO_PARENT_SCOPE = context.parentScope;
  if (context.gatewayAddress) {
    environment.DANACO_AUTH_API_URL = context.gatewayAddress;
    environment.DANACO_OAUTH_BASE_URL = context.gatewayAddress;
  }
  if (context.credential) environment.DANACO_AUTH_TOKEN = context.credential;
  for (const name of launch.unset_environment as string[]) {
    if (!GATEWAY_VARIABLES.includes(name)) delete environment[name];
  }
  const checked = Object.keys(environment).filter((name) => !GATEWAY_VARIABLES.includes(name));
  checkForbidden(checked, forbidden, "in the session environment");
  return environment;
}

/**
 * Serializuje wartość do postaci tekstowej JSON z wcięciami i końcowym znakiem nowego wiersza.
 *
 * @param value Wartość poddawana serializacji do postaci JSON.
 * @returns Bufor bajtów zawierający tekst JSON w kodowaniu UTF-8.
 */
function asJson(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
}

/**
 * Zwraca słownik scalony głęboko; listy i wartości proste z `upper` zastępują wartości z `base`.
 */
function merge(
  base: Record<string, unknown>,
  upper: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = structuredClone(base);
  for (const [key, value] of Object.entries(upper)) {
    const current = Object.hasOwn(result, key) ? result[key] : undefined;
    setOwn(
      result,
      key,
      isObject(value) && isObject(current) ? merge(current, value) : structuredClone(value),
    );
  }
  return result;
}

/** Ustawienia wywołania mają pierwszeństwo przed ustawieniami profilu. */
function materializedFiles(
  launch: Launch,
  context: SessionContext,
  callerSettings?: Record<string, unknown> | null,
): Record<string, Buffer> {
  let settings = substitute(launch.settings as Record<string, unknown>, context);
  if (callerSettings && Object.keys(callerSettings).length > 0)
    settings = merge(settings, callerSettings);
  const servers = launch.mcp_servers as {
    mcpServers: Record<string, Json>;
    assignments: Record<string, Json>;
  };
  const files: Record<string, Buffer> = {
    [SETTINGS_FILE]: asJson(settings),
    [SYSTEM_PROMPT_FILE]: Buffer.from(launch.system_prompt as string, "utf8"),
    [MANAGED_SETTINGS_FILE]: asJson(substitute(launch.managed_settings, context)),
  };
  if (Object.keys(servers.mcpServers).length > 0) {
    files[MCP_FILE] = asJson({ mcpServers: substitute(servers.mcpServers, context) });
  }
  for (const server of Object.keys(servers.assignments).sort()) {
    files[ASSIGNMENT_FILE_PATTERN.replace("{server}", server)] = asJson(
      servers.assignments[server],
    );
  }
  return files;
}

/** Błąd zgłaszany, gdy budowa środowiska albo plików katalogu sesji naruszy reguły profilu. */
class LauncherError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LauncherError";
  }
}

/**
 * Funkcja dotyczy: domyślny katalog konfiguracji systemowej: w profilu `server` repozytorium konfiguracji w
 * przestrzeni danych serwera, a w profilu samodzielnym podkatalog katalogu konfiguracji produktu.
 */
function defaultConfigRoot(server: string): string {
  const root = serverRootOf(server);
  return root === "" ? join(configHome(), REPOSITORY_DIRECTORY) : `${root}/${REPOSITORY_DIRECTORY}`;
}

/**
 * Znacznik warstwy jest zastępowany tekstem złożonym z bieżących plików bloków; błąd generatora
 * przerywa start, bo sesja nie może działać bez kompletnej konfiguracji systemowej.
 */
function resolveSystemPrompt(
  launch: Launch,
  server: string,
  config: LauncherConfig = readLauncherConfig({}),
): Launch {
  const layer = layerOf(launch.system_prompt);
  if (layer === null) return launch;
  const root = config.CONFIG_ROOT ?? defaultConfigRoot(server);
  try {
    return { ...launch, system_prompt: generate(root, server, layer).text };
  } catch (error) {
    if (error instanceof PromptBuildError) {
      throw new LauncherError(
        `Profile ${String(launch.profile)}: system ` +
          `configuration of the layer ${layer}: ${error.message}`,
      );
    }
    throw new LauncherError(`${(error as Error).message}. ${renderHint(launch.profile as string)}`);
  }
}

export {
  ROLE_MAIN,
  ROLE_BACKGROUND,
  SESSION_MAX_HOURS_VARIABLE,
  ASSIGNMENT_FILE_PATTERN,
  CODE_CLI_DIRECTORY,
  REPOSITORY_DIRECTORY,
  LauncherError,
  sessionContext,
  substitute,
  composePath,
  sessionMaxHours,
  checkForbidden,
  buildEnvironment,
  asJson,
  merge,
  materializedFiles,
  resolveSystemPrompt,
};
export type { SessionContext };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
