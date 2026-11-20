// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: endpoints (sektor auth Danaco Code).
// Odpowiedzialność: moduł wyprowadza adresy usług OAuth z pojedynczego adresu bazowego oraz
//   rozstrzyga ostateczny zestaw adresów z uwzględnieniem nadpisań z konfiguracji. Adres bazowy
//   spoza listy dozwolonych hostów jest odrzucany, aby poświadczenia nie zostały przekazane do
//   nieuprawnionej usługi.
// Zależności: typ błędu domeny ze sektora współdzielonego oraz zestaw kluczy konfiguracji sektora
//   z modułu kluczy warstwy komunikacji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { DanacoError } from "../shared/index.ts";
import type { SectorKeys } from "../sdk/keys.ts";

/**
 * Zestaw adresów usług OAuth. Obejmuje adres bazowy, adres autoryzacji, adres wymiany tokenów,
 * adres unieważnienia, adres przekierowania, opcjonalny identyfikator klienta, listę zakresów oraz
 * wykaz ustawień, które spowodowały zdjęcie zakresów domyślnych.
 */
interface OAuthEndpoints {
  baseUrl: string;
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl: string;
  redirectUrl: string;
  clientId: string | undefined;
  scopes: string[];
  scopesClearedBy: string[];
}

/** Komunikat błędu zgłaszany, gdy adres bazowy OAuth nie znajduje się na liście dozwolonych. */
const NOT_APPROVED_MESSAGE = "DANACO_OAUTH_BASE_URL is not an approved endpoint.";

// Zatwierdzone wartości domyślne usługi OAuth: identyfikator klienta, adres autoryzacji, adres
// przekierowania oraz zestaw zakresów stosowanych, gdy konfiguracja nie wskazuje innych wartości.
/** Identyfikator klienta OAuth dopuszczonego do przepływu logowania. */
const SANCTIONED_OAUTH_CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
/** Adres autoryzacji OAuth dopuszczony do przepływu logowania. */
const SANCTIONED_OAUTH_AUTHORIZE_URL = "https://platform.claude.com/oauth/authorize";
/** Adres przekierowania OAuth dopuszczony do przepływu logowania. */
const SANCTIONED_OAUTH_REDIRECT_URL = "https://platform.claude.com/oauth/code/callback";
/** Zakresy uprawnień OAuth żądane w przepływie logowania. */
const SANCTIONED_OAUTH_SCOPES: readonly string[] = ["org:create_api_key", "user:profile", "user:inference"];

/**
 * Usuwa końcowy ukośnik z adresu, aby umożliwić jednolite składanie ścieżek.
 *
 * @param url Adres wejściowy.
 * @returns Adres bez końcowego ukośnika.
 */
function trimSlash(url: string): string {
  return url.replace(/\/$/, "");
}

/**
 * Wyprowadza podstawowy zestaw adresów usług OAuth z adresu bazowego.
 *
 * @param baseUrl Adres bazowy usługi OAuth.
 * @returns Adresy autoryzacji, wymiany tokenów, unieważnienia oraz przekierowania wyprowadzone z
 *   adresu bazowego, wraz ze znormalizowanym adresem bazowym.
 */
function deriveEndpoints(baseUrl: string): Pick<OAuthEndpoints, "baseUrl" | "authorizeUrl" | "tokenUrl" | "revokeUrl" | "redirectUrl"> {
  const base = trimSlash(baseUrl);
  const tokenUrl = `${base}/v1/oauth/token`;
  return { baseUrl: base, authorizeUrl: `${base}/oauth/authorize`, tokenUrl, revokeUrl: `${tokenUrl}/revoke`, redirectUrl: `${base}/oauth/code/callback` };
}

/**
 * Rozstrzyga ostateczny zestaw adresów usług OAuth na podstawie konfiguracji.
 *
 * Pusta lista dozwolonych hostów oznacza brak ograniczeń, a pusty napis w ustawieniu oznacza brak
 * ustawienia. Adresy podane jawnie nadpisują adresy wyprowadzone, a jawny identyfikator klienta
 * powoduje zdjęcie zakresów domyślnych.
 *
 * @param keys Zestaw kluczy konfiguracji sektora zawierający adresy i parametry OAuth.
 * @returns Rozstrzygnięty zestaw adresów usług OAuth.
 * @throws DanacoError o kodzie OAUTH_BASE_URL_NOT_APPROVED, gdy wskazany adres bazowy nie należy do
 *   listy dozwolonych hostów.
 */
function resolveOAuthEndpoints(keys: SectorKeys): OAuthEndpoints {
  const scopesClearedBy: string[] = [];
  let baseUrl = keys.gatewayUrl;
  if (keys.oauthBaseUrl) {
    const custom = trimSlash(keys.oauthBaseUrl);
    if (keys.oauthAllowedHosts.length > 0 && !keys.oauthAllowedHosts.includes(custom)) throw new DanacoError("OAUTH_BASE_URL_NOT_APPROVED", NOT_APPROVED_MESSAGE);
    baseUrl = custom;
    scopesClearedBy.push("DANACO_OAUTH_BASE_URL");
  }
  const derived = deriveEndpoints(baseUrl);
  if (keys.oauthClientId) scopesClearedBy.push("DANACO_OAUTH_CLIENT_ID");
  return {
    baseUrl: derived.baseUrl,
    authorizeUrl: keys.oauthAuthorizeUrl || derived.authorizeUrl,
    tokenUrl: keys.oauthTokenUrl || derived.tokenUrl,
    revokeUrl: keys.oauthRevokeUrl || (keys.oauthTokenUrl ? `${trimSlash(keys.oauthTokenUrl)}/revoke` : derived.revokeUrl),
    redirectUrl: keys.oauthRedirectUrl || derived.redirectUrl,
    clientId: keys.oauthClientId,
    scopes: [...keys.oauthScopes],
    scopesClearedBy,
  };
}

export type { OAuthEndpoints };
export { resolveOAuthEndpoints, deriveEndpoints, trimSlash, NOT_APPROVED_MESSAGE, SANCTIONED_OAUTH_CLIENT_ID, SANCTIONED_OAUTH_AUTHORIZE_URL, SANCTIONED_OAUTH_REDIRECT_URL, SANCTIONED_OAUTH_SCOPES };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
