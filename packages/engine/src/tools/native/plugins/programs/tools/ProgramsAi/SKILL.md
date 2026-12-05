---
name: programs-ai
description: "Wykaz programów katalogu z kategorii ai: lokalne modele językowe na procesorze (Bielik, PLLuM, llama.cpp), generowanie, edycja i opisywanie obrazów modelami lokalnymi oraz budowa agentów, serwery MCP i środowisko uczenia maszynowego. Używaj, gdy pada „model lokalny”, „bez wysyłania danych na zewnątrz”, „wygeneruj obraz z opisu”, „opisz obraz”, „zbuduj serwer MCP” oraz przed wyborem programu z tej dziedziny."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsAi
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/ProgramsAi/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# ProgramsAi — programy z modelami AI działającymi lokalnie

## Do czego służy

`ProgramsAi` jest wykazem programów kategorii `ai` katalogu programów (24 programy w 3 podkategoriach w chwili opisu): lokalne modele językowe na procesorze (Bielik, PLLuM, llama.cpp), generowanie, edycja i opisywanie obrazów modelami lokalnymi oraz budowa agentów, serwery MCP i środowisko uczenia maszynowego. Bez parametrów zwraca podkategorie w wierszach `klucz (liczba programów) — opis`, z kluczem podkategorii jej programy w wierszach `nazwa [karta] — opis`, a ze słowami kluczowymi programy kategorii uporządkowane według trafności w wierszach `nazwa [kategoria][karta] — opis`. Narzędzie czyta rejestr katalogu i niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| tekst, streszczenie albo odpowiedź z modelu lokalnego | `ProgramsAi`, podkategoria `ai-modele-jezykowe` |
| obraz z opisu, edycja zdjęcia poleceniem, opis obrazu | `ProgramsAi`, podkategoria `ai-obrazy` |
| agent, serwer MCP, środowisko uczenia maszynowego | `ProgramsAi`, podkategoria `ai-agenci-ml` |
| synteza i rozpoznawanie mowy, muzyka z modelu | `ProgramsAudio` |
| usuwanie tła, powiększanie i retusz zdjęć | `ProgramsImages` |
| wideo z opisu, mówiący awatar | `ProgramsVideo` |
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

Klucze podkategorii: `ai-modele-jezykowe`, `ai-obrazy`, `ai-agenci-ml`.

## Przykłady

Podkategorie kategorii z liczbą programów:

```json
{}
```

```text
ai-modele-jezykowe (9) — Lokalne modele językowe działające na procesorze bez wysyłania danych na zewnątrz.…
ai-obrazy (8) — Generowanie, edycja i opisywanie obrazów modelami lokalnymi. Skupia FLUX…
ai-agenci-ml (7) — Budowa agentów i środowisko uczenia maszynowego. Gromadzi serwery MCP, lekkich agentów…
```

Programy podkategorii `ai-modele-jezykowe`:

```json
{ "subcategory": "ai-modele-jezykowe" }
```

```text
bielik [karta] — Pisze krótkie teksty po polsku lokalnym modelem Bielik 11B v3.0 Instruct na CPU, bez…
gpt-oss [karta] — Odpowiada lokalnie modelem gpt-oss-20b (MoE, 3,6 mld parametrów aktywnych) albo…
llama-cli [karta] — Generuje tekst lokalnym modelem językowym GGUF na CPU, bez API i bez wysyłania danych…
llama-server [karta] — Lokalny serwer HTTP llama.cpp dla modelu GGUF na CPU z API zgodnym z OpenAI (rozmowa…
osadzenia-pl [karta] — Grupuje frazy kluczowe o podobnym znaczeniu, ustawia teksty według podobieństwa do…
pllum [karta] — Pisze i przeredagowuje teksty po polsku lokalnym modelem PLLuM 12B na CPU, bez wysyłania…
python-wiedza [karta] — Uruchamia Pythona środowiska wiedza (CPU, offline) do własnych skryptów na modelach…
qwen3 [karta] — Odpowiada lokalnie modelem Qwen3-30B-A3B (mieszanka ekspertów, 3 mld parametrów…
transformers [karta] — Wystawia model Hugging Face jako lokalne API zgodne z OpenAI poleceniem transformers…
```

Programy kategorii pasujące do słów „opis obrazu”, od najtrafniejszego (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{ "query": "opis obrazu" }
```

```text
florence2 [ai][karta] — Florence-2 large lokalnie na CPU: opis obrazu w trzech długościach, obiekty z ramkami…
sd-cpp [ai][karta] — stable-diffusion.cpp na CPU: obraz z opisu (Z-Image-Turbo, FLUX.2 klein, Chroma…
llama-mtmd-cli [ai][karta] — llama.cpp 0.5.0-dev multimodalny na CPU: pytania o obraz modelem wizyjnym GGUF z…
python-obrazy [ai][karta] — Python 3.13 z diffusers 0.40, torch 2.14 CPU, transformers 5.17 i accelerate: szkice…
flux-kontext [ai][karta] — FLUX.1 Kontext dev (GGUF Q4_K_M) przez sd-cpp na CPU: edycja zdjęcia poleceniem po…
bielik [ai][karta] — Bielik 11B v3.0 Instruct (GGUF Q4_K_M, llama.cpp na CPU): krótkie teksty po polsku bez…
comfyui-mcp [ai][karta] — Serwer MCP (stdio, 41 narzędzi) sterujący ComfyUI pod COMFYUI_URL: stan i modele…
skill-creator [ai][karta] — Metoda Anthropic budowy skilli Claude ze skryptami: walidacja frontmattera…
mcp [ai][karta] — Pakiet Python MCP 1.29 (FastMCP): pisanie, uruchamianie (mcp run) i testowanie klientem…
pllum [ai][karta] — Lok
[pominięto 83 zn.; pełny wynik: <katalog sesji>/native/results/work-4.txt]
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
- `ERR not_found: Podkategoria „…” nie istnieje w kategorii ai. Dostępne: …` — klucz spoza wykazu; komunikat wymienia poprawne klucze.
- `ERR not_found: Kategoria „ai” nie istnieje.` — przydział profilu nie zawiera żadnego programu tej kategorii; dostępne kategorie podaje `ProgramsCatalog`.
- `query` podane razem z `subcategory` przeszukuje całą kategorię; `subcategory` jest pomijane.
- Brak trafień nie jest błędem: wynik to `Brak wyników: „…” w kategorii ai.`; wtedy szukaj w całym katalogu narzędziem `SearchPrograms`.
- `query` zwraca do 30 pozycji, a w 1000 znakach mieści się około dziewięciu; zawęź słowa, podnieś `max_chars` albo odczytaj plik pełnego wyniku.
- Dopisek `(nie do tego; zamiast: X)` przy trafieniu oznacza, że zapytanie opisuje sytuację, do której program się nie nadaje; wybierz program X.
- Wiersz wykazu nie zastępuje karty: opcje i pułapki programu podaje `ProgramsDescribe`.

## Narzędzia powiązane

- `SearchPrograms` — szuka programu według opisu zadania w całym katalogu; `ProgramsAi` pokazuje jedną dziedzinę w całości.
- `ProgramsCatalog` — wykaz wszystkich kategorii; otwiera też dowolną kategorię po kluczu, bez wyszukiwania słowami.
- `ProgramsDescribe` — karta i instrukcja programu wybranego z wykazu; jej odczyt usuwa znacznik `[karta]` i odblokowuje uruchomienie.
- `ProgramsRun` — uruchamia wybrany program na plikach i zwraca pliki wynikowe.
- `ProgramsAudio` — kategoria dźwięku: mowa, muzyka, kodeki.
- `ProgramsImages` — kategoria zdjęć: obróbka, retusz, optymalizacja.
- `ProgramsVideo` — kategoria wideo: kodowanie, montaż i animacja.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
