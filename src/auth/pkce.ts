// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł PKCE. Odpowiada za generowanie weryfikatora, wyzwania S256 i stanu oraz budowę adresu
// autoryzacji z parametrami w kolejności pierwowzoru.

// --- Losowość i kodowanie base64url ---
/** Koduje bajty jako base64url bez dopełnienia. */
function base64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Losowy weryfikator PKCE: 32 bajty w base64url (43 znaki). */
function generateVerifier(random: (length: number) => Uint8Array = (length) => crypto.getRandomValues(new Uint8Array(length))): string {
  return base64Url(random(32));
}

/** Wyzwanie S256: skrót SHA-256 weryfikatora w base64url. */
async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

/** Losowy stan żądania autoryzacji: 32 bajty w base64url. */
function generateState(random: (length: number) => Uint8Array = (length) => crypto.getRandomValues(new Uint8Array(length))): string {
  return base64Url(random(32));
}

// --- Adres autoryzacji ---
/** Dane do adresu autoryzacji; przekierowanie ręczne albo lokalny port zwrotny. */
interface AuthorizeUrlInput {
  authorizeUrl: string;
  clientId: string;
  scopes: readonly string[];
  codeChallenge: string;
  state: string;
  redirect: { kind: "manual"; url: string } | { kind: "local"; port: number };
  orgUuid?: string;
  loginHint?: string;
  loginMethod?: string;
}

/**
 * Buduje adres autoryzacji z parametrami w kolejności: code=true, client_id, response_type=code,
 * redirect_uri (ręczny albo `http://localhost:<port>/callback`), scope (złączone spacją),
 * code_challenge, code_challenge_method=S256, state; opcjonalnie orgUUID, login_hint,
 * login_method.
 */
function buildAuthorizeUrl(input: AuthorizeUrlInput): string {
  const url = new URL(input.authorizeUrl);
  url.searchParams.append("code", "true");
  url.searchParams.append("client_id", input.clientId);
  url.searchParams.append("response_type", "code");
  url.searchParams.append("redirect_uri", input.redirect.kind === "manual" ? input.redirect.url : `http://localhost:${input.redirect.port}/callback`);
  url.searchParams.append("scope", input.scopes.join(" "));
  url.searchParams.append("code_challenge", input.codeChallenge);
  url.searchParams.append("code_challenge_method", "S256");
  url.searchParams.append("state", input.state);
  if (input.orgUuid) url.searchParams.append("orgUUID", input.orgUuid);
  if (input.loginHint) url.searchParams.append("login_hint", input.loginHint);
  if (input.loginMethod) url.searchParams.append("login_method", input.loginMethod);
  return url.toString();
}

export type { AuthorizeUrlInput };
export { base64Url, generateVerifier, challengeFor, generateState, buildAuthorizeUrl };
