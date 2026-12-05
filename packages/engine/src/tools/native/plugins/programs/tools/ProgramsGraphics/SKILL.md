---
name: programs-graphics
description: "Wykaz programów katalogu z kategorii graphics: diagramy i projekty interfejsów z tekstu, edycja grafiki wektorowej i rastrowej oraz skład do druku, wektoryzacja bitmap i grafika generatywna, tworzenie i używanie krojów pisma, kolor, kontrast i profile ICC, zasoby marki, ikony i kody oraz darmowe zdjęcia i ilustracje. Używaj, gdy pada „narysuj diagram”, „zwektoryzuj logo”, „przygotuj do druku”, „wygeneruj kod QR”, „sprawdź kontrast” oraz przed wyborem programu z tej dziedziny."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsGraphics
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/ProgramsGraphics/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# ProgramsGraphics — programy do grafiki wektorowej i rastrowej

## Do czego służy

`ProgramsGraphics` jest wykazem programów kategorii `graphics` katalogu programów (94 programy w 8 podkategoriach w chwili opisu): diagramy i projekty interfejsów z tekstu, edycja grafiki wektorowej i rastrowej oraz skład do druku, wektoryzacja bitmap i grafika generatywna, tworzenie i używanie krojów pisma, kolor, kontrast i profile ICC, zasoby marki, ikony i kody oraz darmowe zdjęcia i ilustracje. Bez parametrów zwraca podkategorie w wierszach `klucz (liczba programów) — opis`, z kluczem podkategorii jej programy w wierszach `nazwa [karta] — opis`, a ze słowami kluczowymi programy kategorii uporządkowane według trafności w wierszach `nazwa [kategoria][karta] — opis`. Narzędzie czyta rejestr katalogu i niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| diagram albo projekt interfejsu z tekstu | `ProgramsGraphics`, podkategoria `graphics-diagramy` |
| edycja SVG i bitmap, skład materiałów do druku | `ProgramsGraphics`, podkategoria `graphics-edytory-svg` |
| bitmapa na wektor, grafika generatywna | `ProgramsGraphics`, podkategoria `graphics-wektoryzacja` |
| budowa i kontrola kroju pisma; podzbiory i użycie krojów na stronie | `ProgramsGraphics`, podkategoria `graphics-kroje-produkcja` albo `graphics-kroje-uzycie` |
| kolor, kontrast, profile ICC i CMYK | `ProgramsGraphics`, podkategoria `graphics-kolor-icc` |
| favicony, ikony, kody QR i kreskowe; zdjęcia stockowe | `ProgramsGraphics`, podkategoria `graphics-marka-kody` albo `graphics-zdjecia-stock` |
| skalowanie, kompresja i retusz gotowych zdjęć | `ProgramsImages` |
| scena i render 3D | `Programs3d` |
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

Klucze podkategorii: `graphics-diagramy`, `graphics-edytory-svg`, `graphics-wektoryzacja`, `graphics-kroje-produkcja`, `graphics-kroje-uzycie`, `graphics-kolor-icc`, `graphics-marka-kody`, `graphics-zdjecia-stock`.

## Przykłady

Podkategorie kategorii z liczbą programów:

```json
{}
```

```text
graphics-diagramy (10) — Diagramy i projekty interfejsów tworzone z tekstu lub przez MCP. Zawiera D2, Graphviz…
graphics-edytory-svg (17) — Edycja grafiki wektorowej i rastrowej oraz skład materiałów drukowanych. Skupia…
graphics-wektoryzacja (12) — Wektoryzacja bitmap i grafika generatywna. Gromadzi potrace, vtracer, autotrace…
graphics-kroje-produkcja (12) — Tworzenie i kontrola jakości krojów pisma. Obejmuje FontForge, fontc, gftools, Fontra…
graphics-kroje-uzycie (10) — Używanie krojów pisma w publikacjach i na stronach. Zawiera podzbiory WOFF2 przez…
graphics-kolor-icc (13) — Kolor, kontrast i profile do druku. Skupia profile ICC i CMYK, przeliczanie kolorów…
graphics-marka-kody (12) — Zasoby marki, ikony i kody. Gromadzi favicony i zasoby PWA, zestawy ikon Iconify, tokeny…
graphics-zdjecia-stock (8) — Wyszukiwanie darmowych zdjęć, ilustracji i dzieł z domeny publicznej. Obejmuje Unsplash…
```

Programy podkategorii `graphics-diagramy` (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{ "subcategory": "graphics-diagramy" }
```

```text
d2 [karta] — Rysuje diagramy z tekstu w języku D2: architekturę z zagnieżdżonymi kontenerami…
dot [karta] — Układa grafy opisane w języku DOT warstwowo (Graphviz 14.1.2) i zapisuje SVG, PNG, PDF…
drawio [karta] — Eksportuje diagramy draw.io bez okna do PNG, SVG, PDF i XML, czyta też Mermaid i CSV, i…
excalidraw-canvas [karta] — Steruje z wiersza poleceń kanwą Excalidraw: uruchamia serwer kanwy w tle, dodaje…
excalidraw-eksport [karta] — Renderuje scenę Excalidraw (plik .excalidraw) do SVG albo PNG oficjalną biblioteką w…
excalidraw-mcp [karta] — Udostępnia agentowi przez MCP żywą kanwę Excalidraw (26 narzędzi): tworzenie prostokątów…
figma-mcp [karta] — Pobiera przez MCP z pliku Figma klienta opis wybranej ramki — układ, auto layout, style…
mmdc [karta] — Renderuje diagramy Mermaid (przepływ, sekwencja, klasy, ER, stany, Gantt, mindmap) z…
penpot-mcp [karta] — Prowadzi projektowanie interfejsów w Penpocie przez MCP: koncepcja ekranu przed…
plantuml [karta] — Renderuje diagramy zapisane
[pominięto 59 zn.; pełny wynik: <katalog sesji>/native/results/work-17.txt]
```

Programy kategorii pasujące do słów „kod qr”, od najtrafniejszego (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{ "query": "kod qr" }
```

```text
qrencode [graphics][karta] — qrencode 4.1.1: zwykły kod QR (także Micro QR) z tekstu lub adresu do PNG, SVG, EPS albo…
qr-marka [graphics][karta] — Kod QR w stylu marki (qr-code-styling 1.9.2): kształt modułów i narożników, kolor lub…
segno [graphics][karta] — Kody QR i Micro QR do SVG, PDF, EPS i PNG z osobnym kolorem każdej warstwy symbolu; API…
zint [graphics][karta] — Ponad 100 symbologii kreskowych i 2D (EAN, UPC, ITF-14, Code 128, GS1-128, GS1…
figma-mcp [graphics][karta] — Serwer MCP Figma Context (figma-developer-mcp 0.13.2): układ, style, teksty i komponenty…
style-dictionary [graphics][karta] — Style Dictionary 5.5.5: tokeny projektowe z JSON (DTCG $value albo klasyczny value)…
apca-kontrast [graphics][karta] — Kontrast tekstu i tła według APCA (Lc, projekt WCAG 3) z klasyfikacją i minimalnym…
fantasticon [graphics][karta] — Font ikon (WOFF2, WOFF, TTF, EOT, SVG) z katalogu SVG wraz z CSS klas .icon-nazwa…
penpot-mcp [graphics][karta] — Serwer MCP Penpot 2.17: agent czyta i z
[pominięto 1649 zn.; pełny wynik: <katalog sesji>/native/results/work-18.txt]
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
- `ERR not_found: Podkategoria „…” nie istnieje w kategorii graphics. Dostępne: …` — klucz spoza wykazu; komunikat wymienia poprawne klucze.
- `ERR not_found: Kategoria „graphics” nie istnieje.` — przydział profilu nie zawiera żadnego programu tej kategorii; dostępne kategorie podaje `ProgramsCatalog`.
- `query` podane razem z `subcategory` przeszukuje całą kategorię; `subcategory` jest pomijane.
- Brak trafień nie jest błędem: wynik to `Brak wyników: „…” w kategorii graphics.`; wtedy szukaj w całym katalogu narzędziem `SearchPrograms`.
- `query` zwraca do 30 pozycji, a w 1000 znakach mieści się około dziewięciu; zawęź słowa, podnieś `max_chars` albo odczytaj plik pełnego wyniku.
- Dopisek `(nie do tego; zamiast: X)` przy trafieniu oznacza, że zapytanie opisuje sytuację, do której program się nie nadaje; wybierz program X.
- Wiersz wykazu nie zastępuje karty: opcje i pułapki programu podaje `ProgramsDescribe`.

## Narzędzia powiązane

- `SearchPrograms` — szuka programu według opisu zadania w całym katalogu; `ProgramsGraphics` pokazuje jedną dziedzinę w całości.
- `ProgramsCatalog` — wykaz wszystkich kategorii; otwiera też dowolną kategorię po kluczu, bez wyszukiwania słowami.
- `ProgramsDescribe` — karta i instrukcja programu wybranego z wykazu; jej odczyt usuwa znacznik `[karta]` i odblokowuje uruchomienie.
- `ProgramsRun` — uruchamia wybrany program na plikach i zwraca pliki wynikowe.
- `ProgramsImages` — kategoria zdjęć: obróbka, retusz, optymalizacja.
- `Programs3d` — kategoria grafiki 3D.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
