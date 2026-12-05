---
name: cron-list
description: "Zwraca wykaz zadań terminowych sesji: stan, harmonogram, następny termin i wynik ostatniego uruchomienia, a dla wskazanego zadania akcję, limity i historię ostatnich uruchomień z plikami wyjścia. Używaj, gdy pada „jakie mam zaplanowane zadania”, „kiedy następne uruchomienie”, „czy przypomnienie jest ustawione”, „co zwróciło ostatnie uruchomienie”, „dlaczego zadanie się nie wykonało”, oraz przed wstrzymaniem albo usunięciem zadania."
license: "Plik LICENSE pluginu cron"
metadata:
  tool: CronList
  plugin: cron
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/cron/tools/CronList/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# CronList — wykaz zadań terminowych i historia uruchomień

## Do czego służy

`CronList` odczytuje harmonogram sesji. Bez parametrów zwraca po wierszu na zadanie: `cron-2 [zmiany] active every 10m następne 22:52:34 ostatnie 0`, gdzie `ostatnie` to kod wyjścia ostatniego uruchomienia polecenia albo godzina ostatniego przypomnienia. Z parametrem `id` dodaje akcję zadania, limity i ostatnie 5 uruchomień z wyzwalaczem, wynikiem, czasem trwania, identyfikatorem `work-N` i plikiem wyjścia. Narzędzie wyłącznie czyta.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| wykaz zadań terminowych i ich następnych terminów | `CronList` |
| historia uruchomień jednego zadania | `CronList` z `id` |
| stan po uruchomieniach wyciszonych parametrem `deliver` | `CronList` z `id` |
| nowe zadanie albo uruchomienie od razu | `CronCreate` |
| wstrzymanie, wznowienie, usunięcie | `CronDelete` |
| pełne wyjście jednego uruchomienia `work-N` | `Work` z `action: "result"` |
| procesy działające w tle | `Work` |
| lista zadań planu pracy | `TaskList` |

## Polecenia i parametry

Narzędzie nie ma poleceń i nie ma parametrów wymaganych.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `state` | `all`, `active`, `paused`, `completed`, `expired` | nie | Filtr stanu: all, active, paused, completed, expired. Domyślnie all. |
| `id` | string | nie | Identyfikator zadania (cron-N), którego szczegóły i historia mają zostać zwrócone. Domyślnie brak (wykaz wszystkich). |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet (identyfikator i stan), normal albo verbose (z akcją i limitami). Domyślnie normal. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia w postaci pole=wartość. Domyślnie wiersz zwięzły. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |

Znaczenie wartości i zależności:

- `state`: `active` (zadanie ma następny termin), `paused` (wstrzymane przez `CronDelete`), `completed` (wyczerpane `max_runs` albo wykonane zadanie jednorazowe), `expired` (minął czas `expires` albo termin jednorazowy spóźnił się ponad próg), `all`. Z parametrem `id` filtr stanu nie działa.
- `id`: wiersz zadania, wiersz akcji (`polecenie: … (limit 900 s, deliver change)` albo `komunikat: …`), wiersz `ostatni termin nieprzyjęty: …`, gdy wykonawca odrzucił termin, i historia w postaci `01:09:13 ręcznie OK 4 ms work-5 /ścieżka/do/wyjścia`. Wyzwalacz to `ręcznie` albo `termin`; wynik to `OK`, `EXIT n`, `TIMEOUT`, `STOP`, `komunikat` albo `odrzucone`.
- `verbosity`: `quiet` (identyfikator, nazwa, stan), `normal`, `verbose` (wiersz akcji i limity pod każdym zadaniem).
- `fields`: nazwy pól danych zadania: `id`, `name`, `state`, `schedule`, `at`, `action`, `command`, `message`, `next_run`, `last_run`, `last_exit`, `run_count`, `skipped`, `max_runs`, `expires`, `deliver`, `overlap`, `run_max_chars`, `timeout_s`, `cwd`, `running`; z `id` także `refused` i `history`. Bez `format: "json"` wynik ma wiersze `pole=wartość`. Pole o nieznanej nazwie jest odrzucane (`ERR invalid_argument: fields: nieznane pola …`) z wykazem dostępnych pól. Czasy w danych mają postać lokalną `2026-11-20T08:30:00` bez strefy.
- Nazwa zadania (`name` z `CronCreate`) stoi w nawiasach kwadratowych po identyfikatorze.

## Przykłady

Wykaz wszystkich zadań:

```json
{}
```

```text
cron-1 [wdrożenie] active jednorazowo 01:54:13 następne 01:54:13 ostatnie 01:09:16
cron-2 [zmiany] active every 10m następne 01:19:13 ostatnie 0
cron-3 active 30 8 * * mon-fri następne 08:30 ostatnie 0
```

Szczegóły i historia jednego zadania:

```json
{ "id": "cron-2" }
```

```text
cron-2 [zmiany] active every 10m następne 01:19:13 ostatnie 0
  polecenie: ls /var/log | wc -l (limit 900 s, deliver change)
  01:09:13 ręcznie OK 4 ms work-5 $DANACO_SESSION/native/work/work-5.1.stdout
```

Zadania aktywne z akcją i limitami:

```json
{ "state": "active", "verbosity": "verbose" }
```

```text
cron-1 [wdrożenie] active jednorazowo 01:54:13 następne 01:54:13 ostatnie 01:09:16
  komunikat: Sprawdzić wynik wdrożenia na środowisku testowym
cron-2 [zmiany] active every 10m następne 01:19:13 ostatnie 0
  polecenie: ls /var/log | wc -l (limit 900 s, deliver change)
cron-3 active 30 8 * * mon-fri następne 08:30 ostatnie 0
  polecenie: df -h / | tail -1 (max 5×, wygasa RRRR-MM-DD 01:09:15, limit 60 s)
```

Wybrane pola w postaci danych:

```json
{ "fields": ["id", "state", "next_run"], "format": "json" }
```

```text
[{"id":"cron-1","state":"active","next_run":"2026-11-20T01:54:13"},{"id":"cron-2","state":"active","next_run":"2026-11-20T01:19:13"},{"id":"cron-3","state":"active","next_run":"2026-11-20T08:30:00"}]
```

Nieznana nazwa pola:

```json
{ "fields": ["id", "state", "next"], "format": "json" }
```

```text
ERR invalid_argument: fields: nieznane pola next. Dostępne pola: id, name, state, schedule, at, action, command, message, next_run, last_run, last_exit, run_count, skipped, max_runs, expires, deliver, overlap, run_max_chars, timeout_s, cwd, running.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta definicje i stan zadań z katalogu sesji: niczego nie zmienia, więc nie ma podglądu ani cofania.
- Wyniki uruchomień przychodzą same zdarzeniami; `CronList` służy do sprawdzenia stanu, nie do odbioru wyniku.
- Historia zadania obejmuje ostatnie 20 uruchomień, a wynik z `id` pokazuje 5 najnowszych.

## Pułapki i typowe błędy

- `ERR not_found: Brak zadania cron-77. Wykaz zadań zwraca CronList.` — błędny identyfikator albo zadanie usunięte.
- Pusty harmonogram zwraca `brak zadań`; nie jest to błąd.
- `ostatnie 0` oznacza kod wyjścia 0 ostatniego uruchomienia polecenia, a nie brak uruchomień; zadanie jeszcze nieuruchomione nie ma członu `ostatnie`.
- Zadanie wstrzymane nie ma członu `następne`.
- Godzina bez daty oznacza dzisiejszy dzień w czasie lokalnym serwera; dalszy termin ma pełną datę.
- Pole `next` nie istnieje: następny termin w danych nosi nazwę `next_run`.
- Termin, którego wykonawca nie przyjął, widać w wyniku z `id` w wierszu `ostatni termin nieprzyjęty`.

## Narzędzia powiązane

- `CronCreate` — tworzy zadania z wykazu i uruchamia je ręcznie.
- `CronDelete` — wstrzymuje, wznawia i usuwa zadania o identyfikatorach z wykazu.
- `Work` — zapisany wynik uruchomienia o identyfikatorze `work-N` z historii.
- `Status` — przegląd sesji, który obejmuje także terminy harmonogramu.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
