// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: host-slots (sektor guardów hooków Danaco Code).
// Odpowiedzialność: moduł udostępnia konfigurowalne sloty położenia infrastruktury serwera Danaco
//   (katalogi główne danych, nazwa serwera) oraz politykę degradacji guardów zakładających tę
//   infrastrukturę. Slot ustawiony jawnie zmienną środowiskową ma pierwszeństwo; bez zmiennej
//   w profilu `server` obowiązują wartości historyczne serwera, a w profilu `standalone` slot jest
//   pusty, więc guard nie zakłada istnienia plików serwera. Poza profilem `server` guard
//   degraduje odmowę do ostrzeżenia, o ile zmienne profilu nie wymuszają inaczej.
// Zależności: moduł konfiguracji zmiennych środowiskowych oraz moduł profilu uruchomienia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { join } from "node:path";
import { cacheHome, configHome, dataHome, stateHome } from "../../../config/platform.ts";
import { guardsEnforced, isServerProfile } from "../../../config/profile.ts";

/**
 * Grupa zmiennych HOST: `DANACO_HOST_NEXUS_ROOT` i `DANACO_HOST_SERVER_ROOT` wskazują katalogi
 * główne danych serwerów, `DANACO_HOST_NEXUS_NAME` nazwę serwera we wspólnym haśle, a
 * `DANACO_HOST_RULES_PATH` ścieżkę pliku zasad względem katalogu głównego danych. Brak
 * wartości oznacza wartość historyczną w profilu `server` i brak infrastruktury poza nim.
 */
const HOST = defineGroup("HOST", {
  NEXUS_ROOT: { kind: "optional" },
  SERVER_ROOT: { kind: "optional" },
  NEXUS_NAME: { kind: "optional" },
  RULES_PATH: { kind: "optional" },
});

/** Grupa zmiennej DANACO_PROGRAMS_ROOT: korzeń katalogu programów (poza profilem `server` opcjonalny). */
const PROGRAMS_ROOT_GROUP = defineGroup("PROGRAMS", {
  ROOT: { kind: "optional" },
});

/**
 * Jedyne miejsce w kodzie źródłowym, w którym występują literały położenia serwera. Wartości
 * historyczne obowiązują wyłącznie w profilu `server`, gdy slot nie jest ustawiony; test kontrolny
 * CI dopuszcza literał tylko w wierszu oznaczonym znacznikiem `host-slot-default`.
 */
const SERVER_PROFILE_DEFAULTS = {
  nexusRoot: "/danaco-nexus", // host-slot-default
  serverRoot: "/danaco-server", // host-slot-default
  nexusName: "danaco-nexus", // host-slot-default
  serverName: "danaco-server", // host-slot-default
  rulesRelative: "danaco-config/danaco-server-config/rules/session-rules/danaco-nexus-source.md", // host-slot-default
} as const;

/** Katalog konfiguracji serwera względem korzenia danych pierwszego serwera (profil `server`). */
const SERVER_CONFIG_RELATIVE = "danaco-config/danaco-server-config"; // host-slot-default

/** Prefiks ostrzeżenia guardu, który zastępuje odmowę poza profilem `server`. */
const WARNING_PREFIX = "[danaco-guard] ostrzeżenie (guard w trybie warn): ";

function resolved(value: string | undefined, fallback: string, env: EnvSource): string {
  if (value !== undefined && value !== "") return value;
  return isServerProfile({ env }) ? fallback : "";
}

/** Katalog główny danych pierwszego serwera; pusty ciąg oznacza brak infrastruktury. */
function nexusRoot(env: EnvSource = process.env): string {
  return resolved(readGroup(HOST, env).NEXUS_ROOT, SERVER_PROFILE_DEFAULTS.nexusRoot, env);
}

/** Katalog główny danych drugiego serwera; pusty ciąg oznacza brak infrastruktury. */
function serverRoot(env: EnvSource = process.env): string {
  return resolved(readGroup(HOST, env).SERVER_ROOT, SERVER_PROFILE_DEFAULTS.serverRoot, env);
}

/** Nazwa serwera we wspólnym haśle; pusty ciąg oznacza brak serwera. */
function nexusName(env: EnvSource = process.env): string {
  return resolved(readGroup(HOST, env).NEXUS_NAME, SERVER_PROFILE_DEFAULTS.nexusName, env);
}

/**
 * Ścieżka pliku zasad serwera względem katalogu głównego danych (`DANACO_HOST_RULES_PATH`); pusty
 * ciąg oznacza brak pliku zasad w danym profilu uruchomienia.
 */
function rulesRelativePath(env: EnvSource = process.env): string {
  return resolved(readGroup(HOST, env).RULES_PATH, SERVER_PROFILE_DEFAULTS.rulesRelative, env).replace(/^\/+/, "");
}

/**
 * Katalog główny danych serwera o podanej nazwie: slot dla nazw serwerów znanych, a dla pozostałych
 * (lub przy pustym slocie) w profilu `server` katalog o nazwie serwera tuż pod katalogiem głównym
 * systemu. Poza profilem `server` wynikiem jest pusty ciąg, czyli brak infrastruktury.
 */
function serverRootOf(name: string, env: EnvSource = process.env): string {
  const slot =
    name === SERVER_PROFILE_DEFAULTS.nexusName
      ? nexusRoot(env)
      : name === SERVER_PROFILE_DEFAULTS.serverName
        ? serverRoot(env)
        : "";
  if (slot !== "") return slot;
  return name !== "" && isServerProfile({ env }) ? `/${name}` : "";
}

/** Katalogi główne danych, które są ustawione, w kolejności: pierwszy serwer, drugi serwer. */
function hostRoots(env: EnvSource = process.env): string[] {
  return [nexusRoot(env), serverRoot(env)].filter((root) => root !== "");
}

/**
 * Składa ścieżkę pod katalogiem głównym wskazanego serwera; pusty ciąg oznacza, że slot nie jest
 * ustawiony, a ścieżka infrastruktury nie występuje w danym profilu uruchomienia.
 */
function hostPath(which: "nexus" | "server", relative: string, env: EnvSource = process.env): string {
  const root = which === "nexus" ? nexusRoot(env) : serverRoot(env);
  return root === "" ? "" : `${root}/${relative.replace(/^\/+/, "")}`;
}

/**
 * Katalog danych podręcznych: `danaco-cache/<ścieżka>` pod katalogiem głównym drugiego serwera,
 * a bez tego slotu odpowiednik w katalogu podręcznym produktu (`cacheHome`).
 */
function serverCachePath(relative: string, env: EnvSource = process.env): string {
  const slot = hostPath("server", `danaco-cache/${relative}`, env);
  return slot !== "" ? slot : join(cacheHome({ env }), relative);
}

/**
 * Ścieżka pliku konfiguracji guardów i trybu pracy: w profilu `server` pod katalogiem konfiguracji
 * serwera (slot `DANACO_HOST_NEXUS_ROOT`), a w pozostałych profilach pod katalogiem konfiguracji
 * produktu (`configHome`). Wynik nigdy nie jest pusty.
 */
function configPath(relative: string, env: EnvSource = process.env): string {
  const clean = relative.replace(/^\/+/, "");
  const root = nexusRoot(env);
  return root === "" ? join(configHome({ env }), clean) : `${root}/${SERVER_CONFIG_RELATIVE}/${clean}`;
}

/** Korzeń katalogu programów: `DANACO_PROGRAMS_ROOT`, w profilu `server` slot serwera, inaczej `dataHome/programs`. */
function programsRoot(env: EnvSource = process.env): string {
  const explicit = readGroup(PROGRAMS_ROOT_GROUP, env).ROOT;
  if (explicit !== undefined && explicit !== "") return explicit;
  const slot = hostPath("nexus", "danaco-programs", env);
  return slot !== "" ? slot : join(dataHome({ env }), "programs");
}

/** Ścieżka pod korzeniem katalogu programów (`programsRoot`). */
function programsPath(relative: string, env: EnvSource = process.env): string {
  return join(programsRoot(env), relative.replace(/^\/+/, ""));
}

/**
 * Ścieżka stanu systemowego guardów i trybu pracy: w profilu `server` `danaco-cache/system` pod
 * korzeniem pierwszego serwera, a poza nim `stateHome/system`.
 */
function systemStatePath(relative: string, env: EnvSource = process.env): string {
  const clean = relative.replace(/^\/+/, "");
  const slot = hostPath("nexus", `danaco-cache/system/${clean}`, env);
  return slot !== "" ? slot : join(stateHome({ env }), "system", clean);
}

/**
 * Katalog główny sesji kont: `DANACO_SESSIONS_ROOT`, w profilu `server` katalog sesji kont pod
 * korzeniem serwera o nazwie hosta, a poza nim podkatalog sesji katalogu danych produktu.
 */
function sessionsRoot(nodeName: string, env: EnvSource = process.env): string {
  const explicit = env["DANACO_SESSIONS_ROOT"];
  if (explicit !== undefined && explicit !== "") return explicit;
  const root = serverRootOf(nodeName.split(".")[0] ?? "", env);
  return root === "" ? join(dataHome({ env }), "sessions") : `${root}/danaco-users/sessions`;
}

/**
 * Katalog podręczny sesji kont: `DANACO_SESSIONS_CACHE`; bez niego, gdy nie ustawiono katalogu
 * głównego sesji, `danaco-cache/accounts` pod korzeniem serwera albo `cacheHome/accounts`.
 */
function sessionsCache(nodeName: string, env: EnvSource = process.env): string {
  const explicit = env["DANACO_SESSIONS_CACHE"];
  if (explicit !== undefined && explicit !== "") return explicit;
  const rootSet = env["DANACO_SESSIONS_ROOT"];
  if (rootSet !== undefined && rootSet !== "") return "";
  const root = serverRootOf(nodeName.split(".")[0] ?? "", env);
  return root === "" ? join(cacheHome({ env }), "accounts") : `${root}/danaco-cache/accounts`;
}

/**
 * Ścieżka konfiguracji pod korzeniem serwera o podanej nazwie: w profilu `server` pod katalogiem
 * konfiguracji serwera, a poza nim pod katalogiem konfiguracji produktu.
 */
function serverConfigPathOf(name: string, relative: string, env: EnvSource = process.env): string {
  const clean = relative.replace(/^\/+/, "");
  const root = serverRootOf(name, env);
  return root === "" ? join(configHome({ env }), clean) : `${root}/${SERVER_CONFIG_RELATIVE}/${clean}`;
}

/**
 * Ścieżka stanu systemowego pod korzeniem serwera o podanej nazwie: w profilu `server`
 * `danaco-cache/system`, a poza nim `stateHome`.
 */
function serverStatePathOf(name: string, relative: string, env: EnvSource = process.env): string {
  const clean = relative.replace(/^\/+/, "");
  const root = serverRootOf(name, env);
  return root === "" ? join(stateHome({ env }), clean) : `${root}/danaco-cache/system/${clean}`;
}

/** Czy guardy zakładające infrastrukturę serwera wymuszają odmowy (inaczej ostrzegają). */
function infraEnforced(env: EnvSource = process.env): boolean {
  return guardsEnforced({ env });
}

/** Zamienia odmowę na ostrzeżenie, gdy guardy nie wymuszają odmów; pozostałe decyzje bez zmian. */
function degradedDecision(decision: string, env: EnvSource = process.env): string {
  return decision === "deny" && !infraEnforced(env) ? "warn" : decision;
}

export {
  HOST,
  PROGRAMS_ROOT_GROUP,
  SERVER_PROFILE_DEFAULTS,
  SERVER_CONFIG_RELATIVE,
  WARNING_PREFIX,
  nexusRoot,
  serverRoot,
  nexusName,
  rulesRelativePath,
  hostRoots,
  serverRootOf,
  hostPath,
  serverCachePath,
  configPath,
  programsRoot,
  programsPath,
  systemStatePath,
  sessionsRoot,
  sessionsCache,
  serverConfigPathOf,
  serverStatePathOf,
  infraEnforced,
  degradedDecision,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
