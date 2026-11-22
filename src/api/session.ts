// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: api/session (sesja Code CLI wobec interfejsu danaco-code).
// Odpowiedzialność: moduł składa połączenie Code CLI z interfejsem danaco-code: adres bazowy,
//   poświadczenie użytkownika Danaco, źródło uwierzytelnienia dla klienta modeli i funkcję
//   sieciową. Żądania modeli trafiają wyłącznie na adres `/v1/messages` interfejsu i niosą token
//   użytkownika Danaco w nagłówku Authorization. Moduł nie przechowuje tokenów dostawców modeli i
//   nie prowadzi puli kont; te zadania należą do bramy po stronie interfejsu.
// Zależności: adres interfejsu, wybór poświadczenia użytkownika, typ źródła uwierzytelnienia klienta
//   modeli oraz klasa błędu produktu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ApiUrlError, findApiBase } from "./endpoint.ts";
import type { EnvSource } from "../config/env.ts";
import { resolveUserCredential } from "../auth/user-credential.ts";
import type { DanacoUserCredential, UserCredentialDeps } from "../auth/user-credential.ts";
import type { FetchFunction } from "../sdk/middleware.ts";
import type { AuthSource } from "../sdk/transport.ts";
import { DanacoError } from "../shared/index.ts";

/** Stała zawiera komunikat o braku poświadczenia użytkownika Danaco. */
const NOT_LOGGED_IN_MESSAGE = "Nie zalogowano: uruchom `danaco-code login` albo zapisz klucz dostępu poleceniem `danaco-code access-key set`.";

/** Stała zawiera nazwę jedynego konta sesji, czyli zalogowanego użytkownika Danaco. */
const USER_ACCOUNT = "danaco-user";

/** Stała zawiera adres zastępczy używany wyłącznie wtedy, gdy adres interfejsu nie jest uzupełniony; żądanie pod nim kończy się błędem. */
const PENDING_BASE_URL = "https://api-url-pending.invalid";

/**
 * Ten opis zawiera źródło informacji o koncie dla czasu życia pamięci podręcznej żądań. Sesja ma
 * jedno konto użytkownika Danaco, które nie jest kontem subskrypcyjnym dostawcy i nie korzysta z
 * przekroczenia limitu.
 */
interface UserAccountSource {
  registry: { activeFor(group: string): string | undefined; list(): readonly { name: string; kind: string }[] };
  limits: { usingOverage(account: string): boolean };
}


/** Ten opis zawiera połączenie z interfejsem danaco-code utworzone dla sesji. */
interface ApiSession {
  /** Pole zawiera adres bazowy interfejsu; w stanie „do dokończenia” jest to adres zastępczy, pod którym żądania zawodzą. */
  url: string;
  /** Pole zawiera źródło uwierzytelnienia dla klienta modeli. */
  authSource: AuthSource;
  /** Pole zawiera funkcję sieciową klienta modeli. */
  fetch: FetchFunction;
  /** Pole zawiera źródło informacji o koncie dla pamięci podręcznej żądań. */
  accounts: UserAccountSource;
  /** Metoda zwraca poświadczenie użytkownika Danaco albo null, gdy użytkownik nie jest zalogowany. */
  credential(): Promise<DanacoUserCredential | null>;
  /** Metoda zwraca prawdę, gdy poświadczenie jest już ustalone, więc jego odczyt nie wymaga oczekiwania. */
  resolved(): boolean;
}

/** Ten opis zawiera opcje tworzenia sesji: środowisko, katalog domowy, sieć i zgodę na pracę bez logowania. */
interface ApiSessionOptions {
  env: EnvSource;
  home?: string;
  fetch?: FetchFunction;
  /** Pole zawiera zgodę na utworzenie sesji bez adresu albo bez poświadczenia; żądania modeli kończą się wtedy błędem. */
  allowPending?: boolean;
  credentialDeps?: UserCredentialDeps;
}

/**
 * Funkcja tworzy sesję wobec interfejsu danaco-code. Brak adresu interfejsu zgłasza stan „do
 * dokończenia”, a brak poświadczenia użytkownika błąd braku logowania; zgoda `allowPending` odracza
 * oba błędy do pierwszego żądania. Poświadczenie jest ustalane ponownie przy każdym żądaniu, dopóki
 * go brak, więc logowanie wykonane w trakcie sesji działa bez jej ponownego uruchamiania.
 *
 * @throws ApiUrlError, gdy adres interfejsu nie jest uzupełniony i brak zgody na pracę bez niego.
 * @throws DanacoError o kodzie ERR_ENGINE_NO_AUTH, gdy użytkownik nie jest zalogowany i brak zgody.
 */
async function createApiSession(options: ApiSessionOptions): Promise<ApiSession> {
  const base = findApiBase(options.env);
  if (base === undefined && options.allowPending !== true) throw new ApiUrlError();
  const deps: UserCredentialDeps = { ...(options.home !== undefined ? { home: options.home } : {}), ...options.credentialDeps };
  let current = await resolveUserCredential(options.env, deps);
  if (current === null && options.allowPending !== true) throw new DanacoError("ERR_ENGINE_NO_AUTH", NOT_LOGGED_IN_MESSAGE);
  const credential = async (): Promise<DanacoUserCredential | null> => (current ??= await resolveUserCredential(options.env, deps));
  const network: FetchFunction = options.fetch ?? ((url, init) => fetch(url, init));
  const pending: FetchFunction = async () => {
    throw new ApiUrlError();
  };
  return {
    url: base?.url ?? PENDING_BASE_URL,
    credential,
    resolved: () => current !== null,
    authSource: {
      get usesTokenCache() {
        return current?.usesTokenCache ?? false;
      },
      async path() {
        const resolved = await credential();
        if (resolved === null) throw new DanacoError("ERR_ENGINE_NO_AUTH", NOT_LOGGED_IN_MESSAGE);
        return { kind: "danacoUser", token: await resolved.getToken() };
      },
      invalidate: () => current?.invalidate(),
    },
    fetch: base === undefined ? pending : network,
    accounts: {
      registry: { activeFor: () => (current === null ? undefined : USER_ACCOUNT), list: () => [] },
      limits: { usingOverage: () => false },
    },
  };
}

export { NOT_LOGGED_IN_MESSAGE, PENDING_BASE_URL, USER_ACCOUNT, createApiSession };
export type { ApiSession, ApiSessionOptions, UserAccountSource };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
