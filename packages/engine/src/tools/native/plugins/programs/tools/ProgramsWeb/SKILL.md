---
name: programs-web
description: "Wykaz programów katalogu z kategorii web: SEO i treść stron, przeglądarki bez okna i kontrola stron, witryny statyczne, blogi i systemy CMS, frameworki serwerowe i gotowe aplikacje oraz frontend, komponenty interfejsu i rozszerzenia przeglądarki. Używaj, gdy pada „postaw stronę”, „jaki generator stron”, „zrób zrzut strony”, „sprawdź odnośniki”, „analiza SEO” oraz przed wyborem programu z tej dziedziny."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsWeb
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/ProgramsWeb/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


# ProgramsWeb — programy do stron i aplikacji WWW

## Do czego służy

`ProgramsWeb` jest wykazem programów kategorii `web` katalogu programów (65 programów w 5 podkategoriach w chwili opisu): SEO i treść stron, przeglądarki bez okna i kontrola stron, witryny statyczne, blogi i systemy CMS, frameworki serwerowe i gotowe aplikacje oraz frontend, komponenty interfejsu i rozszerzenia przeglądarki. Bez parametrów zwraca podkategorie w wierszach `klucz (liczba programów) — opis`, z kluczem podkategorii jej programy w wierszach `nazwa [karta] — opis`, a ze słowami kluczowymi programy kategorii uporządkowane według trafności w wierszach `nazwa [kategoria][karta] — opis`. Narzędzie czyta rejestr katalogu i niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| analiza SEO, treść strony | `ProgramsWeb`, podkategoria `web-seo-tresc` |
| przeglądarka bez okna, zrzut, kontrola odnośników | `ProgramsWeb`, podkategoria `web-przegladarka-kontrola` |
| witryna statyczna, blog, CMS | `ProgramsWeb`, podkategoria `web-statyczne-cms` |
| framework serwerowy, gotowa aplikacja | `ProgramsWeb`, podkategoria `web-backend-aplikacje` |
| frontend, komponenty interfejsu | `ProgramsWeb`, podkategoria `web-frontend-komponenty` |
| testy interfejsu, dostępność, porównanie wyglądu | `ProgramsTests` |
| treść jednej strony spod adresu | `Fetch` |
| grafika, ikony i kroje pisma na stronę | `ProgramsGraphics` |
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

Klucze podkategorii: `web-seo-tresc`, `web-przegladarka-kontrola`, `web-statyczne-cms`, `web-backend-aplikacje`, `web-frontend-komponenty`.

## Przykłady

Podkategorie kategorii z liczbą programów:

```json
{}
```

```text
web-seo-tresc (10) — SEO i treści stron. Obejmuje przeszukiwanie witryn advertools, dane z Google Search…
web-przegladarka-kontrola (15) — Przeglądarki bezgłowe i kontrola stron. Zawiera Chrome, Puppeteer i Playwright MCP…
web-statyczne-cms (13) — Witryny statyczne, blogi i systemy CMS. Skupia Astro, Hugo, Zolę, Starlight, Ghost…
web-backend-aplikacje (13) — Frameworki serwerowe i gotowe aplikacje webowe. Gromadzi Django, Flask, Laravel…
web-frontend-komponenty (14) — Frontend, komponenty interfejsu i rozszerzenia przeglądarki. Obejmuje Vite, Tailwind…
```

Programy kategorii pasujące do słów „sprawdzanie odnośników”, od najtrafniejszego:

```json
{ "query": "sprawdzanie odnośników" }
```

```text
linkinator [web][karta] — Wykrywa zepsute odnosniki (404, petle przekierowan) w katalogu zbudowanej strony albo…
zola [web][karta] — Generator stron statycznych w jednej binarce: Markdown z frontmatterem TOML, szablony…
lychee [web][karta] — lychee 0.24.2 (Rust): równoległa kontrola odnośników w HTML, Markdown i pod adresami…
ghost [web][karta] — Ghost-CLI 1.32.5 z Node 24: instalacja i obsługa bloga, newslettera i płatnych…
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
- `ERR not_found: Podkategoria „…” nie istnieje w kategorii web. Dostępne: …` — klucz spoza wykazu; komunikat wymienia poprawne klucze.
- `ERR not_found: Kategoria „web” nie istnieje.` — przydział profilu nie zawiera żadnego programu tej kategorii; dostępne kategorie podaje `ProgramsCatalog`.
- `query` podane razem z `subcategory` przeszukuje całą kategorię; `subcategory` jest pomijane.
- Brak trafień nie jest błędem: wynik to `Brak wyników: „…” w kategorii web.`; wtedy szukaj w całym katalogu narzędziem `SearchPrograms`.
- `query` zwraca do 30 pozycji, a w 1000 znakach mieści się około dziewięciu; zawęź słowa, podnieś `max_chars` albo odczytaj plik pełnego wyniku.
- Dopisek `(nie do tego; zamiast: X)` przy trafieniu oznacza, że zapytanie opisuje sytuację, do której program się nie nadaje; wybierz program X.
- Wiersz wykazu nie zastępuje karty: opcje i pułapki programu podaje `ProgramsDescribe`.

## Narzędzia powiązane

- `SearchPrograms` — szuka programu według opisu zadania w całym katalogu; `ProgramsWeb` pokazuje jedną dziedzinę w całości.
- `ProgramsCatalog` — wykaz wszystkich kategorii; otwiera też dowolną kategorię po kluczu, bez wyszukiwania słowami.
- `ProgramsDescribe` — karta i instrukcja programu wybranego z wykazu; jej odczyt usuwa znacznik `[karta]` i odblokowuje uruchomienie.
- `ProgramsRun` — uruchamia wybrany program na plikach i zwraca pliki wynikowe.
- `ProgramsTests` — kategoria testowania aplikacji i stron.
- `Fetch` — pobiera treść jednej strony spod adresu, bez sięgania po program katalogu.
- `ProgramsGraphics` — kategoria grafiki: wektory, kroje pisma, kolor, diagramy.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
