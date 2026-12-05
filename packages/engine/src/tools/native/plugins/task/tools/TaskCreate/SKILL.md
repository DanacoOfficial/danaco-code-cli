---
name: task-create
description: "Tworzy zadanie albo atomowy wsad zadań na liście zadań sesji: temat, opis, priorytet, tagi, termin, zależności, kryterium ukończenia, zakres zapisu i budżet wykonawcy; także z szablonu. Używaj, gdy pada „rozpisz plan pracy”, „dodaj zadanie”, „podziel to na kroki”, „zapisz, co zostało do zrobienia”, „utwórz zadania z zależnościami”, oraz na początku pracy złożonej z co najmniej trzech etapów."
license: "Plik LICENSE pluginu task"
metadata:
  tool: TaskCreate
  plugin: task
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/task/tools/TaskCreate/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# TaskCreate — nowe zadania na liście sesji

## Do czego służy

`TaskCreate` dopisuje do listy zadań sesji jedno zadanie albo wsad do 200 zadań tworzony atomowo: błąd dowolnej pozycji nie zostawia żadnego zadania. Zadania we wsadzie wskazują się nazwami lokalnymi `ref`, więc zależności powstają w tym samym wywołaniu. Wynik to numer i status (`#12 pending`), a dla wsadu zakres numerów (`#12-#19 (8)`; dwa zadania albo numery nieciągłe jako `#8 #9 (2)`). Lista jest planem pracy widocznym dla Operatora jako tablica `tasks.md`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| nowe zadanie albo plan złożony z wielu zadań z zależnościami | `TaskCreate` |
| typowy układ „zmiana, testy, przegląd” albo „odtworzenie, poprawka, test regresji” | `TaskCreate` z `template` |
| zmiana statusu, pól albo zależności istniejącego zadania, usunięcie zadania | `TaskUpdate` |
| przegląd listy, wybór następnego zadania | `TaskList` |
| pełna karta jednego zadania z historią | `TaskGet` |
| przekazanie gotowych zadań agentom w tle | `TaskDispatch` |
| czynność o wyznaczonej porze albo przypomnienie | `CronCreate` |
| polecenie działające w tle (`work-N`) | `Bash`; lista zadań nie uruchamia niczego |

## Polecenia i parametry

Narzędzie nie ma poleceń. Wywołanie ma jedną z trzech postaci: pojedyncze zadanie (`subject` i pola zadania), wsad (`tasks`) albo szablon (`template` z `subject` jako przedrostkiem tematów). Postaci `subject` z `tasks` oraz `template` z `tasks` wykluczają się.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `subject` | string | nie | Temat zadania; z parametrem template przedrostek tematów szablonu. Domyślnie brak (wymagany, gdy tasks i template są pominięte). |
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
| `status` | `pending`, `in_progress`, `completed`, `blocked`, `cancelled` | nie | Status początkowy zadania. Domyślnie pending. |
| `tags` | array<string> | nie | Tagi zadania (najwyżej 20; litery, cyfry, . : / # + @ -). Domyślnie brak. |
| `blockedBy` | array<string,integer> | nie | Numery zadań blokujących albo ref z wsadu (to zadanie czeka na ich zamknięcie). Domyślnie brak. |
| `blocks` | array<string,integer> | nie | Numery zadań albo ref z wsadu czekających na zamknięcie tego zadania. Domyślnie brak. |
| `ref` | string | nie | Lokalna nazwa zadania we wsadzie (litera, potem litery, cyfry, _ . -). Domyślnie brak. |
| `tasks` | array<object> | nie | Wsad do 200 zadań z polami jak w trybie pojedynczym. Domyślnie brak. |
| `dedupe` | boolean | nie | Zwraca istniejące otwarte zadanie o tym samym temacie zamiast kopii. Domyślnie false (ustawienie DANACO_TOOLS_TASKS_DEDUPE). |
| `template` | string | nie | Nazwa szablonu wsadu: change (zmiana, testy, przegląd), bugfix albo szablon zapisany w sesji; pozostałe pola wywołania są wartościami domyślnymi zadań. Domyślnie brak. |
| `save_template` | string | nie | Zapisuje wsad tasks jako szablon sesji o tej nazwie i tworzy zadania. Domyślnie brak. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `compact`, `json`, `markdown` | nie | Postać wyniku: text (zwarta; compact to ta sama postać), json albo markdown. Domyślnie text. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Granice: `subject` 1–300 znaków, `description` do 20000, `activeForm` i tekst `done_when` do 400, `owner` do 80, `estimate_min` 0–100000, `progress` 0–100, `write_scope` i `work_ids` najwyżej 50 pozycji, `blockedBy` i `blocks` najwyżej 200, tag do 40 znaków, `due` w postaci `RRRR-MM-DD` albo `RRRR-MM-DDTGG:MM[:SS]`, `template` i `save_template` w postaci `[a-z][a-z0-9_-]{0,30}`. <!-- nazwy-ok -->

Znaczenie wartości i zależności:

- `status`: `pending` (domyślnie), `in_progress`, `completed`, `blocked`, `cancelled`. Znaki statusu w wynikach innych narzędzi rodziny: `○` pending, `▶` in_progress, `✓` completed, `■` blocked, `✗` cancelled.
- `blockedBy`, `blocks`, `parent_id`: numery istniejących zadań albo `ref` z tego samego wsadu. Zależność tworząca cykl daje `ERR cycle`.
- `done_when`: tekst albo obiekt z dokładnie jednym z pól `command` (z `expect_exit`) lub `evidence`. Postać sprawdzalna powoduje, że zamknięcie zadania wymaga aktualnego dowodu zapisanego narzędziem `EvidenceRecord`.
- `write_scope` i `budget` (`tokens`, `minutes`, `cost`) są danymi dla `TaskDispatch`: zadanie bez zakresu zapisu nie trafi do agenta wykonującego zmiany.
- `template`: `change` (zmiana, testy, przegląd), `bugfix` (odtworzenie błędu, poprawka, test regresji) albo szablon zapisany w sesji; `subject` daje przedrostek `<subject>: `, a pozostałe pola wywołania są wartościami domyślnymi każdego zadania szablonu (pole zapisane w szablonie ma pierwszeństwo, `ref` wywołania jest pomijany). Szablon sesji o nazwie `change` albo `bugfix` zastępuje wbudowany.
- `save_template` wymaga wsadu `tasks`; zapisuje go w `$DANACO_SESSION/native/tasks/templates/<nazwa>.json` i tworzy zadania.
- `dedupe: true` zwraca istniejące otwarte zadanie o tym samym temacie (porównanie bez wielkości liter i skrajnych odstępów, także między pozycjami wsadu) zamiast kopii: `#1 pending (istniejące)`, we wsadzie `istniejące: #1`. Status w tym wierszu to bieżący status istniejącego zadania, na przykład `#1 in_progress (istniejące)`.
- `verbosity: "verbose"` dopisuje do wyniku wsadu mapę `ref=#numer`; `quiet` zostawia sam pierwszy wiersz.
- `format: "json"` zwraca obiekt `{ids, created, rev}`; `markdown` daje ten sam tekst co `text`.
- Limity: 500 zadań na liście (zmienna Operatora `DANACO_TOOLS_TASKS_MAX`), 20 tagów na zadanie, `metadata` do 8192 znaków po serializacji.

## Przykłady

Pojedyncze zadanie:

```json
{ "subject": "Dodać walidację adresu e-mail w formularzu rejestracji", "description": "Moduł src/forms/register.ts; adresy bez domeny mają być odrzucane.", "priority": "high", "tags": ["api", "formularz"], "activeForm": "Dodaję walidację adresu", "estimate_min": 40 }
```

```text
#1 pending
```

Wsad z zależnościami przez `ref`, kryterium sprawdzalnym i zakresem zapisu:

```json
{ "tasks": [ { "ref": "impl", "subject": "Zmienić format eksportu CSV", "priority": "high", "estimate_min": 60, "write_scope": ["/projekt/src/export"] }, { "ref": "test", "subject": "Napisać testy eksportu CSV", "blockedBy": ["impl"], "estimate_min": 30, "done_when": { "command": "bun test export", "expect_exit": 0 } }, { "ref": "doc", "subject": "Opisać format w README", "blockedBy": ["impl"], "due": "RRRR-MM-DD" } ], "verbosity": "verbose" }
```

```text
#2-#4 (3)
ref: impl=#2 test=#3 doc=#4
```

Wsad z szablonu `bugfix` (trzy zadania połączone zależnościami: odtworzenie błędu, poprawka, test regresji):

```json
{ "template": "bugfix", "subject": "Błąd 500 przy pustym koszyku" }
```

```text
#5-#7 (3)
```

Ochrona przed kopią:

```json
{ "subject": "Dodać walidację adresu e-mail w formularzu rejestracji", "dedupe": true }
```

```text
#1 pending (istniejące)
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Stan listy leży w `$DANACO_SESSION/native/tasks/store.json`, a tablica dla Operatora w `$DANACO_SESSION/native/tasks/tasks.md`; każda zmiana podnosi rewizję listy (`r3`).
- Kontrole wejścia działają przed zapisem: wsad jest atomowy, błąd nie zostawia utworzonych zadań.
- Narzędzie wyłącznie dopisuje zadania: nie zmienia i nie usuwa istniejących, więc nie ma podglądu ani alarmu. Zadanie utworzone omyłkowo usuwa `TaskUpdate` (plan, wykonanie, kosz sesji).
- Zadanie nie uruchamia żadnej pracy: jest zapisem planu.

## Pułapki i typowe błędy

- `ERR invalid_argument: Pole subject nie może być puste.` — wywołanie bez `subject`, `tasks` i `template`.
- `ERR not_found: Pole blockedBy wskazuje nieistniejące zadanie albo ref: 99.` — numer spoza listy albo `ref` spoza tego wsadu.
- `ERR evidence_missing: Zadanie „…” ze sprawdzalnym done_when nie może powstać jako completed.` — utwórz zadanie otwarte, zapisz dowód (`EvidenceRecord`) i zamknij je przez `TaskUpdate`.
- `ERR invalid_argument: Parametr save_template wymaga wsadu tasks.` — szablon zapisuje się wyłącznie z wsadu.
- `ERR invalid_argument: Parametry subject i tasks wykluczają się.` — pola zadań podaje się w elementach `tasks`.
- `ERR invalid_argument: Parametry template i tasks wykluczają się.` — szablon tworzy własny wsad.
- `ERR invalid_argument: Pole done_when w postaci obiektu wymaga dokładnie jednego z pól: command albo evidence.`
- `ERR cycle: Zależność tworzy cykl: #8 → #9 → #8. Usuń jedną z zależności cyklu.`
- `ERR not_found: Brak szablonu brak. Szablony wbudowane: change, bugfix; własny zapisuje save_template.`
- `ERR limit: Lista przekroczyłaby limit 500 zadań.` — usuń zamknięte zadania albo poproś Operatora o wyższy limit.
- `ERR busy: Magazyn zadań jest zajęty przez inny proces.` — plik stanu zapisuje inny proces sesji; ponów wywołanie.
- Jedno zadanie na jeden sprawdzalny wynik: zadanie „zrobić wszystko” nie daje się zamknąć ani przekazać agentowi.

## Narzędzia powiązane

- `TaskUpdate` — zmienia status, pola i zależności utworzonych zadań oraz usuwa je dwukrokowo.
- `TaskList` — przegląd listy i wybór zadania gotowego do podjęcia.
- `TaskGet` — pełna karta zadania z historią zmian.
- `TaskDispatch` — przekazuje gotowe zadania agentom; korzysta z pól `write_scope` i `budget`.
- `EvidenceRecord` — zapisuje dowód wymagany do zamknięcia zadania ze sprawdzalnym `done_when`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
