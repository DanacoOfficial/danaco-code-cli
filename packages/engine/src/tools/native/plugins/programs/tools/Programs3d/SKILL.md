---
name: programs3d
description: "Wykaz programów katalogu z kategorii 3d: modelowanie i render scen w Blenderze, odtwarzanie modeli ze zdjęć w COLMAP i OpenMVS, parametryczny CAD we FreeCAD i OpenSCAD oraz przygotowanie modeli do przeglądarki i druku. Używaj, gdy pada „wyrenderuj scenę”, „zrób model 3D ze zdjęć”, „bryła z wymiarów”, „logo 3D”, „mockup produktu” oraz przed wyborem programu z tej dziedziny."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: Programs3d
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/Programs3d/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Programs3d — programy do grafiki 3D

## Do czego służy

`Programs3d` jest wykazem programów kategorii `3d` katalogu programów (31 programów w 4 podkategoriach w chwili opisu): modelowanie i render scen w Blenderze, odtwarzanie modeli ze zdjęć w COLMAP i OpenMVS, parametryczny CAD we FreeCAD i OpenSCAD oraz przygotowanie modeli do przeglądarki i druku. Bez parametrów zwraca podkategorie w wierszach `klucz (liczba programów) — opis`, z kluczem podkategorii jej programy w wierszach `nazwa [karta] — opis`, a ze słowami kluczowymi programy kategorii uporządkowane według trafności w wierszach `nazwa [kategoria][karta] — opis`. Narzędzie czyta rejestr katalogu i niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| render sceny, zdjęcie produktowe, logo 3D, mockup | `Programs3d`, podkategoria `3d-sceny-render` |
| model 3D odtworzony ze zdjęć | `Programs3d`, podkategoria `3d-fotogrametria` |
| bryła parametryczna z kodu, plik STL do druku | `Programs3d`, podkategoria `3d-cad` |
| model do wyświetlenia na stronie: walidacja i optymalizacja | `Programs3d`, podkategoria `3d-modele-www` |
| montaż, kodowanie albo animacja 2D z gotowych klatek renderu | `ProgramsVideo` |
| tekstura, grafika płaska, wektor | `ProgramsGraphics` |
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

Klucze podkategorii: `3d-sceny-render`, `3d-fotogrametria`, `3d-cad`, `3d-modele-www`.

## Przykłady

Podkategorie kategorii z liczbą programów:

```json
{}
```

```text
3d-sceny-render (13) — Sceny i rendery w Blenderze, w tym zdjęcia produktowe, logo 3D i mockupy. Zawiera także…
3d-fotogrametria (9) — Odtwarzanie modeli 3D ze zdjęć. Skupia rekonstrukcję w COLMAP i OpenMVS od chmury…
3d-cad (4) — Parametryczne modele CAD i bryły tworzone z kodu. Gromadzi FreeCAD w trybie okienkowym i…
3d-modele-www (5) — Przygotowanie modeli 3D do publikacji w przeglądarce. Obejmuje walidację i optymalizację…
```

Programy podkategorii `3d-cad`:

```json
{ "subcategory": "3d-cad" }
```

```text
freecad [karta] — Uruchamia FreeCAD 1.1.3 z interfejsem graficznym, na serwerze bez pulpitu pod xvfb-run…
freecadcmd [karta] — Wykonuje skrypty Pythona w FreeCAD 1.1.3 bez okna: bryły parametryczne z wymiarów (Part…
openscad [karta] — Buduje precyzyjne bryły 3D z kodu parametrycznego i bez okna eksportuje STL, 3MF i OFF…
python-3d [karta] — Uruchamia Pythona 3.12 do 3D z kodu na CPU: CAD parametryczny CadQuery i build123d…
```

Programy kategorii pasujące do słów „render sceny”, od najtrafniejszego (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{ "query": "render sceny" }
```

```text
blender [3d][karta] — Blender 5.2.1 LTS bez okna (-b): sceny i rendery studyjne z Pythona bpy (Cycles na CPU z…
blenderproc [3d][karta] — BlenderProc 2.8: sceny i rendery Blendera ze skryptu Pythona bez okna (Cycles CPU…
blender-thumbnailer [3d][karta] — Wyciąga z pliku .blend zapisaną w nim miniaturę podglądu (ok. 128 px) do PNG — bez…
mockup [3d][karta] — Biblioteka scen mockupów BlenderProc (zasoby/sceny-mockupow): grafika klienta na nośniku…
python-bpy [3d][karta] — Python 3.13 z bpy (Blender 5.2 jako modul) i MaterialX: sceny 3D, import i eksport…
logo3d [3d][karta] — Logo 3D z SVG albo napisu w Blenderze 5.2.1 Cycles: wyciągnięcie z fazą, materiały PBR…
blender-produkt [3d][karta] — Blender z 17 dodatkami do renderu produktow: rigi swiatla studyjnego, plaskorzezba i…
godot [3d][karta] — Godot 4.7.2 bez okna: gra lub interaktywna wizualizacja z kodu (sceny .tscn, GDScript z…
pbrt [3d][karta] — Referencyjny renderer fizyczny pbrt-v4 na CPU: spektralne swiatlo, szklo z kaustykami…
f
[pominięto 1261 zn.; pełny wynik: <katalog sesji>/native/results/work-2.txt]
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
- `ERR not_found: Podkategoria „…” nie istnieje w kategorii 3d. Dostępne: …` — klucz spoza wykazu; komunikat wymienia poprawne klucze.
- `ERR not_found: Kategoria „3d” nie istnieje.` — przydział profilu nie zawiera żadnego programu tej kategorii; dostępne kategorie podaje `ProgramsCatalog`.
- `query` podane razem z `subcategory` przeszukuje całą kategorię; `subcategory` jest pomijane.
- Brak trafień nie jest błędem: wynik to `Brak wyników: „…” w kategorii 3d.`; wtedy szukaj w całym katalogu narzędziem `SearchPrograms`.
- `query` zwraca do 30 pozycji, a w 1000 znakach mieści się około dziewięciu; zawęź słowa, podnieś `max_chars` albo odczytaj plik pełnego wyniku.
- Dopisek `(nie do tego; zamiast: X)` przy trafieniu oznacza, że zapytanie opisuje sytuację, do której program się nie nadaje; wybierz program X.
- Wiersz wykazu nie zastępuje karty: opcje i pułapki programu podaje `ProgramsDescribe`.

## Narzędzia powiązane

- `SearchPrograms` — szuka programu według opisu zadania w całym katalogu; `Programs3d` pokazuje jedną dziedzinę w całości.
- `ProgramsCatalog` — wykaz wszystkich kategorii; otwiera też dowolną kategorię po kluczu, bez wyszukiwania słowami.
- `ProgramsDescribe` — karta i instrukcja programu wybranego z wykazu; jej odczyt usuwa znacznik `[karta]` i odblokowuje uruchomienie.
- `ProgramsRun` — uruchamia wybrany program na plikach i zwraca pliki wynikowe.
- `ProgramsVideo` — kategoria wideo: kodowanie, montaż i animacja.
- `ProgramsGraphics` — kategoria grafiki: wektory, kroje pisma, kolor, diagramy.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
