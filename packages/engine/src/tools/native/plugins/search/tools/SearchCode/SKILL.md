---
name: search-code
description: "Wyszukiwanie definicji symboli kodu po nazwie albo jej fragmencie: funkcje, klasy, metody, interfejsy, typy, zmienne i stałe, z dopasowaniem podciągu, przedrostka, dokładnym, wyrażeniem regularnym albo rozmytym, opcjonalnie z sygnaturą i liczbą odwołań. Używaj, gdy pada „gdzie jest zdefiniowana funkcja”, „znajdź klasę”, „w którym pliku jest ten typ”, „jakie symbole pasują do nazwy”, „ile razy jest używana ta funkcja”."
license: "Plik LICENSE pluginu search"
metadata:
  tool: SearchCode
  plugin: search
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/search/tools/SearchCode/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# SearchCode — definicje symboli po nazwie

## Do czego służy

`SearchCode` wyszukuje definicje symboli w plikach źródłowych katalogu albo jednego pliku. Pierwszy wiersz wyniku to `symbole: N (index; pliki P, odświeżone R) w <wspólny katalog>`, kolejne mają postać `rodzaj nazwa plik:wiersz [kontener]`, na przykład `function total app.ts:4` albo `method render app.ts:12 [Report]`. Narzędzie korzysta z indeksu symboli sesji, odświeżanego dla plików o zmienionym czasie albo rozmiarze; z parametrem `language` i dostępnym serwerem języka zapytanie trafia najpierw do serwera.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| plik i wiersz definicji funkcji, klasy, metody albo typu | `SearchCode` |
| symbole o nazwie zaczynającej się albo zawierającej fragment | `SearchCode` z `match` |
| sygnatura definicji bez otwierania pliku | `SearchCode` z `with_signature` |
| szybka liczba odwołań do symbolu | `SearchCode` z `with_references` |
| każde wystąpienie tekstu, także w komentarzach i dokumentacji | `SearchContent` |
| definicja, odwołania, typ i diagnostyka w konkretnym miejscu pliku | `Lsp` |
| pliki według nazwy | `SearchFile` |
| treść znalezionej definicji | `Read` z `symbol` |
| zmiana nazwy symbolu wraz z odwołaniami | `CodeRename` |

## Polecenia i parametry

Narzędzie nie ma poleceń. Schemat nie oznacza żadnego parametru jako wymaganego, ale wywołanie musi podać `query` albo `queries`.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `query` | string | nie | Nazwa albo fragment nazwy symbolu. |
| `queries` | array<string> | nie | Do 20 nazw w jednym wywołaniu; wynik w grupach `nazwa: liczba`. |
| `path` | string | nie | Katalog albo plik do przeszukania. Domyślnie katalog roboczy. |
| `kind` | string | nie | Rodzaj symbolu: `class`, `function`, `method`, `variable`, `constant`, `interface`, `type`, `enum`, `module`, `struct`, `field`. Domyślnie wszystkie. |
| `match` | `substring`, `prefix`, `exact`, `regex`, `fuzzy` | nie | Sposób dopasowania nazwy: podciąg, przedrostek, cała nazwa, wyrażenie regularne albo dopasowanie rozmyte, które rozbija camelCase i snake_case na słowa (`fmt tot` trafia w `formatTotal`). Domyślnie `substring`. |
| `glob` | string | nie | Wzorzec plików, na przykład `*.py` albo `**/*.ts`. Domyślnie wszystkie pliki źródłowe. |
| `language` | string | nie | Język: `python`, `typescript`, `javascript`, `go`, `rust`, `c`, `cpp`, `java`, `csharp`, `php`, `kotlin`, `swift`. Zawęża pliki i kieruje zapytanie najpierw do serwera języka, gdy jest dostępny. Domyślnie wszystkie. |
| `limit` | integer | nie | Najwyższa liczba symboli w wyniku, od 1 do 5000. Domyślnie 50. |
| `with_signature` | boolean | nie | Dopisuje pod symbolem wiersz z sygnaturą definicji. Domyślnie `false`. |
| `with_references` | boolean | nie | Dopisuje `odwołań N`: liczbę odwołań do symbolu w kodzie, dla najwyżej 20 nazw. Domyślnie `false`. |
| `exported_only` | boolean | nie | Wyłącznie symbole publiczne: `export`, `pub`, nazwa bez podkreślnika, wielka litera w Go. Domyślnie `false`. |
| `exclude_tests` | boolean | nie | Pomija pliki testów. Domyślnie `false`. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | `quiet`: sama nazwa i miejsce, bez rodzaju; `normal` i `verbose`: rodzaj, nazwa, miejsce i kontener. Domyślnie `normal`. |
| `format` | `text`, `json` | nie | Postać wyniku; `json` zwraca obiekt z polami `analysis`, `root`, `count`, `total`, `items`. Domyślnie `text`. |
| `fields` | array<string> | nie | Do 20 pól symbolu w postaci `json`, na przykład `name`, `path`, `line`; pozostałe są pomijane. Domyślnie wszystkie. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

## Przykłady

Symbole zawierające fragment nazwy:

```json
{ "query": "total", "path": "src" }
```

```text
symbole: 2 (index; pliki 4, odświeżone 4) w src
function total app.ts:4
function formatTotal util/format.ts:1
```

Interfejs z sygnaturą:

```json
{ "query": "Config", "kind": "interface", "with_signature": true, "path": "src" }
```

```text
symbole: 1 (index; pliki 4, odświeżone 0) w src
interface Config config.ts:1
  export interface Config { name: string; retries: number }
```

Dwie nazwy dokładnie, z liczbą odwołań:

```json
{ "queries": ["loadConfig", "Report"], "match": "exact", "with_references": true, "path": "src" }
```

```text
symbole: 2 (index; pliki 4, odświeżone 0) w src
loadConfig: 1
function loadConfig config.ts:2 odwołań 2
Report: 1
class Report app.ts:10 odwołań 0
```

Dopasowanie rozmyte po słowach nazwy:

```json
{ "query": "fmt tot", "match": "fuzzy", "path": "src" }
```

```text
symbole: 1 (index; pliki 4, odświeżone 0) w src/util
function formatTotal format.ts:1
```

Postać strukturalna z wybranymi polami:

```json
{ "query": "load", "match": "prefix", "format": "json", "fields": ["name", "path", "line"], "path": "src" }
```

```text
{"analysis":"index","root":"/work/app/src","count":1,"total":1,"items":[{"name":"loadConfig","path":"/work/app/src/config.ts","line":2}]}
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Indeks symboli leży w `$DANACO_SESSION/native/lsp/index/`; pierwsze wywołanie w katalogu analizuje wszystkie pliki (`odświeżone 4`), kolejne tylko zmienione (`odświeżone 0`).
- Pomijane są katalogi `.git`, `node_modules`, `__pycache__`, `venv`, `.venv` oraz pliki większe niż limit analizy.
- Wynik podaje definicje, nie wystąpienia: jeden wiersz na symbol. Ścieżki są względne wobec wspólnego katalogu z pierwszego wiersza.
- Narzędzie wyłącznie czyta: nie zmienia plików, nie ma podglądu zmiany ani cofania.

## Pułapki i typowe błędy

- `ERR invalid_argument: Wymagany parametr query albo queries.`
- `ERR invalid_argument: query: błędne wyrażenie regularne (Invalid regular expression: missing )).` — dotyczy `match: "regex"`.
- `ERR invalid_argument: kind: nieznany rodzaj zly. Dozwolone: class, function, method, variable, constant, interface, type, enum, module, struct, field.`
- Brak trafień nie jest błędem: wynik to `symbole: 0 (index; pliki 4, odświeżone 0) w src`. Sprawdź `match` (domyślny `substring` rozróżnia fragment nazwy, nie słowa) i `path`.
- Domyślne dopasowanie `substring` zwraca także nazwy dłuższe (`total` trafia w `formatTotal`); jedną nazwę wskazuje `match: "exact"`.
- `with_references` podaje liczbę odwołań policzoną w kodzie indeksu, bez miejsc; miejsca odwołań zwraca `Lsp` albo `SearchContent`.
- Gdy serwer języka wskazany przez `language` nie obsłuży zapytania, pierwszy wiersz zawiera jego komunikat (`serwer typescript-language-server: …`), a wynik pochodzi z indeksu.

## Narzędzia powiązane

- `SearchContent` — wszystkie wystąpienia tekstu z kontekstem; `SearchCode` wyłącznie definicje.
- `SearchFile` — pliki po nazwie, gdy szukany jest plik, a nie symbol.
- `Lsp` — nawigacja przez serwer języka: definicja, odwołania, typ i diagnostyka w pozycji pliku.
- `Read` — treść znalezionej definicji parametrem `symbol`.
- `CodeRename` — zmiana nazwy znalezionego symbolu wraz z odwołaniami.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
