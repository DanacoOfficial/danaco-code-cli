<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/programs/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->
# Program Programs

| | |
|---|---|
| **Klucz programu** | `programs` |
| **Katalog** | `native/programs` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/programs/LICENSE` |
| **Rola** | katalog programów Danaco: wyszukiwanie, przegląd kategorii, karta programu ze skillem, uruchamianie programów w tle z plikami wejścia i wyjścia |
| **Program MCP** | `programs` (`programs/danaco_programs/server.py`, `run.py`) |
| **Obszar sesji** | `$DANACO_SESSION/native/programs/` (`cards.json`, `run/<uruchomienie>/`, w trybie zdalnym `catalog/`) |
| **Opis** | `native/programs/README.md` |

## Narzędzia

Narzędzia nie mają poleceń wewnętrznych (jedno narzędzie to jedna operacja), więc nie mają parametru `action`.

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `SearchPrograms` | `SearchPrograms` (`danaco_programs_search`) | — | `LICENSE` | zbudowane |
| `ProgramsCatalog` | `ProgramsCatalog` (`danaco_programs_catalog`) | — | `LICENSE` | zbudowane |
| `ProgramsDescribe` | `ProgramsDescribe` (`danaco_programs_describe`) | — | `LICENSE` | zbudowane |
| `ProgramsRun` | `ProgramsRun` (`danaco_programs_run`) | — | `LICENSE` | zbudowane |
| `Programs3d` | `Programs3d` (grupa `Danaco3d`) | — | `LICENSE` | zbudowane |
| `ProgramsAi` | `ProgramsAi` (grupa `DanacoAi`) | — | `LICENSE` | zbudowane |
| `ProgramsAudio` | `ProgramsAudio` (grupa `DanacoAudio`) | — | `LICENSE` | zbudowane |
| `ProgramsCode` | `ProgramsCode` (grupa `DanacoCode`) | — | `LICENSE` | zbudowane |
| `ProgramsOwn` | `ProgramsOwn` (grupa `DanacoOwn`, kategoria `danaco`) | — | `LICENSE` | zbudowane |
| `ProgramsData` | `ProgramsData` (grupa `DanacoData`) | — | `LICENSE` | zbudowane |
| `ProgramsDevops` | `ProgramsDevops` (grupa `DanacoDevops`) | — | `LICENSE` | zbudowane |
| `ProgramsDiagnostics` | `ProgramsDiagnostics` (grupa `DanacoDiagnostics`) | — | `LICENSE` | zbudowane |
| `ProgramsDocuments` | `ProgramsDocuments` (grupa `DanacoDocuments`) | — | `LICENSE` | zbudowane |
| `ProgramsGraphics` | `ProgramsGraphics` (grupa `DanacoGraphics`) | — | `LICENSE` | zbudowane |
| `ProgramsImages` | `ProgramsImages` (grupa `DanacoImages`) | — | `LICENSE` | zbudowane |
| `ProgramsMobile` | `ProgramsMobile` (grupa `DanacoMobile`) | — | `LICENSE` | zbudowane |
| `ProgramsSecurity` | `ProgramsSecurity` (grupa `DanacoSecurity`) | — | `LICENSE` | zbudowane |
| `ProgramsTests` | `ProgramsTests` (grupa `DanacoTests`) | — | `LICENSE` | zbudowane |
| `ProgramsVideo` | `ProgramsVideo` (grupa `DanacoVideo`) | — | `LICENSE` | zbudowane |
| `ProgramsWeb` | `ProgramsWeb` (grupa `DanacoWebsites`) | — | `LICENSE` | zbudowane |

## Zmiany nazw względem MCP

| MCP | Natywnie | Powód |
|---|---|---|
| parametr `keep_job` (`ProgramsRun`) | `keep_work` | zakaz członu `job` |
| identyfikator `job-N`, katalog „job” | `work-N`, katalog roboczy uruchomienia | pojęcie „work” |
| katalog wyników bez plików `output-stdout.txt` i `output-stderr.txt` | pełne wyjście w `$DANACO_SESSION/native/work/` (`data.stdoutPath`, `data.stderrPath`) | pełny wynik wyłącznie w katalogu sesji |
| nazwa podkategorii `Danaco<Kategoria><Podkategoria>` | klucz podkategorii (na przykład `video-kodowanie`); nazwa MCP jest nadal przyjmowana | zakaz słowa `Danaco` w nazwach |

## Ścieżka `programs-jobs`

Wartość domyślna `DANACO_EXCHANGE_DIR` to `<katalog stanu>/system/programs-jobs` (na serwerze Danaco katalog danych podręcznych serwera programów). Jest to katalog serwera programów założony przez administratora (prawa `1777`, konto `root`) i używany przez program MCP (`programs/danaco_programs/server.py`, stała `EXCHANGE`). Zadania zdalne zakładają w nim podkatalogi `<konto>/<host>/<uruchomienie>`; inna nazwa domyślna wskazywałaby katalog, który na serwerze nie istnieje, i zerwałaby zgodność z MCP oraz z konfiguracją serwera. Nazwa występuje wyłącznie jako wartość ścieżki w `settings.ts` i w dokumentacji: nie jest nazwą narzędzia, parametru ani polecenia i nie pojawia się w opisach narzędzi ani w wynikach trybu lokalnego. Operator zmienia ją zmienną `DANACO_EXCHANGE_DIR` po założeniu katalogu o innej nazwie na serwerze.

## Zgodność z MCP

Każdy parametr i każde zachowanie programu MCP ma odpowiednik albo uzasadnienie braku.

| MCP | Natywnie |
|---|---|
| `SearchPrograms`: `query`, `category`, `kind`, `limit` (1–60, domyślnie 15) | te same parametry i granice; dodatkowo `queries` |
| `ProgramsCatalog`: `category` | ten sam parametr; dodatkowo `subcategory` |
| `ProgramsDescribe`: `name`, `include_skill` | te same parametry; dodatkowo `names`, `section`, `query`, `unchanged_since` |
| `ProgramsRun`: `command`, `files`, `results_dir`, `timeout_s` (10–86400, domyślnie 3600), `keep_job` | te same parametry i granice; `keep_job` pod nazwą `keep_work` |
| `Programs<Kategoria>`: `query`, `subcategory` (klucz albo nazwa MCP) | te same parametry; nazwa MCP podkategorii jest przyjmowana |
| przydział profilu (`DANACO_CODE_CLI_ASSIGNMENT`), wrappery, skille maszyn, znacznik skilla opcjonalnego | bez zmian; skill opcjonalny to brak znacznika `[karta]` |
| tryb zdalny: kopia katalogu, `rsync`, `ssh`, katalog wymiany | bez zmian; kopia katalogu leży w obszarze sesji zamiast w `XDG_CACHE_HOME` (pełny stan w katalogu sesji) |
| przejście w tło po 3 s i odbiór przez narzędzie zadań | zawsze w tle, wynik doręczany zdarzeniem |
| `output-stdout.txt`, `output-stderr.txt` w `results_dir` | pliki wyjścia w katalogu sesji (`data.stdoutPath`, `data.stderrPath`); katalog wyników zawiera wyłącznie pliki polecenia |
| `DANACO_TOOLS_PROGRAMS_ASSIGNMENT_RELOAD` (przeładowanie przydziału) | zbędne: indeks jest odświeżany po zmianie czasu modyfikacji pliku przydziału przy każdym wywołaniu |
| prompty MCP (`prompts/list`, `prompts/get`), zasoby `danaco://programs/catalog` i `danaco://programs/skill/<nazwa>`, ustawienia `PROMPTS`, `PROMPTS_MAX` | brak odpowiednika: prompty i zasoby są pojęciami protokołu MCP, których narzędzia natywne nie mają; treść skilla zwraca `ProgramsDescribe` (`section`, `query`), wykaz katalogu `ProgramsCatalog` |
| zdarzenia panelu procesów i podgląd obrazu wyniku (`RUN_PREVIEW_IMAGES`), odnośniki do plików | ścieżki plików i wyjścia są w `data` (`files`, `stdoutPath`, `stderrPath`, `resultsDir`); panel i podgląd obrazu należą do klienta okienkowego i wymagają jego obsługi pola `view`, którego rdzeń nie określa |
| narzędzie `VmCatalog` w tym samym programie MCP | narzędzie programu `vm` |

## Pomiar względem MCP

Wartości MCP z `native/docs/benchmark.md` (mediana, scenariusze `programs-*`); wartości natywne po poprawkach z pomiaru w procesie (9 wywołań po 2 rozgrzewających, katalog rzeczywisty).

| Narzędzie | MCP czas (ms) | MCP znaki | Natywnie przed (ms, znaki) | Natywnie po (ms, znaki) |
|---|---|---|---|---|
| `ProgramsRun` (`git --version`) | 60,48 | 304 | 21,36; 161 | 18,46; 44 |
| `SearchPrograms` | 66,39 | 6617 | 1,47; 1138 | 1,30; 1138 |
| `ProgramsDescribe` | 21,77 | 2802 | 0,81; 1140 | 0,70; 1140 |
| `ProgramsCatalog` z kategorią | 25,43 | 5356 | 0,36; 573 | 0,37; 573 |

Żadne narzędzie programu nie jest wolniejsze od MCP ani nie zwraca więcej znaków; narzędzia kategorii mają w `benchmark.md` przyspieszenie od 19 do 37 razy.

## Wymagania Operatora

| Wymaganie | Realizacja |
|---|---|
| zawsze w tle, bez oczekiwania | wyłącznie `Executor.submit`; brak parametru oczekiwania; polecenia czekające odrzuca `rejectWaitingCommand`; `ProgramsRun` należy do puli `programs`, więc kolejka zadań ciężkich nie wstrzymuje innych narzędzi |
| samoczynne doręczenie, timer | zdarzenia rdzenia; postęp `ProgramsRun` przez `context.emit`; `notify` ogranicza zdarzenie wyniku przez `context.delivery` bez drogi oczekiwania |
| sterowanie Operatora | limity `DANACO_TOOLS_PROGRAMS_RUN_MAX_MEM_MB`, `…_RUN_MAX_CPU_S`, `…_RUN_NICE`, kolejka `…_RUN_PARALLEL`, kontrola kart `…_CARD_GATE`, limit puli `DANACO_CODE_CLI_TOOLS_CORE_WORK_POOL_LIMIT_PROGRAMS` |
| tani wynik | jeden wiersz na pozycję, karta skrócona na początku wyniku, limit 1000 znaków rdzenia, pełny wynik w `$DANACO_SESSION/native/results/` |
| zmiana i usuwanie treści | `ProgramsRun`: migawka celów poza `$OUTPUT_DIR` (Undo), poprzednia zawartość `results_dir` do kosza sesji |
| nagłówek i licencja | każdy plik `.ts` z nagłówkiem; `LICENSE` wymienia wszystkie narzędzia |

## Moduły

| Moduł | Rola |
|---|---|
| `settings.ts` | ustawienia programu ze środowiska |
| `assignment.ts` | przydział programów profilu |
| `catalog.ts` | indeks katalogu w pamięci procesu, wyszukiwanie i ranking |
| `access.ts` | dostęp do katalogu w wywołaniu, kopia katalogu w trybie zdalnym |
| `cards.ts` | karta skrócona, sekcje skilla, stan odczytu kart w sesji |
| `listing.ts` | wiersze wykazów kategorii, podkategorii i programów |
| `search.ts`, `browse.ts`, `describe.ts`, `run.ts` | definicje narzędzi |
| `precheck.ts` | kontrole przed uruchomieniem: przydział, pliki, karty, cele poza katalogiem wyników |
| `limits.ts` | limity zasobów uruchomienia i limity Operatora |
| `stage.ts` | katalog roboczy, wykonanie, przeniesienie wyników |
| `queue.ts` | kolejka zadań ciężkich |
| `api.ts` | usługa `programs` dla innych programów |
| `data/categories.json` | tabela nazw narzędzi kategorii (`danaco` na `ProgramsOwn`) |
| `data/subcategories.json` | podkategorie katalogu; kopia pliku programu MCP, zgodność pilnuje `tests/data.test.ts` |

## Ograniczenia

- Narzędzia kategorii są eksportowane statycznie z `data/categories.json`, aby `LICENSE`, ten plik i kontrola nazw były stałe. Kategoria rejestru spoza tabeli nie ma własnego narzędzia, ale jest w pełni dostępna przez `ProgramsCatalog` i `SearchPrograms` z `category` (test w `tests/data.test.ts`); narzędzie dla niej powstaje po dopisaniu wiersza tabeli albo przez `categoryTools(tabela)`.
- `max_cpu_s` ogranicza czas CPU każdego procesu polecenia osobno (`ulimit -t`), a `max_mem_mb` pamięć wirtualną procesu (`ulimit -v`); nie są to limity sumy procesów.
- Po zatrzymaniu zadania w trybie zdalnym polecenie na serwerze jest kończone, ale wyniki częściowe i katalog roboczy zostają na serwerze (rdzeń nie uruchamia procesów zatrzymanego zadania); wynik podaje ścieżkę katalogu.
- Strażnica poleceń czekających i niszczących działa na wzorcach tekstu; pełna ochrona należy do rdzenia i programu `safety`.

## Testy

`cd native && bun test programs` (katalog sesji i katalog próbny w `$TMPDIR`), pokrycie: `bun test programs --coverage`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
