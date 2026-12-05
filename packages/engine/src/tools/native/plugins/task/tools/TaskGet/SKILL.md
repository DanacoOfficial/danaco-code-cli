---
name: task-get
description: "Zwraca kartę jednego albo wielu zadań listy sesji: status, priorytet, przypisanie, postęp, zależności, kryterium ukończenia, zakres zapisu, podsumowanie i historię zmian; na żądanie także dowody i stan powiązanych zadań w tle. Używaj, gdy pada „pokaż szczegóły zadania”, „na co czeka to zadanie”, „co się zmieniło w zadaniu”, „jakie jest kryterium ukończenia”, oraz przed zmianą zadania z kontrolą rewizji."
license: "Plik LICENSE pluginu task"
metadata:
  tool: TaskGet
  plugin: task
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/task/tools/TaskGet/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


# TaskGet — karta zadania z historią

## Do czego służy

`TaskGet` odczytuje pełne dane wskazanych zadań listy sesji. Wynik to karta bez pustych pól: wiersz nagłówka `#2 ✓ high Temat @przypisanie 30% · rev 3`, a pod nim wyłącznie pola ustawione (`czeka na`, `blokuje`, `ukończone, gdy`, `szacunek`, `zakres zapisu`, `podsumowanie`, `historia`). Z parametrem `fields` zamiast karty wraca wiersz `#12 status=pending priority=high`. Narzędzie wyłącznie czyta.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| pełne dane i historia wskazanego zadania | `TaskGet` |
| wybrane pola kilku zadań jednym wywołaniem | `TaskGet` z `ids` i `fields` |
| czy zadanie zmieniło się od ostatniego odczytu | `TaskGet` z `unchanged_since` |
| przegląd wielu zadań, filtry, zadania gotowe, następne zadanie | `TaskList` |
| zmiana zadania | `TaskUpdate` |
| dowody ukończenia i ich aktualność dla całego projektu | `EvidenceVerify` |
| stan i wyjście zadania w tle `work-N` | `Work` |

## Polecenia i parametry

Narzędzie nie ma poleceń. Wymagany jest `taskId` albo `ids`; oba można łączyć.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `taskId` | string albo integer | nie | Numer zadania (do 9 cyfr). Domyślnie brak (wymagany, gdy ids jest pominięty). |
| `ids` | array<string,integer> | nie | Dodatkowe numery zadań w tym samym wywołaniu. Domyślnie brak. |
| `history` | `none`, `last`, `full` | nie | Zakres historii: none, last (ostatni wpis) albo full. Domyślnie last. |
| `since_rev` | integer | nie | Zwraca wpisy historii nowsze niż podana rewizja zadania; 0 wyłącza filtr. Domyślnie 0. |
| `with_blockers` | boolean | nie | Dopisuje status i temat zadań blokujących. Domyślnie false. |
| `with_evidence` | boolean | nie | Dopisuje dowody powiązane z zadaniem i ich aktualność (usługa verify). Domyślnie false. |
| `with_work` | boolean | nie | Dopisuje stan zadań w tle z work_ids oraz stan przypisanego agenta (usługa agents). Domyślnie false. |
| `fields` | array<string> | nie | Nazwy pól do zwrócenia zamiast karty (na przykład status, priority, blockedBy). Domyślnie wszystkie. |
| `unchanged_since` | string | nie | Rewizja magazynu z poprzedniego wyniku (r12); bez zmian zadań zwraca samo potwierdzenie. Domyślnie brak. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `compact`, `json`, `markdown` | nie | Postać wyniku: text (zwarta; compact to ta sama postać), json albo markdown. Domyślnie text. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Znaczenie wartości i zależności:

- `history`: `last` (domyślnie; ostatni wpis w jednym wierszu), `full` (wszystkie zachowane wpisy, najwyżej 50 na zadanie; limit ustawia Operator zmienną `DANACO_TOOLS_TASKS_HISTORY_KEEP`), `none`. Bez `history` przy `verbosity: "verbose"` obowiązuje `full`. `since_rev` zawęża wpisy do nowszych niż podana rewizja zadania. Zadanie bez zmian od utworzenia nie ma wiersza historii.
- `with_blockers` dopisuje do wiersza `czeka na` status i temat każdego zadania blokującego: `czeka na: #2 ○ Zmienić format eksportu CSV`. Bez tego parametru zamknięte zadanie blokujące ma znak `✓` przy numerze (`#1✓`).
- `with_evidence` dopisuje wiersz `dowody: …` (albo `dowody: brak`; bez usługi verify `dowody: pominięto, brak usługi verify`); `with_work` dopisuje wiersze `w tle: work-N <stan> <narzędzie>` dla pola `work_ids` zadania oraz wiersz `agent: …`, gdy usługa agents zna przypisanie.
- `fields`: nazwy pól zadania, na przykład `status`, `priority`, `blockedBy`, `blocks`, `ready`, `owner` (przypisanie), `tags`, `due`, `progress`, `rev`, `history`; listy wracają w zapisie JSON (`blocks=["2","3"]`). Pole nieustawione albo nieznane jest pomijane bez błędu. <!-- nazwy-ok -->
- `verbosity`: `quiet` zwraca sam wiersz zadania bez karty; `verbose` włącza `with_blockers` i pełną historię.
- `format`: `json` zwraca obiekt `{rev, tasks}` z polami zadań; `markdown` daje ten sam tekst co `text`.
- `unchanged_since`: rewizja listy z poprzedniego wyniku (`r12`); gdy żadne ze wskazanych zadań nie zmieniło się od tej rewizji, wynik to `bez zmian rN` z bieżącą rewizją listy.
- Znaki statusu: `○` pending, `▶` in_progress, `✓` completed, `■` blocked, `✗` cancelled. Człon `rev N` to rewizja zadania przyjmowana przez `expect_rev` narzędzia `TaskUpdate`.

## Przykłady

Wyniki pochodzą z listy: #1 „Zmienić format eksportu CSV” (zamknięte), #2 i #3 czekające na #1, #4 bez zależności.

Pełna historia zamkniętego zadania:

```json
{ "taskId": 1, "history": "full" }
```

```text
#1 ✓ high Zmienić format eksportu CSV @agent-1 30% · rev 3
blokuje: #2 #3
podsumowanie: Eksport zapisuje średnik jako separator; 14 testów zielonych
szacunek: 60 min
zakres zapisu: /projekt/src/export
historia:
  r2 2026-11-20T01:07 status pending→in_progress, assignee agent-1, progress 30
  r3 2026-11-20T01:07 status in_progress→completed, done_summary Eksport zapisuje średnik jako separator; 14 testów zielonych
```

Wybrane pola trzech zadań:

```json
{ "taskId": 4, "ids": [1, 3], "fields": ["status", "priority", "blockedBy", "blocks"] }
```

```text
#4 status=pending priority=high blockedBy=[] blocks=[]
#1 status=completed priority=high blockedBy=[] blocks=["2","3"]
#3 status=pending priority=normal blockedBy=["1"] blocks=[]
```

Zadania blokujące z tematem i statusem:

```json
{ "taskId": 2, "with_blockers": true, "history": "full", "verbosity": "verbose" }
```

```text
#2 ○ Napisać testy eksportu CSV · rev 1
czeka na: #1 ✓ Zmienić format eksportu CSV
ukończone, gdy: polecenie `bun test export` z kodem 0
szacunek: 30 min
```

Karta z dowodami (zadanie bez zadań w tle w `work_ids`):

```json
{ "taskId": 1, "with_evidence": true, "with_work": true }
```

```text
#1 ✓ high Zmienić format eksportu CSV @agent-1 30% · rev 3
blokuje: #2 #3
podsumowanie: Eksport zapisuje średnik jako separator; 14 testów zielonych
szacunek: 60 min
zakres zapisu: /projekt/src/export
dowody: brak
historia: r3 2026-11-20T01:07 status in_progress→completed, done_summary Eksport zapisuje średnik jako separator; 14 testów zielonych
```

Odczyt warunkowy po rewizji listy `r4`:

```json
{ "taskId": 2, "unchanged_since": "r4" }
```

```text
bez zmian r4
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta stan listy z `$DANACO_SESSION/native/tasks/store.json`: niczego nie zmienia, więc nie ma podglądu ani cofania.
- Odczyt nie używa blokady pliku stanu i nie koliduje z zapisem innych narzędzi rodziny.

## Pułapki i typowe błędy

- `ERR invalid_argument: Podaj taskId albo ids.` — wywołanie bez numeru zadania; numery podaje `TaskList`.
- `ERR not_found: Brak zadań: #77. Numery zadań podaje TaskList.` — numer spoza listy albo zadanie usunięte (kosz pokazuje `TaskList` z `view: "trash"`).
- Domyślna historia to jeden ostatni wpis; pełny przebieg zmian wymaga `history: "full"`.
- Wiersz `czeka na: #2` nie mówi, czy zadanie blokujące jest zamknięte; status podaje `with_blockers: true` albo znak `✓` przy numerze.
- Rewizja zadania (`rev 3`) i rewizja listy (`r6`) to różne liczby: pierwszą przyjmuje `expect_rev` w `TaskUpdate`, drugą `unchanged_since`.
- Do przeglądu wielu zadań tańszy jest `TaskList`: jedno wywołanie daje liczniki i zadania gotowe.

## Narzędzia powiązane

- `TaskList` — wykaz i filtry; podaje numery zadań dla `TaskGet`.
- `TaskUpdate` — zmienia zadanie; `expect_rev` przyjmuje rewizję z karty.
- `TaskCreate` — tworzy zadania, których karty zwraca `TaskGet`.
- `EvidenceVerify` — sprawdza aktualność dowodów wymaganych przez sprawdzalne kryterium ukończenia.
- `Work` — stan zadań w tle wymienionych w polu `work_ids` zadania.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
