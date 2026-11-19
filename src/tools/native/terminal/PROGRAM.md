# Program Terminal

| | |
|---|---|
| **Klucz programu** | `terminal` |
| **Nazwa** | Danaco Terminal |
| **Katalog** | `native/terminal` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/terminal/LICENSE` |
| **Program MCP** | `shell` (`shell/danaco_shell/tools.py`, `session.py`) |
| **Rola** | wykonanie poleceń bash i PowerShell w tle z trwałą sesją terminala, strażnicą poleceń i ścieżek oraz wynikiem ograniczonym do istotnych wierszy |
| **Obszar sesji** | `$DANACO_SESSION/native/terminal/sessions/<dialekt>-<nazwa>/` (migawka stanu, katalog roboczy, identyfikator zadania uprawnionego do zapisu); wyjście poleceń trwałej sesji PowerShell w `$DANACO_SESSION/native/work/work-N.0.stdout` i `.stderr` |
| **Zależności** | `native/core` (wykonanie w tle, proces zadania, proces usługowy sesji, doręczenie i jego wyciszenie, timer zadania), `native/safety` (analizator poleceń, obserwacja plików, alarm) |
| **Podkatalogi programu** | `native/terminal/work` — narzędzia `Work` i `Monitor` z manifestem szczegółowym i plikiem licencji |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `Bash` | `Bash` (`danaco_shell`) | — | `LICENSE` | zbudowane |
| `PowerShell` | `PowerShell` | — | `LICENSE` | zbudowane |
| `Work` | `Jobs` | `list`, `status`, `output`, `result`, `stop`, `rerun`, `purge`, `sessions`, `timers`, `pause`, `resume`, `limits`, `priority` | `work/LICENSE` | zbudowane |
| `Monitor` | `Monitor` | `subscribe`, `list`, `cancel` | `work/LICENSE` | zbudowane |

Tabela obejmuje cały program. Polecenia i parametry narzędzi `Work` i `Monitor` opisuje manifest szczegółowy `work/PROGRAM.md`.

## Interfejsy między programami

Łączy je `native/index.ts` (adaptery w `native/services.ts`).

| Interfejs | Kierunek | Zakres |
|---|---|---|
| `terminal` | udostępniany (`sessionsService`, `reviewCommand`) | wykaz sesji terminala z PID trwałego procesu dla `Work sessions`; strażnica poleceń czekających i interaktywnych dla `ProgramsRun`, z zakresem `{ cwd, env, paths }` także ścieżek chronionych |
| `work` | udostępniany (`createWorkHost` z `work/index.ts`) | zapis wejść wywołań dla `Work rerun`, sterowanie kolejką i limitami, centrala subskrypcji `Monitor` |

Oba narzędzia mają jedną operację, więc nie mają parametru `action`.

## Nazwa MCP → nazwa natywna

| Element MCP | Element natywny | Powód |
|---|---|---|
| program `shell` | program `terminal` | zarządzenie Operatora |
| parametr `shell` (`Bash`) | `session_name` (także w `PowerShell`) | zakaz członu w nazwie parametru |
| `background`, `run_in_background` | usunięte | każde wywołanie działa w tle |
| reguła 3 sekund, wynik `BG job-N` | potwierdzenie `work-N` od razu, wynik zdarzeniem `result` | wymagania 1–3 Operatora |
| `save_to` | usunięty | pełne wyjście jest zawsze w katalogu sesji |
| `notify` (`exit`, `error`, `none`) | zachowany; dotyczy każdego polecenia, bo każde działa w tle | wyciszenie doręczenia rdzenia (`context.delivery`); wartość domyślna z `DANACO_TOOLS_TERMINAL_NOTIFY` w miejsce zmiennej MCP |
| wynik `unavailable` przy braku `pwsh` | zachowany | błąd `ERR unavailable` ze wskazaniem `VmWindowsExec` |
| `PowerShell` bez stanu między wywołaniami | sesja ze stanem; polecenie z `cwd` albo `env` nie zmienia stanu sesji | izolację polecenia jednorazowego daje osobna przestrzeń wykonania |
| `max_output_chars` | zachowany jako `limitParameter`; działa także `max_chars` | zgodność z MCP |
| `format` | `text`, `json` | dane strukturalne są w `ToolResult.data`; postaci `markdown` i `compact` z MCP zastępuje zwięzły tekst domyślny (wiersz stanu i treść) oraz wybór pól `fields` |

Pozostałe parametry MCP (`command`, `cwd`, `timeout_s`, `timeout`, `restart`, `stdin`, `env`, `tail`, `merge_stderr`, `description`, `label`, `output`, `output_filter`, `filter_context`, `dedupe_lines`, `quiet_on_success`, `max_mem_mb`, `max_cpu_s`, `nice`, `progress_regex`, `verbosity`, `fields`) zachowują nazwę, typ i znaczenie.

## Parametry nowe

| Parametr | Narzędzia | Znaczenie |
|---|---|---|
| `session_name` | `Bash`, `PowerShell` | niezależna sesja terminala; w MCP `PowerShell` nie miał sesji |
| `summary_regex` | oba | ostatnie trafienia wyrażeń trafiają do wiersza stanu |
| `intended` | oba | potwierdzenie celów wymienionych w alarmie strażnicy |
| `changed_files` | oba | wykaz plików repozytorium git zmienionych przez polecenie |
| `on_error` | `PowerShell` | wartość `$ErrorActionPreference` (`continue`, `stop`) |
| `timer_interval_s` | oba | okres zdarzeń stanu jednego polecenia (`context.timer`), w granicach od `TIMER_INTERVAL_MIN_S` do `TIMER_INTERVAL_MAX_S` |

## Zastosowanie wymagań Operatora

| Wymaganie | Realizacja |
|---|---|
| Zawsze w tle | jedyna droga wykonania to `Executor.submit`; proces zadania uruchamia wyłącznie `context.spawn`, a trwały proces sesji PowerShell wyłącznie `context.processes` |
| Brak oczekiwania | brak parametrów oczekiwania; `rejectWaitingCommand` rdzenia oraz wzorce własne (pętle odpytujące, śledzenie dzienników, wstrzymanie w kodzie wbudowanym) dają `ERR waiting_command` |
| Doręczenie | wynik w zdarzeniu `result`; kolejne polecenie sesji nie czeka na długie poprzednie dłużej niż próg Operatora; `notify` wycisza zdarzenie bez tworzenia drogi oczekiwania (wynik zostaje w pliku sesji) |
| Timer | postęp przez `context.emit`: procent z `progress_regex` albo ostatni wiersz wyjścia; okres jednego polecenia przez `timer_interval_s` |
| Katalog sesji | pliki wyjścia i stanu wyłącznie w `$DANACO_SESSION/native/`; kod wyjścia i sygnał w rekordzie zadania |
| Tani wynik | wiersz stanu, całe wiersze w granicach limitu, wiersz `[pominięto N zn.; pełny wynik: /ścieżka]` wskazujący plik wyjścia w katalogu sesji |
| Zmiana i usuwanie treści | masowa edycja i usuwanie: `ERR destructive_command` ze wskazaniem `Edit` albo `Delete`; nadpisanie istniejącego pliku i porzucenie zmian git: alarm, kontynuacja przez `intended`, migawka przez `changes.observe`, cofnięcie przez `Undo` |
| Ścieżki chronione | parametr `cwd`, katalog sesji pochodzący z jej stanu i każda ścieżka wymieniona w poleceniu przechodzą `context.guard` (`ERR protected_path`) |
| Nagłówek, licencja | kontrola `bun core/scripts/check.ts all` |

## Pozycje mapy zgodności niewykonane

| Pozycja | Uzasadnienie |
|---|---|
| trwały proces `bash` na sesję | sesję bash realizuje migawka stanu odtwarzana na początku polecenia: czas doręczenia wyniku `echo bench` to 2,07 ms wobec 5,40 ms w MCP (sekcja „Pomiar”). Trwały proces bash kończyłby się przy `exit`, `exec` i błędzie pod `set -e`, a start bash nie jest kosztem porównywalnym ze startem `pwsh`. Trwały proces `pwsh` jest wykonany (sekcja „Trwały proces sesji PowerShell” w `README.md`) |
| limity zasobów, `stdin` i `nice` w trwałym procesie `pwsh` | limit pamięci i czasu CPU dotyczyłby całej sesji, a standardowe wejście procesu sesji jest zamknięte; takie polecenie wykonuje osobny proces ze stanem z migawki, który po zapisie stanu zastępuje proces trwały |
| zatrzymanie i wstrzymanie procesu trwałej sesji sygnałem z `Work` (`signal`, `pause` z `work_id`) | rekord zadania nie ma PID procesu usługowego (prowadzi go rdzeń poza `WorkRecord.pids`); `Work stop` zatrzymuje polecenie przez anulowanie zadania, co kończy proces sesji (stan z ostatniej migawki) |
| kontrola ścieżek składanych w trakcie wykonania polecenia | strażnica ścieżek ocenia tekst polecenia przed uruchomieniem; ścieżka złożona ze sklejonych napisów, z wyniku innego polecenia albo po zmianie katalogu wewnątrz polecenia wymaga rozbioru składni i ograniczeń procesu po stronie Operatora (ustalenie O1 przeglądu) |

## Pomiar

Pomiar z 19.11.2026 poleceniem `bun bench/run.ts --only bash-echo,bash-output,bash-background,work-list,work-status,work-output,monitor-pattern,powershell-echo,powershell-once --native-module index.ts` (rejestr zbiorczy `createNative`; mediana czasu doręczenia wyniku, znaki w kontekście łącznie z potwierdzeniem). Kolumna „Przed” podaje stronę natywną z gałęzi `danacotools-integration` sprzed poprawek, zmierzoną tym samym poleceniem.

| Scenariusz | MCP | Przed | Natywnie | Przyspieszenie | Oszczędność znaków |
|---|---|---|---|---|---|
| `bash-echo` (`echo bench`) | 5,40 ms, 55 zn. | 1,91 ms, 22 zn. | 2,07 ms, 22 zn. | 2,6 | 2,5 |
| `bash-output` (`seq 1 2000`) | 9,72 ms, 4407 zn. | 3,50 ms, 1005 zn. | 3,30 ms, 1005 zn. | 2,9 | 4,4 |
| `bash-background` (pętla 150000 kroków) | 264,50 ms, 3001 zn., wywołania odpytujące | 206,42 ms, 22 zn. | 208,03 ms, 22 zn., bez wywołań dodatkowych | 1,3 | 136 |
| `powershell-echo` (`Write-Output bench`) | 156,09 ms, 55 zn. | 205,87 ms, 23 zn. | 1,82 ms, 23 zn. | 86 | 2,4 |
| `powershell-once` (to samo z `cwd`) | 146,48 ms, 55 zn. | 214,10 ms, 23 zn. | 26,69 ms, 23 zn. | 5,5 | 2,4 |
| `work-list` | 1,31 ms, 815 zn. | 0,52 ms, 793 zn. | 0,44 ms, 258 zn. | 3,0 | 3,2 |
| `work-status` | 1,13 ms, 501 zn. | 0,39 ms, 54 zn. | 0,31 ms, 50 zn. | 3,6 | 10 |
| `work-output` | 1,25 ms, 642 zn. | 0,41 ms, 288 zn. | 0,34 ms, 191 zn. | 3,7 | 3,4 |
| `monitor-pattern` | 251,56 ms, 266 zn. (blokuje do trafienia) | 0,63 ms, 59 zn. | 0,73 ms, 59 zn. (rejestracja; trafienia zdarzeniami) | 345 | 4,5 |

- `bash-background`: przyspieszenie ogranicza czas wykonania samego polecenia (około 200 ms pętli po obu stronach); zysk natywny to brak wywołań odpytujących i 22 znaki wobec 3001.
- `powershell-echo`: start `pwsh` (około 150 ms) następuje raz na sesję, w wywołaniu rozgrzewającym pomiaru; pierwsze polecenie nowej sesji ponosi ten koszt.
- `powershell-once`: czas wyznacza utworzenie osobnej przestrzeni wykonania dla polecenia jednorazowego (około 15 ms) i kopia stanu sesji.
- `work-list`: w pełnym przebiegu pomiaru (63 scenariusze w jednej sesji) wykaz miał 1158 znaków wobec 815 w MCP; teraz zadania zakończone zajmują najwyżej pięć wierszy i wiersz licznika niezależnie od liczby zadań sesji.
- Pomiary poniżej 1 ms mają rozrzut porównywalny z różnicą między przebiegami.

## Testy

`cd native && bun test terminal` — `tests/bash.test.ts`, `tests/powershell.test.ts`, `tests/persistent.test.ts` (trwały proces sesji), `tests/delivery.test.ts` (`notify`, kod wyjścia, okres timera), `tests/paths.test.ts` (ścieżki chronione, wpięcie analizatora), `tests/guard.test.ts`, `tests/boundary.test.ts`, `tests/units.test.ts` oraz testy `work/tests`. Testy `powershell.test.ts` i `persistent.test.ts` wymagają programu `pwsh`.
