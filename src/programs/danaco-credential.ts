// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: poświadczenie użytkownika Danaco w połączeniach z usługami Danaco.
// Odpowiedzialność: moduł udostępnia wspólny kształt poświadczenia użytkownika Danaco, którego Code CLI
// używa wobec bramy, oraz opakowanie portu sieciowego dołączające to poświadczenie do każdego żądania.
// Poświadczenie jest odczytywane przy każdym żądaniu, dzięki czemu poświadczenie sesji jest odnawiane
// przed wygaśnięciem przez swojego dostawcę, a odpowiedź o kodzie 401 powoduje jednokrotne ponowienie
// żądania, jeśli po unieważnieniu poświadczenie zmieniło wartość. Moduł wyznacza też komunikat o braku
// poświadczenia wraz z poleceniem logowania.
// Zależności: moduł korzysta z typu portu sieciowego transportów oraz z funkcji wyboru poświadczenia
// użytkownika z sektora auth.

import { homedir } from "node:os";
import type { EnvSource } from "../config/index.ts";
import { resolveUserCredential } from "../auth/user-credential.ts";
import type { NetworkPort } from "./transport-types.ts";

/**
 * Ten kształt opisuje poświadczenie użytkownika Danaco: metoda `getToken` zwraca aktualną wartość,
 * odnawiając ją w razie potrzeby, a metoda `invalidate` zgłasza, że serwer odrzucił bieżącą wartość.
 * Kształt spełniają zarówno klucz dostępu konta, jak i dostawca poświadczenia sesji bramy.
 */
interface DanacoCredential {
  getToken(): Promise<string>;
  invalidate(): void;
}

/** Ta funkcja zwraca poświadczenie użytkownika Danaco albo wartość null, gdy żadne źródło go nie zawiera. */
type CredentialResolver = () => Promise<DanacoCredential | null>;

/** Ta stała zawiera polecenie logowania użytkownika Danaco w Code CLI. */
const LOGIN_COMMAND = "danaco-code login";

/** Ten komunikat informuje o braku poświadczenia użytkownika Danaco i wskazuje sposoby logowania. */
const MISSING_CREDENTIAL_MESSAGE = `brak poświadczenia użytkownika Danaco: zaloguj się poleceniem \`${LOGIN_COMMAND}\` albo zapisz klucz dostępu poleceniem \`danaco-code access-key set\` (można też ustawić zmienną DANACO_ACCESS_KEY)`;

/**
 * Tworzy domyślne źródło poświadczenia: ten sam wybór klucza dostępu, którego Code CLI używa wobec
 * bramy (zmienna, plik albo magazyn kluczy konta).
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Funkcja zwracająca poświadczenie albo wartość null.
 */
function environmentCredential(env: EnvSource): CredentialResolver {
  return () => resolveUserCredential(env, { home: env["HOME"] ?? homedir() });
}

/**
 * Opakowuje port sieciowy tak, aby każde żądanie HTTP i każde połączenie gniazda niosło nagłówek
 * Authorization typu Bearer z aktualnym poświadczeniem. Odpowiedź o kodzie 401 wywołuje unieważnienie
 * poświadczenia i jedno ponowienie żądania, o ile poświadczenie zmieniło wartość.
 *
 * @param base Port sieciowy, który wykonuje właściwe żądania.
 * @param credential Poświadczenie użytkownika Danaco.
 * @returns Port sieciowy z uwierzytelnieniem użytkownika.
 */
function withUserCredential(base: NetworkPort, credential: DanacoCredential): NetworkPort {
  return {
    async fetch(url, init) {
      const attempt = (token: string) => base.fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
      const first = await credential.getToken();
      const response = await attempt(first);
      if (response.status !== 401) return response;
      credential.invalidate();
      const second = await credential.getToken();
      return second === first ? response : attempt(second);
    },
    async connectWebSocket(url, protocols, headers) {
      return base.connectWebSocket(url, protocols, { ...headers, Authorization: `Bearer ${await credential.getToken()}` });
    },
  };
}

export { LOGIN_COMMAND, MISSING_CREDENTIAL_MESSAGE, environmentCredential, withUserCredential };
export type { CredentialResolver, DanacoCredential };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
