---
name: agent-wait
description: "Bariera na zbiorze agentów w tle: rejestracja kończy się od razu, a po spełnieniu warunku (wszyscy zakończyli, dowolny zakończył, zakończyło N z M, opcjonalnie tylko z powodzeniem) albo po upływie terminu przychodzi jedno zdarzenie ze stanem agentów. Używaj, gdy pada „daj znać, gdy wszyscy agenci skończą”, „kontynuuj po pierwszym wyniku”, „wystarczą dwa wyniki z trzech”, „poczekaj na agentów najwyżej kwadrans”."
license: "Plik LICENSE pluginu agent"
metadata:
  tool: AgentWait
  plugin: agent
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/agent/tools/AgentWait/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# AgentWait — bariera na agentach w tle

## Do czego służy

`AgentWait` rejestruje barierę na zbiorze agentów w tle i kończy wywołanie od razu wierszem stanu `wait-N waiting (warunek): zakończeni/wszyscy`. Po rozstrzygnięciu warunku przychodzi dokładnie jedno zdarzenie `notice` z tematem `barrier`, przypisane do wywołania rejestrującego, z wierszem stanu bariery i wierszem na każdego agenta (`#N stan koszt — pierwszy wiersz wyniku`). Narzędzie nie czeka i nie odpytuje; polecenia `status`, `list` i `cancel` czytają albo zamykają zapisane bariery.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| jedno zdarzenie po zakończeniu wszystkich wskazanych agentów | `AgentWait` (tryb domyślny `all`) |
| kontynuacja po pierwszym zakończonym agencie | `AgentWait` z `mode: "any"` |
| kontynuacja po N wynikach z M | `AgentWait` z `mode: "count"` i `count` |
| górna granica czasu na wyniki agentów | `AgentWait` z `deadline_s` |
| wynik jednego agenta | nic: raport tury przychodzi sam jako wynik `AgentStart` albo `AgentSend` |
| agenci jednego drzewa z jednym rozliczeniem | `AgentWorkflow` |
| bieżący stan agentów bez rejestrowania zdarzenia | `AgentList` |
| pełny wynik agenta po zdarzeniu bariery | `AgentResult` |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `register`).

| Polecenie | Skutek | Parametry |
|---|---|---|
| `register` | rejestruje barierę i kończy wywołanie | `agents`, `mode`, `count`, `success_only`, `deadline_s`, `label` |
| `status` | bieżący stan bariery i jej agentów | `barrier_id` (wymagany) |
| `list` | wykaz barier czynnych albo wszystkich | `all` |
| `cancel` | anuluje barierę; zdarzenie nie nadejdzie | `barrier_id` (wymagany) |

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | `register`, `status`, `list`, `cancel` | nie | Polecenie. Domyślnie `register`. |
| `agents` | array<integer> | nie | Numery agentów objętych barierą, od 1 do 64. Domyślnie wszyscy agenci sesji pracujący w chwili rejestracji. |
| `mode` | `all`, `any`, `count` | nie | Warunek: wszyscy zakończyli, dowolny zakończył, zakończyło co najmniej `count`. Domyślnie `all`. |
| `count` | integer 1–64 | dla `mode: "count"` | Wymagana liczba zakończonych agentów; nie większa niż liczba agentów bariery. Dozwolony wyłącznie z `mode: "count"`. |
| `success_only` | boolean | nie | Liczy wyłącznie agentów zakończonych powodzeniem. Domyślnie `false`. |
| `deadline_s` | number 1–86400 | nie | Termin w sekundach, po którym bariera zamyka się stanem `expired`. Domyślnie termin Operatora, a bez niego brak terminu. |
| `label` | string | nie | Etykieta w zdarzeniu i wykazie, do 80 znaków. Domyślnie brak. |
| `barrier_id` | string `wait-N` | dla `status`, `cancel` | Identyfikator bariery z wyniku rejestracji albo z `list`. |
| `all` | boolean | nie | Polecenie `list` obejmuje także bariery rozstrzygnięte i anulowane. Domyślnie `false`. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Stany bariery: `waiting` (czeka), `met` (warunek spełniony), `expired` (upłynął termin), `unreachable` (przy `success_only` warunek nie może się już spełnić), `cancelled` (anulowana). Stany agenta w wierszach bariery: `running`, `done`, `error`, `stopped`. Bez `success_only` agent liczy się jako zakończony w każdym stanie innym niż `running`, także `stopped` i `error`.

Zdarzenie bariery ma w danych strukturalnych pola `barrier_id`, `state` i `agents`.

## Przykłady

Wyniki pochodzą z próby z dwoma pracującymi agentami `#2` i `#3` oraz zakończonym `#1`. Bariera na wszystkich pracujących agentach sesji, rozstrzygana pierwszym wynikiem:

```json
{ "mode": "any", "label": "pierwszy wynik" }
```

```text
wait-1 waiting (any): 0/2 zakończonych, pierwszy wynik; jedno zdarzenie nadejdzie samoczynnie po rozstrzygnięciu warunku
```

Zdarzenie `notice` (temat `barrier`) doręczone po zakończeniu pierwszego agenta:

```text
wait-1 met (any): 1/2 zakończonych, po 50 ms, pierwszy wynik
#2 stopped — Wynik częściowy, ostatnie kroki:
#3 running
```

Bariera na wskazanych agentach z terminem 10 minut:

```json
{ "agents": [2, 3], "deadline_s": 600 }
```

```text
wait-2 waiting (all): 0/2 zakończonych, termin za 10 min 0 s; jedno zdarzenie nadejdzie samoczynnie po rozstrzygnięciu warunku
```

Stan bariery i jej agentów:

```json
{ "action": "status", "barrier_id": "wait-1" }
```

```text
wait-1 waiting (any): 0/2 zakończonych, pierwszy wynik
#2 running
#3 running
```

Dwa udane wyniki z trzech, gdy udany jest tylko jeden agent; warunek jest rozstrzygnięty już przy rejestracji:

```json
{ "agents": [1, 2, 3], "mode": "count", "count": 2, "success_only": true, "deadline_s": 900, "label": "przegląd" }
```

```text
wait-3 unreachable (2 z 3, tylko udane): 3/3 zakończonych, po 0 ms, przegląd
#1 done 0.25 USD — PODSUMOWANIE: Katalog src zawiera 1 plik źródłowy, brak plików testów.
#2 stopped — Wynik częściowy, ostatnie kroki:
#3 stopped — Wynik częściowy, ostatnie kroki:
warunek rozstrzygnięty przy rejestracji; osobne zdarzenie nie nadejdzie
```

Anulowanie i wykaz wszystkich barier:

```json
{ "action": "cancel", "barrier_id": "wait-2" }
```

```text
wait-2 cancelled: zdarzenie nie nadejdzie
```

```json
{ "action": "list", "all": true }
```

```text
wait-1 met (any): 2/2 zakończonych, po 50 ms, pierwszy wynik
wait-2 cancelled (all): 2/2 zakończonych, po 2 ms
wait-3 unreachable (2 z 3, tylko udane): 3/3 zakończonych, po 0 ms, przegląd
wait-4 met (any): 2/2 zakończonych, po 0 ms, gotowy
```

## Zasady działania

- Każde polecenie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Rejestracja kończy się od razu; rozstrzygnięcie bariery przychodzi następnie osobnym zdarzeniem `notice` z identyfikatorem wywołania rejestrującego. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana przez `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, a stan bariery w `$DANACO_SESSION/native/agents/wait/wait-N.json`.
- Bariera daje dokładnie jedno zdarzenie. Warunek spełniony już przy rejestracji jest zwracany w jej wyniku i nie daje drugiego zdarzenia.
- Po zarejestrowaniu bariery należy zakończyć turę albo wykonywać inną pracę; zdarzenie nadejdzie samo.
- Bariery czynne zapisane w sesji są uzbrajane ponownie przy pierwszym wywołaniu narzędzia po ponownym uruchomieniu procesu.
- Liczba czynnych barier ma limit Operatora (32).

## Pułapki i typowe błędy

- `ERR no_agents: W sesji nie działa żaden agent w tle.` — rejestracja bez `agents`, gdy nikt nie pracuje; wskaż numery w `agents`.
- `ERR not_found: Brak agentów: #99.` — numer spoza sesji; `not_found` zwraca też nieznany `barrier_id`.
- `ERR invalid_argument: Parametr count wymaga mode=count.`
- `ERR invalid_argument: Warunek count wymaga parametru count.`
- `ERR invalid_argument: Parametr count (3) przekracza liczbę agentów (2).`
- `ERR invalid_argument: barrier_id: wymagane` — `status` i `cancel` bez identyfikatora.
- `ERR limit` — liczba czynnych barier osiągnęła limit Operatora; `cancel` zwalnia barierę.
- Domyślny zbiór agentów obejmuje wyłącznie pracujących w chwili rejestracji; agent uruchomiony po rejestracji do bariery nie należy.
- Agent zatrzymany albo zakończony błędem spełnia warunek tak samo jak udany. Gdy liczą się tylko wyniki udane, ustaw `success_only: true`.
- Bariera `unreachable` oznacza, że wymaganej liczby udanych wyników już nie będzie; polecenie `status` zwraca ją jako błąd.
- `cancel` bariery już rozstrzygniętej niczego nie zmienia i zwraca `wait-N stan: bariera już rozstrzygnięta`.
- Zdarzenie bariery zawiera tylko pierwszy wiersz wyniku każdego agenta; pełny wynik podaje `AgentResult`.

## Narzędzia powiązane

- `AgentStart` — uruchamia agentów, których numery obejmuje bariera; raport każdej tury nadal przychodzi osobno.
- `AgentList` — bieżący stan agentów bez rejestrowania zdarzenia oraz numery do parametru `agents`.
- `AgentWorkflow` — agenci jednego drzewa z własnym rozliczeniem; bariera jest potrzebna dla agentów uruchomionych osobno.
- `AgentResult` — pełny wynik agenta wymienionego w zdarzeniu bariery.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
