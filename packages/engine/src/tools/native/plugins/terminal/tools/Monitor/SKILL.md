---
name: monitor
description: "Rejestruje subskrypcję wyjścia działających zadań w tle: nowe wiersze przychodzą zdarzeniami z ograniczeniem częstości i liczby wierszy, z filtrem, wzorcem kończącym i wykryciem ciszy. Używaj, gdy pada „śledź logi budowania”, „daj znać, gdy pojawi się błąd”, „obserwuj postęp”, „powiadom, gdy serwer wypisze gotowość”, „czy zadanie się nie zawiesiło”, oraz zamiast `tail -f` i pętli odpytującej."
license: "Plik LICENSE pluginu terminal"
metadata:
  tool: Monitor
  plugin: terminal
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/terminal/tools/Monitor/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Monitor — subskrypcja wyjścia zadań w tle

## Do czego służy

`Monitor` rejestruje subskrypcję wyjścia jednego zadania `work-N` albo wszystkich działających zadań sesji. Wywołanie `subscribe` kończy się od razu potwierdzeniem `work-20 obserwuje work-12; zdarzenia najwyżej co 30s`, a nowe wiersze przychodzą następnie zdarzeniami `notice`: najwyżej jedno na ustalony odstęp, z ograniczeniem liczby wierszy i znaków. Subskrypcja wygasa sama z końcem obserwowanego zadania; polecenia `list` i `cancel` pokazują i anulują subskrypcje.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| bieżące wiersze wyjścia długiego polecenia, bez odpytywania | `Monitor` z `action: "subscribe"` |
| powiadomienie o pierwszym wystąpieniu wzorca (błąd, „gotowe”) | `Monitor` z `pattern_stop` |
| wykrycie zadania, które przestało pisać na wyjście | `Monitor` z `on_silence_s` |
| jednorazowy odczyt stanu i końca wyjścia zadania | `Work` z `action: "status"` |
| nowe wyjście zadania od ostatniego odczytu, na żądanie | `Work` z `action: "output"` |
| wynik zakończonego zadania z innym filtrem albo limitem | `Work` z `action: "result"` |
| wynik końcowy polecenia | żadne: przychodzi sam zdarzeniem `result` zadania |
| zatrzymanie obserwowanego zadania | `Work` z `action: "stop"` |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `subscribe`).

### `subscribe`

rejestracja subskrypcji wyjścia

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia; reszta pomijana. Domyślnie wszystkie. |
| `work_id` | string | nie | Obserwowane zadanie w formacie work-N. Domyślnie wszystkie działające zadania w tle sesji. |
| `pattern` | string | nie | Wyrażenie regularne filtrujące wiersze; zdarzenia końca zadań przychodzą zawsze. Domyślnie wszystkie wiersze. |
| `pattern_stop` | string | nie | Wyrażenie regularne; pierwsze trafienie jest doręczane od razu i kończy subskrypcję. Domyślnie brak. |
| `ignore_case` | boolean | nie | Dopasowanie wzorców bez rozróżniania wielkości liter. Domyślnie false. |
| `stream` | `all`, `stdout`, `stderr` | nie | Obserwowany strumień: all, stdout albo stderr. Domyślnie all. |
| `max_lines` | integer | nie | Najwyższa liczba wierszy jednego zdarzenia (ostatnie); nadmiar zwinięty do licznika. Domyślnie 50. |
| `min_interval_s` | integer | nie | Najmniejszy odstęp między zdarzeniami z wierszami w sekundach. Domyślnie 30. |
| `on_silence_s` | integer | nie | Zdarzenie po tylu sekundach bez nowego wyjścia (wykrycie zawieszenia). Domyślnie brak. |
| `backlog` | integer | nie | Liczba ostatnich istniejących wierszy dołączonych do potwierdzenia rejestracji. Domyślnie 0. |

### `list`

wykaz aktywnych subskrypcji

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia; reszta pomijana. Domyślnie wszystkie. |

### `cancel`

anulowanie subskrypcji

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia; reszta pomijana. Domyślnie wszystkie. |
| `subscription_id` | string | nie | Identyfikator subskrypcji (work-N wywołania, które ją zarejestrowało). Domyślnie brak. |
| `all` | boolean | nie | Anuluje wszystkie aktywne subskrypcje. Domyślnie false. |

Znaczenie wartości i zależności:

- Identyfikatorem subskrypcji jest identyfikator `work-N` wywołania `subscribe`, które ją zarejestrowało; tę wartość przyjmuje `subscription_id`.
- `work_id` pominięty: subskrypcja obejmuje wszystkie działające zadania, także uruchomione po rejestracji subskrypcji; każdy wiersz jest poprzedzony identyfikatorem zadania (`work-12 tekst`, a dla strumienia błędów `work-12! tekst`). W subskrypcji jednego zadania wiersz strumienia błędów ma znacznik `!`.
- `pattern` filtruje wiersze; zdarzenie końca zadania (`[work-12 DONE 42s]`) przychodzi zawsze. `pattern_stop` doręcza pierwsze trafienie od razu i kończy subskrypcję wierszem `[koniec subskrypcji work-20: trafienie pattern_stop; wierszy N]`.
- `min_interval_s`: pierwsze zdarzenie z wierszami przychodzi od razu, kolejne nie częściej niż co podany odstęp; wartość mniejszą od granicy Operatora (domyślnie 1 s) narzędzie podnosi do tej granicy. Wiersze z okresu między zdarzeniami są łączone w jedno zdarzenie.
- `max_lines`: zdarzenie niesie najwyżej tyle ostatnich wierszy; nadmiar ma postać `(+N wierszy; pełny zapis: /ścieżka/w/sesji.log)`. Górna granica Operatora: 500.
- `on_silence_s`: wiersz `[cisza 2m: work-12]`, raz na okres bez wyjścia.
- `backlog`: tyle ostatnich istniejących wierszy trafia do potwierdzenia rejestracji.
- Granice schematu: `pattern` i `pattern_stop` do 500 znaków, `max_lines` 1–500, `min_interval_s` 0–3600, `on_silence_s` 1–86400, `backlog` 0–500.
- Koniec obserwowanego zadania zamyka subskrypcję zdarzeniem `[work-12 DONE 0.9s]` i wierszem `[koniec subskrypcji work-20: zadanie zakończone; wierszy N]`; zdarzenie to podlega odstępowi `min_interval_s`, więc tuż po końcu zadania `list` może jeszcze pokazywać subskrypcję.
- `cancel` wymaga `subscription_id` albo `all: true`. Pusty wykaz ma treść `brak subskrypcji`.
- Limit aktywnych subskrypcji: 8.

Wszystkie pasujące wiersze subskrypcji trafiają do pliku `$DANACO_SESSION/native/terminal/monitor/<subskrypcja>.log`.

## Przykłady

Obserwacja postępu działającego polecenia `work-1`, z dwoma ostatnimi wierszami na start:

```json
{ "work_id": "work-1", "pattern": "postęp", "min_interval_s": 1, "max_lines": 3, "backlog": 2 }
```

```text
work-4 obserwuje work-1; zdarzenia najwyżej co 1s
postęp 10%
postęp 13%
```

Dwa kolejne zdarzenia `notice` tej subskrypcji:

```text
postęp 16%
postęp 20%
```

```text
postęp 23%
postęp 26%
postęp 30%
```

Wykaz aktywnych subskrypcji:

```json
{ "action": "list" }
```

```text
work-4 obserwuje work-1 /postęp/: zdarzeń 2, wierszy 6, 2.5s
```

Powiadomienie o pierwszym trafieniu wzorca; subskrypcja kończy się sama:

```json
{ "work_id": "work-1", "pattern_stop": "postęp \\d+%", "min_interval_s": 0 }
```

```text
work-11 obserwuje work-1; zdarzenia najwyżej co 1s
```

Zdarzenie `notice` po trafieniu:

```text
postęp 43%
[koniec subskrypcji work-11: trafienie pattern_stop; wierszy 1]
```

Anulowanie subskrypcji:

```json
{ "action": "cancel", "subscription_id": "work-4" }
```

```text
anulowano work-4
```

## Zasady działania

- Wywołanie działa w tle i wraca natychmiast potwierdzeniem `work-N`; rejestracja kończy się jednym zdarzeniem `result`. Narzędzie nie ma parametru ani polecenia, które czeka na zadanie.
- Dalsze treści subskrypcji przychodzą zdarzeniami `notice` z tematem `subscription` i identyfikatorem subskrypcji; stan `running` oznacza nowe wiersze, `done` koniec subskrypcji.
- Wynik i każde zdarzenie mają limit 1000 znaków (`max_chars` dla wyniku wywołania); pełny wynik wywołania leży w `$DANACO_SESSION/native/results/work-N.txt`, a pełny zapis wierszy w pliku `.log` subskrypcji.
- Narzędzie jest sterujące: pomija kolejkę i limit równoległości, więc działa także przy zajętych wszystkich miejscach wykonania.
- Narzędzie wyłącznie czyta wyjście zadań: niczego nie zmienia, nie zatrzymuje i nie usuwa.
- Koniec obserwowanego zadania przychodzi wierszem `[work-12 DONE 42s]`; wynik tego zadania przychodzi osobno jego własnym zdarzeniem `result`.

## Pułapki i typowe błędy

- `ERR not_running: Zadanie work-16 nie działa; wynik: Work action=output.` — zadanie już się zakończyło; jego wynik podaje `Work` z `action: "result"` albo `action: "output"`.
- `ERR not_running: Brak działających zadań do obserwacji.` — wywołanie bez `work_id`, gdy żadne zadanie nie działa.
- `ERR not_found: Brak zadania work-777. Wykaz: action=list.` — błędny identyfikator; wykaz zadań podaje `Work`.
- `ERR invalid_argument: cancel wymaga subscription_id albo all=true.` — `cancel` bez wskazania subskrypcji.
- `ERR limit_exceeded: Osiągnięto limit 8 aktywnych subskrypcji.` — anuluj zbędną poleceniem `cancel`.
- Subskrypcja nie zastępuje wyniku: nie zakładaj jej tylko po to, by doczekać końca zadania; wynik końcowy przychodzi sam.
- Domyślny odstęp 30 s oznacza, że po pierwszym zdarzeniu kolejne wiersze przyjdą najwcześniej po 30 s; przy krótkim zadaniu ustaw mniejszy `min_interval_s`.

## Narzędzia powiązane

- `Work` — wykaz zadań z identyfikatorami `work-N`, jednorazowy odczyt stanu i wyjścia, zatrzymanie zadania.
- `Bash` — uruchamia polecenia, których wyjście obserwuje `Monitor`.
- `PowerShell` — jak `Bash`, dla poleceń `pwsh`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
