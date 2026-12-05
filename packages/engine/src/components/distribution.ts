// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/components/distribution.ts
// Responsibility:   opisuje punkt dystrybucji komponentów Code CLI, którym jest interfejs produktu pod jedynym adresem zewnętrznym produktu (zmienna DANACO_CODE_CLI_CODE_API_URL). Moduł wyznacza adres i klucz publiczny Ed25519 Danaco, pobiera podpisany wykaz paczek dla celu i wersji produktu, sprawdza jego podpis i wyznacza adresy paczek. Umowa interfejsu: GET <adres>/v1/code/components/manifest?target=<system-architektura>&version=<wersja> zwraca wykaz z podpisem w nagłówku X-Danaco-Signature, a GET <adres>/v1/code/components/packages/<identyfikator> zwraca archiwum paczki; oba żądania niosą nagłówek Authorization: Bearer <klucz dostępu konta>. Adres produktu i klucz publiczny są wartościami produktu w kodzie, które jeszcze nie zostały wpisane, więc brak któregokolwiek jest zgłaszany jako pozycja do dokończenia.
// Dependencies:     crypto/ed25519 oraz moduły node:crypto.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { createPublicKey } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { API_URL_VARIABLE, PRODUCT_API_URL, findApiBase } from "../api/endpoint.ts";
import type { EnvSource } from "@danaco-code-cli/config/env.ts";
import { verifyEd25519 } from "@danaco-code-cli/crypto/ed25519.ts";
import packageData from "../../../../package.json" with { type: "json" };
import type { ArchiveScope } from "./manifest.ts";

/** Stała zawiera adres zewnętrzny produktu, pod którym działa interfejs komponentów; wartość pusta oznacza, że adres nie został jeszcze wpisany (do dokończenia). */

/** Stała zawiera klucz publiczny Ed25519 Danaco w zapisie szesnastkowym, base64 albo PEM; wartość pusta oznacza, że klucz nie został jeszcze wpisany (do dokończenia). */
const COMPONENTS_PUBLIC_KEY = "";

/** Stała zawiera nazwę zmiennej środowiska, która zastępuje adres produktu na potrzeby administratora i testów. */

/** Stała zawiera opis brakującego klucza publicznego podawany w komunikacie o pozycji do dokończenia. */
const PUBLIC_KEY_PARAMETER = "klucz publiczny podpisu komponentów (stała COMPONENTS_PUBLIC_KEY w src/components/distribution.ts)";

/** Stała zawiera wersję produktu przekazywaną punktowi dystrybucji w żądaniu wykazu. */
const PRODUCT_VERSION: string = packageData.version;

/** Stała zawiera nazwę nagłówka odpowiedzi z podpisem wykazu. */
const SIGNATURE_HEADER = "x-danaco-signature";

/** Interfejs opisuje parametry punktu dystrybucji. Pole `missing` wymienia parametry bez wartości. */
interface DistributionConfig {
  readonly url: string | undefined;
  readonly publicKey: string | undefined;
  readonly missing: readonly string[];
}

/** Interfejs opisuje jedną paczkę w wykazie: identyfikator, komponent, zakres, wersję, rozmiar i sumę SHA-256 archiwum. */
interface CatalogPackage {
  readonly id: string;
  readonly component: string;
  readonly scope: ArchiveScope;
  readonly version: string;
  readonly size: number;
  readonly sha256: string;
}

/** Interfejs opisuje wykaz paczek dla jednego celu, podpisany przez Danaco. */
interface Catalog {
  readonly format: 1;
  readonly release: string;
  readonly target: string;
  readonly generatedAt: string;
  readonly packages: readonly CatalogPackage[];
}

/** Interfejs opisuje transport pobierania wykazu; wstrzyknięcie pozwala podmienić sieć w testach. */
type FetchFunction = (url: string, init?: RequestInit) => Promise<Response>;

/** Klasa zgłasza brak parametrów punktu dystrybucji, czyli pozycję do dokończenia. */
class DistributionUnconfiguredError extends Error {
  readonly missing: readonly string[];

  constructor(missing: readonly string[]) {
    super(`brak punktu dystrybucji komponentów (do dokończenia): nie ustawiono ${missing.join(" i ")}`);
    this.name = "DistributionUnconfiguredError";
    this.missing = missing;
  }
}

/** Klasa zgłasza niedostępny punkt dystrybucji albo wykaz paczek, którego nie wolno przyjąć. */
class DistributionError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "DistributionError";
  }
}

/**
 * Wyznacza parametry punktu dystrybucji. Adres pochodzi ze zmiennej DANACO_CODE_CLI_CODE_API_URL, a gdy jej nie ma, z wartości
 * produktu w kodzie; klucz publiczny pochodzi z argumentu albo z wartości produktu w kodzie.
 *
 * @param env Źródło zmiennych środowiskowych; domyślnie środowisko procesu.
 * @param publicKey Klucz publiczny wpisany w czasie budowy pliku wykonywalnego albo `undefined`.
 * @returns Parametry punktu dystrybucji wraz z nazwami parametrów, które nie mają wartości.
 */
function resolveDistribution(env: EnvSource = processEnvironment(), publicKey?: string): DistributionConfig {
  const url = findApiBase(env)?.url;
  const key = publicKey !== undefined && publicKey.trim() !== "" ? publicKey.trim() : COMPONENTS_PUBLIC_KEY !== "" ? COMPONENTS_PUBLIC_KEY : undefined;
  const missing = [...(url === undefined ? [API_URL_VARIABLE] : []), ...(key === undefined ? [PUBLIC_KEY_PARAMETER] : [])];
  return { url, publicKey: key, missing };
}

/**
 * Sprawdza, czy adres punktu dystrybucji używa szyfrowanego transportu. Protokół http jest przyjmowany
 * wyłącznie dla hosta lokalnego.
 *
 * @param value Adres bazowy punktu dystrybucji.
 * @returns Adres bazowy zakończony ukośnikiem.
 * @throws DistributionError Gdy adres jest nieprawidłowy albo używa transportu bez szyfrowania poza hostem lokalnym.
 */
function normalizeBaseUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch (cause) {
    throw new DistributionError(`adres punktu dystrybucji komponentów jest nieprawidłowy: ${value}`, { cause });
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && local)) {
    throw new DistributionError(`adres punktu dystrybucji komponentów musi używać protokołu https: ${value}`);
  }
  return value.endsWith("/") ? value : `${value}/`;
}

/**
 * Przekształca klucz publiczny Ed25519 zapisany jako PEM, jako 32 bajty szesnastkowo albo jako 32 bajty w base64
 * na obiekt klucza.
 *
 * @param text Zapis klucza publicznego.
 * @returns Obiekt klucza publicznego.
 * @throws DistributionError Gdy zapis nie jest poprawnym kluczem Ed25519.
 */
function parsePublicKey(text: string): KeyObject {
  const trimmed = text.trim();
  try {
    if (trimmed.includes("BEGIN PUBLIC KEY")) return createPublicKey(trimmed);
    const raw = /^[0-9a-fA-F]{64}$/.test(trimmed) ? Buffer.from(trimmed, "hex") : Buffer.from(trimmed, "base64");
    if (raw.length !== 32) throw new Error(`klucz ma ${raw.length} bajtów zamiast 32`);
    const prefix = Buffer.from("302a300506032b6570032100", "hex");
    return createPublicKey({ key: Buffer.concat([prefix, raw]), format: "der", type: "spki" });
  } catch (cause) {
    throw new DistributionError("klucz publiczny podpisu komponentów jest nieprawidłowy", { cause });
  }
}

function isScope(value: unknown): value is ArchiveScope {
  return typeof value === "string" && (value === "shared" || /^(linux|darwin|windows)-(x64|arm64)$/.test(value));
}

/**
 * Waliduje treść wykazu paczek.
 *
 * @param value Zdeserializowana struktura wykazu.
 * @returns Wykaz paczek.
 * @throws DistributionError Gdy struktura narusza format wykazu albo identyfikator paczki jest niedozwolony.
 */
function parseCatalog(value: unknown): Catalog {
  const source = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  if (source === undefined || source["format"] !== 1 || typeof source["release"] !== "string" || typeof source["target"] !== "string" || typeof source["generatedAt"] !== "string" || !Array.isArray(source["packages"])) {
    throw new DistributionError("wykaz paczek komponentów ma nieprawidłową strukturę");
  }
  const packages: CatalogPackage[] = source["packages"].map((item: unknown, index: number) => {
    const entry = typeof item === "object" && item !== null ? (item as Record<string, unknown>) : {};
    const { id, component, scope, version, size, sha256 } = entry;
    if (typeof id !== "string" || typeof component !== "string" || !isScope(scope) || typeof version !== "string" || typeof size !== "number" || typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) {
      throw new DistributionError(`pozycja ${index} wykazu paczek komponentów jest nieprawidłowa`);
    }
    if (!/^[A-Za-z0-9._-]+$/.test(id) || id.startsWith(".")) throw new DistributionError(`pozycja ${index} wykazu paczek ma niedozwolony identyfikator ${id}`);
    return { id, component, scope, version, size, sha256 };
  });
  return { format: 1, release: source["release"], target: source["target"], generatedAt: source["generatedAt"], packages };
}

/**
 * Pobiera z punktu dystrybucji wykaz paczek dla celu i wersji produktu oraz sprawdza jego podpis Ed25519.
 *
 * @param base Adres bazowy punktu dystrybucji.
 * @param target Cel komponentów w postaci `system-architektura`.
 * @param version Wersja produktu.
 * @param token Klucz dostępu konta Danaco wysyłany w nagłówku Authorization.
 * @param publicKey Klucz publiczny Danaco.
 * @param fetcher Transport pobierania; domyślnie globalny transport procesu.
 * @returns Wykaz paczek, którego podpis jest poprawny.
 * @throws DistributionError Gdy punkt jest niedostępny, odrzuca klucz dostępu, podpis jest niepoprawny albo wykaz ma nieprawidłową strukturę.
 */
async function fetchCatalog(base: string, target: string, version: string, token: string, publicKey: string, fetcher: FetchFunction = fetch): Promise<Catalog> {
  const root = normalizeBaseUrl(base);
  const key = parsePublicKey(publicKey);
  const address = `${root}v1/code/components/manifest?target=${encodeURIComponent(target)}&version=${encodeURIComponent(version)}`;
  let response: Response;
  try {
    response = await fetcher(address, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
  } catch (cause) {
    throw new DistributionError(`punkt dystrybucji komponentów jest niedostępny (${root}): ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
  if (response.status === 401 || response.status === 403) throw new DistributionError(`punkt dystrybucji komponentów odrzucił klucz dostępu konta (kod ${response.status}); należy zalogować się albo ustawić poprawny klucz dostępu`);
  if (!response.ok) throw new DistributionError(`punkt dystrybucji komponentów odpowiedział kodem ${response.status} dla wykazu paczek`);
  const body = new Uint8Array(await response.arrayBuffer());
  const signature = (response.headers.get(SIGNATURE_HEADER) ?? "").trim();
  if (signature === "" || !verifyEd25519(key, body, signature)) throw new DistributionError("podpis wykazu paczek komponentów jest niezgodny z kluczem publicznym Danaco; wykaz odrzucono");
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(body));
  } catch (cause) {
    throw new DistributionError("wykaz paczek komponentów nie jest poprawnym dokumentem JSON", { cause });
  }
  const catalog = parseCatalog(parsed);
  if (catalog.target !== target) throw new DistributionError(`wykaz paczek dotyczy celu ${catalog.target} zamiast ${target}; wykaz odrzucono`);
  return catalog;
}

/**
 * Wyznacza adres paczki w punkcie dystrybucji.
 *
 * @param base Adres bazowy punktu dystrybucji.
 * @param entry Pozycja wykazu.
 * @returns Bezwzględny adres archiwum paczki.
 */
function packageUrl(base: string, entry: CatalogPackage): string {
  return `${normalizeBaseUrl(base)}v1/code/components/packages/${encodeURIComponent(entry.id)}`;
}

export {
  API_URL_VARIABLE,
  COMPONENTS_PUBLIC_KEY,
  DistributionError,
  DistributionUnconfiguredError,
  PRODUCT_API_URL,
  PRODUCT_VERSION,
  PUBLIC_KEY_PARAMETER,
  SIGNATURE_HEADER,
  fetchCatalog,
  normalizeBaseUrl,
  packageUrl,
  parseCatalog,
  parsePublicKey,
  resolveDistribution,
};
export type { Catalog, CatalogPackage, DistributionConfig, FetchFunction };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
