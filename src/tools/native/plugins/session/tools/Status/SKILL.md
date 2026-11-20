---
name: status
description: "Pulpit sesji w jednym wywołaniu: pozycje wymagające uwagi, liczniki zadań, zadań w tle i timerów, agenci, ostatnie zdarzenia dziennika, zmiany plików możliwe do cofnięcia, budżet, katalog wyników i ostrzeżenia. Używaj, gdy pada „co się teraz dzieje w sesji”, „co jeszcze trwa”, „czy coś wymaga uwagi”, „pokaż stan sesji”, „ile zadań zostało”, oraz na początku pracy po przerwie i przed zakończeniem zadania."
license: "Plik LICENSE pluginu session"
metadata:
  tool: Status
  plugin: session
  version: "1.1.0"
---

# Status — pulpit sesji w jednym wywołaniu

## Do czego służy

`Status` składa obraz bieżącej sesji z rejestru zadań w tle, zadań, agentów, dziennika aktywności, operacji na plikach i budżetu. Wynik to kilka wierszy: pierwszy `etag=… uwaga=N` (odcisk stanu i liczba pozycji wymagających uwagi), najwyżej 3 wiersze `!` z najpilniejszymi pozycjami, potem jeden wiersz liczników na sekcję. Narzędzie niczego nie zmienia; pełny obiekt pulpitu zapisuje w pliku `$DANACO_SESSION/native/session/status.json`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| co trwa w sesji, co wymaga uwagi, ile zadań i agentów jest otwartych | `Status` |
| czy stan sesji zmienił się od poprzedniego odczytu | `Status` z `unchanged_since` |
| wyjście, stan albo zatrzymanie jednego zadania w tle | `Work` |
| treść, opis i zależności jednego zadania | `TaskGet` |
| wykaz zadań z filtrami | `TaskList` |
| wykaz agentów i ich wyników | `AgentList` |
| podsumowanie wykonanej pracy zapisane do pliku, statystyki narzędzi, starsze zdarzenia dziennika | `Report` |
| koszt i limity ze szczegółami | `SessionCost` |
| cofnięcie operacji wymienionej w wierszu `changes` | `Undo` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie bez parametrów zwraca cały pulpit.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `sections` | array<string> | nie | Sekcje do zwrócenia: `tasks`, `work`, `timers`, `agents`, `activity`, `changes`, `budget`, `results`, `warnings`; najwyżej 9. Kolejność w wyniku jest stała i nie zależy od kolejności na liście. Pusta lista oznacza wszystkie. Domyślnie wszystkie. |
| `activity_lines` | integer | nie | Liczba ostatnich zdarzeń dziennika pod wierszem `activity`; `0` zostawia sam licznik. Schemat przyjmuje 0–500; wartość ponad limit Operatora (domyślnie 50) jest obniżana do limitu, a wynik kończy wiersz `activity_lines: N obniżono do limitu Operatora M`. Domyślnie 3. |
| `unchanged_since` | string | nie | Etag poprzedniego wyniku, 6–64 znaków. Zgodny daje jeden wiersz `bez zmian etag=…`; niezgodny pełny pulpit z nowym etagiem. Domyślnie brak. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | `quiet`: jeden wiersz `etag=… uwaga=N tasks=otwarte/zablokowane work=trwające+oczekujące agents=pracujący/czekający`. `verbose`: pod licznikami wykazy pozycji (zadania w toku i zablokowane, niezakończone zadania w tle, agenci, operacje na plikach) oraz ścieżki bezwzględne. Domyślnie `normal`. |
| `format` | `text`, `json` | nie | `json` zwraca obiekt pulpitu (pola `etag`, `session`, `attention`, `attention_total` i pola sekcji). Domyślnie `text`. |
| `fields` | array<string> | nie | Pola obiektu przy `format=json`, także ścieżki z kropką (`work.running`); najwyżej 20 pozycji po 1–80 znaków. Domyślnie wszystkie. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Znaczenie wierszy sekcji:

| Wiersz | Treść |
|---|---|
| `tasks: open 1, ready 1` | liczniki zadań: `open`, `in_progress`, `blocked`, `ready`, `done`, `overdue`; zera poza `open` są pomijane |
| `work: running 0, queued 0, done 13, error 4` | zadania w tle według stanu, także `stopped` i `lost` |
| `timers: N` | zadania z uruchomionym timerem, po wierszu na zadanie |
| `agents: working 0` | agenci według stanu: `working`, `waiting`, `done`, `error` |
| `activity: 17, errors 4, exited 1` | liczba zdarzeń dziennika i liczniki problemów, potem ostatnie zdarzenia `GG:MM:SS Narzędzie stan czas znaki work-N` |
| `changes: operacji 1, plików 1 (+1 −0), do cofnięcia 1; ostatnia op-1 Write` | operacje na plikach możliwe do cofnięcia narzędziem `Undo` |
| `budget: 0 / bez limitu` | wydatek i limit sesji |
| `results: $DANACO_SESSION/native/results (17); raport …` | katalog pełnych wyników z liczbą plików i plik raportu, gdy istnieje |
| `warning: …` | ostrzeżenia sesji |

Sekcja bez danych nie daje wiersza: `timers` bez timerów, `activity` bez zdarzeń, `changes` bez operacji. Sekcje `tasks` i `agents` są pomijane, gdy ich źródło nie jest podłączone.

## Przykłady

Pulpit po kilku wywołaniach, z czterema błędami zadań w tle:

```json
{}
```

```text
etag=ae14b89b62cf uwaga=4
! work-15 Report.activity error
! work-16 Report.render error
! work-14 Report.add error
! … +1
tasks: open 0
work: running 0, queued 0, done 13, error 4
agents: working 0
activity: 17, errors 4, exited 1
  22:38:39 Report.activity error 0ms 125zn work-15
  22:38:39 Report.render error 0ms 117zn work-16
  22:38:39 Report.render ok 1ms 72zn work-17
changes: operacji 1, plików 1 (+1 −0), do cofnięcia 1; ostatnia op-1 Write
budget: 0 / bez limitu
results: $DANACO_SESSION/native/results (17); raport $DANACO_SESSION/native/session/report/report.md
```

Kontrola zmiany stanu etagiem poprzedniego wyniku:

```json
{ "unchanged_since": "1739b613aeac" }
```

```text
bez zmian etag=1739b613aeac
```

To samo wywołanie po wykonaniu kolejnego polecenia, zawężone do dwóch sekcji:

```json
{ "unchanged_since": "1739b613aeac", "sections": ["work", "activity"], "activity_lines": 1 }
```

```text
etag=e500345d5be7 uwaga=0
work: running 0, queued 0, done 2
activity: 2
  22:42:23 Bash ok 3ms 14zn work-4
```

Jeden wiersz oraz wybrane pola danych:

```json
{ "verbosity": "quiet" }
```

```text
etag=fdfed95beb39 uwaga=0 tasks=0/0 work=0+0 agents=0/0
```

```json
{ "format": "json", "fields": ["etag", "work.running", "results"] }
```

```text
{"etag":"fdfed95beb39","work":{"running":0},"results":{"dir":"/srv/sesja/native/results","files":3,"report":null}}
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Pulpit startuje poza kolejką zadań, więc odpowiada także wtedy, gdy kolejka jest zajęta.
- Do kontekstu trafia najwyżej 1000 znaków (zmiana parametrem `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`. Pierwszy wiersz niesie etag i liczbę pozycji wymagających uwagi, więc ucięcie nie usuwa informacji rozstrzygającej.
- Pozycje `!` to: agent czekający na decyzję, błąd albo utrata zadania w tle z ostatnich 30 minut, zadanie zablokowane. Wiersz `! … +N` podaje liczbę pozycji niepokazanych.
- Etag jest liczony przed złożeniem sekcji; własne wywołania pulpitu go nie zmieniają.
- Narzędzie wyłącznie czyta stan sesji: nie ma podglądu zmiany ani cofania.
- Ścieżki w katalogu sesji mają zapis `$DANACO_SESSION/…`; postać bezwzględną dają `verbosity=verbose` i `format=json`.

## Pułapki i typowe błędy

- Wiersz `activity_lines: 60 obniżono do limitu Operatora 50` na końcu wyniku oznacza wartość ponad limit Operatora; starsze zdarzenia zwraca `Report` z poleceniem `activity`.
- `ERR invalid_argument: sections[0]: dozwolone: tasks, work, …` — nazwa sekcji spoza listy; odrzucenie następuje w potwierdzeniu, bez zadania.
- `ERR disabled: Narzędzie Status jest wyłączone przez Operatora.` — pulpit wyłączony ustawieniem; agent tego nie zmienia.
- Wynik zadania w tle jest doręczany samoczynnie. Pulpitu nie wywołuje się w pętli w oczekiwaniu na zakończenie; do sprawdzenia zmiany służy jedno wywołanie z `unchanged_since`.
- `verbosity=verbose` w sekcji `tasks` wymienia wyłącznie zadania w toku i zablokowane; zadanie gotowe do podjęcia widać tylko w liczniku `ready`.
- `fields` działa wyłącznie z `format=json`; w tekście wybór sekcji daje `sections`.
- Ścieżka `$DANACO_SESSION/…` z wyniku nie jest ścieżką bezwzględną; narzędzia plikowe wymagają postaci z `verbosity=verbose`.

## Narzędzia powiązane

- `Report` — raport z całej sesji zapisany do pliku, statystyki narzędzi i stronicowany dziennik; `Status` pokazuje stan chwili bieżącej.
- `Work` — wyjście i stan jednego zadania w tle wskazanego w wierszu `!` albo `work`.
- `TaskGet` — treść i zależności zadania; `Status` podaje wyłącznie liczniki i zadania w toku albo zablokowane.
- `TaskList` — pełny wykaz zadań z filtrami.
- `AgentList` — wykaz agentów ze stanem i zadaniem; `Status` podaje ich liczniki.
- `SessionCost` — koszt według modelu, agenta i narzędzia; wiersz `budget` podaje samą sumę i limit.
- `Undo` — cofnięcie operacji `op-N` z wiersza `changes`.
