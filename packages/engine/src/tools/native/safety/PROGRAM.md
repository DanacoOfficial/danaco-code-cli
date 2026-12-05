<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/safety/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->
# Program Safety

| | |
|---|---|
| **Klucz programu** | `safety` |
| **Katalog** | `native/safety` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/safety/LICENSE` |
| **Rola** | wspólna warstwa bezpieczeństwa zmian (biblioteka dla programów `files`, `terminal`, `lsp`, `git`) oraz narzędzie `Undo` |
| **Obszar sesji** | `$DANACO_SESSION/native/safety/` (migawki, dziennik operacji, kosz, plany) |
| **Opis interfejsu biblioteki** | `native/safety/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `Undo` | parametr `undo` narzędzia `Edit` (`danaco_edit`); w MCP bez osobnego narzędzia | `last`, `operation`, `file`, `list`, `show` | `LICENSE` | zbudowane |

## Polecenia narzędzia `Undo`

Parametr wyboru: `action`; polecenie domyślne: `last`.

| Polecenie | Skutek | Parametry |
|---|---|---|
| `last` | cofa ostatnią operację sesji; operacje cofające i już cofnięte są pomijane, więc kolejne wywołania idą wstecz | `force`, `dry_run`, `plan_id` |
| `operation` | cofa operację o identyfikatorze `op-N`, także operację cofającą (ponowienie) | `operation_id` (wymagany), `force`, `dry_run`, `plan_id` |
| `file` | cofa wszystkie zmiany jednego pliku od wskazanego momentu | `file_path` (wymagany), `since` (`op-N` albo czas ISO 8601; domyślnie początek sesji), `force`, `dry_run`, `plan_id` |
| `list` | wykaz operacji od najnowszej | `file_path`, `limit` (domyślnie 20), `deleted` (tylko operacje z usunięciami) |
| `show` | szczegóły operacji z różnicą treści | `operation_id` (wymagany) |

Zasady wykonania:

- Cofnięcie jednego pliku przez przywrócenie treści albo wpisu z kosza wykonuje się od razu.
- Cofnięcie obejmujące więcej niż jeden plik albo usuwające plik (cofnięcie utworzenia) jest dwukrokowe: pierwsze wywołanie zwraca podgląd z identyfikatorem `plan-N`, drugie wykonuje go parametrem `plan_id`. Plan jest jednorazowy, ważny 900 s (`DANACO_TOOLS_SAFETY_PLAN_TTL_S`) i traci ważność po zmianie któregokolwiek pliku.
- Plik zmieniony po operacji (przez późniejszą operację albo poza dziennikiem) daje `ERR conflict` z nazwą późniejszej operacji; `force=true` cofa mimo konfliktu, a nadpisana treść trafia do migawki.
- Każde cofnięcie jest nową operacją dziennika (`op-N`, pole `undoes`) i samo daje się cofnąć.
- Ścieżki przechodzą przez strażnicę ścieżek rdzenia; zgoda Code CLI jest pobierana przed zmianą plików.

- Polecenia `list` i `show` są sterujące (`control`): startują od razu, poza kolejką i limitami równoległości.
- Katalog usunięty do kosza nie wraca na zajętą ścieżkę (`ERR conflict`); bieżący katalog usuwa się narzędziem `Delete` (trafia do kosza sesji), po czym `Undo` przywraca katalog poprzedni. Operacja zapisuje jedną zmianę na ścieżkę, więc zastąpienie zajętego katalogu wymaga dwóch operacji.

## Zgodność z MCP

W MCP cofanie jest parametrem `undo` narzędzia `danaco_edit` (identyfikator z wyniku jednej edycji, jeden plik). Każda funkcja tego parametru ma odpowiednik:

| MCP | Narzędzie natywne |
|---|---|
| `undo=<identyfikator>` przywraca treść pliku sprzed jednej edycji | `Undo action=operation operation_id=op-N` |
| brak cofania operacji wieloplikowych, usunięć i poleceń terminala | `last`, `operation`, `file` obejmują `Write`, `Edit`, `NotebookEdit`, `Delete`, zamianę masową, `CodeRename` i polecenia terminala objęte obserwacją |
| brak wykazu operacji | `list`, `show` |
| brak wykrywania konfliktu | `ERR conflict` z nazwą późniejszej operacji, `force`, podgląd `dry_run` z `plan_id` |

Pomiar względem MCP nie ma odpowiednika (osobne narzędzie nie istnieje). Czasy własne biblioteki na pliku TypeScript o 10 000 wierszy (2000 funkcji): `scanRegions` 9,4 ms (przed poprawkami granic 9,0 ms), `outline` 11,3 ms (przed 10,3 ms). Strażnica poleceń na zestawie 10 typowych poleceń: `inspectCommand` 7,6 µs na polecenie (dopasowanie wzorców przed zmianą 4,6 µs), `inspectWaiting` 4,3 µs, sam rozbiór `analyzeCommand` 3,0 µs, obie strażnice na jednym rozbiorze (`inspectAnalysis` i `waitingOf`) 4,6 µs.

## Strażnica poleceń terminala

Biblioteka udostępnia programom przyjmującym wiersz poleceń (`terminal`, `cron`, `programs`, `verify`, `vm`) rozbiór składni poleceń bash i PowerShell oraz trzy strażnice: poleceń niszczących (`inspectCommand`), poleceń czekających (`inspectWaiting`, `denyWaiting`) i nadpisań inną drogą (`guardOverwrites`). Opis reguł, wykaz obsługiwanej składni i granice: `native/safety/README.md`, sekcja 10. Testy: tablice `safety/tests/waiting.test.ts` (289 poleceń) i `safety/tests/commands.test.ts` (231 poleceń) oraz `safety/tests/overwrite.test.ts`.

## Zastosowanie wymagań wspólnych

| Wymaganie | Realizacja |
|---|---|
| zawsze w tle, bez oczekiwania | narzędzie działa wyłącznie przez `Executor.submit`; brak parametru oczekiwania |
| tani wynik | wynik cofnięcia: jeden wiersz nagłówka i jeden wiersz na plik; pełna różnica wyłącznie w poleceniu `show` |
| zapis wyłącznie w katalogu sesji | migawki, kosz, dziennik i plany w `$DANACO_SESSION/native/safety/` |
| dwa kroki | podgląd z planem dla cofnięć wieloplikowych i usuwających |
| wszystko albo nic | cofnięcie jest transakcją; błąd w trakcie przywraca stan sprzed cofnięcia |

## Moduły

| Moduł | Rola |
|---|---|
| `store.ts` | magazyn operacji: transakcja wieloplikowa, migawki, dziennik, kosz sesji, obserwacja poleceń zewnętrznych, cofanie |
| `plans.ts` | magazyn planów dwukrokowych |
| `structure.ts` | granice elementów strukturalnych (kod, JSON, YAML, TOML, Markdown) |
| `impact.ts` | analiza wpływu, alarm zakresu zapisu agenta |
| `match.ts` | dopasowanie odporne i zachowanie stylu pliku |
| `syntax.ts` | strefy kodu, komentarzy i napisów; zamiana świadoma składni |
| `verify.ts` | kontrola składni i porównanie diagnostyki |
| `change.ts` | pełny przebieg zmiany: analiza, transakcja, kontrola, wycofanie |
| `completeness.ts` | wykaz pozostawionych odwołań |
| `../core/cmdline.ts` | (plik rdzenia, eksport bez zmian przez `safety/index.ts`) rozbiór składni wiersza poleceń bash i PowerShell: słowa, cytowanie, operatory, przekierowania, dokumenty wbudowane, pętle |
| `../core/invocation.ts` | (plik rdzenia) ustalenie nazw programów: przypisania, słowa poprzedzające, interpretery, polecenia zagnieżdżone, kod wbudowany |
| `commands.ts` | reguły poleceń o skutku edycji, nadpisania albo usuwania (`inspectCommand`) |
| `../core/waitrules.ts` | (plik rdzenia, wspólny dla wszystkich programów uruchamiających polecenia) reguły poleceń czekających i o nazwie programu nieustalonej statycznie (`inspectWaiting`, `denyWaiting`) |
| `overwrite.ts` | pliki nadpisywane inną drogą (`cp`, `mv`, `patch` …): migawka, odmowa, podgląd w dwóch krokach (`planOverwrites`, `guardOverwrites`) |
| `text.ts` | wiersze, końce wierszy, wcięcia, różnica unified, skróty |
| `undo.ts` | narzędzie `Undo` |

## Zmienne środowiska

| Zmienna | Znaczenie | Domyślnie |
|---|---|---|
| `DANACO_TOOLS_SAFETY_PLAN_TTL_S` | ważność planu dwukrokowego w sekundach | 900 |
| `DANACO_CODE_CLI_TOOLS_SAFETY_OBSERVE_MAX_FILES` | najwyższa liczba plików w migawce obserwacji polecenia | 2000 |
| `DANACO_CODE_CLI_TOOLS_SAFETY_OBSERVE_MAX_BYTES` | najwyższy łączny rozmiar migawek obserwacji w bajtach | 67108864 |
| `DANACO_TOOLS_SAFETY_OVERWRITE_MAX_FILES` | najwyższa liczba istniejących plików nadpisywanych albo usuwanych poleceniem terminala bez podglądu w dwóch krokach | 20 |

## Testy

`cd native && bun test safety` (katalog sesji w `$TMPDIR`), pokrycie: `bun test safety --coverage`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
