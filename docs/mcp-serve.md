<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/mcp-serve.md -->
<!-- Responsibility:   Documents mcp-serve.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Serwer MCP: polecenie danaco-code mcp serve
Odpowiedzialność: Dokument opisuje tryb serwera MCP Code CLI: uruchomienie, obsługiwane metody JSON-RPC, wersje protokołu, listę dozwolonych skutków ubocznych, środowisko serwera oraz kody błędów.
Zależności:       Moduły src/programs/serve.ts, src/programs/serve-runtime.ts i src/programs/cli.ts.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Serwer MCP: polecenie `danaco-code mcp serve`

Dokument opisuje tryb serwera MCP, w którym Code CLI udostępnia swoje narzędzia wbudowane
zewnętrznym klientom MCP przez standardowe wejście i wyjście. Zarządzanie serwerami MCP, z którymi
Code CLI łączy się jako klient, opisuje dokument `mcp.md`.

## 1. Uruchomienie

Składnia: `danaco-code mcp serve [--allow <skutki>]`

Serwer czyta z wejścia standardowego ramki JSON-RPC 2.0 rozdzielane znakiem nowego wiersza i zapisuje
odpowiedzi na wyjściu standardowym, po jednej w wierszu. Wyjście standardowe niesie wyłącznie ramki
protokołu; podsumowanie pracy trafia na wyjście błędów. Każdy niepusty wiersz jest obsługiwany
współbieżnie. Serwer kończy pracę po zamknięciu wejścia albo po sygnale `SIGINT` lub `SIGTERM`; po
zamknięciu wejścia czeka na zakończenie trwających żądań, a następnie wypisuje na wyjściu błędów
wiersz `mcp serve: input closed after <N> message(s).`.

Przykłady:

```
danaco-code mcp serve
danaco-code mcp serve --allow read,write
danaco-code mcp serve --allow none
```

Przykład konfiguracji klienta MCP uruchamiającego serwer jako proces potomny:

```
{
  "mcpServers": {
    "danaco-code": { "command": "danaco-code", "args": ["mcp", "serve"] }
  }
}
```

Przykład sesji (wiersze wejścia):

```
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"<wersja protokołu>"}}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"<nazwa narzędzia z tools/list>","arguments":{}}}
```

## 2. Obsługiwane metody

| Metoda | Zachowanie |
|---|---|
| `initialize` | uzgodnienie wersji protokołu; odpowiedź zawiera `capabilities` (`tools` z `listChanged: false`) i `serverInfo` z nazwą `danaco-code` oraz wersją produktu |
| `ping` | pusta odpowiedź `{}` |
| `tools/list` | wykaz narzędzi wbudowanych z nazwą, opisem, schematem wejścia i adnotacjami (`readOnlyHint` jest prawdziwe dla narzędzi o skutku `read`) |
| `tools/call` | wywołanie narzędzia z walidacją wejścia |
| `notifications/cancelled` | anulowanie trwającego żądania o wskazanym `requestId` |

Metody inne niż `initialize` i `ping` są przyjmowane dopiero po `initialize`. Obsługiwane są wiadomości
pojedyncze i tablice (batch); pusta tablica jest błędem.

Narzędzia natywne Code CLI zwykle zwracają potwierdzenie przyjęcia, a wynik nadchodzi osobnym
zdarzeniem. W trybie serwera wywołanie `tools/call` kończy się dopiero po doręczeniu wyniku; anulowanie
żądania kończy oczekiwanie wynikiem błędu. Wynik zawiera `content` z tekstem, `structuredContent`
(gdy narzędzie zwraca dane obiektowe) oraz `isError`.

## 3. Wersje protokołu

| Zmienna | Wartość domyślna | Znaczenie |
|---|---|---|
| `DANACO_CODE_CLI_PROGRAMS_PROTOCOL_VERSION` | wersja protokołu opublikowana 18 czerwca 2025 r. (zapis rok-miesiąc-dzień) | wersja protokołu zgłaszana, gdy klient żąda wersji nieobsługiwanej |

Serwer przyjmuje od klienta wersję opublikowaną 26 marca 2025 r. oraz wersję skonfigurowaną. Gdy klient żąda innej
wersji, odpowiedź `initialize` zawiera wersję skonfigurowaną.

## 4. Zgoda na skutki uboczne

Tryb serwera nie może zadawać pytań operatorowi, dlatego zgodę rozstrzyga lista dozwolonych skutków
ubocznych, sprawdzana przed każdym wywołaniem narzędzia.

| Skutek | Znaczenie |
|---|---|
| `read` | odczyt |
| `write` | zapis |
| `exec` | uruchamianie procesów |
| `network` | dostęp do sieci |
| `none` | brak dozwolonych skutków (wartość pojedyncza) |

Listę ustala opcja `--allow` (wartości oddzielone przecinkami), a przy jej braku zmienna
`DANACO_CODE_CLI_PROGRAMS_SERVE_ALLOW`. Domyślnie dozwolony jest wyłącznie odczyt (`read`). Opcja ma
pierwszeństwo przed zmienną.

Wywołanie narzędzia, którego skutek nie należy do listy, zwraca wynik z `isError: true` i tekstem
`permission: side effect "<skutek>" is not allowed in MCP server mode`. Środowisko serwera nie dopuszcza
żadnych skutków samodzielnie.

## 5. Środowisko serwera

- Rejestr narzędzi jest rejestrem narzędzi wbudowanych Code CLI.
- Serwer tworzy własny katalog sesji w katalogu tymczasowym systemu (przedrostek
  `danaco-mcp-serve-`) i usuwa go przy zakończeniu pracy. Sesje narzędzi natywnych są zamykane z
  powodem `mcp serve closed`.
- Katalogiem roboczym narzędzi jest katalog, w którym uruchomiono polecenie.
- Konfigurację odczytuje się z ustawień i zmiennych środowiska tak jak w zwykłej sesji.

## 6. Kody błędów

Błędy protokołu są zwracane w polu `error` odpowiedzi JSON-RPC.

| Kod | Znaczenie | Przykładowy komunikat |
|---|---|---|
| `-32700` | niepoprawny JSON w wierszu wejścia | `invalid JSON` |
| `-32600` | niepoprawne żądanie | `message is not a JSON-RPC 2.0 object`, `empty batch`, `request identifier must be a string or a number` |
| `-32601` | nieznana metoda | `method not found: <metoda>` |
| `-32602` | niepoprawne parametry | `tools/call requires a tool name`, `unknown tool: <nazwa>` |
| `-32002` | żądanie przed `initialize` | `server is not initialized` |

Błędy wykonania narzędzia i odmowa zgody nie są błędami protokołu: odpowiedź zawiera `result` z
`isError: true` i tekstem w postaci `<kod>: <opis>` z ewentualną podpowiedzią.

Kody wyjścia procesu: `0` — wejście zamknięte, praca zakończona; `1` — nie udało się zbudować rejestru
narzędzi, opcja `--allow` zawiera nieznany skutek (`mcp serve: unknown side effect "<nazwa>" in
--allow`, a przy zmiennej `in DANACO_CODE_CLI_PROGRAMS_SERVE_ALLOW`) albo środowisko serwera nie jest dołączone.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
