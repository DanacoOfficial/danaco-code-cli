---
name: search-file
description: "Wyszukiwanie plików i katalogów po nazwie: wzorzec glob, kilka wzorców naraz albo zapytanie rozmyte z rankingiem, filtr typu, czasu zmiany i głębokości, wykluczenia, widok listy, drzewa, liczników według katalogu i rozszerzenia oraz rozmiarów katalogów. Używaj, gdy pada „znajdź plik”, „gdzie leży plik”, „jakie pliki są w katalogu”, „pokaż strukturę projektu”, „co zmieniono w ostatniej godzinie”, „co zajmuje miejsce”."
license: "Plik LICENSE pluginu search"
metadata:
  tool: SearchFile
  plugin: search
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/search/tools/SearchFile/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# SearchFile — pliki i katalogi po nazwie

## Do czego służy

`SearchFile` zwraca pliki, katalogi albo dowiązania pasujące do wzorca glob (`pattern`, `patterns`) albo do zapytania rozmytego (`query`). Pierwszy wiersz wyniku to `<wspólny katalog> · <liczba wpisów>`, kolejne to ścieżki względem tego katalogu, domyślnie od ostatnio zmienionych. Zamiast listy narzędzie może zwrócić drzewo, liczniki według katalogu albo rozszerzenia, sumy rozmiarów katalogów albo samą liczbę. Treści plików nie czyta.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| pliki o znanym rozszerzeniu albo wzorcu nazwy | `SearchFile` z `pattern` |
| plik, którego nazwę pamiętasz w przybliżeniu | `SearchFile` z `query` |
| układ katalogów projektu | `SearchFile` z `view: "tree"` albo `group_by: "dir"` |
| pliki zmienione ostatnio | `SearchFile` z `newer_than` |
| największe katalogi | `SearchFile` z `view: "sizes"` |
| pliki zawierające dany tekst | `SearchContent` |
| plik, w którym zdefiniowano funkcję albo klasę | `SearchCode` |
| metadane znanych ścieżek (rozmiar, skrót, stan git) | `Stat` |
| treść znalezionego pliku | `Read` |

## Polecenia i parametry

Narzędzie nie ma poleceń. Schemat nie oznacza żadnego parametru jako wymaganego, ale wywołanie musi podać `pattern`, `patterns` albo `query`.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `pattern` | string | nie | Wzorzec glob do 1000 znaków: `*`, `**` (podkatalogi), `?`, `[abc]`, `{a,b}`. Wzorzec bez `**` obejmuje wyłącznie katalog startowy. |
| `patterns` | array<string> | nie | Do 10 wzorców w jednym wywołaniu; wynik w sekcjach `# wzorzec (liczba)`. |
| `query` | string | nie | Fragment nazwy do 200 znaków do dopasowania rozmytego (toleruje pominięte litery); zostawia wpisy pasujące i włącza `sort: "rank"`. |
| `path` | string | nie | Katalog startowy. Domyślnie katalog roboczy. |
| `type` | `f`, `d`, `l` | nie | Typ wpisu: plik, katalog albo dowiązanie. Domyślnie `f`. |
| `max_depth` | integer | nie | Największa głębokość podkatalogów; 0 bez limitu. Domyślnie 0. |
| `newer_than`, `older_than` | string | nie | Wpisy nowsze albo starsze niż: data ISO (`RRRR-MM-DD`), czas względny (`2h`, `7d`) albo ścieżka pliku wzorcowego. |
| `include_hidden` | boolean | nie | Uwzględnia wpisy o nazwie zaczynającej się kropką. Domyślnie `false`. |
| `respect_gitignore` | boolean | nie | Pomija pliki ignorowane przez git; działa dla `type: "f"` w repozytorium git. Domyślnie `true`. |
| `exclude` | array<string> | nie | Wzorce wykluczeń w składni gitignore, najwyżej 50; wzorzec z `!` przywraca wpis, rozstrzyga ostatni pasujący. |
| `exclude_preset` | array<string> | nie | Zestawy wykluczeń: `vcs` (`.git`, `.hg`, `.svn`, `.jj`), `deps` (`node_modules`, `.venv`, `vendor` i podobne), `build` (`dist`, `build`, `target`, `out`, `coverage` i podobne), `cache` (`__pycache__`, `.cache` i podobne) albo `none`. Domyślnie `vcs`. |
| `sort` | `mtime`, `name`, `size`, `rank` | nie | Klucz sortowania; `rank` to trafność względem `query`. Domyślnie `mtime`; `rank`, gdy podano `query`. |
| `order` | `asc`, `desc` | nie | Kierunek. Domyślnie `desc` dla `mtime`, `size` i `rank`, `asc` dla `name`. |
| `limit` | integer | nie | Wpisy na stronie; 0 bez limitu. Domyślnie 1000. |
| `offset` | integer | nie | Liczba pominiętych wpisów. Domyślnie 0. |
| `cursor` | string | nie | Wartość `cursor=N` z pierwszego wiersza poprzedniego wyniku; zwraca kolejną stronę. |
| `count_only` | boolean | nie | Sama liczba wpisów. Domyślnie `false`. |
| `group_by` | `dir`, `ext`, `none` | nie | Liczniki zamiast listy: według katalogu albo rozszerzenia; `none` zwraca listę. |
| `group_depth` | integer | nie | Głębokość grupowania katalogów dla `group_by: "dir"` i `view: "sizes"`, od 1 do 20. Domyślnie 1. |
| `columns` | array<string> | nie | Kolumny po ścieżce, rozdzielone tabulatorem: `size`, `mtime`, `mode`, `type`, `lines`. Domyślnie same ścieżki. |
| `path_style` | `absolute`, `relative`, `factored` | nie | Zapis ścieżek: bezwzględne, względem katalogu startowego albo ze wspólnym katalogiem podanym raz w pierwszym wierszu. Domyślnie `factored`. |
| `view` | `list`, `tree`, `sizes` | nie | `list`: lista; `tree`: drzewo z licznikami plików w katalogach; `sizes`: katalogi z sumą rozmiarów i liczbą plików, od największych. Domyślnie `list`. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość; `verbose` dodaje wiersz `@ etag=…`. Domyślnie `normal`. |
| `format` | `text`, `json` | nie | Postać wyniku. Domyślnie `text`. |
| `fields` | array<string> | nie | Pola wyniku w postaci `json`; pozostałe są pomijane. Domyślnie wszystkie. |
| `unchanged_since` | string | nie | Etag poprzedniego wyniku; zgodny daje `= bez zmian etag=…` bez listy. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

## Przykłady

Pliki TypeScript w całym drzewie:

```json
{ "pattern": "**/*.ts" }
```

```text
/work/app/ · 4 wpisy
tests/app.test.ts
src/util/format.ts
src/config.ts
src/app.ts
```

Nazwa podana niedokładnie:

```json
{ "query": "confg" }
```

```text
/work/app/src/ · 1 wpis
config.ts
```

Drzewo projektu:

```json
{ "pattern": "**/*", "view": "tree" }
```

```text
/work/app/ · 6 wpisów
docs/ (1)
 guide.md
package.json
src/ (3)
 app.ts
 config.ts
 util/ (1)
  format.ts
tests/ (1)
 app.test.ts
```

Kolumny rozmiaru i liczby wierszy, sortowanie po nazwie:

```json
{ "pattern": "**/*.ts", "columns": ["size", "lines"], "sort": "name" }
```

```text
/work/app/ · 4 wpisy
src/app.ts	317B	15
src/config.ts	172B	5
src/util/format.ts	117B	4
tests/app.test.ts	88B	2
```

Kilka wzorców naraz:

```json
{ "patterns": ["**/*.md", "**/*.json"] }
```

```text
/work/app/ · 2 wpisy
# **/*.md (1)
docs/guide.md
# **/*.json (1)
package.json
```

Rozmiary katalogów:

```json
{ "pattern": "**/*", "view": "sizes" }
```

```text
/work/app/ · 765B w 6 plikach
765B	6	./
606B	3	src/
88B	1	tests/
55B	1	docs/
```

Stronicowanie:

```json
{ "pattern": "**/*.ts", "limit": 2 }
```

```text
/work/app/ · 4 wpisy · 1–2 · cursor=2
tests/app.test.ts
src/util/format.ts
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (`max_chars`); pełna lista leży w `$DANACO_SESSION/native/results/work-N.txt`. Gdy lista przekracza limit, przed nią stoją liczniki katalogów, które pozwalają zawęzić następne wywołanie.
- Domyślnie pomijane są: wpisy ukryte, katalogi systemów kontroli wersji oraz pliki ignorowane przez git. Zmieniają to `include_hidden`, `exclude_preset` i `respect_gitignore`.
- Pierwszy wiersz podaje liczbę wszystkich wpisów; przy stronicowaniu także zakres i `cursor=N`.
- Narzędzie wyłącznie czyta nazwy i metadane: nie zmienia plików, nie ma podglądu zmiany ani cofania.

## Pułapki i typowe błędy

- Wzorzec `*.ts` obejmuje tylko katalog startowy. Wynik `brak wpisów dla *.ts w /work/app (wzorzec bez ** obejmuje tylko katalog startowy; podkatalogi: **/*.ts)` nie jest błędem; podaj `**/*.ts`.
- `ERR invalid_argument: Wymagane jest pattern, patterns albo query.`
- `ERR not_found: Katalog startowy nie istnieje: /work/app/brak.`; `ERR not_directory` — `path` wskazuje plik; metadane pliku zwraca `Stat`.
- `ERR invalid_argument: Pole newer_than nie jest datą ISO, czasem względnym ani istniejącym plikiem: wczoraj. Przykłady: RRRR-MM-DD, 2h, 7d.`
- Plik w katalogu ignorowanym przez git (na przykład `build/`) nie pojawia się w wyniku; `respect_gitignore: false` go pokazuje. Katalogi (`type: "d"`) nie podlegają temu filtrowi.
- Pliki o nazwie z kropką (`.gitignore`, `.env`) wymagają `include_hidden: true`.
- Domyślna kolejność to czas zmiany od najnowszych, nie alfabet; kolejność alfabetyczną daje `sort: "name"`.
- `query` dopasowuje nazwę, nie treść; tekst w plikach znajduje `SearchContent`.

## Narzędzia powiązane

- `SearchContent` — przeszukuje treść plików; `SearchFile` wyłącznie nazwy i metadane.
- `SearchCode` — znajduje definicje symboli i podaje plik z numerem wiersza.
- `Stat` — metadane ścieżek już znanych, ze skrótem i stanem git.
- `Read` — treść pliku wskazanego przez wynik wyszukiwania.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
