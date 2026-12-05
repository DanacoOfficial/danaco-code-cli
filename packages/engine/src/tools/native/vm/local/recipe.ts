// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/recipe.ts
// Responsibility:   Moduł recipe.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/recipe — receptury budowy obrazów maszyn puli lokalnej oraz ich rejestr w katalogu wzorców.
 *
 * Odpowiedzialność: moduł opisuje deklaratywnie, jak buduje się obraz maszyny każdego z czterech środowisk (linux,
 * windows, android, design-studio) z zasobów lokalnych: źródło obrazu bazowego, provisioning, konto użytkownika i kanał
 * dostępu. Moduł wyprowadza receptury wbudowane z ustawień puli, waliduje receptury odczytane z rejestru
 * `recipes.json` w katalogu wzorców, łączy oba zbiory oraz weryfikuje sumę obrazu bazowego (SHA-512 lub SHA-256).
 *
 * Zależności: moduł korzysta z operacji systemu plików i ścieżek, z odczytu ustawień stosów, z typu identyfikatora
 * puli oraz z położenia katalogu wzorców.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { EnvSource } from "../../core/index.ts";
import { catalogCandidates, localCatalogDir } from "../catalog-location.ts";
import { POOLS } from "../names.ts";
import type { Pool } from "../names.ts";
import { readAndroidSettings } from "./android-settings.ts";
import { bootSector, sectorDigest } from "./minimal-image.ts";
import { readLinuxSettings } from "./linux-settings.ts";
import { argumentsOf, readCatalogSettings } from "./settings.ts";
import { readStudioSettings } from "./studio-settings.ts";
import { readWindowsSettings } from "./windows-settings.ts";

/** To nazwa pliku rejestru receptur w katalogu wzorców. */
const RECIPES_FILE = "recipes.json";

/** To algorytm sumy obrazu bazowego. */
type DigestAlgorithm = "sha512" | "sha256";

/**
 * To źródło obrazu bazowego. Wariant `download` opisuje plik pobierany z sumą w osobnym pliku sum; `container-image` obraz
 * kontenera (przypięty, gdy odwołanie zawiera skrót `@sha256:`); `sdk-package` pakiet menedżera pakietów SDK;
 * `inline` obraz generowany lokalnie, z sumą zapisaną w recepturze.
 */
type BaseSource =
  | { kind: "download"; url: string; checksumUrl: string; file: string; algorithm: DigestAlgorithm }
  | { kind: "container-image"; reference: string }
  | { kind: "sdk-package"; package: string; source: string }
  | { kind: "inline"; generator: "boot-sector"; algorithm: "sha256"; digest: string };

/** To metoda provisioningu obrazu. */
type ProvisioningMethod = "cloud-init" | "unattended-oem" | "avd-first-boot" | "dockerfile" | "none";
/** To kanał dostępu do maszyny po zbudowaniu obrazu. */
type AccessChannel = "ssh" | "agent" | "adb" | "serial";

/**
 * To receptura budowy obrazu. Pola opisują środowisko, źródło obrazu bazowego, provisioning (metodę, kroki i pakiety),
 * konto użytkownika, kanał dostępu oraz dysk.
 */
interface Recipe {
  id: string;
  environment: Pool;
  title: string;
  version: number;
  base: BaseSource;
  provisioning: { method: ProvisioningMethod; steps: string[]; packages: string[] };
  user: { name: string; admin: boolean };
  access: { channel: AccessChannel; port: number | null };
  disk: { format: "qcow2" | "container"; sizeGb: number };
}

/**
 * To wynik weryfikacji obrazu bazowego. Pole `status` przyjmuje: `ok` (suma zgodna albo obraz przypięty), `missing`
 * (plik obrazu jeszcze nie został pobrany; suma zostanie sprawdzona po pobraniu), `warning` (suma nie jest
 * weryfikowalna) albo `mismatch` (suma niezgodna).
 */
interface BaseCheck {
  status: "ok" | "missing" | "warning" | "mismatch";
  algorithm: string;
  expected: string;
  actual: string;
  note: string;
}

/** To zależności weryfikacji obrazu bazowego: pobranie tekstu, obliczenie sumy pliku oraz ścieżka pliku obrazu. */
interface BaseCheckDeps {
  networkAllowed: boolean;
  fetchText(url: string): Promise<string>;
  fileDigest(path: string, algorithm: DigestAlgorithm): Promise<string>;
  exists(path: string): boolean;
  baseFile: string;
}

/** To wynik odczytu rejestru: poprawne receptury oraz opisy odrzuconych wpisów. */
interface RegistryRead {
  recipes: Recipe[];
  rejected: string[];
}

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ACCESS: readonly AccessChannel[] = ["ssh", "agent", "adb", "serial"];
const METHODS: readonly ProvisioningMethod[] = ["cloud-init", "unattended-oem", "avd-first-boot", "dockerfile", "none"];

/**
 * Oblicza sumę pliku strumieniowo, bez wczytywania go w całości.
 *
 * @param path Ścieżka pliku.
 * @param algorithm Algorytm sumy.
 * @returns Suma zapisana szesnastkowo.
 */
async function fileDigest(path: string, algorithm: DigestAlgorithm): Promise<string> {
  const hasher = new Bun.CryptoHasher(algorithm);
  for await (const chunk of Bun.file(path).stream()) hasher.update(chunk);
  return hasher.digest("hex");
}

/**
 * Wyprowadza recepturę wbudowaną środowiska linux: obraz chmurowy Debiana z sumą SHA-512 z pliku sum dystrybucji,
 * konfiguracja początkowa cloud-init, konto z kluczem SSH hosta i dostęp przez SSH.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Receptura środowiska linux.
 */
function linuxRecipe(env: EnvSource): Recipe {
  const linux = readLinuxSettings(env);
  return {
    id: "linux",
    environment: "linux",
    title: "Debian 13 z obrazu chmurowego",
    version: 1,
    base: { kind: "download", url: linux.SOURCE_URL + linux.SOURCE_IMAGE, checksumUrl: linux.SOURCE_URL + linux.SOURCE_CHECKSUMS, file: linux.SOURCE_IMAGE, algorithm: "sha512" },
    provisioning: {
      method: "cloud-init",
      steps: ["konto użytkownika z kluczem SSH hosta i uprawnieniami podwyższonymi", "ustawienia regionalne i strefa czasowa", "katalogi pracy i programów", "oczyszczenie pakietów i wyłączenie maszyny"],
      packages: argumentsOf(linux.PACKAGES),
    },
    user: { name: linux.USER, admin: true },
    access: { channel: "ssh", port: linux.GUEST_SSH_PORT },
    disk: { format: "qcow2", sizeGb: linux.DISK_GB },
  };
}

/**
 * Wyprowadza recepturę wbudowaną środowiska windows: obraz kontenera instalatora przypięty skrótem, instalacja
 * nienadzorowana ze skryptem OEM, konto z kluczem SSH hosta i dostęp przez SSH.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Receptura środowiska windows.
 */
function windowsRecipe(env: EnvSource): Recipe {
  const windows = readWindowsSettings(env);
  return {
    id: "windows",
    environment: "windows",
    title: "Windows 11 z instalacji nienadzorowanej",
    version: 1,
    base: { kind: "container-image", reference: windows.IMAGE },
    provisioning: { method: "unattended-oem", steps: ["konto użytkownika z hasłem losowym", "OpenSSH z kluczem SSH hosta", "powłoka PowerShell dla SSH", "katalog pracy"], packages: [] },
    user: { name: windows.USER, admin: true },
    access: { channel: "ssh", port: windows.SSH_PORT },
    disk: { format: "qcow2", sizeGb: windows.MIN_DISK_GB },
  };
}

/**
 * Wyprowadza recepturę wbudowaną środowiska android: pakiet obrazu systemu Android z menedżera pakietów SDK,
 * pierwszy rozruch urządzenia wirtualnego i dostęp przez adb.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Receptura środowiska android.
 */
function androidRecipe(env: EnvSource): Recipe {
  const android = readAndroidSettings(env);
  return {
    id: "android",
    environment: "android",
    title: "Android z obrazu systemu SDK",
    version: 1,
    base: { kind: "sdk-package", package: android.SYSTEM_IMAGE, source: android.CMDLINE_TOOLS_URL },
    provisioning: { method: "avd-first-boot", steps: ["obraz kontenera z narzędziami SDK", "pakiety SDK i obraz systemu", "urządzenie wirtualne i pierwszy rozruch", "spłaszczenie dysków wzorca"], packages: [...argumentsOf(android.SYSTEM_PACKAGES), ...argumentsOf(android.SDK_PACKAGES)] },
    user: { name: "shell", admin: false },
    access: { channel: "adb", port: android.ADB_SERVER_PORT },
    disk: { format: "qcow2", sizeGb: android.DISK_GB },
  };
}

/**
 * Wyprowadza recepturę wbudowaną środowiska design-studio: obraz kontenera systemu bazowego, plik budowy obrazu
 * z pakietami systemu i npm oraz kanał agenta (program sesji w kontenerze).
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Receptura środowiska design-studio.
 */
function studioRecipe(env: EnvSource): Recipe {
  const studio = readStudioSettings(env);
  return {
    id: "design-studio",
    environment: "design-studio",
    title: "Piaskownica projektowa z obrazu kontenera",
    version: 1,
    base: { kind: "container-image", reference: studio.BASE_IMAGE },
    provisioning: { method: "dockerfile", steps: ["pakiety systemu", "pakiety npm", "program sesji", "konto użytkownika kontenera"], packages: [...argumentsOf(studio.PACKAGES), ...argumentsOf(studio.NPM_PACKAGES)] },
    user: { name: studio.USER === "" ? "konto hosta" : studio.USER, admin: false },
    access: { channel: "agent", port: null },
    disk: { format: "container", sizeGb: studio.MIN_DISK_GB },
  };
}

/**
 * Wyprowadza recepturę minimalnego obrazu rozruchowego służącego do próby budowy i rozruchu pod qemu: obraz generowany
 * lokalnie, bez provisioningu i bez konta, z kanałem szeregowym.
 *
 * @returns Receptura minimalnego obrazu środowiska linux.
 */
function minimalRecipe(): Recipe {
  return {
    id: "linux-minimal",
    environment: "linux",
    title: "Minimalny obraz rozruchowy (próba qemu)",
    version: 1,
    base: { kind: "inline", generator: "boot-sector", algorithm: "sha256", digest: sectorDigest(bootSector()) },
    provisioning: { method: "none", steps: [], packages: [] },
    user: { name: "", admin: false },
    access: { channel: "serial", port: null },
    disk: { format: "qcow2", sizeGb: 1 },
  };
}

/**
 * Zwraca receptury wbudowane: po jednej dla każdego z czterech środowisk oraz recepturę minimalnego obrazu.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Lista receptur wbudowanych.
 */
function builtinRecipes(env: EnvSource): Recipe[] {
  return [linuxRecipe(env), windowsRecipe(env), androidRecipe(env), studioRecipe(env), minimalRecipe()];
}

/**
 * Sprawdza źródło obrazu bazowego odczytane z rejestru.
 *
 * @param value Wartość pola `base`.
 * @returns Źródło obrazu bazowego albo opis przyczyny odrzucenia.
 */
function parseBase(value: unknown): BaseSource | string {
  if (typeof value !== "object" || value === null) return "pole base nie jest obiektem";
  const base = value as Record<string, unknown>;
  const text = (key: string): string => (typeof base[key] === "string" ? (base[key] as string) : "");
  if (base["kind"] === "download") {
    const algorithm = base["algorithm"];
    if (text("url") === "" || text("checksumUrl") === "" || text("file") === "" || (algorithm !== "sha512" && algorithm !== "sha256")) return "źródło download wymaga pól url, checksumUrl, file i algorithm";
    if (!text("url").startsWith("https://") || !text("checksumUrl").startsWith("https://")) return "źródło download wymaga adresów https";
    return { kind: "download", url: text("url"), checksumUrl: text("checksumUrl"), file: text("file"), algorithm };
  }
  if (base["kind"] === "container-image") return text("reference") === "" ? "źródło container-image wymaga pola reference" : { kind: "container-image", reference: text("reference") };
  if (base["kind"] === "sdk-package") return text("package") === "" || text("source") === "" ? "źródło sdk-package wymaga pól package i source" : { kind: "sdk-package", package: text("package"), source: text("source") };
  if (base["kind"] === "inline") return base["generator"] !== "boot-sector" || !/^[0-9a-f]{64}$/.test(text("digest")) ? "źródło inline wymaga generatora boot-sector i sumy SHA-256" : { kind: "inline", generator: "boot-sector", algorithm: "sha256", digest: text("digest") };
  return "nieznany rodzaj źródła obrazu bazowego";
}

/**
 * Waliduje recepturę odczytaną z rejestru.
 *
 * @param value Wartość odczytana z rejestru.
 * @returns Receptura albo opis przyczyny odrzucenia.
 */
function validateRecipe(value: unknown): Recipe | string {
  if (typeof value !== "object" || value === null) return "wpis nie jest obiektem";
  const item = value as Record<string, unknown>;
  const id = item["id"];
  if (typeof id !== "string" || !ID_PATTERN.test(id)) return "niepoprawny identyfikator receptury";
  const environment = item["environment"];
  if (typeof environment !== "string" || !(POOLS as readonly string[]).includes(environment)) return id + ": nieznane środowisko";
  const base = parseBase(item["base"]);
  if (typeof base === "string") return id + ": " + base;
  const provisioning = item["provisioning"] as Record<string, unknown> | undefined;
  const user = item["user"] as Record<string, unknown> | undefined;
  const access = item["access"] as Record<string, unknown> | undefined;
  const disk = item["disk"] as Record<string, unknown> | undefined;
  const method = provisioning?.["method"];
  if (typeof method !== "string" || !(METHODS as readonly string[]).includes(method)) return id + ": nieznana metoda provisioningu";
  const steps = provisioning?.["steps"];
  const packages = provisioning?.["packages"];
  const strings = (list: unknown): list is string[] => Array.isArray(list) && list.every((entry) => typeof entry === "string");
  if (!strings(steps) || !strings(packages)) return id + ": kroki i pakiety provisioningu muszą być listami tekstów";
  if (typeof user?.["name"] !== "string" || typeof user["admin"] !== "boolean") return id + ": niepoprawny opis konta";
  const channel = access?.["channel"];
  const port = access?.["port"];
  if (typeof channel !== "string" || !(ACCESS as readonly string[]).includes(channel) || (port !== null && typeof port !== "number")) return id + ": niepoprawny kanał dostępu";
  const format = disk?.["format"];
  const size = disk?.["sizeGb"];
  if ((format !== "qcow2" && format !== "container") || typeof size !== "number" || size <= 0) return id + ": niepoprawny opis dysku";
  const title = typeof item["title"] === "string" ? item["title"] : id;
  const version = typeof item["version"] === "number" ? item["version"] : 1;
  return {
    id, environment: environment as Pool, title, version, base,
    provisioning: { method: method as ProvisioningMethod, steps, packages },
    user: { name: user["name"], admin: user["admin"] },
    access: { channel: channel as AccessChannel, port: port as number | null },
    disk: { format, sizeGb: size },
  };
}

/**
 * Odczytuje rejestr receptur z katalogu wzorców; brak pliku daje wynik pusty, a wpisy niepoprawne są odrzucane z opisem.
 *
 * @param directory Katalog wzorców.
 * @returns Poprawne receptury i opisy odrzuconych wpisów.
 */
function readRegistry(directory: string): RegistryRead {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(join(directory, RECIPES_FILE), "utf8"));
  } catch {
    return { recipes: [], rejected: [] };
  }
  const list = typeof data === "object" && data !== null && Array.isArray((data as Record<string, unknown>)["recipes"]) ? ((data as Record<string, unknown>)["recipes"] as unknown[]) : undefined;
  if (list === undefined) return { recipes: [], rejected: [RECIPES_FILE + ": brak listy recipes"] };
  const recipes: Recipe[] = [];
  const rejected: string[] = [];
  for (const entry of list) {
    const parsed = validateRecipe(entry);
    if (typeof parsed === "string") rejected.push(parsed);
    else recipes.push(parsed);
  }
  return { recipes, rejected };
}

/**
 * Zapisuje rejestr receptur w katalogu wzorców atomowo (plik tymczasowy i zmiana nazwy).
 *
 * @param directory Katalog wzorców; jest tworzony, gdy nie istnieje.
 * @param recipes Receptury do zapisania.
 * @returns Ścieżka zapisanego pliku rejestru.
 */
function writeRegistry(directory: string, recipes: readonly Recipe[]): string {
  const path = join(directory, RECIPES_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path + ".tmp", JSON.stringify({ recipes }, null, 2) + "\n");
  renameSync(path + ".tmp", path);
  return path;
}

/**
 * Wyznacza katalog rejestru receptur: katalog wzorców leżący na hoście albo katalog danych użytkownika, w którym
 * katalog wzorców zostanie utworzony.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @param executable Ścieżka programu Code CLI; domyślnie program bieżącego procesu.
 * @returns Katalog rejestru receptur.
 */
function registryDirectory(env: EnvSource, executable: string = process.execPath): string {
  const settings = { catalog: readCatalogSettings(env) };
  return localCatalogDir(settings, env, executable) ?? catalogCandidates(settings, env, executable).at(-1) ?? "";
}

/**
 * Łączy receptury wbudowane z rejestrem: wpis rejestru o tym samym identyfikatorze zastępuje recepturę wbudowaną.
 *
 * @param builtin Receptury wbudowane.
 * @param registry Receptury z rejestru.
 * @returns Lista receptur w kolejności: wbudowane (być może zastąpione), a następnie dodatkowe z rejestru.
 */
function mergeRecipes(builtin: readonly Recipe[], registry: readonly Recipe[]): Recipe[] {
  const overrides = new Map(registry.map((recipe) => [recipe.id, recipe]));
  const merged = builtin.map((recipe) => overrides.get(recipe.id) ?? recipe);
  for (const recipe of registry) if (!builtin.some((item) => item.id === recipe.id)) merged.push(recipe);
  return merged;
}

/**
 * Zwraca wszystkie receptury widoczne dla hosta: wbudowane połączone z rejestrem w katalogu wzorców.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @param directory Katalog rejestru; domyślnie wyznaczany z konfiguracji.
 * @returns Receptury oraz opisy odrzuconych wpisów rejestru.
 */
function listRecipes(env: EnvSource, directory: string = registryDirectory(env)): { recipes: Recipe[]; rejected: string[] } {
  const registry = readRegistry(directory);
  return { recipes: mergeRecipes(builtinRecipes(env), registry.recipes), rejected: registry.rejected };
}

/**
 * Wybiera recepturę środowiska: pierwszą recepturę o identyfikatorze równym nazwie środowiska, a gdy jej brak, pierwszą
 * recepturę tego środowiska.
 *
 * @param pool Identyfikator puli.
 * @param env Źródło zmiennych środowiskowych.
 * @param directory Katalog rejestru; domyślnie wyznaczany z konfiguracji.
 * @returns Receptura środowiska albo wartość `undefined`, gdy żadna nie istnieje.
 */
function recipeFor(pool: Pool, env: EnvSource, directory: string = registryDirectory(env)): Recipe | undefined {
  const { recipes } = listRecipes(env, directory);
  return recipes.find((recipe) => recipe.id === pool) ?? recipes.find((recipe) => recipe.environment === pool);
}

/**
 * Wyznacza odcisk receptury: skrót SHA-256 jej zapisu JSON; zmiana źródła, provisioningu, konta albo dostępu zmienia odcisk.
 *
 * @param recipe Receptura.
 * @returns Odcisk receptury.
 */
function fingerprint(recipe: Recipe): string {
  return createHash("sha256").update(JSON.stringify(recipe)).digest("hex");
}

/**
 * Weryfikuje sumę obrazu bazowego receptury.
 *
 * @param recipe Receptura.
 * @param deps Zależności weryfikacji.
 * @returns Wynik weryfikacji obrazu bazowego.
 */
async function checkBase(recipe: Recipe, deps: BaseCheckDeps): Promise<BaseCheck> {
  const base = recipe.base;
  if (base.kind === "inline") {
    const actual = sectorDigest(bootSector());
    return { status: actual === base.digest ? "ok" : "mismatch", algorithm: base.algorithm, expected: base.digest, actual, note: "obraz generowany lokalnie" };
  }
  if (base.kind === "container-image") {
    const pinned = /@sha256:[0-9a-f]{64}$/.test(base.reference);
    return { status: pinned ? "ok" : "warning", algorithm: pinned ? "sha256" : "", expected: pinned ? base.reference.slice(base.reference.lastIndexOf("@") + 1) : "", actual: "", note: pinned ? "obraz przypięty skrótem w odwołaniu" : "odwołanie bez skrótu: suma obrazu bazowego nie jest weryfikowalna" };
  }
  if (base.kind === "sdk-package") return { status: "warning", algorithm: "", expected: "", actual: "", note: "pakiet " + base.package + " weryfikuje menedżer pakietów SDK podczas instalacji" };
  if (!deps.networkAllowed) return { status: "warning", algorithm: base.algorithm, expected: "", actual: "", note: "brak zgody na dostęp do sieci: suma z pliku sum niezweryfikowana" };
  const sums = await deps.fetchText(base.checksumUrl);
  const expected = sums.split("\n").find((line) => line.trim().endsWith(" " + base.file))?.trim().split(/\s+/)[0] ?? "";
  if (expected === "") return { status: "mismatch", algorithm: base.algorithm, expected: "", actual: "", note: "plik sum nie zawiera obrazu " + base.file };
  if (!deps.exists(deps.baseFile)) return { status: "missing", algorithm: base.algorithm, expected, actual: "", note: "obraz bazowy zostanie pobrany i zweryfikowany podczas budowy" };
  const actual = await deps.fileDigest(deps.baseFile, base.algorithm);
  return { status: actual === expected ? "ok" : "mismatch", algorithm: base.algorithm, expected, actual, note: actual === expected ? "suma zgodna z plikiem sum" : "suma obrazu niezgodna z plikiem sum" };
}

export { RECIPES_FILE, fileDigest, builtinRecipes, validateRecipe, readRegistry, writeRegistry, registryDirectory, mergeRecipes, listRecipes, recipeFor, fingerprint, checkBase };
export type { DigestAlgorithm, BaseSource, ProvisioningMethod, AccessChannel, Recipe, BaseCheck, BaseCheckDeps, RegistryRead };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
