---
name: task-list
description: "Zwraca przegląd listy zadań sesji: liczniki statusów z postępem i zadaniami gotowymi do podjęcia, a na żądanie wykaz z filtrami, tablicę, drzewo, oś terminów, kosz, jedno zadanie do podjęcia teraz albo ścieżkę krytyczną. Używaj, gdy pada „co zostało do zrobienia”, „co mam robić dalej”, „pokaż plan”, „które zadania są zablokowane”, „co jest po terminie”, oraz na początku tury pracy nad planem."
license: "Plik LICENSE pluginu task"
metadata:
  tool: TaskList
  plugin: task
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/task/tools/TaskList/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# TaskList — przegląd listy zadań sesji

## Do czego służy

`TaskList` odczytuje listę zadań sesji i zwraca jej zwięzły obraz. Wywołanie bez parametrów daje wiersz liczników `zadań 8 · ▶1 ○6 ✓1 · postęp 13% · r3` oraz zadania gotowe do podjęcia (status `pending`, bez otwartych zadań blokujących). Pozostałe widoki pokazują po wierszu na zadanie w postaci `#4 ○ low Temat [tag] czeka:#2 termin:RRRR-MM-DD`. Narzędzie wyłącznie czyta.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| stan planu: liczniki, postęp, zadania gotowe | `TaskList` bez parametrów |
| jedno zadanie do podjęcia teraz, z uzasadnieniem | `TaskList` z `next: true` |
| wykaz z filtrami, sortowaniem i stronami | `TaskList` z `view: "list"` |
| zadania usunięte, do przywrócenia | `TaskList` z `view: "trash"` |
| pełna karta i historia jednego zadania | `TaskGet` |
| zmiana statusu albo pól zadania | `TaskUpdate` |
| procesy działające w tle (`work-N`) | `Work` |
| terminy harmonogramu | `CronList` |
| przegląd całej sesji w jednym wyniku | `Status` |

## Polecenia i parametry

Narzędzie nie ma poleceń i nie ma parametrów wymaganych.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `status` | `pending`, `in_progress`, `completed`, `blocked`, `cancelled`, `open`, `all` | nie | Filtr statusu: wartość statusu, open (pending, in_progress, blocked) albo all. Domyślnie all. |
| `owner` | string albo integer | nie | Filtr po przypisaniu zadania: numer agenta albo nazwa adresata. Domyślnie brak. | <!-- nazwy-ok -->
| `tag` | string | nie | Filtr tagu: dokładna nazwa tagu. Domyślnie brak. |
| `view` | `summary`, `list`, `board`, `tree`, `timeline`, `trash` | nie | Widok: summary, list, board, tree, timeline albo trash (zadania usunięte, do przywrócenia przez TaskUpdate action=restore). Domyślnie summary. |
| `ready` | boolean | nie | Zwraca tylko zadania pending bez otwartych zadań blokujących. Domyślnie false. |
| `include_done` | boolean | nie | Pokazuje także zadania zamknięte ponad 7 dni temu. Domyślnie false. |
| `sort` | `priority`, `updated`, `created`, `id` | nie | Sortowanie: priority, updated, created albo id. Domyślnie id. |
| `order` | `asc`, `desc` | nie | Kierunek sortowania: asc albo desc. Domyślnie asc. |
| `group_by` | `status`, `owner`, `tag`, `priority` | nie | Grupowanie widoku list: status, przypisanie, tag albo priority. Domyślnie brak. | <!-- nazwy-ok -->
| `search` | string | nie | Tekst szukany w temacie, opisie i tagach (bez wielkości liter). Domyślnie brak. |
| `overdue` | boolean | nie | Zwraca tylko otwarte zadania po terminie due. Domyślnie false. |
| `changed_since` | integer | nie | Zwraca zadania zmienione po rewizji magazynu (liczba z r12 w wyniku). Domyślnie brak. |
| `limit` | integer | nie | Rozmiar strony widoku list albo liczba zadań gotowych w summary; 0 oznacza brak podziału. Domyślnie 0. |
| `offset` | integer | nie | Liczba pominiętych zadań widoku list. Domyślnie 0. |
| `cursor` | string | nie | Wskaźnik kolejnej strony widoku list z wiersza „dalej”. Domyślnie brak. |
| `next` | boolean | nie | Zwraca jedno zadanie do podjęcia teraz (priorytet, termin, liczba odblokowanych zadań) z uzasadnieniem. Domyślnie false. |
| `critical_path` | boolean | nie | Zwraca najdłuższy łańcuch zależności otwartych zadań z sumą estimate_min. Domyślnie false. |
| `fields` | array<string> | nie | Nazwy pól zwracanych dla każdego zadania zamiast wiersza. Domyślnie wiersz zadania. |
| `unchanged_since` | string | nie | Rewizja magazynu z poprzedniego wyniku (r12); zgodna zwraca samo potwierdzenie braku zmian bez renderowania. Domyślnie brak. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `compact`, `json`, `markdown` | nie | Postać wyniku: text (zwarta; compact to ta sama postać), json albo markdown. Domyślnie text. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Granice: `owner` do 80 znaków, `tag` do 40, `search` do 200, `limit` 0–10000, `cursor` w postaci `o<liczba>`, `fields` najwyżej 30 nazw. <!-- nazwy-ok -->

Znaczenie wartości i zależności:

- `view`: `summary` (liczniki i zadania gotowe), `list` (wiersz na zadanie; tu działają `sort`, `order`, `group_by`, `limit`, `offset`, `cursor`), `board` (zadania pod nagłówkami statusów, w sekcji według priorytetu), `tree` (zadania podrzędne pod nadrzędnymi według `parent_id`), `timeline` (grupy zadań otwartych `po terminie`, `dziś`, `ten tydzień`, grupa terminów dalszych, `bez terminu` oraz grupa `zamknięte`; przy grupie suma `estimate_min`, gdy większa od zera), `trash` (zadania usunięte z datą i planem usunięcia). `group_by` działa w `list`; w `board`, `tree`, `trash` i `summary` jest pomijany.
- Znaki statusu: `○` pending, `▶` in_progress, `✓` completed, `■` blocked, `✗` cancelled. Priorytet `normal` jest w wierszu pomijany. Człon `czeka:#2` wymienia otwarte zadania blokujące, `termin:` pole `due`.
- `status`: wartość statusu, `open` (pending, in_progress, blocked) albo `all`. Bez `status` zadania zamknięte ponad 7 dni temu są ukryte (liczbę dni ustawia Operator zmienną `DANACO_TOOLS_TASKS_LIST_DONE_DAYS`); pokazuje je `include_done: true` albo jawny `status`, także `all`.
- `ready: true` zostawia zadania `pending` bez otwartych blokad; `overdue: true` otwarte zadania po terminie; `search` szuka w temacie, opisie i tagach bez rozróżniania wielkości liter; `changed_since` przyjmuje liczbę z rewizji listy.
- `next: true` zwraca jedno zadanie wybrane według priorytetu, terminu i liczby zadań, które odblokowuje; `critical_path: true` zwraca najdłuższy łańcuch zależności otwartych zadań z sumą `estimate_min`, a z `verbosity: "verbose"` także wiersze zadań łańcucha. Oba pomijają filtry i widok: działają na całej liście.
- Strony widoku `list`: `limit` ustawia rozmiar strony, a wynik kończy wiersz `dalej: cursor=o4 (pozostało 3)`; wartość `cursor` podaje się w następnym wywołaniu.
- `fields` zamienia wiersz zadania na pary `pole=wartość` (nazwy pól jak w `TaskGet`, przypisanie to `owner`, gotowość `ready`; pole nieustawione jest pomijane); `verbosity: "quiet"` zwraca same numery (`#1 #2 #5`) w każdym widoku, także w `summary`; `verbosity: "verbose"` dopisuje pod widokiem wiersz liczników. <!-- nazwy-ok -->
- `group_by: "tag"` pokazuje zadanie z kilkoma tagami w każdej z ich grup; zadania bez tagu trafiają do grupy `bez tagu`, bez przypisania do `bez przypisania`.
- `unchanged_since`: rewizja listy z poprzedniego wyniku (`r3`); gdy jest równa bieżącej, wynik to `bez zmian r3`, inaczej zwykły widok.
- `format`: `text` (to samo co `compact`), `markdown` (wiersze jako lista wypunktowana `- …`, tytuły sekcji jako `## …`; widok `summary` bez zmian) albo `json` (obiekt `rev`, `total`, `items`, `next_cursor`; przy `next` obiekt `rev`, `next`, `reason`).

## Przykłady

Wyniki pochodzą z listy ośmiu zadań: #1 w toku, #8 zamknięte (termin RRRR-MM-DD), #3 i #4 czekają na #2, łańcuch #5, potem #6, potem #7.

Podsumowanie domyślne:

```json
{}
```

```text
zadań 8 · ▶1 ○6 ✓1 · postęp 13% · r3
gotowe 2:
#2 ○ high Zmienić format eksportu CSV
#5 ○ Błąd 500 przy pustym koszyku: odtworzenie błędu
```

Zadanie do podjęcia teraz:

```json
{ "next": true }
```

```text
#2 ○ high Zmienić format eksportu CSV — priorytet high, odblokowuje 2, gotowych 2
```

Wykaz otwartych zadań ze stronami:

```json
{ "view": "list", "status": "open", "sort": "priority", "order": "desc", "limit": 4 }
```

```text
#4 ○ low Opisać format w README czeka:#2 termin:RRRR-MM-DD
#7 ○ Błąd 500 przy pustym koszyku: test regresji czeka:#6
#6 ○ Błąd 500 przy pustym koszyku: poprawka czeka:#5
#5 ○ Błąd 500 przy pustym koszyku: odtworzenie błędu
dalej: cursor=o4 (pozostało 3)
```

Ścieżka krytyczna z wierszami zadań:

```json
{ "critical_path": true, "verbosity": "verbose" }
```

```text
ścieżka krytyczna (2, 90 min): #2 → #3
#2 ○ high Zmienić format eksportu CSV
#3 ○ Napisać testy eksportu CSV czeka:#2
```

Oś terminów (zadanie zamknięte trafia do grupy `zamknięte`, także z minionym terminem):

```json
{ "view": "timeline" }
```

```text
<grupa terminów dalszych> (1)
  #4 ○ low Opisać format w README czeka:#2 termin:RRRR-MM-DD
bez terminu (6) · 130 min
  #1 ▶ high Dodać walidację adresu e-mail w formularzu rejestracji [api,formularz]
  #2 ○ high Zmienić format eksportu CSV
  #3 ○ Napisać testy eksportu CSV czeka:#2
  #5 ○ Błąd 500 przy pustym koszyku: odtworzenie błędu
  #6 ○ Błąd 500 przy pustym koszyku: poprawka czeka:#5
  #7 ○ Błąd 500 przy pustym koszyku: test regresji czeka:#6
zamknięte (1)
  #8 ✓ Uzgodnić nazwy kolumn termin:RRRR-MM-DD
```

Tablica statusów:

```json
{ "view": "board" }
```

```text
▶ in_progress 1
  #1 high Dodać walidację adresu e-mail w formularzu rejestracji [api,formularz]
○ pending 6
  #2 high Zmienić format eksportu CSV
  #3 Napisać testy eksportu CSV czeka:#2
  #5 Błąd 500 przy pustym koszyku: odtworzenie błędu
  #6 Błąd 500 przy pustym koszyku: poprawka czeka:#5
  #7 Błąd 500 przy pustym koszyku: test regresji czeka:#6
  #4 low Opisać format w README czeka:#2 termin:RRRR-MM-DD
✓ completed 1
  #8 Uzgodnić nazwy kolumn termin:RRRR-MM-DD
```

Kosz po usunięciu zadania #2 (`TaskUpdate` z `action: "apply"`):

```json
{ "view": "trash" }
```

```text
#2 Zmienić format eksportu CSV (usunięto 2026-11-20T01:08, plan-1)
```

Odczyt warunkowy:

```json
{ "unchanged_since": "r3" }
```

```text
bez zmian r3
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`. Długą listę zawężaj filtrem albo stronami zamiast podnosić limit.
- Narzędzie wyłącznie czyta stan listy z `$DANACO_SESSION/native/tasks/store.json`: niczego nie zmienia, więc nie ma podglądu ani cofania.
- Człon `r3` wiersza liczników to rewizja listy; rośnie przy każdej zmianie dowolnego zadania.
- Podsumowanie pokazuje najwyżej 10 zadań gotowych (najpilniejsze najpierw, nadwyżka jako `… +N`); liczbę ustawia `limit` albo zmienna Operatora `DANACO_CODE_CLI_TOOLS_TASKS_READY_LIMIT`.

## Pułapki i typowe błędy

- `ERR invalid_argument: Parametr group_by nie łączy się z view=timeline. Grupowanie działa w view=list.` — grupowanie dotyczy wyłącznie widoku `list`.
- `sort`, `order`, `limit`, `offset` i `cursor` działają w widoku `list`; w `summary` parametr `limit` ogranicza liczbę zadań gotowych.
- Pusta lista (także po filtrach) zwraca w `summary` `0 · rN`, pusty widok i pusty kosz `0`; nie są to błędy.
- Zadanie zamknięte ponad 7 dni temu znika z widoków bez `status`; pokazuje je `include_done: true` albo jawny `status`.
- `status: "deleted"` nie istnieje w filtrze: zadania usunięte pokazuje wyłącznie `view: "trash"`.
- Zadania gotowe to nie wszystkie otwarte: zadanie z otwartym zadaniem blokującym pojawi się dopiero po jego zamknięciu.
- `format: "json"` przy limicie 1000 znaków ucina obiekt w połowie; pełny plik wskazuje wiersz `[pominięto N zn.; pełny wynik: …]`.

## Narzędzia powiązane

- `TaskGet` — pełna karta i historia zadania o numerze z wykazu.
- `TaskUpdate` — zmiana statusu wybranego zadania; przywraca zadania z widoku `trash`.
- `TaskCreate` — dopisuje zadania do listy.
- `TaskDispatch` — przekazuje agentom zadania gotowe, czyli te z sekcji `gotowe`.
- `Status` — przegląd sesji łączący listę zadań z zadaniami w tle, agentami i terminami.
- `Work` — wykaz procesów w tle; lista zadań jest planem, a nie wykazem procesów.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
