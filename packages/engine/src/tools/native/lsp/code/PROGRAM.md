<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/lsp/code/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Program Lsp — podkatalog `code`

| | |
|---|---|
| **Klucz programu** | `lsp` |
| **Katalog** | `native/lsp/code` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/lsp/code/LICENSE` |
| **Warstwa** | `native/core` (wykonanie w tle, doręczenie, limit znaków), `native/safety` (plany, analiza wpływu, transakcja, kontrola po zapisie, kontrola kompletności) |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `CodeRename` | brak (nowe) | `plan`, `apply` | `LICENSE` | zbudowane |
| `CodeProfile` | brak (nowe) | `show`, `refresh` | `LICENSE` | zbudowane |

## Polecenia

| Narzędzie | Polecenie | Skutek | Parametry |
|---|---|---|---|
| `CodeRename` | `plan` (domyślne) | podgląd zmiany nazwy z identyfikatorem planu; niczego nie zapisuje | `file`*, `new_name`*, `symbol`, `line`, `column`, `root`, `scope`, `analysis`, `include_comments`, `include_strings`, `diff_lines`, `timeout_s` |
| `CodeRename` | `apply` | wykonuje plan jedną operacją z kontrolą po zapisie | `plan_id`*, `intended` |
| `CodeProfile` | `show` (domyślne) | profil z pamięci podręcznej sesji albo odczyt bieżący | `root`, `sections`, `limit`, `days` |
| `CodeProfile` | `refresh` | odczyt bieżący z pominięciem pamięci podręcznej | `root`, `sections`, `limit`, `days` |

Parametr wspólny rdzenia: `max_chars`.

## Ulepszenia względem MCP

MCP nie ma odpowiedników. Zmianę nazwy agent wykonuje tam serią wywołań `Lsp references` i `Edit` (bez atomowości i bez kontroli pozostałych odwołań), a orientację w repozytorium serią odczytów manifestów.

| Ulepszenie | Test |
|---|---|
| `CodeRename`: definicja, importy i użycia w wielu plikach jedną operacją dziennika, cofaną przez `Undo` | `zmiana semantyczna obejmuje definicję, importy i użycia jedną operacją po podglądzie` |
| `CodeRename`: plan jednorazowy, tracący ważność po zmianie plików | `wykonanie wymaga planu, plan jest jednorazowy i traci ważność po zmianie pliku` |
| `CodeRename`: alarm przed zapisem dla plików poza zakresem, kolizji nazw, innych definicji i zmian innych niż nazwa | cztery testy alarmu w `tests/rename.test.ts` |
| `CodeRename`: samoczynne wycofanie wszystkich plików przy nowym błędzie diagnostyki | `nowy błąd diagnostyki po zapisie wycofuje wszystkie pliki` |
| `CodeRename`: kontrola kompletności w podglądzie i w wyniku; zamiana świadoma składni bez serwera języka | `bez serwera języka zamienia cały identyfikator w kodzie i oznacza analizę tekstową` |
| `CodeProfile`: polecenia i punkty wejścia z pochodzeniem; pamięć podręczna sesji unieważniana rewizją, manifestami i czasem | `profil bez repozytorium…`, `pamięć podręczna sesji…` |
| `CodeRename` z rzeczywistym serwerem języka (`pyright-langserver`, `typescript-language-server`): plan i wykonanie | `native/lsp/tests/real.test.ts` |
| `CodeProfile`: ogniska zmian bez plików blokad, zmiany niezatwierdzone odczytywane przy każdym wywołaniu | `repozytorium git: rewizja, ogniska zmian bez plików blokad, bieżące zmiany niezatwierdzone…` |
| sterowanie Operatora: `DANACO_CODE_CLI_TOOLS_LSP_RENAME_*`, `DANACO_CODE_CLI_TOOLS_LSP_PROFILE_*` | `tryb semantic bez serwera…`, `limit plików Operatora…`, `interfejs programu files…` |

## Połączenia dla integratora

| Nazwa w `context.service` | Typ (eksport z `native/lsp/code/index.ts`) | Dostawca | Wymagalność |
|---|---|---|---|
| `lsp` | `LanguageService` (`rename`, opcjonalnie `diagnostics`) | program `lsp`: `languageService(api)` z `native/lsp/index.ts` | opcjonalny; bez niego `CodeRename` używa analizy tekstowej albo zgłasza `language_server_unavailable` |
| `files` | `ProjectFilesService` (`list`) | program `files` (`SearchFile`) | opcjonalny; bez niego `CodeProfile` używa `git ls-files` albo przejścia po katalogach |

- `native/lsp/index.ts` dołącza eksport `tools` z `native/lsp/code/index.ts`.
- `LanguageService.rename` przyjmuje i zwraca wiersze i kolumny liczone od 1 (kolumny w jednostkach UTF-16), ścieżki bezwzględne; `null` oznacza brak serwera dla pliku albo upływ limitu.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
