<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/tasks/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->
# Program Tasks

| | |
|---|---|
| **Klucz programu** | `tasks` |
| **Katalog** | `native/tasks` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/tasks/LICENSE` |
| **Rola** | lista zadań sesji z zależnościami, priorytetami, kryterium ukończenia i tablicą dla Operatora |
| **Obszar sesji** | `$DANACO_SESSION/native/tasks/` (`store.json`, `tasks.md`, `templates/`) |
| **Podkatalogi programu** | `native/tasks/dispatch` (`TaskDispatch`) — manifest szczegółowy i plik licencji w katalogu podprogramu |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `TaskCreate` | `TaskCreate` (`danaco_task_create`) | — | `LICENSE` | zbudowane |
| `TaskGet` | `TaskGet` (`danaco_task_get`) | — | `LICENSE` | zbudowane |
| `TaskList` | `TaskList` (`danaco_task_list`) | — | `LICENSE` | zbudowane |
| `TaskUpdate` | `TaskUpdate` (`danaco_task_update`) | `update`, `plan`, `apply`, `restore` | `LICENSE` | zbudowane |
| `TaskDispatch` | brak odpowiednika (nowe); łączy `TaskList` (filtr `ready`) z `AgentStart` | `plan`, `run`, `resume`, `status`, `list`, `stop` | `dispatch/LICENSE` | zbudowane |

Tabela obejmuje cały program. Polecenia i parametry narzędzia `TaskDispatch` opisuje manifest szczegółowy `dispatch/PROGRAM.md`.

## Interfejsy między programami

Łączy je `native/index.ts` (adaptery w `native/services.ts`).

| Interfejs | Kierunek | Zakres |
|---|---|---|
| `tasks` | udostępniany (`createTasksService` z `api.ts`) | `get` dla `EvidenceVerify`; `ready`, `get`, `update` dla `TaskDispatch`; `update` dla `AgentStart`; `list`, `revision` dla `Status` i `Report` |
| `verify` | pobierany | dowody zadania w `TaskGet` (`with_evidence`) i przy zamknięciu zadania w `TaskUpdate` |
| `agents` | pobierany | stan przypisanego agenta w `TaskGet` (`with_work`); uruchamianie agentów w `TaskDispatch` |

Adapter interfejsu `tasks` podaje pole `owner` zadania także jako `assignee`, `done_summary` jako `summary`, koszt z `budget` jako `budget_usd`, a kryterium `done_when` w postaci obiektu jako tekst JSON. <!-- nazwy-ok -->

## Polecenia narzędzia `TaskUpdate`

Parametr wyboru: `action`; polecenie domyślne: `update` (wywołanie bez `action` działa jak w MCP).

| Polecenie | Skutek | Parametry |
|---|---|---|
| `update` | zmiana pól, statusu i zależności jednego zadania, wielu zadań tak samo (`ids`) albo różnych zmian wielu zadań w jednej transakcji (`updates`); `status=deleted` zwraca plan usunięcia jak `plan` | `taskId`, `ids`, pola zadania, `updates`, `comment`, `done_summary`, `expect_rev` |
| `plan` | podgląd usunięcia: identyfikator planu, zadania tracące zależność albo zadanie nadrzędne, zadania ze wzmianką o usuwanym numerze; niczego nie zmienia | `taskId`, `ids` |
| `apply` | wykonanie planu: przeniesienie zadań do kosza sesji jako operacja `op-N` warstwy bezpieczeństwa | `plan_id` (wymagany), `intended` |
| `restore` | przywrócenie zadań z kosza razem ze zdjętymi powiązaniami | `taskId`, `ids` |

## Nazwy MCP a nazwy natywne

Nazwy czterech narzędzi i ich parametrów są zgodne z MCP. Różnice:

| MCP | Natywnie | Powód |
|---|---|---|
| `save_to` (`TaskList`) | usunięty | pełny wynik zapisuje rdzeń w `$DANACO_SESSION/native/results/work-N.txt` |
| `unchanged_since` z etag tekstu | `unchanged_since` z rewizją magazynu (`r12`) | odpowiedź bez renderowania |
| `cursor` nieprzezroczysty | `cursor` z wiersza „dalej” (`o20`) | krótszy zapis |
| widok domyślny `list` (`TaskList`) | widok domyślny `summary` | tańszy wynik; `view=list` daje widok MCP |
| `status=deleted` usuwa od razu | `status=deleted` zwraca plan; usuwa `action=apply` | usunięcie dwukrokowe z koszem sesji |
| kopia zadań w katalogu poza sesją (`NATIVE_SYNC`) | brak | zapis wyłącznie w katalogu sesji |
| tablica w katalogu wyników i `$DANACO_SESSION/tasks.md` | `$DANACO_SESSION/native/tasks/tasks.md` | zapis wyłącznie w `$DANACO_SESSION/native/` |
| zdarzenia podglądu `task` dla panelu Operatora (`preview.emit`) | obiekt `event` w polu `data` zdarzenia `result` (`kind`, `action`, `ids`, `rev`, `board_path`) | rdzeń doręcza dane strukturalne poza kontekstem agenta; osobny kanał podglądu nie istnieje |
| `taskId` wymagany (`TaskGet`, `TaskUpdate`) | `taskId` albo `ids` (w `TaskUpdate` także `updates`) | wywołanie MCP z samym `taskId` działa bez zmian |
| `done_when` wyłącznie jako tekst | tekst albo postać sprawdzalna | tekst działa jak w MCP |

Każdy parametr MCP czterech narzędzi ma odpowiednik o tej samej nazwie poza `save_to`. Zachowania MCP przeniesione bez zmian: wsad atomowy z `ref`, odrzucenie cyklu, ukrywanie zadań zamkniętych ponad `LIST_DONE_DAYS` dni, pusty wynik `0`, strony przez `offset` albo `cursor`, widok `timeline` z sumą `estimate_min` i odmową łączenia z `group_by`, `ids` bez `subject`, `description` i `expect_rev`, `done_summary` w tablicy.

## Usługi

| Usługa | Kierunek | Interfejs | Brak usługi |
|---|---|---|---|
| `tasks` | udostępniana (`createTasksService` z `api.ts`) | `get`, `list`, `ready`, `overdue`, `rev`, `update` (status, przypisanie, postęp, komentarz, podsumowanie); `update` ze statusem `completed` dla zadania ze sprawdzalnym `done_when` zgłasza `evidence_missing`, bo kontrolę dowodu wykonuje wyłącznie `TaskUpdate` (ustawienie `REQUIRE_EVIDENCE=0` znosi odmowę) | — |
| `verify` | używana | `evidence(taskId)` odpowiada `{ id, claim, passed, fresh, command? }[]` | zamknięcie zadania przechodzi z notą, `with_evidence` zwraca notę |
| `agents` | używana | `describe(przypisanie)` odpowiada `{ id, state, note? }` albo `null` | `with_work` zwraca notę |

Interfejs `agents` programu `tasks` przyjmuje przypisanie jako napis (numer agenta albo nazwa adresata), a programy przeglądu numer agenta; rozróżnienie wykonuje adapter w `native/services.ts`. Ujednolicenie wymaga wspólnej decyzji o postaci przypisania w programie `agents` i nie należy do tego katalogu.

## Pomiar względem MCP

Pomiar narzędziem `native/bench` (`bun bench/run.ts --only task-list,task-create,task-get,task-update,task-list-filled`), 7 pomiarów na scenariusz, mediana; czas MCP to czas wywołania, czas natywny to czas do doręczenia wyniku.

| Scenariusz | MCP (ms) | Natywne (ms) | Przyspieszenie | MCP (zn.) | Natywne (zn.) |
|---|---|---|---|---|---|
| `task-list` (lista pusta) | 0,90 | 0,32 | 2,79× | 165 | 12 |
| `task-create` | 1,91 | 0,70 | 2,71× | 315 | 17 |
| `task-get` | 0,99 | 0,29 | 3,47× | 253 | 39 |
| `task-update` | 1,82 | 0,75 | 2,41× | 308 | 19 |
| `task-list-filled` | 1,47 | 0,40 | 3,70× | 1822 | 247 |

Zwrot sterowania po stronie natywnej: 0,13–0,17 ms. Żadne narzędzie programu nie jest wolniejsze od MCP ani nie zwraca więcej znaków. `TaskDispatch` nie ma odpowiednika w MCP.

## Decyzje i ograniczenia

- Nazwa parametru przypisania w `TaskCreate`, `TaskList` i `TaskUpdate` jest przeniesiona ze schematu MCP; w opisach, wynikach i rekordzie zadania stosowane jest słowo „przypisanie” (pole `assignee`). Zmiana nazwy parametru wymaga zatwierdzenia przez Operatora.
- `Undo op-N` przywraca cały plik stanu sprzed usunięcia; tablica `tasks.md` wraca do stanu listy przy pierwszym odczycie listy po cofnięciu. Precyzyjne przywrócenie pojedynczych zadań daje `TaskUpdate action=restore`.
- Zapis stanu jest synchroniczny i trwa pojedyncze milisekundy; próby przejęcia blokady trzymanej przez inny żywy proces sesji trwają najwyżej `LOCK_WAIT_MS` (250 ms), potem wywołanie kończy się `ERR busy`.
- Złożoność cyklomatyczna funkcji programu według kontroli `complexityFindings` programu `verify`: najwyżej 14 (`buildChecks` w `list.ts`); `applyDependencies` rozbito z 17 na dwie funkcje.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
