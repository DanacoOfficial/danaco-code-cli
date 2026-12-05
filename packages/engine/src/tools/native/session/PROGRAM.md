<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/session/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->
# Program Session

| | |
|---|---|
| **Klucz programu** | `session` |
| **Katalog** | `native/session` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/session/LICENSE` |
| **Rola** | pulpit sesji (`Status`) i raport z wykonanych prac (`Report`) |
| **Obszar sesji** | `$DANACO_SESSION/native/session/` (`status.json`, `report/items.jsonl`, `report/meta.json`, `report/report.<md|html|json>`) |
| **Podkatalogi programu** | `native/session/operator` (`SessionCost`, `SessionAudit`, `SessionPolicy`), `native/session/attach` (`SessionAttach`), `native/session/workspace` (`SessionWorkspace`), `native/session/checkpoint` (`SessionCheckpoint`), `native/session/rewind` (`SessionRewind`) — manifest szczegółowy i plik licencji w każdym z tych katalogów |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `Report` | `Report` (`danaco_report`) | `render`, `add`, `show`, `stats`, `config`, `activity`, `export` | `LICENSE` | zbudowane |
| `Status` | `Status` (`danaco_status`) | — | `LICENSE` | zbudowane |
| `SessionCost` | brak (nowe; rozszerza koszt z `AgentList` na całą sesję) | `summary`, `breakdown`, `budget`, `timeline`, `export` | `operator/LICENSE` | zbudowane |
| `SessionAudit` | brak (nowe; rozszerza `stats` i `activity` narzędzia `Report`) | `verify`, `extract`, `denials`, `anomalies`, `stats`, `anchor`, `export` | `operator/LICENSE` | zbudowane |
| `SessionPolicy` | brak (nowe) | `check`, `batch`, `paths`, `rules` | `operator/LICENSE` | zbudowane |
| `SessionAttach` | brak (nowe) | `add`, `list`, `show`, `remove`, `export` | `attach/LICENSE` | zbudowane |
| `SessionWorkspace` | brak (nowe) | `add`, `remove`, `list`, `status`, `set`, `resolve`, `search`, `diff`, `checkpoint` | `workspace/LICENSE` | zbudowane |
| `SessionCheckpoint` | brak (nowe) | `create`, `list`, `show`, `diff`, `restore`, `pin`, `label`, `remove`, `settings` | `checkpoint/LICENSE` | zbudowane |
| `SessionRewind` | brak (nowe) | `retry`, `change`, `list`, `compare`, `adopt`, `preview` | `rewind/LICENSE` | zbudowane |

Tabela obejmuje cały program. Polecenia i parametry narzędzi `SessionCost`, `SessionAudit` i `SessionPolicy` opisuje manifest szczegółowy `operator/PROGRAM.md`; narzędzia `SessionAttach`, `SessionWorkspace`, `SessionCheckpoint` i `SessionRewind` opisują manifesty `attach/PROGRAM.md`, `workspace/PROGRAM.md`, `checkpoint/PROGRAM.md` i `rewind/PROGRAM.md`.

## Interfejsy między programami

Łączy je `native/index.ts` (adaptery w `native/services.ts`).

| Interfejs | Kierunek | Zakres |
|---|---|---|
| `cost` | udostępniany (`sessionBudget` z `operator/index.ts`) | sekcja `budget` narzędzia `Status` |
| `tasks`, `agents`, `verify`, `git` | pobierane | sekcje `tasks` i `agents` pulpitu; dowody i rewizje raportu |
| `tools` | pobierany przez `operator` | skutek uboczny i naruszenia schematu z rejestru narzędzi dla `SessionPolicy` |
| `usage`, `hooks`, `permissions` | pobierane przez `operator`, dostarcza Code CLI | księga zużycia modeli, podgląd reguł hooków, podgląd bramki uprawnień; bez nich narzędzia podają ocenę częściową |

## Polecenia narzędzia `Report`

Parametr wyboru: `action`; polecenie domyślne: `render` (w MCP parametr był wymagany).

| Polecenie | Skutek | Parametry własne |
|---|---|---|
| `render` | składa raport, zapisuje `report.md` (zakres inny niż `session`: `report-<zakres>.md`) i zwraca liczniki niepustych sekcji z etagiem, plik (`$DANACO_SESSION/native/session/report/…`) i 5 ostatnich pozycji do 110 znaków | `items`, `title`, `summary`, `unchanged_since` |
| `add` | dopisuje wpisy ręczne, tytuł i streszczenie; wpis powtórzony jest pomijany | `items`, `title`, `summary` |
| `show` | wpisy ręczne zakresu z numerami | — |
| `stats` | liczniki zdarzeń (w tym `exited`: kod wyjścia różny od zera) oraz na narzędzie: wywołania, czas, znaki pełne i — przy różnicy — doręczone, wyniki ucięte, błędy (pomiary rdzenia); domyślnie 5 narzędzi | — |
| `config` | zmienne `DANACO_TOOLS_SESSION_*` ustawione przez Operatora (`verbosity=verbose`: wszystkie) | — |
| `activity` | zdarzenia dziennika od najnowszego | `statuses`, `tools`, `limit`, `cursor` |
| `export` | zapisuje raport jako `md`, `html` albo `json` w katalogu sesji; kopia poza sesją wyłącznie w katalogu Operatora i po zgodzie bramki uprawnień | `items`, `title`, `summary`, `export_format` |

Parametry wspólne poleceń: `scope` (`session`, `today`, `all`), `since`, `verbosity`, `format` (`text`, `json`), `fields`, `max_chars` (rdzeń).

Polecenia `show`, `stats`, `config` i `activity` mają znacznik `control` rdzenia: startują od razu, poza kolejką i limitami równoległości. Polecenia `stats` i `activity` nie liczą własnego, trwającego wywołania.

Ścieżki plików w katalogu sesji mają w tekście wyniku zapis `$DANACO_SESSION/…`; postać bezwzględną daje `verbosity=verbose` oraz pola danych (`report_file`, `export.path`, `results.dir`).

## Parametry narzędzia `Status`

`sections` (`tasks`, `work`, `timers`, `agents`, `activity`, `changes`, `budget`, `results`, `warnings`), `activity_lines`, `unchanged_since`, `verbosity`, `format`, `fields`, `max_chars` (rdzeń).

## Zmiany względem MCP

| Element MCP | Natywnie | Powód |
|---|---|---|
| wartość `jobs` parametru `sections` | `work` | zarządzona zmiana nazwy |
| `save_to` | brak | pełny wynik i raport zawsze w katalogu sesji |
| `format`: `markdown`, `compact` | `text`, `json` | zasada mapy zgodności |
| `cursor` polecenia `render` | brak | pełna treść raportu jest w pliku |
| `activity_lines` domyślnie 10 | domyślnie 3 (ustawienie Operatora) | pulpit w 1000 znaków |
| stany `statuses`: `unchanged`, `limit`, `exited` | przyjmowane; `limit` oznacza wynik ucięty, `exited` kod wyjścia różny od zera z rekordu zadania rdzenia (`WorkRecord.exitCode`; dla zadań innej sesji, których rejestr nie zna: błąd wykonania), `unchanged` nie występuje; nowe `rejected`, `lost` | źródłem jest dziennik audytu i rejestr zadań rdzenia |
| liczniki `stats`: `exited`, `unchanged` | `exited` liczony z kodów wyjścia rejestru rdzenia; `unchanged` brak | rdzeń nie zapisuje w dzienniku wyniku „bez zmian”; narzędzia zwracają go jako zwykły wynik `ok` |
| `unchanged_since` we wszystkich poleceniach `Report` | tylko `render` | wyniki `show`, `stats`, `activity` i `config` mieszczą się w limicie znaków, a `stats` i `activity` zmienia każde wywołanie; zmianę stanu sesji rozstrzyga `Status` z `unchanged_since` |
| `action` wymagany | domyślnie `render` | jedno wywołanie bez argumentów daje raport |
| `verbosity`: wartość `meta` z etagiem | brak; etag jest w pierwszym wierszu `Status` i `render` przy każdej szczegółowości | etag nie wymaga osobnego trybu |
| `export` zapisuje `reports/report.<format>` i zwraca odnośnik zasobu | plik `native/session/report/report.<format>` w katalogu sesji i ścieżka w wyniku | rdzeń nie ma odnośników zasobów; pełny wynik zawsze w katalogu sesji |
| plik pulpitu `session.json` | `native/session/status.json` | obszar programu w katalogu sesji |
| zadania z katalogu `DANACO_TOOLS_TASKS_DIR` | interfejs `tasks` (`context.service`) | program nie czyta magazynów innych programów |
| pole przypisania zadania z MCP | `assignee` w interfejsie `tasks` | nazwa z MCP jest zabroniona w słowniku nazw; pole przepisuje adapter w `native/services.ts` |
| ścieżki bezwzględne w wyniku | zapis `$DANACO_SESSION/…` w tekście, bezwzględne w danych i przy `verbosity=verbose` | wynik krótszy niż w MCP (pomiar niżej) |
| `DANACO_CODE_CLI_TOOLS_SESSION_RESULTS_DIR` | `DANACO_CODE_CLI_TOOLS_SESSION_SESSIONS_DIR` | katalog nadrzędny sesji dla zakresów `today` i `all` |
| sekcja zadań w tle z pliku programu powłoki | rejestr rdzenia (`context.work`) | brak pliku stanu poza rdzeniem |

## Lista kontrolna mapy zgodności

| Pozycja | Stan |
|---|---|
| `Report`: `render` zwraca streszczenie i ścieżkę, pełna treść w pliku | wykonane |
| `Report`: sekcja „dowody” (interfejs `verify`) powiązana z pozycjami „wykonane” przez `ref` | wykonane; dane dostarcza interfejs podłączany przez integratora |
| `Report`: sekcja „zmiany” z dziennika `native/safety` i rewizji (interfejs `git`) | wykonane |
| `Report`: `stats` z `metrics.jsonl` | wykonane |
| `Report`: format i katalog eksportu ustawiane przez Operatora, zgoda na zapis poza sesją | wykonane |
| `Status`: pulpit w 1000 znaków, wiersz liczników na sekcję, 3 pozycje wymagające uwagi | wykonane |
| `Status`: sekcje `work`, `timers`, `changes`, `budget` | wykonane; `budget` wymaga interfejsu `cost` |
| `Status`: `unchanged_since` z odciskiem magazynów bez składania sekcji | wykonane |
| scenariusz pomiaru w `native/bench/scenarios.json` | wykonane przez autorów pomiaru: `status-default`, `status-unchanged`, `report-render`, `report-add`, `report-stats` |

## Interfejsy innych programów

Pobierane przez `context.service`; brak podłączenia pomija sekcję, błąd odczytu daje ostrzeżenie. Typy eksportuje `index.ts`.

| Nazwa | Typ | Metody | Użycie |
|---|---|---|---|
| `tasks` | `TasksReader` | `list()`, opcjonalnie `revision()` | liczniki i pozycje zadań |
| `agents` | `AgentsReader` | `list()`, opcjonalnie `revision()` | liczniki agentów, oczekiwanie na decyzję |
| `verify` | `VerifyReader` | `list()` | sekcja „dowody” raportu |
| `git` | `GitReader` | `revisions(sinceMs)` | rewizje w sekcji „zmiany” |
| `cost` | `CostReader` | `budget()` | sekcja `budget` pulpitu |

## Zastosowanie wymagań wspólnych

| Wymaganie | Realizacja |
|---|---|
| zawsze w tle, bez oczekiwania | wyłącznie `Executor.submit`; brak parametru oczekiwania; opis `Status` zabrania odpytywania w oczekiwaniu na zadanie; `Status` i polecenia odczytu `Report` mają znacznik `control`, więc nie stoją za długimi zadaniami |
| tani wynik | pierwszy wiersz rozstrzygający (etag, liczniki niezerowe); pozycje dopiero po nim; `unchanged_since` daje jeden wiersz; ścieżki sesji w zapisie `$DANACO_SESSION/…` |
| zapis wyłącznie w katalogu sesji | `context.session.write`; kopia eksportu poza sesją tylko w katalogu Operatora, po `context.guard.check` i `context.permission` |
| maskowanie | wpisy ręczne, tytuł, streszczenie i wartości ustawień maskowane przed zapisem |

## Pomiar względem MCP

Pomiar `bun bench/run.ts --only …,status-default,report-render,report-add,report-stats --repeat 7` w zestawie 19 scenariuszy (pierwsze 17 scenariuszy pliku oraz `report-add` i `report-stats`; ten sam zestaw przed poprawkami i po nich), mediana czasu doręczenia i znaki wyniku:

| Scenariusz | MCP | Natywnie przed | Natywnie po | Przyspieszenie po | Znaki względem MCP po |
|---|---|---|---|---|---|
| `status-default` | 6,37 ms, 2122 zn. | 0,94 ms, 382 zn. | 0,98 ms, 307 zn. | 6,5× | 0,14 |
| `report-render` | 2,14 ms, 267 zn. | 0,72 ms, 382 zn. | 0,71 ms, 222 zn. | 3,0× | 0,83 |
| `report-add` | 0,81 ms, 188 zn. | 0,36 ms, 34 zn. | 0,33 ms, 34 zn. | 2,5× | 0,18 |
| `report-stats` | 1,26 ms, 305 zn. | 0,71 ms, 389 zn. | 0,73 ms, 218 zn. | 1,7× | 0,71 |

Kolumna MCP pochodzi z przebiegu po poprawkach; czasy poniżej 1 ms różnią się między przebiegami o ok. 0,1 ms. `report-stats` pozostaje poniżej dwukrotnego przyspieszenia: polecenie rozbiera cały dziennik audytu z łańcuchem skrótów oraz pomiary rdzenia i podaje czas i znaki na narzędzie, których MCP nie ma; różnica bezwzględna wynosi 0,5 ms przy koszcie samego wykonawcy ok. 0,2 ms na wywołanie.

## Ograniczenia i sprawy poza programem

- Interfejsy `tasks`, `agents`, `verify`, `git` i `cost` łączy `native/services.ts`; testy programu sprawdzają je zaślepkami, a połączenie z rzeczywistymi programami testy rejestru zbiorczego (`native/tests`).
- Kopia eksportu poza katalogiem sesji powstaje wyłącznie w katalogu ustawionym przez Operatora (`EXPORT_DIR`) i po zgodzie bramki uprawnień; bez tego ustawienia program nie zapisuje niczego poza sesją.
- Narzędzia plikowe nie rozwijają nazwy zmiennej w ścieżce; do odczytu pliku raportu narzędziem `Read` służy ścieżka bezwzględna z pola `report_file` albo z `verbosity=verbose`.

## Moduły

| Moduł | Rola |
|---|---|
| `status.ts`, `status-build.ts`, `status-render.ts` | narzędzie `Status`: źródła i odcisk, obiekt pulpitu, tekst |
| `report.ts` | narzędzie `Report`: polecenia i zakres wywołania |
| `report-store.ts` | wpisy ręczne, tytuł i streszczenie |
| `report-build.ts` | składanie sekcji, Markdown, streszczenie |
| `report-export.ts` | postaci `html` i `json`, zapis i kopia Operatora |
| `report-stats.ts` | statystyki i wykaz ustawień |
| `activity.ts` | zdarzenia z dziennika audytu rdzenia, kody wyjścia z rejestru zadań, zakresy, kursor |
| `services.ts` | typy interfejsów innych programów, liczniki zadań |
| `settings.ts`, `common.ts` | ustawienia Operatora, pomoce wyniku |

## Testy

`cd native && bun test session` — `tests/status.test.ts`, `tests/report.test.ts`, `tests/units.test.ts`, `operator/tests/*.test.ts`; narzędzia próbne w `tests/support.ts`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
