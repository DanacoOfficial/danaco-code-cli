---
name: media-voice
description: "Głos w rozmowie z Operatorem: dyktowanie wypowiedzi do pola czatu, odczyt tekstu albo ostatniej odpowiedzi głosem z zapisem nagrania WAV, rozmowa głosowa z przerywaniem odczytu, zatrzymanie, stan sesji głosowych i wykaz głosów. Używaj, gdy pada „przeczytaj to na głos”, „nagraj ten tekst głosem”, „jakie głosy są dostępne”, „czy rozpoznawanie mowy działa”, oraz gdy Operator włącza mikrofon, tryb rozmowy albo przycisk „Odczytaj odpowiedź”."
license: "Plik LICENSE pluginu media"
metadata:
  tool: MediaVoice
  plugin: media
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/media/tools/MediaVoice/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


# MediaVoice — dyktowanie, odczyt głosem i rozmowa głosowa

## Do czego służy

`MediaVoice` obsługuje mowę na żywo między Operatorem a agentem: rozpoznaje wypowiedź Operatora (dyktowanie), odczytuje tekst głosem i prowadzi rozmowę głosową, w której wypowiedź trafia do agenta, a odpowiedź agenta jest odczytywana. Mikrofon, głośnik i pole czatu należą do klienta Operatora; narzędzie wymienia z nim strumienie dźwięku i zdarzenia. Wynik to wiersz podsumowania (czas, liczba słów albo zdań, głos) i treść albo ścieżka nagrania WAV w `$DANACO_SESSION/native/media/voice/`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Kto wywołuje | Narzędzie |
|---|---|---|
| odczyt wskazanego tekstu do pliku WAV | agent albo Operator | `MediaVoice` `speak` z parametrem `text` |
| odczyt ostatniej odpowiedzi agenta w głośniku Operatora | Operator (przycisk „Odczytaj odpowiedź”) | `MediaVoice` `speak` |
| dyktowanie: mowa Operatora do pola czatu albo jako wiadomość | wyłącznie Operator | `MediaVoice` `listen` |
| rozmowa głosowa z agentem | wyłącznie Operator | `MediaVoice` `talk` |
| przerwanie odczytu i zakończenie sesji głosowych | wyłącznie Operator | `MediaVoice` `stop` |
| czy rozpoznawanie i synteza są dostępne, jakie sesje trwają | agent albo Operator | `MediaVoice` `status` |
| wykaz głosów syntezy | agent albo Operator | `MediaVoice` `voices` |
| transkrypcja gotowego nagrania, napisy, tekst z obrazu | agent | `MediaRead` |
| wykaz i zatrzymanie zadań w tle innych narzędzi | agent | `Work` |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `status`). Żaden parametr nie jest wymagany przez schemat; zależności opisano przy poleceniach. Wspólny parametr `max_chars` (integer ≥ 0, domyślnie 1000) ustawia limit znaków wyniku w kontekście.

| Polecenie | Rola Operatora | Skutek |
|---|---|---|
| `listen` | wymagana | dyktowanie ze strumienia mikrofonu albo z pliku |
| `speak` | niewymagana (odtwarzanie u klienta wymaga roli) | odczyt tekstu głosem, nagranie WAV |
| `talk` | wymagana | rozmowa głosowa: pętla tur wypowiedź → agent → odczyt |
| `stop` | wymagana | zatrzymanie czynnych sesji głosowych |
| `status` | niewymagana | stan sesji i dostępność funkcji |
| `voices` | niewymagana | wykaz głosów |

### `listen`

Rozpoznaje wypowiedź i przekazuje ją jako treść Operatora. Wynik: `Dyktowanie: czas s, słowa: N, <przeznaczenie>` i pod nim rozpoznany tekst. Ze strumieniem klient dostaje transkrypcję częściową co 2000 ms nowego dźwięku; wypowiedź kończy cisza 800 ms, koniec strumienia, limit 60 s wypowiedzi albo 300 s bezczynności.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `file_path` | string | jeden z dwóch | Plik dźwiękowy z wypowiedzią. Bez niego wymagany jest `stream`. |
| `stream` | string, wzorzec `^[A-Za-z0-9_.-]{1,64}$` | jeden z dwóch | Identyfikator strumienia mikrofonu klienta; wymaga podłączonego klienta. |
| `target` | `input`, `send` | nie | `input` wstawia treść w pole czatu (Operator ją zatwierdza); `send` wysyła ją od razu jako wiadomość Operatora do agenta. Domyślnie `input`. |

### `speak`

Odczytuje tekst zdanie po zdaniu. Wynik: `Odczyt: czas s, zdania: N, głos: …, tempo: …` (z dopiskami `przerwano` i `strumień wysłany do klienta`) oraz ścieżka nagrania `voice-N-work-M-T.wav` (16 bitów, 22 050 Hz, jeden kanał).

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `text` | string, od 1 znaku | nie | Tekst do odczytu, do 20000 znaków (limit Operatora). Bez niego odczytywana jest ostatnia odpowiedź agenta. |
| `source` | `text`, `last_reply` | nie | Źródło treści. Domyślnie `text`, a bez parametru `text` `last_reply`. |
| `voice` | string, wzorzec `^[a-z0-9_]{1,32}$` | nie | Identyfikator głosu z polecenia `voices`. Domyślnie głos ustawiony przez Operatora (`gosia`). |
| `rate` | number 0,5–2 | nie | Tempo mowy; 1 to tempo naturalne głosu. Domyślnie 1. |
| `playback` | boolean | nie | Wysyła dźwięk klientowi do odtworzenia fragmentami po 250 ms; działa wyłącznie w wywołaniu z rolą Operatora. Domyślnie `true`. |

### `talk`

Rozmowa głosowa. W czasie odczytu mikrofon pozostaje czynny: wykryta mowa albo przycisk przerwania kończy odczyt przed następnym zdaniem, a mowa staje się kolejną wypowiedzią. Z `file_path` wykonywana jest jedna tura. Wynik jednej tury: `Rozmowa: tury: 1, odczyt: <plik>`, wiersze `Operator: …` i `Agent: …`; wynik strumienia: `Rozmowa: tury: N, koniec: <powód>`.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `file_path` | string | jeden z dwóch | Plik dźwiękowy z wypowiedzią (jedna tura). |
| `stream` | string | jeden z dwóch | Identyfikator strumienia mikrofonu klienta; wymaga podłączonego klienta. |
| `voice`, `rate` | jak w `speak` | nie | Głos i tempo odczytu odpowiedzi. |
| `silence_ms` | integer 100–10000 | nie | Długość ciszy kończącej wypowiedź. Domyślnie wartość Operatora (800). |

### `stop`

Oznacza czynne sesje jako zatrzymane, zatrzymuje ich zadania i każe klientowi opróżnić bufor odtwarzania. Wynik: `Zatrzymano: voice-N (rodzaj), …` albo `Brak czynnej sesji głosowej.`

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `session_id` | string, wzorzec `^voice-[0-9]+$` | nie | Identyfikator sesji głosowej. Domyślnie wszystkie czynne sesje. |

### `status`

Bez parametrów. Liczba sesji czynnych i zakończonych, podłączenie klienta i kanału agenta, głos domyślny, stan pięciu funkcji (`ocr`, `pdf`, `decode`, `speech`, `voice`) i ostatnie sesje.

### `voices`

Bez parametrów. Wykaz głosów: identyfikator, nazwa, język, częstotliwość próbkowania, znacznik głosu domyślnego.

## Przykłady

Stan funkcji (polecenie domyślne, bez roli Operatora):

```json
{}
```

```text
Sesje czynne: 0, zakończone: 0, klient: brak, kanał agenta: brak, głos domyślny: gosia
ocr: dostępny (tesseract.js)
pdf: dostępny (@hyzyla/pdfium)
decode: dostępny (node-av-lgpl)
speech: dostępny (sherpa-onnx-node)
voice: dostępny (sherpa-onnx-node)
```

Wykaz głosów:

```json
{ "action": "voices" }
```

```text
gosia: Gosia (głos żeński), język pl, 22050 Hz, domyślny
darkman: Darkman (głos męski), język pl, 22050 Hz
mc_speech: MC Speech (głos męski), język pl, 22050 Hz
```

Odczyt tekstu do pliku (wywołanie agenta, bez odtwarzania u klienta):

```json
{ "action": "speak", "text": "Testy zakończone. Zaliczono 12 z 12." }
```

```text
Odczyt: 3,6 s, zdania: 2, głos: gosia, tempo: 1,00
$DANACO_SESSION/native/media/voice/voice-1-work-3-1.wav
```

Inny głos i szybsze tempo:

```json
{ "action": "speak", "text": "Dzień dobry.", "voice": "darkman", "rate": 1.2 }
```

```text
Odczyt: 0,8 s, zdania: 1, głos: darkman, tempo: 1,20
$DANACO_SESSION/native/media/voice/voice-2-work-4-1.wav
```

Dyktowanie z pliku w roli Operatora, bez podłączonego klienta:

```json
{ "action": "listen", "file_path": "/repo/native/media/tests/fixtures/mowa.wav" }
```

```text
Dyktowanie: 3,9 s, słowa: 10, treść do wstawienia w pole czatu
Dzień dobry, to jest próba rozpoznawania mowy w języku polskim.
```

To samo wywołanie bez roli Operatora jest odrzucane od razu, bez zadania w tle:

```text
ERR operator_required: Polecenie listen wymaga roli Operatora.
```

Stan po kilku sesjach (`voice-3` to wywołanie `speak` z nieznanym głosem `ania`, zakończone błędem i zapisane jako `failed` z kodem błędu):

```json
{ "action": "status" }
```

```text
Sesje czynne: 0, zakończone: 5, klient: brak, kanał agenta: brak, głos domyślny: gosia
ocr: dostępny (tesseract.js)
pdf: dostępny (@hyzyla/pdfium)
decode: dostępny (node-av-lgpl)
speech: dostępny (sherpa-onnx-node)
voice: dostępny (sherpa-onnx-node)
voice-5 listen finished, tury: 1, zadanie: work-10
voice-4 listen finished, tury: 1, zadanie: work-7
voice-3 speak failed (invalid_argument), tury: 0, głos: ania, zadanie: work-5
voice-2 speak finished, tury: 0, głos: darkman, zadanie: work-4
voice-1 speak finished, tury: 0, głos: gosia, zadanie: work-3
```

## Obsługa przez Operatora

| Czynność w oknie klienta | Wywołanie w roli Operatora |
|---|---|
| przycisk mikrofonu (dyktowanie) | `{ "action": "listen", "stream": "…", "target": "input" }`, potem ramki dźwięku i ramka końca strumienia |
| „Odczytaj odpowiedź” | `{ "action": "speak", "source": "last_reply" }` |
| tryb rozmowy | `{ "action": "talk", "stream": "…" }` |
| „Stop” | `{ "action": "stop" }` |

Polecenie konsolowe Operatora (wejściem jest plik dźwiękowy, wyjściem plik WAV): `bun native/media/cli.ts speak "Dzień dobry." --voice darkman --rate 1.2`, `listen dyktowanie.wav --target input`, `talk pytanie.wav --reply "Tekst odpowiedzi agenta."`, `voices`. Polecenia `listen`, `talk` i `stop` wymagają terminala interaktywnego Operatora.

Zmienne Operatora `DANACO_TOOLS_MEDIA_<NAZWA>`: `VOICE` (głos domyślny, `gosia`), `VOICE_MAX_CHARS` (20000), `TALK_SILENCE_MS` (800), `TALK_IDLE_S` (300), `TALK_MAX_UTTERANCE_S` (60), `PARTIAL_MS` (2000), `THREADS` (4), `ASSETS_DIR`, `ASSETS_VERIFY` (`full` albo `size`). Limit równoczesnych sesji głosowych: `DANACO_CODE_CLI_TOOLS_CORE_WORK_POOL_LIMIT_VOICE`.

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Rozmowa w strumieniu trwa do końca strumienia; zadanie zgłasza timer co 10 minut.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, nagrania i stan sesji głosowych w `$DANACO_SESSION/native/media/voice/`.
- Rola Operatora: `listen`, `talk` i `stop` są zastrzeżone dla Operatora; rolę nadaje wyłącznie kod obsługi czynności Operatora, wejście narzędzia jej nie niesie. Agent ma `speak`, `status` i `voices`.
- `speak` wywołany przez agenta zapisuje wyłącznie plik WAV; dźwięk w głośniku Operatora uruchamia tylko wywołanie z rolą Operatora.
- Narzędzie nie zmienia plików projektu; nie ma podglądu ani cofania. Rozpoznawanie i synteza działają w procesie Code CLI, bez sieci.
- Synteza obejmuje wyłącznie język polski; tekst w innym języku jest czytany polskimi regułami.

## Pułapki i typowe błędy

- `ERR operator_required: Polecenie listen wymaga roli Operatora.` — agent nie uruchamia `listen`, `talk` ani `stop`; nie ponawiaj wywołania i nie szukaj obejścia.
- `ERR service_missing: Źródło odpowiedzi agenta nie jest podłączone.` — `speak` bez parametru `text`; podaj `text`.
- `ERR service_missing: Strumień dźwięku wymaga podłączonego klienta z mikrofonem.` — bez klienta wypowiedź podaje się plikiem (`file_path`); `Rozmowa głosowa wymaga podłączonego kanału rozmowy z agentem.` — `talk` działa tylko w kliencie z podłączonym kanałem agenta, także z `file_path`.
- `ERR invalid_argument: Polecenie listen wymaga parametru file_path albo stream.`
- `ERR empty_text`, `ERR too_long` — pusty tekst albo tekst ponad limit odczytu (20000 znaków).
- `ERR invalid_argument: Synteza mowy: nieznany głos ania; dostępne: gosia, darkman, mc_speech.` — identyfikator spoza wykazu `voices`. Kod `backend_unavailable` oznacza brak zasobów modeli (stan podaje `status`).
- `ERR not_found: Sesja głosowa voice-99 nie istnieje.` — identyfikatory podaje `status`.
- Dyktowanie z `target: "send"` bez podłączonego kanału agenta kończy się bez błędu, z dopiskiem „treść nie została wysłana”.

## Narzędzia powiązane

- `MediaRead` — transkrypcja i opis gotowych plików; `MediaVoice` obsługuje mowę na żywo i odczyt głosem.
- `Work` — wykaz i stan zadań w tle; sesję głosową zatrzymuje Operator poleceniem `stop`, które kończy także jej zadanie.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
