<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/lsp/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->
# Program Lsp

| | |
|---|---|
| **Klucz programu** | `lsp` |
| **Katalog** | `native/lsp` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/lsp/LICENSE` |
| **Rola** | nawigacja po kodzie: definicje, odwołania, diagnostyka, wyszukiwanie symboli; pula serwerów języka i indeks symboli sesji |
| **Obszar sesji** | `$DANACO_SESSION/native/lsp/index/` (indeks symboli każdego przeszukanego korzenia) |
| **Interfejs dla innych programów** | `native/lsp/api.ts` — `LspApi` pod nazwą usługi `lsp` (`references`, `rename`, `diagnostics`, `definitions`, `shutdown`) oraz `languageService(api)`: interfejs `LanguageService` dla `CodeRename` |
| **Procesy usługowe** | serwery języka przez `context.processes` rdzenia: `lsp-<program>-<skrót korzenia>`, stan i wyjście błędów w `$DANACO_SESSION/native/services/` |
| **Podkatalogi programu** | `native/lsp/code` (`CodeRename`, `CodeProfile`) — manifest szczegółowy i plik licencji w katalogu podprogramu |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `Lsp` | `Lsp` | `definition`, `references`, `hover`, `document_symbols`, `workspace_symbols`, `diagnostics`, `rename`, `implementations`, `type_definition`, `call_hierarchy`, `code_actions`, `servers` | `LICENSE` | zbudowane |
| `SearchCode` | `SearchCode` | — | `LICENSE` | zbudowane |
| `CodeRename` | brak (nowe) | `plan`, `apply` | `code/LICENSE` | zbudowane |
| `CodeProfile` | brak (nowe) | `show`, `refresh` | `code/LICENSE` | zbudowane |

Tabela obejmuje cały program. Polecenia i parametry narzędzi `CodeRename` i `CodeProfile` opisuje manifest szczegółowy `code/PROGRAM.md`.

## Interfejsy między programami

Łączy je `native/index.ts` (adaptery w `native/services.ts`).

| Interfejs | Kierunek | Zakres |
|---|---|---|
| `lsp` | udostępniany (`api` z `index.ts`) | `rename` i `diagnostics` dla `CodeRename` (odwołania z serwera języka, kontrola po zapisie); `diagnostics` dla `Write`, `Edit`, `NotebookEdit` (porównanie diagnostyki przed zapisem i po zapisie, limit 5 s); `references`, `definitions` |
| `files` | pobierany przez `code` | wykaz plików projektu dla `CodeProfile` |

Adapter zwraca `null` (zmiana nazwy) albo pusty wykaz (diagnostyka), gdy plik obsługuje wyłącznie analiza lokalna; narzędzie wywołujące stosuje wtedy własną analizę tekstową i kontrolę składni.

## Polecenia narzędzia `Lsp`

Parametr wyboru: `operation` (wyjątek zgodności z MCP; bez polecenia domyślnego). Parametry wspólne: `language`, `root`, `limit` (100), `timeout_s` (20), `verbosity`, `format`, `fields`, `max_chars`.

| Polecenie | Skutek | Parametry |
|---|---|---|
| `definition` | definicja symbolu pod pozycją | `file`, `line`, `column`, `symbol` |
| `references` | odwołania według pliku z rolą: definicja, import, użycie, test | `file`, `line`, `column`, `symbol`, `include_declaration` |
| `hover` | sygnatura i pierwsze zdanie dokumentacji | `file`, `line`, `column`, `symbol` |
| `document_symbols` | symbole pliku | `file` (wymagany) |
| `workspace_symbols` | symbole projektu po fragmencie nazwy | `query` (wymagany), `file` |
| `diagnostics` | diagnostyka jednego albo wielu plików według wagi | `file`, `files`, `changed`, `severity` |
| `rename` | plan zmiany nazwy z kontrolą kompletności, bez zapisu | `file`, `line`, `column`, `symbol`, `new_name` (wymagany) |
| `implementations` | implementacje interfejsu, typy pochodne | `file`, `line`, `column`, `symbol` |
| `type_definition` | definicja typu (wyłącznie serwer języka) | `file`, `line`, `column`, `symbol` |
| `call_hierarchy` | wołający i wołani | `file`, `line`, `column`, `symbol`, `direction` |
| `code_actions` | wykaz akcji kodu dla zakresu wierszy (wyłącznie serwer języka) | `file`, `line`, `column`, `symbol`, `end_line` |
| `servers` | stan puli i serwery dostępne na hoście; polecenie sterujące (`control`), poza kolejką | — |

## Zmiany względem MCP

| Element MCP | Stan natywny |
|---|---|
| `timeout_s` jako czas czekania agenta | limit pracy serwera języka wewnątrz zadania w tle; po limicie wynik z analizy lokalnej |
| `save_to` | brak odpowiednika: pełny wynik jest zawsze w `$DANACO_SESSION/native/results/work-N.txt`, a zapis poza katalogiem sesji jest zabroniony |
| `format` `markdown`, `compact` | brak odpowiednika: zostają `text` i `json` (zasada wspólna dla narzędzi natywnych, `native/docs/parity.md` 1.2); zwięzłość daje `verbosity=quiet` i `fields` |
| `column` domyślnie 1 | domyślnie pierwszy identyfikator wiersza; pozycja 1 wskazywała zwykle wcięcie albo słowo kluczowe |
| `query` wymagany w `SearchCode` | wymagany `query` albo `queries`; brak obu daje `ERR invalid_argument` |
| `language` z 7 wartościami | 12 wartości: dodane `java`, `csharp`, `php`, `kotlin`, `swift` (analiza lokalna) |
| diagnostyka bez serwera wyłącznie dla Pythona | kontrola składni warstwy `safety` dla wszystkich jej formatów |
| wiersz nagłówka i korzeń w każdym wyniku | bez nagłówka; korzeń równy katalogowi roboczemu pominięty, wewnątrz niego względny |
| serwer uruchamiany przez program | proces usługowy rdzenia z rejestrem sesji, limitem `SERVICE_MAX`, sprzątaniem w `Executor.shutdown()` i własnym `TMPDIR` usuwanym po zakończeniu procesu (w `TMPDIR` sesji, a gdy ten nie istnieje, w katalogu tymczasowym systemu) |

Pozostałe parametry i zachowania MCP narzędzi `Lsp` i `SearchCode` (`operation`, `file`, `line`, `query`, `language`, `root`, `include_declaration`, `limit`, `timeout_s`, `path`, `kind`, `match`, `glob`, `verbosity`, `fields`, `format`, pole `analysis`, pomijanie `.git`, `node_modules`, `__pycache__`, `venv`, podgląd wyszukiwań Operatora w `view`) mają odpowiednik o tej samej nazwie.

## Pomiar względem MCP

`bun bench/run.ts --only lsp-symbols,lsp-definition,search-code --repeat 15` (mediany, dwa przebiegi):

| Scenariusz | MCP ms | Natywne ms | Przyspieszenie | MCP znaki | Natywne znaki |
|---|---|---|---|---|---|
| `lsp-symbols` | 2,21–2,58 | 0,82–0,86 | 2,6–3,1× | 220 | 170 |
| `lsp-definition` | 1,95–1,99 | 0,67–0,83 | 2,3–3,0× | 108 | 108 (przed poprawką 189) |
| `search-code` | 15,46–15,70 | 6,30–6,58 | 2,4× | 2056 | 1159 |

`CodeRename` i `CodeProfile` nie mają odpowiedników MCP, więc nie mają scenariuszy porównawczych.

## Ustawienia Operatora

`DANACO_CODE_CLI_TOOLS_LSP_SERVERS`, `DANACO_CODE_CLI_TOOLS_LSP_COMMAND_<JĘZYK>`, `DANACO_CODE_CLI_TOOLS_LSP_INIT_<JĘZYK>`, `DANACO_CODE_CLI_TOOLS_LSP_RETRY_S`, `DANACO_CODE_CLI_TOOLS_LSP_IDLE_S`, `DANACO_CODE_CLI_TOOLS_LSP_MAX_SERVERS`, `DANACO_CODE_CLI_TOOLS_LSP_TIMEOUT_S`, `DANACO_CODE_CLI_TOOLS_LSP_TIMEOUT_MAX_S`, `DANACO_CODE_CLI_TOOLS_LSP_INDEX_MAX_FILES`, `DANACO_CODE_CLI_TOOLS_LSP_FILE_BYTES_MAX` — opis i wartości domyślne w `native/lsp/README.md`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
