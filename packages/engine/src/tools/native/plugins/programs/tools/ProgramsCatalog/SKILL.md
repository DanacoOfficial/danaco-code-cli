---
name: programs-catalog
description: "Przegląd katalogu programów serwera programów: wykaz kategorii z liczbą programów, podkategorie wybranej kategorii i programy podkategorii. Używaj, gdy pada „jakie mamy programy”, „czy jest narzędzie do…”, „co jest w kategorii…”, „pokaż katalog programów”, oraz przed uznaniem, że programu do zadania brak."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsCatalog
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/ProgramsCatalog/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# ProgramsCatalog — przegląd katalogu programów według kategorii

## Do czego służy

`ProgramsCatalog` pokazuje katalog programów zainstalowanych na serwerze programów w trzech poziomach. Bez parametrów zwraca wykaz kategorii w wierszach `kategoria (liczba programów) — opis`, od najliczniejszej; z kategorią jej podkategorie w wierszach `klucz (liczba programów) — opis` albo, gdy kategoria nie ma podziału, od razu programy; z kategorią i podkategorią programy w wierszach `nazwa [karta] — opis`. Narzędzie czyta rejestr katalogu i niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| jakie dziedziny obejmuje katalog i ile programów ma każda | `ProgramsCatalog` bez parametrów |
| podkategorie albo programy kategorii wskazanej kluczem | `ProgramsCatalog` z `category` |
| upewnienie się, że programu do zadania nie ma, zanim powstanie własny skrypt | `ProgramsCatalog`, potem `SearchPrograms` |
| program do zadania opisanego słowami („kodowanie AV1”, „ocr skan”) | `SearchPrograms` |
| przegląd jednej dziedziny razem z wyszukiwaniem słowami w jej obrębie | narzędzie kategorii: `Programs3d`, `ProgramsAi`, `ProgramsAudio`, `ProgramsCode`, `ProgramsData`, `ProgramsDevops`, `ProgramsDiagnostics`, `ProgramsDocuments`, `ProgramsGraphics`, `ProgramsImages`, `ProgramsMobile`, `ProgramsOwn`, `ProgramsSecurity`, `ProgramsTests`, `ProgramsVideo`, `ProgramsWeb` |
| wersja, wywołanie przykładowe, pułapki i instrukcja programu | `ProgramsDescribe` |
| uruchomienie programu na plikach | `ProgramsRun` |
| maszyny wirtualne (Windows, Linux, Android, studio graficzne) | `VmCatalog` |

Narzędzie kategorii zwraca dla swojej dziedziny to samo co `ProgramsCatalog` z `category`, a dodatkowo przyjmuje słowa kluczowe. `ProgramsCatalog` jest właściwe, gdy dziedzina nie jest jeszcze znana albo gdy kategoria rejestru nie ma własnego narzędzia.

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry. Wszystkie są opcjonalne.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `category` | string | nie | Klucz kategorii z wykazu kategorii, do 60 znaków; wielkość liter nie ma znaczenia (`Video` i `video` to ta sama kategoria). Domyślnie brak: wynikiem jest wykaz kategorii. |
| `subcategory` | string | nie | Klucz podkategorii z wykazu zwróconego dla kategorii, do 120 znaków; wynik to programy tej podkategorii. Działa wyłącznie razem z `category`. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, najmniej 0; pełny wynik zawsze trafia do pliku sesji. Domyślnie 1000. |

Postać wyniku zależy od parametrów:

| Wywołanie | Wynik |
|---|---|
| bez parametrów | kategorie: `kategoria (liczba) — opis`, od najliczniejszej |
| `category` kategorii z podziałem | podkategorie: `klucz (liczba) — opis`; programy bez podkategorii stoją na końcu pod wierszem `poza podkategoriami (N):` |
| `category` kategorii bez podziału | wszystkie programy kategorii: `nazwa [karta] — opis` |
| `category` i `subcategory` | programy podkategorii: `nazwa [karta] — opis` |

## Przykłady

Wykaz kategorii z limitem znaków obniżonym do 520 (wynik ucięty, reszta w pliku pełnego wyniku):

```json
{"max_chars": 520}
```

```text
code (312) — Programowanie i budowa aplikacji.
data (132) — Bazy danych i analiza danych.
devops (122) — Pliki, usługi i wdrożenia na serwerach.
documents (103) — Dokumenty, PDF, skład i język polski.
graphics (94) — Grafika wektorowa i rastrowa, kroje pisma, kolor i druk oraz diagramy.
audio (65) — Dźwięk, mowa i muzyka.
tests (65) — Testowanie aplikacji i stron.
web (65) — Tworzenie stron i aplikacji WWW.
diagnostics (56) — Diagnoza stanu i wydajności serwerów.
images (56) — Obróbka, poprawa i optymalizacja zdjęć
[pominięto 379 zn.; pełny wynik: <katalog sesji>/native/results/work-38.txt]
```

Podkategorie kategorii `video`:

```json
{"category": "video"}
```

```text
video-ffmpeg-kontenery (12) — Podstawowa obróbka plików wideo. Gromadzi FFmpeg i ffprobe, kontenery MP4 w MP4Box i MKV…
video-kodowanie-strumienie (9) — Kodowanie AV1, pomiar jakości i strumieniowanie. Obejmuje SVT-AV1, ab-av1 i av1an…
video-montaz (10) — Montaż i automatyczna obróbka filmów. Zawiera Kdenlive, Shotcut i melt, wycinanie ciszy…
video-animacja (13) — Animacje renderowane z kodu i z projektów. Skupia Remotion, HyperFrames, Manim, Lottie…
video-generowanie-awatary (11) — Generowanie wideo modelami lokalnymi i mówiące awatary. Gromadzi wideo z opisu w Wan…
```

Programy podkategorii; wszystkie mają znacznik `[karta]`, bo w tej sesji nie odczytano jeszcze żadnej karty:

```json
{"category": "video", "subcategory": "video-kodowanie-strumienie"}
```

```text
SvtAv1EncApp [karta] — Koduje surowe wideo Y4M lub YUV, z pliku albo potoku, do gołego strumienia AV1 w pliku…
ab-av1 [karta] — Koduje wideo do AV1 przez SVT-AV1 4.2 z FFmpeg 9, samodzielnie dobierając CRF: koduje…
av1an [karta] — Koduje długi film do AV1 po scenach: wykrywa cięcia, dzieli materiał na fragmenty…
ffmpeg-quality-metrics [karta] — Mierzy obiektywną jakość nagrania wideo względem wzorca: VMAF, PSNR, SSIM, VIF i MSAD…
gifski [karta] — Koduje animowane GIF najwyższej jakości z klatek PNG albo surowego wideo Y4M, także z…
gpac [karta] — HLS i DASH z gotowego pliku MP4 buduje potokiem filtrów GPAC bez kodowania: segmenty…
shaka-mpd-generator [karta] — Składa manifest DASH (MPD, profil on-demand) z plików .media_info zapisanych przez…
shaka-packager [karta] — Pakuje gotowe pliki MP4 do strumieniowania adaptacyjnego DASH i HLS: segmenty fMP4 lub…
uvq [karta] — Ocenia jakość wideo bez pliku wzorcowego modelem Google UVQ na CPU: jedna liczba 1–5 jak…
```

Klucz podkategorii spoza wykazu; komunikat wymienia poprawne klucze:

```json
{"category": "video", "subcategory": "video-kodowanie"}
```

```text
ERR not_found: Podkategoria „video-kodowanie” nie istnieje w kategorii video. Dostępne: video-ffmpeg-kontenery, video-kodowanie-strumienie, video-montaz, video-animacja, video-generowanie-awatary.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` o tym samym identyfikatorze. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); wynik ucięty kończy się wierszem `[pominięto N zn.; pełny wynik: …]`, a pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta: niczego nie uruchamia i nie zmienia, więc nie ma podglądu zmiany ani cofania.
- Znacznik `[karta]` oznacza program, którego kartę trzeba odczytać narzędziem `ProgramsDescribe` przed pierwszym użyciem, a w tej sesji jeszcze jej nie odczytano. Brak znacznika: karta odczytana albo opcjonalna.
- Wykaz i liczniki obejmują wyłącznie programy przydziału profilu; opis w wierszu jest skracany do 90 znaków.
- Przy pracy z innego serwera niż serwer programów narzędzie czyta kopię katalogu z katalogu sesji; nieudane odświeżenie kopii poprzedza wynik wierszem `(uwaga: nie udało się odświeżyć katalogu z …)`.

## Pułapki i typowe błędy

- `ERR not_found: Kategoria „wideo” nie istnieje. Dostępne: 3d, ai, audio, …` — klucze kategorii są angielskie; poprawne wymienia komunikat i wykaz bez parametrów.
- `ERR not_found: Podkategoria „…” nie istnieje w kategorii video. Dostępne: …` — klucz spoza wykazu albo z innej kategorii; klucz zaczyna się nazwą kategorii (`video-montaz`).
- `ERR invalid_argument: Pole subcategory wymaga pola category.` — `subcategory` podane bez `category`; podaj kategorię, do której należy podkategoria.
- Kategoria bez podziału (np. `mobile`) nie przyjmuje żadnego `subcategory`: `ERR not_found: Podkategoria „x” nie istnieje w kategorii mobile. Kategoria mobile nie ma podkategorii; wywołaj bez pola subcategory.`
- Narzędzie nie szuka słowami. Zadanie opisane słowami podaj narzędziu `SearchPrograms` albo narzędziu kategorii.
- Wykaz programów dużej podkategorii przekracza 1000 znaków; podnieś `max_chars` albo odczytaj plik pełnego wyniku.
- Wiersz wykazu nie zastępuje karty: opcje i pułapki programu podaje `ProgramsDescribe`.

## Narzędzia powiązane

- `SearchPrograms` — szuka programu według opisu zadania w całym katalogu; `ProgramsCatalog` pokazuje strukturę katalogu bez wyszukiwania.
- `ProgramsDescribe` — karta i instrukcja programu wybranego z wykazu; jej odczyt usuwa znacznik `[karta]`.
- `ProgramsRun` — uruchamia wybrany program na plikach i zwraca pliki wynikowe.
- `ProgramsVideo` — przykład narzędzia kategorii: ten sam wykaz co `ProgramsCatalog` z `category`, rozszerzony o słowa kluczowe; każda z 16 kategorii ma takie narzędzie.
- `VmCatalog` — wykaz maszyn wirtualnych; maszyny nie są pozycjami wykazu programów.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
