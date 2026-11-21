// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: config/profile.
// Odpowiedzialność: Wykrywanie profilu uruchomienia: `standalone` (domyślny) kontra `server`. Rozstrzyga jawna zmienna
//   DANACO_PROFILE, a bez niej auto-detekcja.
// Zależności: moduły env; biblioteka standardowa (node:fs, node:os).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.

import { existsSync } from "node:fs";
import { hostname as osHostname } from "node:os";
import { envList, envOptional } from "./env.ts";
import type { EnvSource } from "./env.ts";

/** Typ dotyczy: tryb profilu uruchomienia: `server` dla hosta z infrastrukturą serwerową albo `standalone`. */
type ProfileMode = "server" | "standalone";

/**
 * Typ dotyczy: dane wejściowe wyznaczania profilu: środowisko, nazwa hosta oraz funkcja sprawdzająca
 * istnienie ścieżki.
 */
interface ProfileInput {
  env?: EnvSource;
  hostname?: string;
  exists?: (path: string) => boolean;
}

/**
 * Typ dotyczy: wynik wyznaczenia profilu: tryb, lista znanych serwerów oraz informacja o
 * obecności infrastruktury.
 */
interface Profile {
  mode: ProfileMode;
  knownServers: string[];
  hasDanacoInfra: boolean;
}

const PROFILE_VARIABLE = "DANACO_PROFILE";
const KNOWN_SERVERS_VARIABLE = "DANACO_KNOWN_SERVERS";
const INFRA_MARKER_VARIABLE = "DANACO_INFRA_MARKER";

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

/**
 * Wyznacza profil uruchomienia na podstawie zmiennych środowiska, nazwy hosta i obecności
 * infrastruktury.
 */
function resolveProfile(input: ProfileInput = {}): Profile {
  const env = input.env ?? process.env;
  const knownServers = envList(env, KNOWN_SERVERS_VARIABLE, []);
  const infra = hasDanacoInfra(input);
  const mode = detectMode(input, env, knownServers, infra);
  return { mode, knownServers, hasDanacoInfra: infra };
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

export { resolveProfile, profileMode, isServerProfile, isStandalone, hasDanacoInfra, profileServer };
export type { Profile, ProfileInput, ProfileMode };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
