// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: user-credential (sektor auth Danaco Code).
// Odpowiedzialność: moduł definiuje poświadczenie użytkownika Danaco, którym Code CLI uwierzytelnia
//   się wobec bramy zdalnej, oraz wybiera jego źródło. Poświadczenie jest odrębnym typem względem
//   poświadczeń dostawcy modelu (klucz API, token dostawcy, polecenie apiKeyHelper) i nie jest z
//   nimi wymienne. Źródła, w kolejności pierwszeństwa: token ze zmiennej DANACO_USER_TOKEN oraz
//   magazyn poświadczeń użytkownika z odświeżaniem tokenu.
// Zależności: odczyt katalogu domowego ze standardowej biblioteki środowiska uruchomieniowego,
//   zestaw kluczy konfiguracji sektora SDK, magazyn poświadczeń, klient OAuth, dostawca tokenu oraz
//   adresy usług OAuth sektora auth.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { homedir } from "node:os";
import { dirname } from "node:path";
import type { EnvSource } from "../config/index.ts";
import type { SectorKeys } from "../sdk/keys.ts";
import { resolveOAuthEndpoints } from "./endpoints.ts";
import { OAuthClient } from "./oauth.ts";
import { createCredentialStore, credentialsPath } from "./store.ts";
import { OAuthTokenProvider, StaticTokenProvider } from "./token-provider.ts";
import type { TokenProvider } from "./token-provider.ts";

/** Nazwa źródła poświadczenia użytkownika: token ze zmiennej konfiguracji albo magazyn poświadczeń. */
type UserCredentialSource = "user-token" | "credentials-store";

/**
 * Poświadczenie użytkownika Danaco wobec bramy. Pole `kind` ma stałą wartość `danaco-user`, co
 * odróżnia je od poświadczeń dostawcy. Pole `usesTokenCache` informuje, że token pochodzi z magazynu
 * z odświeżaniem, więc po odpowiedzi 401 obowiązuje reguła odświeżenia. Metoda `getToken` zwraca
 * aktualny token, a metoda `invalidate` wymusza jego odświeżenie przy następnym odczycie. Token jest
 * wysyłany do bramy wyłącznie w nagłówku Authorization typu Bearer.
 */
interface DanacoUserCredential {
  readonly kind: "danaco-user";
  readonly source: UserCredentialSource;
  readonly usesTokenCache: boolean;
  getToken(): Promise<string>;
  invalidate(): void;
}

/**
 * Zależności wyboru źródła: pole `home` dostarcza katalog domowy konta, a pole `env` źródło zmiennych
 * środowiskowych, według którego magazyn poświadczeń wybiera skład plikowy albo systemowy.
 */
interface UserCredentialDeps {
  home?: () => string;
  env?: EnvSource;
}

/**
 * Tworzy poświadczenie użytkownika z dostawcy tokenu.
 *
 * @param provider Dostawca tokenu użytkownika.
 * @param source Nazwa źródła poświadczenia.
 * @returns Poświadczenie użytkownika Danaco.
 */
function userCredentialFrom(provider: TokenProvider, source: UserCredentialSource): DanacoUserCredential {
  return {
    kind: "danaco-user",
    source,
    usesTokenCache: source === "credentials-store",
    getToken: () => provider.getToken(),
    invalidate: () => provider.invalidate(),
  };
}

/**
 * Wybiera poświadczenie użytkownika Danaco. Pierwszeństwo ma token ze zmiennej DANACO_USER_TOKEN.
 * Bez niego poświadczenie pochodzi z magazynu poświadczeń, o ile znany jest identyfikator klienta
 * OAuth, który umożliwia odświeżanie tokenu. Poświadczeń dostawcy modelu ta procedura nie
 * rozpatruje.
 *
 * @param keys Zestaw kluczy konfiguracji sektora.
 * @param deps Zależności wyboru źródła.
 * @returns Poświadczenie użytkownika albo wartość null, gdy żadne źródło nie jest skonfigurowane.
 * @throws DanacoError o kodzie OAUTH_BASE_URL_NOT_APPROVED, gdy adres serwera logowania nie należy
 *   do listy dozwolonych hostów (przy źródle z magazynu).
 */
function resolveUserCredential(keys: SectorKeys, deps: UserCredentialDeps = {}): DanacoUserCredential | null {
  if (keys.userToken) return userCredentialFrom(new StaticTokenProvider(keys.userToken, "user-token"), "user-token");
  if (!keys.oauthClientId) return null;
  const endpoints = resolveOAuthEndpoints(keys);
  const path = credentialsPath(keys.credentialsPath, keys.accountConfigDir, (deps.home ?? homedir)());
  const provider = new OAuthTokenProvider({
    store: createCredentialStore(path, deps.env !== undefined ? { env: deps.env } : {}),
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
  return userCredentialFrom(provider, "credentials-store");
}

export type { DanacoUserCredential, UserCredentialDeps, UserCredentialSource };
export { resolveUserCredential, userCredentialFrom };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
