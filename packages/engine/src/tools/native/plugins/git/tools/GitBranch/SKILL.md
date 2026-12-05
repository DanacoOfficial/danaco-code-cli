---
name: git-branch
description: "Gałęzie lokalne i drzewa robocze repozytorium git: wykaz, tworzenie, przełączanie z ochroną niezapisanych zmian, zmiana nazwy, usuwanie w dwóch krokach z kopią w koszu odwołań, dodawanie drzewa roboczego oraz przegląd i opróżnianie kosza odwołań. Używaj, gdy pada „utwórz gałąź”, „przełącz na gałąź”, „jakie są gałęzie”, „usuń gałąź”, „zmień nazwę gałęzi”, „dodaj worktree”, „przywróć usuniętą gałąź”."
license: "Plik LICENSE pluginu git"
metadata:
  tool: GitBranch
  plugin: git
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/git/tools/GitBranch/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# GitBranch — gałęzie lokalne, drzewa robocze i kosz odwołań

## Do czego służy

`GitBranch` zarządza gałęziami lokalnymi repozytorium git i jego drzewami roboczymi. Polecenie wybiera parametr `action`: wykaz gałęzi (`list`, domyślne), tworzenie (`create`), przełączanie (`switch`), usuwanie w dwóch krokach (`delete`), zmiana nazwy (`rename`), drzewa robocze (`worktree_add`, `worktree_list`) oraz kosz odwołań z kopiami usuniętych gałęzi i wpisów schowka (`trash_list`, `trash_purge`). Wynik to wykaz albo jeden wiersz potwierdzenia, na przykład `utworzono feature/x z ed97dec | bieżąca: feature/x`. Narzędzie nie scala gałęzi, nie zmienia gałęzi zdalnych i niczego nie wysyła.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| wykaz gałęzi lokalnych, gałąź bieżąca | `GitBranch` (`list`) |
| nowa gałąź robocza, przełączenie gałęzi | `GitBranch` (`create`, `switch`) |
| usunięcie albo zmiana nazwy gałęzi | `GitBranch` (`delete`, `rename`) |
| osobny katalog roboczy dla gałęzi | `GitBranch` (`worktree_add`) |
| odzyskanie usuniętej gałęzi | `GitBranch` (`trash_list`, potem `create` ze `start_point`) |
| sama nazwa bieżącej gałęzi razem ze stanem zmian | `GitStatus` |
| rewizje gałęzi, porównanie gałęzi | `GitLog` z `range`, `GitDiff` z `base` i `target` |
| zabezpieczenie niezapisanych zmian przed przełączeniem | `GitCheckpoint` (`create`) albo `GitStage` (`stash_push`) |
| rewizja na gałęzi | `GitCommit` |

## Polecenia i parametry

Polecenie wybiera parametr `action`; wartość domyślna to `list`.

| Polecenie | Skutek | Parametry wymagane | Parametry opcjonalne |
|---|---|---|---|
| `list` | wykaz gałęzi lokalnych: bieżąca oznaczona `*`, gałęzie scalone z HEAD zwinięte do licznika | — | — |
| `create` | tworzy gałąź z rewizji `start_point` | `name` | `start_point`, `switch` |
| `switch` | przełącza na istniejącą gałąź lokalną | `name` | `checkpoint`, `intended` |
| `delete` | usuwa gałąź lokalną: z `name` podgląd, z `plan_id` wykonanie | — | `name`, `plan_id`, `intended` |
| `rename` | zmienia nazwę gałęzi lokalnej | `name`, `new_name` | — |
| `worktree_add` | dodaje drzewo robocze dla gałęzi nowej albo istniejącej | `name`, `path` | `start_point` |
| `worktree_list` | wykaz drzew roboczych: `ścieżka gałąź skrót` | — | — |
| `trash_list` | wykaz kosza odwołań: `nazwa skrót data temat` | — | — |
| `trash_purge` | usuwa pozycje kosza: bez `plan_id` podgląd, z `plan_id` wykonanie | — | `names`, `plan_id` |

| Parametr | Typ | Polecenia | Opis i wartość domyślna |
|---|---|---|---|
| `action` | string | wszystkie | Nazwa polecenia. Domyślnie `list`. |
| `repo` | string | wszystkie | Katalog w repozytorium (także podkatalog). Domyślnie katalog roboczy wywołania. |
| `name` | string | `create`, `switch`, `delete`, `rename`, `worktree_add` | Nazwa gałęzi, do 200 znaków, zgodna z regułami nazw git (bez spacji). Domyślnie brak. |
| `start_point` | string | `create`, `worktree_add` | Rewizja początkowa nowej gałęzi: skrót, gałąź albo znacznik. Domyślnie HEAD. |
| `switch` | boolean | `create` | Przełącza na nową gałąź od razu. Domyślnie `false`. |
| `checkpoint` | boolean | `switch` | Przy niezapisanych zmianach tworzy przed przełączeniem punkt kontrolny i pomija alarm. Domyślnie `false`. |
| `intended` | array<string> | `switch`, `delete` | Elementy z alarmu potwierdzone jako zamierzone: dla `switch` ścieżki zmienionych plików, dla `delete` nazwa gałęzi niescalonej; najwyżej 500. Domyślnie brak. |
| `plan_id` | string | `delete`, `trash_purge` | Identyfikator `plan-N` z podglądu; wykonuje zaplanowaną operację. Domyślnie brak (podgląd). |
| `new_name` | string | `rename` | Nowa nazwa gałęzi, do 200 znaków. Wymagany. |
| `path` | string | `worktree_add` | Katalog nowego drzewa roboczego; nie może istnieć. Wymagany. |
| `names` | array<string> | `trash_purge` | Nazwy pozycji kosza do usunięcia, najwyżej 200. Domyślnie wszystkie. |
| `verbosity` | `quiet`, `normal`, `verbose` | wszystkie | W `list`: `quiet` zwraca same nazwy, `verbose` rozwija gałęzie scalone. Domyślnie `normal`. |
| `format` | `text`, `json` | wszystkie | `json` zwraca dane strukturalne. Domyślnie `text`. |
| `fields` | array<string> | wszystkie | Nazwy pól danych do zwrócenia, najwyżej 30; podanie pól samo wybiera wynik `json`. Domyślnie brak. |
| `max_chars` | integer | wszystkie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Wiersz wykazu `list`: `* nazwa [↑N ↓M] skrót data temat`; strzałki pojawiają się przy gałęzi z gałęzią zdalną, a dopisek `[zdalna usunięta]`, gdy gałąź zdalna już nie istnieje. Pola danych `list`: `root`, `current`, `branches` (pozycje z polami `name`, `current`, `hash`, `upstream`, `track`, `date`, `subject`, `merged`).

## Przykłady

Utworzenie gałęzi roboczej z przełączeniem:

```json
{ "repo": "/repo/projekt", "action": "create", "name": "feature/pierwiastek", "switch": true }
```

```text
utworzono feature/pierwiastek z ed97dec | bieżąca: feature/pierwiastek
```

Przełączenie przy niezapisanych zmianach kończy się alarmem:

```json
{ "repo": "/repo/projekt", "action": "switch", "name": "work" }
```

```text
!!! ALARM: PRZEŁĄCZENIE GAŁĘZI PRZY NIEZAPISANYCH ZMIANACH — NIC NIE ZMIENIONO !!!
Cel: work
Zmienione pliki: 1
  - README.md
Powtórz z checkpoint=true (punkt kontrolny przed przełączeniem) albo z intended=["README.md"]
!!!
```

To samo przełączenie z punktem kontrolnym:

```json
{ "repo": "/repo/projekt", "action": "switch", "name": "work", "checkpoint": true }
```

```text
przełączono na work (z feature/pierwiastek) | punkt kontrolny cp-4
```

Wykaz pełny:

```json
{ "repo": "/repo/projekt", "verbosity": "verbose" }
```

```text
* work ed97dec RRRR-MM-DD feat(calc): zaokrąglij iloczyn
  feature/pierwiastek ed97dec RRRR-MM-DD feat(calc): zaokrąglij iloczyn
  stara da5657e RRRR-MM-DD docs(readme): opisz mnożenie kalkulatora
```

Usunięcie gałęzi niescalonej: podgląd, potem wykonanie z potwierdzeniem:

```json
{ "repo": "/repo/projekt", "action": "delete", "name": "feature/pierwiastek" }
```

```text
plan-6 usunięcie gałęzi feature/pierwiastek (52f0623): NIESCALONA: rewizje spoza HEAD 1; wykonanie wymaga intended=["feature/pierwiastek"]
wykonanie: GitBranch action=delete plan_id=plan-6
pozostałe odwołania do „feature/pierwiastek”: 1 (README.md:3)
```

```json
{ "action": "delete", "plan_id": "plan-6", "intended": ["feature/pierwiastek"] }
```

```text
usunięto gałąź feature/pierwiastek (52f0623) | kopia: refs/danaco/trash/feature/pierwiastek | przywrócenie: GitBranch action=create name=feature/pierwiastek start_point=52f06231f221
pozostałe odwołania do „feature/pierwiastek”: 1 (README.md:3)
```

Nowe drzewo robocze z nową gałęzią:

```json
{ "repo": "/repo/projekt", "action": "worktree_add", "name": "eksperyment", "path": "/repo/projekt-wt" }
```

```text
drzewo robocze /repo/projekt-wt | gałąź eksperyment (nowa)
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Do kontekstu trafia najwyżej 1000 znaków (zmiana przez `max_chars`); pełny wynik: `$DANACO_SESSION/native/results/work-N.txt`.
- Dwa kroki: `delete` i `trash_purge` najpierw zwracają podgląd z `plan-N`, a wykonują po wywołaniu z `plan_id`. Plan jest jednorazowy i ważny 900 s.
- Alarm przed wykonaniem (`!!! ALARM`): `switch` przy niezapisanych zmianach oraz `delete` gałęzi niescalonej z HEAD niczego nie zmieniają, dopóki wywołanie nie zostanie powtórzone z `checkpoint: true` albo z `intended` o wartościach podanych w alarmie.
- Usunięta gałąź zostaje w koszu odwołań pod `refs/danaco/trash/<nazwa>`; odzyskuje ją `create` ze `start_point` równym skrótowi z wyniku albo z `trash_list`. Opróżnienia kosza (`trash_purge`) nie da się cofnąć.
- Kontrola kompletności: `delete` i `rename` wykazują pozostawione odwołania do starej nazwy w plikach śledzonych (`plik:wiersz`).

## Pułapki i typowe błędy

- `ERR plan_used: Plan plan-6 został już wykonany. Wykonaj podgląd ponownie.` — plan jest jednorazowy; alarm nie zużywa planu.
- `switch` z `checkpoint: true` albo z `intended` nie odkłada zmian: gdy zmieniony plik różni się między gałęziami, git odmawia (`ERR git_failed: error: Your local changes to the following files would be overwritten by checkout: …`), a punkt kontrolny utworzony przed próbą pozostaje. Zmiany trzeba wtedy zapisać rewizją albo odłożyć do schowka (`GitStage` `stash_push`).
- `switch` przy niezapisanych zmianach zgłasza alarm także wtedy, gdy gałąź docelowa nie istnieje; nazwę sprawdź wcześniej przez `list`.
- `switch` w trakcie scalania kończy się `ERR git_failed: fatal: cannot switch branch while merging`.

## Pozostałe komunikaty błędów

Komunikaty rzadziej spotykane; każdy kończy wywołanie bez zmian w repozytorium.

- `ERR invalid_argument: name: wymagane` — `create`, `switch`, `rename` i `worktree_add` wymagają `name`.
- `ERR invalid_argument: Pole name zawiera niedozwoloną nazwę gałęzi: "zła nazwa".` — nazwa ze spacją albo znakiem niedozwolonym w git.
- `ERR git_failed: fatal: a branch named 'stara' already exists` — `create` nie nadpisuje istniejącej gałęzi.
- `ERR not_found: Nie ma gałęzi lokalnej nie-ma. Wykaz: GitBranch action=list.` — `delete` i `rename` wymagają istniejącej gałęzi lokalnej.
- `ERR invalid_argument: Nie można usunąć gałęzi bieżącej. Przełącz gałąź: GitBranch action=switch.` — najpierw `switch` na inną gałąź.
- `ERR invalid_argument: Polecenie delete wymaga pola name (podgląd) albo plan_id (wykonanie). Wykaz gałęzi: GitBranch action=list.` — `delete` bez obu pól.
- `ERR not_found: Nie ma w koszu odwołań: x. Wykaz: GitBranch action=trash_list.` — `names` w `trash_purge` wskazuje pozycję spoza kosza.
- `ERR permission_denied: Brak zgody na usunięcie gałęzi.` — bramka uprawnień odrzuciła wykonanie `delete` (dla `trash_purge`: `Brak zgody na opróżnienie kosza odwołań.`).
- `ERR invalid_argument: Ścieżka drzewa roboczego już istnieje: …` — `worktree_add` wymaga nieistniejącego katalogu.

## Narzędzia powiązane

- `GitStatus` — bieżąca gałąź ze stanem zmian; pokazuje, czy przełączenie wywoła alarm.
- `GitCommit` — rewizja na gałęzi roboczej utworzonej przez `create`.
- `GitCheckpoint` — punkt kontrolny tworzony przez `switch` z `checkpoint: true`; pozwala wrócić do stanu plików sprzed przełączenia.
- `GitStage` — schowek jako inny sposób odłożenia zmian przed przełączeniem; usunięte wpisy schowka trafiają do tego samego kosza odwołań.
- `GitLog` — rewizje gałęzi (`range`) przed jej usunięciem.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
