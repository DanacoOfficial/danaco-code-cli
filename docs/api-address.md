<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/api-address.md -->
<!-- Responsibility:   Documents api-address.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Adres interfejsu danaco-code
Odpowiedzialność: Dokument opisuje jedyny adres zewnętrzny produktu, ścieżki usług wyprowadzane z niego według umowy interfejsu, nadpisanie dla administratora i testów oraz stan „do dokończenia”.
Zależności:       Moduły src/api, src/auth, src/programs i src/update.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Adres interfejsu danaco-code

Code CLI działa na maszynie użytkownika w dowolnym kraju i nie zależy od żadnego serwera ani katalogu producenta. Zna dokładnie jeden adres zewnętrzny: adres bazowy interfejsu danaco-code. Wszystko inne pobiera przez ten interfejs.

## 1. Wartość produktu i nadpisanie

Adres jest wartością produktu zapisaną w stałej `PRODUCT_API_URL` w pliku `src/api/endpoint.ts`. Zmienna środowiska `DANACO_CODE_CLI_CODE_API_URL` nadpisuje tę wartość wyłącznie dla administratora i testów. Adres musi używać protokołu `https` albo `http`; końcowe ukośniki są pomijane. Konfiguracja i stan użytkownika nie zawierają adresu.

## 2. Ścieżki usług

Wszystkie ścieżki powstają z adresu bazowego według umowy interfejsu. Każde żądanie niesie nagłówek `Authorization: Bearer <token>` z tokenem użytkownika Danaco.

| Usługa | Ścieżka |
|---|---|
| rozpoczęcie logowania urządzenia | `POST /v1/auth/device` |
| odpytywanie o token | `POST /v1/auth/token` |
| odnowienie tokenu | `POST /v1/auth/refresh` |
| wylogowanie | `POST /v1/auth/logout` |
| dane użytkownika | `GET /v1/auth/me` |
| długotrwałe tokeny | `POST`, `GET /v1/auth/long-lived-tokens` i `DELETE /v1/auth/long-lived-tokens/<id>` |
| żądania modeli (Messages, strumieniowanie SSE) | `POST /v1/messages` |
| wykaz modeli | `GET /v1/models` |
| programy Danaco (MCP Streamable HTTP) | `/v1/code/mcp` |
| przekazywanie plików | `POST /v1/code/files/transfers`, `PUT /v1/code/files/transfers/<id>/input/<ścieżka>`, `GET /v1/code/files/transfers/<id>/results`, `GET /v1/code/files/transfers/<id>/results/<ścieżka>`, `DELETE /v1/code/files/transfers/<id>` |
| manifest komponentów | `GET /v1/code/components/manifest?target=<system-architektura>&version=<wersja>` |
| paczki komponentów | `GET /v1/code/components/packages/<id>` |
| manifest aktualizacji Code CLI | `GET /v1/updates/<kanał>/manifest.json` (szablon `DANACO_CODE_CLI_UPDATE_PATH`) |

Ścieżki `/v1/code/environments`, `/v1/code/sessions`, `/v1/code/runners`, `/v1/code/channels` i `/v1/code/marketplace` są zarezerwowane na kolejne etapy. Code CLI zna tylko ich stałe w pliku `src/api/endpoint.ts` i nie wykonuje pod nimi żadnych żądań.

## 3. Stan „do dokończenia”

Dopóki stała `PRODUCT_API_URL` jest pusta, a zmienna `DANACO_CODE_CLI_CODE_API_URL` nie jest ustawiona, Code CLI zgłasza komunikat „brak adresu interfejsu danaco-code (do dokończenia)”:

- polecenie `danaco-code login`, `setup-token` i sesja z żądaniem modelu kończą się tym komunikatem,
- wbudowane połączenie z programami Danaco przez MCP jest oznaczone jako nieudane z tym komunikatem, a sesja startuje bez programów Danaco,
- polecenie `danaco-code status` wypisuje ten komunikat w wierszu adresu.

Pobieranie komponentów używa tego samego adresu (`/v1/code/components/*`) i tego samego tokenu; osobną pozycją „do dokończenia” jest klucz publiczny podpisu komponentów (stała `COMPONENTS_PUBLIC_KEY` w pliku `src/components/distribution.ts`).

Test `tests/pending/pending.test.ts` wypisuje tę pozycję w każdym przebiegu testów jako test typu todo wraz z miejscem wpisu wartości (`src/api/endpoint.ts`, stała `PRODUCT_API_URL`) i nie blokuje pozostałych testów. Pozycja znika z wykazu, gdy wartość zostanie wpisana.

## 4. Test zgodności z umową

Test `tests/api/endpoint.test.ts` sprawdza wartość produktu, nadpisanie zmienną, normalizację adresu i każdą ścieżkę z umowy. Testy `tests/api/integration.test.ts` i `tests/programs/danaco-mcp.test.ts` używają tymczasowych lokalnych usług zgodnych z umową (`tests/support/danaco-code-api.ts`, `tests/programs/danaco-service.ts`).

## 5. Kontrola niezależności od środowiska

Test `tests/ci/host-literals.test.ts` odrzuca w katalogach `src`, `docs` i `scripts` każde wystąpienie ścieżki albo nazwy hosta środowiska, w którym Code CLI powstaje. Kontrola nie dopuszcza wyjątków. Dzięki niej położenie repozytorium jest wyłącznie miejscem pracy, a działanie Code CLI nie zależy od niego.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
