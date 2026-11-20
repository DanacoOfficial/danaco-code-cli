// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: launcher/profiles (odnajdywanie profili uruchomienia i wykazu zmiennych).
// Odpowiedzialność: moduł odnajduje profile uruchomienia w dwóch układach katalogów — w układzie
//   serwerowym opartym na katalogu konta, projektu i profilu oraz w układzie pomocniczym z
//   podkatalogiem `profiles` — wyznacza ścieżki plików uruchomienia, rozwiązuje dowiązania etapu
//   do programu wykonywalnego oraz wczytuje wykaz zmiennych klasy zabronionej.
// Zależności: moduł korzysta z operacji systemu plików, funkcji odczytu nazwy serwera oraz funkcji
//   łączenia ścieżek biblioteki standardowej.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { accessSync, constants } from "node:fs";
import { hostname } from "node:os";
import { join, sep } from "node:path";

// Nazwy katalogów i serwerów są częścią układu zapisywanego przez render, a nie progami.
const SERVERS = ["danaco-nexus", "danaco-server"] as const;
const STORE_NAME = "danaco-code-cli";
const LAUNCH_FILE_NAME = "launch.json";
// Katalogi `secrets`, `password` i `rules` w katalogu głównym nie są kontami, a `desktop`, `keys`
// i `rules` w katalogu konta nie są projektami z profilami.
const CONFIG_RESERVED = new Set(["secrets", "password", "rules"]);
const CONFIG_ACCOUNT_RESERVED = new Set(["desktop", "keys", "rules"]);
const VARIABLES_CATALOG = "danaco-config/danaco-code-cli-config/variables/code-cli-variables.json";

/** Błąd zgłaszany, gdy profil uruchomienia albo wykaz zmiennych nie może zostać odczytany. */
class ProfileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProfileError";
  }
}

/**
 * Ustala nazwę serwera lokalnego na podstawie nazwy hosta i weryfikuje jej obsługę.
 *
 * @param name Nazwa hosta, z której wyodrębniana jest nazwa serwera; domyślnie nazwa bieżącego hosta.
 * @returns Nazwa obsługiwanego serwera lokalnego.
 * @throws ProfileError, gdy wyznaczona nazwa serwera nie należy do zbioru obsługiwanych serwerów.
 */
function localServer(name: string = hostname()): string {
  const server = name.split(".")[0] ?? "";
  if (!(SERVERS as readonly string[]).includes(server)) {
    const supported = SERVERS.join(", ");
    throw new ProfileError(`Server '${server}' is not supported. Supported servers: ${supported}.`);
  }
  return server;
}

/**
 * Wyznacza katalog magazynu konfiguracji sesji na podanym serwerze.
 *
 * @param server Nazwa serwera, w którego przestrzeni danych umieszczony jest magazyn.
 * @returns Bezwzględna ścieżka katalogu magazynu konfiguracji sesji.
 */
function storeDirectory(server: string): string {
  return `/${server}/danaco-services/${STORE_NAME}`;
}

/**
 * Rozstrzyga, czy podany katalog magazynu jest katalogiem serwerowym obsługiwanego serwera.
 *
 * @param store Ścieżka katalogu magazynu konfiguracji sesji do sprawdzenia.
 * @returns Wartość logiczna wskazująca, czy katalog jest kanonicznym katalogiem serwerowym.
 */
function isServerStore(store: string): boolean {
  const server = store.split(sep).filter(Boolean)[0] ?? "";
  return (SERVERS as readonly string[]).includes(server) && store === storeDirectory(server);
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
 * @returns Opis układu katalogów profili ze znacznikiem układu serwerowego.
 */
function layoutFor(store: string, root: string): ProfileLayout {
  return { root, serverStore: isServerStore(store) };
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
 * @throws ProfileError, gdy dowiązanie nie istnieje, nie jest dowiązaniem symbolicznym, nie wskazuje
 *   pliku wykonywalnego albo wskazuje plik poza katalogiem usługi.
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
 * przerywa start sesji, ponieważ bez niego nie można ustalić zbioru zmiennych zabronionych.
 *
 * @param server Nazwa serwera, dla którego odczytywany jest wykaz zmiennych.
 * @param root Katalog główny, względem którego rozwiązywana jest ścieżka wykazu; domyślnie katalog główny systemu plików.
 * @returns Zbiór nazw zmiennych oznaczonych w wykazie jako zabronione.
 * @throws ProfileError, gdy wykaz zmiennych nie może zostać odczytany ani przetworzony.
 */
function forbiddenVariables(server: string, root = "/"): Set<string> {
  const path = join(root, server, VARIABLES_CATALOG);
  try {
    type Catalog = { variables: Record<string, { class?: string }> };
    const catalog = JSON.parse(readFileSync(path, "utf8")) as Catalog;
    const names = Object.entries(catalog.variables)
      .filter(([, entry]) => entry.class === "forbid")
      .map(([name]) => name);
    return new Set(names);
  } catch (failure) {
    const kind = failure instanceof Error ? failure.name : typeof failure;
    const message = `Cannot read the variables catalog ${path}: ${kind}.`;
    throw new ProfileError(`${message} The session start was stopped.`);
  }
}

export {
  SERVERS,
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
