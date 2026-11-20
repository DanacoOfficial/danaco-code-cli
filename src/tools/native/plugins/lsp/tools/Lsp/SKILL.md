---
name: lsp
description: "Nawigacja po kodzie przez serwer języka (pyright, typescript-language-server, gopls, rust-analyzer, clangd) z analizą lokalną jako rezerwą: definicja, odwołania z rolami, sygnatura, symbole pliku i projektu, diagnostyka wielu plików, podgląd zmiany nazwy, implementacje, definicja typu, hierarchia wywołań, akcje kodu. Używaj, gdy pada „gdzie jest zdefiniowane”, „kto tego używa”, „pokaż sygnaturę”, „jakie błędy ma ten plik”, „kto wywołuje tę funkcję”, „co implementuje ten interfejs”, oraz po edycji pliku, aby sprawdzić diagnostykę."
license: "Plik LICENSE pluginu lsp"
metadata:
  tool: Lsp
  plugin: lsp
  version: "1.1.0"
---

# Lsp — nawigacja po kodzie i diagnostyka z serwera języka

## Do czego służy

`Lsp` odpowiada na pytania o znaczenie kodu: gdzie symbol jest zdefiniowany, gdzie jest używany, jaki ma typ i sygnaturę, jakie błędy zgłasza kompilator w pliku. Korzysta z serwera języka utrzymywanego w puli między wywołaniami, a bez serwera, przy jego błędzie albo po limicie czasu zwraca wynik analizy lokalnej. Pierwszy wiersz wyniku podaje licznik, źródło w nawiasie (nazwa serwera albo `index`, `text`, `outline`, `syntax`) i korzeń projektu; dalsze wiersze mają ścieżki względne wobec korzenia, wiersze i kolumny liczone od 1. Narzędzie niczego nie zapisuje.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| definicja, odwołania, sygnatura, implementacje, hierarchia wywołań symbolu | `Lsp` |
| błędy i ostrzeżenia kompilatora w jednym albo kilku plikach po edycji | `Lsp` z `operation: "diagnostics"` |
| ocenić skutki zmiany nazwy bez zapisu | `Lsp` z `operation: "rename"` |
| wykonać zmianę nazwy symbolu z odwołaniami | `CodeRename` |
| znaleźć symbol po fragmencie nazwy w całym projekcie, z filtrem rodzaju i sygnaturą | `SearchCode` |
| znaleźć tekst albo wyrażenie regularne w plikach (także poza kodem) | `SearchContent` |
| linter, typy całego projektu, formatowanie, złożoność z werdyktem | `CodeAnalyze` |
| przeczytać treść znalezionego miejsca | `Read` |

## Polecenia i parametry

Polecenie wybiera wymagany parametr `operation`; narzędzie nie ma polecenia domyślnego.

Wskazanie symbolu (polecenia `definition`, `references`, `hover`, `rename`, `implementations`, `type_definition`, `call_hierarchy`, `code_actions`) — wymagany jest `file` albo `symbol`:

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `file` | string | nie | Plik kodu; ścieżka względna liczona od katalogu roboczego. Domyślnie brak. |
| `line` | integer ≥ 1 | nie | Wiersz od 1. Domyślnie 1. |
| `column` | integer ≥ 1 | nie | Kolumna od 1. Domyślnie pierwszy identyfikator wiersza. |
| `symbol` | string | nie | Nazwa symbolu albo `Kontener.nazwa` zamiast `line` i `column`; pozycję definicji wyznacza narzędzie w pliku `file` albo w indeksie korzenia. Domyślnie brak. |

Parametry wspólne. Polecenie `servers` przyjmuje z nich tylko `operation`, `verbosity`, `format`, `fields` i `max_chars`, a `hover` nie przyjmuje `limit`; parametr spoza polecenia odrzuca potwierdzenie:

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `operation` | nazwa polecenia | tak | Jedno z dwunastu poleceń z tabeli niżej. |
| `language` | `python`, `typescript`, `javascript`, `go`, `rust`, `c`, `cpp`, `java`, `csharp`, `php`, `kotlin`, `swift` | nie | Język wymuszony zamiast wykrytego po rozszerzeniu. Domyślnie wykrywany. |
| `root` | string | nie | Korzeń projektu. Domyślnie najbliższy katalog ze znacznikiem projektu. |
| `limit` | integer 1–5000 | nie | Najwyższa liczba pozycji w wyniku. Domyślnie 100. |
| `timeout_s` | number ≥ 0,05 | nie | Limit pracy serwera języka w sekundach, najwyżej limit Operatora (120); po limicie wynik pochodzi z analizy lokalnej, a serwer rozgrzewa się dalej. Domyślnie 20. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | `quiet`: podsumowanie i liczniki; `verbose`: pełna treść (np. cała dokumentacja w `hover`). Domyślnie `normal`. |
| `format` | `text`, `json` | nie | `json` zwraca dane strukturalne z bezwzględnymi ścieżkami. Domyślnie `text`. |
| `fields` | array<string>, do 20 | nie | Nazwy pól pozycji wyniku (np. `path`, `line`); reszta jest pomijana. Domyślnie wszystkie. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Polecenia:

| Polecenie | Parametry własne | Wynik |
|---|---|---|
| `definition` | wskazanie symbolu | `plik:wiersz:kolumna tekst wiersza` |
| `references` | wskazanie symbolu; `include_declaration` (boolean, domyślnie `true`: odwołania razem z deklaracją) | grupy według pliku z liczbą odwołań; znaczniki `[def]`, `[imp]`, `[test]`; liczniki ról w pierwszym wierszu |
| `hover` | wskazanie symbolu | sygnatura w pierwszym wierszu i pierwsze zdanie dokumentacji |
| `document_symbols` | `file` (wymagany) | `wiersz-koniec rodzaj Kontener.nazwa` |
| `workspace_symbols` | `query` (wymagany: fragment nazwy symbolu), `file` (wyznacza język i korzeń) | `rodzaj nazwa plik:wiersz` |
| `diagnostics` | `file`; `files` (array<string>, do 200: dodatkowe pliki); `changed` (boolean, domyślnie `false`: dołącza pliki zmienione w sesji); `severity` (`error`, `warning`, `info`, `hint`: najniższa waga, domyślnie `hint`, czyli wszystkie). Wymagane jest `file`, `files` albo `changed: true`. | `E plik:wiersz:kolumna komunikat [kod]`, bez powtórzeń, według wagi |
| `rename` | wskazanie symbolu; `new_name` (wymagany, do 200 znaków) | podgląd: pliki z wierszami zmian, kolizje nazw, kontrola kompletności; niczego nie zapisuje |
| `implementations` | wskazanie symbolu | pozycje implementacji interfejsu albo typów pochodnych |
| `type_definition` | wskazanie symbolu | pozycja definicji typu; wymaga serwera języka |
| `call_hierarchy` | wskazanie symbolu; `direction` (`incoming`: wołający, `outgoing`: wołani, `both`; domyślnie `both`) | `← wołający`, `→ wołany`, krotność `×N` |
| `code_actions` | wskazanie symbolu; `end_line` (integer ≥ 1: ostatni wiersz zakresu, domyślnie wiersz z `line`) | `rodzaj: tytuł`; wykaz bez wykonania; wymaga serwera języka |
| `servers` | — | aktywne serwery puli i serwery dostępne na hoście |

## Przykłady

Odwołania do symbolu wskazanego nazwą:

```json
{ "operation": "references", "symbol": "total" }
```

```text
odwołania do total: 5 w 3 plikach; definicja 1, import 2, użycie 1, test 1 (typescript-language-server)
src/app.ts [2]
  1 [imp] import { Square, total } from "./math.ts";
  5 return "suma " + String(total(values)) + ", pole " + String(square.area());
src/math.ts [1]
  2 [def] export function total(values: number[]): number {
tests/math.test.ts [2]
  2 [imp] import { total } from "../src/math.ts";
  5 [test] expect(total([1, 2])).toBe(3);
```

Definicja symbolu pod pozycją:

```json
{ "operation": "definition", "file": "src/app.ts", "line": 5, "column": 29 }
```

```text
definicje: 1 (typescript-language-server)
src/math.ts:2:17 export function total(values: number[]): number {
```

Diagnostyka pliku po edycji:

```json
{ "operation": "diagnostics", "file": "src/app.ts" }
```

```text
diagnostyka: błędy 1 w 1 plikach (typescript-language-server)
E src/app.ts:8:7 Type 'string' is not assignable to type 'number'. [2322]
```

Sygnatura i dokumentacja:

```json
{ "operation": "hover", "symbol": "total", "file": "src/math.ts" }
```

```text
function total(values: number[]): number (typescript-language-server)
Sumuje wartości tablicy.
```

Symbole pliku:

```json
{ "operation": "document_symbols", "file": "src/math.ts" }
```

```text
symbole: 9 (typescript-language-server) w src/math.ts
8-10 interface Shape
9 method Shape.area
12-17 class Square
13 method Square.constructor
14-16 method Square.area
13 field Square.side
2-6 function total
3 variable total.sum
4 constant total.value
```

Podgląd zmiany nazwy:

```json
{ "operation": "rename", "symbol": "total", "new_name": "sumAll" }
```

```text
zmiana nazwy total → sumAll: 5 zmian w 3 plikach (typescript-language-server); podgląd, niczego nie zapisano
src/app.ts [2] 1,5
src/math.ts [1] 2
tests/math.test.ts [2] 2,5
Kontrola kompletności: pozostałe odwołania do „total”: 2 (dokumentacja 1, testy 1)
  dokumentacja: README.md:3 Funkcja `total` sumuje wartości.
  testy: tests/math.test.ts:4 [napis] test("total sumuje", () => {
```

Hierarchia wywołań:

```json
{ "operation": "call_hierarchy", "symbol": "total" }
```

```text
wywołania total: 2; wołający 2, wołani 0 (typescript-language-server)
← function report src/app.ts:3
← module tests math.test.ts tests/math.test.ts:1
```

Stan puli serwerów:

```json
{ "operation": "servers" }
```

```text
serwery języka: aktywne 0 (limit 4, wygaszenie po 600 s bezczynności)
dostępne: python pyright-langserver; typescript typescript-language-server; javascript typescript-language-server; go gopls; rust rust-analyzer; c clangd; cpp clangd
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania; `timeout_s` ogranicza pracę serwera języka.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta: `rename` i `code_actions` zwracają podgląd, niczego nie zapisują i nie mają cofania.
- Serwer języka startuje przy pierwszym wywołaniu dla pary (serwer, korzeń), działa między wywołaniami i jest wygaszany po 600 s bezczynności; w puli działają najwyżej 4 serwery. TypeScript i JavaScript dzielą jeden serwer.
- Gdy serwera nie ma, zakończył się błędem albo przekroczył `timeout_s`, wynik pochodzi z analizy lokalnej, a przyczyna stoi w pierwszym wierszu. Analiza lokalna jest przybliżona: opiera się na nazwach, a nie na typach.
- Przed każdym użyciem serwera dokumenty są porównywane z dyskiem, więc diagnostyka po edycji dotyczy bieżącej treści pliku.
- Polecenie `servers` startuje od razu, poza kolejką zadań.

## Pułapki i typowe błędy

- `ERR invalid_argument: operation: wymagane` — każde wywołanie podaje `operation`.
- `ERR invalid_argument: Operacja wymaga parametru file albo symbol.` oraz `Operacja diagnostics wymaga file, files albo changed=true.`
- `ERR symbol_not_found: Nie znaleziono definicji symbolu X.` — sprawdź nazwę w `SearchCode` albo podaj `file`, `line` i `column`.
- `ERR symbol_ambiguous: Symbol X ma N definicje: …` — podaj `file` albo nazwę z kontenerem (`Kontener.nazwa`).
- `ERR unsupported_language: Nieobsługiwane rozszerzenie pliku …` — podaj `language`; pliki dokumentacji nie mają symboli.
- `ERR invalid_argument: line: plik … ma mniej niż 99 wierszy.` — pozycja poza plikiem.
- `ERR unavailable: Operacja type_definition wymaga serwera języka …` — `type_definition` i `code_actions` nie mają analizy lokalnej.
- `ERR unreadable` — plik nie istnieje, jest binarny albo przekracza limit rozmiaru (1 MiB).
- Źródło `index`, `text` albo `outline` w pierwszym wierszu oznacza wynik przybliżony; do decyzji o zmianie w wielu plikach ponów wywołanie, gdy serwer się rozgrzeje.
- `column` bez podania wskazuje pierwszy identyfikator wiersza, często słowo kluczowe; dla symbolu w środku wiersza podaj `column` albo `symbol`.
- `rename` niczego nie zmienia: zapis wykonuje `CodeRename`.

## Narzędzia powiązane

- `SearchCode` — wyszukuje symbole po fragmencie nazwy z filtrem rodzaju; `Lsp` odpowiada na pytania o symbol już wskazany.
- `SearchContent` — przeszukuje tekst plików; znajduje też wystąpienia w dokumentacji i konfiguracji, których serwer języka nie widzi.
- `CodeRename` — wykonuje zmianę nazwy, której podgląd daje polecenie `rename`.
- `CodeAnalyze` — kontrola typów i linter całego projektu z werdyktem; `diagnostics` sprawdza wskazane pliki.
- `Read` — odczyt treści miejsca wskazanego przez `definition` albo `references`.
- `Edit` — zmiana kodu, po której `diagnostics` potwierdza brak nowych błędów.
