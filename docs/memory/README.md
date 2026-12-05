<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/memory/README.md -->
<!-- Responsibility:   Documents README.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Pamięć, okno kontekstu i kompakcja Code CLI
Odpowiedzialność: Dokument opisuje instrukcje projektu, pamięć automatyczną, okno kontekstu modelu, kompakcję rozmowy oraz czyszczenie starych wyników narzędzi w sesji Code CLI.
Zależności:       Moduły src/memory, src/core oraz src/engine.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Pamięć, okno kontekstu i kompakcja Code CLI

Instrukcje projektu, pamięć automatyczna, okno kontekstu modelu, kompakcja rozmowy i czyszczenie
starych wyników narzędzi w sesji Code CLI. Zachowanie odpowiada pierwowzorowi 2.1.323; odstępstwa
wymienia część 8.

## 1. Moduły

| Plik | Zadanie |
|---|---|
| `src/memory/instructions.ts` | wczytanie plików instrukcji (`Managed`, `User`, `Project`, `Local`, `AutoMem`), importy `@ścieżka`, reguły z polem `paths`, limity treści, segmenty stabilny, pośredni i zmienny, zdarzenia `memory.instructions_loaded` |
| `src/engine/instructions.ts` | widok instrukcji sesji `openInstructions`: porównanie z dyskiem przed każdą turą, przeładowanie, pliki zagnieżdżone, hook `InstructionsLoaded`, sekcja `# auto memory` w segmencie zmiennym |
| `src/memory/auto-memory.ts` | pamięć automatyczna: tryb, magazyn `memory-store` w jądrze sesji, polecenie `/memory`, lint zapisu narzędziami Write i Edit |
| `src/memory/extract.ts` | wyciąg pamięci po turze w tle |
| `src/memory/lint.ts` | lint zapisu pamięci |
| `src/core/model-catalog.ts` | katalog modeli `loadModelCatalog` i tabela rodzin `FAMILY_LIMITS` |
| `src/core/context-window.ts` | okno modelu `catalogWindowInfo`, progi `thresholdsFor`, raport `contextReport` dla `/context`, wskaźnika terminala i `get_context_usage` |
| `src/core/autocompact.ts` | okno autokompakcji i jego źródło, próg kompakcji i streszczenia wstępnego |
| `src/engine/compactor.ts` | kompakcja w pętli: krok przed żądaniem, `prompt is too long`, kompakcja ręczna i częściowa, streszczenie wstępne, wyłączniki |
| `src/engine/compact-run.ts` | jeden przebieg kompakcji: hooki, żądanie streszczenia, ponowienia, pliki przywracane, granica |
| `src/engine/compact-prompt.ts` | prompt streszczenia i treść wiadomości ze streszczeniem |
| `src/engine/context-management.ts` | czyszczenie starych wyników po bezczynności: edycja serwera `clear_tool_uses_20250919` i mikrokompakcja |
| `src/engine/delivered-results.ts` | położenie treści wyników narzędzi natywnych w blokach `<task-notification>` |

## 2. Instrukcje projektu

Kolejność plików: zarządzane (katalog polityki, pole `danacoMd` pliku polityki jako
`<managed-settings>`), użytkownika (`<HOME>/.danaco/DANACO.md` i `<HOME>/.danaco/rules`), projektu
w katalogach od korzenia do katalogu roboczego (`DANACO.md`, pliki z
`DANACO_CODE_CLI_MEMORY_EXTRA_INSTRUCTION_FILES`, domyślnie `AGENTS.md`, oraz `.danaco/rules`), lokalne
(`DANACO.local.md`) i indeks pamięci automatycznej (`MEMORY.md`). `HOME` pochodzi ze środowiska
sesji.

| Element | Zachowanie |
|---|---|
| import `@ścieżka` | do `DANACO_CODE_CLI_MEMORY_MAX_IMPORT_DEPTH` (5) poziomów, poza projektem tylko z `DANACO_CODE_CLI_MEMORY_INCLUDE_EXTERNAL=true` |
| reguła z polem `paths` | wczytywana leniwie, gdy narzędzie dotknie pasującej ścieżki (`load_reason` `path_glob_match`); `paths` jako lista, lista w nawiasach albo napis dzielony po przecinkach poza nawiasami klamrowymi, z rozwinięciem `{a,b}` (do 1000 wzorców); samo `**` oznacza regułę bezwarunkową |
| plik zagnieżdżony | `DANACO.md` z katalogu pod katalogiem roboczym trafia do wyniku narzędzia jako `<system-reminder>` raz do najbliższej kompakcji |
| limit pliku | `max(DANACO_CODE_CLI_MEMORY_CONTENT_LIMIT_MIN_CHARS, okno × DANACO_CODE_CLI_MEMORY_CONTENT_LIMIT_WINDOW_RATIO × znaki na token)`, 4 znaki dla rodzin do Claude 4.6, 3 dla pozostałych; limit sumy `max(DANACO_CODE_CLI_MEMORY_TOTAL_LIMIT_MIN_CHARS, limit pliku)`; przekroczenie daje komunikat i zdarzenie `memory.instructions_limit` |
| przeładowanie | przed każdą turą po zmianie czasu modyfikacji albo rozmiaru (`file_changed`), po `/cd` (`cwd_changed`), `/add-dir` (`directory_added`), po kompakcji (`compact`) i zmianie trybu pamięci |

W `system` instrukcje stoją za częścią dynamiczną pod nagłówkiem `Project instructions:` w trzech
blokach bez znacznika cache: segment stabilny (zarządzane i użytkownika), segment pośredni (projekt i plik lokalny), segment zmienny (pamięć
automatyczna). Blok pustego segmentu nie powstaje.

## 3. Pamięć automatyczna

| Element | Wartość |
|---|---|
| katalog projektu | `DANACO_CODE_CLI_MEMORY_DIR` albo `<HOME>/.danaco/projects/<klucz korzenia git>/memory` |
| katalog użytkownika | `<HOME>/.danaco/memory` |
| indeks | `MEMORY.md`, do `DANACO_CODE_CLI_MEMORY_INDEX_MAX_LINES` (200) wierszy i `DANACO_CODE_CLI_MEMORY_INDEX_MAX_BYTES` (25000) B, z ostrzeżeniem o obcięciu |
| sekcja dla modelu | `# auto memory` z katalogiem, typami wpisów (`user`, `feedback`, `project`, `reference`) i formatem frontmatter, w segmencie zmiennym, tylko w trybie `on` |
| tryby | `on`, `paused`, `off`; zmiana przeładowuje instrukcje z przyczyną `auto_memory_off`, `auto_memory_back_on`, `memory_paused` albo `memory_resumed` |

Wyciąg po turze Operatora zakończonej odpowiedzią końcową biegnie w tle i nie wstrzymuje kolejnej
tury. Wysyła bazę żądania tury (model, `system`, narzędzia) ze źródłem zapytania `extract_memories`
i poleceniem pierwowzoru, a jego narzędzia czytają i zapisują wyłącznie w katalogach pamięci, do
`DANACO_CODE_CLI_MEMORY_EXTRACT_MAX_TURNS` (5) tur. Przebieg jest pomijany po bezpośrednim zapisie do katalogu
pamięci w turze (`direct_write`) i bez treści Operatora o co najmniej trzech słowach (`no_prose`).
Kursor wyciągu to ostatnia wiadomość objęta przebiegiem; gdy kompakcja ją usunęła, przebieg obejmuje
całą historię. Tura w trakcie przebiegu daje jeden przebieg końcowy (`memory.auto.coalesced`). Zamknięcie
sesji w trybie `-p` i w trybie usługi czeka na przebieg w toku do `DANACO_CODE_CLI_MEMORY_EXTRACT_DRAIN_MS`
(60000 ms), a sesja terminala przerywa go od razu.

Lint zapisu (`DANACO_CODE_CLI_MEMORY_WRITE_LINT=true`) odrzuca ścieżkę ze znakiem niewidocznym albo sterującym.
Treść ze znakiem niewidocznym albo znacznikiem uprzęży (`<system-reminder>`, `<task-notification>` i
inne) jest odrzucana przy zapisie wątku głównego (`/memory add`, narzędzia Write i Edit pliku `.md`
w katalogu pamięci) z komunikatem kończącym się zdaniem „Remove that and write the file again;
nothing was written.” i oczyszczana przy wyciągu. Każde rozstrzygnięcie trafia do dziennika zdarzeniem
`memory.write_lint`.

## 4. Okno kontekstu

Model bez rekordu w pliku `DANACO_CODE_CLI_MODEL_CATALOG_PATH` dostaje wartości wbudowanego katalogu pierwowzoru:

| Rodzina (`danaco-` = `claude-`) | Okno | Okno maksymalne | Źródło okna | Wyjście domyślne / górne |
|---|---|---|---|---|
| `claude-haiku-4-5` | 200000 | — | `auto` | 32000 / 64000 |
| `claude-sonnet-4-5` | 200000 | 1000000 (z przycięciem bez bety) | `auto` | 32000 / 64000 |
| `claude-sonnet-4-6` | 200000 | 1000000 | `model-default` | 32000 / 128000 |
| `claude-opus-4-1` | 200000 | — | `auto` | 32000 / 32000 |
| `claude-opus-4-8` | 1000000 (natywnie) | — | `model-default` | 64000 / 128000 |
| `claude-fable-5-2` | 1000000 (natywnie) | — | `model-default` | 128000 / 128000 |
| model spoza katalogu i tabeli | `DANACO_CODE_CLI_MODEL_UNKNOWN_WINDOW_TOKENS` (1000000), przy `DANACO_CODE_CLI_CONTEXT_DISABLE_1M_CONTEXT` 200000 | — | `unknown-model` | 32000 / 128000 |

Źródło okna autokompakcji: `env` (`DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_WINDOW`), `settings` (`/autocompact`),
`model-default`, `unknown-model` albo `auto`. Okno efektywne to okno minus `min(wyjście,
DANACO_CODE_CLI_CONTEXT_OUTPUT_RESERVE_TOKENS)`; próg kompakcji leży `DANACO_CODE_CLI_CONTEXT_COMPACT_HEADROOM_TOKENS`
(13000) poniżej okna efektywnego albo na `DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_PCT` procentach okna efektywnego;
ostrzeżenie `DANACO_CODE_CLI_CONTEXT_WARN_GAP_TOKENS` (20000) przed progiem, blokada
`DANACO_CODE_CLI_CONTEXT_BLOCKED_GAP_TOKENS` (3000) przed oknem efektywnym modelu. Przykład dla 200000 i
wyjścia 64000: okno efektywne 180000, próg 167000, ostrzeżenie 147000, blokada 177000. `/context`,
wskaźnik terminala po turze i `get_context_usage` trybu usługi pokazują ten sam raport.

Dawna zmienna progu w tokenach `DANACO_CODE_CLI_ENGINE_AUTO_COMPACT_TOKENS` nie zmienia progu: zastępują ją
`DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_WINDOW` (okno kompakcji) i `DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_PCT` (procent okna
efektywnego). Ustawiona daje na starcie sesji komunikat dla Operatora z nazwami tych zmiennych i
zdarzenie `context.window_notice` w dzienniku sesji, tak samo jak wartość okna spoza zakresu.

## 5. Kompakcja

| Sytuacja | Zachowanie |
|---|---|
| źródło okna inne niż `auto`, zajętość przed żądaniem tury od progu | kompakcja przed żądaniem z zachowaniem ostatniej grupy rund (odpowiedź asystenta i następujące po niej wiadomości użytkownika) |
| źródło okna `auto` | brak kompakcji przed żądaniem; rozmowa biegnie do granicy okna, a kompakcję uruchamia odpowiedź `prompt is too long` |
| `prompt is too long` w żądaniu tury | streszczenie wstępne, gdy jest aktualne, w przeciwnym razie jedna kompakcja z zachowaniem ostatniej grupy rund i ponowienie żądania; drugie `prompt is too long` kończy turę powodem `prompt_too_long` |
| `/compact [instrukcje]` | kompakcja ręczna w kolejce tur z zachowaniem ostatniej grupy rund; mniej niż dwie grupy rund daje błąd „Not enough messages to compact.” |
| `engine.compact` z turą i kierunkiem | kompakcja częściowa `from` (streszcza turę i późniejsze) albo `up_to` (streszcza początek) |
| zajętość od progu streszczenia wstępnego | streszczenie liczone w tle; zastępuje żądanie streszczenia kompakcji, gdy migawka i model są aktualne |

Przebieg: punkt rozszerzenia `session.compact` (odmowa pomija kompakcję, `messages` ją zastępują),
hook `PreCompact`, żądanie streszczenia ze wspólnym prefiksem tury i źródłem `compact`, po błędzie albo
odpowiedzi bez tekstu żądanie samodzielne bez narzędzi, do `DANACO_CODE_CLI_CONTEXT_COMPACT_PTL_RETRIES` (3)
ponowień po `prompt is too long` z odcięciem najstarszych grup rund. Odpowiedź musi mieć blok
`<summary>`. Wiadomość ze streszczeniem zaczyna zdanie „This session is being continued from a previous
conversation…”, po nim blok `<system-reminder>` z `<tools-used-before-summary>` (posortowane nazwy
narzędzi użytych w rozmowie), streszczenie i noty pierwowzoru. Wraca do
`DANACO_CODE_CLI_CONTEXT_COMPACT_RESTORE_FILES` (5) ostatnio czytanych plików z bieżącą treścią, każdy do
`DANACO_CODE_CLI_CONTEXT_COMPACT_RESTORE_FILE_TOKENS` (5000) tokenów; plik dłuższy wraca jako nota „Note:
<plik> was read before the last conversation was summarized, but the contents are too large to
include. Use Read tool if you need to access it.” Potem hooki `SessionStart` (`source: compact`) i
`PostCompact` oraz zdarzenie `context.compacted`.

Reakcja po kompakcji (`afterCompaction` w `src/engine/engine.ts`):
definicje narzędzi natywnych z wiadomości zachowanych wracają od razu, instrukcje przeładowują się z
przyczyną `compact`, transkrypt dostaje wpis `compact_boundary` i wiadomości nowej historii, księga
cache oczekuje spadku odczytu (`cache.compact` z trybem żądania streszczenia), a stan czyszczenia
wyników wygasa.

Wyłączniki: trzy szybkie ponowne zapełnienia (`DANACO_CODE_CLI_CONTEXT_THRASH_TURNS`, `DANACO_CODE_CLI_CONTEXT_THRASH_TRIPS`)
kończą turę powodem `rapid_refill_breaker`; `DANACO_CODE_CLI_CONTEXT_COMPACT_FAILURE_LIMIT` (3) kolejnych
nieudanych kompakcji automatycznych wyłącza je do końca pętli zapytania z komunikatem „Could not
compact · try /compact” albo „Could not compact · <przyczyna>”, a następna wiadomość próbuje ponownie.
`DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_ENABLED=false` wyłącza kompakcję automatyczną, a
`DANACO_CODE_CLI_CONTEXT_COMPACT_ENABLED=false` każdą kompakcję; poziom blokady kończy wtedy turę komunikatem
„Prompt is too long” i powodem `blocking_limit`.

## 6. Czyszczenie starych wyników

Po powrocie z bezczynności dłuższej niż `DANACO_CODE_CLI_CONTEXT_TOOL_CLEARING_IDLE_SECONDS` (3900 s):

| `DANACO_CODE_CLI_CONTEXT_TOOL_CLEARING` | Zachowanie |
|---|---|
| `on` | żądania tury do następnej kompakcji niosą `context_management` z `clear_tool_uses_20250919` i betą zarządzania kontekstem; treść wyników narzędzi natywnych w doręczeniach, której edycja serwera nie obejmuje, czyści Code CLI przy powrocie, gdy wywołań jest więcej niż `DANACO_CODE_CLI_CONTEXT_TOOL_CLEARING_KEEP` (12) + 15, zostawiając 12 ostatnich i przy oszczędności od `DANACO_CODE_CLI_CONTEXT_TOOL_CLEARING_CLEAR_AT_LEAST_TOKENS` (20000) |
| odmowa modelu albo odrzucenie pola | ponowienie bez edycji i mikrokompakcja; model, który odmówił, nie dostaje edycji do końca procesu |
| `shadow` | plan edycji w dzienniku zdarzeniem `context.tool_clearing` |
| `off` | mikrokompakcja: wyniki narzędzi Read, Bash, PowerShell, SearchContent, SearchFile, SearchWeb, Fetch, Edit i Write starsze niż `DANACO_CODE_CLI_CONTEXT_MICROCOMPACT_KEEP_RECENT` (5) ostatnich wywołań, przy oszczędności od `DANACO_CODE_CLI_CONTEXT_MICROCOMPACT_MIN_SAVED_TOKENS` (20000) |

Wyczyszczona treść (blok `tool_result` albo treść wyniku pracy `work-N` w bloku `<task-notification>`)
trafia do `<katalog sesji>/tool-results/<tool_use_id>.txt`, a w rozmowie zostaje `<persisted-output>Tool
result saved to: <ścieżka>…</persisted-output>`. Wiadomości zmieniają się w miejscu, więc transkrypt
zachowuje pełną treść. Dziennik: `context.microcompact` (`toolsCleared`, `toolsKept`, `keepRecent`,
`tokensSaved`, `trigger`, przy doręczeniach `deliveredCleared`).

## 7. Polecenia

| Polecenie | Działanie |
|---|---|
| `/memory` | pliki instrukcji (przy plikach zarządzanych przez integratora ich lista z zakresem), tryb, katalogi i wpisy pamięci |
| `/memory edit` | efekt `editMemory` dla hosta, który otwiera pliki pamięci do edycji |
| `/memory add [--scope project\|user\|session] [--type user\|feedback\|project\|reference] <tekst>` | wpis pamięci w pliku tematycznym katalogu pamięci ze wskaźnikiem w `MEMORY.md` albo w magazynie sesji |
| `/memory forget <id>`, `/memory on\|off\|pause\|resume`, `/pause-memory` | usunięcie wpisu, zmiana trybu, przełączenie wstrzymania |
| `/init` | polecenie promptowe tworzące `DANACO.md` projektu |
| `/compact [instrukcje]` | kompakcja ręczna |
| `/context` | raport zajętości, progów, okna i jego źródła |
| `/autocompact <liczba tokenów>` | okno autokompakcji sesji (źródło `settings`) w zakresie `DANACO_CODE_CLI_CONTEXT_WINDOW_MIN_TOKENS`–`DANACO_CODE_CLI_CONTEXT_WINDOW_MAX_TOKENS`; zmienna `DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_WINDOW` ma pierwszeństwo |

## 8. Odstępstwa od pierwowzoru

| Element | Code CLI | Pierwowzór |
|---|---|---|
| wyciąg pamięci, lint zapisu, czyszczenie wyników | włączone domyślnie (`DANACO_CODE_CLI_MEMORY_EXTRACT_ENABLED`, `DANACO_CODE_CLI_MEMORY_WRITE_LINT`, `DANACO_CODE_CLI_CONTEXT_TOOL_CLEARING=on`) | za flagami serwera |
| wyniki narzędzi natywnych | treść w doręczeniu `<task-notification>`, czyszczona po stronie klienta także przy edycji serwera | wynik w bloku `tool_result` |
| instrukcje projektu | bloki `system` za częścią dynamiczną | kontekst w wiadomościach |

## 9. Testy

| Plik | Zakres |
|---|---|
| `tests/memory/pipeline/memory-load.test.ts` | instrukcje w potoku: kolejność, importy, reguły, pliki zagnieżdżone, limity, segmenty, przeładowanie |
| `tests/memory/pipeline/memory-auto.test.ts` | pamięć automatyczna, wyciąg, lint, `/memory`, `/init` |
| `tests/memory/pipeline/compact-core.test.ts` | kompakcja: progi, źródło `auto`, streszczenie, pliki, kompakcja ręczna i częściowa, `prompt is too long`, streszczenie wstępne, wyłączniki, hooki, granica |
| `tests/memory/pipeline/compact-context.test.ts` | okna rodzin modeli, `/context`, `/autocompact`, czyszczenie wyników po bezczynności |
| `tests/engine/context-management.test.ts` | czyszczenie treści wyników narzędzi natywnych w doręczeniach |
| `tests/memory/auto-memory.test.ts` | magazyn i wyciąg pamięci, kursor, zamknięcie sesji |

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
