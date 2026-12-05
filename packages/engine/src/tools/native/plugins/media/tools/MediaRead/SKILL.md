---
name: media-read
description: "Odczyt treści plików multimedialnych w procesie Code CLI: tekst z obrazu, skanu i PDF w sześciu językach (polski, angielski, niemiecki, francuski, ukraiński, rosyjski), także ze skanów niewyraźnych i uszkodzonych, naprawa i poprawa obrazu, opis obrazu, transkrypcja nagrania z sygnaturami czasu, klatki kluczowe i transkrypcja wideo, typ pliku rozpoznany po treści. Używaj, gdy pada „przeczytaj ten skan”, „popraw ten obraz”, „co jest na zrzucie ekranu”, „zrób transkrypcję nagrania”, „co mówią w tym filmie”, „wyciągnij tekst z PDF”, „jaki to format pliku”, oraz gdy Operator dołączył obraz, nagranie albo wideo."
license: "Plik LICENSE pluginu media"
metadata:
  tool: MediaRead
  plugin: media
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/media/tools/MediaRead/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# MediaRead — treść obrazu, skanu, PDF, nagrania i wideo

## Do czego służy

`MediaRead` zamienia plik multimedialny na tekst: rozpoznaje tekst na obrazie, skanie i stronach PDF w sześciu językach (polski, angielski, niemiecki, francuski, ukraiński, rosyjski), opisuje obraz, naprawia i poprawia obraz, transkrybuje nagranie, wybiera klatki kluczowe wideo wraz z transkrypcją jego ścieżki dźwiękowej oraz podaje typ i parametry pliku. Typ pliku wynika z pierwszych bajtów treści, nie z rozszerzenia. Wynik to wiersz podsumowania (liczby, pewność w procentach, ścieżki plików pochodnych) i pod nim treść. Pliki pochodne (położenie wierszy, słowa z czasem, napisy SRT, klatki JPEG, obrazy po poprawie) trafiają do `$DANACO_SESSION/native/media/`.

Rozpoznawanie tekstu działa na modelach PP-OCR (wersja 6 dla pisma łacińskiego, model cyrylicki dla ukraińskiego i rosyjskiego) uruchamianych w ONNX Runtime, z Tesseractem jako uzupełnieniem, gdy wynik jest pusty albo mało pewny. Przed odczytem obraz jest prostowany, odszumiany, wyrównywany co do tła i kontrastu, a obraz o drobnym tekście jest powiększany siecią Real-ESRGAN. Modele i biblioteki natywne należą do komponentów, które Code CLI instaluje przy pierwszym uruchomieniu skompilowanego pliku.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| tekst ze skanu, zdjęcia dokumentu, zrzutu ekranu albo PDF bez warstwy tekstowej | `MediaRead` `ocr` |
| co przedstawia obraz, odpowiedź na pytanie o obraz | `MediaRead` `image` |
| transkrypcja nagrania dźwiękowego, napisy SRT | `MediaRead` `audio` |
| przebieg filmu: klatki kluczowe, opis klatek, tekst z klatek, transkrypcja ścieżki dźwiękowej | `MediaRead` `video` |
| rozmyty, zaszumiony, pochylony albo za mały obraz | `MediaRead` `enhance` |
| nieznany plik: rodzaj, format, wymiary, czas trwania, liczba stron | `MediaRead` `info` |
| plik tekstowy, kod, notatnik, zakres wierszy | `Read` |
| rozmiar, czas zmiany i skrót pliku bez czytania treści | `Stat` |
| dołączenie pliku Operatora do rozmowy | `SessionAttach` (dla multimediów wskazuje właściwe polecenie `MediaRead`) |
| dyktowanie z mikrofonu, odczyt tekstu głosem, rozmowa głosowa | `MediaVoice` |

Dobór polecenia przy nieznanym pliku: najpierw `info`, potem polecenie zgodne z rodzajem (`obraz` na `ocr` albo `image`, `dokument PDF` na `ocr`, `dźwięk` na `audio`, `wideo` na `video`).

## Polecenia i parametry

Polecenie wybiera parametr `action` (wymagany, bez wartości domyślnej): `ocr`, `image`, `audio`, `video`, `enhance`, `info`.

Parametry wspólne wszystkich poleceń:

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | `ocr`, `image`, `audio`, `video`, `enhance`, `info` | tak | Polecenie. |
| `file_path` | string | tak | Ścieżka pliku; sprawdzana przez strażnicę ścieżek jak odczyt. Ścieżka względna jest liczona od katalogu roboczego wywołania. |
| `cache` | boolean | nie | Zwraca wynik zapisany wcześniej dla tej samej treści pliku, polecenia i parametrów. Domyślnie `true`; `false` wymusza ponowne przetworzenie w jednym wywołaniu. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

### `ocr`

Tekst z obrazu, skanu albo stron PDF. Wynik: `Strony: N (warstwa tekstowa: K), znaki: M, pewność: P%, języki: …, odczyt: PP-OCR (przygotowanie obrazu: …), układ wierszy: <plik.json>`, po nim tekst; przy wielu stronach każda zaczyna się znacznikiem `[strona N]`. Pole `odczyt` wymienia, który odczyt dał tekst (`PP-OCR`, `Tesseract`), a po nim kroki przygotowania obrazu, na przykład prostowanie o zmierzony kąt, odszumianie i powiększenie.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `languages` | array<string>, 1–6 pozycji | nie | Języki rozpoznawania w kodach trzyliterowych: `pol`, `eng`, `deu`, `fra` (pismo łacińskie) oraz `ukr`, `rus` (cyrylica). Domyślnie języki Operatora (`DANACO_CODE_CLI_TOOLS_MEDIA_OCR_LANGUAGES`, domyślnie wszystkie sześć); gdy lista zawiera oba pisma, dla każdego wiersza wybierany jest wynik o wyższej pewności. Język bez danych w zasobach jest odrzucany. |
| `layout` | `auto`, `block`, `column`, `line`, `word`, `sparse` | nie | Układ treści: strona z podziałem samoczynnym, jeden blok, jedna kolumna, jeden wiersz, jedno słowo, tekst rozproszony. Domyślnie `auto`. |
| `pages` | string | nie | Strony PDF numerowane od 1, na przykład `1-3,5`. Domyślnie wszystkie strony do limitu Operatora (50 stron w jednym wywołaniu). |
| `dpi` | integer 72–600 | nie | Rozdzielczość rasteryzacji stron PDF. Domyślnie wartość Operatora (`DANACO_CODE_CLI_TOOLS_MEDIA_PDF_DPI`, 200). |
| `min_confidence` | number 0–100 | nie | Wiersze o pewności poniżej progu są pomijane. Domyślnie 0. |
| `text_layer` | `auto`, `never` | nie | `auto`: strona PDF z warstwą tekstową (co najmniej 20 znaków) jest czytana z warstwy, bez rozpoznawania; `never` wymusza rozpoznawanie z obrazu. Domyślnie `auto`. |

### `image`

Opis obrazu. Wynik: wiersz `format szer.×wys., rozmiar` (z danymi EXIF, gdy plik je zawiera), wiersz `Tekst (pewność P%): …`, wiersz `Opis: …` od modelu sesji.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `ocr` | boolean | nie | Rozpoznaje tekst widoczny na obrazie. Domyślnie `true`. |
| `describe` | boolean | nie | Przekazuje obraz modelowi sesji i dołącza jego opis. Domyślnie `true`. |
| `question` | string, 1–2000 znaków | nie | Pytanie do modelu sesji o zawartość obrazu. Domyślnie prośba o zwięzły opis. |

### `audio`

Transkrypcja nagrania. Wynik: `Transkrypcja: czas, słowa: N, język, pewność: P%, słowa z czasem: <plik.json>, napisy: <plik.srt>`, po nim odcinki `[m:ss] tekst`. Polecenie działa także na pliku wideo ze ścieżką dźwiękową.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `start_s` | number ≥ 0 | nie | Początek zakresu w sekundach. Domyślnie 0. |
| `end_s` | number ≥ 0 | nie | Koniec zakresu w sekundach; 0 oznacza koniec pliku. Musi być większy od `start_s`. Domyślnie 0. |
| `timestamps` | `segment`, `none` | nie | `segment`: każdy odcinek zaczyna się sygnaturą `[m:ss]`; `none`: sam tekst. Domyślnie `segment`. |

### `video`

Odczyt wideo. Wynik: wiersz metadanych (kontener, czas, kodek i wymiary obrazu, kodek dźwięku), wiersz `Klatki kluczowe: N w <katalog>, szczegóły: <video.json>`, sekcja `Tekst na klatkach:`, sekcja `Opis klatek od modelu sesji:` (gdy kanał modelu sesji jest podłączony) i sekcja `Transkrypcja (…):` z czasem i językiem wypowiedzi. Razem daje to modelowi treść filmu (obraz) i wypowiedzi (dźwięk).

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `start_s`, `end_s` | number ≥ 0 | nie | Zakres w sekundach jak w poleceniu `audio`. Domyślnie cały plik. |
| `interval_s` | number 0–3600 | nie | Najmniejszy odstęp między klatkami kluczowymi w sekundach. Domyślnie 10. |
| `max_frames` | integer 0–2000 | nie | Najwyższa liczba zapisanych klatek; wartość ponad limit Operatora (60) jest obniżana do limitu. Domyślnie 12. |
| `ocr` | boolean | nie | Rozpoznaje tekst na klatkach; do wyniku trafia tekst o pewności co najmniej 60%, bez powtórzeń na kolejnych klatkach. Domyślnie `true`. |
| `transcribe` | boolean | nie | Transkrybuje ścieżkę dźwiękową. Domyślnie `true`. |
| `describe` | boolean | nie | Przekazuje każdą zapisaną klatkę modelowi sesji i dołącza jego opis. Bez podłączonego kanału modelu wynik zawiera wiersz `Opis klatek: kanał modelu sesji nie jest podłączony` i nie jest zapamiętywany, a klatki opisuje polecenie `image`. Domyślnie `true`. |

### `enhance`

Naprawa i poprawa obrazu. Wynik: `Obraz poprawiony: W×H → W2×H2, kroki: …, plik: <obraz.png>`. Obraz źródłowy nie zmienia się; wynik leży w katalogu sesji jako PNG.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `operations` | array<string> | nie | Operacje: `deskew` (prostowanie pochylenia do 8°), `denoise` (odszumianie dobrane do zmierzonego szumu), `flatten` (wyrównanie tła dokumentu), `contrast` (rozciągnięcie kontrastu), `sharpen` (wyostrzanie). Domyślnie `deskew`, `denoise`, `contrast`, `sharpen`. |
| `scale` | integer 1–4 | nie | Współczynnik powiększenia; wartość większa od 1 włącza powiększanie siecią Real-ESRGAN (model realesr-general-x4v3). Domyślnie 1. |

### `info`

Typ pliku rozpoznany po treści. Wynik: `rodzaj format (typ MIME), rozmiar` i wiersz parametrów: wymiary obrazu, liczba stron PDF albo strumienie nagrania. Bez parametrów własnych.

Zmienne Operatora `DANACO_TOOLS_MEDIA_<NAZWA>`: `MAX_FILE_MB` (2048), `OCR_MAX_PAGES` (50), `OCR_MAX_MEGAPIXELS` (12), `OCR_PAGE_TIMEOUT_S` (120), `AUDIO_MAX_S` (14400), `VIDEO_MAX_FRAMES` (60), `CACHE` (`0` wyłącza pamięć wyników), `ASSETS_DIR` (katalog zasobów modeli).

## Przykłady

Typ nieznanego pliku:

```json
{ "action": "info", "file_path": "/repo/native/media/tests/fixtures/film.mp4" }
```

```text
wideo mp4 (video/mp4), 125,5 kB
mp4; czas 0:03 (3,9 s); obraz mpeg4 640×240 5,26 kl./s; dźwięk aac 22050 Hz, kanały: 1
```

Tekst ze zrzutu ekranu:

```json
{ "action": "ocr", "file_path": "/repo/native/media/tests/fixtures/tekst.png" }
```

```text
Strony: 1, znaki: 36, pewność: 87%, języki: pol+eng, układ wierszy: $DANACO_SESSION/native/media/ocr/<skrót-1>.json
Zażółć gęślą jaźń
Faktura numer 2026
```

Transkrypcja nagrania:

```json
{ "action": "audio", "file_path": "/repo/native/media/tests/fixtures/mowa.wav" }
```

```text
Transkrypcja: 3,9 s, słowa: 10, język pl, pewność: 98%, słowa z czasem: $DANACO_SESSION/native/media/audio/<skrót-2>.json, napisy: $DANACO_SESSION/native/media/audio/<skrót-2>.srt
[0:00] Dzień dobry, to jest próba rozpoznawania mowy w języku polskim.
```

Wideo z klatką najwyżej co sekundę i limitem trzech klatek:

```json
{ "action": "video", "file_path": "/repo/native/media/tests/fixtures/film.mp4", "interval_s": 1, "max_frames": 3 }
```

```text
mp4; czas 0:03 (3,9 s); obraz mpeg4 640×240 5,26 kl./s; dźwięk aac 22050 Hz, kanały: 1
Klatki kluczowe: 3 w $DANACO_SESSION/native/media/video/<skrót-3>, szczegóły: $DANACO_SESSION/native/media/video/<skrót-3>/video.json
Tekst na klatkach:
[0:00] Zażółć gęślą jaźń Faktura numer 2026
Transkrypcja (3,9 s, słowa: 10, język pl, pewność: 99%):
[0:00] Dzień dobry, to jest próba rozpoznawania mowy w języku polskim.
```

Tekst o pewności co najmniej 90% z pominięciem zapisanego wyniku:

```json
{ "action": "ocr", "file_path": "/repo/native/media/tests/fixtures/tekst.png", "min_confidence": 90, "cache": false }
```

```text
Strony: 1, znaki: 18, pewność: 96%, języki: pol+eng, układ wierszy: $DANACO_SESSION/native/media/ocr/<skrót-4>.json
Faktura numer 2026
```

Obraz bez podłączonego kanału modelu sesji:

```json
{ "action": "image", "file_path": "/repo/native/media/tests/fixtures/tekst.png" }
```

```text
png 720×260, 12,9 kB
Tekst (pewność 87%): Zażółć gęślą jaźń
Faktura numer 2026
Opis: kanał modelu sesji nie jest podłączony
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Nie ma parametru oczekiwania; długie pliki zgłaszają postęp (strona, odcinek, klatka).
- Do kontekstu trafia najwyżej 1000 znaków wyniku (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, a pliki pochodne w `$DANACO_SESSION/native/media/ocr`, `audio` i `video`. Długą transkrypcję czytaj z pliku narzędziem `Read`, zakresami.
- Narzędzie wyłącznie czyta: nie zmienia pliku wejściowego, nie ma podglądu ani cofania.
- Przetwarzanie odbywa się w procesie Code CLI, bez sieci i bez programów zewnętrznych. Jedyny wyjątek: `image` z `describe` przekazuje obraz modelowi sesji.
- Wynik jest zapamiętywany dla tej samej treści pliku i parametrów; powtórne wywołanie wraca od razu.
- Limity ustawia Operator: plik do 2048 MB, PDF do 50 stron na wywołanie, transkrypcja do 14400 s, do 60 klatek. Agent nie ma parametru, który je znosi.

## Pułapki i typowe błędy

- `ERR invalid_argument: action: wymagane` — narzędzie nie ma polecenia domyślnego.
- `ERR unsupported_type: Plik … nie jest obrazem ani dokumentem PDF.` — `ocr` albo `image` na nagraniu; sprawdź rodzaj poleceniem `info`.
- `ERR no_audio` i `ERR no_video` — plik bez ścieżki dźwiękowej albo bez obrazu; nagranie dźwiękowe czyta `audio`, nie `video`.
- `ERR too_long: Zakres ma … s; limit to 14400 s.` — zawęź zakres parametrami `start_s` i `end_s`; `ERR invalid_argument: Koniec zakresu (1 s) musi być większy od początku (2 s).`
- `ERR too_large`, `ERR not_found` — plik ponad limit, brak pliku.
- `ERR invalid_argument: Rozpoznawanie tekstu: brak danych języka ces; dostępne: pol, eng, deu, fra, rus, ukr.` — język spoza danych. Kod `backend_unavailable` oznacza brak zasobów modeli, które przygotowuje Operator.
- `Opis: kanał modelu sesji nie jest podłączony` nie jest błędem: wynik zawiera wtedy wymiary i tekst, bez opisu.
- Niska pewność w wierszu podsumowania oznacza tekst niepewny: nie cytuj liczb i nazw bez zastrzeżenia.
- Transkrypcję tworzy model Parakeet TDT 0.6B v3, który rozpoznaje 25 języków europejskich, w tym polski, angielski, niemiecki, francuski, ukraiński i rosyjski. Język transkrypcji jest rozpoznawany po słowach i literach tekstu (`pl`, `en`, `de`, `fr`, `uk`, `ru`, a także `es`, `it`, `cs`); krótkie nagranie daje „język nierozpoznany”.

## Narzędzia powiązane

- `Read` — pliki tekstowe oraz pliki pochodne tego narzędzia (transkrypcja JSON, napisy SRT, `video.json`), czytane zakresami.
- `Stat` — rozmiar i istnienie pliku przed odczytem; `MediaRead` `info` podaje dodatkowo rodzaj rozpoznany po treści i parametry nagrania.
- `SessionAttach` — dołącza plik Operatora do rozmowy; dla obrazu, nagrania i wideo wskazuje właściwe polecenie `MediaRead`.
- `MediaVoice` — mowa na żywo: dyktowanie, odczyt głosem i rozmowa; `MediaRead` pracuje wyłącznie na gotowych plikach.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
