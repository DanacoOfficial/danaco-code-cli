---
name: read
description: "Odczyt treści pliku tekstowego, obrazu, PDF albo notatnika z numerami wierszy i skrótem sha256; zakres wybiera okno wierszy, przedziały, symbol kodu, sekcja Markdown, klucz JSON, YAML albo TOML, komórka notatnika albo okolice trafień wyrażenia; wiele plików i zakresów jednym wywołaniem. Używaj, gdy pada „pokaż plik”, „przeczytaj funkcję”, „co jest w tej sekcji”, „jaka jest wartość klucza”, „co się zmieniło od ostatniego odczytu”, oraz przed każdą zmianą pliku narzędziami `Edit` i `Write`."
license: "Plik LICENSE pluginu files"
metadata:
  tool: Read
  plugin: files
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/files/tools/Read/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Read — odczyt treści pliku i jego fragmentów

## Do czego służy

`Read` zwraca treść pliku tekstowego, obrazu, dokumentu PDF albo notatnika `.ipynb`. Pierwszy wiersz wyniku to nagłówek `@ sha256=<12 znaków> w. <zakres>/<liczba wierszy>`, kolejne mają postać `12│tekst`. Zakres wybiera jeden selektor: okno wierszy, przedziały, koniec pliku, okolice trafień, symbol kodu, sekcja Markdown, klucz albo komórka. Każdy odczyt pliku tekstowego jest zapisywany w stanie sesji i spełnia wymóg odczytu przed zmianą pliku narzędziami `Edit`, `Write` i `NotebookEdit`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| treść znanego pliku albo jego zakresu | `Read` |
| jedna funkcja, klasa albo metoda bez reszty pliku | `Read` z `symbol` |
| sekcja dokumentu Markdown, wartość klucza JSON, YAML albo TOML | `Read` z `section`, `key` albo `json_path` |
| układ dużego pliku przed odczytem | `Read` z `syntax: "outline"` |
| kilka plików albo kilka zakresów naraz | `Read` z `paths` albo `targets` |
| sam rozmiar, czas zmiany, prawa, skrót wielu ścieżek | `Stat` |
| ścieżka pliku nie jest znana | `SearchFile` |
| miejsca wystąpienia tekstu w wielu plikach | `SearchContent` |
| zarys i źródła komórek notatnika z wyjściami | `NotebookEdit` z `action: "read"` |
| opis treści obrazu, skanu, nagrania albo wideo | `MediaRead` |

## Polecenia i parametry

Narzędzie nie ma poleceń. Żaden parametr nie jest wymagany przez schemat, ale wywołanie musi wskazać plik: `file_path`, `paths` albo `targets`.

Wskazanie plików:

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `file_path` | string | nie | Ścieżka pliku; względna jest liczona od katalogu roboczego wywołania. Wymagany, gdy brak `paths` i `targets`. |
| `paths` | array<string> | nie | Dodatkowe pliki czytane tym samym selektorem; razem z `file_path` najwyżej 20. Wynik zaczyna wiersz `# <wspólny katalog>`, a każdy plik ma własny nagłówek `@ nazwa sha256=…`. |
| `targets` | array<object> | nie | Cele `[{file_path, selektor}]`, najwyżej 20; każdy cel ma własny selektor (`ranges`, `symbol`, `section`, `key`, `offset` z `limit`, `tail`, `around`, `cell`, `json_path`). Cel bez `file_path` używa `file_path` wywołania. Limit znaków wyniku jest dzielony między cele. |

Selektory zakresu (najwyżej jeden w wywołaniu albo w celu; `offset` z `limit` liczą się jako jeden):

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `offset` | integer | nie | Numer pierwszego wiersza; 0 oznacza 1. Domyślnie 1. |
| `limit` | integer | nie | Liczba wierszy. Domyślnie 2000. |
| `ranges` | array<array> | nie | Przedziały `[[od, do], …]`, najwyżej 50; nakładające się są łączone. |
| `tail` | integer | nie | Liczba ostatnich wierszy pliku. |
| `around` | object | nie | `{pattern, context}`: okolice trafień wyrażenia regularnego; `context` 0–100, domyślnie 3. Nagłówek podaje liczbę trafień. |
| `symbol` | string | nie | Funkcja, klasa, metoda, typ albo zmienna, także w zapisie `Klasa.metoda`; TypeScript, JavaScript, Python, Go, Rust, Java, C, C++ i języki pokrewne. Element obejmuje przylegające powyżej komentarze i dekoratory. |
| `section` | string | nie | Sekcja Markdown wskazana nagłówkiem: `Tytuł` albo `Tytuł > Podtytuł`. |
| `key` | string | nie | Klucz JSON, YAML albo TOML w zapisie `a.b[0].c`; wynik to wiersze pliku z numerami. |
| `cell` | integer albo string | nie | Komórka notatnika: numer od 0 albo identyfikator. |
| `json_path` | string | nie | Ścieżka w pliku JSON (`a.b[0].c`); wynik to wartość, nie wiersze pliku. |
| `json_depth` | integer | nie | Głębokość podglądu JSON od 0 do 20; 1 pokazuje klucze najwyższego poziomu. |

Postać wyniku i porównanie z wcześniejszym odczytem:

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `syntax` | `outline`, `symbols` | nie | `outline`: zarys pliku (`3–7 function total`) bez treści; `symbols`: same funkcje, metody, klasy i typy z numerami wierszy. |
| `outline_first` | boolean | nie | Zarys zamiast treści, gdy wywołanie nie ma selektora. Domyślnie `false`. |
| `header_only` | boolean | nie | Sam nagłówek: sha256, liczba wierszy, rozmiar, czas zmiany, końce wierszy, kodowanie. Domyślnie `false`. |
| `numbers` | boolean | nie | Numery wierszy i zwijanie serii pustych wierszy (`13–15│`); `false` zwraca treść dosłowną. Domyślnie `true`. |
| `diff_since` | string | nie | Początek sha256 wcześniejszego odczytu albo `last`; wynik to różnica względem tamtego odczytu albo `bez zmian od …`. |
| `known` | object | nie | `{ścieżka: początek sha256}` (co najmniej 6 znaków); plik o zgodnym skrócie daje wiersz `=` zamiast treści. |
| `unchanged_since` | string | nie | Etag poprzedniego wyniku; zgodny daje potwierdzenie bez treści. |
| `pages` | string | nie | Strony PDF: `3`, `1-5` albo `2,5-7`; najwyżej 20 stron. Domyślnie pierwsze 20. |
| `pdf_mode` | `text`, `image` | nie | `text`: tekst stron; `image`: strony jako obrazy PNG w katalogu sesji, najwyżej 3. Domyślnie `text`. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku. Domyślnie `normal`. |
| `format` | `text`, `json` | nie | Postać wyniku. Domyślnie `text`. |
| `fields` | array<string> | nie | Pola wyniku w postaci `json`; pozostałe są pomijane. Domyślnie wszystkie. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Notatnik `.ipynb` bez selektora jest zwracany jako komórki `[numer] typ` ze źródłem i wyjściem tekstowym (`→ 3`), a nie jako JSON.

## Przykłady

Jedna funkcja z pliku kodu:

```json
{ "file_path": "app.ts", "symbol": "average" }
```

```text
@ sha256=cad7ada574aa w. 9–12/19 function average
9│export function average(items: number[]): number {
10│  if (items.length === 0) return 0;
11│  return total(items) / items.length;
12│}
```

Zarys pliku przed odczytem:

```json
{ "file_path": "app.ts", "syntax": "outline" }
```

```text
@ sha256=cad7ada574aa zarys: 5, w. 19
3–7 function total
9–12 function average
14–19 class Report
15  property title
16–18  method render
```

Dwa cele z różnymi selektorami w jednym wywołaniu:

```json
{ "targets": [ { "file_path": "app.ts", "ranges": [[1, 3]] }, { "file_path": "config.ts", "symbol": "loadConfig" } ] }
```

```text
# /work/app/
@ app.ts sha256=cad7ada574aa w. 1–3/19
1│import { loadConfig } from "./config";
2│
3│export function total(items: number[]): number {
@ config.ts sha256=b65c27cf5e1b w. 1–3/3 function loadConfig
1│export function loadConfig() {
2│  return { name: "demo", retries: 3 };
3│}
```

Klucz pliku JSON z numerem wiersza oraz wartość pod ścieżką:

```json
{ "file_path": "settings.json", "key": "server.port" }
```

```text
@ sha256=98e720932ac0 w. 3/5 key server.port
3│  "server": { "port": 8080, "host": "localhost" },
```

```json
{ "file_path": "settings.json", "json_path": "server", "json_depth": 1 }
```

```text
@ sha256=98e720932ac0 server object(2)
{
 "port": 8080,
 "host": "localhost"
}
```

Okolice trafień wyrażenia:

```json
{ "file_path": "app.ts", "around": { "pattern": "loadConfig", "context": 1 } }
```

```text
@ sha256=cad7ada574aa w. 1–2,16–18/19 trafień: 2
1│import { loadConfig } from "./config";
2│
16│  render(): string {
17│    return `${this.title}: ${loadConfig().name}`;
18│  }
```

Sam nagłówek kilku plików (wystarcza jako odczyt przed zmianą):

```json
{ "paths": ["app.ts", "config.ts"], "header_only": true }
```

```text
# /work/app/
@ app.ts sha256=cad7ada574aa lines=19 size=409B mtime=2026-11-19T22:39:01Z eol=LF encoding=utf-8
@ config.ts sha256=b65c27cf5e1b lines=3 size=72B mtime=2026-11-19T22:39:01Z eol=LF encoding=utf-8
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`; parametru oczekiwania nie ma.
- Do kontekstu trafia najwyżej 1000 znaków (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Plik ponad limit czytany bez selektora: po nagłówku stoi `# zarys (wiersze, element)`, potem `# treść`; nagłówek podaje ostatni widoczny wiersz i `next_offset`. Element z zarysu czytaj selektorem `symbol`, `section` albo `ranges`.
- Wiele celów dzieli limit znaków; cel ucięty kończy wiersz `…[+N w.; next_offset=K]`, a pełna treść celów trafia do `$DANACO_SESSION/native/files/read-work-N.txt` (ścieżka w pierwszym wierszu wyniku).
- Skrót `sha256` z nagłówka przyjmują `expect_sha256` narzędzi zapisu oraz `known` i `diff_since`.
- Narzędzie wyłącznie czyta. Wiersz ponad 2000 znaków kończy `…[+N zn.]`.

## Pułapki i typowe błędy

- `ERR invalid_argument: Podano kilka selektorów naraz: tail, symbol.` — jeden selektor na cel; kilka zakresów przyjmuje `targets`.
- `ERR not_found: Plik nie istnieje: …` — ścieżka względna liczy się od katalogu roboczego; ścieżkę wskaże `SearchFile`.
- `ERR is_directory` — listę plików zwraca `SearchFile`.
- `ERR element_not_found: Brak elementu nieznany. Dostępne: total, average, Report, Report.title, Report.render.` — podaj nazwę z wykazu (metoda: `Klasa.metoda`); `ERR element_ambiguous` wymaga ścieżki kwalifikowanej.
- `ERR out_of_range: Plik ma 19 wierszy, a offset wynosi 100.`
- `ERR unsupported_structure` — `symbol`, `section` albo `key` w formacie bez struktury (na przykład `.txt`); użyj `around` albo `ranges`. `section` w JSON daje `ERR element_not_found: … Plik nie ma rozpoznanych elementów.`
- `ERR binary_file` — plik nie jest tekstem UTF-8. `ERR too_large` — ponad 10 MB bez selektora: podaj selektor; ponad 200 MB: fragment wskaże `SearchContent`.
- `ERR invalid_json`, `ERR invalid_notebook`, `ERR pdf_unreadable` — niepoprawny JSON przy `json_path`, uszkodzony `.ipynb`, PDF uszkodzony albo brak `pdftotext`, `pdftoppm`.
- `ERR no_previous_read` — `diff_since` wymaga wcześniejszego odczytu w bieżącej sesji.
- `key` zwraca wiersze pliku z kluczem, a `json_path` samą wartość; do zmiany wartości służy `key`.
- Niezgodny `unchanged_since` albo `known` daje pełną treść, nie błąd.

## Narzędzia powiązane

- `Stat` — metadane wielu ścieżek bez treści; podaje rozmiar i liczbę wierszy przed odczytem.
- `SearchFile` — znajduje ścieżkę pliku, którego `Read` jeszcze nie zna.
- `SearchContent` — wskazuje pliki i wiersze z trafieniami; `Read` czyta potem ich otoczenie.
- `Edit` — zmienia fragment pliku; wymaga wcześniejszego odczytu `Read` albo zgodnego `expect_sha256`.
- `Write` — zapisuje całą treść; nadpisanie istniejącego pliku wymaga wcześniejszego odczytu.
- `NotebookEdit` — czyta i zmienia komórki notatnika; `Read` zwraca notatnik jako tekst komórek.
- `MediaRead` — opisuje treść obrazów, skanów, nagrań i wideo; `Read` dołącza obraz i czyta tekst PDF.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
