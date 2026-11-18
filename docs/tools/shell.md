<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Podsystem shell: Bash, Jobs, Monitor, PowerShell

Port programu `shell` serwera MCP Danaco (`/danaco-nexus/danaco-projects/danaco-code-mcp/shell/danaco_shell/{tools,jobs,session,monitor}.py`)
do narzędzi wbudowanych Danaco Code. Kod: `src/tools/shell/`, testy: `tests/tools/shell/`.

## Moduły

| Moduł | Odpowiedzialność |
|---|---|
| `settings.ts` | stałe reguły 3 sekund, grupa zmiennych `TOOLS_SHELL`, katalog tymczasowy i katalog zadań, sufit `wait_s` |
| `text.ts` | czyszczenie wyjścia (ANSI, `\r`, powtórzenia), cięcie głowa/ogon, filtr, wiersze błędów, procent |
| `files.ts` | zapis atomowy, JSON, rozmiar i wiersze plików, odczyt od przesunięcia, kursor, procesy |
| `output.ts` | składanie wyjścia według trybu, znacznik cięcia, procent z plików |
| `guard.ts` | ścieżki chronione, maskowanie poświadczeń, środowisko polecenia |
| `job.ts` | model zadania `job-N`, stan z plików, prefiks `ulimit` |
| `runner.ts` | osobny proces nadzorujący zadanie (`bun runner.ts run <katalog>`) |
| `manager.ts` | menedżer zadań sesji: identyfikatory, start, zadania zewnętrzne i wewnętrzne, stan, stop |
| `notifier.ts` | błędy `JobNotFound`/`JobLimit`, sygnał budzący, sygnały do grup procesów |
| `waiting.ts` | czekanie na koniec zadania, dowolne zadanie i zdarzenie wyjścia |
| `prune.ts` | purge i sprzątanie po `JOBS_KEEP_DAYS` |
| `session.ts` | trwała sesja bash (`ShellSession`, `SessionPool`, bootstrap migawki) |
| `state.ts` | środowisko wykonawcze sesji (menedżer + pula), środowisko potomków, zapamiętany cwd |
| `request.ts` | walidacja pól Bash/PowerShell, zakaz poleceń czekających, funkcje odczytu argumentów |
| `results.ts` | wyniki OK/EXIT/SIG/TIMEOUT/LOST, BG, JOB, STOP, rezerwowe `result.json` |
| `views.ts` | modele widoku (panel + pary + log, tabela zadań, Monitor) |
| `schema.ts` | opisy i schematy JSON narzędzi |
| `bash.ts`, `powershell.ts`, `jobs.ts`, `monitor.ts` | definicje narzędzi |
| `index.ts` | `SHELL_TOOLS`, `createShellTools`, `registerShell` |

## Narzędzia

| Narzędzie | Skutki | Parametry (typ, domyślnie) | Wynik |
|---|---|---|---|
| `Bash` | exec | `command` (string, wymagany, 1–100000 znaków), `cwd` (string, katalog sesji), `timeout_s` (integer 1–86400, brak), `timeout` (integer ms 1–86400000, brak), `background` (boolean, false), `run_in_background` (boolean, false), `shell` (string `^[A-Za-z0-9_-]{1,32}$`, `main`), `restart` (boolean, false), `stdin` (string ≤ 1000000, brak), `stdin_file` (string, brak), `env` (object {nazwa: string}, brak), `max_output_chars` (integer 0–10000, 4000), `tail` (boolean, false), `merge_stderr` (boolean, false), `description` (string ≤ 200), `label` (string ≤ 80), `output` (enum auto/head_tail/head/tail/stderr/errors/summary/none, auto), `output_filter` (string ≤ 500), `filter_context` (integer 0–20, 0), `dedupe_lines` (boolean, true), `quiet_on_success` (boolean, false), `max_mem_mb` (integer ≥ 0, 0), `max_cpu_s` (integer ≥ 0, 0), `nice` (integer 0–19, 0), `progress_regex` (string ≤ 200), `notify` (enum none/exit/error, exit) | tekst `OK <czas> <N>L` + wyjście, `EXIT/SIG/TIMEOUT/LOST …` + wyjście, `BG job-N after 3s` + wskazówka, `JOB job-N`; dane: exitCode, signal, timedOut, durationMs, cwd, stdoutPath, stderrPath, truncated, jobId, state, outputLines, errorLines, runnerError, usage, shell, background, notes |
| `PowerShell` | exec | jak `Bash` bez `shell` i `restart`; `cwd` to katalog roboczy procesu | jak `Bash` |
| `Jobs` | exec | `action` (enum status/output/stop/list/rerun/purge/wait_any/shells, wymagany), `job_id` (string ≤ 40, ostatnie zadanie w tle), `since` (integer ≥ 0, 0), `cursor` (string `<stdout>.<stderr>`), `wait_s` (integer 0–3, 0; z `wait_for`/`until` 3), `max_output_chars` (0–10000, 4000), `wait_for` (regex ≤ 500), `until` (enum exit/output/any; exit przy status, any przy output), `output`, `output_filter`, `filter_context`, `dedupe_lines`, `signal` (enum TERM/INT/HUP/KILL, TERM), `grace_s` (number 0–60, 5), `older_than_s` (integer ≥ 0, 0), `progress_regex` (string ≤ 200) | wiersz stanu `RUN|DONE|FAIL|STOP|STALL job-N <kod|-> <wiek>s[ · <p> %]`, wyjście przyrostowe z `nextCursor`, `OK stop job-N`, `JOB job-M` (rerun), `OK purge N`, `OK 0` + `running: …` (wait_any), wiersze powłok (shells) |
| `Monitor` | read | `job_id` (string ≤ 40, wszystkie działające), `pattern` (regex ≤ 500), `wait_s` (integer 0–3, 0), `until` (enum match/exit/timeout, match), `max_lines` (integer 1–500, 50), `cursor` (string z poprzedniego wyniku) | `MONITOR <L>L <E>E running: <ids|none>` + zdarzenia końca + wiersze `job-N[!] | tekst` + `cursor: <c>`; dane: lines, events, running, nextCursor |

## Zmienne grupy `TOOLS_SHELL` (`DANACO_TOOLS_SHELL_<NAZWA>`)

Liczby pierwowzoru są zmiennymi z tą samą wartością domyślną; zmienna główna grupy to `DANACO_CODE_CLI_TOOLS_SHELL`.
Wyjątkiem są stałe reguły 3 sekund (jak w pierwowzorze): `FOREGROUND_S = 3` (czas pierwszego planu Bash
i PowerShell) oraz `WAIT_MAX_S = 3` (sufit `wait_s` Jobs i Monitor); żadna zmienna ich nie wydłuża.

Środowisko pochodzi wyłącznie z `context.env` wywołania: z niego czytane są zmienne grupy (`readGroup`),
`TMPDIR`/`TEMP`/`TMP` (katalog tymczasowy, inaczej `/tmp`), `HOME` (rozwinięcie `~`, inaczej wpis konta w bazie
systemu), `PATH` (wyszukanie pwsh) oraz zmienne przekazywane procesom potomnym. `createShellTools(env)` buduje
definicje z ustawień w przekazanym środowisku (PowerShell tylko z pwsh), `SHELL_TOOLS` to pełny zestaw czterech
definicji z wartościami domyślnymi, a `registerShell(registry, tools = SHELL_TOOLS)` rejestruje podany zestaw.

| Zmienna | Domyślnie | Znaczenie |
|---|---|---|
| `JOBS_WAIT_MAX_S` | 3 | może wyłącznie skrócić `WAIT_MAX_S` |
| `JOBS_DIR` | `$TMPDIR/danaco-tools/shell-jobs` | katalog zadań |
| `JOBS_MAX` | 8 | najwyższa liczba działających zadań w tle |
| `JOBS_KEEP_DAYS` | 2 | po tylu dobach zakończone zadania i nieużywane migawki są usuwane |
| `JOBS_STALL_S` | 300 | brak wyjścia dłużej niż tyle sekund daje stan STALL |
| `JOBS_NOTIFY` | exit | domyślny tryb `notify` |
| `PROGRESS_REGEX` | (puste) | domyślne wyrażenie postępu |
| `ENV_ALLOWED` | DANACO_SESSION,TMPDIR | lista dozwolona pola `env` |
| `OUTPUT_MODE` | auto | domyślny tryb wyjścia |
| `OUTPUT_MAX_CHARS` | 4000 | domyślny limit znaków wyjścia |
| `RESULT_MAX_CHARS` | 10000 | sufit `max_output_chars` |
| `OUTPUT_HEAD_RATIO` | 0.375 | udział głowy przy cięciu (0.05–0.95) |
| `COLLAPSE_REPEATS` | true | zwijanie powtórzeń wierszy |
| `STRIP_ANSI` | true | usuwanie sekwencji sterujących |
| `COLLAPSE_CR` | true | zwijanie przerysowań `\r` |
| `FOREGROUND` | true | wyłączenie (`false`) odrzuca polecenia bez `background` kodem `disabled` |
| `TIMEOUT_MAX_S` | 86400 | górna granica `timeout_s` |
| `LIMIT_MEM_MB` | 0 | sufit `max_mem_mb` (0 = bez sufitu) |
| `LIMIT_CPU_S` | 0 | sufit `max_cpu_s` |
| `QUIET_ON_SUCCESS` | false | domyślna wartość pola `quiet_on_success` |
| `USAGE` | true | dopisywanie zużycia zasobów do danych |
| `FOLLOW` | false | trzymanie wywołania do końca zadania zamiast `BG` |
| `POWERSHELL_PATH` | (puste) | ścieżka pwsh |
| `POWERSHELL_FALLBACK` | /danaco-nexus/danaco-programs/bin/pwsh | pwsh katalogu programów, gdy brak w PATH |
| `COMMAND_MAX_CHARS` | 100000 | długość `command` |
| `STDIN_MAX_CHARS` | 1000000 | długość `stdin` |
| `ENV_VALUE_MAX_CHARS` | 4096 | długość wartości w `env` |
| `PATH_MAX_CHARS` | 4096 | długość `cwd` i `stdin_file` |
| `LABEL_MAX_CHARS` | 80 | długość `label` |
| `DESCRIPTION_MAX_CHARS` | 200 | długość `description` |
| `SHELL_NAME_MAX_CHARS` | 32 | długość `shell` |
| `JOB_ID_MAX_CHARS` | 40 | długość `job_id` |
| `REGEX_MAX_CHARS` | 500 | długość `output_filter`, `wait_for`, `pattern` |
| `PROGRESS_REGEX_MAX_CHARS` | 200 | długość `progress_regex` |
| `FILTER_CONTEXT_MAX` | 20 | sufit `filter_context` |
| `FILTER_MATCH_MAX` | 2000 | najwyższa liczba trafień `output_filter` |
| `NICE_MAX` | 19 | sufit `nice` |
| `LIMIT_VALUE_MAX` | 1000000 | sufit pól `max_mem_mb` i `max_cpu_s` |
| `GRACE_MAX_S` | 60 | sufit `grace_s` |
| `TERM_GRACE_S` | 5 | domyślna zwłoka przed KILL |
| `CANCEL_GRACE_S` | 3 | zwłoka przed KILL po anulowaniu wywołania i po limicie zadania sesji |
| `OLDER_THAN_MAX_S` | 1000000000 | sufit `older_than_s` |
| `SINCE_MAX` | 1000000000000 | sufit `since` |
| `WAIT_S_INPUT_MAX` | 86400 | sufit wejściowy `wait_s` Jobs (ucinany do `WAIT_MAX_S`) |
| `MONITOR_MAX_LINES` | 50 | domyślna liczba wierszy Monitor |
| `MONITOR_LINES_CEILING` | 500 | sufit `max_lines` |
| `MONITOR_READ_LIMIT` | 262144 | bajty czytane naraz przez Monitor |
| `MONITOR_LINE_MAX_CHARS` | 500 | długość wiersza Monitor |
| `POLL_MS` | 250 | okres odpytywania Monitor i czekania |
| `CANCEL_POLL_MS` | 250 | okres sprawdzania anulowania |
| `READ_CAP` | 4194304 | bajty wyjścia czytane w całości |
| `READ_HEAD` | 1048576 | początek przy większym wyjściu |
| `PROGRESS_WINDOW` | 16384 | końcowe bajty przeszukiwane wyrażeniem postępu |
| `PROGRESS_COUNT_MAX_BYTES` | 67108864 | powyżej tego licznik wierszy postępu jest pomijany |
| `SUMMARY_LINES` | 8 | wiersze trybu `summary` |
| `HANDOFF_TAIL_CHARS` | 1500 | sufit wyjścia w wyniku `BG` |
| `TAIL_LINES` | 5 | ostatnie wiersze w podglądzie procesu |
| `STARTUP_GRACE_S` | 30 | czas, przez który zadanie bez PID runnera jest startujące |
| `READY_TIMEOUT_S` | 15 | czekanie na gotowość powłoki sesji |
| `STOP_PGID_RETRIES` | 50 | próby odczytu `pgid` przy stop (co `STOP_PGID_POLL_MS`) |
| `STOP_PGID_POLL_MS` | 20 | odstęp prób odczytu `pgid` |
| `PROTECTED_PATHS` | /etc/danaco/secrets | katalogi chronione |
| `PROTECTED_SEGMENTS` | .sekrety,.ssh,.gnupg | segmenty ścieżki chronione |

## Zachowania i przypadki brzegowe (numerowane)

### Czyszczenie i cięcie wyjścia (`text.ts`, `files.ts`, `output.ts`)
1. `stripAnsi` usuwa kolory, ruchy kursora i tytuł okna (OSC); tekst bez ESC wraca bez zmian.
2. `collapseCr` zwija przerysowania `\r` jak terminal: późniejszy odcinek nadpisuje początek wiersza; `\r\n` to zwykły koniec wiersza.
3. `collapseRepeats` zamienia kolejne identyczne niepuste wiersze na `wiersz (×N)`; puste wiersze nie są zwijane.
4. `cleanText` stosuje tylko włączone kroki (`ansi`, `cr`, `repeats`).
5. `formatDurationCompact`: `<0.1s` poniżej 50 ms, inaczej jedno miejsce po kropce i `s`.
6. `splitHeadTail`: tekst w limicie wraca w całości; inaczej głowa 3/8 i ogon 5/8 (ratio), cięcie na granicach wierszy, liczba pominiętych wierszy; tryb `head` ratio 1.0, `tail` 0.0.
7. `filterText` zwraca wiersze pasujące do wzorca z kontekstem; odcinki rozdziela `--`; najwyżej `FILTER_MATCH_MAX` trafień.
8. `errorLines` rozpoznaje error/fail/fatal/exception/traceback/panic/denied/cannot/unable/not found/command not found/No such file oraz polskie błąd/błędy/niepowodzenie.
9. `percentFrom` czyta ostatni `NN%` z ostatnich 5 niepustych wierszy (plik `progress`, potem koniec stdout), tylko 0–100.
10. `readChunk` przy trwającym zadaniu kończy na ostatnim pełnym wierszu; bez żadnego `\n` i poniżej limitu zwraca pusty tekst; `final` zwraca też niedokończony ogon.
11. `readWindow` przy wyjściu większym niż `READ_CAP` zwraca początek (`READ_HEAD`) i koniec, licząc pominięte wiersze.
12. `parseCursor` przyjmuje `<liczba>.<liczba>`, odrzuca inne; `formatCursor` odwraca.
13. `fileLines` liczy ostatni wiersz bez `\n`; pusty plik to 0.
14. `composeOutput` tryb `auto`: stdout, potem stderr, czyszczenie, zwijanie powtórzeń, cięcie z jednym znacznikiem `…[+NL, file=<ścieżki>]`; `truncated` ustawione.
15. Znacznik cięcia nazywa pliki strumieni użytych w tekście (stdout i stderr, albo jeden).
16. Tryby `head` i `tail` zostawiają jedną stronę; `stderr` tylko stderr (albo stdout przy `merge`); `errors` stderr + wiersze błędów stdout; `summary` ostatnie 8 wierszy i `truncated` gdy więcej; `none` pusty tekst.
17. `output_filter` zawęża do pasujących wierszy; `errorCount` liczony zawsze.
18. Odczyt przyrostowy od przesunięć zwraca tylko nowe pełne wiersze i nowe przesunięcia.
19. `merge_stderr` pomija plik stderr (`stderrLines` 0).
20. `dedupe_lines=false` wyłącza zwijanie powtórzeń.

### Postęp z wyrażenia (`progress_regex`)
21. `compileProgressRegex`: puste, dłuższe niż 200 znaków albo niepoprawne wyrażenie daje `null`.
22. `regexPercent`: ostatnie trafienie, grupa 1 musi być liczbą (przecinek dopuszczony), wynik ucięty do 100; wzorzec bez grupy 1 daje `null`.
23. `outputPercent` przeszukuje końcowe 16 KiB stdout i stderr; wygrywa plik zmieniony później.
24. Pole `progress_regex` niepoprawne → `invalid_argument` z komunikatem `progress_regex: …`; zmienna `PROGRESS_REGEX` niepoprawna albo zbyt długa jest pomijana.
25. `progress_regex` w `Jobs status/output/list/wait_any` dopisuje ` · <p> %` do wiersza stanu tylko w pamięci wywołania (meta.json bez zmian); bez pola wiersz jest bez procentu nawet gdy zadanie ma zapisane wyrażenie.

### Zadania (`job.ts`, `manager.ts`, `runner.ts`)
26. Identyfikatory `job-N` rosną; przydział katalogu atomowym `mkdir`; równoległe starty dostają różne identyfikatory.
27. Stan z plików: brak `result.json` + żywy runner = `running`; `stopped` gdy result.stopped; `done` gdy kod 0 i bez timeoutu; inaczej `failed`; runner zniknął bez wyniku = `lost`.
28. Zadanie bez PID runnera młodsze niż `STARTUP_GRACE_S` jest startujące (nie `lost`).
29. Runner uruchamia polecenie w nowej sesji (własna grupa procesów), zapisuje `pgid`, po `timeout_s` wysyła TERM grupie, po `TERM_GRACE_S` KILL; kod 124 i `timedOut`.
30. Śmierć od sygnału daje kod 128+N i nazwę sygnału bez `SIG`.
31. Stop: plik `stop`, sygnał do grupy, po `grace_s` KILL, potem KILL runnera; `stopped=true`; stop zakończonego zadania jest nieszkodliwy.
32. Zwykłe zakończenie nie zabija demona uruchomionego w tle przez polecenie (grupa zabijana tylko po timeout/stop).
33. Błąd startu runnera (ENOENT itp.) daje `result.json` z kodem 127 i `runnerError`; zadanie nie wisi.
34. `JOBS_MAX` dotyczy wyłącznie działających zadań w tle; przekroczenie daje `JobLimit` → `ToolError limit` z komunikatem o `DANACO_TOOLS_SHELL_JOBS_MAX`; zadanie zarezerwowane bez PID liczy się jako działające.
35. `listJobs(backgroundOnly)` zwraca zadania w kolejności numerów; `get` odrzuca identyfikatory spoza `job-\d+` (`JobNotFound`).
36. `displayState`: RUN, STALL (bezczynność ≥ `JOBS_STALL_S` > 0), DONE, FAIL (także lost), STOP.
37. `purge(olderThan)` usuwa tylko zakończone zadania starsze niż podane sekundy; zwraca liczbę.
38. `pruneOld` po `JOBS_KEEP_DAYS` usuwa zakończone zadania wszystkich sesji z katalogu (tylko własne konto), puste katalogi obcych sesji oraz nieużywane migawki `shells/<nazwa>`; zachowuje katalog bieżącej sesji; `keep_days ≤ 0` wyłącza.
39. `waitEvent`: czeka na koniec zadania, nowe niepuste wyjście (`until` output/any) albo wiersz pasujący do `wait_for`; każdy bajt czytany raz; zwraca przesunięcia początku porcji z trafieniem; wzorzec nie dopasowuje przez granicę strumieni; puste wyjście nie budzi.
40. `waitAny` zwraca najwcześniej zakończone zadanie albo `null` po czasie.
41. `atomicWrite` zapisuje przez plik tymczasowy i `rename`; po błędzie usuwa plik tymczasowy; prawa 0600.
42. `stdin` tekst trafia do `stdin.txt` zadania; `stdin_file` zapamiętane do rerun.
43. Środowisko zadania to dokładnie przekazane (zestaw systemowy bez poświadczeń + jawne dopiski).
44. `cwd` zadania z pola albo zapamiętany katalog sesji; nieistniejący katalog zadania w tle daje kod 127 i `runnerError`.
45. Limity zasobów zadań w tle (`max_mem_mb`, `max_cpu_s`, `nice`) obowiązują przez wrapper `ulimit`/`renice`.
46. Zadanie w tle zapisuje plik `progress` (`DANACO_TOOLS_SHELL_JOB_PROGRESS`), z którego czytany jest procent.

### Trwała sesja bash (`session.ts`)
47. Jeden proces `bash --noprofile --norc` na sesję i nazwę powłoki, we własnej grupie procesów; polecenie w `user.sh`, wykonywane przez `source`; stan (cwd, zmienne, funkcje, aliasy, shopt, set) przechodzi do następnych wywołań.
48. Po każdym poleceniu migawka `state.sh` (0600, bez funkcji `__danaco*`, bez `history`/`errexit`) i `cwd`; zapisuje ją tylko powłoka o PID z `shell.pid`.
49. Nowa powłoka odtwarza stan z migawki; `restored` daje notkę `new shell <nazwa> restored from the state snapshot`.
50. `exit`, `set -e`, `set -u`, sygnał kończą proces powłoki: wynik `EXIT <kod>` albo `SIG <nazwa>` + notka o nowej powłoce z migawki sprzed polecenia.
51. `cwd` albo `env` z pola, albo limity (`max_mem_mb`, `max_cpu_s`, `nice`) wykonują polecenie w podpowłoce `( … )`: stan sesji bez zmian.
52. `restart=true` zamyka powłokę, kasuje `state.sh` i `cwd`, notka `shell <nazwa> restarted (restart=true)`.
53. Wywołania tej samej powłoki są szeregowane: drugie czeka najwyżej `FOREGROUND_S`, potem błąd `limit` `Shell <nazwa> is running <job-id>` z podpowiedzią; inna nazwa `shell` działa równolegle.
54. Powłoka odłączona (polecenie w tle) albo martwa jest zastępowana nową z migawki przy następnym wywołaniu.
55. Brak gotowości w `READY_TIMEOUT_S` → `ToolError unavailable`.
56. `stdin` tekst i `stdin_file` trafiają do polecenia sesji; polecenie czytające stdin bez `stdin` dostaje `/dev/null` (nie wisi); wejście nie przecieka do następnego polecenia.
57. `merge_stderr` zachowuje kolejność zdarzeń w jednym pliku.
58. Niepoprawny UTF-8 w wyjściu nie jest błędem (zastępowanie znaków); plik ma oryginalne bajty.
59. Błąd składni daje `EXIT <kod≠0>` i zachowuje stan sesji.
60. `shells` opisuje powłoki: BUSY/IDLE/DEAD, nazwa, pid, cwd, bieżące zadanie.
61. Katalog chroniony nie zostaje katalogiem sesji: zapamiętany `cwd` chroniony jest pomijany, powłoka startuje w poprzednim dozwolonym.

### Bash: parsowanie żądania (`request.ts`)
62. `command` wymagany, 1–100000 znaków, bez NUL (`invalid_argument`).
63. `background` albo `run_in_background` ustawia tło.
64. Polecenia czekające na pierwszym planie (`sleep`, `usleep`, `wait`, `watch`, `tail -f/-F/--follow`, `read -t`, `Start-Sleep`, także po `sudo`, `nohup`, `time`, `env`, `nice`, `command`, `builtin`, `exec`, w `( )`, `$( )`, po `;`, `&&`, `|`) → `ToolError denied` z nazwą polecenia i podpowiedzią `background=true`; w tle dozwolone; `sleepy`, `echo sleep` nie są blokowane.
65. `FOREGROUND=false` → `disabled` dla poleceń bez tła.
66. `timeout` (ms) bez `timeout_s` jest zamieniany na sekundy w górę (`ceil`), minimum 1; `timeout_s` ponad `TIMEOUT_MAX_S` → `invalid_argument`; brak = 0 (bez limitu).
67. `shell` musi pasować do `[A-Za-z0-9_-]{1,32}`; domyślnie `main`.
68. `stdin` musi być napisem ≤ 1000000 znaków; `stdin_file` przechodzi kontrolę ścieżki chronionej (`protected_path`) i musi istnieć (`not_found`).
69. `env`: obiekt, nazwy `[A-Za-z_][A-Za-z0-9_]*`, nazwa z poświadczeniem (TOKEN, SECRET, PASSWORD, PASSWD, CREDENTIAL, API_KEY, APIKEY, PRIVATE_KEY, AUTH) → `invalid_argument` z podpowiedzią o pliku 0600; nazwa spoza `ENV_ALLOWED` → `invalid_argument` z `DANACO_TOOLS_SHELL_ENV_ALLOWED`; wartość napis ≤ 4096 bez NUL.
70. `cwd`: rozwinięcie `~`, ścieżka względna względem katalogu sesji, nieistniejący → `not_found`; chroniony → `protected_path`.
71. `label` albo pierwsze 80 znaków `description`.
72. `max_mem_mb`/`max_cpu_s`: sufit ze zmiennych `LIMIT_MEM_MB`/`LIMIT_CPU_S` (0 = brak); `nice` 0–19.
73. `output_filter`, `wait_for`, `pattern`: niepoprawne wyrażenie → `invalid_argument`.
74. `tail=true` bez `output` daje tryb `tail`; `max_output_chars` 0–10000, domyślnie `OUTPUT_MAX_CHARS` (ucięte do `RESULT_MAX_CHARS`).

### Bash: wynik (`bash.ts`)
75. Sukces: tekst = wyjście (+ notki `[…]`), dane `OK <czas> <N>L`; `quiet_on_success` albo puste wyjście → tylko wiersz `OK`.
76. Niepowodzenie: pierwszy wiersz `TIMEOUT <s>s`, `LOST <czas>`, `SIG <nazwa> <czas>` albo `EXIT <kod> <czas>[ runner: …]`, potem wyjście; `isError`; tryb `summary` dopisuje ` errors=<N>`.
77. Polecenie dłuższe niż `FOREGROUND_S` nie jest przerywane: wynik `BG job-N after 3s` + wskazówka (Jobs/Monitor, limit zadania, nowa powłoka), dotychczasowe wyjście (tryb `tail`, ≤ 1500 znaków), dane `state=running`, `background=true`; zadanie trafia na listę Jobs; ostrzeżenie gdy liczba zadań w tle przekracza `JOBS_MAX`.
78. `timeout_s` dla polecenia sesji przekazanego w tło działa jako limit całego zadania (zatrzymanie TERM po upływie).
79. `background=true` zwraca od razu `JOB job-N`; zadanie startuje z preludium odtwarzającym migawkę stanu (bez cwd); pole `env` ma pierwszeństwo nad eksportami migawki; zmiany stanu z tła nie wracają do sesji.
80. `FOLLOW=true` trzyma wywołanie do końca zadania i zwraca wynik końcowy z notką `job job-N ran in the background`.
81. Anulowanie wywołania (`signal`) zatrzymuje grupę procesów (TERM, po `CANCEL_GRACE_S` KILL) i daje `STOP job-N cancelled by client` ze stanem `stopped`.
82. Każde polecenie pierwszego planu ma katalog `job-N` (meta.json, stdout.txt, stderr.txt, result.json, pgid), więc `Jobs status/output/stop` działają też dla niego; stop z innego wywołania kończy pierwszy plan (`SIG`/`EXIT`), a następne polecenie dostaje nową powłokę.
83. Katalog końcowy polecenia (po `cd`) jest zapamiętywany w migawce i w pliku `cwd` sesji, chyba że jest chroniony.
84. Brak `result.json` po sygnale końca (przesłonięta funkcja pomocnicza) → wynik rezerwowy z kodem sygnału i notką.
85. Przed uruchomieniem bramka uprawnień `ctx.permission({tool, sideEffects: "exec", input, target: command})`; `deny`/`ask` → `ToolError permission`.
86. Komunikaty i etykiety są maskowane (`mask`): klucze prywatne, nagłówki autoryzacji, Bearer, znane tokeny, dane w URL, hasła w poleceniach, pary NAZWA=wartość.

### PowerShell (`powershell.ts`)
87. Brak `pwsh` (zmienna `POWERSHELL_PATH`, PATH, `POWERSHELL_FALLBACK`) → `unavailable`; narzędzie nie jest rejestrowane bez pwsh.
88. Każde wywołanie to osobny proces `pwsh -NoLogo -NoProfile -NonInteractive -Command`; brak stanu między wywołaniami; etykieta `pwsh: <label>` albo `pwsh`.
89. Pierwszy plan czeka `FOREGROUND_S`, potem `BG job-N after 3s`; `background=true` daje `JOB job-N`; kod wyjścia jak w Bash.

### Jobs (`jobs.ts`)
90. `action` wymagane z listy; brak → `invalid_argument` z wykazem.
91. Bez `job_id` status/output dotyczą ostatniego zadania w tle; brak zadań → `not_found` `No background jobs in this session.`; `stop` i `rerun` wymagają `job_id`; nieznane → `not_found` `Job job-N does not exist in this session.`.
92. Wiersz stanu: `<RUN|DONE|FAIL|STOP|STALL> job-N <kod|-> <wiek>s`; `list` dopisuje ` <label>` (w cudzysłowie, gdy zawiera spacje); brak zadań → `0`.
93. `status` czeka (gdy `wait_s`/`until`/`wait_for`) i zwraca wiersz; `isError` dla `lost`.
94. `output`: przyrost od `cursor` (`<stdout>.<stderr>`) albo `since`; niepoprawny kursor → `invalid_argument`; zakończone albo puste wyjście → nagłówek wiersza stanu + tekst; dane `nextCursor`, `truncated`, `outputLines`, `errorLines` (summary).
95. `wait_s` bez wartości: 0, a z `wait_for`/`until` sufit; wartość ponad sufit ucinana do `WAIT_MAX_S` (3) albo krótszego `JOBS_WAIT_MAX_S`.
96. `stop`: `signal` TERM/INT/HUP/KILL, `grace_s` 0–60 (domyślnie 5); tekst `OK stop job-N`; dane zadania.
97. `rerun`: zadanie wewnętrzne → `invalid_argument`; brak katalogu roboczego → `not_found`; brak pliku wejścia → `not_found`; argumenty przechodzą tę samą walidację (`parseShellRequest`, limity administratora, ścieżki, env); nowe zadanie w tle `JOB job-M`; zachowuje polecenie, cwd, merge, label, timeout_s, env, limity, progress_regex, notify, stdin_file.
98. `purge`: usuwa zakończone starsze niż `older_than_s`; `OK purge N`.
99. `wait_any`: czeka do `wait_s` na koniec dowolnego działającego zadania; zwraca wiersz stanu najwcześniej zakończonego; inaczej `OK 0` i `running: job-1, job-2` (bez zadań tylko `OK 0`).
100. `shells`: wiersze powłok albo `No persistent bash sessions in this process.`.
101. Akcje `stop`, `rerun`, `purge` przechodzą bramkę uprawnień (exec).

### Monitor (`monitor.ts`)
102. Bez `job_id` obserwuje wszystkie działające zadania w tle; z kursorem także zadania zakończone po poprzednim przeglądzie (start i koniec między wywołaniami), każde zgłoszone raz.
103. Wiersze `job-N | tekst` (stderr `job-N! | tekst`), długość ≤ 500, maskowane; zdarzenia końca `DONE|FAIL|STOP job-N <kod|-> <wiek>s[ · label]` przychodzą zawsze, także przy `pattern`.
104. `pattern` niepoprawny, `cursor` niepochodzący z Monitor → `invalid_argument`; nieznane `job_id` → `not_found`.
105. `until=match` wraca po pierwszych nowych wierszach albo zdarzeniu; `exit` czeka na koniec wszystkich obserwowanych (albo brak zadań); `timeout` czeka pełne `wait_s`; `wait_s` 0–3.
106. Kursor (base64url JSON: offsets, reported, since) zwraca tylko nowe wiersze; niepełny ostatni wiersz czeka, chyba że zadanie się zakończyło.
107. Nagłówek `MONITOR <L>L <E>E running: <ids|none>`, potem zdarzenia i wiersze, na końcu `cursor: <c>`; `max_lines` 1–500 (ostatnie).
108. Podczas oczekiwania ostatni wiersz trafia do widoku częściowego (`ctx.emit`).

### Ścieżki chronione i maskowanie (`guard.ts`)
109. `isProtected`: ścieżka po kanonizacji (i rozwiązaniu dowiązań) pod `PROTECTED_PATHS` albo zawierająca segment z `PROTECTED_SEGMENTS`; `checkPath` rzuca `ToolError protected_path` bez ujawniania istnienia.
110. `mask` zastępuje `[MASKED]`: bloki kluczy prywatnych, nagłówki Authorization, Bearer, JWT/ghp_/sk-/AKIA/xox/glpat/AIza/hf_/npm_/sk_live/SG., dane w URL, `--password`, `mysql -p`, nagłówki `x-*-key`, pary NAZWA=wartość (≥ 8 znaków, bez nazw ze ścieżką `_FILE/_PATH/_DIR`).
111. `commandEnvironment`: tylko PATH, HOME, USER, LOGNAME, LANG, LANGUAGE, LC_*, TERM, TZ, TMPDIR, SHELL, XDG_CACHE_HOME, XDG_RUNTIME_DIR, bez nazw z poświadczeniami; dopiski TMPDIR, DANACO_SESSION, DANACO_CODE_CLI_SESSION_ID i nazwy z `ENV_ALLOWED`.

## Różnice wobec pierwowzoru (decyzje)
- Teksty wyniku po angielsku (`after 3s`, `running:`, `none`); znaczniki `OK/EXIT/SIG/TIMEOUT/LOST/BG/JOB/MONITOR/DONE/FAIL/STOP/STALL` bez zmian.
- Środowisko jest przekazywane w `context.env` (w pierwowzorze środowisko procesu serwera).
- Zużycie zasobów (`usage`: user_s, system_s, maxrss_kb) nie jest dostępne z Node/Bun bez `wait4`; pole `usage` pozostaje puste.
- Zasoby MCP `danaco://job/...`, dziennik aktywności i powiadomienia `notifications/message` nie mają odpowiednika; `notify` jest zapisywane w zadaniu i zwracane w danych, a zakończenie zadania w tle trafia do `ctx.emit` jako widok.
- Kursor Monitor jest jawnym polem `cursor` (w pierwowzorze argument rdzenia).
