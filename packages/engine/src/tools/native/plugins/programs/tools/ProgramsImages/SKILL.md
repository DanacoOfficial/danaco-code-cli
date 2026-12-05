---
name: programs-images
description: "Wykaz programów katalogu z kategorii images: skalowanie, konwersja i wywoływanie zdjęć, poprawa i retusz modelami uczenia maszynowego (usuwanie tła i obiektów), kodowanie do AVIF, WebP i JPEG XL, zmniejszanie rozmiaru gotowych plików oraz metadane i ocena jakości obrazów. Używaj, gdy pada „zmniejsz zdjęcia”, „usuń tło”, „przekonwertuj do WebP”, „zoptymalizuj obrazy na stronę”, „odczytaj EXIF” oraz przed wyborem programu z tej dziedziny."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsImages
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/ProgramsImages/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# ProgramsImages — programy do obróbki i optymalizacji zdjęć

## Do czego służy

`ProgramsImages` jest wykazem programów kategorii `images` katalogu programów (56 programów w 5 podkategoriach w chwili opisu): skalowanie, konwersja i wywoływanie zdjęć, poprawa i retusz modelami uczenia maszynowego (usuwanie tła i obiektów), kodowanie do AVIF, WebP i JPEG XL, zmniejszanie rozmiaru gotowych plików oraz metadane i ocena jakości obrazów. Bez parametrów zwraca podkategorie w wierszach `klucz (liczba programów) — opis`, z kluczem podkategorii jej programy w wierszach `nazwa [karta] — opis`, a ze słowami kluczowymi programy kategorii uporządkowane według trafności w wierszach `nazwa [kategoria][karta] — opis`. Narzędzie czyta rejestr katalogu i niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| skalowanie, konwersja, wywołanie RAW | `ProgramsImages`, podkategoria `images-przetwarzanie-raw` |
| usuwanie tła i obiektów, retusz, powiększanie | `ProgramsImages`, podkategoria `images-ai-tlo-retusz` |
| kodowanie do AVIF, WebP, JPEG XL | `ProgramsImages`, podkategoria `images-kodeki` |
| zmniejszenie rozmiaru gotowych plików | `ProgramsImages`, podkategoria `images-optymalizacja` |
| EXIF, IPTC, XMP, ocena jakości | `ProgramsImages`, podkategoria `images-metadane-jakosc` |
| projekt graficzny, wektory, profile do druku | `ProgramsGraphics` |
| obraz wygenerowany z opisu | `ProgramsAi` |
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

Klucze podkategorii: `images-przetwarzanie-raw`, `images-ai-tlo-retusz`, `images-kodeki`, `images-optymalizacja`, `images-metadane-jakosc`.

## Przykłady

Podkategorie kategorii z liczbą programów:

```json
{}
```

```text
images-przetwarzanie-raw (16) — Skalowanie, konwersja i wywoływanie zdjęć. Zawiera ImageMagick, libvips, sharp i…
images-ai-tlo-retusz (11) — Poprawa i retusz zdjęć modelami uczenia maszynowego. Skupia usuwanie tła i obiektów…
images-kodeki (10) — Kodowanie zdjęć do nowoczesnych formatów. Gromadzi AVIF, WebP, JPEG XL i jpegli…
images-optymalizacja (10) — Zmniejszanie rozmiaru gotowych plików graficznych. Obejmuje bezstratną i stratną…
images-metadane-jakosc (9) — Metadane i ocena jakości obrazów. Zawiera odczyt i zapis EXIF, IPTC i XMP w exiftool i…
```

Programy podkategorii `images-kodeki` (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{ "subcategory": "images-kodeki" }
```

```text
avifenc [karta] — Koduje PNG, JPEG i klatki Y4M do AVIF, czyli najmniejszych zdjęć na strony przy tej…
benchmark_xl [karta] — Porównuje kodeki obrazu i ich ustawienia na zestawie plików: JPEG XL, JPEG kodowany…
cjpegli [karta] — Koduje obrazy do zwykłego JPEG koderem jpegli z projektu JPEG XL: przy tej samej jakości…
cjxl [karta] — Koduje obrazy do JPEG XL: bezstratnie przepakowuje istniejące JPEG-i o około 15–20%…
cwebp [karta] — Koduje PNG, JPEG i TIFF do WebP stratnie z presetami, docelowym rozmiarem albo docelową…
djpegli — Dekoduje JPEG z dokładnością do 16 bitów na kanał albo do liczb zmiennoprzecinkowych…
djxl — Dekoduje pliki JPEG XL do PNG, APNG, PPM, PFM albo JPEG, w 8 lub 16 bitach, ze…
heif-dec — Dekoduje zdjęcia HEIC i HEIF z iPhone'a oraz obrazy AVIF do JPEG, PNG, TIFF albo Y4M…
jxlinfo — Wypisuje parametry pliku JPEG XL bez dekodowania pikseli: wymiary, tryb stratny albo…
rimage [karta] — Wsadowo optymalizuje i skaluje zdjęcia jednym poleceniem koderami MozJPEG, WebP, AV
[pominięto 3 zn.; pełny wynik: <katalog sesji>/native/results/work-20.txt]
```

Programy kategorii pasujące do słów „konwersja do webp”, od najtrafniejszego (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{ "query": "konwersja do webp" }
```

```text
cwebp [images][karta] — libwebp 1.5.0 cwebp: koduje PNG, JPEG i TIFF do WebP stratnie (-q, presety photo…
vips [images][karta] — libvips 8.18 (vips, vipsthumbnail, vipsheader): bardzo szybka obróbka dużych obrazów…
caesiumclt [images][karta] — Wsadowa kompresja JPEG, PNG, WebP i TIFF do zadanej jakości albo docelowego rozmiaru…
sharp [images][karta] — sharp-cli 6.1.0 (sharp 0.35.4, libvips): szybka konwersja i obróbka obrazów z wiersza…
magick [images][karta] — ImageMagick 7.1.2-18 Q16: konwersja formatów (JPEG, PNG, WebP, AVIF, HEIC, TIFF, PDF…
avifenc [images][karta] — libavif 1.3.0 avifenc (koder aom 3.13): PNG, JPEG i Y4M do AVIF — najmniejsze pliki…
rimage [images][karta] — rimage 0.14.0: wsadowa optymalizacja i skalowanie zdjęć koderami MozJPEG, AVIF, WebP…
dssim [images][karta] — Percepcyjna różnica obrazów (SSIM w Lab, wieloskalowo) — wybór najniższej jakości…
exiv2 [images][karta] — exiv2 0.28.8: odczyt, zapis i usuwanie metadanych Exif, IPTC i XMP zdjęć (JPEG, PNG…
gmic [imag
[pominięto 1688 zn.; pełny wynik: <katalog sesji>/native/results/work-30.txt]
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
- `ERR not_found: Podkategoria „…” nie istnieje w kategorii images. Dostępne: …` — klucz spoza wykazu; komunikat wymienia poprawne klucze.
- `ERR not_found: Kategoria „images” nie istnieje.` — przydział profilu nie zawiera żadnego programu tej kategorii; dostępne kategorie podaje `ProgramsCatalog`.
- `query` podane razem z `subcategory` przeszukuje całą kategorię; `subcategory` jest pomijane.
- Brak trafień nie jest błędem: wynik to `Brak wyników: „…” w kategorii images.`; wtedy szukaj w całym katalogu narzędziem `SearchPrograms`.
- `query` zwraca do 30 pozycji, a w 1000 znakach mieści się około dziewięciu; zawęź słowa, podnieś `max_chars` albo odczytaj plik pełnego wyniku.
- Dopisek `(nie do tego; zamiast: X)` przy trafieniu oznacza, że zapytanie opisuje sytuację, do której program się nie nadaje; wybierz program X.
- Wiersz wykazu nie zastępuje karty: opcje i pułapki programu podaje `ProgramsDescribe`.

## Narzędzia powiązane

- `SearchPrograms` — szuka programu według opisu zadania w całym katalogu; `ProgramsImages` pokazuje jedną dziedzinę w całości.
- `ProgramsCatalog` — wykaz wszystkich kategorii; otwiera też dowolną kategorię po kluczu, bez wyszukiwania słowami.
- `ProgramsDescribe` — karta i instrukcja programu wybranego z wykazu; jej odczyt usuwa znacznik `[karta]` i odblokowuje uruchomienie.
- `ProgramsRun` — uruchamia wybrany program na plikach i zwraca pliki wynikowe.
- `ProgramsGraphics` — kategoria grafiki: wektory, kroje pisma, kolor, diagramy.
- `ProgramsAi` — kategoria modeli AI działających lokalnie.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
