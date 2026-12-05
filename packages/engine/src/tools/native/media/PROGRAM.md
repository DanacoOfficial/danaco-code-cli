<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/media/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Program Media

| | |
|---|---|
| **Klucz programu** | `media` |
| **Katalog** | `native/media` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/media/LICENSE` |
| **Rola** | odczyt treści obrazu, dźwięku i wideo oraz głos (dyktowanie, odczyt, rozmowa) w procesie Code CLI, bez procesów potomnych i bez usług zewnętrznych |
| **Obszar sesji** | `$DANACO_SESSION/native/media/` (`cache/`, `ocr/`, `audio/`, `video/<klucz>/`, `voice/`) |
| **Rola wymagana** | rola Operatora rdzenia dla poleceń `listen`, `talk`, `stop` narzędzia `MediaVoice`; odtwarzanie w `speak` wyłącznie z rolą Operatora |
| **Interfejsy opcjonalne** | `media_backends` (`MediaBackends`), `media_model` (`SessionModelPort`), `media_voice_client` (`VoiceClientPort`), `media_voice_agent` (`VoiceAgentPort`) |
| **Zasoby modeli** | wykaz `native/media/assets/manifest.json`, katalog `native/media/assets/store` (poza repozytorium), polecenie `bun native/media/assets/prepare.ts` |
| **Polecenie konsolowe** | `bun native/media/cli.ts` |
| **Opis** | `native/media/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `MediaRead` | — (nowe) | `ocr`, `image`, `audio`, `video`, `info` | `LICENSE` | zbudowane |
| `MediaVoice` | — (nowe) | `listen`, `speak`, `talk`, `stop`, `status`, `voices` | `LICENSE` | zbudowane |

## Polecenia `MediaRead`

Parametr wyboru: `action` (wymagany). Parametry wspólne: `file_path` (wymagany), `cache`, `max_chars`.

| Polecenie | Skutek | Parametry |
|---|---|---|
| `ocr` | tekst z obrazu, skanu albo stron PDF; pewność i położenie wierszy w pliku sesji; strony po limicie czasu i zatrzymanie oznaczone jako wynik niekompletny | `languages`, `layout`, `pages`, `dpi`, `min_confidence`, `text_layer` |
| `image` | format, wymiary, EXIF, tekst z obrazu, opis od modelu sesji | `ocr`, `describe`, `question` |
| `audio` | transkrypcja z sygnaturami czasu, język, plik słów z czasem, napisy SRT | `start_s`, `end_s`, `timestamps` |
| `video` | metadane, klatki kluczowe w katalogu sesji, tekst z klatek, transkrypcja ścieżki dźwiękowej | `start_s`, `end_s`, `interval_s`, `max_frames`, `ocr`, `transcribe` |
| `info` | typ pliku rozpoznany po treści, parametry właściwe dla typu i oznaczenie uszkodzenia pliku | — |

## Polecenia `MediaVoice`

Parametr wyboru: `action` (domyślnie `status`). Parametr wspólny: `max_chars`.

| Polecenie | Rola Operatora | Skutek | Parametry |
|---|---|---|---|
| `listen` | wymagana | dyktowanie: wypowiedź ze strumienia albo z pliku jako treść wiadomości Operatora | `file_path`, `stream`, `target` (`input`, `send`) |
| `speak` | do odtwarzania | odczyt tekstu albo ostatniej odpowiedzi agenta; plik WAV w katalogu sesji, strumień do klienta | `text`, `source` (`text`, `last_reply`), `voice`, `rate`, `playback` |
| `talk` | wymagana | rozmowa: wypowiedź → wiadomość do agenta → odczyt odpowiedzi; przerwanie odczytu mową albo sygnałem klienta | `file_path`, `stream`, `voice`, `rate`, `silence_ms` |
| `stop` | wymagana | zatrzymuje czynne sesje głosowe | `session_id` |
| `status` | — | sesje głosowe, podłączone interfejsy, dostępność funkcji | — |
| `voices` | — | wykaz głosów syntezy | — |

## Biblioteki działające w procesie

| Funkcja | Biblioteka | Wersja | Postać | Licencja | Zasoby modeli |
|---|---|---|---|---|---|
| rozpoznawanie tekstu | `tesseract.js` (`tesseract.js-core` 6.1.2) | 7.0.0 | WebAssembly w wątku roboczym | Apache-2.0 | `pol`, `eng`, `osd`: 19,4 MB |
| odczyt i rasteryzacja PDF | `@hyzyla/pdfium` | 3.0.0 | WebAssembly w wątku roboczym | MIT (PDFium: BSD-3-Clause) | brak |
| dekodowanie dźwięku, wideo i obrazu | `node-av-lgpl` (biblioteki FFmpeg) | 7.1.0 | moduł Node-API, operacje w wątkach puli | MIT, część natywna LGPL-3.0-or-later | brak |
| rozpoznawanie mowy | `sherpa-onnx-node` (ONNX Runtime) | 2.0.2 | moduł Node-API, operacje w wątkach puli | Apache-2.0 | Parakeet TDT 0.6B v3 INT8: 670,5 MB |
| synteza mowy | `sherpa-onnx-node` oraz własna fonemizacja polska (`phonemes.ts`) | 2.0.2 | moduł Node-API, operacje w wątkach puli | Apache-2.0 | trzy głosy Piper: 189,6 MB |

## Limity i pliki uszkodzone

| Zakres | Zachowanie | Zmienna Operatora |
|---|---|---|
| rozmiar obrazu do rozpoznawania | obraz i strona PDF powyżej limitu pikseli są pomniejszane z zachowaniem proporcji | `DANACO_CODE_CLI_TOOLS_MEDIA_OCR_MAX_MEGAPIXELS` (domyślnie 12) |
| czas rozpoznawania | strona PDF po limicie jest pomijana i wymieniona w wyniku niekompletnym; pojedynczy obraz daje `ERR ocr_timeout` | `DANACO_CODE_CLI_TOOLS_MEDIA_OCR_PAGE_TIMEOUT_S` (domyślnie 120) |
| wynik niekompletny | zatrzymanie i strony pominięte oznaczają wynik jako niekompletny; taki wynik nie trafia do pamięci podręcznej | — |
| plik uszkodzony, ucięty albo o sygnaturze niezgodnej z treścią | `ocr`, `image`, `audio`, `video`: `ERR decode_failed` ze ścieżką i opisem; `info`: wiersz `Uszkodzenie: …`; proces działa dalej, a wątek roboczy powstaje ponownie | — |
| plik pusty | `ERR empty_file` | — |
| brak zasobów modeli | `video` sprawdza moduły przed zapisem klatek i nie zostawia plików pochodnych; `status` podaje stan każdego modułu po kontroli zasobów i biblioteki | `DANACO_CODE_CLI_TOOLS_MEDIA_ASSETS_DIR` |

## Zastosowanie wymagań wspólnych

| Wymaganie | Realizacja |
|---|---|
| Zawsze w tle | każde wywołanie jest zadaniem `work-N` wykonawcy rdzenia; `listen`, `speak` i `talk` w puli `voice`, `stop`, `status` i `voices` jako polecenia sterujące |
| Brak oczekiwania | brak parametru czekającego; rozmowa w strumieniu jest jednym zadaniem w tle, które kończy koniec strumienia, bezczynność albo polecenie `stop` |
| Samoczynne doręczenie | wynik polecenia jest zdarzeniem `result`; przebieg sesji głosowej ogłaszają zdarzenia klienta (`voice/events.jsonl`, interfejs `media_voice_client`) |
| Timer i postęp | notatki `context.emit` dla stron (także pominiętych po limicie czasu), odcinków transkrypcji, klatek i zdań syntezy; czasomierze wyłącznie `context.clock.setTimeout` |
| Tani wynik | pierwszy wiersz niesie podsumowanie i ścieżki plików pochodnych; limit 1000 znaków i plik pełnego wyniku zapewnia rdzeń |
| Katalog sesji | pliki pochodne i stan wyłącznie w `$DANACO_SESSION/native/media/`; ścieżki wejściowe przez strażnicę rdzenia |
| Bez procesów potomnych | program nie wywołuje `context.spawn` ani `context.processes`; biblioteki są ładowane do procesu przy pierwszym użyciu; rozpoznawanie tekstu i odczyt PDF biegną w wątkach roboczych procesu |
| Zmiana i usuwanie treści | nie dotyczy: narzędzia nie zmieniają ani nie usuwają plików Operatora; zapis obejmuje wyłącznie pliki pochodne w katalogu sesji |
| Importy | wyłącznie `native/core`; zależności od Code CLI i klienta przez interfejsy z `context.service` |

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
