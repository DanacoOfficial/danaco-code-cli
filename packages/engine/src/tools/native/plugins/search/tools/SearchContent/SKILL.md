---
name: search-content
description: "Przeszukiwanie treści plików wyrażeniem regularnym albo tekstem dosłownym: pliki z trafieniami, wiersze z kontekstem, liczniki według pliku, katalogu i rozszerzenia, kilka wzorców naraz, zawężenie do kodu, komentarzy albo napisów, nazwa obejmującej funkcji. Używaj, gdy pada „gdzie jest używane”, „znajdź w kodzie”, „które pliki zawierają”, „ile razy występuje”, „pokaż wystąpienia z kontekstem”, „znajdź znaczniki zadań”."
license: "Plik LICENSE pluginu search"
metadata:
  tool: SearchContent
  plugin: search
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/search/tools/SearchContent/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# SearchContent — tekst w treści plików

## Do czego służy

`SearchContent` przeszukuje treść plików wyrażeniem regularnym ripgrep. Pierwszy wiersz wyniku to `<wspólny katalog> · <trafienia> w <pliki>`; dalej, zależnie od `output_mode`, lista plików z trafieniami (domyślnie), wiersze trafień pogrupowane według pliku (`wiersz: treść`, kontekst jako `wiersz- treść`) albo liczniki. Narzędzie rozpoznaje strefy składni, więc potrafi pominąć komentarze i napisy oraz podać funkcję obejmującą trafienie.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| które pliki zawierają tekst albo wzorzec | `SearchContent` |
| wiersze z trafieniami i ich otoczenie | `SearchContent` z `output_mode: "content"` i `-C` |
| liczba wystąpień według pliku, katalogu albo rozszerzenia | `SearchContent` z `output_mode: "count"` albo `count_by` |
| użycia nazwy wyłącznie w kodzie, bez komentarzy i napisów | `SearchContent` z `scope: "code"` |
| miejsce definicji funkcji, klasy albo typu | `SearchCode` |
| odwołania do symbolu rozstrzygane przez serwer języka | `Lsp` |
| pliki według nazwy albo rozszerzenia | `SearchFile` |
| okolice trafień w jednym znanym pliku | `Read` z `around` |
| zamiana znalezionych wystąpień | `Edit` |

## Polecenia i parametry

Narzędzie nie ma poleceń. Schemat nie oznacza żadnego parametru jako wymaganego, ale wywołanie musi podać `pattern` albo `patterns`.

Wzorzec i zakres:

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `pattern` | string | nie | Wyrażenie regularne ripgrep, do 5000 znaków. |
| `patterns` | array<string> | nie | Do 10 wyrażeń w jednym wywołaniu; pierwszy wiersz podaje liczniki na wzorzec (`total: 1, retries: 2`). |
| `fixed_strings` | boolean | nie | Traktuje wzorzec jako tekst dosłowny. Domyślnie `false`. |
| `-i` | boolean | nie | Ignoruje wielkość liter. Domyślnie `false`. |
| `multiline` | boolean | nie | Dopuszcza dopasowanie przez granice wierszy. Domyślnie `false`. |
| `path` | string | nie | Plik albo katalog do przeszukania. Domyślnie katalog roboczy. |
| `paths` | array<string> | nie | Dodatkowe pliki i katalogi, najwyżej 200. |
| `glob` | string | nie | Filtr nazw plików (`*.py`); kilka filtrów rozdziela spacja. |
| `type` | string | nie | Typ plików ripgrep (`ts`, `py`, `rust`, `md`). |
| `include_hidden` | boolean | nie | Przeszukuje także pliki i katalogi o nazwie z kropką. Domyślnie `false`. |
| `scope` | `code`, `comments`, `strings` | nie | Ogranicza trafienia do kodu, komentarzy albo napisów. Domyślnie brak ograniczenia. |

Postać wyniku:

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `output_mode` | `files_with_matches`, `content`, `count` | nie | Lista plików, wiersze trafień albo liczniki `plik:liczba`. Domyślnie `files_with_matches`. |
| `-C` | integer | nie | Wiersze kontekstu przed i po trafieniu, 0–100; tylko `content`. Domyślnie 0. |
| `-A`, `-B` | integer | nie | Wiersze kontekstu po i przed trafieniem, 0–100; tylko `content`. Domyślnie wartość `-C`. |
| `-n` | boolean | nie | Numery wierszy; tylko `content`. Domyślnie `true`. |
| `only_matching` | boolean | nie | Same dopasowane fragmenty; tylko `content`. Domyślnie `false`. |
| `enclosing` | boolean | nie | Przed trafieniami elementu dopisuje wiersz `▸ Klasa.metoda`. Domyślnie `false`. |
| `trim` | boolean | nie | Usuwa białe znaki z brzegów wierszy. Domyślnie `false`. |
| `dedupe_lines` | boolean | nie | Zwija identyczne wiersze z liczbą wystąpień. Domyślnie `false`. |
| `max_columns` | integer | nie | Długość wiersza wyniku, co najmniej 20; dłuższy jest obcinany. Domyślnie 500. |
| `max_count_per_file` | integer | nie | Trafienia na plik; 0 bez limitu. Domyślnie 0. |
| `files_without_match` | boolean | nie | Zwraca pliki bez trafień. Domyślnie `false`. |
| `count_by` | `file`, `dir`, `ext` | nie | Liczniki grupowane według pliku, katalogu albo rozszerzenia. |
| `adaptive` | boolean | nie | `true`: liczniki i pierwsze trafienia zamiast treści, gdy trafień jest więcej niż 50; `false`: zawsze sama treść. Domyślnie liczniki przed treścią, gdy treść przekracza limit znaków. |
| `sort` | `path`, `mtime`, `rank` | nie | Kolejność plików: ścieżka, czas zmiany od najnowszych albo `rank` (definicje i źródła przed testami, dokumentacją i plikami generowanymi). Domyślnie kolejność ripgrep. |
| `head_limit` | integer | nie | Wiersze wyniku na stronie; 0 bez limitu. Domyślnie 1000. |
| `offset` | integer | nie | Liczba pominiętych wierszy wyniku. Domyślnie 0. |
| `cursor` | string | nie | Wartość `cursor=N` z pierwszego wiersza poprzedniego wyniku; zwraca kolejną stronę. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku. Domyślnie `normal`. |
| `format` | `text`, `json` | nie | Postać wyniku. Domyślnie `text`. |
| `fields` | array<string> | nie | Pola wyniku w postaci `json`; pozostałe są pomijane. Domyślnie wszystkie. |
| `unchanged_since` | string | nie | Etag poprzedniego wyniku; zgodny daje potwierdzenie bez treści. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

## Przykłady

Pliki z trafieniami (tryb domyślny):

```json
{ "pattern": "loadConfig" }
```

```text
/work/app/ · 6 trafień w 3 plikach
src/config.ts
src/app.ts
docs/guide.md
```

Wiersze trafień:

```json
{ "pattern": "loadConfig", "output_mode": "content" }
```

```text
/work/app/ · 6 trafień w 3 plikach
src/config.ts
2: export function loadConfig(): Config {
src/app.ts
1: import { loadConfig } from "./config";
3: // loadConfig zwraca ustawienia
11:   title = "loadConfig";
13:     return `${this.title}: ${loadConfig().name}`;
docs/guide.md
3: Funkcja `loadConfig` czyta ustawienia.
```

To samo wyłącznie w kodzie, z nazwą obejmującego elementu — komentarz, napis i dokumentacja odpadają:

```json
{ "pattern": "loadConfig", "output_mode": "content", "scope": "code", "enclosing": true, "glob": "*.ts" }
```

```text
/work/app/src/ · 3 trafienia w 2 plikach
config.ts
▸ loadConfig
2: export function loadConfig(): Config {
app.ts
1: import { loadConfig } from "./config";
▸ Report.render
13:     return `${this.title}: ${loadConfig().name}`;
```

Dwa wzorce z kontekstem jednego wiersza:

```json
{ "patterns": ["total", "retries"], "output_mode": "content", "-C": 1, "path": "src" }
```

```text
/work/app/src/ · 3 trafienia w 2 plikach · total: 1, retries: 2
config.ts
1: export interface Config { name: string; retries: number }
2- export function loadConfig(): Config {
3:   return { name: "demo", retries: 3 };
4- }
app.ts
3- // loadConfig zwraca ustawienia
4: export function total(items: number[]): number {
5-   let sum = 0;
```

Liczniki według rozszerzenia:

```json
{ "pattern": "loadConfig", "count_by": "ext" }
```

```text
/work/app/ · 6 trafień w 3 plikach
5	.ts
1	.md
```

Stronicowanie z kolejnością według rangi:

```json
{ "pattern": "loadConfig", "sort": "rank", "output_mode": "content", "head_limit": 2 }
```

```text
/work/app/ · 6 trafień w 3 plikach · wiersze 1–2 · cursor=2
src/config.ts
2: export function loadConfig(): Config {
src/app.ts
1: import { loadConfig } from "./config";
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`. Gdy treść trafień przekracza limit, przed treścią stoją liczniki i pierwsze trafienia; zawęź wtedy wyszukiwanie (`path`, `glob`, `type`, `scope`) zamiast podnosić limit.
- Tryb domyślny zwraca same nazwy plików; wiersze trafień wymagają `output_mode: "content"`.
- Pliki ignorowane przez git oraz pliki i katalogi ukryte są pomijane; ukryte włącza `include_hidden`.
- Pierwszy wiersz zawsze podaje łączną liczbę trafień i plików, także gdy lista jest stronicowana (`cursor=N`).
- Narzędzie wyłącznie czyta: nie zmienia plików, nie ma podglądu zmiany ani cofania.

## Pułapki i typowe błędy

- `ERR invalid_pattern: ripgrep odrzucił wywołanie: rg: regex parse error: … Tekst dosłowny przyjmuje fixed_strings=true.` — znaki `(`, `[`, `{`, `.`, `*`, `+`, `?` są operatorami; dla tekstu dosłownego podaj `fixed_strings: true` albo poprzedź je `\`.
- `ERR invalid_argument` — brak `pattern` i `patterns` albo wartość spoza zakresu.
- `ERR not_found: Ścieżka wyszukiwania nie istnieje: …` — `path` albo pozycja `paths` wskazuje nieistniejącą ścieżkę; ścieżkę wskaże `SearchFile`. Inny błąd ripgrep bez komunikatu o wzorcu daje `ERR search_failed`, a `ERR program_missing` oznacza brak programu `rg`.
- Brak trafień nie jest błędem: wynik to `brak trafień`.
- `-A`, `-B`, `-C`, `-n` i `only_matching` działają wyłącznie z `output_mode: "content"`.
- Wzorzec dopasowuje się w obrębie wiersza; dopasowanie przez kilka wierszy wymaga `multiline: true`.
- `glob` filtruje nazwy plików, a `type` używa typów ripgrep (`ts`, nie `.ts`).
- Liczba trafień to liczba wierszy z dopasowaniem; `scope` zmniejsza ją o wiersze, w których dopasowanie leży poza wybraną strefą.

## Narzędzia powiązane

- `SearchFile` — wyszukuje pliki po nazwie; `SearchContent` po treści.
- `SearchCode` — podaje miejsce definicji symbolu zamiast wszystkich wystąpień tekstu.
- `Read` — czyta otoczenie trafienia w pliku (`around`, `ranges`, `symbol`).
- `Edit` — zamienia znalezione wystąpienia; zmianę wielu plików prowadzi planem z własnym parametrem `glob`.
- `Lsp` — odwołania i definicje ustalane przez serwer języka, bez trafień w komentarzach.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
