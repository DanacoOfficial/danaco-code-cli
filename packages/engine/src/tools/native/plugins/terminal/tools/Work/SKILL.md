---
name: work
description: "Zarządza zadaniami w tle sesji (`work-N`) wszystkich narzędzi: wykaz, stan z postępem, nowe wyjście, ponowne doręczenie zapisanego wyniku z innym filtrem, zatrzymanie, ponowienie i usunięcie zakończonych do kosza sesji. Używaj, gdy pada „co jeszcze działa”, „pokaż stan zadania”, „zatrzymaj to polecenie”, „pokaż cały wynik”, „pokaż tylko błędy z tamtego uruchomienia”, „uruchom to jeszcze raz”, „posprzątaj zakończone zadania”."
license: "Plik LICENSE pluginu terminal"
metadata:
  tool: Work
  plugin: terminal
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/terminal/tools/Work/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Work — nadzór nad zadaniami w tle

## Do czego służy

`Work` działa na rejestrze zadań w tle sesji, więc obejmuje wywołania wszystkich narzędzi, nie tylko terminala. Polecenia odczytu (`list`, `status`, `output`, `result`, `sessions`) zwracają po wierszu na zadanie w postaci `work-12 RUN Bash 42s etykieta | notatka` oraz wybrany fragment wyjścia. Polecenia `stop`, `rerun` i `purge` zatrzymują, ponawiają i usuwają zadania, a `timers`, `pause`, `resume`, `limits` i `priority` są sterowaniem Operatora.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| które zadania działają, czekają w kolejce albo się zakończyły | `Work` z `action: "list"` |
| stan, postęp i koniec wyjścia jednego albo wielu zadań | `Work` z `action: "status"` |
| wynik zakończonego zadania z innym limitem, trybem albo filtrem, bez ponownego uruchamiania | `Work` z `action: "result"` |
| zatrzymanie polecenia, które trwa za długo | `Work` z `action: "stop"` |
| ponowne uruchomienie tego samego wywołania | `Work` z `action: "rerun"` |
| bieżące wiersze wyjścia zdarzeniami, bez odpytywania | `Monitor` |
| uruchomienie nowego polecenia | `Bash`, `PowerShell` |
| lista zadań do wykonania (plan pracy), a nie procesów w tle | `TaskList`, `TaskUpdate` |
| stan agentów w tle | `AgentList` |
| przegląd całej sesji: zadania, agenci, terminy | `Status` |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `list`).

### `list`

wykaz zadań, jeden wiersz na zadanie

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia; reszta pomijana. Domyślnie wszystkie. |
| `state` | `all`, `running`, `queued`, `finished` | nie | Zawężenie wykazu do stanu: all, running, queued albo finished. Domyślnie all. |
| `tool` | string | nie | Nazwa narzędzia zawężająca zadania, na przykład Bash. Domyślnie wszystkie narzędzia. |
| `limit` | integer | nie | Najwyższa liczba wierszy wykazu. Domyślnie 30. |
| `cursor` | string | nie | Wartość cursor= z poprzedniego wyniku: dalsza część wykazu albo nowe wyjście zadania. Domyślnie od początku. |

### `status`

stan zadania z postępem i końcem wyjścia

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia; reszta pomijana. Domyślnie wszystkie. |
| `work_id` | string | nie | Identyfikator zadania w formacie work-N. Domyślnie ostatnie zadanie w tle; stop, rerun, priority wymagają wartości. |
| `work_ids` | array<string> | nie | Wiele zadań w jednym wywołaniu (work-N). Domyślnie brak. |
| `progress_regex` | string | nie | Wyrażenie regularne z grupą 1 liczbową, przykład: (\d+)%; ostatnie trafienie w wyjściu daje procent w wierszu stanu. Domyślnie ustawienie Operatora (brak). |

### `output`

nowe wyjście zadania od cursor

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia; reszta pomijana. Domyślnie wszystkie. |
| `work_id` | string | nie | Identyfikator zadania w formacie work-N. Domyślnie ostatnie zadanie w tle; stop, rerun, priority wymagają wartości. |
| `cursor` | string | nie | Wartość cursor= z poprzedniego wyniku: dalsza część wykazu albo nowe wyjście zadania. Domyślnie od początku. |
| `progress_regex` | string | nie | Wyrażenie regularne z grupą 1 liczbową, przykład: (\d+)%; ostatnie trafienie w wyjściu daje procent w wierszu stanu. Domyślnie ustawienie Operatora (brak). |
| `output` | `auto`, `head_tail`, `head`, `tail`, `stderr`, `errors`, `summary`, `none` | nie | Tryb wyjścia: auto, head_tail, head, tail, stderr, errors, summary albo none. Domyślnie auto. |
| `output_filter` | string | nie | Wyrażenie regularne; wynik zawiera tylko pasujące wiersze. Domyślnie brak. |
| `filter_context` | integer | nie | Liczba wierszy kontekstu wokół trafień output_filter. Domyślnie 0. |
| `dedupe_lines` | boolean | nie | Zwija kolejne identyczne wiersze do postaci wiersz (×N). Domyślnie true. |
| `max_output_chars` | integer | nie | Najwyższa liczba znaków wyniku w kontekście; pełny wynik jest w pliku sesji. Domyślnie 1000. |

### `result`

ponowne doręczenie zapisanego wyniku z innym limitem, trybem albo filtrem

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia; reszta pomijana. Domyślnie wszystkie. |
| `work_id` | string | nie | Identyfikator zadania w formacie work-N. Domyślnie ostatnie zadanie w tle; stop, rerun, priority wymagają wartości. |
| `output` | `auto`, `head_tail`, `head`, `tail`, `stderr`, `errors`, `summary`, `none` | nie | Tryb wyjścia: auto, head_tail, head, tail, stderr, errors, summary albo none. Domyślnie auto. |
| `output_filter` | string | nie | Wyrażenie regularne; wynik zawiera tylko pasujące wiersze. Domyślnie brak. |
| `filter_context` | integer | nie | Liczba wierszy kontekstu wokół trafień output_filter. Domyślnie 0. |
| `dedupe_lines` | boolean | nie | Zwija kolejne identyczne wiersze do postaci wiersz (×N). Domyślnie true. |
| `max_output_chars` | integer | nie | Najwyższa liczba znaków wyniku w kontekście; pełny wynik jest w pliku sesji. Domyślnie 1000. |

### `stop`

zatrzymanie zadania, wielu zadań, zadań narzędzia albo wszystkich

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia; reszta pomijana. Domyślnie wszystkie. |
| `work_id` | string | nie | Identyfikator zadania w formacie work-N. Domyślnie ostatnie zadanie w tle; stop, rerun, priority wymagają wartości. |
| `work_ids` | array<string> | nie | Wiele zadań w jednym wywołaniu (work-N). Domyślnie brak. |
| `tool` | string | nie | Nazwa narzędzia zawężająca zadania, na przykład Bash. Domyślnie wszystkie narzędzia. |
| `all` | boolean | nie | Obejmuje wszystkie zadania niezakończone. Domyślnie false. |
| `signal` | `TERM`, `INT`, `HUP`, `KILL` | nie | Sygnał dla grup procesów zadania: TERM, INT, HUP albo KILL. Domyślnie TERM. |
| `grace_s` | number | nie | Sekundy zwłoki przed wymuszeniem zakończenia. Domyślnie 5 (dla TERM karencja rdzenia). |

### `rerun`

ponowienie wywołania jako nowe zadanie

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia; reszta pomijana. Domyślnie wszystkie. |
| `work_id` | string | tak | Identyfikator zadania w formacie work-N. Domyślnie ostatnie zadanie w tle; stop, rerun, priority wymagają wartości. |

### `purge`

usunięcie zakończonych zadań do kosza sesji: podgląd, potem plan_id

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia; reszta pomijana. Domyślnie wszystkie. |
| `plan_id` | string | nie | Identyfikator planu z podglądu; wykonuje usunięcie. Domyślnie brak (podgląd). |
| `work_ids` | array<string> | nie | Wiele zadań w jednym wywołaniu (work-N). Domyślnie brak. |
| `tool` | string | nie | Nazwa narzędzia zawężająca zadania, na przykład Bash. Domyślnie wszystkie narzędzia. |
| `older_than_s` | integer | nie | Najmniejszy wiek zakończonego zadania w sekundach. Domyślnie 0. |

### `sessions`

sesje terminala: nazwa, PID, zajętość, zadanie, katalog

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia; reszta pomijana. Domyślnie wszystkie. |

### `timers`

timery długich zadań; próg i okres zmienia Operator

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia; reszta pomijana. Domyślnie wszystkie. |
| `tool` | string | nie | Nazwa narzędzia zawężająca zadania, na przykład Bash. Domyślnie wszystkie narzędzia. |
| `threshold_s` | integer | nie | Nowy próg rejestracji timera w sekundach; wymaga zgody Operatora. Domyślnie bez zmiany. |
| `interval_s` | integer | nie | Nowy okres zdarzeń stanu w sekundach; wymaga zgody Operatora. Domyślnie bez zmiany. |

### `pause`

wstrzymanie startu zadań z kolejki; z work_id albo all także procesów (Operator)

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia; reszta pomijana. Domyślnie wszystkie. |
| `work_id` | string | nie | Identyfikator zadania w formacie work-N. Domyślnie ostatnie zadanie w tle; stop, rerun, priority wymagają wartości. |
| `all` | boolean | nie | Obejmuje wszystkie zadania niezakończone. Domyślnie false. |

### `resume`

wznowienie kolejki i wstrzymanych procesów (Operator)

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia; reszta pomijana. Domyślnie wszystkie. |
| `work_id` | string | nie | Identyfikator zadania w formacie work-N. Domyślnie ostatnie zadanie w tle; stop, rerun, priority wymagają wartości. |

### `limits`

limity równoległości i priorytety; zmiana wymaga zgody Operatora

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia; reszta pomijana. Domyślnie wszystkie. |
| `parallel` | integer | nie | Nowy limit zadań działających równocześnie. Domyślnie bez zmiany. |
| `queue_max` | integer | nie | Nowa pojemność kolejki zadań. Domyślnie bez zmiany. |
| `tool` | string | nie | Nazwa narzędzia zawężająca zadania, na przykład Bash. Domyślnie wszystkie narzędzia. |
| `tool_parallel` | integer | nie | Nowy limit równoległości narzędzia wskazanego w tool. Domyślnie bez zmiany. |
| `tool_priority` | integer | nie | Nowy priorytet startu zadań narzędzia wskazanego w tool. Domyślnie bez zmiany. |

### `priority`

priorytet zadania oczekującego w kolejce (Operator)

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia; reszta pomijana. Domyślnie wszystkie. |
| `work_id` | string | tak | Identyfikator zadania w formacie work-N. Domyślnie ostatnie zadanie w tle; stop, rerun, priority wymagają wartości. |
| `priority` | integer | tak | Priorytet zadania; wyższy startuje wcześniej. Domyślnie brak (wymagany). |

Znaczenie wartości i zależności:

- Stany w wierszu zadania: `RUN`, `QUEUE`, `DONE`, `FAIL`, `STOP`, `LOST`, `STALL` (zadanie działa, lecz nie pisze na wyjście dłużej niż 300 s). Zadanie zakończone niepowodzeniem ma po stanie `kod=N` albo `sig=NAZWA`.
- `list`: zadania czynne stoją przed zakończonymi; z zakończonych pokazywanych jest pięć ostatnich nie starszych niż 10 minut, pozostałe jako `+N starszych zakończonych (FAIL a, DONE b); wykaz: state=finished`. Wywołania `Work` i `Monitor` są widoczne tylko przy `verbosity: "verbose"`.
- `status`, `output`, `result` bez `work_id` dotyczą ostatniego zadania w tle. `status` zadania działającego dodaje 5 ostatnich wierszy wyjścia; `progress_regex` dopisuje procent do wiersza stanu.
- `output` zwraca wiersz stanu z `cursor=<stdout>.<stderr>` (dopóki zadanie działa) i nowe pełne wiersze; wartość `cursor` z tego wiersza podana w następnym wywołaniu daje wyłącznie wyjście nowsze.
- Tryby `output` w poleceniach `output` i `result`: `auto` i `head_tail` (początek i koniec), `head`, `tail`, `stderr`, `errors` (stderr i wiersze błędów stdout), `summary` (5 ostatnich wierszy), `none` (sam wiersz stanu).
- `stop` wymaga jednego z: `work_id`, `work_ids`, `tool`, `all: true`. Sygnał `TERM` bez `grace_s` kończy grupę procesów zadania, a po karencji wymusza zakończenie; `KILL` działa od razu. Wynik zatrzymanego zadania przychodzi jego własnym zdarzeniem `result` ze stanem `STOP`.
- `rerun` wymaga `work_id` i tworzy nowe zadanie z zapisanym wejściem wywołania.
- `purge` jest dwukrokowe: bez `plan_id` zwraca podgląd `plan-N` (zawężenie: `work_ids`, `tool`, `older_than_s`), z `plan_id` wykonuje usunięcie. Plan jest jednorazowy, ważny 900 s i traci ważność po zmianie stanu zadania. Zadania czynne nie są usuwane.
- `timers` bez parametrów podaje próg i okres timerów oraz wiersz na zadanie czynne (`timer za 56s` albo `timer czynny, stan za 55s`); `threshold_s` i `interval_s` zmieniają wartości dla zadań przyjmowanych po zmianie.
- `limits` bez parametrów podaje równoległość, kolejkę, timery i limit wyniku; `parallel`, `queue_max` oraz `tool` z `tool_parallel` albo `tool_priority` je zmieniają.
- `pause` bez parametrów wstrzymuje start zadań z kolejki; z `work_id` albo `all: true` wstrzymuje także procesy. `resume` wznawia kolejkę i procesy. `priority` wymaga `work_id` i `priority` i dotyczy wyłącznie zadania w stanie `QUEUE`.

## Przykłady

Wykaz domyślny po kilku poleceniach:

```json
{}
```

```text
work-9 DONE Bash 0s budowa
work-8 DONE Bash 0s rm "$TMPDIR/nie…
work-7 DONE Bash 0s echo 'nowy' > n…
work-6 DONE Bash 0s echo 'a = 2' > …
work-5 FAIL Bash 0s echo 'a = 2' > …
+4 starszych zakończonych (FAIL 3, DONE 1); wykaz: state=finished
```

Stan działającego polecenia z procentem postępu:

```json
{ "action": "status", "work_id": "work-1", "progress_regex": "(\\d+)%" }
```

```text
work-1 RUN Bash 1.8s sumy kontrolne | sumy kontrolne: postęp 10% 13%
postęp 3%
postęp 6%
postęp 10%
postęp 13%
```

Zapisany wynik zakończonego zadania zawężony do błędów (zadanie `work-13` wypisało 400 wierszy i jeden błąd):

```json
{ "action": "result", "work_id": "work-13", "output": "errors" }
```

```text
BŁĄD: brak pliku
```

Zatrzymanie i stan po zatrzymaniu:

```json
{ "action": "stop", "work_id": "work-1" }
```

```text
zatrzymywane (TERM): work-1
```

```json
{ "action": "status", "work_id": "work-1" }
```

```text
work-1 STOP sig=TERM Bash 6.2s sumy kontrolne | sumy kontrolne: postęp 50% wynik 187 zn.
```

Ponowienie wywołania:

```json
{ "action": "rerun", "work_id": "work-9" }
```

```text
work-27 (ponowienie work-9, Bash)
```

Usunięcie zakończonych zadań narzędzia `Bash`: podgląd, potem wykonanie:

```json
{ "action": "purge", "older_than_s": 0, "tool": "Bash" }
```

```text
plan-1: do kosza sesji 12 zadań (work-1…work-27), 50 plików, 13.7 KiB; wykonanie: action=purge plan_id=plan-1
- work-1 DONE Bash 0s printf 'a = 1\n…
- work-2 FAIL Bash 0s sed -i 's/a/b/'…
- work-3 FAIL Bash 0s rm -rf build
- work-4 FAIL Bash 0s find . -name '*…
- work-5 FAIL Bash 0s echo 'a = 2' > …
(+7)
```

```json
{ "action": "purge", "plan_id": "plan-1" }
```

```text
usunięto do kosza sesji: 12 zadań, 50 plików; cofnięcie: Undo operacji op-3
```

Timery i limity (odczyt):

```json
{ "action": "timers" }
```

```text
próg 1m, okres 1m
work-1 Bash 4.3s timer za 56s
```

```json
{ "action": "limits" }
```

```text
równoległość 8 (działa 0, kolejka 0/256)
timer po 1m, stan co 1m; wynik 1000 zn. (najwyżej 200000)
```

## Zasady działania

- Wywołanie działa w tle i wraca natychmiast potwierdzeniem `work-N`; wynik przychodzi zdarzeniem `result`. Narzędzie jest sterujące: pomija kolejkę i limit równoległości. Żadne polecenie nie czeka na zadanie.
- Do kontekstu trafia najwyżej 1000 znaków (`max_chars` albo `max_output_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- `stop`, `rerun` i wykonanie `purge` pytają o zgodę Code CLI.
- `purge` przenosi pliki stanu, wyjścia, wyniku i wejścia zadań do kosza sesji jedną operacją `op-N`; cofa ją `Undo`, po czym zadania wracają do wykazu. Samoczynne usuwanie po czasie nie istnieje.
- `pause`, `resume`, `priority` oraz zmiana wartości w `limits` i `timers` wymagają roli Operatora; bez niej decyduje kontrola uprawnień Code CLI albo polecenie jest odrzucane (`operator_only`).
- Wyniku zadania nie trzeba odbierać poleceniem `status`: przychodzi sam.

## Pułapki i typowe błędy

- `ERR not_found: Brak zadania work-999. Wykaz: action=list.` — błędny identyfikator albo zadanie usunięte przez `purge`.
- `ERR invalid_argument: stop wymaga work_id, work_ids, tool albo all=true.` — `stop` nie ma zadania domyślnego.
- `ERR invalid_argument: work_id: wymagane` — `rerun` i `priority` bez `work_id`.
- `ERR permission_denied: Brak zgody na operator:priority: polecenie Operatora wymaga roli Operatora albo kontroli uprawnień.` — odmowa kontroli uprawnień dla `pause`, `resume`, `priority` i zmian w `limits` albo `timers`; przy ustawieniu Operatora `DANACO_CODE_CLI_TOOLS_TERMINAL_WORK_OPERATOR_CONTROL=off` te polecenia dają `ERR operator_only`.
- `ERR not_queued` — `priority` dla zadania, które już działa albo się zakończyło.
- `ERR not_finished` — `result` dla zadania działającego; bieżące wyjście podaje `output`.
- `ERR rerun_unavailable` — brak zapisanego wejścia zadania; wywołaj narzędzie ponownie.
- `ERR plan_stale` — zadanie z planu `purge` znów działa; wykonaj podgląd ponownie.
- `ERR invalid_argument: cursor: oczekiwana wartość z wiersza cursor= poprzedniego wyniku.` — `cursor` przepisuje się dosłownie.
- `stop` zadania zakończonego zwraca `work-16 już zakończone`, nie błąd.
- `sessions` podaje wiersz `nazwa PID stan zadanie katalog`, np. `main - IDLE work-8 /work/app`; znak `-` w miejscu PID oznacza sesję bez działającego procesu.
- Odpytywanie `status` w pętli jest zbędne; śledzenie wyjścia zleca się raz narzędziem `Monitor`.

## Narzędzia powiązane

- `Monitor` — subskrypcja nowych wierszy wyjścia zdarzeniami; `Work` podaje stan na żądanie.
- `Bash` — uruchamia polecenia, którymi zarządza `Work`; parametr `notify` tego narzędzia wycisza wynik oddawany potem przez `result`.
- `PowerShell` — jak `Bash`; jego sesje pokazuje polecenie `sessions`.
- `Undo` — cofa operację `op-N` polecenia `purge`.
- `Status` — przegląd sesji łączący zadania w tle z innymi zasobami.
- `TaskList` — lista zadań planu pracy; nie jest wykazem procesów w tle.
- `AgentList` — wykaz agentów w tle; ich tury mają własne narzędzia.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
