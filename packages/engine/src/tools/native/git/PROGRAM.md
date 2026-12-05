<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/git/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->
# Program Git

| | |
|---|---|
| **Klucz programu** | `git` |
| **Katalog** | `native/git` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/git/LICENSE` |
| **Rola** | odczyt stanu, różnic i historii repozytorium git, zapis rewizji i indeksu, punkty kontrolne drzewa roboczego i indeksu, indeks selektywny do poziomu wiersza i samokontrola różnic przed rewizją |
| **Obszar sesji** | `$DANACO_SESSION/native/git/` (pełne różnice `diffs/`, kosz plików `trash/`, wykaz rewizji sesji `commits.jsonl`, indeksy tymczasowe usuwane po wywołaniu) |
| **Zależności** | `native/core`, `native/safety` (plany dwukrokowe, elementy strukturalne, znacznik alarmu) |
| **Usługa dla innych programów** | eksport `service` (`GitService`: `checkpoint`, `changeStat`, `commits`) podłączony w `native/services.ts` pod nazwą `git`; wpis `commits` niesie `root`, `hash`, `branch`, `at`, `subject`, `files` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `GitStatus` | `GitStatus` (pakiet `danaco_git`) | — | `LICENSE` | zbudowane |
| `GitDiff` | `GitDiff` (pakiet `danaco_git`) | — | `LICENSE` | zbudowane |
| `GitLog` | `GitLog` (pakiet `danaco_git`) | — | `LICENSE` | zbudowane |
| `GitShow` | `GitShow` (pakiet `danaco_git`) | — | `LICENSE` | zbudowane |
| `GitBranch` | `GitBranch` (pakiet `danaco_git`) | `list`, `create`, `switch`, `delete`, `rename`, `worktree_add`, `worktree_list`, `trash_list`, `trash_purge` | `LICENSE` | zbudowane |
| `GitCommit` | `GitCommit` (pakiet `danaco_git`) | — (dwa kroki przez `plan_id`) | `LICENSE` | zbudowane |
| `GitCheckpoint` | brak (narzędzie nowe) | `create`, `list`, `compare`, `restore`, `delete` | `LICENSE` | zbudowane |
| `GitStage` | brak (narzędzie nowe) | `list`, `add`, `unstage`, `stash_push`, `stash_list`, `stash_apply`, `stash_drop`, `restore` | `LICENSE` | zbudowane |
| `GitReview` | brak (narzędzie nowe) | — | `LICENSE` | zbudowane |

## Polecenia narzędzia `GitBranch`

Parametr wyboru: `action`; polecenie domyślne: `list`.

| Polecenie | Skutek | Parametry |
|---|---|---|
| `list` | wykaz gałęzi lokalnych; gałęzie scalone z HEAD zwinięte do licznika | — |
| `create` | tworzy gałąź z rewizji `start_point` | `name` (wymagany), `start_point`, `switch` |
| `switch` | przełącza na gałąź lokalną; niezapisane zmiany wstrzymuje alarm | `name` (wymagany), `checkpoint`, `intended` |
| `delete` | usuwa gałąź w dwóch krokach; kopia w `refs/danaco/trash/<nazwa>` | `name` (podgląd), `plan_id` (wykonanie), `intended` |
| `rename` | zmienia nazwę gałęzi i wykazuje pozostawione odwołania do starej nazwy | `name`, `new_name` (wymagane) |
| `worktree_add` | dodaje drzewo robocze dla gałęzi nowej albo istniejącej | `name`, `path` (wymagane), `start_point` |
| `worktree_list` | wykaz drzew roboczych | — |
| `trash_list` | wykaz kosza odwołań: kopie usuniętych gałęzi i wpisów schowka (`stash-<skrót>`) | — |
| `trash_purge` | usuwa pozycje kosza odwołań w dwóch krokach | `names` (podgląd; domyślnie wszystkie), `plan_id` (wykonanie) |

## Polecenia narzędzia `GitCheckpoint`

Parametr wyboru: `action`; polecenie domyślne: `list`.

| Polecenie | Skutek | Parametry |
|---|---|---|
| `create` | zapisuje stan drzewa roboczego i indeksu jako rewizję pod `refs/danaco/checkpoints/cp-N` | `label` |
| `list` | wykaz punktów kontrolnych od najnowszego | `limit` |
| `compare` | różnica od punktu kontrolnego do stanu roboczego albo innego punktu | `checkpoint_id` (wymagany), `against`, `stat`, `context`, `paths` |
| `restore` | przywraca pliki, a z `index=true` także indeks, do stanu punktu: podgląd z planem, potem wykonanie | `checkpoint_id` (podgląd), `index`, `paths`, `plan_id` (wykonanie) |
| `delete` | usuwa punkty kontrolne w dwóch krokach | `checkpoint_ids` albo `keep` (podgląd), `plan_id` (wykonanie) |

## Polecenia narzędzia `GitStage`

Parametr wyboru: `action`; polecenie domyślne: `list`.

| Polecenie | Skutek | Parametry |
|---|---|---|
| `list` | wykaz zmian z identyfikatorami fragmentów `plik#numer:odcisk`; `verbosity=verbose` dodaje numerowane wiersze fragmentów | `paths`, `staged` |
| `add` | dodaje do indeksu ścieżki, fragmenty albo wybrane wiersze fragmentu (`plik#numer@3-5,8`) | `paths`, `hunks` |
| `unstage` | zdejmuje z indeksu ścieżki, fragmenty albo wybrane wiersze fragmentu | `paths`, `hunks` |
| `stash_push` | odkłada zmiany do schowka | `paths`, `message`, `include_untracked` |
| `stash_list` | wykaz wpisów schowka | — |
| `stash_apply` | stosuje wpis schowka; z `drop=true` usuwa go po udanym zastosowaniu (kopia w koszu odwołań) | `stash`, `drop` |
| `stash_drop` | usuwa wpis schowka w dwóch krokach; kopia w `refs/danaco/trash/stash-<skrót>` | `stash` (podgląd), `plan_id` (wykonanie) |
| `restore` | odrzuca zmiany robocze ścieżek, fragmentów albo wierszy: podgląd z planem, potem wykonanie z punktem kontrolnym | `paths`, `hunks`, `plan_id` |

## Zgodność z MCP

Nazwy sześciu narzędzi MCP i wszystkie ich parametry pozostają bez zmian. Różnice i ich uzasadnienie:

| Element MCP | Stan natywny | Uzasadnienie |
|---|---|---|
| parametr `save_to` | usunięty | pełny wynik każdego wywołania jest zawsze w `$DANACO_SESSION/native/results/work-N.txt`, a pełna różnica w `$DANACO_SESSION/native/git/diffs/` (pole `diff_path`); zapis poza katalog sesji jest zabroniony wymaganiem Operatora |
| parametr `fields` | zachowany we wszystkich dziewięciu narzędziach | podanie pól samo wybiera wynik `json` zawężony do tych pól (w MCP pola zawężały dane strukturalne) |
| podgląd Operatora (panel git, `diff_ref`) | dane strukturalne w `data` oraz plik różnicy `diff_path`; pole `view` wyniku nie jest wypełniane | model podglądu (`ViewModel`) jest częścią Code CLI (moduł `src/view`) i nie należy do interfejsu rdzenia natywnego; wypełnienie wymaga integracji po stronie Code CLI |
| `GitBranch`: brak usuwania | dodane `delete`, `rename`, `worktree_add`, `worktree_list`, `trash_list`, `trash_purge` | usunięcie dwukrokowe z kopią odwołania; wysyłanie i wymuszenia nadal niedostępne |
| `GitCommit`: `files` albo `all` | zachowane; `all=true` w dwóch krokach, dodatkowo `amend`, `signoff`, `intended`, `plan_id` | wymaganie dwóch kroków dla operacji masowych |

Narzędzia `GitCheckpoint`, `GitStage` i `GitReview` nie mają odpowiednika MCP.

## Decyzje i ograniczenia

| Sprawa | Rozstrzygnięcie |
|---|---|
| `GitDiff symbol` | granice elementu pochodzą z nowej strony różnicy: z rewizji `target`, z indeksu (`staged`) albo z pliku roboczego; element nieobecny w nowej stronie daje `ERR element_not_found` |
| `GitLog symbol` | historia wierszy elementu przez `git log -L`; granice z pliku w rewizji końcowej zakresu; wyklucza `follow` i `stat` (git nie łączy `-L` z zestawieniem liczbowym) |
| `GitDiff ignore_moved` | własne wykrywanie bloków (co najmniej 3 wiersze identyczne po obcięciu białych znaków), ponieważ `git diff --color-moved` oznacza przeniesienia wyłącznie kolorem, a wynik narzędzia jest bez kolorów |
| `GitDiff word_diff` | wiersz sumy ma jednostkę `słowa` (liczba zmienionych segmentów słów), a dane pole `unit` (`words` albo `lines`) |
| `GitStage` przy odłączonym HEAD i w trakcie operacji git | polecenia indeksu nie są odrzucane, bo dodanie do indeksu służy rozwiązywaniu konfliktów, a rewizję w tych stanach odrzuca `GitCommit` |
| wybór wierszy w `GitStage` | dotyczy plików zmienionych; plik nowy albo usuwany wskazuje się całym fragmentem; w bloku zmian wiersze usunięte i dodane są łączone w pary według kolejności |
| filtry repozytorium (na przykład LFS) | odczyt, punkty kontrolne i operacje indeksu działają z wyłączonymi sterownikami filtrów; filtry wykonuje wyłącznie zapis w trybie pełnym (`GitCommit`, `GitBranch switch`, `stash`, `worktree_add`). Punkt kontrolny przechowuje więc treść pliku roboczego, a przywrócenie zapisuje treść obiektu bez filtra `smudge` |
| punkt kontrolny bez indeksu | punkt utworzony przy konfliktach w indeksie albo przed wprowadzeniem zapisu indeksu nie niesie stanu indeksu; `restore index=true` zgłasza wtedy `ERR invalid_argument` |
| usuwanie punktów kontrolnych i pozycji kosza | po usunięciu odwołania rewizja pozostaje w repozytorium do odśmiecania git; narzędzie jej nie przywraca |

## Szybkość

Położenie repozytorium jest ustalane z dysku (katalog albo plik `.git` w górę od wskazanego katalogu) bez procesu git, a wykaz sterowników filtrów jest pamiętany między wywołaniami i odczytywany ponownie po zmianie plików konfiguracji (`config`, `config.worktree`, konfiguracja wspólna drzewa roboczego, `~/.gitconfig`, `$XDG_CONFIG_HOME/git/config`). Konfiguracja z dyrektywą `include`, zmienne `GIT_CONFIG_*`, zmienne wskazujące katalog repozytorium i drzewo robocze, `core.worktree` i repozytorium bez katalogu roboczego wyłączają tę drogę: wtedy położenie i filtry ustala git przy każdym wywołaniu. Odczyty niezależne od siebie biegną równolegle.

Pomiar `bun bench/run.ts --only git-status,git-diff,git-log,git-show,git-branch-list,git-branch-create,git-commit` (mediana czasu doręczenia w ms; przyspieszenie to iloraz czasu MCP do natywnego z tego samego przebiegu):

| Scenariusz | MCP | Natywnie przed | Natywnie po | Przyspieszenie przed | Przyspieszenie po | Znaki MCP | Znaki natywnie |
|---|---|---|---|---|---|---|---|
| `git-status` | 3,74 | 3,37 | 1,36 | 1,37 | 2,75 | 126 | 118 |
| `git-diff` | 6,92 | 3,24 | 2,22 | 2,72 | 3,12 | 201 | 71 |
| `git-log` | 4,67 | 2,42 | 1,49 | 1,50 | 3,13 | 126 | 78 |
| `git-show` | 9,40 | 3,15 | 1,40 | 2,83 | 6,71 | 568 | 261 |
| `git-branch-list` | 5,31 | 3,37 | 1,49 | 1,52 | 3,56 | 87 | 56 |
| `git-branch-create` | 6,19 | 8,37 | 2,84 | 1,10 | 2,18 | 91 | 37 |
| `git-commit` | 19,42 | 13,29 | 8,07 | 1,38 | 2,41 | 116 | 78 |

Kolumna „MCP” i wartości „po” pochodzą z jednego przebiegu po zmianach (31 pomiarów scenariusza), wartości „przed” z przebiegu sprzed zmian na tym samym serwerze (15 pomiarów; czasy MCP w tamtym przebiegu: 4,63, 8,82, 3,63, 8,89, 5,13, 9,21 i 18,39 ms). Serwer był w czasie pomiaru obciążony innymi zadaniami (średnie obciążenie około 9), więc pojedyncze przebiegi różnią się o kilkadziesiąt procent.

## Ustawienia Operatora

| Zmienna | Znaczenie | Domyślnie |
|---|---|---|
| `DANACO_CODE_CLI_TOOLS_GIT_CONVENTIONAL_COMMITS` | `0` wyłącza wymóg nagłówka Conventional Commits | `1` |
| `DANACO_CODE_CLI_TOOLS_GIT_WRITE_SCOPE` | katalogi zakresu zapisu rozdzielone dwukropkami; plik spoza zakresu blokuje rewizję | brak kontroli |
| `DANACO_CODE_CLI_TOOLS_GIT_TIMEOUT_S` | limit czasu polecenia git w sekundach | `30` |
| `DANACO_CODE_CLI_TOOLS_GIT_COMMIT_TIMEOUT_S` | limit czasu rewizji z hakami w sekundach | `120` |
| `DANACO_CODE_CLI_TOOLS_GIT_SUBJECT_MAX` | największa długość nagłówka komunikatu w samokontroli | `72` |
| `DANACO_CODE_CLI_TOOLS_GIT_STATUS_LIMIT_DEFAULT` | domyślna liczba plików na grupę w `GitStatus` | `200` |
| `DANACO_CODE_CLI_TOOLS_GIT_LOG_MAX_COUNT_DEFAULT`, `DANACO_CODE_CLI_TOOLS_GIT_LOG_MAX_COUNT_MAX` | domyślna i największa liczba rewizji w `GitLog` | `30`, `500` |
| `DANACO_CODE_CLI_TOOLS_GIT_CAPTURE_CHARS` | liczba znaków wyjścia git trzymana w pamięci; nadwyżka jest czytana z pliku sesji | `400000` |

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
