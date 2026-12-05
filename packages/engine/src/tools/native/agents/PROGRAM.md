<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/agents/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Program Agents

| | |
|---|---|
| **Klucz programu** | `agents` |
| **Katalog** | `native/agents` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/agents/LICENSE` |
| **Rola** | agenci w tle: osobne procesy Danaco Code CLI prowadzone turami w zadaniach `work-N` |
| **Obszar sesji** | `$DANACO_SESSION/native/agents/` (wpisy, wyniki, kroki, wiadomości, worktree agentów) |
| **Podkatalogi programu** | `native/agents/orchestration` (`AgentWorkflow`, `AgentWait`), `native/agents/review` (`AgentHandback`, `AgentReview`, `AgentMerge`), `native/agents/debug` (`AgentDebug`) — manifesty szczegółowe i pliki licencji w tych katalogach |
| **Opis interfejsu** | `native/agents/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `AgentStart` | `AgentStart` (`danaco_agent_start`) | — | `LICENSE` | zbudowane |
| `AgentResult` | `AgentResult` (`danaco_agent_result`) | — | `LICENSE` | zbudowane |
| `AgentSend` | `AgentSend` (`danaco_agent_send`) | — | `LICENSE` | zbudowane |
| `AgentStop` | `AgentStop` (`danaco_agent_stop`) | — | `LICENSE` | zbudowane |
| `AgentList` | `AgentList` (`danaco_agent_list`) | — | `LICENSE` | zbudowane |
| `AgentWorkflow` | brak odpowiednika (nowe); uzupełnia `AgentStart` | `run`, `plan`, `resume`, `status`, `list`, `stop` | `orchestration/LICENSE` | zbudowane |
| `AgentWait` | brak odpowiednika (nowe); zastępuje parametr `wait_s` narzędzi `AgentResult` i `AgentList` | `register`, `status`, `list`, `cancel` | `orchestration/LICENSE` | zbudowane |
| `AgentHandback` | brak odpowiednika (nowe); zastępuje skracany tekst `AgentResult` | `submit`, `expect`, `read`, `schema`, `list` | `review/LICENSE` | zbudowane |
| `AgentReview` | brak odpowiednika (nowe); uzupełnia `AgentStart` typu `weryfikator` | `start`, `combine`, `show`, `list` | `review/LICENSE` | zbudowane |
| `AgentMerge` | brak odpowiednika (nowe); uzupełnia `AgentStart` z `worktree` | `preview`, `apply`, `diff` | `review/LICENSE` | zbudowane |
| `AgentDebug` | brak odpowiednika (nowe; nazwa nadana przez Operatora) | `start`, `status`, `coverage`, `findings`, `stop`, `list` | `debug/LICENSE` | zbudowane |

Tabela obejmuje cały program. Polecenia i parametry narzędzi podkatalogów opisują manifesty szczegółowe `orchestration/PROGRAM.md`, `review/PROGRAM.md` i `debug/PROGRAM.md`.

## Interfejsy między programami

Łączy je `native/index.ts` (adaptery w `native/services.ts`).

| Interfejs | Kierunek | Zakres |
|---|---|---|
| `agents` | udostępniany (`agentsService` z `api.ts`: `list`, `get`, `cost`, `start`, `stop`, `result`, `workspace`, `subscribe`) | `start`, `get`, `list`, `stop`, `subscribe` dla `AgentWorkflow`, `AgentWait` i `TaskDispatch`; `describe` i `run` dla `AgentReview` i `AgentMerge`; `describe` przypisania dla `TaskGet`; `list` dla `Status` |
| `tasks` | pobierany | przypisanie zadań agentowi (`AgentStart` z `tasks`) |
| `git` | pobierany | punkt kontrolny zmian przy `AgentStop` |

Agent uruchomiony przez interfejs `agents` pracuje w zadaniu narzędzia wywołującego i ma własny sygnał zatrzymania: `AgentStop` kończy samą turę agenta, a nie całe zadanie `AgentWorkflow` albo `TaskDispatch`. `AgentStart` z `result_schema` rejestruje schemat dla `AgentHandback` i ustawia procesowi agenta zmienną `DANACO_CODE_CLI_TOOLS_AGENTS_NUMBER`; wynik przyjęty przez `AgentHandback` ma pierwszeństwo przed wynikiem odczytanym z tekstu tury.

Zmiany stanu agentów rozgłasza sam program: `agentsService.subscribe(context, odbiorca)` zgłasza każdy zapis wpisu agenta sesji tego kontekstu (`changes.ts`, klucz to obszar programu w katalogu sesji). Kilka sesji prowadzonych w jednym procesie nie dzieli odbiorców.

Pięć narzędzi katalogu głównego ma po jednej operacji, więc nie ma parametru `action`.

## Kolejka i pule równoległości

| Wywołanie | Znacznik rdzenia | Skutek |
|---|---|---|
| `AgentStart`, `AgentSend`, `AgentWorkflow run` i `resume`, `AgentReview start` | `pool: "agent"` (stała `AGENT_POOL` z `index.ts`) | zadania prowadzące tury agentów mają własny limit `DANACO_CODE_CLI_TOOLS_CORE_WORK_POOL_LIMIT_AGENT` (domyślnie 16) i nie zajmują limitu wspólnego `WORK_PARALLEL` pozostałych narzędzi |
| `AgentStop`, `AgentResult`, `AgentList`, `AgentWait`, `AgentWorkflow status`, `list`, `plan`, `stop`, `AgentReview show`, `list` | `control: true` | start od razu, poza kolejką i limitami |
| pozostałe (`AgentHandback`, `AgentMerge`, `AgentReview combine`) | brak | limit wspólny |

## Parametry

| Narzędzie | Parametry zgodne z MCP | Parametry dodane | Parametry usunięte |
|---|---|---|---|
| `AgentStart` | `task` (wymagany), `description`, `type`, `notify`, `role`, `model`, `effort`, `directory`, `max_turns`, `budget_usd`, `write_scope`, `worktree` | `result_schema`, `tasks` | — |
| `AgentResult` | `number`, `full` | `work_id`, `section`, `diff` | `wait_s` (zakaz oczekiwania) |
| `AgentSend` | `number`, `text` (wymagany) | `numbers`, `work_id`, `interrupt` | — |
| `AgentStop` | `number` | `numbers`, `work_id`, `all` | — |
| `AgentList` | `state` | — | `wait_s` (zakaz oczekiwania) |

Wspólny limit znaków wyniku: `max_chars` (dodaje rdzeń, domyślnie 1000).

## Zgodność z MCP: zachowania i uzasadnienia różnic

| Zachowanie MCP | Stan natywny |
|---|---|
| `notify` (`none`, `finish`, `error`) | zachowane: wyciszenie zdarzenia `result` przez `context.delivery` (`finish` odpowiada `all`, `error`, `none`); wartość domyślna z `DANACO_TOOLS_AGENTS_NOTIFY`; wynik zawsze zostaje w pliku sesji i w `AgentResult`, żadna droga oczekiwania nie powstaje |
| wartości domyślne roli (`model`, `effort`, `max_turns`, `budget_usd`, `write_scope`, typ, worktree) | zachowane: wbudowane typ i worktree roli; pozostałe pola Operator ustawia zmienną `DANACO_TOOLS_AGENTS_ROLE_<ROLA>` z obiektem JSON; parametr wywołania ma pierwszeństwo, a `0` w `max_turns` i `budget_usd` oznacza wartość roli |
| `wait_s` w `AgentResult` i `AgentList` | brak z wymagania Operatora (zakaz oczekiwania); zastępuje go bariera `AgentWait` z jednym zdarzeniem |
| zdarzenie `[danaco-agent] #N` i odczyt przez `AgentResult` | zastąpione zdarzeniem `result` zadania `AgentStart` albo `AgentSend` z raportem tury |
| wiadomość dla pracującego agenta „przy najbliższym kroku” | wiadomość bez `interrupt` jest turą w kolejce po bieżącej turze, z `interrupt` przerywa bieżący krok. Code CLI traktuje wiersz użytkownika wejścia strumieniowego tak samo: jako turę w kolejce za bieżącą, a przerwanie daje wyłącznie priorytet `now` (`danaco-code/src/service/runner.ts`, funkcja `schedule`), więc wejście strumieniowe rdzenia (`SpawnRequest.onStart`) nie zmieniłoby chwili doręczenia; tura pozostaje osobnym procesem z `--resume`, co zachowuje rozliczenie wyniku w zadaniu `AgentSend` |
| limit 1000 agentów na serwerze | `TOTAL_LIMIT` liczy agentów sesji, bo magazyn leży w katalogu sesji; limit serwera wymagałby stanu poza katalogiem sesji, czego zabrania wymaganie zapisu wyłącznie w `DANACO_SESSION` |
| twarde ograniczenie zapisu do `write_scope` | proces agenta dostaje `DANACO_WRITE_SCOPE` (lista JSON) czytane przez hook Code CLI (`danaco-code/src/hooks/danaco/work-mode/team.ts`, `writeScopeFromEnv`) oraz `DANACO_SUBAGENT_NUMBER`; egzekwowanie należy do Code CLI |
| flagi `--effort`, `--max-turns`, `--max-budget-usd` | przekazywane domyślnie (`--max-budget-usd` z kwotą pozostałą do budżetu agenta i sesji); każdą flagę Operator wyłącza pustą wartością zmiennej `CLI_*_FLAG` |

## Ograniczenia wymagające Code CLI albo decyzji Operatora

- Przebieg z prawdziwym programem `danaco-code` nie był uruchamiany (koszt modelu); testy używają mocka `tests/fixtures/fake-cli.ts`. Nazwy flag i zmiennych zostały porównane ze źródłem Code CLI (`src/service/cli-args.ts`) i serwerem MCP.
- Typ agenta (`rozpoznanie`, `weryfikator`, `planowanie` bez zmian plików) jest przekazywany treścią zadania i zmienną `DANACO_CODE_CLI_AGENT_TYPE`; twarde ograniczenie wymaga obsługi po stronie Code CLI.
- Rdzeń nie przekazuje procesom zmiennych z poświadczeniami; potrzebną zmienną Operator wymienia w `DANACO_TOOLS_AGENTS_PASS_ENV`.
- Agent pracujący pod innym żywym procesem Code CLI tej samej sesji odrzuca `AgentSend` kodem `busy` (kolejka tur działa w obrębie procesu); `AgentStop` kończy wtedy grupę procesu tury sygnałem.
- `AgentHandback` zakłada, że proces agenta ma ten sam `DANACO_SESSION` co sesja zlecająca (rdzeń przekazuje procesowi środowisko sesji); potwierdzenie wymaga przebiegu z prawdziwym Code CLI.
- Pole `owner` interfejsu `TasksService` zachowuje nazwę parametru MCP `TaskUpdate`; zmiana nazwy zależy od programu `tasks` i decyzji Operatora. <!-- nazwy-ok -->

## Zastosowanie wymagań wspólnych

| Wymaganie | Realizacja |
|---|---|
| zawsze w tle | narzędzia działają wyłącznie przez `Executor.submit`; potwierdzenie `work-N` wraca natychmiast |
| brak oczekiwania | żaden parametr nie czeka na agenta; `wait_s` jest odrzucany przez schemat; kolejka tur agenta opiera się na obietnicach procesu, bez odpytywania; `notify` wycisza zdarzenie, ale niczego nie wstrzymuje |
| samoczynne doręczenie | tura agenta trwa w zadaniu `AgentStart` albo `AgentSend`; jej wynik jest zdarzeniem `result` tego zadania |
| timer długich zadań | zapewnia rdzeń; notą stanu jest ostatni krok agenta z numerem kroku i kosztem (`context.emit`) |
| tani wynik | raport do kilku wierszy: nagłówek, podsumowanie do 600 znaków, zmiany, testy, pytania; pełny tekst w `$DANACO_SESSION/native/agents/agent-N/result.txt` |
| zapis wyłącznie w katalogu sesji | wpisy, wyniki i worktree agentów w `$DANACO_SESSION/native/agents/`; poza nim pisze wyłącznie sam agent w swoim katalogu roboczym |

## Moduły

| Moduł | Rola |
|---|---|
| `start.ts`, `result.ts`, `send.ts`, `stop.ts`, `list.ts` | definicje narzędzi |
| `turn.ts` | tura agenta: proces Code CLI, strumień zdarzeń, koszt, budżet, kolejka tur, zatrzymanie |
| `store.ts` | magazyn agentów w obszarze sesji |
| `report.ts` | sekcje wyniku, kontrola `result_schema`, raport zwięzły, treść zadania |
| `workspace.ts` | zakresy zapisu, worktree, stan zmian w repozytorium |
| `common.ts` | wskazanie agenta, usługi innych programów, wynik tury, nazwa puli równoległości |
| `changes.ts` | odbiorcy zmian wpisów agentów, osobno dla każdej sesji |
| `settings.ts` | zmienne Operatora `DANACO_CODE_CLI_TOOLS_AGENTS_*`, wartości domyślne ról |
| `api.ts` | usługa `agents` dla innych programów |

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
