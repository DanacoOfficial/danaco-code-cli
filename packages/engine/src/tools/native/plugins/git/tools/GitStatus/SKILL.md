---
name: git-status
description: "Stan repozytorium git: gałąź, śledzenie zdalne, operacja w toku oraz pliki w indeksie, zmienione, nieśledzone i w konflikcie, także dla kilku repozytoriów i drzew roboczych naraz. Używaj, gdy pada „co jest zmienione”, „jaki jest stan repozytorium”, „na jakiej gałęzi jestem”, „czy są konflikty”, „czy coś jest nieśledzone”, oraz na początku pracy w repozytorium i przed każdą rewizją."
license: "Plik LICENSE pluginu git"
metadata:
  tool: GitStatus
  plugin: git
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/git/tools/GitStatus/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# GitStatus — stan repozytorium i drzew roboczych

## Do czego służy

`GitStatus` odczytuje stan repozytorium git wskazanego katalogiem (także podkatalogiem). Pierwszy wiersz wyniku to nagłówek `gałąź [↑N ↓M] [operacja w toku] | indeks N | robocze N | nieśledzone N | konflikty N`; po nim następują sekcje `konflikty`, `indeks`, `robocze` i `nieśledzone` z plikami pogrupowanymi według katalogu (`  src/: M calc.ts`). Sekcja bez plików jest pomijana, więc czyste repozytorium to jeden wiersz. Narzędzie niczego nie zmienia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| które pliki są zmienione, zaindeksowane, nieśledzone, w konflikcie | `GitStatus` |
| bieżąca gałąź, wyprzedzenie i opóźnienie względem gałęzi zdalnej, operacja w toku (merge, rebase) | `GitStatus` |
| stan kilku repozytoriów albo drzew roboczych jednym wywołaniem | `GitStatus` z `repos` |
| treść zmian (wiersze dodane i usunięte) | `GitDiff` |
| fragmenty zmian z identyfikatorami do wybiórczego indeksowania | `GitStage` z poleceniem `list` |
| wykaz gałęzi lokalnych i drzew roboczych | `GitBranch` |
| historia rewizji | `GitLog` |
| stan git kilku wskazanych ścieżek razem z rozmiarem i czasem zmiany | `Stat` z kolumną `git` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie bez parametrów opisuje repozytorium katalogu roboczego.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `repo` | string | nie | Katalog w repozytorium (także podkatalog; ścieżka pliku albo wpisu nieistniejącego oznacza jego katalog nadrzędny); korzeń repozytorium jest ustalany w górę drzewa katalogów. Domyślnie katalog roboczy wywołania. |
| `repos` | array<string> | nie | Katalogi kilku repozytoriów albo drzew roboczych, najwyżej 20; zastępuje `repo`. Każde repozytorium dostaje w wyniku własny blok poprzedzony ścieżką korzenia. Domyślnie brak. |
| `untracked` | `normal`, `all`, `no` | nie | Pliki nieśledzone: `normal` pokazuje nowy katalog jednym wpisem (`notes/`), `all` rozwija katalogi do plików, `no` pomija pliki nieśledzone (licznik wynosi wtedy 0). Domyślnie `normal`. |
| `limit` | integer | nie | Najwyżej tyle plików na sekcję w tekście wyniku, od 1 do 5000; nadwyżkę podaje wiersz `… +N`. Dane strukturalne zawierają wszystkie pliki. Domyślnie 200. |
| `stat` | boolean | nie | Dopisuje do plików sekcji `indeks` i `robocze` liczbę wierszy dodanych i usuniętych (`M calc.ts +3 -2`; plik binarny `bin`). Domyślnie `false`. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | `quiet` zwraca sam nagłówek z licznikami; `normal` i `verbose` dają ten sam pełny wynik. Domyślnie `normal`. |
| `format` | `text`, `json` | nie | `json` zwraca dane strukturalne zamiast tekstu. Domyślnie `text`. |
| `fields` | array<string> | nie | Nazwy pól danych do zwrócenia, najwyżej 30; podanie pól samo wybiera wynik `json` zawężony do nich. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Pola danych jednego repozytorium: `root`, `branch` (pusty napis przy odłączonym HEAD), `oid`, `upstream`, `ahead`, `behind`, `operation`, `protected`, `staged`, `unstaged`, `untracked`, `conflicts`. Pozycje `staged`, `unstaged` i `conflicts` mają pola `path`, `from` (nazwa sprzed zmiany nazwy), `index` i `worktree` (litery stanu git, `.` oznacza brak zmiany). Z parametrem `repos` dane mają postać `{"repos": [...]}`.

Litery stanu przed nazwą pliku: `M` zmieniony, `A` dodany, `D` usunięty, `R` ze zmienioną nazwą (zapis `stara→nowa`), `T` zmiana typu; w sekcji `konflikty` stoją dwie litery (stan obu stron, na przykład `UU`).

## Przykłady

Stan repozytorium z jedną zmianą w indeksie, jedną roboczą i nowym katalogiem:

```json
{ "repo": "/repo/projekt" }
```

```text
work | indeks 1 | robocze 1 | nieśledzone 1 | konflikty 0
indeks
  ./: M README.md
robocze
  src/: M calc.ts
nieśledzone
  ./: notes/
```

Liczby wierszy i pliki nieśledzone rozwinięte do plików:

```json
{ "repo": "/repo/projekt", "stat": true, "untracked": "all" }
```

```text
work | indeks 1 | robocze 1 | nieśledzone 1 | konflikty 0
indeks
  ./: M README.md +1 -1
robocze
  src/: M calc.ts +4 -2
nieśledzone
  notes/: zadania.txt
```

Dwa drzewa robocze jednym wywołaniem:

```json
{ "repos": ["/repo/projekt", "/repo/projekt-wt"] }
```

```text
/repo/projekt
work | indeks 0 | robocze 0 | nieśledzone 0 | konflikty 0

/repo/projekt-wt
eksperyment | indeks 0 | robocze 0 | nieśledzone 0 | konflikty 0
```

Wybrane pola danych:

```json
{ "repo": "/repo/projekt", "fields": ["branch", "untracked"] }
```

```text
{"branch":"work","untracked":["notes/"]}
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` o tym samym identyfikatorze. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); wynik ucięty kończy się wierszem `[pominięto N zn.; pełny wynik: …]`, a pełny wynik zawsze leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta: nie zmienia plików, indeksu ani gałęzi, więc nie ma podglądu zmiany ani cofania.
- Odczyt nie wykonuje kodu z repozytorium: haki, monitor plików i sterowniki filtrów z konfiguracji repozytorium są wyłączone; polecenie git ma limit czasu 30 s.
- Znacznik `[… w toku]` podaje rozpoczętą operację git (merge, rebase, cherry-pick, revert, bisect); `GitCommit` odmawia do jej zakończenia.

## Pułapki i typowe błędy

- `ERR not_found: Brak repozytorium git w: /tmp. Wskaż w polu repo katalog repozytorium.` — katalog nie leży w repozytorium; wskaż w `repo` katalog repozytorium.
- Ścieżka nieistniejąca albo ścieżka pliku jest zastępowana katalogiem nadrzędnym: `repo` wskazujące nieistniejący wpis w repozytorium daje stan tego repozytorium bez błędu. `ERR not_found: Katalog nie istnieje: …` pojawia się dopiero wtedy, gdy nie istnieje także katalog nadrzędny.
- `ERR invalid_argument: limit: najmniej 1` — wartość spoza zakresu 1–5000; wywołanie jest odrzucane przed uruchomieniem.
- Parametr `repos` zastępuje `repo`: podanie obu daje stan wyłącznie repozytoriów z `repos`.
- Przy `untracked: "normal"` nowy katalog liczy się jako jedna pozycja (`notes/`), niezależnie od liczby plików w środku; liczbę plików podaje `untracked: "all"`.
- Plik zmieniony częściowo w indeksie i częściowo roboczo występuje w obu sekcjach; liczniki nagłówka sumują pozycje sekcji, a nie różne pliki.
- Strzałki `↑N ↓M` pojawiają się wyłącznie, gdy gałąź ma ustawioną gałąź zdalną; narzędzie nie pobiera zmian z repozytorium zdalnego, więc liczby opisują stan ostatniego pobrania.
- Przy odłączonym HEAD nagłówek zaczyna się od `(HEAD odłączony a1b2c3d)`.

## Narzędzia powiązane

- `GitDiff` — treść zmian wykazanych przez `GitStatus`; z `staged: true` dla sekcji `indeks`.
- `GitLog` — historia rewizji; `GitStatus` opisuje wyłącznie stan niezapisany.
- `GitStage` — zmiana zawartości indeksu, schowek i odrzucanie zmian roboczych wykazanych w sekcjach `indeks` i `robocze`.
- `GitBranch` — wykaz, tworzenie i przełączanie gałęzi.
- `GitCommit` — rewizja zmian; przed nią `GitStatus` potwierdza zakres plików.
- `Stat` — metadane wskazanych ścieżek z kolumną `git`, gdy stan całego repozytorium nie jest potrzebny.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
