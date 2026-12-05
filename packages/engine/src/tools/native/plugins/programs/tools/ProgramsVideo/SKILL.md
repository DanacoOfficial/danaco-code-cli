---
name: programs-video
description: "Wykaz programów katalogu z kategorii video: podstawowa obróbka plików wideo w FFmpeg i kontenery MP4 i MKV, kodowanie AV1 z pomiarem jakości i strumienie DASH i HLS, montaż i automatyczna obróbka filmów, animacje renderowane z kodu oraz generowanie wideo modelami lokalnymi i mówiące awatary. Używaj, gdy pada „zakoduj film do AV1”, „przytnij wideo”, „dodaj napisy”, „przygotuj HLS”, „zrób animację z kodu” oraz przed wyborem programu z tej dziedziny."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsVideo
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/ProgramsVideo/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


# ProgramsVideo — programy do kodowania, montażu i animacji wideo

## Do czego służy

`ProgramsVideo` jest wykazem programów kategorii `video` katalogu programów (55 programów w 5 podkategoriach w chwili opisu): podstawowa obróbka plików wideo w FFmpeg i kontenery MP4 i MKV, kodowanie AV1 z pomiarem jakości i strumienie DASH i HLS, montaż i automatyczna obróbka filmów, animacje renderowane z kodu oraz generowanie wideo modelami lokalnymi i mówiące awatary. Bez parametrów zwraca podkategorie w wierszach `klucz (liczba programów) — opis`, z kluczem podkategorii jej programy w wierszach `nazwa [karta] — opis`, a ze słowami kluczowymi programy kategorii uporządkowane według trafności w wierszach `nazwa [kategoria][karta] — opis`. Narzędzie czyta rejestr katalogu i niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| cięcie, przepakowanie kontenera, odczyt parametrów pliku | `ProgramsVideo`, podkategoria `video-ffmpeg-kontenery` |
| kodowanie AV1, pomiar jakości, DASH i HLS | `ProgramsVideo`, podkategoria `video-kodowanie-strumienie` |
| montaż, wycinanie ciszy, stabilizacja, kadr pionowy | `ProgramsVideo`, podkategoria `video-montaz` |
| animacja renderowana z kodu | `ProgramsVideo`, podkategoria `video-animacja` |
| wideo z opisu, mówiący awatar | `ProgramsVideo`, podkategoria `video-generowanie-awatary` |
| lektor, transkrypcja, obróbka samej ścieżki dźwiękowej | `ProgramsAudio` |
| scena i render 3D | `Programs3d` |
| zdjęcia i klatki jako pliki graficzne | `ProgramsImages` |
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

Klucze podkategorii: `video-ffmpeg-kontenery`, `video-kodowanie-strumienie`, `video-montaz`, `video-animacja`, `video-generowanie-awatary`.

## Przykłady

Podkategorie kategorii z liczbą programów:

```json
{}
```

```text
video-ffmpeg-kontenery (12) — Podstawowa obróbka plików wideo. Gromadzi FFmpeg i ffprobe, kontenery MP4 w MP4Box i MKV…
video-kodowanie-strumienie (9) — Kodowanie AV1, pomiar jakości i strumieniowanie. Obejmuje SVT-AV1, ab-av1 i av1an…
video-montaz (10) — Montaż i automatyczna obróbka filmów. Zawiera Kdenlive, Shotcut i melt, wycinanie ciszy…
video-animacja (13) — Animacje renderowane z kodu i z projektów. Skupia Remotion, HyperFrames, Manim, Lottie…
video-generowanie-awatary (11) — Generowanie wideo modelami lokalnymi i mówiące awatary. Gromadzi wideo z opisu w Wan…
```

Programy podkategorii `video-kodowanie-strumienie`:

```json
{ "subcategory": "video-kodowanie-strumienie" }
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

Programy kategorii pasujące do słów „hls dash”, od najtrafniejszego:

```json
{ "query": "hls dash" }
```

```text
gpac [video][karta] — GPAC 26.07 (kompilacja bez koderów) przetwarza multimedia potokiem filtrów: HLS i DASH z…
shaka-packager [video][karta] — Shaka Packager v3.9.3: pakowanie gotowych MP4 do DASH i HLS (segmenty fMP4/CMAF…
MP4Box [video][karta] — MP4Box (GPAC 26.07, kompilacja bez koderów) pakuje i przepakowuje kontener MP4: raport…
shaka-mpd-generator [video][karta] — Shaka Packager v3.9.3 — mpd_generator: składa manifest DASH (MPD, VOD) z plików…
yt-dlp [video][karta] — yt-dlp 2026.08.19: pobiera wideo i audio z serwisów (Vimeo, Wikimedia Commons i setki…
hyperframes [video][karta] — HyperFrames 0.8.72: wideo z kompozycji HTML, CSS i GSAP renderowane w Chrome bez okna do…
```

Zapytanie bez trafień nie jest błędem:

```json
{ "query": "zzzqqq" }
```

```text
Brak wyników: „zzzqqq” w kategorii video.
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
- `ERR not_found: Podkategoria „…” nie istnieje w kategorii video. Dostępne: …` — klucz spoza wykazu; komunikat wymienia poprawne klucze.
- `ERR not_found: Kategoria „video” nie istnieje.` — przydział profilu nie zawiera żadnego programu tej kategorii; dostępne kategorie podaje `ProgramsCatalog`.
- `query` podane razem z `subcategory` przeszukuje całą kategorię; `subcategory` jest pomijane.
- Brak trafień nie jest błędem: wynik to `Brak wyników: „…” w kategorii video.`; wtedy szukaj w całym katalogu narzędziem `SearchPrograms`.
- `query` zwraca do 30 pozycji, a w 1000 znakach mieści się około dziewięciu; zawęź słowa, podnieś `max_chars` albo odczytaj plik pełnego wyniku.
- Dopisek `(nie do tego; zamiast: X)` przy trafieniu oznacza, że zapytanie opisuje sytuację, do której program się nie nadaje; wybierz program X.
- Wiersz wykazu nie zastępuje karty: opcje i pułapki programu podaje `ProgramsDescribe`.

## Narzędzia powiązane

- `SearchPrograms` — szuka programu według opisu zadania w całym katalogu; `ProgramsVideo` pokazuje jedną dziedzinę w całości.
- `ProgramsCatalog` — wykaz wszystkich kategorii; otwiera też dowolną kategorię po kluczu, bez wyszukiwania słowami.
- `ProgramsDescribe` — karta i instrukcja programu wybranego z wykazu; jej odczyt usuwa znacznik `[karta]` i odblokowuje uruchomienie.
- `ProgramsRun` — uruchamia wybrany program na plikach i zwraca pliki wynikowe.
- `ProgramsAudio` — kategoria dźwięku: mowa, muzyka, kodeki.
- `Programs3d` — kategoria grafiki 3D.
- `ProgramsImages` — kategoria zdjęć: obróbka, retusz, optymalizacja.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
