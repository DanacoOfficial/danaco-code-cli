// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// PKCE (RFC 7636): weryfikator, wyzwanie S256, stan i adres autoryzacji.

function base64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function generateVerifier(random: (length: number) => Uint8Array = (length) => crypto.getRandomValues(new Uint8Array(length))): string {
  return base64Url(random(32));
}

async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

function generateState(random: (length: number) => Uint8Array = (length) => crypto.getRandomValues(new Uint8Array(length))): string {
  return base64Url(random(32));
}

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

/** Kolejność parametrów adresu jest zgodna z pierwowzorem. */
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
