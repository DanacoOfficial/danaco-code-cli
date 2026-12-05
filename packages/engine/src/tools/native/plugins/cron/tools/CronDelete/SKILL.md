---
name: cron-delete
description: "Usuwa zadania terminowe sesji do kosza sesji (wiele zadań przez podgląd z identyfikatorem planu), a także wstrzymuje je bez usuwania i wznawia. Używaj, gdy pada „usuń to przypomnienie”, „przestań to uruchamiać”, „wstrzymaj harmonogram na czas wdrożenia”, „wznów zadanie”, „wyczyść wszystkie zaplanowane zadania”."
license: "Plik LICENSE pluginu cron"
metadata:
  tool: CronDelete
  plugin: cron
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/cron/tools/CronDelete/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


# CronDelete — usunięcie, wstrzymanie i wznowienie zadań terminowych

## Do czego służy

`CronDelete` kończy albo zawiesza działanie zadań harmonogramu sesji. Polecenie `delete` przenosi definicję zadania do kosza sesji i anuluje jego terminy; jedno zadanie usuwa od razu (`usunięto cron-1 (op-3, przywraca Undo)`), a wiele zadań oraz wszystkie zadania dopiero po podglądzie z identyfikatorem planu. Polecenie `pause` wstrzymuje zadania aktywne bez usuwania, a `resume` je wznawia z terminem liczonym od chwili wznowienia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| trwałe zakończenie zadania terminowego | `CronDelete` (`delete`) |
| czasowe zawieszenie terminów | `CronDelete` z `action: "pause"`, potem `action: "resume"` |
| przywrócenie usuniętego zadania | `Undo` z numerem operacji `op-N` |
| identyfikatory i stan zadań przed usunięciem | `CronList` |
| nowe zadanie albo zmiana harmonogramu (usunięcie i utworzenie od nowa) | `CronCreate` |
| zatrzymanie trwającego uruchomienia `work-N` bez usuwania zadania | `Work` z `action: "stop"` |
| usunięcie zadań z listy planu pracy | `TaskUpdate` |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `delete`).

### `delete`

usuwa zadania do kosza sesji; kolejne terminy nie są uruchamiane

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet (identyfikator i stan), normal albo verbose (z akcją i limitami). Domyślnie normal. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia w postaci pole=wartość. Domyślnie wiersz zwięzły. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `id` | string | nie | Identyfikator zadania (cron-N). Domyślnie brak. |
| `ids` | array<string> | nie | Identyfikatory wielu zadań; usunięcie więcej niż jednego wymaga podglądu i plan_id. Domyślnie brak. |
| `all` | boolean | nie | Obejmuje wszystkie zadania sesji; usunięcie wymaga podglądu i plan_id. Domyślnie false. |
| `plan_id` | string | nie | Identyfikator planu z podglądu usunięcia wielu zadań; wykonuje plan. Domyślnie brak. |

### `pause`

wstrzymuje zadania aktywne bez usuwania; terminy z czasu wstrzymania przepadają

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet (identyfikator i stan), normal albo verbose (z akcją i limitami). Domyślnie normal. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia w postaci pole=wartość. Domyślnie wiersz zwięzły. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `id` | string | nie | Identyfikator zadania (cron-N). Domyślnie brak. |
| `ids` | array<string> | nie | Identyfikatory wielu zadań; usunięcie więcej niż jednego wymaga podglądu i plan_id. Domyślnie brak. |
| `all` | boolean | nie | Obejmuje wszystkie zadania sesji; usunięcie wymaga podglądu i plan_id. Domyślnie false. |

### `resume`

wznawia zadania wstrzymane; następny termin liczony od chwili wznowienia

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet (identyfikator i stan), normal albo verbose (z akcją i limitami). Domyślnie normal. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia w postaci pole=wartość. Domyślnie wiersz zwięzły. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `id` | string | nie | Identyfikator zadania (cron-N). Domyślnie brak. |
| `ids` | array<string> | nie | Identyfikatory wielu zadań; usunięcie więcej niż jednego wymaga podglądu i plan_id. Domyślnie brak. |
| `all` | boolean | nie | Obejmuje wszystkie zadania sesji; usunięcie wymaga podglądu i plan_id. Domyślnie false. |

Znaczenie wartości i zależności:

- Każde polecenie wymaga dokładnie jednego z `id`, `ids`, `all`; wyjątkiem jest `delete` z `plan_id`, które wykonuje zapisany plan.
- `delete` z `id` albo z `ids` o jednym identyfikatorze (powtórzenia się nie liczą): usunięcie natychmiastowe jednego zadania. `delete` z `ids` wskazującym więcej niż jedno zadanie albo z `all: true`: wynik to podgląd `plan-N: podgląd usunięcia 2 zadań; wykonanie: plan_id=plan-N` z wierszem na zadanie; usunięcie następuje dopiero po wywołaniu z `plan_id`.
- Plan jest jednorazowy (`plan_used`), traci ważność po zmianie definicji zadań, których dotyczy (`plan_stale`, np. po `pause`), i po upływie czasu ważności planu (`plan_expired`).
- `pause` i `resume` z `ids` albo `all` działają od razu, bez planu. `pause` działa na zadania w stanie `active`; terminy z czasu wstrzymania przepadają. `resume` działa na zadania w stanie `paused`; następny termin jest liczony od chwili wznowienia. Zadanie w innym stanie zwraca `bez zmian (inny stan): cron-2`.
- Usunięcie zadania wysyła sygnał zatrzymania także jego uruchomieniu, które właśnie trwa; wynik dopisuje wtedy `zatrzymano work-N`. Samo uruchomienie, bez usuwania zadania, zatrzymuje `Work`.

## Przykłady

Wstrzymanie i wznowienie:

```json
{ "action": "pause", "id": "cron-2" }
```

```text
wstrzymano cron-2
```

```json
{ "action": "resume", "id": "cron-2" }
```

```text
wznowiono cron-2 następne 01:21:40
```

Usunięcie jednego zadania:

```json
{ "id": "cron-1" }
```

```text
usunięto cron-1 (op-1, przywraca Undo)
```

Usunięcie dwóch zadań: podgląd, potem wykonanie planu:

```json
{ "ids": ["cron-2", "cron-3"] }
```

```text
plan-1: podgląd usunięcia 2 zadań; wykonanie: plan_id=plan-1
  cron-2 [zmiany] active every 10m następne 01:21:40
  cron-3 active 30 8 * * mon-fri następne 08:30
```

```json
{ "plan_id": "plan-1" }
```

```text
usunięto 2: cron-2, cron-3 (op-2, przywraca Undo)
```

Plan po zmianie definicji zadania (wstrzymanie po podglądzie):

```json
{ "plan_id": "plan-1" }
```

```text
ERR plan_stale: Plan plan-1 jest nieaktualny, pliki zmieniły się po podglądzie: $DANACO_SESSION/native/cron/tasks/cron-3.json. Wykonaj podgląd ponownie.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Usunięcie wielu zadań ma dwa kroki: podgląd z planem, potem wykonanie z `plan_id`. Podgląd niczego nie zmienia.
- Wykonanie usunięcia pyta o zgodę Code CLI. Definicje trafiają do kosza sesji jedną operacją `op-N`; przywraca je `Undo` (operację wielu zadań przez podgląd z `plan_id`), a przywrócone zadanie aktywne odzyskuje termin przy najbliższym wywołaniu dowolnego narzędzia rodziny.
- `pause` i `resume` nie usuwają niczego i nie wymagają planu.

## Pułapki i typowe błędy

- `ERR invalid_argument: Wymagane jest dokładnie jedno z pól id, ids, all.` — wywołanie bez celu albo z dwoma naraz (`id` i `all`).
- `ERR not_found: Brak zadań: cron-55. Wykaz zadań zwraca CronList.` — błędny identyfikator; żadne zadanie z listy nie zostaje wtedy usunięte.
- `ERR permission_denied: Brak zgody na usunięcie zadań.` — odmowa zgody Code CLI.
- `ERR plan_stale` albo `ERR plan_used` — definicja zadania zmieniła się po podglądzie albo plan już wykonano; wykonaj podgląd ponownie.
- `all: true` przy pustym harmonogramie zwraca `brak zadań`, bez planu.
- Samo `ids` z dwoma zadaniami niczego nie usuwa: wynik to podgląd, a usunięcie wymaga drugiego wywołania z `plan_id`.
- `bez zmian (inny stan): cron-2` — `resume` zadania aktywnego albo `pause` zadania wstrzymanego; nie jest to błąd.
- Do krótkiej przerwy służy `pause`: zadanie utworzone od nowa dostaje nowy identyfikator, pusty licznik uruchomień i pustą historię.

## Narzędzia powiązane

- `CronList` — identyfikatory, stan i następne terminy zadań przed zmianą.
- `CronCreate` — tworzy zadania; zmiana harmonogramu oznacza usunięcie i utworzenie zadania od nowa.
- `Undo` — przywraca z kosza sesji definicje usunięte operacją `op-N`.
- `Work` — zatrzymuje pojedyncze uruchomienie `work-N` bez usuwania zadania.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
