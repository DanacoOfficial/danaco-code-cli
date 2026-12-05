<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/files/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->
# Program Files

| | |
|---|---|
| **Klucz programu** | `files` |
| **Katalog** | `native/files` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/files/LICENSE` |
| **Rola** | odczyt plików i wyszukiwanie: treść tekstu, obrazu, PDF i notebooka, lista plików, przeszukiwanie treści, metadane ścieżek |
| **Obszar sesji** | `$DANACO_SESSION/native/files/` (stan odczytów `read-state.json`, pełna treść odczytu wielu celów `read-work-N.txt`, obrazy stron PDF `pdf-work-N-pK.png`); proces usługowy `files-python-check` (stan w `$DANACO_SESSION/native/services/`) |
| **Podkatalogi programu** | `write` (`Write`, `Edit`, `NotebookEdit`) i `delete` (`Delete`) — manifesty szczegółowe i pliki licencji w tych katalogach |
| **Opis parametrów i ulepszeń** | `native/files/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `Read` | `Read` (`danaco_read`) | — | `LICENSE` | zbudowane |
| `SearchFile` | `SearchFile` (`danaco_glob`) | — | `LICENSE` | zbudowane |
| `SearchContent` | `SearchContent` (`danaco_grep`) | — | `LICENSE` | zbudowane |
| `Stat` | `Stat` | — | `LICENSE` | zbudowane |
| `Write` | `Write` (`danaco_write`) | — | `write/LICENSE` | zbudowane |
| `Edit` | `Edit` (`danaco_edit`) | `edit`, `plan`, `apply` | `write/LICENSE` | zbudowane |
| `NotebookEdit` | `NotebookEdit` (`danaco_notebook_edit`) | `read`, `replace`, `insert`, `delete`, `move`, `copy`, `clear_outputs`, `normalize`, `export`, `ops`, `apply` | `write/LICENSE` | zbudowane |
| `Delete` | brak (nowe; zastępuje `rm` w `Bash` i `Remove-Item` w `PowerShell`) | `plan`, `apply`, `restore`, `list` | `delete/LICENSE` | zbudowane |

Tabela obejmuje cały program. Parametry, polecenia i odstępstwa narzędzi podkatalogów opisują manifesty szczegółowe `write/PROGRAM.md` i `delete/PROGRAM.md`.

## Interfejsy między programami

Łączy je `native/index.ts` (adaptery w `native/services.ts`).

| Interfejs | Kierunek | Zakres |
|---|---|---|
| `reads` | udostępniany (`filesApi.seen`, `filesApi.note` z `api.ts`) | stan odczytów narzędzia `Read` dla wymogu odczytu przed zmianą w `Write`, `Edit`, `NotebookEdit` |
| `files` | udostępniany (`filesApi.list`) | wykaz plików projektu dla `CodeProfile` |
| `lsp` | pobierany przez `write` | diagnostyka serwera języka przed zapisem i po zapisie |

Narzędzia tego katalogu nie mają poleceń: każde wykonuje jedną operację, a jej wariant wybierają parametry (selektor zakresu w `Read`, `output_mode` w `SearchContent`, `view` w `SearchFile`, `columns` w `Stat`).

## Zmiany nazw i parametrów względem MCP

| Element MCP | Postać natywna | Powód |
|---|---|---|
| parametr `save_to` (`Read`, `SearchFile`, `SearchContent`) | usunięty | pełny wynik zapisuje rdzeń w `$DANACO_SESSION/native/results/work-N.txt` |
| parametr `max_chars` narzędzia `Read` (domyślnie 10000) | wspólny `max_chars` rdzenia (domyślnie 1000) | jeden limit znaków dla wszystkich narzędzi |
| `format`: `text`, `json`, `markdown`, `compact` | `text`, `json` | dane strukturalne są zawsze w `ToolResult.data` |
| wiersz `@ etag=…` w `Read` | wiersz `@ sha256=…` (12 znaków) | jeden identyfikator dla `unchanged_since`, `known`, `diff_since` i `expect_sha256` narzędzia `Edit` |
| `path_style` domyślnie `absolute` (`SearchFile`) | domyślnie `factored` | wspólny katalog wypisany raz |
| `respect_gitignore` domyślnie `false` (`SearchFile`) | domyślnie `true` w repozytorium git | pliki ignorowane nie zajmują wyniku |
| `adaptive` domyślnie `false` (`SearchContent`) | bez wartości: liczniki przed treścią, gdy treść przekracza limit znaków | wynik rozstrzygający mieści się w limicie |
| `fields` z dowolnym `format` | `fields` włącza postać `json` | wybór pól dotyczy danych strukturalnych |
| obraz ponad limit skalowany programem zewnętrznym (`Read`) | sam opis z wymiarami (PNG, GIF, BMP, JPEG, WebP) | brak gwarantowanego programu skalującego; pełny plik pozostaje pod ścieżką |
| `exclude` bez negacji | wzorzec z `!` przywraca wpis (składnia gitignore) | zgodność ze składnią opisaną w parametrze |

## Ustawienia Operatora

Zmienne `DANACO_TOOLS_FILES_<NAZWA>`; wykaz z wartościami domyślnymi zawiera `native/files/README.md`, sekcja „Ustawienia Operatora”.

## Zgodność z MCP po przeglądzie

Każdy parametr MCP narzędzi `Read`, `SearchFile`, `SearchContent` i `Stat` z `native/docs/parity.md` ma odpowiednik w schemacie natywnym; jedyne usunięcia to `save_to` oraz własny `max_chars` narzędzia `Read` (tabela wyżej). Parametry dodane: `Read` — `section`, `key`, `cell`, `targets`; `SearchFile` — `patterns`, `query`; `SearchContent` — `patterns`, `scope`, `include_hidden`. Zmiany po przeglądzie i ograniczenia pozostawione świadomie opisuje `README.md`, sekcja 9.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
