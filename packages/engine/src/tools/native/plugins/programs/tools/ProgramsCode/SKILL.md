---
name: programs-code
description: "Wykaz programów katalogu z kategorii code: środowiska i kompilatory języków (Python, JavaScript i TypeScript, Go, Rust, Java, C i C++, Ruby i PHP), platformy JVM i .NET, systemy budowania i pakowania, git, lintery i formatery, wyszukiwanie w kodzie, indeksy, generatory oraz debugery. Używaj, gdy pada „czym to skompilować”, „jaki linter”, „sformatuj kod”, „zbuduj projekt”, „jak to zdebugować” oraz przed wyborem programu z tej dziedziny."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsCode
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/ProgramsCode/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# ProgramsCode — programy do programowania i budowy aplikacji

## Do czego służy

`ProgramsCode` jest wykazem programów kategorii `code` katalogu programów (312 programów w 22 podkategoriach w chwili opisu): środowiska i kompilatory języków (Python, JavaScript i TypeScript, Go, Rust, Java, C i C++, Ruby i PHP), platformy JVM i .NET, systemy budowania i pakowania, git, lintery i formatery, wyszukiwanie w kodzie, indeksy, generatory oraz debugery. Bez parametrów zwraca podkategorie w wierszach `klucz (liczba programów) — opis`, z kluczem podkategorii jej programy w wierszach `nazwa [karta] — opis`, a ze słowami kluczowymi programy kategorii uporządkowane według trafności w wierszach `nazwa [kategoria][karta] — opis`. Narzędzie czyta rejestr katalogu i niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| uruchomienie i pakiety projektu w Pythonie; typy, lint i format | `ProgramsCode`, podkategoria `code-python` albo `code-python-typy` |
| środowisko i pakiety JavaScript i TypeScript; lint i format | `ProgramsCode`, podkategoria `code-javascript` albo `code-javascript-jakosc` |
| kompilacja i analiza w Go, Rust, Javie, C i C++ | `ProgramsCode`, podkategoria `code-go`, `code-rust`, `code-java`, `code-c-cpp` |
| system budowania, pakowanie, kompilacja krzyżowa i WebAssembly | `ProgramsCode`, podkategoria `code-budowanie`, `code-pakowanie`, `code-krzyzowa-wasm` |
| praca z repozytorium git, wyszukiwanie w kodzie, debugowanie | `ProgramsCode`, podkategoria `code-git`, `code-wyszukiwanie`, `code-debugowanie` |
| testy jednostkowe, pokrycie, fuzzing | `ProgramsTests` |
| podatności w kodzie i zależnościach, sekrety | `ProgramsSecurity` |
| frameworki stron i aplikacji WWW | `ProgramsWeb` |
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

Klucze podkategorii: `code-python`, `code-python-typy`, `code-javascript`, `code-javascript-jakosc`, `code-go`, `code-rust`, `code-java`, `code-jvm-dotnet`, `code-jvm-diagnostyka`, `code-c-cpp`, `code-budowanie`, `code-ruby-php`, `code-pakowanie`, `code-aplikacje`, `code-krzyzowa-wasm`, `code-git`, `code-jakosc`, `code-wyszukiwanie`, `code-indeksy`, `code-generatory`, `code-pliki-lint`, `code-debugowanie`.

## Przykłady

Podkategorie kategorii z liczbą programów (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{}
```

```text
code-python (16) — Uruchamianie i prowadzenie projektów w Pythonie. Skupia interpretery środowiskowe…
code-python-typy (14) — Sprawdzanie typów, lintowanie i formatowanie kodu Pythona. Gromadzi mypy, pyrefly…
code-javascript (16) — Środowiska uruchomieniowe i menedżery pakietów dla JavaScriptu i TypeScriptu. Obejmuje…
code-javascript-jakosc (13) — Lintowanie, formatowanie i porządkowanie kodu JavaScript i TypeScript. Zawiera ESLint…
code-go (14) — Kompilacja, testy i analiza programów w Go. Skupia polecenie go, gopls, golangci-lint…
code-rust (15) — Budowa i utrzymanie projektów w Rust. Gromadzi cargo, rustc i rustup, formatowanie…
code-java (16) — Narzędzia JDK 21 do kompilacji, uruchamiania i pakowania programów w Javie. Obejmuje…
code-jvm-dotnet (13) — Budowa i kontrola jakości projektów JVM oraz .NET. Zawiera Gradle i Maven, migracje…
code-jvm-diagnostyka (12) — Diagnostyka i profilowanie działającej maszyny wirtualnej Javy. Skupia zrzuty wątków i…
code-c-cpp (14) — Kompilowanie i 
[pominięto 1351 zn.; pełny wynik: <katalog sesji>/native/results/work-9.txt]
```

Programy kategorii pasujące do słów „debugger”, od najtrafniejszego:

```json
{ "query": "debugger" }
```

```text
gdbserver [code][karta] — gdbserver 17.1 (GNU): uruchamia program pod kontrolą i udostępnia go gdb przez TCP lub…
netcoredbg [code][karta] — Debuger .NET (cli, MI, DAP): pułapki, zmienne, stos.
```

Programy podkategorii `code-go` (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{ "subcategory": "code-go" }
```

```text
benchstat [karta] — Statystycznie porównuje wyniki go test -bench: mediana, przedział ufności i p-wartość…
deadcode [karta] — Wskazuje funkcje i metody Go nieosiągalne z main() w całym programie na podstawie grafu…
dupl [karta] — Wykrywa powielony kod w projektach Go przez porównanie drzew składni, więc znajduje…
go [karta] — Kompiluje, testuje i uruchamia programy Go 1.26 oraz zarządza modułami: build, run, test…
go-callvis [karta] — Rysuje graf wywołań funkcji programu Go do SVG, PNG albo pliku DOT przez Graphviz: jeden…
goda [karta] — Analizuje graf importów między pakietami Go: drzewo, lista, graf dot do SVG, tabela cut…
gofmt — Formatuje kod Go do jednego kanonicznego stylu bez opcji wyglądu: -l wypisuje…
goimports [karta] — Formatuje kod Go jak gofmt i naprawia listę importów: dopisuje brakujące, usuwa…
golangci-lint [karta] — Uruchamia naraz zestaw linterów Go (117 dostępnych: errcheck, staticcheck, gosec…
gopls [karta] — Bada i refaktoryzuje kod Go z wiersza poleceń jak edytor:
[pominięto 453 zn.; pełny wynik: <katalog sesji>/native/results/work-7.txt]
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
- `ERR not_found: Podkategoria „…” nie istnieje w kategorii code. Dostępne: …` — klucz spoza wykazu; komunikat wymienia poprawne klucze.
- `ERR not_found: Kategoria „code” nie istnieje.` — przydział profilu nie zawiera żadnego programu tej kategorii; dostępne kategorie podaje `ProgramsCatalog`.
- `query` podane razem z `subcategory` przeszukuje całą kategorię; `subcategory` jest pomijane.
- Brak trafień nie jest błędem: wynik to `Brak wyników: „…” w kategorii code.`; wtedy szukaj w całym katalogu narzędziem `SearchPrograms`.
- `query` zwraca do 30 pozycji, a w 1000 znakach mieści się około dziewięciu; zawęź słowa, podnieś `max_chars` albo odczytaj plik pełnego wyniku.
- Dopisek `(nie do tego; zamiast: X)` przy trafieniu oznacza, że zapytanie opisuje sytuację, do której program się nie nadaje; wybierz program X.
- Wiersz wykazu nie zastępuje karty: opcje i pułapki programu podaje `ProgramsDescribe`.

## Narzędzia powiązane

- `SearchPrograms` — szuka programu według opisu zadania w całym katalogu; `ProgramsCode` pokazuje jedną dziedzinę w całości.
- `ProgramsCatalog` — wykaz wszystkich kategorii; otwiera też dowolną kategorię po kluczu, bez wyszukiwania słowami.
- `ProgramsDescribe` — karta i instrukcja programu wybranego z wykazu; jej odczyt usuwa znacznik `[karta]` i odblokowuje uruchomienie.
- `ProgramsRun` — uruchamia wybrany program na plikach i zwraca pliki wynikowe.
- `ProgramsTests` — kategoria testowania aplikacji i stron.
- `ProgramsSecurity` — kategoria bezpieczeństwa kodu, serwerów i dokumentów.
- `ProgramsWeb` — kategoria stron i aplikacji WWW.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
