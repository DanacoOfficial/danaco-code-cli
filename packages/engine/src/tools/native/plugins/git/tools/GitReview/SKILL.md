---
name: git-review
description: "Samokontrola zmian przed rewizją: werdykt BLOKADA, UWAGI albo CZYSTO oraz znaleziska z plikiem i wierszem — pliki poza zakresem zapisu, znaczniki konfliktu, końcowe białe znaki, pozostawiona diagnostyka, brak zmian w testach i format komunikatu rewizji. Używaj, gdy pada „sprawdź zmiany przed commitem”, „czy mogę to zatwierdzić”, „sprawdź komunikat rewizji”, oraz po zakończeniu pracy, przed wywołaniem GitCommit."
license: "Plik LICENSE pluginu git"
metadata:
  tool: GitReview
  plugin: git
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/git/tools/GitReview/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# GitReview — samokontrola zmian przed rewizją

## Do czego służy

`GitReview` sprawdza zmiany w repozytorium git i zwraca werdykt: `BLOKADA` (jest znalezisko blokujące), `UWAGI` (są wyłącznie uwagi) albo `CZYSTO`. Pierwszy wiersz ma postać `WERDYKT: blokujące N, uwagi N | pliki N +A -R`, kolejne wiersze to znaleziska `B plik:wiersz rodzaj: opis` (blokujące) i `U plik:wiersz rodzaj: opis` (uwagi); znalezisko dotyczące całego pliku ma samą ścieżkę bez numeru wiersza. Domyślnie sprawdzane są wszystkie zmiany od HEAD do stanu roboczego razem z plikami nieśledzonymi; można też sprawdzić sam indeks, same zmiany niezaindeksowane albo różnicę rewizji. Narzędzie niczego nie zmienia i niczego nie blokuje: te same kontrole `GitCommit` wykonuje sam przed zapisem.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| ocena zmian przed rewizją: zakres zapisu, konflikty, styl, testy | `GitReview` |
| sprawdzenie komunikatu planowanej rewizji | `GitReview` z `message` |
| ocena zmian całej gałęzi względem gałęzi głównej | `GitReview` z `base` |
| przeczytanie treści zmian | `GitDiff` |
| wykaz zmienionych plików | `GitStatus` |
| zapis rewizji (z tą samą samokontrolą wbudowaną) | `GitCommit` |
| wycofanie znalezionego fragmentu ze zmian | `GitStage` z poleceniem `restore` albo `unstage` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie bez parametrów wykonuje wszystkie kontrole na wszystkich zmianach.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `repo` | string | nie | Katalog w repozytorium (także podkatalog). Domyślnie katalog roboczy wywołania. |
| `paths` | array<string> | nie | Pliki i katalogi zawężające kontrolę, najwyżej 200. Domyślnie całe repozytorium. |
| `scope` | `all`, `staged`, `working` | nie | Zakres zmian: `all` to różnica od HEAD do stanu roboczego razem z plikami nieśledzonymi; `staged` to indeks; `working` to zmiany niezaindeksowane i pliki nieśledzone. Bez znaczenia, gdy podano `base`. Domyślnie `all`. |
| `base` | string | nie | Rewizja wyjściowa: kontrola różnicy od `base` do stanu roboczego (bez plików nieśledzonych) zamiast zmian z `scope`. Domyślnie brak. |
| `target` | string | nie | Rewizja docelowa; wymaga `base`. Kontrola różnicy między dwiema rewizjami. Domyślnie brak. |
| `message` | string | nie | Komunikat planowanej rewizji do sprawdzenia formatu. Bez tego parametru kontrola `message` nie daje znalezisk. Domyślnie brak. |
| `write_scope` | array<string> | nie | Katalogi i pliki dozwolonego zakresu zapisu, najwyżej 50, względem korzenia repozytorium albo bezwzględne; każdy zmieniony plik spoza zakresu jest znaleziskiem blokującym. Domyślnie zakres z ustawień Operatora (`DANACO_CODE_CLI_TOOLS_GIT_WRITE_SCOPE`), a bez ustawienia brak kontroli zakresu. |
| `checks` | array | nie | Wykonywane kontrole, wartości `scope`, `tests`, `message`, `style`. Domyślnie wszystkie. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | `quiet` zwraca sam wiersz werdyktu. Domyślnie `normal`. |
| `format` | `text`, `json` | nie | `json` zwraca dane strukturalne. Domyślnie `text`. |
| `fields` | array<string> | nie | Nazwy pól danych do zwrócenia, najwyżej 30; podanie pól samo wybiera wynik `json`. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Kontrole i ich znaleziska:

| Kontrola | Rodzaj znaleziska | Waga | Co wykrywa |
|---|---|---|---|
| `scope` | `zakres` | blokujące | plik poza zakresem zapisu |
| `style` | `konflikt` | blokujące | znacznik konfliktu scalania (`<<<<<<<`, `>>>>>>>`) w dodanym wierszu |
| `style` | `białe-znaki` | uwaga | końcowe białe znaki w dodanych wierszach (poza plikami `.md`) |
| `style` | `diagnostyka` | uwaga | pozostawione `console.log(`, `console.debug(`, `debugger`, `dbg!(`, `pdb.set_trace(`, `breakpoint()` w plikach kodu |
| `style` | `koniec-pliku` | uwaga | brak znaku nowego wiersza na końcu pliku |
| `tests` | `testy` | uwaga | zmieniony plik kodu bez zmiany w testach o pasującej nazwie: `brak testów do zmienionego kodu` albo `testy niezmienione: ścieżka` |
| `message` | `komunikat` | blokujące | nagłówek niezgodny z Conventional Commits |
| `message` | `komunikat` | uwaga | brak zakresu w nagłówku, nagłówek dłuższy niż 72 znaki (ustawienie Operatora `DANACO_CODE_CLI_TOOLS_GIT_SUBJECT_MAX`), temat zakończony kropką, temat od wielkiej litery, brak pustego wiersza po nagłówku |

Pola danych: `root`, `verdict`, `blocked`, `blocking`, `warnings`, `findings` (pozycje z polami `severity` o wartości `block` albo `warn`, `type`, `file`, `line`, `detail`), `files`, `added`, `removed`. Znaleziska komunikatu mają plik `(komunikat)` i wiersz 1; znalezisko dotyczące całego pliku ma `line` równe 0.

## Przykłady

Wszystkie zmiany, bez komunikatu:

```json
{ "repo": "/repo/projekt" }
```

```text
UWAGI: blokujące 0, uwagi 1 | pliki 3 +5 -3
U src/calc.ts testy: testy niezmienione: src/calc.test.ts
```

Zmiany ze znacznikiem konfliktu scalania:

```json
{ "repo": "/repo/projekt" }
```

```text
BLOKADA: blokujące 1, uwagi 2 | pliki 4 +5 -2
B src/config.ts:1 konflikt: znacznik konfliktu scalania
U src/calc.ts testy: testy niezmienione: src/calc.test.ts
U src/config.ts testy: brak testów do zmienionego kodu
```

Zakres zapisu ograniczony do katalogu `src`:

```json
{ "repo": "/repo/projekt", "write_scope": ["src"] }
```

```text
BLOKADA: blokujące 2, uwagi 1 | pliki 3 +5 -3
B README.md zakres: poza zakresem zapisu: src
B notes/zadania.txt zakres: poza zakresem zapisu: src
U src/calc.ts testy: testy niezmienione: src/calc.test.ts
```

Sam komunikat planowanej rewizji:

```json
{ "repo": "/repo/projekt", "message": "feat: Dodaj rzecz.", "checks": ["message"] }
```

```text
UWAGI: blokujące 0, uwagi 3 | pliki 1 +3 -2
U (komunikat):1 komunikat: brak zakresu w nagłówku
U (komunikat):1 komunikat: temat zakończony kropką
U (komunikat):1 komunikat: temat zaczyna się wielką literą
```

Indeks z poprawnym komunikatem:

```json
{ "repo": "/repo/projekt", "message": "fix(calc): popraw wersję", "scope": "staged", "checks": ["message", "style"] }
```

```text
CZYSTO: blokujące 0, uwagi 0 | pliki 1 +1 -1
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` o tym samym identyfikatorze. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); wynik ucięty kończy się wierszem `[pominięto N zn.; pełny wynik: …]`, a pełny wynik zawsze leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta: nie zmienia plików ani indeksu i nie uruchamia testów; kontrola `tests` porównuje nazwy plików.
- Werdykt `BLOKADA` jest zwykłym wynikiem, nie błędem; znaleziska blokujące stoją przed uwagami.
- Sprawdzane są wyłącznie wiersze dodane; treść istniejąca przed zmianą nie daje znalezisk.
- Pliki nieśledzone są sprawdzane jak dodane w całości: najwyżej 300 plików, każdy do 512 KB.
- `GitCommit` wykonuje te same kontrole przed zapisem: znalezisko blokujące wstrzymuje rewizję alarmem, uwagi nie wstrzymują.

## Pułapki i typowe błędy

- `ERR invalid_argument: Pole target wymaga pola base.` — podano `target` bez `base`.
- `ERR invalid_argument: Pole base nie wskazuje rewizji: …` — nazwa nie jest rewizją.
- Bez parametru `message` komunikat nie jest sprawdzany, mimo że kontrola `message` należy do domyślnych; podaj tekst planowanej rewizji.
- Kontrola zakresu działa wyłącznie z `write_scope` albo z ustawieniem Operatora; bez nich żaden plik nie jest „poza zakresem”.
- Uwaga `testy` wynika z porównania nazw (plik `calc.ts` oraz test z `calc` w nazwie) i nie mówi nic o wyniku testów; plik o nazwie ogólnej (`index`, `main`, `utils`, `common`) jest kojarzony po nazwie katalogu.
- Z `scope: "staged"` pliki nieśledzone i zmiany niezaindeksowane nie są sprawdzane; błąd poza indeksem pozostanie niezauważony do czasu jego dodania.
- Klucz znaleziska do potwierdzenia w `GitCommit` to `plik:wiersz` (na przykład `src/config.ts:1`), a dla znaleziska całego pliku sama ścieżka.
- Wynik `CZYSTO` nie zastępuje przeczytania zmian: narzędzie nie ocenia poprawności kodu.

## Narzędzia powiązane

- `GitCommit` — zapis rewizji; wykonuje te same kontrole i wstrzymuje zapis alarmem, a znaleziska potwierdza się w nim parametrem `intended`.
- `GitDiff` — treść zmian, do których odnoszą się znaleziska.
- `GitStatus` — wykaz plików objętych kontrolą.
- `GitStage` — wycofanie znalezionego fragmentu: `unstage` zdejmuje go z indeksu, `restore` odrzuca z plików roboczych.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
