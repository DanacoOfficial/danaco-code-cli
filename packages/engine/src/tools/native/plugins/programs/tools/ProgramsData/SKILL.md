---
name: programs-data
description: "Wykaz programów katalogu z kategorii data: przetwarzanie tekstu wiersz po wierszu w potokach, dane strukturalne JSON, YAML i CSV, dane powiązane RDF, PostgreSQL 18 z kopiami, replikacją i diagnostyką, pozostałe bazy i wyszukiwarki, analiza i raporty, dane geograficzne oraz pobieranie danych ze stron. Używaj, gdy pada „zapytanie SQL na pliku CSV”, „przekształć JSON”, „kopia bazy PostgreSQL”, „przeanalizuj dane”, „pobierz dane ze strony” oraz przed wyborem programu z tej dziedziny."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsData
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/ProgramsData/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# ProgramsData — programy do baz danych i analizy danych

## Do czego służy

`ProgramsData` jest wykazem programów kategorii `data` katalogu programów (132 programy w 11 podkategoriach w chwili opisu): przetwarzanie tekstu wiersz po wierszu w potokach, dane strukturalne JSON, YAML i CSV, dane powiązane RDF, PostgreSQL 18 z kopiami, replikacją i diagnostyką, pozostałe bazy i wyszukiwarki, analiza i raporty, dane geograficzne oraz pobieranie danych ze stron. Bez parametrów zwraca podkategorie w wierszach `klucz (liczba programów) — opis`, z kluczem podkategorii jej programy w wierszach `nazwa [karta] — opis`, a ze słowami kluczowymi programy kategorii uporządkowane według trafności w wierszach `nazwa [kategoria][karta] — opis`. Narzędzie czyta rejestr katalogu i niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| filtrowanie i przekształcanie tekstu w potoku | `ProgramsData`, podkategoria `data-tekst-wiersze` albo `data-tekst-strumienie` |
| JSON, YAML, CSV: wybór pól, konwersja, zapytania | `ProgramsData`, podkategoria `data-json-csv` |
| PostgreSQL: praca codzienna, kopie, diagnostyka | `ProgramsData`, podkategoria `data-postgresql`, `data-postgresql-kopie`, `data-postgresql-diagnostyka` |
| SQLite, MariaDB i wyszukiwarki | `ProgramsData`, podkategoria `data-bazy-wyszukiwarki` |
| analiza, notatniki, raporty | `ProgramsData`, podkategoria `data-analiza-raporty` |
| dane geograficzne; pobieranie danych ze stron | `ProgramsData`, podkategoria `data-geo` albo `data-pobieranie-www` |
| uruchomienie i utrzymanie serwera bazy jako usługi | `ProgramsDevops` |
| wydobycie tabel z PDF i dokumentów biurowych | `ProgramsDocuments` |
| program do zadania opisanego słowami, gdy dziedzina nie jest znana | `SearchPrograms` |
| przegląd wszystkich kategorii z liczbą programów | `ProgramsCatalog` |
| wersja, wywołanie przykładowe, pułapki i instrukcja wybranego programu | `ProgramsDescribe` |
| uruchomienie wybranego programu na plikach | `ProgramsRun` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry. Wszystkie są opcjonalne.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `query` | string | nie | Słowa kluczowe zadania, od 2 do 200 znaków; wynik to najwyżej 30 programów tej kategorii od najtrafniejszego. Domyślnie brak. |
| `subcategory` | string | nie | Klucz podkategorii z wykazu zwracanego bez parametrów, do 120 znaków; wynik to programy tej podkategorii. Domyślnie brak: wynikiem jest wykaz podkategorii. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, najmniej 0; pełny wynik zawsze trafia do pliku sesji. Domyślnie 1000. |

Zależności: niepuste `query` przeszukuje całą kategorię i pomija `subcategory`; `query` złożone z samych odstępów jest traktowane jak brak zapytania.

Klucze podkategorii: `data-tekst-wiersze`, `data-tekst-strumienie`, `data-json-csv`, `data-csvw-rdf`, `data-postgresql`, `data-postgresql-kopie`, `data-postgresql-diagnostyka`, `data-bazy-wyszukiwarki`, `data-analiza-raporty`, `data-geo`, `data-pobieranie-www`.

## Przykłady

Podkategorie kategorii z liczbą programów (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{}
```

```text
data-tekst-wiersze (15) — Filtrowanie i przekształcanie tekstu wiersz po wierszu w potokach. Obejmuje grep, awk…
data-tekst-strumienie (13) — Pomocnicze operacje na strumieniach i plikach tekstowych. Zawierają łączenie i dzielenie…
data-json-csv (12) — Przetwarzanie danych strukturalnych w JSON, YAML, CSV i CBOR. Skupia jq, yq, Miller…
data-csvw-rdf (12) — Dane powiązane i metadane CSV on the Web. Gromadzi zamianę CSV na RDF, JSON i SQLite…
data-postgresql (12) — Codzienna praca z PostgreSQL 18. Obejmuje klienty psql i pgcli, zakładanie i usuwanie…
data-postgresql-kopie (12) — Kopie zapasowe, odtwarzanie i replikacja PostgreSQL 18. Zawiera pg_dump, pg_restore…
data-postgresql-diagnostyka (15) — Konserwacja, diagnostyka i pomiary wydajności PostgreSQL 18. Skupia VACUUM…
data-bazy-wyszukiwarki (13) — Pozostałe bazy i wyszukiwarki. Gromadzi SQLite, MariaDB i MySQL, wspólny klient usql…
data-analiza-raporty (14) — Analiza danych, notatniki i raporty. Obejmuje Pythona z pandas i Polars, jęz
[pominięto 208 zn.; pełny wynik: <katalog sesji>/native/results/work-10.txt]
```

Programy podkategorii `data-json-csv` (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{ "subcategory": "data-json-csv" }
```

```text
cbor2 — Dekoduje i waliduje binarne dane CBOR (RFC 8949) i wypisuje je jako JSON: pliki, stdin…
duckdb [karta] — Wykonuje zapytania SQL wprost na plikach CSV, JSON, Parquet, Excel i bazach SQLite, bez…
faker [karta] — Generuje realistyczne fikcyjne dane testowe: imiona, nazwiska, adresy, firmy, e-maile…
frictionless [karta] — Waliduje pliki CSV i JSON według schematu z regułami (typy, wymagane pola, zakresy…
glom [karta] — Wyciąga i przebudowuje zagnieżdżony JSON jedną deklaratywną specyfikacją: ścieżki z…
gron [karta] — Spłaszcza JSON do wierszy przypisań z pełną ścieżką, które można przeszukać grep lub rg…
jq [karta] — Filtruje, przekształca i agreguje JSON własnym językiem zapytań: wybór pól, select, map…
mlr [karta] — Przetwarza dane rekordowe CSV, TSV, JSON i JSON Lines jak tabelę: filtruje, dodaje pola…
petl [karta] — Przekształca tabele CSV i JSON jednym wyrażeniem Pythona z funkcjami petl: wczytanie z…
qsv [karta] — Wykonuje szybkie operacje na dużych plikach CSV i TSV: statyst
[pominięto 217 zn.; pełny wynik: <katalog sesji>/native/results/work-10.txt]
```

Programy kategorii pasujące do słów „csv do json”, od najtrafniejszego (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{ "query": "csv do json" }
```

```text
csvw2datasette [data][karta] — csvw2datasette (csvw 4.1.0, środowisko dzwiek/glos): z metadanych CSVW tworzy…
csvwdescribe [data][karta] — csvwdescribe (csvw 4.1.0, środowisko dzwiek/glos): rozpoznaje typy kolumn plików CSV i…
csvw2json [data][karta] — csvw2json (csvw 4.1.0, środowisko dzwiek/glos): konwertuje CSV z metadanymi CSVW do JSON… (nie do tego; zamiast: mlr --icsv --ojson cat, duckdb -json)
csvw2markdown [data][karta] — csvw2markdown (csvw 4.1.0, środowisko dzwiek/glos): tworzy dokumentację zbioru w…
csvw2sqlite [data][karta] — csvw2sqlite (csvw 4.1.0, środowisko dzwiek/glos): ładuje tabele CSV opisane metadanymi…
csvwvalidate [data][karta] — csvwvalidate (csvw 4.1.0, środowisko dzwiek/glos): waliduje CSV względem metadanych CSVW…
jq [data][karta] — jq 1.8.1: filtruje, przekształca i agreguje JSON — select, map, group_by, reduce…
mlr [data][karta] — Miller 6.16.0: przetwarza rekordy CSV, TSV, JSON i JSON Lines — filter, put (DSL)…
ogr2ogr [data][karta] — GDAL/OGR 3.12.2: konw
[pominięto 2428 zn.; pełny wynik: <katalog sesji>/native/results/work-27.txt]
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
- `ERR not_found: Podkategoria „…” nie istnieje w kategorii data. Dostępne: …` — klucz spoza wykazu; komunikat wymienia poprawne klucze.
- `ERR not_found: Kategoria „data” nie istnieje.` — przydział profilu nie zawiera żadnego programu tej kategorii; dostępne kategorie podaje `ProgramsCatalog`.
- `query` podane razem z `subcategory` przeszukuje całą kategorię; `subcategory` jest pomijane.
- Brak trafień nie jest błędem: wynik to `Brak wyników: „…” w kategorii data.`; wtedy szukaj w całym katalogu narzędziem `SearchPrograms`.
- `query` zwraca do 30 pozycji, a w 1000 znakach mieści się około dziewięciu; zawęź słowa, podnieś `max_chars` albo odczytaj plik pełnego wyniku.
- Dopisek `(nie do tego; zamiast: X)` przy trafieniu oznacza, że zapytanie opisuje sytuację, do której program się nie nadaje; wybierz program X.
- Wiersz wykazu nie zastępuje karty: opcje i pułapki programu podaje `ProgramsDescribe`.

## Narzędzia powiązane

- `SearchPrograms` — szuka programu według opisu zadania w całym katalogu; `ProgramsData` pokazuje jedną dziedzinę w całości.
- `ProgramsCatalog` — wykaz wszystkich kategorii; otwiera też dowolną kategorię po kluczu, bez wyszukiwania słowami.
- `ProgramsDescribe` — karta i instrukcja programu wybranego z wykazu; jej odczyt usuwa znacznik `[karta]` i odblokowuje uruchomienie.
- `ProgramsRun` — uruchamia wybrany program na plikach i zwraca pliki wynikowe.
- `ProgramsDevops` — kategoria pracy na serwerach: pliki, usługi, wdrożenia.
- `ProgramsDocuments` — kategoria dokumentów, PDF, składu i języka polskiego.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
