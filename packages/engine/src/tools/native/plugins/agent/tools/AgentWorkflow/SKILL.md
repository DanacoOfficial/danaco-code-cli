---
name: agent-workflow
description: "Drzewo agentów w tle uruchamiane jednym wywołaniem: wachlarz równoległy, potok kroków z przekazaniem wyniku, panel sędziów z kworum, wspólny budżet i limit równoległości, plan bez uruchamiania, stan, wznowienie od węzłów niezakończonych i zatrzymanie. Używaj, gdy pada „rozdziel to na kilku agentów”, „najpierw plan, potem wykonanie, potem ocena”, „niech trzech agentów oceni wynik”, „uruchom agentów równolegle z jednym budżetem”, „wznów przepływ agentów”."
license: "Plik LICENSE pluginu agent"
metadata:
  tool: AgentWorkflow
  plugin: agent
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/agent/tools/AgentWorkflow/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


# AgentWorkflow — drzewo agentów w tle

## Do czego służy

`AgentWorkflow` uruchamia drzewo złożone z agentów w tle i rozlicza je jednym wynikiem. Węzłami są agent, wachlarz (dzieci równolegle), potok (kroki po kolei z przekazaniem wyniku) i panel sędziów (głosowanie z kworum). Zadanie `work-N` polecenia `run` trwa tyle, co drzewo; wynik ma wiersz sumy `wf-N stan: udani/wszyscy agentów, koszt, czas`, wykaz węzłów nieudanych i pominiętych, drzewo stanów z numerami agentów i kosztami oraz wynik korzenia po wierszu `wynik:`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| kilku agentów równolegle ze wspólnym budżetem i jednym rozliczeniem | `AgentWorkflow` z `shape: "fanout"` |
| kroki po kolei, każdy dostaje wynik poprzedniego | `AgentWorkflow` z `shape: "pipeline"` albo węzłem `steps` |
| głosowanie kilku agentów nad wynikiem (TAK albo NIE z kworum) | `AgentWorkflow` z węzłem `judges` |
| sprawdzenie drzewa i podziału budżetu przed uruchomieniem | `AgentWorkflow` z `action: "plan"` |
| jeden samodzielny agent | `AgentStart` |
| zdarzenie po zakończeniu agentów uruchomionych osobno | `AgentWait` |
| przegląd zmiany według listy kontrolnej z oceną 0–100 | `AgentReview` |
| rozdzielenie zadań z listy zadań sesji | `TaskDispatch` |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `run`).

| Polecenie | Skutek | Parametry |
|---|---|---|
| `run` | uruchamia drzewo | `tree` albo `shape` z `tasks`; `defaults`, `name`, `input`, `max_parallel`, `budget_usd`, `handoff_chars` |
| `plan` | sprawdza drzewo i pokazuje plan bez uruchamiania agentów | `tree` albo `shape` z `tasks`; `defaults`, `max_parallel`, `budget_usd` |
| `resume` | wznawia od węzłów niezakończonych | `workflow_id` (wymagany), `rerun`, `max_parallel`, `budget_usd` |
| `status` | zapisany stan drzewa albo wynik jednego węzła | `workflow_id` (wymagany), `node` |
| `list` | wykaz drzew sesji | — |
| `stop` | zatrzymuje drzewo i jego agentów | `workflow_id` (wymagany), `reason` |

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | `run`, `plan`, `resume`, `status`, `list`, `stop` | nie | Polecenie. Domyślnie `run`. |
| `tree` | object | nie | Drzewo węzłów (tabela niżej). Dla `run` i `plan` wymagane jest dokładnie jedno: `tree` albo `shape` z `tasks`. |
| `shape` | `fanout`, `pipeline`, `panel` | nie | Kształt drzewa składanego z listy `tasks`. Domyślnie brak. |
| `tasks` | array<string> | nie | Zadania agentów dla `shape`, od 1 do 64. Domyślnie brak. |
| `defaults` | object | nie | Pola agenta stosowane do każdego węzła agenta, który ich nie podaje; bez pola `task`. Domyślnie brak. |
| `name` | string | nie | Nazwa do wykazu, do 80 znaków. Domyślnie brak. |
| `input` | string | nie | Tekst podstawiany za `{{input}}`. Domyślnie pusty. |
| `max_parallel` | integer 1–64 | nie | Liczba agentów pracujących jednocześnie, przycinana do limitu Operatora. Domyślnie limit Operatora (4). |
| `budget_usd` | number ≥ 0 | nie | Budżet łączny drzewa. Domyślnie 0: budżet Operatora, a bez niego brak limitu. |
| `handoff_chars` | integer 200–20000 | nie | Liczba znaków wyniku węzła przekazywana następnemu agentowi. Domyślnie 2000. |
| `workflow_id` | string `wf-N` | dla `resume`, `status`, `stop` | Identyfikator drzewa z wyniku albo z `list`. |
| `rerun` | array<string> | nie | Identyfikatory węzłów zakończonych do ponownego wykonania wraz z poddrzewem, najwyżej 64. Domyślnie brak. |
| `node` | string | nie | Identyfikator węzła, którego wynik zwraca `status`. Domyślnie całe drzewo. |
| `reason` | string | nie | Powód zatrzymania do dziennika, do 200 znaków. Domyślnie „zatrzymanie workflow”. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Węzły drzewa. Pole `kind` (`agent`, `fanout`, `pipeline`, `panel`) jest opcjonalne: rodzaj wynika z pola `task`, `children`, `steps` albo `judges`. Napis w miejscu węzła oznacza agenta z tym zadaniem.

| Węzeł | Pola | Działanie |
|---|---|---|
| agent | `task` (wymagane), `id`, `description`, `type`, `role`, `model`, `effort`, `directory`, `max_turns`, `budget_usd`, `write_scope`, `worktree` | jeden agent w tle; pola jak parametry `AgentStart` |
| wachlarz | `children` (wymagane), `id`, `max_parallel`, `min_success` | dzieci równolegle; powodzenie przy co najmniej `min_success` udanych (domyślnie wszystkie) |
| potok | `steps` (wymagane), `id` | kroki po kolei; nieudany krok pomija pozostałe |
| panel | `judges` (wymagane, wyłącznie agenci), `id`, `quorum`, `early_stop` | sędziowie równolegle; każdy kończy odpowiedź wierszem `WERDYKT: TAK` albo `WERDYKT: NIE`; panel zatwierdza przy `quorum` głosów TAK (domyślnie większość) |

Identyfikator `id`: mała litera, potem małe litery, cyfry, `_` albo `-`, do 32 znaków, bez powtórzeń. Węzeł bez `id` dostaje `n1`, `n2`, … w kolejności zapisu. `early_stop` (domyślnie `true`) zatrzymuje sędziów, których głos nie zmieni już werdyktu.

Wstawki w polu `task`: `{{input}}` (parametr `input`), `{{previous}}` (wynik poprzedniego kroku potoku, przekazywany także dzieciom wachlarza i sędziom panelu), `{{node:id}}` (wynik wskazanego węzła). Wynik przekazywany dalej jest skracany do `handoff_chars` znaków ze wskazaniem pliku pełnego wyniku.

Budżet: kwota wolna to budżet drzewa minus koszt dotychczasowy i kwoty przydzielone agentom pracującym. Agent z własnym `budget_usd` dostaje najwyżej kwotę wolną; agent bez własnego budżetu dostaje kwotę wolną podzieloną przez liczbę węzłów agentów w stanie oczekiwania bez przyznanego jeszcze przydziału. Dzieci wachlarza uruchamiane jednocześnie dostają równe kwoty, zgodne z planem: przy budżecie 1 USD i dwóch dzieciach plan i przebieg podają po 0.50 USD na agenta. Po wyczerpaniu budżetu kolejne węzły mają stan `skipped`, a drzewo stan `budget`.

Stany drzewa: `done`, `failed`, `stopped`, `budget`, a w `status` także `running` i `interrupted` (przebieg zapisany jako trwający, którego żaden proces już nie prowadzi). `resume` zostawia węzły `done`, a pozostałe wykonuje ponownie; koszt wcześniejszych przebiegów pozostaje w sumie.

## Przykłady

Wyniki pochodzą z próby w repozytorium próbnym `/work/projekt`; `$DANACO_SESSION` oznacza katalog sesji, a wiersz `…` miejsce skrócenia wyniku. Plan wachlarza bez uruchamiania agentów:

```json
{ "action": "plan", "shape": "fanout", "tasks": ["Przejrzyj moduł /work/projekt/src i wypisz pliki bez testów.", "Przejrzyj dokumenty w /work/projekt/docs i wypisz braki."], "defaults": { "type": "rozpoznanie", "directory": "/work/projekt" }, "budget_usd": 1 }
```

```text
plan: 2 agentów w 3 węzłach, równolegle do 4, budżet 1.00 USD (0.50 USD na agenta bez własnego budżetu)
n1 fanout (min. 2/2)
  n2 agent rozpoznanie
  n3 agent rozpoznanie
```

Potok: plan, wykonanie we własnym worktree, panel trzech sędziów z kworum 2:

```json
{ "tree": { "steps": [
    { "id": "plan", "task": "Zaplanuj zmianę w /work/projekt: {{input}}", "type": "planowanie" },
    { "id": "wykonanie", "task": "W katalogu src dopisz stałą b według planu:\n{{previous}}", "role": "executor" },
    { "id": "ocena", "quorum": 2, "judges": ["Oceń zgodność z planem {{node:plan}}:\n{{previous}}", "Oceń kompletność testów:\n{{previous}}", "Oceń bezpieczeństwo zmiany:\n{{previous}}"] } ] },
  "defaults": { "directory": "/work/projekt" }, "input": "nowa stała b w module src", "max_parallel": 3, "budget_usd": 4 }
```

```text
wf-2 done: 4/5 agentów, 1.25/4.00 USD, 68 ms
nieudane: n4 (werdykt panelu rozstrzygnięty)
n1 pipeline done
  plan agent done #3 0.25 USD
  wykonanie agent done #4 0.25 USD
  ocena panel done — WERDYKT: TAK (2/3, kworum 2)
    n2 agent done #5 0.25 USD — TAK
    n3 agent done #6 0.25 USD — TAK
    n4 agent stopped #7 0.25 USD — werdykt panelu rozstrzygnięty
wynik:
WERDYKT: TAK (2/3, kworum 2)

[n2] PODSUMOWANIE: Zmiana zgodna z opisem.
WERDYKT: TAK
…
```

Wynik jednego węzła:

```json
{ "action": "status", "workflow_id": "wf-2", "node": "plan" }
```

```text
wf-2/plan agent done #3 0.25 USD
tury: 3
pełny wynik: $DANACO_SESSION/native/agents/agent-3/result.txt
PODSUMOWANIE: Katalog src zawiera 1 plik źródłowy, brak plików testów.
…
```

Stan drzewa w trakcie pracy i jego zatrzymanie:

```json
{ "action": "status", "workflow_id": "wf-1" }
```

```text
wf-1 running: 0/2 agentów, 0.00 USD, 5 ms
n1 fanout running
  n2 agent running #2
  n3 agent running #3
```

```json
{ "action": "stop", "workflow_id": "wf-1", "reason": "zakres zadania zmieniony" }
```

```text
wf-1: zatrzymywanie; wynik doręczy zadanie work-2
```

Ponowne wykonanie jednego węzła zakończonego drzewa:

```json
{ "action": "resume", "workflow_id": "wf-1", "rerun": ["n2"] }
```

```text
wf-1 done: 2/2 agentów, 0.75/1.00 USD, 13 ms
n1 fanout done — udane 2/2, wymagane 2
  n2 agent done #8 0.25 USD
  n3 agent done #2 0.25 USD
wynik:
…
```

Wykaz drzew sesji:

```json
{ "action": "list" }
```

```text
wf-1 done 2/2 agentów 0.50/1.00 USD "przegląd projektu"
wf-2 done 4/5 agentów 1.25/4.00 USD
```

## Zasady działania

- Każde polecenie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Zadanie `run` i `resume` trwa do końca drzewa; w trakcie przychodzą samoczynnie zdarzenia `timer` i notatki postępu. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana przez `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, a stan drzewa w `$DANACO_SESSION/native/agents/workflow/wf-N.json`.
- Polecenia `status`, `list`, `plan` i `stop` są sterujące: startują od razu, także przy zajętych limitach równoległości.
- Limity Operatora: 4 agentów jednocześnie, 32 agentów w drzewie, głębokość 8.
- Agenci drzewa są zwykłymi agentami sesji: mają numery `#N`, stoją w `AgentList`, a ich pełne wyniki czyta `AgentResult`.
- Polecenie `stop` zatrzymuje pracujących agentów; wynik końcowy ze stanem `stopped` doręcza zadanie polecenia `run`.

## Pułapki i typowe błędy

- `ERR invalid_argument: Wymagane dokładnie jedno: tree albo shape z tasks.` — podano oba albo żadne.
- `ERR invalid_argument: Parametr shape wymaga niepustej listy tasks.`
- `ERR invalid_tree: Drzewo workflow niepoprawne: …` — wszystkie naruszenia naraz: nieznane pole węzła, powtórzony `id`, brak `task`, `write_scope` niebędący ścieżką bezwzględną, kolizja zakresu zapisu agentów równoległych. Polecenie `plan` pokazuje je bez uruchamiania agentów.
- `ERR not_found: Brak workflow wf-9.` — identyfikatory podaje `list`; `not_found` zwraca też nieznany węzeł w `node` i `rerun`.
- `ERR nothing_to_resume: wf-1 jest zakończony w całości.` — wskaż węzły w `rerun`.
- `ERR conflict: wf-1 działa w zadaniu work-2.` — `resume` drzewa, które nadal pracuje.
- `stop` drzewa zakończonego nie jest błędem: wynik `wf-1 done: przebieg już zakończony`.
- `ERR budget_exhausted` — wznowienie drzewa w stanie `budget` wymaga większego `budget_usd`.
- Wymaganie wiersza `WERDYKT: TAK` albo `WERDYKT: NIE` jest dopisywane do zadania sędziego samoczynnie; `task` sędziego opisuje wyłącznie przedmiot i kryterium oceny.
- Sędzia zatrzymany przez `early_stop` stoi w wierszu `nieudane:` z przyczyną `werdykt panelu rozstrzygnięty`; nie jest to błąd drzewa.
- Agenci wachlarza zapisujący pliki potrzebują rozłącznych `write_scope` albo `worktree`.

## Narzędzia powiązane

- `AgentStart` — jeden agent bez drzewa; pola węzła agenta odpowiadają jego parametrom.
- `AgentWait` — zdarzenie po zakończeniu agentów uruchomionych poza drzewem; drzewo rozlicza swoich agentów samo.
- `AgentReview` — przegląd zmiany według listy kontrolnej z werdyktem i oceną; panel sędziów drzewa głosuje tylko TAK albo NIE.
- `Work` — stan i zatrzymanie zadania `work-N` polecenia `run`; zatrzymanie tego zadania zatrzymuje agentów drzewa.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
