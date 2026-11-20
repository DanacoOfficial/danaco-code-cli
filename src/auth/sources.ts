// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: sources (sektor auth Danaco Code).
// Odpowiedzialność: moduł wybiera źródło uwierzytelnienia w ustalonej kolejności pierwszeństwa:
//   polecenie apiKeyHelper, klucz API, token ze środowiska, token z deskryptora pliku, magazyn
//   OAuth oraz poświadczenie sesji bramy. Udostępnia także nazwę wybranego źródła oraz odczyt
//   tokenu z deskryptora pliku.
// Zależności: odczyt pliku i katalog domowy ze standardowej biblioteki środowiska uruchomieniowego,
//   typ błędu domeny i zestaw kluczy konfiguracji oraz moduły magazynu, klienta OAuth, dostawców
//   tokenu, sesji bramy, adresów usług OAuth i dostawcy klucza API sektora auth.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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

/**
 * Rozstrzygnięte źródło uwierzytelnienia. Wariant `apiKey` przenosi klucz API, wariant
 * `apiKeyHelper` dostawcę klucza z polecenia, a wariant `token` dostawcę tokenu; każdy wariant
 * zawiera adres usługi.
 */
type ResolvedAuth =
  | { kind: "apiKey"; apiKey: string; url: string }
  | { kind: "apiKeyHelper"; helper: ApiKeyHelper; url: string }
  | { kind: "token"; provider: TokenProvider; url: string };

/** Nazwa wybranego źródła uwierzytelnienia albo wartość `none`, gdy źródła nie ustalono. */
type AuthSourceName = "api-key-helper" | "api-key" | "env" | "fd" | "credentials-store" | "gateway-session" | "none";

/**
 * Zależności wyboru źródła wstrzykiwane na potrzeby testów oraz konfiguracji. Pole `readFd`
 * dostarcza odczyt deskryptora pliku; pole `home` katalog domowy; pole `now` źródło czasu; pole
 * `apiKeyHelper` treść polecenia pobierania klucza; pole `cwd` katalog roboczy polecenia.
 */
interface SourceDeps {
  readFd?: (fd: number) => string;
  home?: () => string;
  now?: () => number;
  /** Polecenie apiKeyHelper z konfiguracji; ma pierwszeństwo przed kluczem pobieranym ze środowiska. */
  apiKeyHelper?: string;
  cwd?: string;
}

/**
 * Odczytuje token z deskryptora pliku wskazanego napisem liczbowym.
 *
 * @param raw Napis zawierający numer deskryptora pliku.
 * @param readFd Funkcja odczytująca zawartość deskryptora pliku.
 * @returns Odczytany token pozbawiony białych znaków z początku i końca.
 * @throws DanacoError o kodzie AUTH_TOKEN_FD_INVALID, gdy napis nie reprezentuje nieujemnej liczby
 *   całkowitej.
 */
function readDescriptor(raw: string, readFd: (fd: number) => string): string {
  const fd = Number(raw);
  if (!Number.isInteger(fd) || fd < 0) throw new DanacoError("AUTH_TOKEN_FD_INVALID", "token file descriptor is not a non-negative integer");
  return readFd(fd).trim();
}

/**
 * Wybiera źródło uwierzytelnienia zgodnie z ustaloną kolejnością pierwszeństwa.
 *
 * Magazyn OAuth jest brany pod uwagę wyłącznie wtedy, gdy znany jest identyfikator klienta.
 *
 * @param keys Zestaw kluczy konfiguracji sektora.
 * @param deps Zależności wyboru źródła.
 * @returns Rozstrzygnięte źródło uwierzytelnienia albo wartość null, gdy żadne źródło nie jest
 *   dostępne.
 * @throws DanacoError o kodzie AUTH_TOKEN_FD_INVALID, gdy wskazany deskryptor pliku jest
 *   nieprawidłowy.
 */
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

/**
 * Ustala nazwę źródła uwierzytelnienia na podstawie rozstrzygniętego wyniku.
 *
 * @param auth Rozstrzygnięte źródło uwierzytelnienia albo wartość null.
 * @returns Nazwa źródła; wartość `none`, gdy źródła nie ustalono.
 */
function authSourceName(auth: ResolvedAuth | null): AuthSourceName {
  if (!auth) return "none";
  if (auth.kind === "apiKeyHelper") return "api-key-helper";
  if (auth.kind === "apiKey") return "api-key";
  return auth.provider.source as AuthSourceName;
}

export type { ResolvedAuth, AuthSourceName, SourceDeps };
export { resolveAuth, readDescriptor, authSourceName };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
