<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Serwery MCP (src/programs)

Podsystem łączy Danaco Code CLI z serwerami MCP, rejestruje ich narzędzia pod nazwą
`mcp__<serwer>__<narzędzie>` i wystawia zdolności protokołu MCP. Warstwy są rozdzielone: transport
(`McpTransport`) to czysty kanał JSON-RPC jednego serwera, a klient (`McpClient`) koreluje
identyfikatory, pilnuje limitów, rozsyła powiadomienia i obsługuje żądania serwera. Treść serwera jest
danymi, nie instrukcją: serwer nie ma cichego dostępu do użytkownika ani do modelu.

Katalog kodu: `src/programs`.

## Transporty

Transport wybiera `buildTransport` po polu `kind` specyfikacji serwera.

- **stdio** — klient procesu potomnego (`stdio-client.ts`). Zachowane 1:1: mapowanie nazw,
  paginacja `tools/list` przez `nextCursor`, `tools/list_changed`, odporność na awarię serwera
  (`failures`), `annotations.readOnlyHint` → `sideEffects: "read"`.
- **http / streamable-http** — `transport-http.ts`. Kod HTTP mapuje się na `TransportError`
  (nigdy na zgodę).
- **sse** — `transport-sse.ts`, z parserem strumienia i ponownym łączeniem z limitem.
- **ws** — `transport-ws.ts` (WebSocket).
- **sse-ide / ws-ide** — `transport-ide.ts`, warianty do integracji z IDE.
- **sdk** — `transport-sdk.ts`, serwer w tym samym procesie przez `InProcessRegistry` (bez sieci).
- **proxy** — `proxy.ts`, abstrakcja łącznika bez twardych adresów dostawcy; adres z
  `DANACO_PROGRAMS_PROXY_URL`, opakowuje wewnętrzny transport http.

Całe I/O sieciowe przechodzi przez wstrzykiwany `NetworkPort` (`fetch` + `WebSocket`), dlatego testy
nie zależą od żywego serwera.

## Konfiguracja serwerów

Dwa źródła specyfikacji scalają się w `collectSpecs`:

1. **Pojedynczy plik** ze zmiennej `DANACO_PROGRAMS_CONFIG` (sekcja `mcpServers`, wpisy stdio). Odczyt
   jest odporny: uszkodzony JSON trafia do `failures` pod kluczem ścieżki i nie zatrzymuje reszty,
   brak pliku jest pomijany bez błędu.
2. **Projektowy `.mcp.json`** w katalogu roboczym (`config-discovery.ts`), nazwa z
   `DANACO_PROGRAMS_PROJECT_CONFIG_NAME` (domyślnie `.mcp.json`). Uszkodzony plik zapisuje błąd i
   ładuje resztę.

Serwery z pluginów dołączają jako `pluginServers` (spina się z `docs/plugins.md`).

## Zakresy i zatwierdzanie serwerów projektu

Zakresy user / project / local (`scopes.ts`) rozstrzygają, które serwery są włączone:

- `DANACO_PROGRAMS_ENABLED_JSON_SERVERS` / `DANACO_PROGRAMS_DISABLED_JSON_SERVERS` — listy włączeń i
  wyłączeń serwerów z plików projektu.
- `DANACO_PROGRAMS_ENABLE_ALL_PROJECT` — zgoda hurtowa na serwery projektu.
- Serwer projektu bez zatwierdzenia jest w stanie `pending` i nie ładuje się bez zgody (magazyn zgód:
  `DANACO_PROGRAMS_APPROVALS_STORE`).

## Polityka serwerów

`policy.ts` rozstrzyga przy wątpliwości na NIE:

- `DANACO_PROGRAMS_DENIED_SERVERS` — lista zabroniona wygrywa z każdą inną regułą.
- `DANACO_PROGRAMS_ALLOWED_SERVERS` — gdy niepusta, serwer spoza listy jest blokowany.
- Serwer projektu niezatwierdzony pozostaje `pending`.

## Zdolności protokołu

Zdolności wołają wyłącznie `McpClient.request`, a żądania serwera (`elicitation`, `sampling`, `roots`)
przechodzą przez `handleServerRequest`.

- **Zasoby** — `resources.ts`; narzędzia `ListMcpResources`, `ReadMcpResource`, `ReadMcpResourceDir`.
  `resources/read` sięga tylko nazwanego serwera, nie plików lokalnych. Zasoby wystawiane są dla
  serwerów sieciowych i sdk (status `partial`: serwery stdio nie tworzą `McpClient`).
- **Prompty** — `prompts.ts`; `prompts/list`, `prompts/get`, `list_changed`. Polecenia promptów są
  zbierane na `promptCommands` (status `partial`: wpięcie w rejestr poleceń `/` należy do warstwy
  komend/usługi).
- **Elicitation** — `elicitation.ts`; serwer prosi o dane użytkownika. Żądanie przechodzi przez
  `ServerRequestConsent`, domyślnie odmowa (`{ action: "decline" }`), a nie method-not-found. Realny
  port pytania wstrzykuje integrator.
- **Sampling** — `sampling.ts`; serwer prosi o uzupełnienie od modelu. Zgoda i limit `maxTokens`;
  domyślna odmowa zwraca błąd `-32001`. Realny kanał modelu wstrzykuje integrator.
- **Roots** — `roots.ts`; `roots/list` zwraca katalogi z zakresu (`scopedRoots([cwd])`), bez katalogów
  spoza zakresu.

Rejestracja `elicitation`/`sampling` następuje przed `initialize`, aby obsługa była gotowa, gdy serwer
odezwie się zaraz po `notifications/initialized`.

## Limity i timeouty

`limits.ts` buduje `TransportLimits`:

- `DANACO_PROGRAMS_CONNECT_TIMEOUT_MS` — limit połączenia (domyślnie `30000`).
- `DANACO_PROGRAMS_CALL_TIMEOUT_MS` — limit wywołania. Przy braku wartości dodatniej obowiązuje
  skończony domyślny limit `60000 ms` (odpowiednik `MCP_TOOL_TIMEOUT`), aby milczący serwer nie
  zawiesił wywołania ani łączenia bez końca.
- `DANACO_PROGRAMS_MAX_OUTPUT_TOKENS` — górny rozmiar wyniku (odpowiednik `MAX_MCP_OUTPUT_TOKENS`);
  wynik ponad limit daje błąd `too_large`.

## Zarządzanie z CLI

`cli.ts` (`runMcpCommand`) obsługuje podkomendę `mcp <sub>`, wpiętą w `src/cli.ts`:

- `mcp add` / `mcp add-json` — dodaje serwer.
- `mcp remove` — usuwa serwer.
- `mcp list` / `mcp get` — wypisuje serwery i szczegóły jednego.
- `mcp reset-project-choices` — kasuje zapamiętane zatwierdzenia serwerów projektu.
- `mcp serve` — tryb serwera po stronie klienta. Status `partial`: zwraca deskryptor stdio; pętla
  serwera i kształt wystawianych narzędzi nie są jeszcze wpięte.

## Polecenie `/mcp`

`describeMcpServer` (`resources.ts`) pokazuje każdy serwer, jego stan i nazwy narzędzi. Migawka sesji
(`slash.ts`) bierze listę z `programs.servers` (połączone i nieudane), nie tylko z `programs.failures`.

## OAuth do serwerów MCP

`oauth.ts` realizuje logowanie OAuth (kod autoryzacji z PKCE przez port zwrotny, wymiana i odświeżanie
tokenu, magazyn w pliku 0600, redakcja sekretów w logach i podglądzie). Klucze:
`DANACO_PROGRAMS_OAUTH_CALLBACK_PORT`, `DANACO_PROGRAMS_OAUTH_CLIENT_METADATA_URL`,
`DANACO_PROGRAMS_OAUTH_CLIENT_SECRET`, `DANACO_PROGRAMS_OAUTH_TOKEN_STORE`.

Status `partial`: moduł jest kompletny i testowany, lecz ścieżka łączenia nie wstrzykuje jeszcze
nagłówka `Authorization: Bearer`. Wpięcie wymaga metadanych OAuth na serwer oraz wyzwolenia
autoryzacji; brak wpięcia nie daje żadnemu serwerowi cichego dostępu.

## Narzędzia modelu i rejestr łączników

`registry-tools.ts` nad danymi połączeń:

- `ListConnectors`, `SuggestConnectors` — nad `programs.servers`.
- `SearchMcpRegistry` — status `partial`: zwraca pustą listę (runtime nie ma adresu rejestru).
- `RefreshMcpTools` — ponowne pobranie wykazu narzędzi (`programs.refresh()`).
- `WaitForMcpServers` — oczekiwanie na odświeżenia (`programs.settled()`).

## Serwery wbudowane

`builtin-servers.ts` eksportuje deskryptory serwerów wbudowanych (`browser`, `chrome`) bez twardej
zależności od dostawcy; klucz `DANACO_PROGRAMS_BUILTIN_SERVERS`. Status `partial`: deskryptory są
obecne i testowane, lecz ścieżka łączenia ich jeszcze nie rejestruje.

## Bezpieczeństwo

- Każde wywołanie ma skończony limit czasu, a wynik — limit rozmiaru.
- Kod HTTP mapuje się na błąd transportu, nigdy na zgodę.
- Elicitation i sampling przechodzą przez zgodę (domyślnie odmowa); serwer nie steruje użytkownikiem
  ani modelem.
- Polityka serwerów i zatwierdzanie serwerów projektu rozstrzygają przy wątpliwości na NIE.
- Tokeny OAuth w magazynie 0600, sekrety redagowane.

## Świadome pominięcie

Serwer MCP po stronie API (`mcp_toolset`, Managed Agents) nie jest funkcją klienta CLI i jest pominięty
celowo, zgodnie z kontraktem.
