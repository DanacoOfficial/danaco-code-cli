// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł źródeł uwierzytelnienia. Odpowiada za wybór ścieżki logowania w stałej kolejności: klucz API,
// token ze środowiska, token z deskryptora pliku, magazyn OAuth, poświadczenie sesji bramy.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { DanacoError } from "../shared/index.ts";
import type { SectorKeys } from "../sdk/keys.ts";
import { credentialsPath, FileCredentialStore } from "./store.ts";
import { OAuthClient } from "./oauth.ts";
import { OAuthTokenProvider, StaticTokenProvider } from "./token-provider.ts";
import type { TokenProvider } from "./token-provider.ts";
import { sessionCredentialProvider } from "./gateway-session.ts";

// --- Wynik wyboru i zależności wstrzykiwane do testów ---
type ResolvedAuth = { kind: "apiKey"; apiKey: string; url: string } | { kind: "token"; provider: TokenProvider; url: string };

interface SourceDeps {
  readFd?: (fd: number) => string;
  home?: () => string;
}

// --- Odczyt tokenu z deskryptora pliku ---
function readDescriptor(raw: string, readFd: (fd: number) => string): string {
  const fd = Number(raw);
  if (!Number.isInteger(fd) || fd < 0) throw new DanacoError("AUTH_TOKEN_FD_INVALID", "token file descriptor is not a non-negative integer");
  return readFd(fd).trim();
}

// --- Wybór źródła w ustalonej kolejności ---
function resolveAuth(keys: SectorKeys, deps: SourceDeps = {}): ResolvedAuth | null {
  const url = keys.apiUrl ?? keys.gatewayUrl;
  if (keys.apiKey) return { kind: "apiKey", apiKey: keys.apiKey, url };
  if (keys.token) return { kind: "token", provider: new StaticTokenProvider(keys.token, "env"), url };
  if (keys.tokenFd) {
    const token = readDescriptor(keys.tokenFd, deps.readFd ?? ((fd) => readFileSync(fd, "utf8")));
    if (token) return { kind: "token", provider: new StaticTokenProvider(token, "fd"), url };
  }
  if (keys.oauthTokenUrl && keys.oauthClientId) {
    const path = credentialsPath(keys.credentialsPath, keys.accountConfigDir, (deps.home ?? homedir)());
    const provider = new OAuthTokenProvider({
      store: new FileCredentialStore(path),
      oauth: new OAuthClient({
        tokenUrl: keys.oauthTokenUrl,
        clientId: keys.oauthClientId,
        scopes: keys.oauthScopes,
        timeoutMs: keys.oauthTimeoutSeconds * 1000,
      }),
      marginMs: keys.refreshMarginSeconds * 1000,
    });
    return { kind: "token", provider, url };
  }
  const session = sessionCredentialProvider(keys.sessionCredential, keys.sessionCredentialPrefix);
  if (session) return { kind: "token", provider: session, url };
  return null;
}

export type { ResolvedAuth, SourceDeps };
export { resolveAuth, readDescriptor };
