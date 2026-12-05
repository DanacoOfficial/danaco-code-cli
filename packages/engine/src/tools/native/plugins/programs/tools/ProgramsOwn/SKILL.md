---
name: programs-own
description: "Wykaz programów katalogu z kategorii programów własnych: programy własne serwera (wyszukiwanie ikon i zasobów, kontrola opisów i skilli katalogu programów) oraz polskie interfejsy urzędowe i publiczne: odpis z KRS, wykaz podatników VAT, e-faktury KSeF i kursy walut NBP. Używaj, gdy pada „sprawdź firmę w KRS”, „czy kontrahent jest czynnym podatnikiem VAT”, „kurs waluty NBP”, „wyślij e-fakturę do KSeF”, „znajdź ikonę” oraz przed wyborem programu z tej dziedziny."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsOwn
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/ProgramsOwn/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# ProgramsOwn — programy własne i polskie interfejsy urzędowe

## Do czego służy

`ProgramsOwn` jest wykazem programów kategorii programów własnych katalogu programów (16 programów w chwili opisu): programy własne serwera (wyszukiwanie ikon i zasobów, kontrola opisów i skilli katalogu programów) oraz polskie interfejsy urzędowe i publiczne: odpis z KRS, wykaz podatników VAT, e-faktury KSeF i kursy walut NBP. Kategoria nie ma podkategorii: wywołanie bez parametrów zwraca od razu wszystkie programy w wierszach `nazwa [karta] — opis`, a ze słowami kluczowymi programy uporządkowane według trafności w wierszach `nazwa [kategoria][karta] — opis`. Narzędzie czyta rejestr katalogu i niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| odpis z KRS, status VAT kontrahenta, kurs NBP, e-faktura KSeF | `ProgramsOwn` bez parametrów albo `query` |
| ikona SVG, zasób serwera (biblioteka, szablon, blok) | `ProgramsOwn` `query: "ikona"` |
| kontrola opisu albo skilla programu katalogu | `ProgramsOwn` `query: "opis programu"` |
| ikony, favicony i zasoby marki tworzone w edytorach | `ProgramsGraphics` |
| dane z dowolnej strony albo interfejsu spoza polskich rejestrów | `ProgramsData` |
| program do zadania opisanego słowami, gdy dziedzina nie jest znana | `SearchPrograms` |
| przegląd wszystkich kategorii z liczbą programów | `ProgramsCatalog` |
| wersja, wywołanie przykładowe, pułapki i instrukcja wybranego programu | `ProgramsDescribe` |
| uruchomienie wybranego programu na plikach | `ProgramsRun` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry. Wszystkie są opcjonalne.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `query` | string | nie | Słowa kluczowe zadania, od 2 do 200 znaków; wynik to najwyżej 30 programów tej kategorii od najtrafniejszego. Domyślnie brak. |
| `subcategory` | string | nie | Klucz podkategorii, do 120 znaków. Ta kategoria nie ma podkategorii, więc każda wartość kończy się błędem `not_found`; parametr należy pominąć. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, najmniej 0; pełny wynik zawsze trafia do pliku sesji. Domyślnie 1000. |

Zależności: niepuste `query` przeszukuje całą kategorię i pomija `subcategory`; `query` złożone z samych odstępów jest traktowane jak brak zapytania.

## Przykłady

Wszystkie programy kategorii (kategoria nie ma podkategorii) z limitem znaków obniżonym do 190 (wynik ucięty):

```json
{ "max_chars": 190 }
```

```text
api-pl [karta] — Pobiera odpis z KRS przez publiczne API Ministerstwa Sprawiedliwości bez klucza…
biala-lista-vat [karta] — Sprawdza w wykazie podatników VAT Ministerstwa Finansów status VAT
[pominięto 1564 zn.; pełny wynik: <katalog sesji>/native/results/work-24.txt]
```

Limit znaków równy 0: do kontekstu trafia sam wiersz ze ścieżką pliku pełnego wyniku:

```json
{ "query": "kurs walut", "max_chars": 0 }
```

```text
[pominięto 339 zn.; pełny wynik: <katalog sesji>/native/results/work-26.txt]
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` o tym samym identyfikatorze. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); wynik ucięty kończy się wierszem `[pominięto N zn.; pełny wynik: …]`, a pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta: niczego nie uruchamia i nie zmienia, więc nie ma podglądu zmiany ani cofania.
- Znacznik `[karta]` oznacza program, którego kartę trzeba odczytać narzędziem `ProgramsDescribe` przed pierwszym użyciem, a w tej sesji jeszcze jej nie odczytano. Brak znacznika: karta odczytana albo opcjonalna.
- Wykaz obejmuje wyłącznie programy przydziału profilu; opis w wierszu jest skracany do 90 znaków.
- Przy pracy z innego serwera niż serwer programów narzędzie czyta kopię katalogu z katalogu sesji; nieudane odświeżenie kopii poprzedza wynik wierszem `(uwaga: nie udało się odświeżyć katalogu z …)`.

## Pułapki i typowe błędy

- `ERR invalid_argument: query: co najmniej 2 zn.` — zapytanie jednoznakowe; odrzucenie wraca od razu w potwierdzeniu, bez `work-N`.
- `ERR not_found: Podkategoria „…” nie istnieje w kategorii …. Kategoria … nie ma podkategorii; wywołaj bez pola subcategory.` — ta kategoria nie ma podziału; pomiń `subcategory`.
- `ERR not_found: Kategoria „…” nie istnieje.` — przydział profilu nie zawiera żadnego programu tej kategorii; dostępne kategorie podaje `ProgramsCatalog`.
- `query` podane razem z `subcategory` przeszukuje całą kategorię; `subcategory` jest pomijane.
- Brak trafień nie jest błędem: wynik to `Brak wyników: „…” w kategorii ….`; wtedy szukaj w całym katalogu narzędziem `SearchPrograms`.
- `query` zwraca do 30 pozycji, a w 1000 znakach mieści się około dziewięciu; zawęź słowa, podnieś `max_chars` albo odczytaj plik pełnego wyniku.
- Dopisek `(nie do tego; zamiast: X)` przy trafieniu oznacza, że zapytanie opisuje sytuację, do której program się nie nadaje; wybierz program X.
- Wiersz wykazu nie zastępuje karty: opcje i pułapki programu podaje `ProgramsDescribe`.

## Narzędzia powiązane

- `SearchPrograms` — szuka programu według opisu zadania w całym katalogu; `ProgramsOwn` pokazuje jedną dziedzinę w całości.
- `ProgramsCatalog` — wykaz wszystkich kategorii; otwiera też dowolną kategorię po kluczu, bez wyszukiwania słowami.
- `ProgramsDescribe` — karta i instrukcja programu wybranego z wykazu; jej odczyt usuwa znacznik `[karta]` i odblokowuje uruchomienie.
- `ProgramsRun` — uruchamia wybrany program na plikach i zwraca pliki wynikowe.
- `ProgramsGraphics` — kategoria grafiki: wektory, kroje pisma, kolor, diagramy.
- `ProgramsData` — kategoria baz danych i analizy danych.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
