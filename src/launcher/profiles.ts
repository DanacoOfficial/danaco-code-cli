// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: launcher/profiles (odnajdywanie profili uruchomienia i wykazu zmiennych).
// Odpowiedzialność: moduł odnajduje profile uruchomienia w dwóch układach katalogów — w układzie
//   serwerowym opartym na katalogu konta, projektu i profilu oraz w układzie pomocniczym z
//   podkatalogiem `profiles` — wyznacza ścieżki plików uruchomienia, rozwiązuje dowiązania etapu
//   do programu wykonywalnego oraz wczytuje wykaz zmiennych klasy zabronionej.
// Zależności: moduł korzysta z operacji systemu plików i funkcji łączenia ścieżek biblioteki
//   standardowej oraz z modułów profilu uruchomienia i katalogów użytkownika; nazwa hosta nie
//   wyznacza tożsamości serwera, bo rozstrzyga o niej profil (zmienna DANACO_PROFILE i lista
//   DANACO_KNOWN_SERVERS).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { accessSync, constants } from "node:fs";
import { join, sep } from "node:path";
import type { EnvSource } from "../config/env.ts";
import { dataHome, configHome } from "../config/platform.ts";
import { isServerProfile, profileServer, resolveProfile } from "../config/profile.ts";
import { serverRootOf } from "../hooks/danaco/host-slots.ts";

// Nazwy katalogów są częścią układu zapisywanego przez render, a nie progami.
const STORE_NAME = "danaco-code-cli";
/** Nazwa serwera lokalnego w profilu samodzielnym, w którym nie ma serwera Danaco. */
const LOCAL_SERVER = "local";
const LAUNCH_FILE_NAME = "launch.json";
// Katalogi `secrets`, `password` i `rules` w katalogu głównym nie są kontami, a `desktop`, `keys`
// i `rules` w katalogu konta nie są projektami z profilami.
const CONFIG_RESERVED = new Set(["secrets", "password", "rules"]);
const CONFIG_ACCOUNT_RESERVED = new Set(["desktop", "keys", "rules"]);
const VARIABLES_CATALOG = "danaco-config/danaco-code-cli-config/variables/code-cli-variables.json";
/** Stała dotyczy: położenie wykazu zmiennych w katalogu konfiguracji produktu (profil samodzielny). */
const LOCAL_VARIABLES_CATALOG = "variables/code-cli-variables.json";

/** Błąd zgłaszany, gdy profil uruchomienia albo wykaz zmiennych nie może zostać odczytany. */
class ProfileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProfileError";
  }
}

/** Funkcja dotyczy: serwery obsługiwane w profilu `server`: lista `DANACO_KNOWN_SERVERS` uzupełniona serwerem bieżącego hosta. */
function supportedServers(env: EnvSource): string[] {
  const known = resolveProfile({ env }).knownServers;
  const own = profileServer({ env });
  return own !== undefined && !known.includes(own) ? [...known, own] : known;
}

/**
 * Ustala nazwę serwera lokalnego. W profilu samodzielnym wynikiem jest stała nazwa lokalna i żadna
 * nazwa nie jest odrzucana; w profilu `server` nazwa musi należeć do listy `DANACO_KNOWN_SERVERS`.
 *
 * @param name Nazwa serwera (także w postaci pełnej nazwy hosta); domyślnie serwer bieżącego hosta z profilu.
 * @param env Źródło zmiennych środowiskowych; domyślnie środowisko procesu.
 * @returns Nazwa serwera lokalnego.
 * @throws ProfileError, gdy w profilu `server` nazwa nie jest ustalona albo nie należy do znanych serwerów.
 */
function localServer(name?: string, env: EnvSource = process.env): string {
  if (!isServerProfile({ env })) return LOCAL_SERVER;
  const server = (name ?? profileServer({ env }) ?? "").split(".")[0] ?? "";
  const supported = supportedServers(env);
  if (server === "" || (supported.length > 0 && !supported.includes(server))) {
    throw new ProfileError(`Server '${server}' is not supported. Supported servers: ${supported.join(", ")}.`);
  }
  return server;
}

/**
 * Wyznacza katalog magazynu konfiguracji sesji. W profilu `server` leży on w przestrzeni danych
 * podanego serwera, a w profilu samodzielnym w katalogu danych użytkownika produktu.
 *
 * @param server Nazwa serwera, w którego przestrzeni danych umieszczony jest magazyn.
 * @param env Źródło zmiennych środowiskowych; domyślnie środowisko procesu.
 * @returns Bezwzględna ścieżka katalogu magazynu konfiguracji sesji.
 */
function storeDirectory(server: string, env: EnvSource = process.env): string {
  if (!isServerProfile({ env })) return join(dataHome({ env }), STORE_NAME);
  return `${serverRootOf(server, env)}/danaco-services/${STORE_NAME}`;
}

/**
 * Rozstrzyga, czy podany katalog magazynu jest katalogiem serwerowym obsługiwanego serwera.
 *
 * @param store Ścieżka katalogu magazynu konfiguracji sesji do sprawdzenia.
 * @param env Źródło zmiennych środowiskowych; domyślnie środowisko procesu.
 * @returns Wartość logiczna wskazująca, czy katalog jest kanonicznym katalogiem serwerowym.
 */
function isServerStore(store: string, env: EnvSource = process.env): boolean {
  if (!isServerProfile({ env })) return false;
  return supportedServers(env).some((server) => store === storeDirectory(server, env));
}

/**
 * Układ profili: katalog kont i to, czy katalog usługi jest katalogiem serwera. Testy podają
 * układ wprost, bo katalog serwera wymaga ścieżki w katalogu głównym systemu plików.
 */
interface ProfileLayout {
  root: string;
  serverStore: boolean;
}

/**
 * Składa opis układu katalogów profili na podstawie katalogu magazynu oraz katalogu głównego.
 *
 * @param store Ścieżka katalogu magazynu konfiguracji sesji.
 * @param root Katalog główny, w którym wyszukiwane są katalogi kont z profilami.
 * @param env Źródło zmiennych środowiskowych; domyślnie środowisko procesu.
 * @returns Opis układu katalogów profili ze znacznikiem układu serwerowego.
 */
function layoutFor(store: string, root: string, env: EnvSource = process.env): ProfileLayout {
  return { root, serverStore: isServerStore(store, env) };
}

function subdirectories(path: string): string[] {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

// Profil spoza katalogu kont zostaje czytelny w podkatalogu `profiles`, żeby dało się go ponownie
// wyrenderować.
function profileDirectory(
  store: string,
  profile: string,
  layout: ProfileLayout,
  account?: string,
): string {
  const [project = "", name = ""] = splitProfile(profile);
  const legacy = join(store, "profiles", project, name);
  const root = layout.root;
  if (!layout.serverStore) return legacy;
  if (account !== undefined) return join(root, account, project, name);
  const found = subdirectories(root)
    .filter((owner) => !CONFIG_RESERVED.has(owner) && !CONFIG_ACCOUNT_RESERVED.has(project))
    .map((owner) => join(root, owner, project, name))
    .filter((directory) => existsSync(join(directory, LAUNCH_FILE_NAME)));
  if (found.length > 1) {
    const listed = found.join(", ");
    throw new ProfileError(`Profile ${profile} exists in several account directories: ${listed}.`);
  }
  return found[0] ?? legacy;
}

function splitProfile(profile: string): [string, string] {
  const index = profile.indexOf("/");
  return index === -1 ? [profile, ""] : [profile.slice(0, index), profile.slice(index + 1)];
}

function isPlainDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

// Profile z podkatalogu `profiles` są dopisywane tylko wtedy, gdy nie ma ich w katalogu kont.
function renderedProfiles(store: string, layout: ProfileLayout): Map<string, string> {
  const root = layout.root;
  const result = new Map<string, string>();
  const add = (project: string, name: string, directory: string): void => {
    const id = `${project}/${name}`;
    if (result.has(id) || name.startsWith(".") || !isPlainDirectory(directory)) return;
    result.set(id, directory);
  };
  const legacy = join(store, "profiles");
  if (layout.serverStore) {
    for (const owner of subdirectories(root)) {
      if (CONFIG_RESERVED.has(owner)) continue;
      for (const project of subdirectories(join(root, owner))) {
        if (CONFIG_ACCOUNT_RESERVED.has(project)) continue;
        for (const name of subdirectories(join(root, owner, project))) {
          add(project, name, join(root, owner, project, name));
        }
      }
    }
  }
  for (const project of subdirectories(legacy)) {
    for (const name of subdirectories(join(legacy, project))) {
      add(project, name, join(legacy, project, name));
    }
  }
  return new Map([...result.entries()].sort(([left], [right]) => left.localeCompare(right)));
}

/**
 * Wyznacza ścieżkę pliku uruchomienia profilu w rozpoznanym układzie katalogów.
 *
 * @param store Ścieżka katalogu magazynu konfiguracji sesji.
 * @param profile Identyfikator profilu w postaci `<projekt>/<profil>`.
 * @param layout Opis układu katalogów profili.
 * @returns Bezwzględna ścieżka pliku uruchomienia profilu.
 */
function launchPath(store: string, profile: string, layout: ProfileLayout): string {
  return join(profileDirectory(store, profile, layout), LAUNCH_FILE_NAME);
}

/**
 * Rozwiązuje dowiązanie etapu do programu wykonywalnego wewnątrz katalogu usługi. Dowiązanie musi
 * wskazywać plik wykonywalny położony w katalogu usługi, w przeciwnym razie start jest przerywany.
 *
 * @param store Ścieżka katalogu usługi, w którym musi pozostać cel dowiązania.
 * @param stage Nazwa etapu identyfikująca dowiązanie programu.
 * @returns Ścieżka dowiązania etapu wskazującego program wykonywalny.
 * @throws ProfileError, gdy dowiązanie nie istnieje, nie jest dowiązaniem symbolicznym, nie wskazuje pliku wykonywalnego albo wskazuje plik poza katalogiem usługi.
 */
function stageProgram(store: string, stage: string): string {
  const link = join(store, "bin", `${STORE_NAME}-${stage}`);
  let target: string;
  try {
    if (!lstatSync(link).isSymbolicLink()) throw new Error("not a link");
    target = realpathSync(link);
    if (!statSync(target).isFile()) throw new Error("not a file");
    accessSync(target, constants.X_OK);
  } catch {
    throw new ProfileError(`The link ${link} does not point to an executable Code CLI file.`);
  }
  const storeReal = realpathSync(store);
  if (!target.startsWith(storeReal + sep)) {
    const where = "outside the Code CLI service directory";
    throw new ProfileError(`The link ${link} points to the file ${target} ${where}.`);
  }
  return link;
}

/**
 * Odczytuje numer wersji programu z celu dowiązania etapu.
 *
 * @param link Ścieżka dowiązania etapu, którego cel zawiera numer wersji.
 * @returns Numer wersji w postaci `major.minor.patch` albo znak zapytania, gdy nie można go ustalić.
 */
function stageVersion(link: string): string {
  let target: string;
  try {
    target = realpathSync(link);
  } catch {
    return "?";
  }
  const match = /\/([0-9]+\.[0-9]+\.[0-9]+)\/[^/]+$/.exec(target);
  return match?.[1] ?? "?";
}

/**
 * Wczytuje wykaz zmiennych klasy zabronionej dla podanego serwera. Brak albo uszkodzenie wykazu
 * przerywa start sesji, ponieważ bez niego nie można ustalić zbioru zmiennych zabronionych. Wyjątek
 * stanowi profil samodzielny bez jawnego katalogu głównego: brak wykazu w katalogu konfiguracji
 * produktu oznacza pusty zbiór, a uszkodzony wykaz nadal przerywa start.
 *
 * @param server Nazwa serwera, dla którego odczytywany jest wykaz zmiennych.
 * @param root Katalog główny, względem którego rozwiązywana jest ścieżka wykazu; bez niego w profilu `server` katalog główny systemu plików, a w samodzielnym katalog konfiguracji produktu.
 * @param env Źródło zmiennych środowiskowych; domyślnie środowisko procesu.
 * @returns Zbiór nazw zmiennych oznaczonych w wykazie jako zabronione.
 * @throws ProfileError, gdy wykaz zmiennych nie może zostać odczytany ani przetworzony.
 */
function forbiddenVariables(server: string, root?: string, env: EnvSource = process.env): Set<string> {
  const optional = root === undefined && !isServerProfile({ env });
  const path =
    root !== undefined
      ? join(root, server, VARIABLES_CATALOG)
      : isServerProfile({ env })
        ? join("/", server, VARIABLES_CATALOG)
        : join(configHome({ env }), LOCAL_VARIABLES_CATALOG);
  try {
    type Catalog = { variables: Record<string, { class?: string }> };
    const catalog = JSON.parse(readFileSync(path, "utf8")) as Catalog;
    const names = Object.entries(catalog.variables)
      .filter(([, entry]) => entry.class === "forbid")
      .map(([name]) => name);
    return new Set(names);
  } catch (failure) {
    if (optional && (failure as { code?: unknown } | null)?.code === "ENOENT") return new Set();
    const kind = failure instanceof Error ? failure.name : typeof failure;
    const message = `Cannot read the variables catalog ${path}: ${kind}.`;
    throw new ProfileError(`${message} The session start was stopped.`);
  }
}

export {
  LOCAL_SERVER,
  STORE_NAME,
  LAUNCH_FILE_NAME,
  ProfileError,
  localServer,
  storeDirectory,
  isServerStore,
  layoutFor,
  profileDirectory,
  renderedProfiles,
  launchPath,
  stageProgram,
  stageVersion,
  forbiddenVariables,
};
export type { ProfileLayout };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
