// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: konfiguracja źródeł marketplace oraz instalacja pluginów podsystemu Code CLI.
// Odpowiedzialność: moduł wyznacza konfigurowalne źródła marketplace ze zmiennych środowiskowych
// DANACO_*, buduje rejestr z lokalnych katalogów i ze zdalnych indeksów, raportuje stan konfiguracji
// bez zgłaszania błędu, gdy żadne źródło nie jest wskazane, instaluje plugin z wpisu marketplace
// do katalogu pamięci podręcznej pluginów oraz łączy te źródła z ładowaniem pluginów, wyznaczając opcje
// odkrywania, stan konfiguracji i instalator dla narzędzi modelu. Moduł nie zawiera stałych adresów: każde źródło pochodzi z
// konfiguracji. Dostęp do sieci, do kopiowania plików i do klonowania repozytoriów przechodzi przez
// wstrzykiwane porty, dzięki czemu moduł można sprawdzać bez rzeczywistej sieci.
// Zależności: moduł korzysta z konstruktorów wyników modułu shared, z modułów manifest, marketplace
// i discovery podsystemu pluginów, z typów modułu model-tools oraz z funkcji środowiska wykonawczego
// do pracy z systemem plików, procesami i ścieżkami.

import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import { expandHome } from "./discovery.ts";
import type { DiscoveryOptions } from "./discovery.ts";
import { nodePluginFs, readManifest } from "./manifest.ts";
import type { PluginFs } from "./manifest.ts";
import { loadMarketplaces, parseMarketplace } from "./marketplace.ts";
import type { MarketplaceEntry, MarketplaceRegistry } from "./marketplace.ts";
import type { InstalledPluginInfo } from "./model-tools.ts";

/** Nazwa zmiennej z listą lokalnych katalogów źródeł marketplace, oddzielonych przecinkami. */
const ENV_MARKETPLACE_DIRS = "DANACO_PLUGINS_MARKETPLACES";
/** Nazwa zmiennej z listą adresów zdalnych indeksów marketplace, oddzielonych przecinkami. */
const ENV_MARKETPLACE_URLS = "DANACO_PLUGINS_MARKETPLACE_URLS";
/** Nazwa zmiennej z listą zablokowanych identyfikatorów marketplace, oddzielonych przecinkami. */
const ENV_MARKETPLACE_BLOCKED = "DANACO_PLUGINS_MARKETPLACE_BLOCKED";
/** Nazwa zmiennej z limitem czasu pobrania zdalnego indeksu w milisekundach. */
const ENV_MARKETPLACE_TIMEOUT_MS = "DANACO_PLUGINS_MARKETPLACE_TIMEOUT_MS";
/** Nazwa zmiennej z katalogiem instalacji pluginów. */
const ENV_PLUGINS_CACHE_DIR = "DANACO_PLUGINS_CACHE_DIR";

/** Domyślny katalog instalacji pluginów, rozwijany względem katalogu domowego konta. */
const DEFAULT_PLUGINS_CACHE_DIR = "~/.danaco/plugins";
/** Domyślny limit czasu pobrania zdalnego indeksu w milisekundach. */
const DEFAULT_FETCH_TIMEOUT_MS = 10_000;
/** Maksymalny rozmiar akceptowanego zdalnego indeksu w bajtach. */
const MAX_INDEX_BYTES = 4 * 1024 * 1024;
// Dopuszczalna postać nazwy pluginu użyta jako nazwa katalogu instalacji.
const SAFE_PLUGIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Skonfigurowane źródła marketplace oraz parametry instalacji. */
interface MarketplaceSourceConfig {
  localDirs: string[];
  indexUrls: string[];
  blocked: string[];
  cacheDir: string;
  fetchTimeoutMs: number;
}

/** Stan konfiguracji marketplace: brak źródeł albo lista źródeł wraz z błędami ich wczytania. */
type MarketplaceStatus =
  | { configured: false; message: string }
  | { configured: true; sources: string[]; failures: Record<string, string> };

/** Odpowiedź portu sieciowego: kod statusu HTTP oraz treść. */
interface FetchResponse {
  status: number;
  text: string;
}

/** Port sieciowy pobierający treść adresu; błąd transportu wraca jako wynik. */
type MarketplaceFetch = (url: string, signal: AbortSignal) => Promise<Result<FetchResponse, string>>;

/** Port klonowania repozytorium do katalogu docelowego. */
type RepositoryClone = (url: string, destination: string) => Promise<Result<void, string>>;

/** Port operacji zapisu na dysku używany przez instalator. */
interface InstallFs {
  copyDirectory(source: string, destination: string): Result<void, string>;
  moveDirectory(source: string, destination: string): Result<void, string>;
  removeDirectory(path: string): void;
  makeTemporaryDirectory(parent: string, prefix: string): Result<string, string>;
}

/** Porty instalatora: odczyt manifestów, zapis na dysku oraz klonowanie repozytoriów. */
interface InstallerPorts {
  readFs?: PluginFs;
  writeFs?: InstallFs;
  clone?: RepositoryClone;
}

/** Wynik wczytania wszystkich skonfigurowanych źródeł marketplace. */
interface LoadedSources {
  registry: MarketplaceRegistry;
  failures: Record<string, string>;
  status: MarketplaceStatus;
}

function splitList(value: string | undefined): string[] {
  if (value === undefined) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

function parseTimeout(value: string | undefined): number {
  if (value === undefined || value.trim() === "") return DEFAULT_FETCH_TIMEOUT_MS;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_FETCH_TIMEOUT_MS;
}

/**
 * Wyznacza konfigurację źródeł marketplace ze zmiennych środowiskowych DANACO_PLUGINS_MARKETPLACES,
 * DANACO_PLUGINS_MARKETPLACE_URLS, DANACO_PLUGINS_MARKETPLACE_BLOCKED, DANACO_PLUGINS_MARKETPLACE_TIMEOUT_MS
 * oraz DANACO_PLUGINS_CACHE_DIR. Katalogi lokalne i katalog instalacji mają rozwinięty przedrostek
 * katalogu domowego, a niepoprawny limit czasu zastępowany jest wartością domyślną.
 *
 * @param env Mapa zmiennych środowiskowych, z której odczytywana jest konfiguracja.
 * @returns Konfiguracja źródeł marketplace; listy są puste, gdy zmienne nie są ustawione.
 */
function resolveMarketplaceSources(env: Readonly<Record<string, string | undefined>>): MarketplaceSourceConfig {
  const cache = env[ENV_PLUGINS_CACHE_DIR];
  return {
    localDirs: splitList(env[ENV_MARKETPLACE_DIRS]).map((dir) => resolve(expandHome(dir))),
    indexUrls: splitList(env[ENV_MARKETPLACE_URLS]),
    blocked: splitList(env[ENV_MARKETPLACE_BLOCKED]),
    cacheDir: resolve(expandHome(cache !== undefined && cache.trim() !== "" ? cache.trim() : DEFAULT_PLUGINS_CACHE_DIR)),
    fetchTimeoutMs: parseTimeout(env[ENV_MARKETPLACE_TIMEOUT_MS]),
  };
}

/**
 * Sprawdza, czy skonfigurowano co najmniej jedno źródło marketplace.
 *
 * @param config Konfiguracja źródeł marketplace.
 * @returns Prawda, gdy wskazano lokalny katalog albo adres zdalnego indeksu.
 */
function isMarketplaceConfigured(config: MarketplaceSourceConfig): boolean {
  return config.localDirs.length > 0 || config.indexUrls.length > 0;
}

/** Komunikat opisujący sposób skonfigurowania marketplace; zwracany zamiast błędu. */
function notConfiguredMessage(): string {
  return `Plugin marketplace is not configured. Set ${ENV_MARKETPLACE_DIRS} (local directories) or ${ENV_MARKETPLACE_URLS} (index addresses) to enable discovery and installation.`;
}

/**
 * Domyślny port sieciowy oparty na funkcji fetch środowiska wykonawczego. Dopuszcza wyłącznie adresy
 * http i https, odrzuca odpowiedzi większe niż limit rozmiaru indeksu i przerywa żądanie sygnałem.
 *
 * @param url Adres indeksu marketplace.
 * @param signal Sygnał przerwania żądania.
 * @returns Status i treść odpowiedzi albo opis błędu transportu.
 */
async function defaultMarketplaceFetch(url: string, signal: AbortSignal): Promise<Result<FetchResponse, string>> {
  if (!/^https?:\/\//i.test(url)) return err(`unsupported marketplace address scheme: ${url}`);
  try {
    const response = await fetch(url, { signal, redirect: "follow" });
    const text = await response.text();
    if (text.length > MAX_INDEX_BYTES) return err(`marketplace index exceeds ${MAX_INDEX_BYTES} bytes`);
    return ok({ status: response.status, text });
  } catch (error) {
    return err(error instanceof Error ? error.message : String(error));
  }
}

async function fetchIndex(url: string, fetchPort: MarketplaceFetch, timeoutMs: number): Promise<Result<string, string>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchPort(url, controller.signal);
    if (!response.ok) return response;
    if (response.value.status < 200 || response.value.status >= 300) return err(`HTTP ${response.value.status}`);
    return ok(response.value.text);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Wczytuje wszystkie skonfigurowane źródła marketplace do jednego rejestru: katalogi lokalne przez
 * odczyt indeksu z dysku, a adresy zdalne przez port sieciowy. Błędne źródło trafia do wykazu błędów
 * i nie przerywa wczytywania pozostałych. Gdy żadne źródło nie jest skonfigurowane, wynikiem jest pusty
 * rejestr i stan informujący o braku konfiguracji, bez błędu.
 *
 * @param config Konfiguracja źródeł marketplace.
 * @param fs Port odczytu dysku; domyślnie implementacja oparta na systemie plików.
 * @param fetchPort Port sieciowy; domyślnie implementacja oparta na funkcji fetch.
 * @returns Rejestr, wykaz błędów oraz stan konfiguracji.
 */
async function loadConfiguredMarketplaces(
  config: MarketplaceSourceConfig,
  fs: PluginFs = nodePluginFs(),
  fetchPort: MarketplaceFetch = defaultMarketplaceFetch,
): Promise<LoadedSources> {
  const local = loadMarketplaces(config.localDirs, fs, config.blocked);
  const failures: Record<string, string> = { ...local.failures };
  for (const url of config.indexUrls) {
    const body = await fetchIndex(url, fetchPort, config.fetchTimeoutMs);
    if (!body.ok) {
      failures[url] = `fetch: ${body.error}`;
      continue;
    }
    const parsed = parseMarketplace(body.value);
    if (!parsed.ok) {
      failures[url] = `${parsed.error.code}: ${parsed.error.message}`;
      continue;
    }
    const registered = local.registry.register(parsed.value, url);
    if (!registered.ok) failures[url] = `${registered.error.code}: ${registered.error.message}`;
  }
  const status: MarketplaceStatus = isMarketplaceConfigured(config)
    ? { configured: true, sources: local.registry.sources(), failures }
    : { configured: false, message: notConfiguredMessage() };
  return { registry: local.registry, failures, status };
}

/** Domyślny port zapisu na dysku oparty na module node:fs. */
function nodeInstallFs(): InstallFs {
  return {
    copyDirectory(source, destination) {
      try {
        cpSync(source, destination, { recursive: true, dereference: false });
        return ok(undefined);
      } catch (error) {
        return err(error instanceof Error ? error.message : String(error));
      }
    },
    moveDirectory(source, destination) {
      try {
        mkdirSync(dirname(destination), { recursive: true });
        renameSync(source, destination);
        return ok(undefined);
      } catch (error) {
        return err(error instanceof Error ? error.message : String(error));
      }
    },
    removeDirectory(path) {
      rmSync(path, { recursive: true, force: true });
    },
    makeTemporaryDirectory(parent, prefix) {
      try {
        mkdirSync(parent, { recursive: true });
        return ok(mkdtempSync(join(parent, prefix)));
      } catch (error) {
        return err(error instanceof Error ? error.message : String(error));
      }
    },
  };
}

/**
 * Domyślny port klonowania repozytorium poleceniem git z płytkim klonem. Adres zaczynający się od
 * myślnika jest odrzucany, a zapytania o poświadczenia w terminalu są wyłączone.
 *
 * @param url Adres repozytorium.
 * @param destination Katalog docelowy klonu.
 * @returns Wynik pusty albo opis błędu polecenia.
 */
async function defaultRepositoryClone(url: string, destination: string): Promise<Result<void, string>> {
  if (url.startsWith("-")) return err("repository address must not start with a hyphen");
  try {
    const process = Bun.spawn(["git", "clone", "--depth", "1", "--", url, destination], {
      env: { ...Bun.env, GIT_TERMINAL_PROMPT: "0" },
      stdout: "ignore",
      stderr: "pipe",
    });
    const stderr = await new Response(process.stderr).text();
    const code = await process.exited;
    return code === 0 ? ok(undefined) : err(stderr.trim() || `git exited with code ${code}`);
  } catch (error) {
    return err(error instanceof Error ? error.message : String(error));
  }
}

function isRemoteSource(source: string): boolean {
  return /^(https?|ssh|git):\/\//i.test(source) || /^git@[^:\s]+:/.test(source);
}

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel) && !rel.startsWith(`..${sep}`));
}

function resolveLocalSource(source: string, marketplace: string): Result<string, string> {
  if (/^https?:\/\//i.test(marketplace)) return err(`relative source '${source}' cannot be resolved for remote marketplace '${marketplace}'`);
  if (isAbsolute(source)) return err(`absolute source path is not allowed: ${source}`);
  const root = resolve(marketplace);
  const target = resolve(root, source);
  if (!isInside(root, target)) return err(`source '${source}' escapes the marketplace directory`);
  return ok(target);
}

/**
 * Buduje instalator pluginów zgodny z portem install narzędzi modelu. Instalator pobiera plugin do
 * katalogu tymczasowego w katalogu instalacji, sprawdza manifest i zgodność jego nazwy z wpisem
 * marketplace, a następnie przenosi katalog pod nazwę pluginu, zastępując wcześniejszą instalację.
 * Źródło wpisu może być ścieżką względną w katalogu lokalnego marketplace albo adresem repozytorium.
 * Po instalacji plugin pozostaje wyłączony do chwili wpisania go na listę DANACO_PLUGINS_ENABLED.
 *
 * @param config Konfiguracja źródeł marketplace, w tym katalog instalacji.
 * @param ports Opcjonalne porty odczytu, zapisu i klonowania; brakujące zastępują implementacje domyślne.
 * @returns Funkcja instalująca wpis marketplace i zwracająca nazwę oraz katalog instalacji albo opis błędu.
 */
function createPluginInstaller(
  config: MarketplaceSourceConfig,
  ports: InstallerPorts = {},
): (entry: MarketplaceEntry, marketplace: string) => Promise<Result<InstalledPluginInfo, string>> {
  const readFs = ports.readFs ?? nodePluginFs();
  const writeFs = ports.writeFs ?? nodeInstallFs();
  const clone = ports.clone ?? defaultRepositoryClone;
  return async (entry, marketplace) => {
    if (!SAFE_PLUGIN_NAME.test(entry.name)) return err(`plugin name '${entry.name}' is not a valid directory name`);
    const staging = writeFs.makeTemporaryDirectory(config.cacheDir, ".staging-");
    if (!staging.ok) return err(`cannot prepare installation directory: ${staging.error}`);
    const payload = join(staging.value, "plugin");
    try {
      const acquired = await acquire(entry.source, marketplace, payload, writeFs, readFs, clone);
      if (!acquired.ok) return acquired;
      const manifest = readManifest(payload, readFs);
      if (!manifest.ok) return err(`downloaded plugin has no valid manifest: ${manifest.error.message}`);
      if (manifest.value.manifest.name !== entry.name)
        return err(`manifest name '${manifest.value.manifest.name}' does not match marketplace entry '${entry.name}'`);
      const destination = join(config.cacheDir, entry.name);
      writeFs.removeDirectory(destination);
      const moved = writeFs.moveDirectory(payload, destination);
      if (!moved.ok) return err(`cannot place plugin in installation directory: ${moved.error}`);
      return ok({ name: entry.name, path: destination });
    } finally {
      writeFs.removeDirectory(staging.value);
    }
  };
}

async function acquire(
  source: string,
  marketplace: string,
  payload: string,
  writeFs: InstallFs,
  readFs: PluginFs,
  clone: RepositoryClone,
): Promise<Result<void, string>> {
  if (isRemoteSource(source)) return clone(source, payload);
  const local = resolveLocalSource(source, marketplace);
  if (!local.ok) return local;
  if (!readFs.isDirectory(local.value)) return err(`source directory does not exist: ${source}`);
  return writeFs.copyDirectory(local.value, payload);
}

/**
 * Sprawdza, czy plugin o podanej nazwie jest już zainstalowany w katalogu instalacji.
 *
 * @param config Konfiguracja źródeł marketplace, w tym katalog instalacji.
 * @param name Nazwa pluginu.
 * @returns Prawda, gdy katalog pluginu istnieje w katalogu instalacji.
 */
function isPluginInstalled(config: MarketplaceSourceConfig, name: string): boolean {
  return SAFE_PLUGIN_NAME.test(name) && existsSync(join(config.cacheDir, name));
}

/** Połączone źródła marketplace gotowe do podpięcia w ładowaniu pluginów i w narzędziach modelu. */
interface MarketplaceConnection {
  config: MarketplaceSourceConfig;
  /** Opcje odkrywania wynikające ze źródeł: katalog instalacji i lokalne katalogi marketplace. */
  discovery: Pick<DiscoveryOptions, "cacheDir" | "marketplaceDirs">;
  registry: MarketplaceRegistry;
  failures: Record<string, string>;
  status: () => MarketplaceStatus;
  install: (entry: MarketplaceEntry, marketplace: string) => Promise<Result<InstalledPluginInfo, string>>;
}

/**
 * Wyznacza opcje odkrywania pluginów wynikające z konfiguracji źródeł marketplace: katalog instalacji
 * pluginów oraz lokalne katalogi marketplace, które są kontenerami pluginów.
 *
 * @param config Konfiguracja źródeł marketplace.
 * @returns Katalog instalacji i lokalne katalogi marketplace w postaci opcji odkrywania.
 */
function marketplaceDiscoveryOptions(config: MarketplaceSourceConfig): Pick<DiscoveryOptions, "cacheDir" | "marketplaceDirs"> {
  return { cacheDir: config.cacheDir, marketplaceDirs: config.localDirs };
}

/**
 * Łączy źródła marketplace ze zmiennych środowiskowych DANACO_* z ładowaniem pluginów: wczytuje lokalne
 * katalogi i zdalne indeksy do jednego rejestru, wyznacza opcje odkrywania pluginów oraz buduje instalator
 * wpisów marketplace. Gdy odkrywanie pluginów jest wyłączone, listy źródeł są puste, a stan informuje o braku
 * konfiguracji, bez dostępu do dysku i sieci.
 *
 * @param env Mapa zmiennych środowiskowych, z której odczytywana jest konfiguracja.
 * @param enabled Wartość fałsz wyłącza wszystkie źródła marketplace; domyślnie prawda.
 * @param ports Opcjonalne porty odczytu dysku, sieci oraz instalatora; brakujące zastępują implementacje domyślne.
 * @returns Połączenie źródeł z rejestrem, opcjami odkrywania, stanem konfiguracji i instalatorem.
 */
async function connectMarketplace(
  env: Readonly<Record<string, string | undefined>>,
  enabled = true,
  ports: { fs?: PluginFs; fetchPort?: MarketplaceFetch; installer?: InstallerPorts } = {},
): Promise<MarketplaceConnection> {
  const resolved = resolveMarketplaceSources(env);
  const config: MarketplaceSourceConfig = enabled ? resolved : { ...resolved, localDirs: [], indexUrls: [] };
  const loaded = await loadConfiguredMarketplaces(config, ports.fs, ports.fetchPort);
  return {
    config,
    discovery: marketplaceDiscoveryOptions(config),
    registry: loaded.registry,
    failures: loaded.failures,
    status: () => loaded.status,
    install: createPluginInstaller(config, ports.installer),
  };
}

export {
  ENV_MARKETPLACE_DIRS,
  ENV_MARKETPLACE_URLS,
  ENV_MARKETPLACE_BLOCKED,
  ENV_MARKETPLACE_TIMEOUT_MS,
  ENV_PLUGINS_CACHE_DIR,
  resolveMarketplaceSources,
  isMarketplaceConfigured,
  notConfiguredMessage,
  defaultMarketplaceFetch,
  loadConfiguredMarketplaces,
  nodeInstallFs,
  defaultRepositoryClone,
  createPluginInstaller,
  isPluginInstalled,
  marketplaceDiscoveryOptions,
  connectMarketplace,
};
export type {
  MarketplaceConnection,
  MarketplaceSourceConfig,
  MarketplaceStatus,
  FetchResponse,
  MarketplaceFetch,
  RepositoryClone,
  InstallFs,
  InstallerPorts,
  LoadedSources,
};

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
