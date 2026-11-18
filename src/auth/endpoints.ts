// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł punktów końcowych OAuth. Odpowiada za wyprowadzenie adresów autoryzacji, tokenów,
// unieważnienia i przekierowania z jednego adresu bazowego, nadpisania jawne z ustawień oraz
// listę dozwolonych hostów z dosłownym błędem przy adresie niedozwolonym.

import { DanacoError } from "../shared/index.ts";
import type { SectorKeys } from "../sdk/keys.ts";

// --- Kształt punktów końcowych ---
/** Adresy OAuth używane przez sektor oraz nazwy ustawień, które zdjęły zakresy domyślne. */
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

/** Komunikat błędu dla adresu bazowego poza listą dozwolonych. */
const NOT_APPROVED_MESSAGE = "DANACO_OAUTH_BASE_URL is not an approved endpoint.";

// --- Wyprowadzanie adresów ---
/** Ucina jeden końcowy ukośnik. */
function trimSlash(url: string): string {
  return url.replace(/\/$/, "");
}

/**
 * Buduje adresy z bazy: autoryzacja `/oauth/authorize`, tokeny `/v1/oauth/token`, unieważnienie
 * `<tokeny>/revoke`, przekierowanie ręczne `/oauth/code/callback`.
 */
function deriveEndpoints(baseUrl: string): Pick<OAuthEndpoints, "baseUrl" | "authorizeUrl" | "tokenUrl" | "revokeUrl" | "redirectUrl"> {
  const base = trimSlash(baseUrl);
  const tokenUrl = `${base}/v1/oauth/token`;
  return { baseUrl: base, authorizeUrl: `${base}/oauth/authorize`, tokenUrl, revokeUrl: `${tokenUrl}/revoke`, redirectUrl: `${base}/oauth/code/callback` };
}

/**
 * Rozwiązuje punkty końcowe: baza z ustawień (domyślnie adres bramy) sprawdzana z listą
 * dozwolonych hostów (pusta lista oznacza brak ograniczeń), potem adresy jawne nadpisują
 * wyprowadzone; jawny identyfikator klienta zdejmuje zakresy domyślne. Pusty napis w ustawieniu
 * jest traktowany jak brak.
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
export { resolveOAuthEndpoints, deriveEndpoints, trimSlash, NOT_APPROVED_MESSAGE };
