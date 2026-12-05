---
name: task-update
description: "Zmienia zadania listy sesji: status, pola, tagi, zależności, postęp, przypisanie i komentarz, także wiele różnych zmian w jednej transakcji; usuwa zadania dwukrokowo (plan, wykonanie, kosz sesji) i przywraca je z kosza. Używaj, gdy pada „oznacz jako zrobione”, „zaczynam to zadanie”, „zablokuj zadanie”, „zmień priorytet”, „usuń zadanie”, „przywróć usunięte zadanie”, oraz przy każdym rozpoczęciu i zakończeniu etapu planu."
license: "Plik LICENSE pluginu task"
metadata:
  tool: TaskUpdate
  plugin: task
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/task/tools/TaskUpdate/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


# TaskUpdate — zmiana, usunięcie i przywrócenie zadań

## Do czego służy

`TaskUpdate` zmienia istniejące zadania listy sesji. Polecenie `update` ustawia status, pola i zależności jednego zadania, wielu zadań tą samą zmianą (`ids`) albo wielu zadań różnymi zmianami w jednej transakcji (`updates`); wynik to wiersz `#2 in_progress→completed done_summary; odblokowane: #3 #4`. Usunięcie ma dwa kroki: `plan` zwraca identyfikator planu i alarm o zadaniach tracących zależność, `apply` przenosi zadania do kosza sesji, a `restore` je przywraca.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| rozpoczęcie, zamknięcie, zablokowanie albo anulowanie zadania | `TaskUpdate` z `status` |
| zmiana pól, tagów, zależności, postępu, przypisania | `TaskUpdate` (`update`) |
| różne zmiany wielu zadań naraz | `TaskUpdate` z `updates` |
| usunięcie zadania | `TaskUpdate`: `plan`, potem `apply` |
| przywrócenie usuniętego zadania | `TaskUpdate` z `action: "restore"` albo `Undo` |
| nowe zadanie | `TaskCreate` |
| odczyt zadania przed zmianą | `TaskGet` |
| dowód wymagany do zamknięcia zadania ze sprawdzalnym kryterium | `EvidenceRecord` |
| zatrzymanie procesu w tle | `Work`; status zadania nie zatrzymuje pracy |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `update`). Każde polecenie przyjmuje też `max_chars` (integer od 0, limit znaków wyniku w kontekście; domyślnie 1000).

### `update`

zmiana pól, statusu i zależności

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `compact`, `json`, `markdown` | nie | Postać wyniku: text (zwarta; compact to ta sama postać), json albo markdown. Domyślnie text. |
| `taskId` | string albo integer | nie | Numer zadania (do 9 cyfr). Domyślnie brak (wymagany, gdy ids i updates są pominięte). |
| `ids` | array<string,integer> | nie | Dodatkowe numery zadań objętych tym samym poleceniem. Domyślnie brak. |
| `status` | `pending`, `in_progress`, `completed`, `blocked`, `cancelled`, `deleted` | nie | Nowy status; deleted nie usuwa od razu, tylko zwraca plan usunięcia do wykonania poleceniem apply. Domyślnie bez zmiany. |
| `subject` | string | nie | Nowy temat (jedno zadanie). Domyślnie bez zmiany. |
| `description` | string | nie | Opis zadania: zakres i kontekst. Domyślnie brak. |
| `activeForm` | string | nie | Forma czynna tematu do paska postępu (Piszę testy); pusty napis usuwa. Domyślnie brak. |
| `priority` | `low`, `normal`, `high`, `urgent` | nie | Priorytet: low, normal, high albo urgent. Domyślnie normal przy tworzeniu, bez zmiany przy zmianie. |
| `owner` | string albo integer | nie | Przypisanie zadania: numer agenta albo nazwa adresata; pusty napis usuwa przypisanie. Domyślnie brak. | <!-- nazwy-ok -->
| `metadata` | object | nie | Dane dodatkowe (obiekt JSON) do 8192 znaków; w zmianie klucze są scalane, a null usuwa klucz. Domyślnie brak. |
| `done_when` | string albo object | nie | Kryterium ukończenia: tekst albo postać sprawdzalna {command, expect_exit} lub {evidence}; postać sprawdzalna wymaga aktualnego dowodu przy zamknięciu zadania; pusty napis usuwa. Domyślnie brak. |
| `due` | string | nie | Termin RRRR-MM-DD albo RRRR-MM-DDTGG:MM; pusty napis usuwa. Domyślnie brak. |
| `estimate_min` | integer | nie | Szacunek pracy w minutach. Domyślnie brak. |
| `parent_id` | string albo integer | nie | Numer zadania nadrzędnego (widok tree), we wsadzie także ref; pusty napis usuwa. Domyślnie brak. |
| `progress` | integer | nie | Postęp zadania w procentach, 0–100; 100 nie zmienia statusu. Domyślnie brak. |
| `write_scope` | array<string> | nie | Ścieżki, które wykonawca zadania może zmieniać (dane dla TaskDispatch); pusta lista usuwa. Domyślnie brak. |
| `budget` | object | nie | Budżet wykonawcy zadania {tokens, minutes, cost} (dane dla TaskDispatch); pusty obiekt usuwa. Domyślnie brak. |
| `work_ids` | array<string> | nie | Zadania w tle powiązane z zadaniem (work-N), pokazywane przez TaskGet with_work; pusta lista usuwa. Domyślnie brak. |
| `tags` | array<string> | nie | Nowa pełna lista tagów. Domyślnie bez zmiany. |
| `add_tags` | array<string> | nie | Tagi do dopisania. Domyślnie brak. |
| `remove_tags` | array<string> | nie | Tagi do usunięcia. Domyślnie brak. |
| `addBlockedBy` | array<string,integer> | nie | Numery zadań blokujących do dodania. Domyślnie brak. |
| `removeBlockedBy` | array<string,integer> | nie | Numery zadań blokujących do usunięcia. Domyślnie brak. |
| `addBlocks` | array<string,integer> | nie | Numery zadań czekających na to zadanie, do dodania. Domyślnie brak. |
| `removeBlocks` | array<string,integer> | nie | Numery zadań czekających na to zadanie, do usunięcia. Domyślnie brak. |
| `comment` | string | nie | Komentarz do historii zadania. Domyślnie brak. |
| `done_summary` | string | nie | Podsumowanie ukończenia do 300 znaków, widoczne w tablicy i raporcie. Domyślnie brak. |
| `expect_rev` | integer | nie | Oczekiwana rewizja zadania (jedno zadanie); inna rewizja odrzuca zmianę. Domyślnie brak. |
| `updates` | array<object> | nie | Wsad różnych zmian wielu zadań: elementy z taskId albo ids i polami jak w zmianie pojedynczej; wykonywany jako jedna transakcja. Domyślnie brak. |

### `plan`

podgląd usunięcia zadań z identyfikatorem planu

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `compact`, `json`, `markdown` | nie | Postać wyniku: text (zwarta; compact to ta sama postać), json albo markdown. Domyślnie text. |
| `taskId` | string albo integer | nie | Numer zadania (do 9 cyfr). Domyślnie brak (wymagany, gdy ids i updates są pominięte). |
| `ids` | array<string,integer> | nie | Dodatkowe numery zadań objętych tym samym poleceniem. Domyślnie brak. |

### `apply`

wykonanie planu usunięcia

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `compact`, `json`, `markdown` | nie | Postać wyniku: text (zwarta; compact to ta sama postać), json albo markdown. Domyślnie text. |
| `plan_id` | string | tak | Identyfikator planu z polecenia plan. Domyślnie brak (wymagany). |
| `intended` | array<string,integer> | nie | Numery zadań spoza celu, których zmianę (utratę zależności albo zadania nadrzędnego) potwierdzasz jako zamierzoną. Domyślnie brak. |

### `restore`

przywrócenie zadań z kosza sesji

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `compact`, `json`, `markdown` | nie | Postać wyniku: text (zwarta; compact to ta sama postać), json albo markdown. Domyślnie text. |
| `taskId` | string albo integer | nie | Numer zadania (do 9 cyfr). Domyślnie brak (wymagany, gdy ids i updates są pominięte). |
| `ids` | array<string,integer> | nie | Dodatkowe numery zadań objętych tym samym poleceniem. Domyślnie brak. |

Znaczenie wartości i zależności:

- Cel polecenia `update`: `taskId`, `ids` (ta sama zmiana dla wielu zadań) albo `updates` (lista elementów z `taskId` lub `ids` i własnymi polami). Pola `subject`, `description` i `expect_rev` dotyczą jednego zadania.
- `status`: `pending`, `in_progress`, `completed`, `blocked`, `cancelled`; wartość `deleted` nie usuwa od razu, tylko zwraca plan usunięcia jak polecenie `plan`.
- Zamknięcie zadania (`completed` albo `cancelled`) zdejmuje blokadę z zadań `pending` i `blocked`, które na nie czekały; wynik wymienia je po słowie `odblokowane`. Status tych zadań się nie zmienia: zadanie `blocked` pozostaje `blocked`. Operator ukrywa człon `odblokowane` zmienną `DANACO_TOOLS_TASKS_AUTO_UNBLOCK=0`.
- Zamknięcie (`completed`) zadania ze sprawdzalnym `done_when` wymaga aktualnego, zaliczonego dowodu z usługi verify; bez tej usługi zmiana przechodzi z wierszem `uwaga: dowody niesprawdzone (brak usługi verify): #N`. Kontrolę wyłącza Operator zmienną `DANACO_CODE_CLI_TOOLS_TASKS_REQUIRE_EVIDENCE=0`.
- `tags` zastępuje całą listę tagów; `add_tags` i `remove_tags` zmieniają ją przyrostowo. Tak samo działają pary `addBlockedBy`/`removeBlockedBy` i `addBlocks`/`removeBlocks`.
- `parent_id` w `TaskUpdate` przyjmuje wyłącznie numer istniejącego zadania (nazwy `ref` działają tylko we wsadzie `TaskCreate`).
- `metadata`: klucze są scalane z istniejącymi, wartość `null` usuwa klucz; obiekt do 8192 znaków po serializacji. Pusty napis w `due`, `activeForm`, `done_when`, `parent_id` i w przypisaniu usuwa wartość; pusta lista w `write_scope` i `work_ids` oraz pusty obiekt w `budget` także.
- `expect_rev`: rewizja zadania z karty `TaskGet` (`rev 3`); inna rewizja odrzuca zmianę błędem `conflict`.
- `comment` trafia do historii zadania; `done_summary` (do 300 znaków) do tablicy i raportu.
- Pozostałe błędy wejścia: `ERR invalid_argument: Pola subject, description i expect_rev dotyczą jednego zadania.` (zmiany różnych zadań podaje się w `updates`), `Zadanie #1 nie może zależeć od siebie.`, `Zadanie może mieć najwyżej 20 tagów.`
- `plan`: `taskId` albo `ids` usuwanych zadań. `apply`: `plan_id` z podglądu oraz `intended` z numerami zadań spoza celu wymienionymi w alarmie. `restore`: `taskId` albo `ids` zadań z kosza.
- Wynik zmiany wymienia po przejściu statusu nazwy zmienionych pól; przypisanie nosi w nim nazwę `assignee`. Zadania z tą samą zmianą stoją w jednym wierszu (`#5 #6 pending→cancelled`); zmiana bez różnic daje `#1 bez zmian`, sam komentarz `#1 komentarz`.
- `verbosity: "quiet"` zostawia pierwszy wiersz wyniku; `format: "json"` zwraca obiekt `{updated, unblocked, rev}` (po `apply` `{deleted, unblocked, operation, mentions, rev}`); `markdown` daje ten sam tekst co `text`.

## Przykłady

Rozpoczęcie pracy nad zadaniem:

<!-- nazwy-ok:start -->
```json
{ "taskId": 2, "status": "in_progress", "owner": "agent-1", "progress": 30 }
```
<!-- nazwy-ok:end -->

```text
#2 pending→in_progress assignee,progress
```

Zamknięcie z podsumowaniem; dwa zadania przestają czekać:

```json
{ "taskId": 2, "status": "completed", "done_summary": "Eksport zapisuje średnik jako separator; 14 testów zielonych" }
```

```text
#2 in_progress→completed done_summary; odblokowane: #3 #4
```

Różne zmiany dwóch zadań w jednej transakcji:

```json
{ "updates": [ { "taskId": 1, "status": "in_progress", "add_tags": ["pilne"] }, { "ids": [4], "priority": "low", "comment": "po wydaniu" } ] }
```

```text
#1 pending→in_progress tags
#4 priority
```

Usunięcie zadania, od którego zależy inne zadanie: podgląd z alarmem, wykonanie z potwierdzeniem:

```json
{ "action": "plan", "taskId": 1 }
```

```text
!!! ALARM: usunięcie zmieni zadania spoza celu — tracą zależność: #2. Wykonanie wymaga intended z tymi numerami.
plan-1 usunięcie 1: #1 Zmienić format eksportu CSV
wykonanie: TaskUpdate action=apply plan_id=plan-1 intended=[2]
```

```json
{ "action": "apply", "plan_id": "plan-1", "intended": [2] }
```

```text
usunięto #1 (op-1); odblokowane: #2
cofnięcie: TaskUpdate action=restore ids=[1] albo Undo op-1
```

Przywrócenie z kosza; zależność zadania #2 wraca:

```json
{ "action": "restore", "taskId": 1 }
```

```text
przywrócono #1
```

Usunięcie dwóch zadań przez `status`:

```json
{ "ids": [3, 4], "status": "deleted" }
```

```text
plan-2 usunięcie 2: #3 Poprawić literówki w README; #4 Dodać indeks w module eksportu
wykonanie: TaskUpdate action=apply plan_id=plan-2
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Usunięcie ma dwa kroki. Podgląd (`plan` albo `status: "deleted"`) niczego nie zmienia; gdy inne zadania tracą zależność albo zadanie nadrzędne, wynik zaczyna się od `!!! ALARM`, a `apply` wymaga `intended` z ich numerami.
- `apply` pyta o zgodę Code CLI, zapisuje migawkę stanu (operacja `op-N`) i przenosi zadania do kosza sesji (najwyżej 200 pozycji, zmienna `DANACO_CODE_CLI_TOOLS_TASKS_TRASH_KEEP`). Plan jest jednorazowy, ważny 900 s (zmienna `DANACO_TOOLS_SAFETY_PLAN_TTL_S`) i traci ważność po zmianie zadań, których dotyczy.
- Cofnięcie: `restore` przywraca pojedyncze zadania z powiązaniami, `Undo` z numerem `op-N` cały stan sprzed usunięcia (przy późniejszych zmianach listy zgłasza konflikt).
- Wsad `updates` jest transakcją: błąd jednego elementu nie zostawia żadnej zmiany.

## Pułapki i typowe błędy

- `ERR evidence_missing: Zamknięcie wymaga aktualnego dowodu: #3 — polecenie … (brak).` — zapisz dowód narzędziem `EvidenceRecord` i ponów wywołanie.
- `ERR conflict: Zadanie #1 ma rewizję 2, oczekiwano 1.` — odczytaj zadanie ponownie (`TaskGet`).
- `ERR cycle: Zależność tworzy cykl: #2 → #3 → #2.` — usuń jedną z zależności cyklu.
- `ERR invalid_argument: Brak zmian do wykonania.` — wywołanie z samym `taskId`.
- `ERR invalid_argument: Podaj taskId albo ids zmienianych zadań.` — brak celu; we wsadzie `Każdy element updates wymaga taskId albo ids.`
- `ERR not_found: Brak zadań: #88. Numery zadań podaje TaskList.` — numer spoza listy; `restore` zadania spoza kosza daje `Brak zadania #5 w koszu sesji.`
- `ERR plan_not_found`, `ERR plan_used`, `ERR plan_expired`, `ERR plan_stale: Plan plan-2 jest nieaktualny: zadania zmieniły się po podglądzie.` — wykonaj podgląd ponownie. `ERR plan_mismatch` — plan innego narzędzia.
- `!!! ALARM: wstrzymano, tracą zależność: #2; tracą zadanie nadrzędne: #3. Niepotwierdzone: #2 #3; ponów z intended=[2,3].` — `apply` bez `intended`; plan pozostaje ważny, ponów z numerami z alarmu.
- `ERR permission_denied: Brak zgody na usunięcie zadań.` — Code CLI odmówił zgody; plan nie został zużyty.
- `status: "deleted"` niczego nie usuwa bez `apply`; nie łączy się z `updates`.
- `ERR busy` — plik stanu zapisuje inny proces sesji; ponów wywołanie.

## Narzędzia powiązane

- `TaskGet` — karta z rewizją zadania dla `expect_rev` i historią zmian.
- `TaskList` — numery zadań, zadania gotowe i kosz (`view: "trash"`).
- `TaskCreate` — tworzy zadania; `TaskUpdate` zmienia wyłącznie istniejące.
- `EvidenceRecord` — zapisuje dowód wymagany przy zamknięciu zadania ze sprawdzalnym kryterium.
- `Undo` — cofa operację `op-N` usunięcia zadań.
- `TaskDispatch` — sam ustawia status i przypisanie zadań przekazanych agentom.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
