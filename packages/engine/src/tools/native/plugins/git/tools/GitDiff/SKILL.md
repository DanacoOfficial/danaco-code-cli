---
name: git-diff
description: "Treść zmian w repozytorium git: zmiany robocze, zmiany w indeksie albo różnica między rewizjami, w zwięzłej postaci z wierszem sumy, zestawieniem plików i fragmentami; zawężenie do ścieżek albo jednej funkcji, różnica na poziomie słów, pomijanie białych znaków i bloków przeniesionych. Używaj, gdy pada „pokaż zmiany”, „co zostało zmienione”, „pokaż diff”, „czym różni się gałąź od main”, „co jest w indeksie”, oraz przed rewizją do przeczytania własnych zmian."
license: "Plik LICENSE pluginu git"
metadata:
  tool: GitDiff
  plugin: git
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/git/tools/GitDiff/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# GitDiff — treść zmian roboczych, indeksu i różnic między rewizjami

## Do czego służy

`GitDiff` pokazuje różnice w repozytorium git: bez parametrów zmiany robocze względem indeksu, z `staged` zmiany w indeksie względem HEAD, z `base` różnicę od rewizji do stanu roboczego, a z `base` i `target` różnicę między dwiema rewizjami. Wynik zaczyna się wierszem sumy `pliki N | +A -R`, po nim stoi zestawienie plików (`M src/calc.ts +3 -2`) i fragmenty zmian bez nagłówków git. Pliki generowane, blokady zależności i pliki binarne zajmują jeden wiersz. Narzędzie niczego nie zmienia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| treść zmian roboczych albo zaindeksowanych | `GitDiff` (z `staged: true` dla indeksu) |
| różnica między gałęziami albo rewizjami | `GitDiff` z `base` i `target` |
| zmiany jednej funkcji, klasy albo klucza | `GitDiff` z `symbol` i jednym plikiem w `paths` |
| sam wykaz zmienionych plików i stan gałęzi | `GitStatus` |
| zmiany wprowadzone przez jedną rewizję razem z jej komunikatem | `GitShow` |
| treść pliku w dawnej rewizji | `GitShow` z `file` |
| lista rewizji | `GitLog` |
| ocena zmian: zakres zapisu, znaczniki konfliktu | `GitReview` |
| fragmenty z identyfikatorami do indeksowania albo odrzucenia | `GitStage` z poleceniem `list` |
| różnica względem punktu kontrolnego | `GitCheckpoint` z poleceniem `compare` |

## Polecenia i parametry

Narzędzie nie ma poleceń. Zakres różnicy wyznaczają `staged`, `base` i `target`:

| Parametry | Porównanie |
|---|---|
| brak | indeks porównany z plikami roboczymi (zmiany niezaindeksowane) |
| `staged: true` | HEAD porównany z indeksem |
| `base` | rewizja `base` porównana z plikami roboczymi |
| `base` i `staged: true` | rewizja `base` porównana z indeksem |
| `base` i `target` | rewizja `base` porównana z rewizją `target` |

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `repo` | string | nie | Katalog w repozytorium (także podkatalog). Domyślnie katalog roboczy wywołania. |
| `paths` | array<string> | nie | Pliki i katalogi zawężające wynik, względem korzenia repozytorium albo bezwzględne, najwyżej 200. Domyślnie całe repozytorium. |
| `staged` | boolean | nie | Różnica indeksu zamiast zmian roboczych; wyklucza `target`. Domyślnie `false`. |
| `base` | string | nie | Rewizja wyjściowa: skrót, gałąź, znacznik albo zapis typu `HEAD~2`. Domyślnie brak. |
| `target` | string | nie | Rewizja docelowa; wymaga `base`. Domyślnie brak. |
| `stat` | boolean | nie | Samo zestawienie: wiersz sumy i wiersze plików, bez fragmentów; plik pełnej różnicy nie powstaje (`diff_path` pusty); litera stanu pliku to `A` (dodany), `D` (usunięty), `M` (zmieniony) albo `R` (zmiana nazwy), jak w pełnej różnicy. Domyślnie `false`. |
| `context` | integer | nie | Liczba wierszy kontekstu wokół zmiany, od 0 do 200. Domyślnie 3. |
| `function_context` | boolean | nie | Rozszerza każdy fragment do całej funkcji, w której leży zmiana. Domyślnie `false`. |
| `symbol` | string | nie | Nazwa albo ścieżka elementu (funkcja, klasa, klucz): zostają fragmenty leżące w jego granicach, a suma liczy tylko je. Granice pochodzą z nowej strony różnicy: z rewizji `target`, z indeksu (`staged`) albo z pliku roboczego. Wymaga dokładnie jednego pliku w `paths`. Domyślnie brak. |
| `word_diff` | boolean | nie | Różnica na poziomie słów w zapisie `[-stare-]{+nowe+}`, dla dokumentów i długich wierszy; wiersz sumy ma wtedy jednostkę `słowa` i liczy zmienione segmenty. Domyślnie `false`. |
| `ignore_whitespace` | boolean | nie | Pomija zmiany samych białych znaków. Domyślnie `false`. |
| `ignore_moved` | boolean | nie | Blok co najmniej 3 wierszy usunięty w jednym miejscu i dodany w innym zastępuje wierszem `~ przeniesiono N w. → plik:wiersz`; suma dostaje dopisek `przeniesione bloki N`. Nie działa razem z `word_diff`. Domyślnie `false`. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | `quiet` zwraca sam wiersz sumy; `verbose` dopisuje na końcu wiersz `pełna różnica: ścieżka`, gdy plik różnicy powstał (nie powstaje przy `stat: true` bez `symbol` ani przy braku zmian). Domyślnie `normal`. |
| `format` | `text`, `json` | nie | `json` zwraca dane strukturalne bez treści fragmentów. Domyślnie `text`. |
| `fields` | array<string> | nie | Nazwy pól danych do zwrócenia, najwyżej 30; podanie pól samo wybiera wynik `json`. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Pola danych: `root`, `unit` (`lines` albo `words`), `files` (pozycje z polami `path`, `from`, `status`, `binary`, `added`, `removed`, `hunks`), `added`, `removed`, `diff_path`.

Postać tekstu: przy jednym pliku fragmenty stoją bezpośrednio po wierszu pliku; przy wielu plikach każdy blok fragmentów poprzedza wiersz `--- ścieżka`. Plik zwinięty ma dopisek, na przykład `A bun.lock +2 -0 (zwinięty: blokada zależności)`.

## Przykłady

Zmiany robocze całego repozytorium:

```json
{ "repo": "/repo/projekt" }
```

```text
pliki 1 | +3 -2
M src/calc.ts +3 -2
@@ -2,7 +2,7 @@ export function add(a: number, b: number): number {
   return a + b;
 }
 
-export const VERSION = "1.0.0";
+export const VERSION = "1.1.0";
 
 export function describe(): string {
   return "kalkulator " + VERSION;
@@ -13,5 +13,6 @@ export function clamp(value: number, low: number, high: number): number {
 }
 
 export function mul(a: number, b: number): number {
-  return a * b;
+  const product = a * b;
+  return product;
 }
```

Zmiany jednej funkcji w tym samym pliku:

```json
{ "repo": "/repo/projekt", "paths": ["src/calc.ts"], "symbol": "mul" }
```

```text
pliki 1 | +2 -1
M src/calc.ts +2 -1
@@ -13,5 +13,6 @@ export function clamp(value: number, low: number, high: number): number {
 }
 
 export function mul(a: number, b: number): number {
-  return a * b;
+  const product = a * b;
+  return product;
 }
```

Zestawienie różnicy między dwiema rewizjami:

```json
{ "repo": "/repo/projekt", "base": "HEAD~2", "target": "HEAD", "stat": true }
```

```text
pliki 1 | +1 -0
A b.txt +1 -0
```

Plik `b.txt` został w tym zakresie dodany, więc zestawienie `stat` oznacza go literą `A`, tak samo jak pełna różnica.

Różnica słów w zmianach zaindeksowanych:

```json
{ "repo": "/repo/projekt", "staged": true, "word_diff": true }
```

```text
pliki 1 | słowa +1 -1
M README.md +1 -1
@@ -1,3 +1,3 @@
# Projekt

Kalkulator z [-dodawaniem.-]{+dodawaniem i mnożeniem.+}
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` o tym samym identyfikatorze. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); wynik ucięty kończy się wierszem `[pominięto N zn.; pełny wynik: …]`, a pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, a pełna różnica w formacie git w `$DANACO_SESSION/native/git/diffs/work-N.diff` (pole `diff_path`; pusty przy `stat: true` i przy braku zmian). Dużą różnicę zaczynaj od `stat: true`, potem zawężaj przez `paths` albo `symbol`.
- Narzędzie wyłącznie czyta: nie zmienia plików, indeksu ani gałęzi, więc nie ma podglądu zmiany ani cofania.
- Odczyt nie wykonuje kodu z repozytorium: zewnętrzne programy różnic, haki i sterowniki filtrów są wyłączone; polecenie git ma limit czasu 30 s.
- Zmiany nazw plików są wykrywane: plik o statusie `R` ma w danych pole `from`.

## Pułapki i typowe błędy

- Wywołanie bez parametrów nie pokazuje zmian już dodanych do indeksu ani plików nieśledzonych: wynik `brak zmian` przy niepustym `GitStatus` oznacza zwykle, że zmiany są w indeksie (`staged: true`) albo plik jest nowy i nieśledzony.
- `ERR invalid_argument: Pole target wymaga pola base.` — podano `target` bez `base`. `ERR invalid_argument: Pole staged wyklucza pole target.` — indeksu nie porównuje się z rewizją docelową.
- `ERR invalid_argument: Pole base nie wskazuje rewizji: "nieznana".` — nazwa nie jest rewizją; sprawdź ją w `GitLog` albo `GitBranch`.
- `ERR invalid_argument: Pole symbol wymaga dokładnie jednego pliku w polu paths.` — `symbol` działa na jednym pliku.
- `ERR element_not_found: Brak elementu brak. Dostępne: add, VERSION, describe, clamp, mul.` — elementu nie ma w nowej stronie różnicy (także gdy został usunięty); użyj nazwy z wykazu.
- `ERR invalid_argument: Ścieżka leży poza repozytorium: /etc/hosts.` — `paths` przyjmuje wyłącznie ścieżki z repozytorium.
- Wynik `format: "json"` nie zawiera treści fragmentów; treść jest w tekście wyniku i w pliku `diff_path`.

## Narzędzia powiązane

- `GitStatus` — wykaz zmienionych plików i stan gałęzi; wskazuje, czy patrzeć na zmiany robocze, czy na indeks.
- `GitShow` — zmiany jednej rewizji razem z komunikatem oraz treść pliku w rewizji.
- `GitLog` — wyszukanie rewizji, które potem trafiają do `base` i `target`.
- `GitReview` — ocena tych samych zmian pod kątem zakresu zapisu i stylu.
- `GitStage` — fragmenty zmian z identyfikatorami oraz ich indeksowanie i odrzucanie.
- `GitCheckpoint` — różnica względem punktu kontrolnego zamiast rewizji.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
