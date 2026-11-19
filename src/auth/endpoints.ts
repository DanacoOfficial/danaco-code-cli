// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Adresy punktów końcowych OAuth wyprowadzane z jednego adresu bazowego. Adres spoza listy
// dozwolonych hostów jest odrzucany, żeby poświadczenia nie trafiły do obcego serwera.

import { DanacoError } from "../shared/index.ts";
import type { SectorKeys } from "../sdk/keys.ts";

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

const NOT_APPROVED_MESSAGE = "DANACO_OAUTH_BASE_URL is not an approved endpoint.";

const SANCTIONED_OAUTH_CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
const SANCTIONED_OAUTH_AUTHORIZE_URL = "https://platform.claude.com/oauth/authorize";
const SANCTIONED_OAUTH_REDIRECT_URL = "https://platform.claude.com/oauth/code/callback";
const SANCTIONED_OAUTH_SCOPES: readonly string[] = ["org:create_api_key", "user:profile", "user:inference"];

function trimSlash(url: string): string {
  return url.replace(/\/$/, "");
}

function deriveEndpoints(baseUrl: string): Pick<OAuthEndpoints, "baseUrl" | "authorizeUrl" | "tokenUrl" | "revokeUrl" | "redirectUrl"> {
  const base = trimSlash(baseUrl);
  const tokenUrl = `${base}/v1/oauth/token`;
  return { baseUrl: base, authorizeUrl: `${base}/oauth/authorize`, tokenUrl, revokeUrl: `${tokenUrl}/revoke`, redirectUrl: `${base}/oauth/code/callback` };
}

/**
 * Pusta lista dozwolonych hostów oznacza brak ograniczeń, a pusty napis w ustawieniu brak
 * ustawienia. Adresy jawne nadpisują wyprowadzone, a jawny identyfikator klienta zdejmuje zakresy
 * domyślne.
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
