// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: api/endpoint (adres interfejsu danaco-code).
// Odpowiedzialność: moduł jest jedynym miejscem, w którym Code CLI poznaje adres zewnętrzny
//   produktu. Adres bazowy interfejsu danaco-code jest wartością produktu zapisaną w stałej
//   PRODUCT_API_URL; zmienna środowiska DANACO_CODE_API_URL nadpisuje tę wartość wyłącznie dla
//   administratora i testów. Wszystkie ścieżki usług (logowanie, modele, programy Danaco, pliki,
//   komponenty) powstają z adresu bazowego według umowy interfejsu. Gdy wartość produktu jest
//   pusta, a zmienna nie jest ustawiona, moduł zgłasza stan „do dokończenia”.
// Zależności: typ źródła zmiennych środowiska i klasa błędu produktu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvSource } from "../config/env.ts";
import { DanacoError } from "../shared/index.ts";

/**
 * Stała zawiera wartość produktu, czyli adres bazowy interfejsu danaco-code. W tym miejscu wpisuje się
 * adres produktu, a pusta wartość oznacza stan „do dokończenia”.
 */
const PRODUCT_API_URL = "";

/** Nazwa zmiennej środowiska, która nadpisuje wartość produktu dla administratora i testów. */
const API_URL_VARIABLE = "DANACO_CODE_API_URL";

/** Komunikat zgłaszany, gdy adres interfejsu danaco-code nie jest uzupełniony. */
const API_URL_MISSING_MESSAGE = "brak adresu interfejsu danaco-code (do dokończenia)";

/** Stała zawiera kod błędu zgłaszanego przy braku albo błędnym zapisie adresu interfejsu. */
const API_URL_ERROR_CODE = "ERR_API_URL_MISSING";

/** Ten obiekt zawiera ścieżki usług interfejsu danaco-code względem adresu bazowego. */
const API_PATHS = {
  authDevice: "/v1/auth/device",
  authToken: "/v1/auth/token",
  authRefresh: "/v1/auth/refresh",
  authLogout: "/v1/auth/logout",
  authMe: "/v1/auth/me",
  longLivedTokens: "/v1/auth/long-lived-tokens",
  messages: "/v1/messages",
  models: "/v1/models",
  mcp: "/v1/code/mcp",
  files: "/v1/code/files",
  componentsManifest: "/v1/code/components/manifest",
  componentsPackages: "/v1/code/components/packages",
} as const;

/** Te ścieżki są zarezerwowane dla trybów Danaco Environments i sterowania zdalnego, a żądania pod nimi wysyła wyłącznie sektor cloud według umowy bramy; pod ścieżką marketplace Code CLI nie wykonuje żadnych żądań. */
const RESERVED_API_PATHS = {
  environments: "/v1/code/environments",
  sessions: "/v1/code/sessions",
  runners: "/v1/code/runners",
  channels: "/v1/code/channels",
  marketplace: "/v1/code/marketplace",
} as const;

/** Ten typ opisuje nazwę ścieżki usługi z umowy interfejsu. */
type ApiPathName = keyof typeof API_PATHS;

/** Skąd pochodzi adres bazowy: z wartości produktu albo ze zmiennej administratora. */
type ApiUrlSource = "product" | "environment";

/** Ten opis zawiera rozstrzygnięty adres bazowy interfejsu wraz ze źródłem. */
interface ApiBase {
  url: string;
  source: ApiUrlSource;
}

/** Zgłasza brak albo błąd zapisu adresu bazowego interfejsu danaco-code. */
class ApiUrlError extends DanacoError {
  constructor(message: string = API_URL_MISSING_MESSAGE) {
    super(API_URL_ERROR_CODE, message);
    this.name = "ApiUrlError";
  }
}

/** Sprawdza, że wartość jest bezwzględnym adresem http albo https, i zwraca ją bez końcowych ukośników. */
function normalizeApiUrl(raw: string): string {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ApiUrlError(`adres interfejsu danaco-code jest niepoprawny: ${trimmed}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ApiUrlError(`adres interfejsu danaco-code musi używać protokołu http albo https: ${trimmed}`);
  }
  return trimmed.replace(/\/+$/, "");
}

/**
 * Wyznacza adres bazowy interfejsu: zmienna środowiska ma pierwszeństwo przed wartością produktu.
 * Zwraca wartość pustą (undefined), gdy żaden z dwóch adresów nie jest uzupełniony.
 *
 * @param env Źródło zmiennych środowiska.
 * @param productUrl Wartość produktu; parametr służy testom.
 * @returns Adres bazowy ze źródłem albo undefined w stanie „do dokończenia”.
 * @throws ApiUrlError, gdy uzupełniony adres jest niepoprawny.
 */
function findApiBase(env: EnvSource, productUrl: string = PRODUCT_API_URL): ApiBase | undefined {
  const override = env[API_URL_VARIABLE]?.trim();
  if (override !== undefined && override !== "") return { url: normalizeApiUrl(override), source: "environment" };
  if (productUrl.trim() !== "") return { url: normalizeApiUrl(productUrl), source: "product" };
  return undefined;
}

/**
 * Zwraca adres bazowy interfejsu albo zgłasza stan „do dokończenia”.
 *
 * @param env Źródło zmiennych środowiska.
 * @returns Adres bazowy interfejsu bez końcowego ukośnika.
 * @throws ApiUrlError, gdy adres nie jest uzupełniony albo jest niepoprawny.
 */
function requireApiBase(env: EnvSource, productUrl: string = PRODUCT_API_URL): string {
  const base = findApiBase(env, productUrl);
  if (base === undefined) throw new ApiUrlError();
  return base.url;
}

/**
 * Buduje pełny adres usługi z adresu bazowego i ścieżki z umowy.
 *
 * @param env Źródło zmiennych środowiska.
 * @param path Nazwa ścieżki usługi.
 * @param suffix Dalszy ciąg ścieżki, który zaczyna się od ukośnika, albo pusty napis.
 * @param query Parametry zapytania; wartości puste są pomijane.
 * @returns Pełny adres usługi.
 * @throws ApiUrlError, gdy adres bazowy nie jest uzupełniony.
 */
function apiUrl(env: EnvSource, path: ApiPathName, suffix = "", query: Record<string, string | undefined> = {}): string {
  const url = new URL(requireApiBase(env) + API_PATHS[path] + suffix);
  for (const [name, value] of Object.entries(query)) if (value !== undefined && value !== "") url.searchParams.set(name, value);
  return url.toString();
}

export { API_PATHS, API_URL_ERROR_CODE, API_URL_MISSING_MESSAGE, API_URL_VARIABLE, ApiUrlError, PRODUCT_API_URL, RESERVED_API_PATHS, apiUrl, findApiBase, normalizeApiUrl, requireApiBase };
export type { ApiBase, ApiPathName, ApiUrlSource };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
