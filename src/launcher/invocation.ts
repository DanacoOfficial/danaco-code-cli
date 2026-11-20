// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: launcher/invocation (analiza wywołania przygotowania sesji).
// Odpowiedzialność: moduł wyodrębnia opcje przygotowania sesji poprzedzające argumenty Code CLI,
//   ustala rodzaj wywołania, waliduje identyfikator profilu, rolę sesji oraz zmienne procesu w tle
//   i wybiera profil sesji dla konta. Opcje kończą się na ograniczniku `--` albo na pierwszym
//   tokenie, który nie jest opcją przygotowania sesji.
// Zależności: moduł korzysta z wykazów zmiennych bramy i zmiennych przygotowania sesji modułu
//   launch-file.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { GATEWAY_VARIABLES, LAUNCHER_VARIABLES } from "./launch-file.ts";

const PROFILE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VERSION_NAME = /^([0-9]+\.[0-9]+\.[0-9]+)(?:-[0-9A-Za-z]+)?$/;
const BACKGROUND_ENV_ENTRY = /^([A-Z][A-Z0-9_]*)=([\s\S]*)$/;
const ROLES = ["main", "background"] as const;
// Konto bez opcji `--profile` dostaje profil z tej mapy.
const ACCOUNT_PROFILES: Record<string, string> = {
  "danaco-official": "danaco-official/danaco-official",
};

/** Rodzaj wywołania sesji: usługa, aplikacja desktop albo powłoka terminala. */
type InvocationKind = "service" | "application" | "terminal";

/** Wynik analizy wywłania: nazwa programu, argumenty Code CLI oraz opcje przygotowania sesji. */
interface Invocation {
  name: string;
  arguments: string[];
  profile?: string;
  check?: string;
  role?: (typeof ROLES)[number];
  backgroundEnv: string[];
}

/** Błąd zgłaszany, gdy wywołanie przygotowania sesji jest nieprawidłowe. */
class InvocationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvocationError";
  }
}

/**
 * Ustala rodzaj wywołania na podstawie opcji i nazwy programu: usługa podaje profil bez opcji
 * `--check`, aplikacja desktop wywołuje program nazwą wersji, a pozostałe wywołania są terminalowe.
 *
 * @param invocation Wynik analizy wywołania zawierający nazwę programu oraz opcje przygotowania sesji.
 * @returns Rodzaj wywołania sesji: usługa, aplikacja albo terminal.
 */
function invocationKind(invocation: Invocation): InvocationKind {
  if (invocation.profile && !invocation.check) return "service";
  return VERSION_NAME.test(invocation.name) ? "application" : "terminal";
}

/**
 * Przekształca wpisy zmiennych procesu w tle z postaci `NAZWA=WARTOŚĆ` na mapę zmiennych.
 *
 * @param entries Wpisy zmiennych w postaci tekstowej `NAZWA=WARTOŚĆ`.
 * @returns Mapa nazw zmiennych na ich wartości.
 * @throws InvocationError, gdy wpis nie ma postaci `NAZWA=WARTOŚĆ`, gdy nazwa nie rozpoczyna się od
 *   przedrostka `DANACO_` albo gdy zmienna jest ustawiana wyłącznie podczas przygotowania sesji.
 */
function backgroundEnvironment(entries: readonly string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const entry of entries) {
    const match = BACKGROUND_ENV_ENTRY.exec(entry);
    if (!match) {
      throw new InvocationError(`The --background-env value '${entry}' is not NAME=VALUE.`);
    }
    const name = match[1] ?? "";
    if (!name.startsWith("DANACO_")) {
      throw new InvocationError(`${name} is not a background process variable.`);
    }
    if (LAUNCHER_VARIABLES.includes(name) || GATEWAY_VARIABLES.includes(name)) {
      throw new InvocationError(`${name} is set only by the launcher.`);
    }
    result[name] = match[2] ?? "";
  }
  return result;
}

function requireValue(argv: readonly string[], index: number, option: string): string {
  const value = argv[index + 1];
  if (value === undefined) throw new InvocationError(`Option ${option} requires a value.`);
  return value;
}

function checkInvocation(invocation: Invocation): void {
  for (const value of [invocation.profile, invocation.check]) {
    if (value !== undefined && !PROFILE_PATTERN.test(value)) {
      const form = "is not of the form <project>/<profile>";
      throw new InvocationError(`Profile identifier '${value}' ${form}.`);
    }
  }
  if (invocation.role !== undefined && !ROLES.includes(invocation.role)) {
    const allowed = ROLES.join(" and ");
    const role = invocation.role;
    throw new InvocationError(`Session role '${role}' is invalid. Allowed roles are ${allowed}.`);
  }
  if (invocation.backgroundEnv.length > 0 && invocation.role !== "background") {
    throw new InvocationError("Option --background-env requires --role background.");
  }
  backgroundEnvironment(invocation.backgroundEnv);
}

/**
 * Analizuje wektor argumentów wywołania: ustala nazwę programu, wyodrębnia opcje przygotowania
 * sesji poprzedzające argumenty Code CLI oraz waliduje wynik analizy.
 *
 * @param argv Wektor argumentów wywołania, w którym pierwszy element jest nazwą programu.
 * @returns Wynik analizy wywołania z nazwą programu, argumentami Code CLI i opcjami sesji.
 * @throws InvocationError, gdy opcja wymaga wartości, której nie podano, albo gdy wynik analizy nie
 *   przechodzi walidacji.
 */
function parseInvocation(argv: readonly string[]): Invocation {
  const first = argv[0] ?? "danaco-code";
  const name = first.split("/").pop() ?? first;
  const invocation: Invocation = { name, arguments: [], backgroundEnv: [] };
  let index = 1;
  while (index < argv.length) {
    const token = argv[index] ?? "";
    if (token === "--") {
      index += 1;
      break;
    }
    if (token === "--profile") invocation.profile = requireValue(argv, index, token);
    else if (token === "--check") invocation.check = requireValue(argv, index, token);
    else if (token === "--role") {
      invocation.role = requireValue(argv, index, token) as (typeof ROLES)[number];
    } else if (token === "--background-env") {
      invocation.backgroundEnv.push(requireValue(argv, index, token));
    } else break;
    index += 2;
  }
  invocation.arguments = argv.slice(index);
  checkInvocation(invocation);
  return invocation;
}

/**
 * Wybiera profil sesji: pierwszeństwo ma profil podany w wywołaniu, a w razie jego braku profil
 * domyślny przypisany do konta.
 *
 * @param invocation Wynik analizy wywołania, z którego pobierany jest profil podany wprost.
 * @param account Nazwa konta, dla którego wyszukiwany jest profil domyślny.
 * @returns Identyfikator wybranego profilu w postaci `<projekt>/<profil>`.
 * @throws InvocationError, gdy wywołanie nie podaje profilu, a konto nie ma profilu domyślnego.
 */
function selectProfile(invocation: Invocation, account: string | undefined): string {
  if (invocation.profile) return invocation.profile;
  const profile = account === undefined ? undefined : ACCOUNT_PROFILES[account];
  if (profile) return profile;
  throw new InvocationError(
    `Account ${account} has no session profile for the application and the terminal, so the call ` +
      "requires the --profile option.",
  );
}

export {
  PROFILE_PATTERN,
  ACCOUNT_PROFILES,
  InvocationError,
  invocationKind,
  backgroundEnvironment,
  parseInvocation,
  selectProfile,
};
export type { Invocation, InvocationKind };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
