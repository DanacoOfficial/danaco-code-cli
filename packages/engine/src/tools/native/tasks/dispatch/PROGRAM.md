<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/tasks/dispatch/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->
# Program Tasks — przekazywanie zadań

| | |
|---|---|
| **Klucz programu** | `tasks` |
| **Katalog** | `native/tasks/dispatch` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/tasks/dispatch/LICENSE` |
| **Rola** | przekazanie gotowych zadań sesji agentom w tle z zakresem zapisu i budżetem |
| **Obszar sesji** | `$DANACO_SESSION/native/tasks/dispatch/` (plany i rozliczenia przekazań) |
| **Opis narzędzia** | `native/tasks/dispatch/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `TaskDispatch` | brak odpowiednika (nowe); łączy `TaskList` (`danaco_task_list`, filtr `ready`) z `AgentStart` (`danaco_agent_start`) | `plan`, `run`, `resume`, `status`, `list`, `stop` | `LICENSE` | zbudowane |

## Polecenia narzędzia `TaskDispatch`

Parametr wyboru: `action`; polecenie domyślne: `plan` (bez skutków ubocznych).

| Polecenie | Skutek | Parametry |
|---|---|---|
| `plan` | podgląd: zadania wybrane z zakresem i budżetem, zadania odroczone z powodem; zapisuje plan `dispatch-N` | parametry wyboru (tabela w `README.md`) |
| `run` | przekazuje zadania agentom; zadanie w tle trwa do końca tur agentów; pula `agent` | parametry wyboru albo `plan_id` |
| `resume` | wznawia przekazanie przerwane końcem procesu (stan `interrupted`); pula `agent` | `dispatch_id` (wymagany) |
| `status` | stan przekazania albo wykaz przekazań sesji; sterujące | `dispatch_id` |
| `list` | wykaz przekazań sesji; sterujące | — |
| `stop` | zatrzymuje agentów przekazania i zwalnia ich zadania; sterujące | `dispatch_id` (wymagany) |

## Zastosowanie wymagań wspólnych

- Zawsze w tle: wyłącznie `Executor.submit`; `run` zwraca potwierdzenie od razu, a rozliczenie doręcza rdzeń.
- Brak oczekiwania: brak parametru czekania; koniec tury agenta zgłasza subskrypcja usługi `agents`.
- Timer i postęp: notatka `dispatch-1: 2/5 zakończone, działa: #7→#3` przez `context.emit`.
- Tani wynik: pierwszy wiersz niesie stan i liczniki, po nim po jednym wierszu na zadanie.
- Dwa kroki: `plan` daje identyfikator, `run` z `plan_id` wykonuje dokładnie ten plan; zmiana zbioru gotowych zadań, zakresu albo budżetu unieważnia plan (`ERR stale_plan`).
- Zgoda `context.permission` przed uruchomieniem agentów i przed wznowieniem; zapis wyłącznie w katalogu sesji.
- Sterowanie: `status`, `list` i `stop` mają znacznik `control` polecenia, więc nie stoją w kolejce za długim `run`; `run` i `resume` mają znacznik `pool: "agent"` i nie zajmują limitu wspólnego zadań.
- Odporność: błąd usługi `tasks` przy zmianie zadania nie przerywa przekazania; zamknięcie odrzucone przez listę zadań (wymóg dowodu) zostawia pozycję w stanie `review` z powodem.

## Ulepszenia względem MCP

MCP nie ma odpowiednika; punktem odniesienia jest ręczne łączenie `TaskList`, `AgentStart` i `TaskUpdate` dla każdego zadania.

| Ulepszenie | Korzyść | Test |
|---|---|---|
| jedno wywołanie zamiast trzech na zadanie; przypisanie i status ustawiane samoczynnie | mniej wywołań i znaków | `wykonanie planu wraca od razu, przypisuje zadania i doręcza rozliczenie` |
| rozłączność zakresów zapisu między zadaniami i względem pracujących agentów | brak kolizji zmian | `plan wybiera gotowe zadania według priorytetu i podaje powód każdego odroczenia` |
| budżet zadania, budżet łączny i limity Operatora | koszt pod kontrolą | `budżet zadania, budżet łączny i limity Operatora` |
| rozliczenie według deklaracji agenta (`WYNIK: WYKONANE` albo `NIEWYKONANE`) | status zadania zgodny z wynikiem, bez ręcznego czytania | `rozliczenie według deklaracji agenta i stanu tury` |
| fale: zadania odblokowane zamknięciem poprzednich przekazywane samoczynnie | graf zależności wykonany jednym wywołaniem | `kolejne fale przekazują zadania odblokowane zamknięciem poprzednich` |
| podgląd z identyfikatorem planu i unieważnieniem | potwierdzenie przed wydaniem budżetu | `plan traci ważność po zmianie zadań, a plan_id wyklucza parametry wyboru` |
| zatrzymanie zwalnia zadania (status `pending`, bez przypisania) | lista zadań spójna po przerwaniu | `polecenie stop zatrzymuje agentów i zwalnia zadania` |
| polecenia sterujące poza kolejką, `run` w puli `agent` | stan i zatrzymanie dostępne przy zajętych limitach | `polecenia status, list i stop są sterujące, a run należy do puli agentów` |
| wznowienie po końcu procesu | przekazanie przerwane nie wymaga ręcznego rozliczania | `polecenie resume rozlicza agentów przerwanego przekazania i prowadzi dalsze fale` |
| błąd listy zadań nie przerywa przekazania; wymóg dowodu przy zamknięciu zachowany | rozliczenie kompletne mimo błędu jednej pozycji | `błąd listy zadań nie przerywa przekazania, a odrzucone zamknięcie zostawia zadanie do przeglądu` |
| identyfikator zapisany przed pierwszym oddaniem sterowania; plan wykonywany raz | brak podwójnego przekazania przy wywołaniach równoległych | `równoległe wykonania dostają różne identyfikatory, a plan wykonuje się raz` |

Pomiar szybkości względem MCP nie dotyczy tego narzędzia: MCP nie ma narzędzia do porównania.

## Usługi wymagane od integratora

| Usługa | Typ (`ports.ts`) | Korzysta |
|---|---|---|
| `tasks` | `TasksPort` | `TaskDispatch` |
| `agents` | `AgentsPort` | `TaskDispatch` |

`TasksPort.update` przyjmuje jeden argument `{ taskId, status, owner, note }` — ten sam kształt, którego używa program `agents`. Typ `AgentsPort` jest zadeklarowany także w `native/agents/orchestration/ports.ts`: programy importują wyłącznie `native/core` i `native/safety`, więc deklaracja nie może być wspólna; zmiana interfejsu wymaga zmiany w obu plikach. <!-- nazwy-ok -->

## Ograniczenia

- Kontrolery zatrzymania żyją w pamięci procesu. Po końcu procesu przekazanie ma stan `interrupted`; wznawia je `resume`, zamyka `stop`. Wznowienie zakłada, że usługa `agents` zna agentów sprzed przerwania; agent nieznany usłudze daje pozycję `blocked`.
- `stop` wywołane w innym procesie sesji niż prowadzący przekazanie zatrzymuje agentów i zwalnia zadania bezpośrednio; proces prowadzący rozlicza wtedy pozycje według stanu agentów.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
