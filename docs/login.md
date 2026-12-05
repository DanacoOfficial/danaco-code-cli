<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/login.md -->
<!-- Responsibility:   Documents login.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Logowanie użytkownika Danaco
Odpowiedzialność: Dokument opisuje logowanie użytkownika Danaco w Code CLI: polecenia login, logout, status, setup-token i access-key, źródła poświadczenia, magazyn poświadczeń, odnawianie tokenu oraz kody błędów.
Zależności:       Moduły src/auth, src/api oraz src/crypto/keychain.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Logowanie użytkownika Danaco

Code CLI uwierzytelnia się wobec interfejsu danaco-code wyłącznie jako użytkownik Danaco. Ten sam token służy do żądań modeli, do programów Danaco przez MCP, do przekazywania plików i do pobierania komponentów. Code CLI nie przechowuje żadnych tokenów dostawców modeli i nie prowadzi puli kont; te zadania należą do bramy po stronie interfejsu. Adres interfejsu opisuje dokument `docs/api-address.md`.

## 1. Polecenia

| Polecenie | Działanie |
|---|---|
| `danaco-code login [--no-browser]` | Logowanie urządzenia: Code CLI wypisuje kod i adres, otwiera przeglądarkę, gdy jest dostępna, i odpytuje interfejs o zatwierdzenie. |
| `danaco-code logout` | Unieważnia logowanie w interfejsie i usuwa zapisane poświadczenia. |
| `danaco-code status` | Wypisuje adres interfejsu, źródło poświadczenia, użytkownika i plan; nigdy nie wypisuje tokenów. |
| `danaco-code setup-token` | Wydaje długotrwały token do pracy na maszynach bez człowieka. |
| `danaco-code setup-token --list` | Wypisuje wydane długotrwałe tokeny. |
| `danaco-code setup-token --revoke <id>` | Unieważnia długotrwały token o podanym identyfikatorze. |
| `danaco-code access-key set`, `status`, `clear` | Zapisuje, opisuje i usuwa klucz dostępu bez przeglądarki. |

W sesji interaktywnej polecenie `/login` wykonuje to samo logowanie urządzenia.

## 2. Logowanie urządzenia

1. Code CLI wysyła `POST /v1/auth/device` i dostaje kod użytkownika, adres weryfikacji, odstęp odpytywania i czas ważności kodu.
2. Code CLI wypisuje adres i kod. Przeglądarka jest otwierana automatycznie tylko wtedy, gdy na maszynie działa system graficzny (Linux), gdy to macOS albo Windows i gdy sesja nie jest zdalna (`SSH_CONNECTION`). Opcja `--no-browser` wyłącza otwieranie.
3. Użytkownik zatwierdza logowanie w przeglądarce.
4. Code CLI odpytuje `POST /v1/auth/token` z kodem urządzenia. Odpowiedź `authorization_pending` oznacza dalsze oczekiwanie, `slow_down` wydłuża odstęp o pięć sekund, a `expired_token` i `access_denied` kończą logowanie błędem.
5. Po zatwierdzeniu Code CLI zapisuje token dostępu, token odświeżania, termin ważności i dane użytkownika w magazynie poświadczeń.

Zwykłe `danaco-code login` loguje raz. Kolejne sesje startują bez logowania, a Code CLI odnawia token dostępu samodzielnie.

## 3. Odnawianie tokenu

Token dostępu jest odnawiany przez `POST /v1/auth/refresh` przed wygaśnięciem, z zapasem 300 sekund (zmienna `DANACO_CODE_CLI_AUTH_REFRESH_MARGIN_SECONDS`). Wiele równoległych odczytów wywołuje jedno żądanie odnowienia. Odpowiedź 401 na żądanie unieważnia token i powoduje jedno ponowienie żądania z odnowionym tokenem. Gdy inny proces odnowił tokeny wcześniej, Code CLI przejmuje je z magazynu bez żądania. Gdy interfejs odrzuci token odświeżania, Code CLI usuwa zapisane logowanie i prosi o ponowne wykonanie polecenia `danaco-code login`.

## 4. Praca bez człowieka

Użytkownik nie tworzy kluczy w panelu bramy. Token do pracy automatycznej wydaje Code CLI:

1. Na maszynie z człowiekiem użytkownik wykonuje `danaco-code setup-token`. Polecenie korzysta z zapisanego logowania albo wykonuje logowanie urządzenia w przeglądarce, a następnie wysyła `POST /v1/auth/long-lived-tokens` z tokenem sesji. Interfejs zwraca `{token, id, created_at}`, a Code CLI wypisuje token z instrukcją użycia.
2. Na maszynie bez człowieka użytkownik podaje token w zmiennej `DANACO_CODE_CLI_ACCESS_KEY` albo zapisuje go poleceniem `danaco-code access-key set` (token czytany ze standardowego wejścia lub z pliku `--file`).
3. Code CLI używa tokenu przy każdej sesji bez logowania i bez odnawiania.

Wykaz wydanych tokenów zwraca `GET /v1/auth/long-lived-tokens`, a unieważnienie wykonuje `DELETE /v1/auth/long-lived-tokens/<id>`. Produkt nie wprowadza żadnej drugiej zmiennej obok `DANACO_CODE_CLI_ACCESS_KEY`.

## 5. Źródła poświadczenia

Code CLI wybiera poświadczenie w stałej kolejności:

1. zmienna `DANACO_CODE_CLI_ACCESS_KEY`;
2. plik wskazany zmienną `DANACO_CODE_CLI_ACCESS_KEY_FILE`;
3. klucz dostępu zapisany poleceniem `danaco-code access-key set`;
4. logowanie zapisane poleceniem `danaco-code login`.

Zapis klucza zastępuje zapisane logowanie, a zapis logowania zastępuje zapisany klucz, więc magazyn zawiera w danej chwili jedno poświadczenie. Klucz dostępu jest jednowierszowym tokenem z drukowalnych znaków ASCII, bez spacji, o długości do 512 znaków. Komunikaty błędów nigdy nie zawierają klucza.

## 6. Magazyn poświadczeń

Poświadczenia trafiają do magazynu kluczy systemu: macOS Keychain, libsecret na Linuksie albo Windows. Gdy magazyn systemowy jest niedostępny, Code CLI zapisuje poświadczenia w pliku `credentials.enc` w katalogu konfiguracji użytkownika, zaszyfrowanym algorytmem AES-256-GCM z kluczem w pliku `credentials.enc.key` o prawach `0600`. Katalog konfiguracji wskazuje zmienna `DANACO_CODE_CLI_CODE_CONFIG_DIR`; bez niej obowiązuje katalog właściwy dla systemu (opis w `docs/installation.md`). Zmienna `DANACO_CODE_CLI_CRYPTO_KEYCHAIN_BACKEND` wybiera backend jawnie (`auto`, `file`, `macos`, `windows`, `libsecret`).

## 7. Odmowy dostępu

Odpowiedź interfejsu 401, 402 albo 403 na żądanie z kluczem dostępu nie jest ponawiana, bo ten sam klucz daje ten sam wynik. Komunikat wskazuje przyczynę: klucz nieznany albo unieważniony (401), wyczerpany limit (402) albo zablokowane konto (403), oraz polecenie naprawcze.

## 8. Kody błędów

| Kod | Znaczenie |
|---|---|
| `ERR_API_URL_MISSING` | Adres interfejsu danaco-code nie jest uzupełniony albo jest niepoprawny. |
| `ERR_API_UNREACHABLE` | Interfejs jest nieosiągalny. |
| `ERR_LOGIN_START_FAILED`, `ERR_LOGIN_FAILED` | Interfejs odrzucił rozpoczęcie albo odpytywanie logowania. |
| `ERR_LOGIN_EXPIRED` | Kod logowania albo sesja wygasły; wymagane ponowne `danaco-code login`. |
| `ERR_LOGIN_DENIED` | Użytkownik odrzucił logowanie w przeglądarce. |
| `ERR_ENGINE_NO_AUTH` | Użytkownik nie jest zalogowany. |
| `ACCESS_KEY_INVALID`, `ACCESS_KEY_FILE_UNREADABLE`, `ACCESS_KEY_FILE_EMPTY` | Klucz dostępu albo jego plik jest niepoprawny. |
| `ERR_TOKEN_NOT_FOUND` | Polecenie `setup-token --revoke` nie znalazło tokenu o podanym identyfikatorze. |

## 9. Testy

Testy logowania i żądania modelu działają przeciw tymczasowej lokalnej usłudze zgodnej z umową interfejsu (`tests/support/danaco-code-api.ts`): `tests/auth/*.test.ts` i `tests/api/integration.test.ts`. Sprawdzają logowanie urządzenia z oczekiwaniem, spowolnieniem, wygaśnięciem i odmową, odnawianie tokenu, żądanie modelu na adres `/v1/messages` z tokenem użytkownika oraz polecenia uruchomione jako osobny proces.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
