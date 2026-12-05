---
name: task-dispatch
description: "Przekazuje gotowe zadania listy sesji agentom w tle: każdemu zadaniu przydziela zakres zapisu i budżet, uruchamia agenta, ustawia przypisanie i status, a po końcu tur rozlicza zadania; najpierw pokazuje plan bez skutków. Używaj, gdy pada „rozdziel zadania między agentów”, „niech agenci zrobią to równolegle”, „przekaż gotowe zadania”, „co robią agenci z tym planem”, „zatrzymaj przekazanie”, a lista ma co najmniej dwa niezależne zadania z zakresem zapisu."
license: "Plik LICENSE pluginu task"
metadata:
  tool: TaskDispatch
  plugin: task
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/task/tools/TaskDispatch/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


# TaskDispatch — przekazanie zadań agentom w tle

## Do czego służy

`TaskDispatch` łączy listę zadań z agentami w tle. Wybiera zadania gotowe (status `pending`, zależności zamknięte, bez przypisania), sprawdza zakres zapisu i budżet każdego z nich, a kolidujące albo niekompletne odracza z podanym powodem. Polecenie `plan` pokazuje ten wybór bez skutków i zapisuje go jako `dispatch-N`; `run` uruchamia po jednym agencie na zadanie, ustawia status `in_progress` z przypisaniem i po końcu tur rozlicza zadania. Wynik to wiersz zbiorczy i po wierszu na zadanie: `#12 → #4 completed 0.30 USD — pierwszy wiersz wyniku agenta`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| podgląd, które zadania trafią do agentów, a które zostaną odroczone | `TaskDispatch` (`plan`) |
| równoległe wykonanie wielu gotowych zadań z listy | `TaskDispatch` (`run`) |
| stan, wykaz albo zatrzymanie przekazania | `TaskDispatch` (`status`, `list`, `stop`) |
| jeden agent do jednej, dowolnie opisanej pracy | `AgentStart` |
| wynik pracy pojedynczego agenta | `AgentResult` |
| przegląd i scalenie zmian agenta | `AgentReview`, `AgentMerge` |
| przygotowanie zadań z zakresem zapisu i budżetem | `TaskCreate`, `TaskUpdate` |
| samodzielne wykonanie zadania przez bieżącą sesję | `TaskUpdate` z `status: "in_progress"` |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `plan`). Każde polecenie przyjmuje też `max_chars` (integer od 0, limit znaków wyniku w kontekście; domyślnie 1000).

### `plan`

pokazuje, które zadania zostaną przekazane i które odroczone, bez uruchamiania agentów

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `tasks` | array<string,integer> | nie | Numery zadań do przekazania (liczby albo napisy, także z prefiksem #); zadanie niegotowe trafia do odroczonych z powodem. Domyślnie wszystkie gotowe zadania. |
| `tags` | array<string> | nie | Przekazuje wyłącznie zadania z co najmniej jednym z tagów. Domyślnie brak filtra. |
| `min_priority` | `low`, `normal`, `high`, `urgent` | nie | Najniższy priorytet przekazywanych zadań. Domyślnie low. |
| `max_agents` | integer | nie | Najwyższa liczba zadań przekazanych w jednej fali, przycinana do limitu Operatora. Domyślnie limit Operatora (4). |
| `budget_usd` | number | nie | Budżet w USD agenta zadania, które nie ma własnego budżetu, przycinany do limitu Operatora. Domyślnie 0 (bez budżetu). |
| `budget_total_usd` | number | nie | Budżet łączny przekazania w USD; zadania ponad kwotę są odraczane. Domyślnie 0 (limit Operatora albo brak limitu). |
| `default_scope` | array<string> | nie | Zakres zapisu (ścieżki bezwzględne) dla zadań bez własnego write_scope. Domyślnie brak: zadanie bez zakresu jest odraczane, o ile typ agenta nie jest tylko do odczytu. |
| `type` | `ogolny`, `orkiestrator`, `planowanie`, `rozpoznanie`, `weryfikator`, `wykonawca` | nie | Typ agentów; rozpoznanie, weryfikator i planowanie nie wymagają zakresu zapisu. Domyślnie typ z roli albo konta. |
| `role` | `researcher`, `executor`, `controller`, `debugger` | nie | Rola ustawiająca wartości domyślne agentów. Domyślnie brak roli. |
| `model` | string | nie | Model agentów. Domyślnie model roli, konta albo typu. |
| `effort` | `low`, `medium`, `high`, `xhigh`, `max` | nie | Wysiłek modelu agentów. Domyślnie wartość z roli albo konta. |
| `directory` | string | nie | Katalog roboczy agentów jako ścieżka bezwzględna. Domyślnie katalog roboczy sesji. |
| `max_turns` | integer | nie | Limit tur każdego agenta. Domyślnie wartość z roli. |
| `worktree` | boolean | nie | Przydziela każdemu agentowi własny git worktree. Domyślnie wartość z roli. |
| `instructions` | string | nie | Tekst dopisywany do zadania każdego agenta (zakazy, standardy, oczekiwany wynik). Domyślnie brak. |
| `on_done` | `review`, `complete` | nie | Skutek deklaracji WYKONANE: review zostawia zadanie w toku do przeglądu, complete zamyka zadanie. Domyślnie review. |
| `waves` | integer | nie | Najwyższa liczba fal; kolejna fala przekazuje zadania odblokowane zamknięciem poprzednich i wymaga on_done=complete. Domyślnie 1. |

### `run`

przekazuje zadania agentom

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `tasks` | array<string,integer> | nie | Numery zadań do przekazania (liczby albo napisy, także z prefiksem #); zadanie niegotowe trafia do odroczonych z powodem. Domyślnie wszystkie gotowe zadania. |
| `tags` | array<string> | nie | Przekazuje wyłącznie zadania z co najmniej jednym z tagów. Domyślnie brak filtra. |
| `min_priority` | `low`, `normal`, `high`, `urgent` | nie | Najniższy priorytet przekazywanych zadań. Domyślnie low. |
| `max_agents` | integer | nie | Najwyższa liczba zadań przekazanych w jednej fali, przycinana do limitu Operatora. Domyślnie limit Operatora (4). |
| `budget_usd` | number | nie | Budżet w USD agenta zadania, które nie ma własnego budżetu, przycinany do limitu Operatora. Domyślnie 0 (bez budżetu). |
| `budget_total_usd` | number | nie | Budżet łączny przekazania w USD; zadania ponad kwotę są odraczane. Domyślnie 0 (limit Operatora albo brak limitu). |
| `default_scope` | array<string> | nie | Zakres zapisu (ścieżki bezwzględne) dla zadań bez własnego write_scope. Domyślnie brak: zadanie bez zakresu jest odraczane, o ile typ agenta nie jest tylko do odczytu. |
| `type` | `ogolny`, `orkiestrator`, `planowanie`, `rozpoznanie`, `weryfikator`, `wykonawca` | nie | Typ agentów; rozpoznanie, weryfikator i planowanie nie wymagają zakresu zapisu. Domyślnie typ z roli albo konta. |
| `role` | `researcher`, `executor`, `controller`, `debugger` | nie | Rola ustawiająca wartości domyślne agentów. Domyślnie brak roli. |
| `model` | string | nie | Model agentów. Domyślnie model roli, konta albo typu. |
| `effort` | `low`, `medium`, `high`, `xhigh`, `max` | nie | Wysiłek modelu agentów. Domyślnie wartość z roli albo konta. |
| `directory` | string | nie | Katalog roboczy agentów jako ścieżka bezwzględna. Domyślnie katalog roboczy sesji. |
| `max_turns` | integer | nie | Limit tur każdego agenta. Domyślnie wartość z roli. |
| `worktree` | boolean | nie | Przydziela każdemu agentowi własny git worktree. Domyślnie wartość z roli. |
| `instructions` | string | nie | Tekst dopisywany do zadania każdego agenta (zakazy, standardy, oczekiwany wynik). Domyślnie brak. |
| `on_done` | `review`, `complete` | nie | Skutek deklaracji WYKONANE: review zostawia zadanie w toku do przeglądu, complete zamyka zadanie. Domyślnie review. |
| `waves` | integer | nie | Najwyższa liczba fal; kolejna fala przekazuje zadania odblokowane zamknięciem poprzednich i wymaga on_done=complete. Domyślnie 1. |
| `plan_id` | string | nie | Identyfikator planu z polecenia plan; wykonuje dokładnie ten plan i wyklucza parametry wyboru. Domyślnie brak (plan z parametrów wywołania). |

### `resume`

wznawia przekazanie przerwane końcem procesu: rozlicza agentów i prowadzi dalsze fale

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `dispatch_id` | string | tak | Identyfikator przekazania z wyniku polecenia run albo plan. Domyślnie brak. |

### `status`

zwraca stan przekazania albo wykaz przekazań sesji

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `dispatch_id` | string | nie | Identyfikator przekazania z wyniku polecenia run albo plan. Domyślnie brak. |

### `list`

zwraca wykaz przekazań sesji, po wierszu na przekazanie

Bez parametrów.

### `stop`

zatrzymuje agentów przekazania i zwalnia ich zadania

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `dispatch_id` | string | tak | Identyfikator przekazania z wyniku polecenia run albo plan. Domyślnie brak. |

Znaczenie wartości i zależności:

- Parametry wyboru (`tasks`, `tags`, `min_priority`, `max_agents`, budżety, `default_scope`, ustawienia agentów, `on_done`, `waves`) przyjmują `plan` i `run`. `run` z `plan_id` wykonuje dokładnie zapisany plan i wyklucza parametry wyboru.
- Granice: `tasks` 1–200 pozycji, `tags` i `default_scope` najwyżej 20, `max_agents` 1–64, `waves` 1–10, `max_turns` od 1, `instructions` do 4000 znaków, `dispatch_id` i `plan_id` w postaci `dispatch-N`.
- `tasks`: numery zadań jako liczby albo napisy (`3`, `"3"`, `"#3"`). Bez tego parametru wybierane są wszystkie zadania gotowe. Zadania odrzucone filtrem `tasks`, `tags` albo `min_priority` są pomijane bez wpisu do odroczonych; odroczone są wyłącznie zadania wskazane w `tasks`, które nie są gotowe, oraz zadania gotowe pominięte z powodu przypisania, zakresu, budżetu albo limitu agentów.
- Kolejność wyboru: priorytet malejąco (`urgent`, `high`, `normal`, `low`), potem numer zadania rosnąco.
- Powody odroczenia: `nie istnieje`, `nie jest gotowe (status X)`, `przypisane: X`, `brak write_scope`, `write_scope względny: X`, `kolizja zakresu z zadaniem #N` albo `z agentem #N`, `brak budżetu zadania przy limicie łącznym`, `budżet łączny wyczerpany`, `limit agentów (N)`.
- `type`: `rozpoznanie`, `weryfikator` i `planowanie` nie zmieniają plików, więc nie wymagają zakresu zapisu (w planie człon `bez zapisu`); `wykonawca`, `ogolny` i `orkiestrator` wymagają `write_scope` zadania albo `default_scope`.
- Budżet agenta to pole `budget.cost` zadania (USD), a przy jego braku `budget_usd`. Limity Operatora: `DANACO_CODE_CLI_TOOLS_TASKS_DISPATCH_MAX_AGENTS` (domyślnie 4; 0 oznacza brak limitu, a wtedy falę ogranicza wyłącznie `max_agents`) przycina `max_agents`; `DANACO_CODE_CLI_TOOLS_TASKS_DISPATCH_BUDGET_USD_MAX` (domyślnie 0, brak) przycina budżet zadania i jest budżetem zadania bez budżetu; `DANACO_CODE_CLI_TOOLS_TASKS_DISPATCH_BUDGET_TOTAL_USD` (domyślnie 0, brak) przycina `budget_total_usd` i jest jego wartością domyślną; `DANACO_CODE_CLI_TOOLS_TASKS_DISPATCH_MAX_WAVES` (domyślnie 5) przycina `waves`.
- Agent przekazania dostaje przypisanie równe swojemu numerowi (na przykład `@4` w wierszu `TaskList`).
- `on_done`: `review` (domyślnie) zostawia zadanie w toku do przeglądu, `complete` zamyka je po deklaracji agenta. `waves` powyżej 1 wymaga `on_done: "complete"`: po zakończeniu fali narzędzie przekazuje zadania odblokowane zamknięciem poprzednich; górna granica Operatora to 5.
- Plan bez zadań do przekazania nie ma wiersza `wykonanie:`; `run` takiego planu kończy się od razu wynikiem `dispatch-N done: 0 przekazane, …` bez uruchamiania agentów. Wynik `run` w stanie innym niż `done` jest oznaczony jako błąd.
- Rozliczenie po końcu tury agenta: `WYNIK: WYKONANE` daje pozycję `completed` albo `review`; brak deklaracji `review`; `WYNIK: NIEWYKONANE`, błąd, zatrzymanie albo utrata agenta `blocked` (status zadania `blocked` z notatką); odmowa startu agenta `failed` (zadanie pozostaje gotowe); zatrzymanie przekazania `released` (status `pending`, przypisanie usunięte).
- Stany przekazania: `planned`, `running`, `done` (każda pozycja `completed` albo `review`), `failed`, `stopped`, `interrupted` (przekazanie przerwane końcem procesu; wznawia je `resume`, zamyka `stop`).
- `stop` przekazania, które nie działa, zwraca `dispatch-1 planned: przekazanie nie działa`; przekazania prowadzonego przez proces już nieistniejący — `dispatch-1 stopped: zwolniono zadania #1, #2`. `list` i `status` bez `dispatch_id` w sesji bez przekazań zwracają `brak przekazań w sesji`.
- Pełne brzmienie `stale_plan`: `Plan dispatch-2 stracił ważność: zbiór gotowych zadań, zakres albo budżet uległy zmianie (teraz: brak).` albo `Plan dispatch-1 został już wykonany (done).`

## Przykłady

Plan dla agentów wykonujących zmiany; zadanie #1 ma `budget.cost` 0.4, zadanie #4 ma zakres nachodzący na zadanie #1, a #5 zakres względny:

```json
{ "type": "wykonawca", "budget_usd": 0.5 }
```

```text
dispatch-1 plan: 2 do przekazania, 2 odroczone, budżet 0.90 USD
#1 high "Zmienić format eksportu CSV" zakres /projekt/src/export 0.40 USD
#3 normal "Poprawić literówki w README" zakres /projekt/README.md 0.50 USD
odroczone: #4 kolizja zakresu z zadaniem #1; #5 write_scope względny: src/x
wykonanie: action=run plan_id=dispatch-1
```

Plan z budżetem łącznym:

```json
{ "budget_total_usd": 0.6, "budget_usd": 0.3, "max_agents": 1 }
```

```text
dispatch-4 plan: 1 do przekazania, 3 odroczone, budżet 0.40 USD z 0.60 USD
#1 high "Zmienić format eksportu CSV" zakres /projekt/src/export 0.40 USD
odroczone: #3 budżet łączny wyczerpany; #4 kolizja zakresu z zadaniem #1; #5 write_scope względny: src/x
wykonanie: action=run plan_id=dispatch-4
```

Plan dla wskazanych zadań; niegotowe i nieistniejące są odraczane:

```json
{ "tasks": ["2", "3", "99"], "type": "wykonawca" }
```

```text
dispatch-2 plan: 1 do przekazania, 2 odroczone
#3 normal "Poprawić literówki w README" zakres /projekt/README.md
odroczone: #2 nie jest gotowe (status pending); #99 nie istnieje
wykonanie: action=run plan_id=dispatch-2
```

Wykonanie zapisanego planu (wynik z testów programu: dwóch agentów zakończyło tury deklaracją `WYNIK: WYKONANE` przy `on_done: "review"`):

```json
{ "action": "run", "plan_id": "dispatch-1" }
```

```text
dispatch-1 done: 2 przekazane (2 review), 0 odroczone, 0.20 USD
#1 → #1 review 0.10 USD — zrobione
#2 → #2 review 0.10 USD — zrobione
```

Wykaz przekazań sesji:

```json
{ "action": "list" }
```

```text
dispatch-1 planned: 0 przekazane, 2 odroczone
dispatch-2 planned: 0 przekazane, 2 odroczone
dispatch-3 planned: 0 przekazane, 1 odroczone
dispatch-4 planned: 0 przekazane, 3 odroczone
```

Zatrzymanie działającego przekazania (wynik z testów programu):

```json
{ "action": "stop", "dispatch_id": "dispatch-1" }
```

```text
dispatch-1: zatrzymywanie; wynik doręczy zadanie work-1
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast. Zadanie `run` trwa do końca tur agentów, a jego wynik przychodzi zdarzeniem `result`; nie ma parametru oczekiwania i nie trzeba odpytywać stanu.
- Do kontekstu trafia najwyżej 1000 znaków (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, a stan przekazania w `$DANACO_SESSION/native/tasks/dispatch/dispatch-N.json`.
- Dwa kroki: `plan` niczego nie uruchamia i nie zmienia zadań; `run` i `resume` pytają o zgodę Code CLI, bo uruchamiają agentów i zużywają budżet.
- `run` zmienia zadania: status `in_progress` i przypisanie przy starcie, potem status według rozliczenia. Zatrzymanie (`stop`) zwalnia zadania: wracają do `pending` bez przypisania.
- `status`, `list` i `stop` są sterujące: działają od razu, także gdy trwa długie `run`.
- Agent dostaje zadanie samowystarczalne: temat, opis, kryterium ukończenia, zakres zapisu, budżet, `instructions` i wymóg zakończenia odpowiedzi wierszem `WYNIK: WYKONANE` albo `WYNIK: NIEWYKONANE`.

## Pułapki i typowe błędy

- `odroczone: #3 brak write_scope` — zadanie nie ma zakresu zapisu; ustaw `write_scope` przez `TaskUpdate`, podaj `default_scope` albo wybierz `type` tylko do odczytu.
- Numery w `tasks` można podać jako liczby albo napisy, także z prefiksem `#`: `[4, 6]`, `["4", "6"]`, `["#4"]`; inna postać daje `ERR invalid_argument`.
- `ERR invalid_argument: Parametr waves powyżej 1 wymaga on_done=complete.`
- `ERR invalid_argument: Parametr plan_id wyklucza parametry wyboru: tags.` — plan wykonuje się bez zmian.
- `ERR stale_plan: Plan dispatch-2 stracił ważność: …` albo `… został już wykonany` — polecenie `plan` tworzy nowy.
- `ERR not_found: Brak planu dispatch-77.` albo `Brak przekazania dispatch-9.` — nieznany `plan_id` albo `dispatch_id`.
- `ERR invalid_state` — `resume` dotyczy wyłącznie przekazania w stanie `interrupted`.
- `ERR permission_denied` — brak zgody na przekazanie zadań agentom.
- Pozycja `review` nie zamyka zadania: przejrzyj wynik agenta i zamknij zadanie przez `TaskUpdate`. Zadanie ze sprawdzalnym `done_when` pozostaje `review` z powodem `zamknięcie odrzucone`, dopóki nie ma dowodu.
- Dwa zadania o nachodzących zakresach nie trafią do jednej fali; drugie czeka na następne przekazanie.

## Narzędzia powiązane

- `TaskCreate` — tworzy zadania z polami `write_scope` i `budget`, z których korzysta przekazanie.
- `TaskUpdate` — uzupełnia zakres zapisu, zamyka zadania po przeglądzie i odblokowuje zadania `blocked`.
- `TaskList` — pokazuje zadania gotowe, czyli kandydatów do przekazania.
- `TaskGet` — karta zadania z notatkami przekazania i stanem przypisanego agenta (`with_work`).
- `AgentStart` — uruchamia pojedynczego agenta poza listą zadań.
- `AgentList` — wykaz agentów uruchomionych przez przekazanie.
- `AgentResult` — pełny wynik agenta, którego pierwszy wiersz stoi w wierszu pozycji.
- `AgentReview` — przegląd zmian agenta przed zamknięciem zadania.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
