<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/session/attach/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Program Session — załączniki sesji

| | |
|---|---|
| **Klucz programu** | `session` |
| **Katalog** | `native/session/attach` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/session/attach/LICENSE` |
| **Rola** | przyjęcie plików dowolnego formatu od Operatora przez okno rozmowy, opis pliku dla agenta, kopia do repozytorium przestrzeni roboczej |
| **Obszar sesji** | `$DANACO_SESSION/native/session/attach/` (`files/att-N/<nazwa>`, `records/att-N.json`) |
| **Opis szczegółowy** | `native/session/attach/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `SessionAttach` | — (nowe) | `add`, `list`, `show`, `remove`, `export` | `LICENSE` | zbudowane |

Parametr wyboru polecenia: `action` (domyślnie `list`). Parametr wspólny `max_chars` rdzenia.

## Polecenia narzędzia `SessionAttach`

| Polecenie | Rola | Działanie | Parametry |
|---|---|---|---|
| `add` | Operator | przyjmuje pliki ze ścieżek, z treści wklejonej i ze strumieni okna; wiele plików jednym wywołaniem | `paths`, `stream_ids`, `content_base64`, `name`, `note` |
| `list` | każdy | wykaz załączników: identyfikator, nazwa, typ, rozmiar, znaczniki | `include_removed` |
| `show` | każdy | pełny opis załącznika i ścieżka treści | `attachment_id` (wymagany) |
| `remove` | Operator | usunięcie do kosza sesji w dwóch krokach | `attachment_ids` (podgląd), `plan_id` (wykonanie) |
| `export` | każdy | kopia załącznika do repozytorium przestrzeni roboczej w dwóch krokach | `attachment_id`, `target`, `overwrite` (podgląd), `plan_id` (wykonanie) |

## Ulepszenia względem MCP

Serwer MCP nie ma odpowiednika. Narzędzie daje: rozpoznanie typu po sygnaturach treści, wykrywanie duplikatów po skrócie SHA-256, skan sekretów przed pokazaniem treści agentowi, spis treści archiwów ZIP i TAR odczytany w procesie bez rozpakowania, oznaczenie plików wykonywalnych i zapis bez prawa wykonania, limity Operatora, kontrakt zdarzeń okna rozmowy.

## Zastosowanie wymagań wspólnych

| Wymaganie | Realizacja |
|---|---|
| zawsze w tle, bez oczekiwania | wyłącznie `Executor.submit`; żaden parametr nie czeka; `list` i `show` są poleceniami sterującymi |
| samoczynne doręczenie | wynik `add` jest zdarzeniem `result` o treści „Operator załączył plik …” |
| tani wynik | przy wielu plikach opis każdego pliku ma dwa wiersze, pełny opis daje `show`; `list` pokazuje 30 ostatnich pozycji |
| dwa kroki, migawki, kosz | `remove` i `export`: plan warstwy `native/safety`, transakcja z migawką, cofnięcie narzędziem `Undo` |
| sterowanie Operatora | zmienne `DANACO_CODE_CLI_TOOLS_SESSION_ATTACH_MAX_BYTES`, `_MAX_FILES`, `_MAX_TOTAL_BYTES`, `_MAX_BATCH`; brak parametru agenta, który je znosi |
| nagłówek i licencja | każdy plik kodu zaczyna się nagłówkiem Danaco Code; narzędzie obejmuje plik `LICENSE` tego katalogu |

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
