---
name: search-programs
description: "Wyszukiwanie programów i skilli katalogu programów według słów kluczowych zadania, tematu albo nazwy po polsku lub angielsku, z zawężeniem do kategorii i rodzaju pozycji oraz kilkoma zapytaniami naraz. Używaj, gdy pada „jakim programem to zrobić”, „czy mamy narzędzie do”, „znajdź program do konwersji”, „czym zrobić OCR”, „jaki program do transkrypcji”."
license: "Plik LICENSE pluginu search"
metadata:
  tool: SearchPrograms
  plugin: search
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/search/tools/SearchPrograms/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


# SearchPrograms — programy katalogu według zadania

## Do czego służy

`SearchPrograms` przeszukuje katalog programów według opisu zadania i zwraca pozycje od najlepiej dopasowanej, po jednym wierszu: `nazwa [kategoria] — przeznaczenie`. Znacznik `[karta]` po kategorii oznacza program, którego kartę trzeba odczytać narzędziem `ProgramsDescribe` przed pierwszym użyciem w sesji; pozycja będąca skillem ma znacznik `[skill]`. Wynik obejmuje wyłącznie programy z przydziału profilu sesji.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| program do zadania, którego nazwy nie znasz | `SearchPrograms` |
| kilka potrzeb naraz (na przykład OCR i transkrypcja) | `SearchPrograms` z `queries` |
| pełny wykaz kategorii i programów kategorii | `ProgramsCatalog` |
| karta programu: ścieżka, wersja, przykłady, pułapki | `ProgramsDescribe` |
| uruchomienie programu z plikami wejściowymi i wyjściowymi | `ProgramsRun` |
| informacja z sieci o programie spoza katalogu | `SearchWeb` |
| pliki albo kod projektu | `SearchFile`, `SearchContent`, `SearchCode` |

## Polecenia i parametry

Narzędzie nie ma poleceń. Schemat nie oznacza żadnego parametru jako wymaganego, ale wywołanie musi podać `query` albo `queries`.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `query` | string | nie | Od 2 do 200 znaków: słowa kluczowe zadania, tematu albo nazwy, po polsku lub angielsku (`konwersja pdf`, `ocr`). |
| `queries` | array<string> | nie | Od 1 do 8 zapytań (każde 2–200 znaków) w jednym wywołaniu; wynik każdego w osobnej grupie `# zapytanie`. |
| `category` | string | nie | Kategoria katalogu, do której zawęża się wynik (na przykład `documents`, `video`, `audio`, `images`, `code`, `data`). Domyślnie wszystkie kategorie przydziału profilu. |
| `kind` | `all`, `programs`, `skills` | nie | Rodzaj wyników: programy i skille, same programy albo same skille. Domyślnie `all`. |
| `limit` | integer | nie | Najwyższa liczba pozycji jednego zapytania, od 1 do 60. Domyślnie 15. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Dopisek `(nie do tego; zamiast: X)` przy pozycji oznacza, że zapytanie opisuje sytuację, do której program nie jest przeznaczony; właściwy jest program `X`.

## Przykłady

Dwa zapytania, same programy, po trzy pozycje:

```json
{ "queries": ["ocr", "transkrypcja mowy"], "kind": "programs", "limit": 3 }
```

```text
# ocr
ocr-vlm [documents][karta] — OCR modelem wizyjno-językowym na CPU (szybki, tabele, dokladny): pismo odręczne…
ocrmypdf [documents][karta] — OCRmyPDF 16.13: szybki OCR partii słabych skanów (Tesseract pol, eng), PDF/A-2b, tekst…
easyocr [documents][karta] — EasyOCR 1.7.2: OCR obrazów na CPU (detektor CRAFT + sieć rozpoznająca) z ramką i…
# transkrypcja mowy
parakeet [audio][karta] — Transkrypcja mowy modelem NVIDIA Parakeet-TDT-0.6B-v3 INT8 (sherpa-onnx 1.13.8) na CPU…
python-mowa [audio][karta] — Python środowiska mowa: faster-whisper 1.2.1 (CTranslate2 4.8.2) z modelami Whisper…
whisperx [audio][karta] — WhisperX 3.8.6 (faster-whisper 1.2.1, wyrównanie wav2vec2 PL, diaryzacja pyannote 4) na…
```

Zapytanie zawężone do kategorii:

```json
{ "query": "napisy do filmu", "category": "video", "limit": 4 }
```

```text
ffmpeg [video][karta] — FFmpeg 9.0.2 (build BtbN): montaż i wykończenie filmu — cięcie z rekompresją i bez…
python-wideo [video][karta] — Python 3.12 środowiska wideo: MoviePy 2.1, PySceneDetect, OpenTimelineIO, VapourSynth…
mkvextract [video][karta] — MKVToolNix 102.0: wyciąga z pliku MKV/WebM pojedyncze ścieżki (wideo, audio, napisy)…
mkvmerge [video][karta] — MKVToolNix 102.0: składa plik MKV/WebM ze ścieżek wideo, audio i napisów (SRT, ASS) z…
```

Zapytanie bez trafień:

```json
{ "query": "zzzqqqxxx" }
```

```text
Brak wyników: „zzzqqqxxx”. Spróbuj synonimu albo wykazu ProgramsCatalog.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (`max_chars`); przy domyślnym limicie 15 pozycji lista bywa ucięta, a pełna leży w `$DANACO_SESSION/native/results/work-N.txt`. Krótszy wynik daje mniejszy `limit` albo `category`.
- Narzędzie wyłącznie wyszukuje: niczego nie uruchamia i nie zmienia plików, więc nie ma podglądu zmiany ani cofania.
- Kolejność odpowiada dopasowaniu do zapytania; przeznaczenie w wierszu jest skrócone, pełny opis podaje karta programu.
- Po wyborze programu ze znacznikiem `[karta]` następnym krokiem jest `ProgramsDescribe`, a dopiero potem uruchomienie.

## Pułapki i typowe błędy

- `ERR invalid_argument: Brak zapytania. Podaj query albo queries.`
- `ERR not_found: Kategoria „brak” nie istnieje. Dostępne: …` — komunikat wymienia kategorie katalogu; podaj jedną z nich albo pomiń `category`.
- Brak trafień nie jest błędem: `Brak wyników: „…”. Spróbuj synonimu albo wykazu ProgramsCatalog.` Zapytanie opisuje zadanie (`konwersja pdf`), a nie pełne zdanie.
- `kind: "skills"` zwraca wyłącznie skille; zapytanie trafiające w same programy daje wtedy brak wyników.
- Program spoza przydziału profilu nie pojawia się w wyniku, nawet gdy istnieje w katalogu.
- Wiersz wyniku nie zastępuje karty: program oznaczony `[karta]` wymaga odczytu karty narzędziem `ProgramsDescribe` przed pierwszym użyciem w sesji.

## Narzędzia powiązane

- `ProgramsCatalog` — wykaz kategorii i programów bez zapytania.
- `ProgramsDescribe` — karta programu i jego skill; krok obowiązkowy dla pozycji ze znacznikiem `[karta]`.
- `ProgramsRun` — uruchomienie wybranego programu.
- `SearchWeb` — informacje z sieci, gdy katalog nie zawiera programu do zadania.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
