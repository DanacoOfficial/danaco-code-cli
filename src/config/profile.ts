// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: config/profile.
// Odpowiedzialność: Wykrywanie profilu uruchomienia: `standalone` (domyślny) kontra `server`. Rozstrzyga jawna zmienna
//   DANACO_PROFILE, a bez niej auto-detekcja. Moduł dostarcza politykę degradacji guardów jako
//   prymityw dla późniejszych fal i nie modyfikuje żadnego istniejącego guarda.
// Zależności: moduły env; biblioteka standardowa (node:fs, node:os).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.

import { existsSync } from "node:fs";
import { hostname as osHostname } from "node:os";
import { envBoolean, envList, envOptional } from "./env.ts";
import type { EnvSource } from "./env.ts";

/** Tryb profilu uruchomienia: `server` dla hosta z infrastrukturą serwerową albo `standalone`. */
type ProfileMode = "server" | "standalone";
/** Sposób obsługi guardów: `enforce` wymusza odmowę, a `warn` zastępuje ją ostrzeżeniem. */
type GuardsMode = "enforce" | "warn";

/**
 * Dane wejściowe wyznaczania profilu: środowisko, nazwa hosta oraz funkcja sprawdzająca
 * istnienie ścieżki.
 */
interface ProfileInput {
  env?: EnvSource;
  hostname?: string;
  exists?: (path: string) => boolean;
}

/**
 * Wynik wyznaczenia profilu: tryb, tryb guardów, lista znanych serwerów oraz informacja o
 * obecności infrastruktury.
 */
interface Profile {
  mode: ProfileMode;
  guardsMode: GuardsMode;
  knownServers: string[];
  hasDanacoInfra: boolean;
}

const PROFILE_VARIABLE = "DANACO_PROFILE";
const KNOWN_SERVERS_VARIABLE = "DANACO_KNOWN_SERVERS";
const INFRA_MARKER_VARIABLE = "DANACO_INFRA_MARKER";
const GUARDS_MODE_VARIABLE = "DANACO_GUARDS_MODE";
const GUARDS_STRICT_VARIABLE = "DANACO_CODE_CLI_GUARDS_STRICT";

function resolveHostname(input: ProfileInput, env: EnvSource): string {
  return input.hostname ?? envOptional(env, "HOSTNAME") ?? osHostname();
}

// Marker to ścieżka z DANACO_INFRA_MARKER; brak zmiennej oznacza brak infrastruktury.
/**
 * Sprawdza, czy istnieje plik wskazany zmienną `DANACO_INFRA_MARKER`; brak zmiennej oznacza brak
 * infrastruktury.
 */
function hasDanacoInfra(input: ProfileInput = {}): boolean {
  const env = input.env ?? process.env;
  const marker = envOptional(env, INFRA_MARKER_VARIABLE);
  if (marker === undefined) return false;
  const exists = input.exists ?? existsSync;
  return exists(marker);
}

function detectMode(input: ProfileInput, env: EnvSource, knownServers: string[], infra: boolean): ProfileMode {
  const declared = envOptional(env, PROFILE_VARIABLE)?.toLowerCase().trim();
  if (declared === "server" || declared === "standalone") return declared;
  const host = resolveHostname(input, env);
  return infra && knownServers.includes(host) ? "server" : "standalone";
}

// Domyślnie `server` wymusza guardy, `standalone` degraduje je do ostrzeżenia.
function detectGuardsMode(env: EnvSource, mode: ProfileMode): GuardsMode {
  const declared = envOptional(env, GUARDS_MODE_VARIABLE)?.toLowerCase().trim();
  if (declared === "enforce" || declared === "warn") return declared;
  return mode === "server" ? "enforce" : "warn";
}

/**
 * Wyznacza profil uruchomienia na podstawie zmiennych środowiska, nazwy hosta i obecności
 * infrastruktury.
 */
function resolveProfile(input: ProfileInput = {}): Profile {
  const env = input.env ?? process.env;
  const knownServers = envList(env, KNOWN_SERVERS_VARIABLE, []);
  const infra = hasDanacoInfra(input);
  const mode = detectMode(input, env, knownServers, infra);
  return { mode, guardsMode: detectGuardsMode(env, mode), knownServers, hasDanacoInfra: infra };
}

/** Zwraca sam tryb profilu uruchomienia wyznaczony przez `resolveProfile`. */
function profileMode(input: ProfileInput = {}): ProfileMode {
  return resolveProfile(input).mode;
}

/** Zwraca `true`, gdy bieżący profil uruchomienia ma tryb `server`. */
function isServerProfile(input: ProfileInput = {}): boolean {
  return profileMode(input) === "server";
}

/** Zwraca `true`, gdy bieżący profil uruchomienia ma tryb `standalone`. */
function isStandalone(input: ProfileInput = {}): boolean {
  return profileMode(input) === "standalone";
}

/**
 * Nazwa serwera bieżącego hosta w profilu `server`: krótka nazwa hosta, gdy należy do znanych
 * serwerów, inaczej pierwszy znany serwer. Poza profilem `server` albo bez znanych serwerów
 * wynikiem jest wartość `undefined`.
 */
function profileServer(input: ProfileInput = {}): string | undefined {
  const env = input.env ?? process.env;
  if (!isServerProfile(input)) return undefined;
  const known = envList(env, KNOWN_SERVERS_VARIABLE, []);
  const host = resolveHostname(input, env).split(".")[0] ?? "";
  return known.includes(host) ? host : known[0];
}

/**
 * Rozstrzyga, czy guardy wymuszają odmowę: zmienna `DANACO_CODE_CLI_GUARDS_STRICT` ma
 * pierwszeństwo przed trybem guardów profilu.
 */
function guardsEnforced(input: ProfileInput = {}): boolean {
  const env = input.env ?? process.env;
  const profile = resolveProfile(input);
  return envBoolean(env, GUARDS_STRICT_VARIABLE, profile.guardsMode === "enforce");
}

export { resolveProfile, profileMode, isServerProfile, isStandalone, hasDanacoInfra, guardsEnforced, profileServer };
export type { Profile, ProfileInput, ProfileMode, GuardsMode };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
