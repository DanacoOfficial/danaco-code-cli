<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/agents/orchestration/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Program Agents — orkiestracja

| | |
|---|---|
| **Klucz programu** | `agents` |
| **Katalog** | `native/agents/orchestration` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/agents/orchestration/LICENSE` |
| **Rola** | drzewo workflow agentów w tle oraz bariera na zbiorze agentów |
| **Obszar sesji** | `$DANACO_SESSION/native/agents/workflow/` (stan workflow), `$DANACO_SESSION/native/agents/wait/` (bariery) |
| **Opis narzędzi** | `native/agents/orchestration/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `AgentWorkflow` | brak odpowiednika (nowe); uzupełnia `AgentStart` (`danaco_agent_start`) | `run`, `plan`, `resume`, `status`, `list`, `stop` | `LICENSE` | zbudowane |
| `AgentWait` | brak odpowiednika (nowe); zastępuje parametr `wait_s` narzędzi `AgentResult` i `AgentList` | `register`, `status`, `list`, `cancel` | `LICENSE` | zbudowane |

## Polecenia narzędzia `AgentWorkflow`

Parametr wyboru: `action`; polecenie domyślne: `run`.

| Polecenie | Skutek | Parametry |
|---|---|---|
| `run` | uruchamia drzewo (wachlarz, potok, panel sędziów); zadanie w tle trwa do końca drzewa | `tree` albo `shape` z `tasks`, `defaults`, `name`, `input`, `max_parallel`, `budget_usd`, `handoff_chars` |
| `plan` | waliduje drzewo i pokazuje plan bez uruchamiania agentów | `tree` albo `shape` z `tasks`, `defaults`, `max_parallel`, `budget_usd` |
| `resume` | wznawia od węzłów niezakończonych, podłącza agentów nadal działających | `workflow_id` (wymagany), `rerun`, `max_parallel`, `budget_usd` |
| `status` | zapisany stan drzewa albo wynik jednego węzła | `workflow_id` (wymagany), `node` |
| `list` | wykaz workflow sesji | — |
| `stop` | zatrzymuje workflow i jego agentów | `workflow_id` (wymagany), `reason` |

## Polecenia narzędzia `AgentWait`

Parametr wyboru: `action`; polecenie domyślne: `register`.

| Polecenie | Skutek | Parametry |
|---|---|---|
| `register` | rejestruje warunek (wszyscy, dowolny, N z M, termin) i kończy wywołanie od razu | `agents`, `mode`, `count`, `success_only`, `deadline_s`, `label` |
| `status` | bieżący stan bariery i agentów | `barrier_id` (wymagany) |
| `list` | wykaz barier | `all` |
| `cancel` | anuluje barierę bez zdarzenia | `barrier_id` (wymagany) |

## Zastosowanie wymagań wspólnych

- Zawsze w tle: oba narzędzia działają wyłącznie przez `Executor.submit`. `AgentWait` w całości oraz polecenia `status`, `list`, `plan` i `stop` narzędzia `AgentWorkflow` są sterujące (`control`): startują od razu, poza kolejką i limitami, także gdy trwa długi `run`. Polecenia `run` i `resume` należą do puli równoległości `agent` rdzenia (limit `DANACO_CODE_CLI_TOOLS_CORE_WORK_POOL_LIMIT_AGENT`, domyślnie 16) i nie zajmują limitu wspólnego `WORK_PARALLEL`.
- Brak oczekiwania: `AgentWait register` kończy się przed zakończeniem agentów; rozstrzygnięcie warunku daje jedno zdarzenie `notice` (`context.notify`, temat `barrier`) pod identyfikatorem wywołania rejestrującego, bez dodatkowego zadania `work-N` i bez usługi `executor`. Żadne polecenie nie ma parametru czekania. Stan agentów pochodzi z subskrypcji usługi `agents`, bez pętli odpytującej.
- Samoczynne doręczenie i timer: wynik `AgentWorkflow run` i `resume` doręcza rdzeń po zakończeniu drzewa; postęp trafia do zdarzeń `status` przez `context.emit`.
- Tani wynik: pierwszy wiersz niesie stan i liczniki, po nim niepowodzenia; narzędzia nie ucinają wyniku i nie dopisują wskazań pliku.
- Zapis wyłącznie w katalogu sesji przez `context.session.write`.

## Ulepszenia względem MCP

MCP nie ma odpowiedników; punktem odniesienia jest ręczne prowadzenie wielu wywołań `AgentStart`, `AgentResult` z `wait_s` i `AgentList`.

| Ulepszenie | Korzyść | Test |
|---|---|---|
| jedno wywołanie zamiast serii startów i odczytów; jedno zdarzenie z rozliczeniem drzewa | mniej wywołań i znaków w kontekście | `wachlarz z listy zadań wraca od razu, a wynik doręcza rdzeń` |
| limit równoległości i budżet łączny z podziałem wolnej kwoty | koszt pod kontrolą Operatora | `limit równoległości z wywołania i limit Operatora`, `budżet łączny dzieli kwotę i pomija węzły po wyczerpaniu` |
| panel sędziów z kworum i wczesnym zatrzymaniem zbędnych sędziów | werdykt bez ręcznego liczenia głosów, mniejszy koszt | `panel sędziów zatwierdza kworum i zatrzymuje zbędnych sędziów` |
| wznowienie od węzłów niezakończonych i ponowne wykonanie wskazanych | brak powtórnej pracy po przerwaniu | `polecenie stop zatrzymuje agentów, a resume kończy pozostałe węzły`, `rerun wykonuje ponownie wskazany węzeł i dolicza koszt poprzedniego przebiegu` |
| walidacja całego drzewa z kolizją zakresów zapisu agentów równoległych | błąd przed wydaniem budżetu | `niepoprawne drzewo zwraca wszystkie naruszenia naraz` |
| bariera zamiast `wait_s`: warunek, termin, `success_only`, jedno zdarzenie | agent nie wstrzymuje pracy i nie odpytuje | `rejestracja kończy się przed zakończeniem agentów, a spełnienie daje jedno zdarzenie` |
| bariery trwałe w sesji | zdarzenie nadchodzi także po ponownym uruchomieniu procesu | `bariera zapisana w sesji jest uzbrajana ponownie po ponownym uruchomieniu procesu` |
| bariery rozdzielone między sesjami jednego procesu, jedno uzbrojenie na barierę | brak zdarzeń obcej sesji i zdarzeń podwójnych | `bariery dwóch sesji w jednym procesie są rozdzielone`, `kolejne polecenia nie uzbrajają tej samej bariery ponownie, gdy usługa agentów powstaje dla każdego wywołania` |
| polecenia sterujące poza kolejką, przebiegi w puli `agent` | stan i zatrzymanie dostępne przy zajętych limitach | `status, list, plan i stop są sterujące, a run i resume należą do puli agentów` |

Pomiar szybkości względem MCP nie dotyczy tych narzędzi: MCP nie ma narzędzia do porównania.

## Ograniczenia

- Kontrolery przebiegów i uzbrojone bariery żyją w pamięci procesu. Po ponownym uruchomieniu workflow zapisany jako `running` ma stan `interrupted` i wymaga `resume` albo `stop`; bariery czynne uzbraja ponownie pierwsze polecenie `AgentWait`, a zdarzenie niesie wtedy identyfikator tego polecenia.
- Przy zamknięciu sesji bez końca procesu integrator wywołuje `disarmSession(katalogSesji)` z `barrier.ts`, aby zwolnić subskrypcje i terminy barier tej sesji.
- Typ `AgentsPort` jest zadeklarowany także w `native/tasks/dispatch/ports.ts` (programy nie importują się wzajemnie); zmiana interfejsu wymaga zmiany w obu plikach.

## Usługi wymagane od integratora

| Usługa | Typ (`ports.ts`) | Korzysta |
|---|---|---|
| `agents` | `AgentsPort` | `AgentWorkflow`, `AgentWait` |

Usługa `executor` nie jest już potrzebna; typ `ExecutorPort` pozostał w `ports.ts` wyłącznie dla zgodności eksportów.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
