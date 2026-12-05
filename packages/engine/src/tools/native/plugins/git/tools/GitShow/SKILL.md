---
name: git-show
description: "Jedna albo kilka rewizji repozytorium git: autor, data, komunikat i zwięzła różnica, albo treść wskazanego pliku w stanie z danej rewizji, z zakresem wierszy. Używaj, gdy pada „pokaż tę rewizję”, „co zmienił ten commit”, „pokaż ostatnią rewizję”, „jak wyglądał ten plik wcześniej”, „pokaż plik z gałęzi main”, oraz po znalezieniu rewizji w historii."
license: "Plik LICENSE pluginu git"
metadata:
  tool: GitShow
  plugin: git
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/git/tools/GitShow/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# GitShow — rewizja z komunikatem i zmianami albo plik w rewizji

## Do czego służy

`GitShow` pokazuje rewizję repozytorium git: wiersz metadanych `skrót data autor [odwołania]`, temat i treść komunikatu, a po nich zwięzłą różnicę (wiersz sumy `pliki N | +A -R`, zestawienie plików, fragmenty). Parametr `revs` pokazuje kilka rewizji jednym wywołaniem. Z parametrem `file` narzędzie zwraca zamiast różnicy treść pliku w stanie z rewizji, z numerami wierszy i nagłówkiem `plik@skrót wiersze A–B z N`. Narzędzie niczego nie zmienia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| komunikat i zmiany jednej rewizji | `GitShow` |
| kilka rewizji jednym wywołaniem | `GitShow` z `revs` |
| treść pliku w dawnej rewizji albo na innej gałęzi | `GitShow` z `file` |
| lista rewizji do wyboru | `GitLog` |
| różnica między dwiema dowolnymi rewizjami albo gałęziami | `GitDiff` z `base` i `target` |
| zmiany niezapisane w rewizji | `GitDiff` |
| bieżąca treść pliku roboczego | `Read` |
| stan zapisany w punkcie kontrolnym | `GitCheckpoint` z poleceniem `compare` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie bez parametrów pokazuje rewizję HEAD.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `repo` | string | nie | Katalog w repozytorium (także podkatalog). Domyślnie katalog roboczy wywołania. |
| `rev` | string | nie | Rewizja: skrót, gałąź, znacznik albo zapis typu `HEAD~1`. Domyślnie HEAD. |
| `revs` | array<string> | nie | Kilka rewizji, najwyżej 20; zastępuje `rev`. Bloki rewizji rozdziela pusty wiersz. Domyślnie brak. |
| `paths` | array<string> | nie | Pliki i katalogi zawężające różnicę rewizji, najwyżej 200. Domyślnie wszystkie pliki rewizji. |
| `file` | string | nie | Plik, którego treść w rewizji ma być zwrócona zamiast różnicy; przy `revs` używana jest pierwsza rewizja. Domyślnie brak. |
| `offset` | integer | nie | Numer pierwszego wiersza treści pliku, od 1; działa z `file`. Domyślnie 1. |
| `limit` | integer | nie | Liczba wierszy treści pliku, od 1 do 5000; działa z `file`. Domyślnie 200. |
| `stat` | boolean | nie | Samo zestawienie plików bez fragmentów; plik różnicy nie powstaje (`diff_path` pusty); litera stanu pliku to `A`, `D`, `M` albo `R`, jak w pełnej różnicy. Domyślnie `false`. |
| `context` | integer | nie | Liczba wierszy kontekstu wokół zmiany, od 0 do 200. Domyślnie 3. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | `quiet`: metadane, temat i wiersz sumy; `normal`: dodatkowo treść komunikatu bez stopek podpisów i różnica; `verbose`: pełny skrót, data z godziną, adres autora i stopki `Signed-off-by` oraz `Co-Authored-By`. Domyślnie `normal`. |
| `format` | `text`, `json` | nie | `json` zwraca dane strukturalne bez treści fragmentów. Domyślnie `text`. |
| `fields` | array<string> | nie | Nazwy pól danych do zwrócenia, najwyżej 30; podanie pól samo wybiera wynik `json`. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Pola danych rewizji: `root`, `hash`, `short`, `author`, `email`, `date`, `subject`, `body`, `refs`, `files` (pozycje z polami `path`, `from`, `status`, `binary`, `added`, `removed`, `hunks`), `diff_path`. Z `revs` dane mają postać `{"root": …, "revisions": [...]}`. Z `file`: `root`, `rev`, `path`, `lines`, `offset`, `shown`, `next_offset` (numer wiersza kolejnej porcji albo `null`).

## Przykłady

Ostatnia rewizja:

```json
{ "repo": "/repo/projekt" }
```

```text
a7dfa70 RRRR-MM-DD Tester [HEAD -> work]
fix(calc): popraw sumowanie
pliki 1 | +1 -1
M src/calc.ts +1 -1
@@ -1,5 +1,5 @@
 export function add(a: number, b: number): number {
-  return a - b;
+  return a + b;
 }
 
 export const VERSION = "1.0.0";
```

Treść pliku sprzed dwóch rewizji, pierwsze cztery wiersze:

```json
{ "repo": "/repo/projekt", "rev": "HEAD~2", "file": "src/calc.ts", "limit": 4 }
```

```text
src/calc.ts@a19941d wiersze 1–4 z 15
1	export function add(a: number, b: number): number {
2	  return a - b;
3	}
4	
```

Dwie rewizje w skrócie:

```json
{ "repo": "/repo/projekt", "revs": ["HEAD", "HEAD~1"], "verbosity": "quiet" }
```

```text
a7dfa70 RRRR-MM-DD Tester [HEAD -> work]
fix(calc): popraw sumowanie
pliki 1 | +1 -1

9f61f98 RRRR-MM-DD Tester
feat(calc): dodaj mnożenie
pliki 1 | +4 -0
```

Samo zestawienie plików poprzedniej rewizji:

```json
{ "repo": "/repo/projekt", "rev": "HEAD~1", "stat": true }
```

```text
9f61f98 RRRR-MM-DD Tester
feat(calc): dodaj mnożenie
pliki 1 | +4 -0
M src/calc.ts +4 -0
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` o tym samym identyfikatorze. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); wynik ucięty kończy się wierszem `[pominięto N zn.; pełny wynik: …]`, a pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, a pełna różnica rewizji w `$DANACO_SESSION/native/git/diffs/work-N.diff` (pole `diff_path`; przy `revs` pliki `work-N-1.diff`, `work-N-2.diff`). Dużą rewizję zaczynaj od `stat: true`, potem zawężaj przez `paths`.
- Narzędzie wyłącznie czyta: nie zmienia plików, indeksu ani gałęzi i nie przełącza rewizji, więc nie ma podglądu zmiany ani cofania.
- Odczyt nie wykonuje kodu z repozytorium; polecenie git ma limit czasu 30 s.
- Pliki generowane, blokady zależności i pliki binarne zajmują jeden wiersz, na przykład `A bun.lock +2 -0 (zwinięty: blokada zależności)`.

## Pułapki i typowe błędy

- `ERR invalid_argument: Pole rev nie wskazuje rewizji: "nieznana".` — nazwa nie jest rewizją; skróty podaje `GitLog`, nazwy gałęzi `GitBranch`.
- `ERR git_failed: fatal: path 'brak.ts' does not exist in '…'` — pliku z `file` nie było w tej rewizji; sprawdź nazwę przez `GitShow` z `stat` albo `GitLog` z `follow`.
- `ERR invalid_argument: Pole offset=100 wykracza poza plik src/calc.ts (wierszy: 15).` — `offset` większy niż liczba wierszy pliku.
- Z `file` parametry `stat`, `context` i `paths` nie mają znaczenia, a z listy `revs` brana jest tylko pierwsza rewizja.
- Rewizja scalająca bez ręcznie rozwiązanych konfliktów nie ma własnej różnicy: wynik zawiera metadane i `brak zmian`; zmiany scalenia pokazuje `GitDiff` z `base` i `target`.
- Wynik `format: "json"` nie zawiera treści fragmentów; treść jest w tekście wyniku i w pliku `diff_path`.

## Narzędzia powiązane

- `GitLog` — wyszukanie rewizji; jej skrót trafia do `rev` albo `revs`.
- `GitDiff` — różnica między dwiema rewizjami oraz zmiany niezapisane; `GitShow` pokazuje zmianę względem rodzica rewizji.
- `Read` — bieżąca treść pliku roboczego; `GitShow` z `file` zwraca treść z rewizji.
- `GitCheckpoint` — stany robocze zapisane poza historią, których `GitShow` nie wypisuje w zwykłym trybie.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
