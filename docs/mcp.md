<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/mcp.md -->
<!-- Responsibility:   Documents mcp.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Serwery MCP (src/programs)
Odpowiedzialność: Dokument opisuje połączenie Danaco Code CLI z serwerami MCP, transporty, rejestrację narzędzi i udostępniane zdolności protokołu.
Zależności:       Moduł src/programs.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Serwery MCP (src/programs)

Podsystem łączy Danaco Code CLI z serwerami MCP, rejestruje ich narzędzia pod nazwą `mcp__<serwer>__<narzędzie>` i udostępnia zdolności protokołu MCP. Warstwy są rozdzielone: transport (`McpTransport`) stanowi czysty kanał JSON-RPC jednego serwera, a klient (`McpClient`) koreluje identyfikatory, pilnuje limitów, rozsyła powiadomienia oraz obsługuje żądania serwera. Treść serwera jest danymi, a nie instrukcją: serwer nie uzyskuje cichego dostępu ani do użytkownika, ani do modelu.

Katalog kodu: `src/programs`.

## Transporty

Transport wybiera funkcja `buildTransport` na podstawie pola `kind` specyfikacji serwera.

- **stdio** — klient procesu potomnego (`stdio-client.ts`). Zachowuje zgodność w zakresie mapowania nazw, paginacji `tools/list` przez `nextCursor`, obsługi `tools/list_changed`, odporności na awarię serwera (`failures`) oraz odwzorowania `annotations.readOnlyHint` na `sideEffects: "read"`.
- **http oraz streamable-http** — moduł `transport-http.ts`. Kod HTTP odwzorowuje się na `TransportError` i nigdy na zgodę.
- **sse** — moduł `transport-sse.ts`, z parserem strumienia oraz ponownym łączeniem z limitem.
- **ws** — moduł `transport-ws.ts` oparty na protokole WebSocket.
- **sse-ide oraz ws-ide** — moduł `transport-ide.ts`, warianty przeznaczone do integracji ze środowiskiem IDE.
- **sdk** — moduł `transport-sdk.ts`, serwer działający w tym samym procesie przez `InProcessRegistry`, bez użycia sieci.
- **proxy** — moduł `proxy.ts`, abstrakcja łącznika bez zakodowanych na stałe adresów dostawcy; adres pochodzi ze zmiennej `DANACO_CODE_CLI_PROGRAMS_PROXY_URL` i opakowuje wewnętrzny transport http.

Całe wejście i wyjście sieciowe przechodzi przez `NetworkPort` dostarczony jako zależność (`fetch` oraz `WebSocket`), dzięki czemu testy nie zależą od działającego serwera.

## Konfiguracja serwerów

Dwa źródła specyfikacji scala funkcja `collectSpecs`:

1. Pojedynczy plik wskazany zmienną `DANACO_CODE_CLI_PROGRAMS_CONFIG` (sekcja `mcpServers`, wpisy stdio). Odczyt jest odporny: uszkodzony JSON trafia do `failures` pod kluczem ścieżki i nie zatrzymuje pozostałych wpisów, a brak pliku jest pomijany bez błędu.
2. Projektowy plik `.mcp.json` w katalogu roboczym (`config-discovery.ts`), o nazwie wskazanej zmienną `DANACO_CODE_CLI_PROGRAMS_PROJECT_CONFIG_NAME` (domyślnie `.mcp.json`). Uszkodzony plik zapisuje błąd i ładuje pozostałą część.

Serwery pochodzące z pluginów dołączają jako `pluginServers`, co łączy się z opisem w `docs/plugins.md`.

## Zakresy i zatwierdzanie serwerów projektu

Zakresy user, project oraz local (`scopes.ts`) rozstrzygają, które serwery są włączone:

- `DANACO_CODE_CLI_PROGRAMS_ENABLED_JSON_SERVERS` oraz `DANACO_CODE_CLI_PROGRAMS_DISABLED_JSON_SERVERS` to listy włączeń i wyłączeń serwerów z plików projektu.
- `DANACO_CODE_CLI_PROGRAMS_ENABLE_ALL_PROJECT` wyraża zgodę hurtową na serwery projektu.
- Serwer projektu bez zatwierdzenia pozostaje w stanie `pending` i nie ładuje się bez zgody; magazyn zgód wskazuje zmienna `DANACO_CODE_CLI_PROGRAMS_APPROVALS_STORE`.

## Polityka serwerów

Moduł `policy.ts` rozstrzyga przy wątpliwości na niekorzyść serwera:

- `DANACO_CODE_CLI_PROGRAMS_DENIED_SERVERS` to lista zabroniona, która ma pierwszeństwo przed każdą inną regułą.
- `DANACO_CODE_CLI_PROGRAMS_ALLOWED_SERVERS`, gdy jest niepusta, powoduje zablokowanie serwera spoza listy.
- Serwer projektu bez zatwierdzenia pozostaje w stanie `pending`.

## Zdolności protokołu

Zdolności wywołują wyłącznie `McpClient.request`, a żądania serwera (`elicitation`, `sampling`, `roots`) przechodzą przez `handleServerRequest`.

- **Zasoby** — moduł `resources.ts` wraz z narzędziami `ListMcpResources`, `ReadMcpResource` oraz `ReadMcpResourceDir`. Operacja `resources/read` sięga wyłącznie nazwanego serwera, a nie plików lokalnych. Zasoby są udostępniane dla serwerów sieciowych oraz sdk. Status częściowy: serwery stdio nie tworzą `McpClient`.
- **Prompty** — moduł `prompts.ts` wraz z operacjami `prompts/list`, `prompts/get` oraz `list_changed`. Polecenia promptów są zbierane na liście `promptCommands`. Status częściowy: wpięcie w rejestr poleceń rozpoczynających się od ukośnika należy do warstwy komend oraz usługi.
- **Elicitation** — moduł `elicitation.ts`; serwer prosi o dane użytkownika. Żądanie przechodzi przez `ServerRequestConsent` z domyślną odmową (`{ action: "decline" }`), a nie przez błąd „method not found”. Rzeczywisty kanał pytania dostarcza integrator.
- **Sampling** — moduł `sampling.ts`; serwer prosi o uzupełnienie od modelu. Operacja wymaga zgody oraz respektuje limit `maxTokens`, a domyślna odmowa zwraca błąd `-32001`. Rzeczywisty kanał modelu dostarcza integrator.
- **Roots** — moduł `roots.ts`; operacja `roots/list` zwraca katalogi z zakresu (`scopedRoots([cwd])`) i pomija katalogi spoza zakresu.

Rejestracja zdolności `elicitation` oraz `sampling` następuje przed operacją `initialize`, aby obsługa była gotowa w momencie, gdy serwer odezwie się bezpośrednio po `notifications/initialized`.

## Limity i limity czasu

Moduł `limits.ts` buduje `TransportLimits`:

- `DANACO_CODE_CLI_PROGRAMS_CONNECT_TIMEOUT_MS` — limit połączenia (domyślnie `30000`).
- `DANACO_CODE_CLI_PROGRAMS_CALL_TIMEOUT_MS` — limit wywołania. Przy braku wartości dodatniej obowiązuje skończony domyślny limit `60000 ms` (odpowiednik `MCP_TOOL_TIMEOUT`), aby milczący serwer nie zawiesił wywołania ani łączenia bez końca.
- `DANACO_CODE_CLI_PROGRAMS_MAX_OUTPUT_TOKENS` — górny rozmiar wyniku (odpowiednik `MAX_MCP_OUTPUT_TOKENS`); wynik przekraczający limit zwraca błąd `too_large`.

## Zarządzanie z poziomu CLI

Moduł `cli.ts` (`runMcpCommand`) obsługuje podkomendę `mcp <sub>`, wpiętą w `src/cli.ts`:

- `mcp add` oraz `mcp add-json` dodają serwer.
- `mcp remove` usuwa serwer.
- `mcp list` oraz `mcp get` wypisują serwery oraz szczegóły wybranego serwera.
- `mcp reset-project-choices` kasuje zapamiętane zatwierdzenia serwerów projektu.
- `mcp serve` uruchamia serwer MCP po standardowym wejściu i wyjściu nad rejestrem narzędzi wbudowanych Code CLI (`runMcpCommandAsync`, pętla `serveLines`, środowisko z modułu `serve-runtime.ts`). Standardowe wyjście niesie wyłącznie ramki protokołu rozdzielone znakiem nowego wiersza, a podsumowanie trafia na wyjście błędów. Narzędzia natywne odpowiadają dopiero po doręczeniu wyniku. Serwer sprawdza zgodę na skutek uboczny przed każdym wywołaniem: domyślnie dopuszczony jest wyłącznie odczyt (`read`), lista pochodzi ze zmiennej `DANACO_CODE_CLI_PROGRAMS_SERVE_ALLOW` (wartości `read`, `write`, `exec`, `network`, oddzielone przecinkami; `none` wyłącza wszystkie skutki), a flaga `--allow` ma pierwszeństwo przed zmienną. Wywołanie narzędzia ze skutkiem spoza listy kończy się wynikiem z `isError`, a pytanie do operatora nie jest możliwe.

## Polecenie `/mcp`

Funkcja `describeMcpServer` (`resources.ts`) prezentuje każdy serwer, jego stan oraz nazwy narzędzi. Migawka sesji (`slash.ts`) pobiera listę z `programs.servers` (serwery połączone oraz nieudane), a nie wyłącznie z `programs.failures`.

## OAuth do serwerów MCP

Moduł `oauth.ts` realizuje logowanie OAuth: kod autoryzacji z PKCE przez port zwrotny, wymianę oraz odświeżanie tokenu, magazyn w pliku z prawami `0600`, a także redakcję sekretów w logach i podglądzie. Odpowiednie klucze to `DANACO_CODE_CLI_PROGRAMS_OAUTH_CALLBACK_PORT`, `DANACO_CODE_CLI_PROGRAMS_OAUTH_CLIENT_METADATA_URL`, `DANACO_CODE_CLI_PROGRAMS_OAUTH_CLIENT_SECRET` oraz `DANACO_CODE_CLI_PROGRAMS_OAUTH_TOKEN_STORE`.

Status częściowy: moduł jest kompletny i objęty testami, lecz ścieżka łączenia nie dołącza jeszcze nagłówka `Authorization: Bearer`. Wpięcie wymaga metadanych OAuth dla serwera oraz wyzwolenia autoryzacji; brak wpięcia nie daje żadnemu serwerowi cichego dostępu.

## Narzędzia modelu i rejestr łączników

Moduł `registry-tools.ts` operuje na danych połączeń:

- `ListConnectors`, `SuggestConnectors` — operacje na `programs.servers`.
- `SearchMcpRegistry` — status częściowy: zwraca pustą listę, ponieważ środowisko uruchomieniowe nie dysponuje adresem rejestru.
- `RefreshMcpTools` — ponowne pobranie wykazu narzędzi (`programs.refresh()`).
- `WaitForMcpServers` — oczekiwanie na odświeżenia (`programs.settled()`).

## Serwery wbudowane

Moduł `builtin-servers.ts` eksportuje deskryptory serwerów wbudowanych (`browser`, `chrome`) bez zakodowanej na stałe zależności od dostawcy; odpowiada za nie klucz `DANACO_CODE_CLI_PROGRAMS_BUILTIN_SERVERS`. Status częściowy: deskryptory są obecne i objęte testami, lecz ścieżka łączenia ich jeszcze nie rejestruje.

## Programy Danaco przez wbudowane połączenie MCP

Każda instalacja Code CLI zawiera wbudowane połączenie z serwerem MCP Danaco o nazwie `Danaco`. Dzięki niemu model ma dostęp do programów specjalistycznych Danaco bez wpisu w pliku `.mcp.json`, bez ręcznej konfiguracji i bez dostępu przez ssh. Połączenie powstaje przy starcie sesji, tak samo jak połączenia z serwerami z konfiguracji (`src/programs/danaco-mcp.ts`, `src/programs/connectors.ts`).

### Narzędzia widoczne dla modelu

Po połączeniu model widzi narzędzia serwera pod nazwami `mcp__Danaco__<narzędzie>`, zgodnie z kontraktem serwera. Kontrakt obejmuje wyszukiwanie programów (`SearchPrograms`), przegląd katalogu (`ProgramsCatalog`), kartę programu ze skillem (`ProgramsDescribe`), uruchamianie programów (`ProgramsRun`), narzędzia kategorii i podkategorii katalogu (`Programs<Kategoria>`, na przykład `ProgramsCode`) oraz narzędzia maszyn wirtualnych (`Vm*`). Dokładny wykaz zależy od interfejsu i od przydziału programów konta użytkownika.

### Adres

Punkt dostępu MCP nie ma własnej zmiennej: powstaje z adresu interfejsu danaco-code jako `<adres>/v1/code/mcp` (transport Streamable HTTP), a punkt przekazywania plików jako `<adres>/v1/code/files`. Adres opisuje dokument `docs/api-address.md`.

Wbudowane połączenie podlega polityce serwerów: nazwa `Danaco` na liście `DANACO_CODE_CLI_PROGRAMS_DENIED_SERVERS` wyłącza je, a niepusta lista `DANACO_CODE_CLI_PROGRAMS_ALLOWED_SERVERS` bez tej nazwy również. Wpis serwera o nazwie `Danaco` w konfiguracji ma pierwszeństwo przed połączeniem wbudowanym.

### Uwierzytelnienie

Połączenie używa tego samego poświadczenia użytkownika Danaco co żądania modeli: tokenu logowania (`danaco-code login`), klucza dostępu ze zmiennej `DANACO_CODE_CLI_ACCESS_KEY`, z pliku `DANACO_CODE_CLI_ACCESS_KEY_FILE` albo z magazynu (`danaco-code access-key set`). Użytkownik nie loguje się osobno do programów Danaco. Poświadczenie jest odczytywane przy każdym żądaniu, dzięki czemu token logowania jest odnawiany przed wygaśnięciem. Odpowiedź o kodzie 401 unieważnia poświadczenie i powoduje jedno ponowienie żądania, jeśli poświadczenie zmieniło wartość. Opis logowania zawiera dokument `docs/login.md`.

Brak poświadczenia kończy się komunikatem z poleceniem logowania, a połączenie z serwerem Danaco jest wtedy oznaczone jako nieudane. Odrzucenie poświadczenia jest zgłaszane z poleceniem `danaco-code status`. Żaden z tych stanów nie blokuje uruchomienia sesji.

### Pliki wejściowe i wyniki

Serwer MCP Danaco przyjmuje w narzędziu `ProgramsRun` wyłącznie ścieżki na własnym dysku. Code CLI uzupełnia to po stronie klienta: narzędzie `mcp__Danaco__ProgramsRun` przyjmuje ścieżki plików i katalogów oraz katalog wyników z maszyny użytkownika, a samo przekazuje pliki przez punkt przekazywania plików interfejsu:

1. otwarcie transferu (`POST /v1/code/files/transfers`) zwraca identyfikator oraz katalogi wejściowy i wynikowy po stronie interfejsu;
2. wysłanie każdego pliku wejściowego (`PUT /v1/code/files/transfers/<id>/input/<ścieżka>`); katalogi są wysyłane z zachowaniem struktury, a dowiązania symboliczne są pomijane;
3. wywołanie `ProgramsRun` z odpowiadającymi ścieżkami;
4. odczyt wykazu wyników (`GET /v1/code/files/transfers/<id>/results`) i pobranie każdego pliku (`GET /v1/code/files/transfers/<id>/results/<ścieżka>`) do katalogu wyników na maszynie użytkownika; ścieżka wychodząca poza ten katalog jest odrzucana;
5. zamknięcie transferu (`DELETE /v1/code/files/transfers/<id>`).

W odpowiedzi ścieżki serwera są zamieniane na ścieżki lokalne. Bez wskazanego katalogu wyników pliki trafiają do `program-results/<data-godzina>` w katalogu roboczym (katalog bazowy zmienia `DANACO_CODE_CLI_PROGRAMS_RESULTS_DIR`). Każde żądanie przekazywania plików niesie to samo poświadczenie co połączenie MCP. Narzędzie ma skutki uboczne typu `exec`, więc przekazanie plików użytkownika podlega bramce uprawnień. Przekazywanie plików obejmuje wyłącznie `ProgramsRun`; pozostałe narzędzia serwera, w tym `Vm*`, przyjmują ścieżki bez zmian.

### Narzędzia natywne Programs*

Narzędzia natywne grupy programów katalogu (`ProgramsRun`, `ProgramsCatalog`, `SearchPrograms` i pozostałe) obsługują wyłącznie katalog programów na maszynie użytkownika, który użytkownik wskazuje jawnie zmienną `DANACO_CODE_CLI_PROGRAMS_ROOT` (albo `DANACO_CATALOG`). Narzędzia są pokazywane modelowi tylko wtedy, gdy rejestr programów leży w tym katalogu; nie łączą się z żadnym zdalnym serwerem. W pozostałych przypadkach narzędzia natywne nie są rejestrowane, a model korzysta z programów Danaco przez połączenie MCP.

### Stan „do dokończenia”

Dopóki adres interfejsu danaco-code jest pusty, Code CLI zgłasza przy starcie komunikat „brak adresu interfejsu danaco-code (do dokończenia)”, a sesja startuje bez programów Danaco. Test `tests/pending/pending.test.ts` wypisuje tę pozycję w każdym przebiegu testów jako test typu todo wraz z miejscem wpisu wartości (`src/api/endpoint.ts`, stała `PRODUCT_API_URL`) i nie blokuje pozostałych testów.

### Test

Test `tests/programs/danaco-mcp.test.ts` uruchamia tymczasową lokalną usługę zgodną z umową interfejsu (`tests/programs/danaco-service.ts`), łączy się z poświadczeniem użytkownika, wypisuje narzędzia, uruchamia przykładowy program z plikiem wejściowym i odbiera plik wynikowy; sprawdza także odmowę przy złym poświadczeniu, komunikat przy braku poświadczenia i przy pustym adresie oraz odnawianie poświadczenia po odpowiedzi 401.

## Bezpieczeństwo

- Każde wywołanie ma skończony limit czasu, a wynik ma limit rozmiaru.
- Kod HTTP odwzorowuje się na błąd transportu, nigdy na zgodę.
- Elicitation oraz sampling przechodzą przez zgodę z domyślną odmową; serwer nie steruje ani użytkownikiem, ani modelem.
- Polityka serwerów oraz zatwierdzanie serwerów projektu rozstrzygają przy wątpliwości na niekorzyść serwera.
- Tokeny OAuth pozostają w magazynie z prawami `0600`, a sekrety są redagowane.

## Świadome pominięcie

Serwer MCP po stronie API (`mcp_toolset`, Managed Agents) nie stanowi funkcji klienta CLI i jest pominięty celowo, zgodnie z kontraktem.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
