---
name: git-log
description: "Historia rewizji repozytorium git w wierszach „skrót data temat (autor)” z filtrami zakresu, ścieżek, autora, dat, komunikatu i treści zmian, ze śledzeniem zmian nazwy pliku, historią jednej funkcji, liczbami wierszy i licznikami według typu, autora albo dnia. Używaj, gdy pada „pokaż historię”, „ostatnie rewizje”, „kto to zmienił”, „kiedy dodano tę funkcję”, „która rewizja wprowadziła ten napis”, „jak wyglądają komunikaty w tym repozytorium”."
license: "Plik LICENSE pluginu git"
metadata:
  tool: GitLog
  plugin: git
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/git/tools/GitLog/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# GitLog — historia rewizji z filtrami

## Do czego służy

`GitLog` zwraca historię rewizji repozytorium git od najnowszej, po jednym wierszu na rewizję: `skrót data temat (autor)`, z odwołaniami w nawiasach kwadratowych (`[HEAD -> work]`). Filtry zawężają historię do zakresu rewizji, ścieżek, autora, dat, treści komunikatu, treści zmian albo jednego elementu kodu. Wynik jest stronicowany: ostatni wiersz `dalej: skip=N` oznacza, że istnieje kolejna strona. Narzędzie niczego nie zmienia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| lista ostatnich rewizji, konwencja komunikatów | `GitLog` |
| rewizje dotyczące pliku, katalogu, autora albo okresu | `GitLog` z `paths`, `author`, `since`, `until` |
| rewizja, która dodała albo usunęła napis w treści plików | `GitLog` z `pickaxe` albo `regex` |
| historia jednej funkcji | `GitLog` z `symbol` i jednym plikiem w `paths` |
| liczba rewizji według typu, autora albo dnia | `GitLog` z `group_by` |
| komunikat i zmiany konkretnej rewizji | `GitShow` |
| różnica między dwiema rewizjami albo gałęziami | `GitDiff` z `base` i `target` |
| wykaz gałęzi z ostatnią rewizją każdej | `GitBranch` |
| stan niezapisanych zmian | `GitStatus` |
| wystąpienia napisu w bieżącej treści plików | `SearchContent` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie bez parametrów zwraca 30 najnowszych rewizji osiągalnych z HEAD. Filtry łączą się koniunkcją.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `repo` | string | nie | Katalog w repozytorium (także podkatalog). Domyślnie katalog roboczy wywołania. |
| `paths` | array<string> | nie | Pliki i katalogi: zostają rewizje zmieniające te ścieżki; najwyżej 200. Domyślnie całe repozytorium. |
| `range` | string | nie | Rewizja albo zakres: `work` (historia gałęzi), `main..work` (rewizje z `work` nieobecne w `main`), `HEAD~5..HEAD`. Domyślnie HEAD. |
| `author` | string | nie | Wyrażenie regularne dopasowywane do nazwy i adresu autora. Domyślnie brak. |
| `since` | string | nie | Rewizje od daty: `RRRR-MM-DD` albo zapis względny `2 weeks ago`. Domyślnie brak. |
| `until` | string | nie | Rewizje do daty, w tym samym zapisie. Domyślnie brak. |
| `grep` | string | nie | Rozszerzone wyrażenie regularne dopasowywane do komunikatu rewizji (`^fix`). Domyślnie brak. |
| `pickaxe` | string | nie | Napis dosłowny: zostają rewizje, które zmieniły liczbę jego wystąpień w treści plików, czyli dodały go albo usunęły. Domyślnie brak. |
| `regex` | string | nie | Wyrażenie regularne: zostają rewizje, których dodane albo usunięte wiersze do niego pasują. Domyślnie brak. |
| `follow` | boolean | nie | Śledzi historię pliku przez zmiany nazwy; wymaga dokładnie jednego pliku w `paths`. Domyślnie `false`. |
| `symbol` | string | nie | Nazwa albo ścieżka elementu (funkcja, klasa, klucz): zostają rewizje zmieniające jego wiersze. Granice elementu pochodzą z pliku w rewizji końcowej zakresu. Wymaga dokładnie jednego pliku w `paths`; wyklucza `follow` i `stat`. Domyślnie brak. |
| `stat` | boolean | nie | Dopisuje do każdej rewizji `\| pliki N +A -R`. Domyślnie `false`. |
| `group_by` | `type`, `author`, `day` | nie | Zamiast listy zwraca wiersz `rewizje N` i liczniki malejąco: `type` według typu Conventional Commits (komunikat bez typu trafia do `inne`), `author` według autora, `day` według dnia. Liczy rewizje bieżącej strony. Domyślnie brak. |
| `max_count` | integer | nie | Liczba rewizji na stronie, od 1 do 500; wartość większą niż ustawienie Operatora `DANACO_CODE_CLI_TOOLS_GIT_LOG_MAX_COUNT_MAX` (domyślnie 500) narzędzie obniża do niego. Domyślnie 30 (ustawienie `DANACO_CODE_CLI_TOOLS_GIT_LOG_MAX_COUNT_DEFAULT`). |
| `skip` | integer | nie | Liczba pomijanych rewizji, od 0 do 1000000; wartość bierze się z wiersza `dalej: skip=N`. Domyślnie 0. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | `quiet`: `skrót temat`; `normal`: `skrót data temat (autor) [odwołania]`; `verbose`: pełny skrót, data z godziną, autor z adresem. Domyślnie `normal`. |
| `format` | `text`, `json` | nie | `json` zwraca dane strukturalne. Domyślnie `text`. |
| `fields` | array<string> | nie | Nazwy pól danych do zwrócenia, najwyżej 30; podanie pól samo wybiera wynik `json`. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Pola danych: `root`, `count`, `entries` (pozycje z polami `hash`, `short`, `author`, `email`, `date`, `subject`, `refs`, `files`, `added`, `removed`), `groups` (obiekt liczników albo `null`), `next_skip` (liczba albo `null`). Pola `files`, `added` i `removed` są wypełniane wyłącznie z `stat: true`.

## Przykłady

Ostatnie rewizje:

```json
{ "repo": "/repo/projekt" }
```

```text
a7dfa70 RRRR-MM-DD fix(calc): popraw sumowanie (Tester) [HEAD -> work]
9f61f98 RRRR-MM-DD feat(calc): dodaj mnożenie (Tester)
a19941d RRRR-MM-DD chore(init): dodaj pliki początkowe (Tester)
```

Dwie rewizje z liczbami wierszy; wynik wskazuje kolejną stronę:

```json
{ "repo": "/repo/projekt", "stat": true, "max_count": 2 }
```

```text
a7dfa70 RRRR-MM-DD fix(calc): popraw sumowanie (Tester) [HEAD -> work] | pliki 1 +1 -1
9f61f98 RRRR-MM-DD feat(calc): dodaj mnożenie (Tester) | pliki 1 +4 -0
dalej: skip=2
```

Historia jednej funkcji:

```json
{ "repo": "/repo/projekt", "paths": ["src/calc.ts"], "symbol": "add" }
```

```text
a7dfa70 RRRR-MM-DD fix(calc): popraw sumowanie (Tester) [HEAD -> work]
a19941d RRRR-MM-DD chore(init): dodaj pliki początkowe (Tester)
```

Rewizja, która wprowadziła napis `mul`:

```json
{ "repo": "/repo/projekt", "pickaxe": "mul" }
```

```text
9f61f98 RRRR-MM-DD feat(calc): dodaj mnożenie (Tester)
```

Liczniki według typu rewizji:

```json
{ "repo": "/repo/projekt", "group_by": "type" }
```

```text
rewizje 3
chore 1
feat 1
fix 1
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` o tym samym identyfikatorze. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`), co odpowiada kilkunastu wierszom rewizji; wynik ucięty kończy się wierszem `[pominięto N zn.; pełny wynik: …]`, a pełny wynik zawsze leży w `$DANACO_SESSION/native/results/work-N.txt`. Zamiast podnosić limit, zawężaj historię filtrami albo użyj `verbosity: "quiet"`.
- Narzędzie wyłącznie czyta: nie zmienia plików, indeksu ani gałęzi, więc nie ma podglądu zmiany ani cofania.
- Odczyt nie wykonuje kodu z repozytorium; polecenie git ma limit czasu 30 s.
- Repozytorium bez rewizji oraz filtr bez trafień dają wynik `brak rewizji`, nie błąd.

## Pułapki i typowe błędy

- `ERR invalid_argument: Pole follow wymaga dokładnie jednego pliku w polu paths.` — `follow` śledzi jeden plik; katalog i lista plików są odrzucane.
- `ERR invalid_argument: Pole symbol wyklucza pola follow i stat.` — historia elementu nie łączy się z zestawieniem liczbowym ani ze śledzeniem nazw; liczby wierszy rewizji podaje potem `GitShow` z `stat`.
- `ERR element_not_found: Brak elementu … Dostępne: …` — elementu nie ma w pliku w rewizji końcowej zakresu; użyj nazwy z wykazu.
- `ERR invalid_argument: Pole range nie wskazuje rewizji: nieznana. Rewizje podaje GitLog bez pola range.` — `range` nie wskazuje rewizji; nazwy gałęzi podaje `GitBranch`.
- `ERR invalid_argument: Pole range zawiera niedozwoloną rewizję: "a b".` — rewizja zawiera znak spoza dozwolonych (litery, cyfry i `_./~^@{}+,-`) albo zaczyna się od `-`.
- `pickaxe` przyjmuje napis dosłowny i nie wykrywa rewizji, która tylko przeniosła wiersz z napisem; do dopasowania wzorca w zmienionych wierszach służy `regex`.
- `group_by` liczy wyłącznie rewizje bieżącej strony: przy historii dłuższej niż `max_count` podnieś `max_count` (najwyżej 500) albo zawęź okres.
- Wiersz `dalej: skip=N` pojawia się, gdy strona jest pełna; następna strona może być pusta (`brak rewizji`).
- Zmiany niezapisane w rewizji nie należą do historii: napis obecny tylko w plikach roboczych nie zostanie znaleziony.

## Narzędzia powiązane

- `GitShow` — komunikat, autor i zmiany rewizji znalezionej przez `GitLog`, także kilku rewizji naraz.
- `GitDiff` — różnica między rewizjami wybranymi z historii (`base`, `target`).
- `GitStatus` — stan zmian niezapisanych, których historia nie obejmuje.
- `GitBranch` — nazwy gałęzi do parametru `range`.
- `SearchContent` — wystąpienia napisu w bieżących plikach; `GitLog` z `pickaxe` wskazuje rewizję, która napis wprowadziła.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
