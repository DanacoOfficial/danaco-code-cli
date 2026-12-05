---
name: programs-tests
description: "Wykaz programów katalogu z kategorii tests: testy jednostkowe i integracyjne z pomiarem pokrycia, testy mutacyjne i fuzzing, testy API, protokołów i obciążenia, testy interfejsu w przeglądarce i w aplikacjach oraz kontrola jakości stron, dostępności i wyglądu. Używaj, gdy pada „uruchom testy”, „zmierz pokrycie kodu”, „test obciążeniowy”, „test w przeglądarce”, „sprawdź dostępność strony” oraz przed wyborem programu z tej dziedziny."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsTests
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/ProgramsTests/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# ProgramsTests — programy do testowania aplikacji i stron

## Do czego służy

`ProgramsTests` jest wykazem programów kategorii `tests` katalogu programów (65 programów w 5 podkategoriach w chwili opisu): testy jednostkowe i integracyjne z pomiarem pokrycia, testy mutacyjne i fuzzing, testy API, protokołów i obciążenia, testy interfejsu w przeglądarce i w aplikacjach oraz kontrola jakości stron, dostępności i wyglądu. Bez parametrów zwraca podkategorie w wierszach `klucz (liczba programów) — opis`, z kluczem podkategorii jej programy w wierszach `nazwa [karta] — opis`, a ze słowami kluczowymi programy kategorii uporządkowane według trafności w wierszach `nazwa [kategoria][karta] — opis`. Narzędzie czyta rejestr katalogu i niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| testy jednostkowe i integracyjne, pokrycie | `ProgramsTests`, podkategoria `tests-jednostkowe-pokrycie` |
| testy mutacyjne, fuzzing | `ProgramsTests`, podkategoria `tests-mutacje-fuzzing` |
| testy API, protokołów i obciążenia | `ProgramsTests`, podkategoria `tests-api-obciazenie` |
| testy interfejsu w przeglądarce i aplikacjach | `ProgramsTests`, podkategoria `tests-przegladarka-aplikacje` |
| jakość strony, dostępność, porównanie wyglądu | `ProgramsTests`, podkategoria `tests-strony-jakosc` |
| podatności i sekrety | `ProgramsSecurity` |
| budowa strony, zrzuty i przeglądarki bez okna poza testami | `ProgramsWeb` |
| lint, typy i kompilacja | `ProgramsCode` |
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

Klucze podkategorii: `tests-jednostkowe-pokrycie`, `tests-mutacje-fuzzing`, `tests-api-obciazenie`, `tests-przegladarka-aplikacje`, `tests-strony-jakosc`.

## Przykłady

Podkategorie kategorii z liczbą programów z limitem znaków obniżonym do 230 (wynik ucięty):

```json
{ "max_chars": 230 }
```

```text
tests-jednostkowe-pokrycie (15) — Testy jednostkowe i integracyjne oraz pomiar pokrycia kodu. Skupia pytest, Jest, Vitest…
tests-mutacje-fuzzing (16) — Sprawdzanie, czy testy łapią błędy, i szukanie awarii losowymi danymi. Gromadz
[pominięto 356 zn.; pełny wynik: <katalog sesji>/native/results/work-9.txt]
```

Programy podkategorii `tests-przegladarka-aplikacje`:

```json
{ "subcategory": "tests-przegladarka-aplikacje" }
```

```text
appium [karta] — Uruchamia serwer WebDriver Appium 3.8.0 ze sterownikiem UiAutomator2 do automatyzacji i…
geckodriver [karta] — Udostępnia serwer WebDriver W3C i BiDi, przez który Selenium, WebdriverIO albo zwykłe…
maestro [karta] — Testuje interfejs aplikacji Android i iOS według przepływów YAML bez kodu (Maestro…
maszyna-windows [karta] — Daje jednorazową sesję Windows 11 z uprawnieniami administratora, startującą z czystego…
playwright [karta] — Testuje strony i aplikacje web jak użytkownik w Chromium, Firefoksie i WebKicie oraz w…
python-automatyzacja [karta] — Uruchamia skrypty Pythona sterujące przeglądarką, pulpitem i Windows: Selenium z…
tauri-driver [karta] — Pośredniczy między klientem WebDriver (WebdriverIO, Selenium, curl) a WebKitWebDriver w…
wdio [karta] — Uruchamia testy end-to-end WebdriverIO przez protokół WebDriver: runner z Mocha…
wpt [karta] — Uruchamia Web Platform Tests, czyli ponad 160 tysięcy plików testów standardów sieci…
```

Programy kategorii pasujące do słów „pokrycie kodu”, od najtrafniejszego (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{ "query": "pokrycie kodu" }
```

```text
jest [tests][karta] — Jest 30.5.2: testy jednostkowe i integracyjne JavaScript/TypeScript w Node — expect…
cargo-llvm-cov [tests][karta] — cargo-llvm-cov 0.9.1: pokrycie kodu Rust testami metodą LLVM source-based — regiony…
coverage [tests][karta] — Pokrycie kodu Pythona testami lub uruchomieniem (Coverage.py 7.16.1): wiersze i gałęzie…
kcov [tests][karta] — kcov 43: pokrycie kodu bez rekompilacji — skrypty Bash i binarki C/C++/Rust z -g; raport…
pytest [tests][karta] — Testy jednostkowe i integracyjne Pythona (pytest 9.1.1, Python 3.13) z pytest-cov…
gcovr [tests][karta] — gcovr 7.2: raporty pokrycia C/C++ z danych gcov — tabela linii, gałęzi i funkcji, HTML…
llvm-cov [tests][karta] — llvm-cov (LLVM 21.1.8): raporty pokrycia source-based dla programów C/C++ kompilowanych…
infection [tests][karta] — Infection 0.35.5: testy mutacyjne PHP (PHPUnit, Pest) — mutanty kodu, MSI, Mutation Code…
jazzer [tests][karta] — Jazzer 0.30.0: fuzzing JVM (Java, Kotlin) sterowany pokryciem — cel fuzzerT
[pominięto 2233 zn.; pełny wynik: <katalog sesji>/native/results/work-8.txt]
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
- `ERR not_found: Podkategoria „…” nie istnieje w kategorii tests. Dostępne: …` — klucz spoza wykazu; komunikat wymienia poprawne klucze.
- `ERR not_found: Kategoria „tests” nie istnieje.` — przydział profilu nie zawiera żadnego programu tej kategorii; dostępne kategorie podaje `ProgramsCatalog`.
- `query` podane razem z `subcategory` przeszukuje całą kategorię; `subcategory` jest pomijane.
- Brak trafień nie jest błędem: wynik to `Brak wyników: „…” w kategorii tests.`; wtedy szukaj w całym katalogu narzędziem `SearchPrograms`.
- `query` zwraca do 30 pozycji, a w 1000 znakach mieści się około dziewięciu; zawęź słowa, podnieś `max_chars` albo odczytaj plik pełnego wyniku.
- Dopisek `(nie do tego; zamiast: X)` przy trafieniu oznacza, że zapytanie opisuje sytuację, do której program się nie nadaje; wybierz program X.
- Wiersz wykazu nie zastępuje karty: opcje i pułapki programu podaje `ProgramsDescribe`.

## Narzędzia powiązane

- `SearchPrograms` — szuka programu według opisu zadania w całym katalogu; `ProgramsTests` pokazuje jedną dziedzinę w całości.
- `ProgramsCatalog` — wykaz wszystkich kategorii; otwiera też dowolną kategorię po kluczu, bez wyszukiwania słowami.
- `ProgramsDescribe` — karta i instrukcja programu wybranego z wykazu; jej odczyt usuwa znacznik `[karta]` i odblokowuje uruchomienie.
- `ProgramsRun` — uruchamia wybrany program na plikach i zwraca pliki wynikowe.
- `ProgramsSecurity` — kategoria bezpieczeństwa kodu, serwerów i dokumentów.
- `ProgramsWeb` — kategoria stron i aplikacji WWW.
- `ProgramsCode` — kategoria programowania i budowy aplikacji.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
