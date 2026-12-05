---
name: programs-audio
description: "Wykaz programów katalogu z kategorii audio: synteza mowy po polsku, rozpoznawanie mowy i transkrypcja, generowanie muzyki i efektów, edycja, odszumianie, normalizacja głośności i konwersja kodeków, analiza nagrań oraz instrumenty i nuty. Używaj, gdy pada „przeczytaj tekst lektorem”, „zrób transkrypcję nagrania”, „odszum nagranie”, „wyrównaj głośność”, „przekonwertuj do MP3” oraz przed wyborem programu z tej dziedziny."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsAudio
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/ProgramsAudio/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# ProgramsAudio — programy do dźwięku, mowy i muzyki

## Do czego służy

`ProgramsAudio` jest wykazem programów kategorii `audio` katalogu programów (65 programów w 6 podkategoriach w chwili opisu): synteza mowy po polsku, rozpoznawanie mowy i transkrypcja, generowanie muzyki i efektów, edycja, odszumianie, normalizacja głośności i konwersja kodeków, analiza nagrań oraz instrumenty i nuty. Bez parametrów zwraca podkategorie w wierszach `klucz (liczba programów) — opis`, z kluczem podkategorii jej programy w wierszach `nazwa [karta] — opis`, a ze słowami kluczowymi programy kategorii uporządkowane według trafności w wierszach `nazwa [kategoria][karta] — opis`. Narzędzie czyta rejestr katalogu i niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| lektor, zamiana tekstu na mowę | `ProgramsAudio`, podkategoria `audio-synteza-mowy` |
| transkrypcja, praca z nagraniem głosu | `ProgramsAudio`, podkategoria `audio-rozpoznawanie-mowy` |
| muzyka, piosenka albo efekt dźwiękowy z modelu | `ProgramsAudio`, podkategoria `audio-muzyka-ai` |
| edycja, naprawa, głośność, konwersja formatu | `ProgramsAudio`, podkategoria `audio-obrobka-kodeki` |
| tempo, wysokość dźwięku, ocena nagrania | `ProgramsAudio`, podkategoria `audio-analiza` |
| synteza dźwięku, instrumenty, nuty | `ProgramsAudio`, podkategoria `audio-instrumenty-nuty` |
| dźwięk w pliku filmowym, napisy do filmu | `ProgramsVideo` |
| model językowy do obróbki transkrypcji | `ProgramsAi` |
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

Klucze podkategorii: `audio-muzyka-ai`, `audio-synteza-mowy`, `audio-rozpoznawanie-mowy`, `audio-obrobka-kodeki`, `audio-analiza`, `audio-instrumenty-nuty`.

## Przykłady

Podkategorie kategorii z liczbą programów z limitem znaków obniżonym do 520 (wynik ucięty):

```json
{ "max_chars": 520 }
```

```text
audio-muzyka-ai (9) — Generowanie muzyki, piosenek i efektów dźwiękowych modelami lokalnymi na procesorze.…
audio-synteza-mowy (13) — Zamiana tekstu na mowę, także po polsku. Zawiera lektorów Piper, XTTS, F5, Chatterbox…
audio-rozpoznawanie-mowy (6) — Rozpoznawanie mowy i praca z nagraniami głosu. Skupia transkrypcję Parakeet, WhisperX i…
audio-obrobka-kodeki (14) — Edycja, naprawa i konwersja nagrań. Gromadzi Audacity i SoX, normalizację głośności…
audio-analiza (7) — Analiza i porządkowanie nagrań. Obejmuje wykry
[pominięto 157 zn.; pełny wynik: <katalog sesji>/native/results/work-5.txt]
```

Programy podkategorii `audio-analiza`:

```json
{ "subcategory": "audio-analiza" }
```

```text
aubio [karta] — Wykrywa w nagraniu WAV początki dźwięków, tempo w BPM, uderzenia, wysokość w hercach i…
audiobox-aesthetics [karta] — Ocenia jakość nagrań bez odsłuchu modelem Audiobox Aesthetics na CPU: dla każdego pliku…
audiowaveform [karta] — Generuje z plików MP3, WAV, FLAC, Ogg Vorbis i Opus dane fali dźwięku dla odtwarzaczy…
beet [karta] — Porządkuje bibliotekę muzyki i podkładów: importuje pliki audio do jednolitej struktury…
fpcalc [karta] — Liczy odcisk akustyczny Chromaprint z treści dźwięku dowolnego pliku audio lub wideo…
freesound [karta] — Wyszukuje w serwisie Freesound gotowe efekty dźwiękowe (whoosh, klik interfejsu…
metaflac — Czyta i zmienia metadane plików FLAC bez ponownego kodowania dźwięku: znaczniki Vorbis z…
```

Programy kategorii pasujące do słów „lektor po polsku”, od najtrafniejszego (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{ "query": "lektor po polsku" }
```

```text
lektor-moss-nano [audio][karta] — MOSS-TTS-Nano 100M (OpenMOSS, 19 języków z polskim) przez audio.cpp na CPU: tekst na WAV…
lektor-audio8 [audio][karta] — Audio8 TTS Preview 0.6B (11 języków z polskim) przez audio.cpp na CPU: tekst na WAV 44,1…
python-lektor-voxcpm [audio][karta] — VoxCPM2 (2B) na CPU: lektor po polsku w 48 kHz od koncepcji głosu do dostawy — tekst pod…
python-lektor-xtts [audio][karta] — Lektor po polsku modelem XTTS-v2 (coqui-tts 0.27.5) na CPU: głos z modelu albo klon z…
python-lektor-chatterbox [audio][karta] — Chatterbox Multilingual (chatterbox-tts 0.1.7, 23 języki z polskim) na CPU: lektor z…
python-lektor-lekkie [audio][karta] — Szybkie lektory ONNX na CPU bez sieci i bez klonu głosu: Supertonic 3 (31 języków z…
python-lektor-f5 [audio][karta] — F5-TTS (F5TTS_v1_Base) dostrojony na polskim: męski głos „Marek” i klon stylu z próbki z…
lektor-omnivoice [audio][karta] — OmniVoice (k2-fsa, ponad 600 języków z polskim) przez audio.cpp na CPU: tekst na WAV 24…
piper 
[pominięto 2624 zn.; pełny wynik: <katalog sesji>/native/results/work-4.txt]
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
- `ERR not_found: Podkategoria „…” nie istnieje w kategorii audio. Dostępne: …` — klucz spoza wykazu; komunikat wymienia poprawne klucze.
- `ERR not_found: Kategoria „audio” nie istnieje.` — przydział profilu nie zawiera żadnego programu tej kategorii; dostępne kategorie podaje `ProgramsCatalog`.
- `query` podane razem z `subcategory` przeszukuje całą kategorię; `subcategory` jest pomijane.
- Brak trafień nie jest błędem: wynik to `Brak wyników: „…” w kategorii audio.`; wtedy szukaj w całym katalogu narzędziem `SearchPrograms`.
- `query` zwraca do 30 pozycji, a w 1000 znakach mieści się około dziewięciu; zawęź słowa, podnieś `max_chars` albo odczytaj plik pełnego wyniku.
- Dopisek `(nie do tego; zamiast: X)` przy trafieniu oznacza, że zapytanie opisuje sytuację, do której program się nie nadaje; wybierz program X.
- Wiersz wykazu nie zastępuje karty: opcje i pułapki programu podaje `ProgramsDescribe`.

## Narzędzia powiązane

- `SearchPrograms` — szuka programu według opisu zadania w całym katalogu; `ProgramsAudio` pokazuje jedną dziedzinę w całości.
- `ProgramsCatalog` — wykaz wszystkich kategorii; otwiera też dowolną kategorię po kluczu, bez wyszukiwania słowami.
- `ProgramsDescribe` — karta i instrukcja programu wybranego z wykazu; jej odczyt usuwa znacznik `[karta]` i odblokowuje uruchomienie.
- `ProgramsRun` — uruchamia wybrany program na plikach i zwraca pliki wynikowe.
- `ProgramsVideo` — kategoria wideo: kodowanie, montaż i animacja.
- `ProgramsAi` — kategoria modeli AI działających lokalnie.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
