// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wybór źródła uwierzytelnienia w stałej kolejności: polecenie apiKeyHelper, klucz API, token ze
// środowiska, token z deskryptora pliku, magazyn OAuth, poświadczenie sesji bramy.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { DanacoError } from "../shared/index.ts";
import type { SectorKeys } from "../sdk/keys.ts";
import { credentialsPath, FileCredentialStore } from "./store.ts";
import { OAuthClient } from "./oauth.ts";
import { OAuthTokenProvider, StaticTokenProvider } from "./token-provider.ts";
import type { TokenProvider } from "./token-provider.ts";
import { sessionCredentialProvider } from "./gateway-session.ts";
import { resolveOAuthEndpoints } from "./endpoints.ts";
import { ApiKeyHelper } from "./api-key-helper.ts";

type ResolvedAuth =
  | { kind: "apiKey"; apiKey: string; url: string }
  | { kind: "apiKeyHelper"; helper: ApiKeyHelper; url: string }
  | { kind: "token"; provider: TokenProvider; url: string };

type AuthSourceName = "api-key-helper" | "api-key" | "env" | "fd" | "credentials-store" | "gateway-session" | "none";

interface SourceDeps {
  readFd?: (fd: number) => string;
  home?: () => string;
  now?: () => number;
  /** Polecenie apiKeyHelper z ustawień; pierwszeństwo przed kluczem ze środowiska, jak w pierwowzorze. */
  apiKeyHelper?: string;
  cwd?: string;
}

function readDescriptor(raw: string, readFd: (fd: number) => string): string {
  const fd = Number(raw);
  if (!Number.isInteger(fd) || fd < 0) throw new DanacoError("AUTH_TOKEN_FD_INVALID", "token file descriptor is not a non-negative integer");
  return readFd(fd).trim();
}

/** Magazyn OAuth wchodzi w grę tylko wtedy, gdy znany jest identyfikator klienta. */
function resolveAuth(keys: SectorKeys, deps: SourceDeps = {}): ResolvedAuth | null {
  const url = keys.apiUrl ?? keys.gatewayUrl;
  if (deps.apiKeyHelper)
    return { kind: "apiKeyHelper", helper: new ApiKeyHelper({ command: deps.apiKeyHelper, ...(deps.cwd !== undefined && { cwd: deps.cwd }) }), url };
  if (keys.apiKey) return { kind: "apiKey", apiKey: keys.apiKey, url };
  if (keys.token) return { kind: "token", provider: new StaticTokenProvider(keys.token, "env"), url };
  if (keys.tokenFd) {
    const token = readDescriptor(keys.tokenFd, deps.readFd ?? ((fd) => readFileSync(fd, "utf8")));
    if (token) return { kind: "token", provider: new StaticTokenProvider(token, "fd"), url };
  }
  if (keys.oauthClientId) {
    const endpoints = resolveOAuthEndpoints(keys);
    const path = credentialsPath(keys.credentialsPath, keys.accountConfigDir, (deps.home ?? homedir)());
    const provider = new OAuthTokenProvider({
      store: new FileCredentialStore(path),
      oauth: new OAuthClient({
        tokenUrl: endpoints.tokenUrl,
        revokeUrl: endpoints.revokeUrl,
        clientId: keys.oauthClientId,
        scopes: endpoints.scopes,
        timeoutMs: keys.oauthTimeoutSeconds * 1000,
        revokeTimeoutMs: keys.oauthRevokeTimeoutSeconds * 1000,
      }),
      marginMs: keys.refreshMarginSeconds * 1000,
      lockDirectory: dirname(path),
    });
    return { kind: "token", provider, url };
  }
  const sessionOptions: Parameters<typeof sessionCredentialProvider>[2] = { url, ttlHours: keys.sessionCredentialTtlHours };
  if (keys.sessionRefreshToken) sessionOptions.refreshToken = keys.sessionRefreshToken;
  if (keys.sessionTokenEndpoint) sessionOptions.tokenEndpoint = keys.sessionTokenEndpoint;
  if (keys.sessionRefreshToken) sessionOptions.refresh = { timeoutMs: keys.sessionRefreshTimeoutSeconds * 1000, marginMs: keys.sessionRefreshMarginSeconds * 1000 };
  if (deps.now) sessionOptions.now = deps.now();
  const session = sessionCredentialProvider(keys.sessionCredential, keys.sessionCredentialPrefix, sessionOptions);
  if (session) return { kind: "token", provider: session, url };
  return null;
}

function authSourceName(auth: ResolvedAuth | null): AuthSourceName {
  if (!auth) return "none";
  if (auth.kind === "apiKeyHelper") return "api-key-helper";
  if (auth.kind === "apiKey") return "api-key";
  return auth.provider.source as AuthSourceName;
}

export type { ResolvedAuth, AuthSourceName, SourceDeps };
export { resolveAuth, readDescriptor, authSourceName };
