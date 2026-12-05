---
name: programs-mobile
description: "Wykaz programów katalogu z kategorii mobile: budowa aplikacji na Androida i iOS (Flutter, Capacitor, .NET MAUI, Expo), praca z pakietami APK i AAB, połączenie z telefonem albo emulatorem przez adb, emulator Androida oraz pakowanie aplikacji PWA dla sklepu. Używaj, gdy pada „zbuduj APK”, „podpisz aplikację”, „przygotuj AAB do sklepu”, „zrób aplikację z PWA”, „uruchom na emulatorze” oraz przed wyborem programu z tej dziedziny."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsMobile
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/ProgramsMobile/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# ProgramsMobile — programy do aplikacji mobilnych

## Do czego służy

`ProgramsMobile` jest wykazem programów kategorii `mobile` katalogu programów (19 programów w chwili opisu): budowa aplikacji na Androida i iOS (Flutter, Capacitor, .NET MAUI, Expo), praca z pakietami APK i AAB, połączenie z telefonem albo emulatorem przez adb, emulator Androida oraz pakowanie aplikacji PWA dla sklepu. Kategoria nie ma podkategorii: wywołanie bez parametrów zwraca od razu wszystkie programy w wierszach `nazwa [karta] — opis`, a ze słowami kluczowymi programy uporządkowane według trafności w wierszach `nazwa [kategoria][karta] — opis`. Narzędzie czyta rejestr katalogu i niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| budowa aplikacji na Androida i iOS | `ProgramsMobile` bez parametrów albo `query` |
| pakiet APK albo AAB: budowa, podpis, rozpakowanie | `ProgramsMobile` `query: "podpis apk"` |
| aplikacja PWA jako aplikacja na Androida | `ProgramsMobile` `query: "pwa"` |
| maszyna z emulatorem Androida do uruchomienia aplikacji | `VmCatalog` |
| kompilator i narzędzia języka (Dart, .NET, Java) | `ProgramsCode` |
| testy interfejsu aplikacji | `ProgramsTests` |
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

Wszystkie programy kategorii (kategoria nie ma podkategorii) z limitem znaków obniżonym do 600 (wynik ucięty):

```json
{ "max_chars": 600 }
```

```text
adb [karta] — Łączy się z telefonem lub emulatorem Android: instalacja APK, logcat, zrzut ekranu…
android-emulator [karta] — Daje jednorazowe urządzenie Android 15 (telefon albo tablet, Google APIs, bez Sklepu…
apktool [karta] — Rozpakowuje gotowy APK do czytelnego manifestu, zasobów XML i kodu smali, a po zmianach…
bubblewrap [karta] — Pakuje PWA jako aplikację Android w Trusted Web Activity i buduje podpisany APK oraz…
bundletool [karta] — Pracuje z pakietami Android App Bundle (bundletool 1.18.3): waliduje AAB, pokazuje…
capacitor [karta] — Prowadzi istniejącą aplikację web (Vite, React, Vu
[pominięto 1440 zn.; pełny wynik: <katalog sesji>/native/results/work-22.txt]
```

Programy kategorii pasujące do słów „emulator”, od najtrafniejszego:

```json
{ "query": "emulator" }
```

```text
android-emulator [mobile][karta] — Android 15 strefy środowisk (emulator bez okna, Google APIs, bez Sklepu Play)… <!-- nazwy-ok -->
adb [mobile][karta] — Android Debug Bridge 1.0.41 (platform-tools 37.0.1) z narzędziami SDK: instalacja APK… <!-- nazwy-ok -->
```

Kategoria nie ma podkategorii, więc każdy klucz podkategorii kończy się błędem z pustą listą „Dostępne”:

```json
{ "subcategory": "mobile-android" }
```

```text
ERR not_found: Podkategoria „mobile-android” nie istnieje w kategorii mobile. Kategoria mobile nie ma podkategorii; wywołaj bez pola subcategory.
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
- `ERR not_found: Podkategoria „…” nie istnieje w kategorii mobile. Kategoria mobile nie ma podkategorii; wywołaj bez pola subcategory.` — ta kategoria nie ma podziału; pomiń `subcategory`.
- `ERR not_found: Kategoria „mobile” nie istnieje.` — przydział profilu nie zawiera żadnego programu tej kategorii; dostępne kategorie podaje `ProgramsCatalog`.
- `query` podane razem z `subcategory` przeszukuje całą kategorię; `subcategory` jest pomijane.
- Brak trafień nie jest błędem: wynik to `Brak wyników: „…” w kategorii mobile.`; wtedy szukaj w całym katalogu narzędziem `SearchPrograms`.
- `query` zwraca do 30 pozycji, a w 1000 znakach mieści się około dziewięciu; zawęź słowa, podnieś `max_chars` albo odczytaj plik pełnego wyniku.
- Dopisek `(nie do tego; zamiast: X)` przy trafieniu oznacza, że zapytanie opisuje sytuację, do której program się nie nadaje; wybierz program X.
- Wiersz wykazu nie zastępuje karty: opcje i pułapki programu podaje `ProgramsDescribe`.

## Narzędzia powiązane

- `SearchPrograms` — szuka programu według opisu zadania w całym katalogu; `ProgramsMobile` pokazuje jedną dziedzinę w całości.
- `ProgramsCatalog` — wykaz wszystkich kategorii; otwiera też dowolną kategorię po kluczu, bez wyszukiwania słowami.
- `ProgramsDescribe` — karta i instrukcja programu wybranego z wykazu; jej odczyt usuwa znacznik `[karta]` i odblokowuje uruchomienie.
- `ProgramsRun` — uruchamia wybrany program na plikach i zwraca pliki wynikowe.
- `VmCatalog` — wykaz maszyn wirtualnych, w tym emulatora Androida, na których uruchamia się zbudowaną aplikację.
- `ProgramsCode` — kategoria programowania i budowy aplikacji.
- `ProgramsTests` — kategoria testowania aplikacji i stron.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
