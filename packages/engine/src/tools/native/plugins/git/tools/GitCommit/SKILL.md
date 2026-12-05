---
name: git-commit
description: "Rewizja w repozytorium git z jawnej listy plików albo, w dwóch krokach, ze wszystkich zmian: komunikat Conventional Commits, podpis Signed-off-by, stopka autorstwa, samokontrola przed zapisem (plik poza zakresem zapisu, znacznik konfliktu wstrzymują rewizję alarmem) i poprawienie ostatniej rewizji sesji. Używaj, gdy pada „zrób commit”, „zatwierdź zmiany”, „zapisz rewizję”, „popraw komunikat ostatniej rewizji”, „zatwierdź wszystko”."
license: "Plik LICENSE pluginu git"
metadata:
  tool: GitCommit
  plugin: git
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/git/tools/GitCommit/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# GitCommit — rewizja z samokontrolą

## Do czego służy

`GitCommit` tworzy rewizję na bieżącej gałęzi roboczej. Z parametrem `files` zapisuje od razu pełną treść roboczą wskazanych plików i katalogów; z `all: true` najpierw zwraca podgląd z wykazem plików i identyfikatorem `plan-N`, a rewizję tworzy drugie wywołanie z `plan_id`. Komunikat musi mieć nagłówek Conventional Commits; narzędzie dopisuje stopkę `Signed-off-by` i stopkę autorstwa agenta. Wynik to jeden wiersz `skrót temat | pliki N +A -R | gałąź`. Narzędzie niczego nie wysyła do repozytorium zdalnego, a poprawić pozwala wyłącznie ostatnią rewizję utworzoną w bieżącej sesji.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| rewizja wskazanych plików | `GitCommit` z `files` |
| rewizja wszystkich zmian, także plików nieśledzonych | `GitCommit` z `all: true`, potem z `plan_id` |
| poprawienie komunikatu albo zawartości ostatniej rewizji utworzonej w bieżącej sesji | `GitCommit` z `amend: true` |
| sprawdzenie zmian i komunikatu bez zapisu | `GitReview` |
| wykaz i treść zmian przed rewizją | `GitStatus`, `GitDiff` |
| zapis stanu do przywrócenia (rollback) bez rewizji w historii | `GitCheckpoint` z poleceniem `create` |
| odłożenie zmian do późniejszego użycia | `GitStage` z poleceniem `stash_push` |
| potwierdzenie utworzonej rewizji | `GitLog`, `GitShow` |

## Polecenia i parametry

Narzędzie nie ma poleceń. Tryb wyznaczają parametry: dokładnie jedno z `files` albo `all: true`; `plan_id` wykonuje plan z podglądu `all: true`; `amend: true` bez `files` i bez `all` poprawia sam komunikat ostatniej rewizji.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `repo` | string | nie | Katalog w repozytorium (także podkatalog). Domyślnie katalog roboczy wywołania. Przy wykonaniu planu repozytorium pochodzi z planu. |
| `message` | string | nie | Komunikat rewizji, do 10000 znaków, wymagany poza wykonaniem planu. Nagłówek w postaci `typ(zakres): temat`; typy: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`; zakres jest opcjonalny, `!` przed dwukropkiem oznacza zmianę łamiącą. Treść po pustym wierszu. Domyślnie brak. |
| `files` | array<string> | nie | Pliki i katalogi rewizji, najwyżej 500, względem korzenia repozytorium albo bezwzględne; wyklucza `all`. Plik nieśledzony zostaje dodany, plik usunięty z dysku zostaje usunięty w rewizji. Domyślnie brak. |
| `all` | boolean | nie | Rewizja wszystkich zmian razem z plikami nieśledzonymi, w dwóch krokach; wyklucza `files`. Domyślnie `false`. |
| `amend` | boolean | nie | Poprawia ostatnią rewizję zamiast tworzyć nową; dozwolone wyłącznie dla rewizji utworzonej tym narzędziem w bieżącej sesji i nieobecnej w repozytorium zdalnym. Domyślnie `false`. |
| `signoff` | boolean | nie | Dopisuje stopkę `Signed-off-by` z tożsamością git repozytorium. Domyślnie `true`. |
| `plan_id` | string | nie | Identyfikator `plan-N` z podglądu `all: true`; wykonuje zaplanowaną rewizję z komunikatem zapisanym w planie. Domyślnie brak. |
| `intended` | array<string> | nie | Klucze znalezisk z alarmu samokontroli potwierdzone jako zamierzone, w postaci podanej w alarmie (`plik:wiersz` albo sama ścieżka), najwyżej 500. Domyślnie brak. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | `quiet`: sam wiersz `skrót temat`, a w podglądzie `all=true` wiersz planu i wiersz wykonania bez wykazu plików; `verbose`: po wierszu rewizji pliki z licznikami `+N -M`, uwagi samokontroli i wiersz `pełna różnica: ścieżka`, a w podglądzie pełny wykaz plików. Domyślnie `normal`. |
| `format` | `text`, `json` | nie | `json` zwraca dane strukturalne. Domyślnie `text`. |
| `fields` | array<string> | nie | Nazwy pól danych do zwrócenia, najwyżej 30; podanie pól samo wybiera wynik `json`. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Pola danych rewizji: `root`, `hash`, `short`, `branch`, `subject`, `file_count`, `added`, `removed`, `warnings` (uwagi samokontroli), `diff_path`. Pola podglądu: `root`, `plan_id`, `files`, `untracked`, `warnings`. Wynik alarmu: `root`, `blocked`.

## Przykłady

Rewizja jednego pliku:

```json
{ "repo": "/repo/projekt", "message": "docs(readme): opisz mnożenie", "files": ["README.md"] }
```

```text
5550163 docs(readme): opisz mnożenie | pliki 1 +1 -1 | work
```

Rewizja wszystkich zmian, krok pierwszy (podgląd):

```json
{ "repo": "/repo/projekt", "message": "feat(calc): zaokrąglij iloczyn", "all": true }
```

```text
plan-4 rewizja wszystkich zmian: pliki 4 (nieśledzone 3) | uwagi 2
wykonanie: GitCommit plan_id=plan-4
  .gitignore
  notes/zadania.txt
  src/calc.ts
  src/config.ts
U src/calc.ts testy: testy niezmienione: src/calc.test.ts
U src/config.ts testy: brak testów do zmienionego kodu
```

Krok drugi (wykonanie planu):

```json
{ "plan_id": "plan-4" }
```

```text
ed97dec feat(calc): zaokrąglij iloczyn | pliki 4 +6 -2 | work | uwagi 2 (GitReview)
```

Alarm samokontroli; nic nie zostało zapisane:

```json
{ "repo": "/repo/projekt", "message": "docs(notes): dodaj notatkę", "files": ["docs/notes.md"] }
```

```text
!!! ALARM: SAMOKONTROLA BLOKUJE REWIZJĘ — NIC NIE ZAPISANO !!!
Znaleziska blokujące: 1
B docs/notes.md zakres: poza zakresem zapisu: src
Jeżeli te elementy są zamierzone, powtórz wywołanie z intended=["docs/notes.md"]
!!!
```

Poprawienie komunikatu ostatniej rewizji sesji:

```json
{ "repo": "/repo/projekt", "message": "docs(readme): opisz mnożenie kalkulatora", "amend": true }
```

```text
da5657e docs(readme): opisz mnożenie kalkulatora | pliki 1 +1 -1 | work
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Do kontekstu trafia najwyżej 1000 znaków (zmiana przez `max_chars`); pełny wynik: `$DANACO_SESSION/native/results/work-N.txt`, różnica rewizji: `$DANACO_SESSION/native/git/diffs/work-N.diff`.
- Dwa kroki: `all: true` zwraca tylko podgląd i `plan-N`; rewizję tworzy wywołanie z `plan_id`. Plan jest jednorazowy, ważny 900 s i traci ważność po każdej zmianie zbioru zmienionych plików albo HEAD.
- Alarm przed zapisem: plik poza zakresem zapisu albo znacznik konfliktu wstrzymują rewizję blokiem `!!! ALARM`. Najpierw usuń przyczynę; parametr `intended` z kluczami z alarmu służy wyłącznie zmianom rzeczywiście zamierzonym. Uwagi nie wstrzymują: wynik dostaje dopisek `uwagi N (GitReview)`.
- Samoczynne wycofanie: błąd w trakcie zapisu (także odmowa haka repozytorium) przywraca indeks sprzed wywołania.
- Odmowa `ERR permission`: odłączony HEAD, operacja git w toku, niescalone konflikty.
- Haki repozytorium są wykonywane; limit czasu rewizji 120 s.
- Narzędzie nie ma własnego cofania: błędną rewizję sesji poprawia `amend: true`.

## Pułapki i typowe błędy

- `files` zapisuje pełną treść roboczą pliku: wybór fragmentów zrobiony w indeksie przez `GitStage` nie zawęża rewizji.
- `ERR invalid_argument: Wymagane jest dokładnie jedno z pól: files (jawna lista plików) albo all=true.` — brak obu albo oba naraz.
- `ERR invalid_argument: Nagłówek komunikatu nie spełnia Conventional Commits: "Poprawka".` — użyj `typ(zakres): temat`.
- `ERR no_match: Brak zmian do rewizji we wskazanym zakresie.` — pliki z `files` nie mają zmian; przy `all: true` błąd brzmi `Brak zmian do rewizji.`

## Pozostałe komunikaty błędów

Komunikaty rzadziej spotykane; każdy kończy wywołanie bez zmian w repozytorium.

- `ERR plan_stale`, `ERR plan_used`, `ERR plan_expired` — powtórz podgląd `all: true`.
- `ERR permission: Pole amend dotyczy wyłącznie rewizji utworzonej … Utwórz nową rewizję.` oraz `ERR permission: Rewizja jest już w repozytorium zdalnym; pole amend jest niedostępne.` — utwórz nową rewizję.
- `ERR permission: HEAD jest odłączony: gałąź docelowa jest nieznana.` i `ERR permission: Repozytorium zawiera niescalone konflikty.` — utwórz gałąź albo rozwiąż konflikty (`GitStage` `add`).
- `ERR permission: Operacja merge jest w toku: zapis jest niedostępny.` — scalenia nie da się dokończyć tym narzędziem.

## Narzędzia powiązane

- `GitStatus` — wykaz zmian przed rewizją; pozwala dobrać listę `files`.
- `GitDiff` — treść zmian, które trafią do rewizji.
- `GitReview` — te same kontrole bez zapisu, także dla samego komunikatu; warto wywołać przed `GitCommit`, aby uniknąć alarmu.
- `GitStage` — schowek i odrzucanie zmian, które nie mają trafić do rewizji; indeks selektywny nie zawęża rewizji z `files`.
- `GitBranch` — gałąź robocza, gdy HEAD jest odłączony.
- `GitLog` — potwierdzenie utworzonej rewizji i wzór komunikatów repozytorium.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
