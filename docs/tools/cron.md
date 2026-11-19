<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Podsystem narzędzi `cron`

Port programu `danaco_cron` (pakiet Python w `/danaco-nexus/danaco-projects/danaco-code-mcp/cron`) do narzędzi wbudowanych Danaco Code. Katalog kodu: `/danaco-nexus/danaco-projects/danaco-code/src/tools/cron/`, testy: `/danaco-nexus/danaco-projects/danaco-code/tests/tools/cron/`.

## Narzędzia

| Narzędzie | Parametry wejścia (typ, domyślnie) | Skutki | Wynik |
|---|---|---|---|
| `CronCreate` | `schedule: string` (wymagane) — wyrażenie cron 5-polowe albo interwał (`every 10m`, `30s`, `2h`, `1d`); `command: string` (brak) — polecenie bash w tle, wyklucza `message`; `message: string` (brak) — komunikat do `inbox.jsonl`, wyklucza `command`; `confirm_command: boolean` (false) — jawna zgoda na polecenie; `timeout_s: integer` 1–86400 (900, zmienna `DANACO_TOOLS_CRON_TIMEOUT_S`); `cwd: string` (katalog sesji/serwera) — katalog roboczy polecenia sprawdzany polityką ścieżek; `max_runs: integer` 1–100000 (bez limitu); `expires: string` (bez wygaśnięcia) — czas względny (`2h`, `+30m`, `1d`) albo data ISO 8601; `name: string` ≤ 80 znaków (brak) | `exec` dla `command` (bramka uprawnień), `write` dla `message` | `data = { job, ...job }` (pola: `id`, `name`, `schedule`, `action`, `state`, `next_run`, `last_run`, `runs`, `max_runs`, `expires`, `last_exit`); `text` = wiersz `id | state | schedule | next … | last … | runs N[/M] | akcja`; widok: panel z listą par klucz–wartość i osią czasu (utworzono → następne uruchomienie → wygaśnięcie) |
| `CronList` | `state: "all" \| "active" \| "completed" \| "expired"` (`all`) | `read` | `data = { jobs: [...], count }`; `text` = wiersze jak wyżej albo `No cron jobs.`; widok: tabela zadań (kolumny id, state, schedule, next_run, last_run, runs, action) |
| `CronDelete` | `id: string` (wymagane, 1–64 znaki) — identyfikator `cron-N` | `write` (bramka uprawnień) | `data = { id, deleted: true }`; `text` = `deleted cron-N`; widok: panel potwierdzenia |

Wykonawca harmonogramu (`CronScheduler`) nie jest narzędziem; zgłasza uruchomienia jako zdarzenia `process` pod nazwą pomocniczą `CronRun`.

## Zmienne grupy `TOOLS_CRON`

| Zmienna | Znaczenie | Domyślnie |
|---|---|---|
| `DANACO_CODE_CLI_TOOLS_CRON` | zmienna główna grupy | — |
| `DANACO_TOOLS_CRON_MAX_JOBS` | limit aktywnych zadań (co najmniej 1) | 50 |
| `DANACO_TOOLS_CRON_TICK_S` | okres obiegu wykonawcy w sekundach (co najmniej 0,05) | 1 |
| `DANACO_TOOLS_CRON_TIMEOUT_S` | domyślny limit czasu jednego uruchomienia polecenia (1–`MAX_TIMEOUT_S`) | 900 |
| `DANACO_TOOLS_CRON_MAX_TIMEOUT_S` | górna granica `timeout_s` | 86400 |
| `DANACO_TOOLS_CRON_KILL_GRACE_S` | zwłoka między SIGTERM a SIGKILL | 3 |
| `DANACO_TOOLS_CRON_EXIT_GRACE_S` | czekanie na koniec procesów poleceń przy wyjściu procesu Danaco Code (SIGTERM → SIGKILL) | 1 |
| `DANACO_TOOLS_CRON_MISSED_GRACE_S` | tolerancja spóźnienia terminu; większe spóźnienie jest pomijane | 120 |
| `DANACO_TOOLS_CRON_MIN_INTERVAL_S` | najkrótszy interwał | 30 |
| `DANACO_TOOLS_CRON_MAX_INTERVAL_DAYS` | najdłuższy interwał w dniach | 366 |
| `DANACO_TOOLS_CRON_SEARCH_DAYS` | horyzont szukania terminu wyrażenia cron w dniach | 1830 |
| `DANACO_TOOLS_CRON_MAX_COMMAND` | najdłuższe polecenie (znaki) | 4000 |
| `DANACO_TOOLS_CRON_MAX_TEXT` | najdłuższy komunikat (znaki) | 2000 |
| `DANACO_TOOLS_CRON_MAX_RUNS_LIMIT` | górna granica `max_runs` | 100000 |
| `DANACO_TOOLS_CRON_MAX_NAME` | najdłuższa nazwa zadania (znaki, nadmiar jest ucinany) | 80 |
| `DANACO_TOOLS_CRON_MAX_ID` | najdłuższy identyfikator w `CronDelete` | 64 |
| `DANACO_TOOLS_CRON_KEEP_LOGS_PER_JOB` | liczba zachowywanych plików wyjścia na zadanie | 10 |
| `DANACO_TOOLS_CRON_TAIL_LINES` | liczba wierszy końcówki wyjścia w zdarzeniu końca polecenia | 5 |
| `DANACO_TOOLS_CRON_TAIL_LINE_CHARS` | najdłuższy wiersz końcówki (znaki) | 200 |
| `DANACO_TOOLS_CRON_PREVIEW_COMMAND_CHARS` | długość polecenia w komunikacie zdarzenia startu | 120 |
| `DANACO_TOOLS_CRON_COMMAND_SHA_CHARS` | długość skrótu polecenia w audycie | 16 |
| `DANACO_TOOLS_CRON_LOCK_WAIT_MS` | najdłuższe czekanie na blokadę magazynu między procesami | 5000 |
| `DANACO_TOOLS_CRON_LOCK_RETRY_MS` | odstęp prób zdobycia blokady magazynu | 10 |
| `DANACO_TOOLS_CRON_PROTECTED_ROOTS` | lista katalogów chronionych dla `cwd` (rozdzielana przecinkami) | `/etc/danaco/secrets` |

## Ponumerowane zachowania i przypadki brzegowe

### Harmonogram (`schedule.ts`)

1. Interwał: `every 10m`, `co 2h`, `90s`, `1d` (jednostki `s`, `m`, `h`, `d`, bez względu na wielkość liter, odstęp między liczbą i jednostką dozwolony); nadmiarowe białe znaki są zwijane.
2. Interwał poza zakresem `MIN_INTERVAL_S`–`MAX_INTERVAL_DAYS` (np. `every 5s`, `every 400d`) → błąd `invalid_argument` z komunikatem o zakresie.
3. Pusty, biały albo nienapisowy harmonogram → błąd „Schedule is required.”
4. Wyrażenie inne niż interwał musi mieć dokładnie pięć pól; inna liczba pól → błąd z podpowiedzią o pięciu polach albo interwale.
5. Pola: `*`, listy `a,b`, zakresy `a-b`, kroki `*/n`, `a-b/n`, `a/n` (krok od wartości do końca zakresu); nazwy miesięcy `jan`–`dec` i dni `sun`–`sat`; dzień tygodnia `7` równa się `0` (niedziela).
6. Zakresy pól: minuty 0–59, godziny 0–23, dzień 1–31, miesiąc 1–12, dzień tygodnia 0–7; wartość poza zakresem → błąd „Value N is out of range low–high.”
7. Tylko cyfry ASCII są liczbami (`²`, pełnoszerokie cyfry odrzucane) w wartości, zakresie i kroku; krok niecyfrowy → „Invalid step”; krok `0` → „Step must be positive.”; zakres odwrócony `5-1` → „Reversed range”; pusty element listy `1,,2` → błąd wartości.
8. Następny termin interwału = moment + interwał (ściśle po momencie).
9. Następny termin wyrażenia cron: od następnej pełnej minuty po momencie (sekundy odcięte), szukany dzień po dniu do `SEARCH_DAYS`; wynik ściśle później niż moment (dokładne trafienie w `0 22 * * *` o 22:00 daje następny dzień).
10. Gdy pole dnia miesiąca i dnia tygodnia są oba ograniczone (żadne nie zaczyna się od `*`), dzień pasuje, gdy pasuje którekolwiek (semantyka OR Vixie cron); gdy choć jedno zaczyna się od `*`, oba muszą pasować.
11. Brak terminu w horyzoncie (`0 0 31 feb *`) → błąd „Schedule has no occurrence within five years.”
12. Wygaśnięcie: czas względny `+2h`, `30m`, `1d` (opcjonalny plus) albo data ISO 8601; data ze strefą jest przeliczana na czas lokalny bez strefy; nierozpoznany tekst (`jutro`) → błąd; termin w przeszłości lub równy teraz → „Expiry is in the past.”
13. Czasy zapisywane w formacie lokalnym `YYYY-MM-DDTHH:MM:SS` bez strefy.

### Zadania (`jobs.ts`)

14. Dokładnie jedno z `command`/`message` (po przycięciu białych znaków); oba albo żadne → `invalid_argument`.
15. `command` dłuższe niż `MAX_COMMAND` lub `message` dłuższy niż `MAX_TEXT` → `invalid_argument`.
16. Błąd harmonogramu lub wygaśnięcia → `invalid_argument` z komunikatem parsera.
17. `max_runs` musi być liczbą całkowitą 1–`MAX_RUNS_LIMIT`; `0`, `abc`, ułamek → `invalid_argument`.
18. `command` bez `confirm_command === true` → `invalid_argument` z komunikatem o zgodzie i hookach; magazyn pozostaje pusty.
19. `timeout_s` (tylko z `command`) musi być całkowite 1–`MAX_TIMEOUT_S`; brak → domyślny limit ze zmiennej; akcja bash dostaje `confirmed: true` i `timeout_s`.
20. `cwd` (tylko z `command`) jest sprawdzany polityką ścieżek: odmowa → `protected_path`; ścieżka zapisywana jako rozwiązana (`realpath`).
21. Limit aktywnych zadań (`MAX_JOBS`, co najmniej 1; wartość nienumeryczna zmiennej → domyślna) → `limit` z podpowiedzią `CronDelete`.
22. Nowe zadanie: `id = cron-<seq>`, `name` ucięte do `MAX_NAME`, `state = active`, `created`, `next_run` (pierwszy termin po chwili utworzenia), `last_run = ""`, `runs = 0`, `max_runs` lub `null`, `expires` lub `""`.
23. Utworzenie, usunięcie i każde uruchomienie trafiają do audytu (zdarzenia `cron_create`, `cron_delete`, `cron_run` ze skrótem SHA-256 polecenia, `cron_skip_overlap`, `cron_invalid_job`, `cron_error`, `cron_loop_error`).
24. `list_jobs(state)`: `all` zwraca wszystko, inny stan filtruje po `state`.
25. `delete(id)`: brak zadania → `not_found`; usunięcie kończy działające procesy zadania (SIGTERM, po `KILL_GRACE_S` SIGKILL) i zapisuje audyt.
26. Opis akcji w tekście: `bash: <command>` albo `message: <text>` (tłumaczenie `komunikat:` pierwowzoru).

### Magazyn (`store.ts`)

27. Katalog magazynu: `<katalog sesji>/cron`, plik `jobs.json`, blokada `jobs.lock`; skrzynka `<katalog sesji>/inbox.jsonl`.
28. Transakcja: wyłączny dostęp (blokada w procesie i plik blokady między procesami), odczyt, zmiana dokumentu, atomowy zapis (plik tymczasowy + `rename`) tylko gdy zawartość się zmieniła; sam odczyt (`snapshot`) nie tworzy `jobs.json`.
29. Brak pliku albo pusty plik = pusty magazyn.
30. Uszkodzony JSON albo JSON niebędący obiektem jest odkładany jako `jobs.json.corrupt-<czas>` (z przyrostkiem `-N`, gdy taka nazwa już istnieje), a wywołanie kończy się błędem `tool_failed`/`StoreError` z komunikatem o uszkodzeniu; następne wywołanie działa na pustym magazynie.
31. Dokument: `version: 1`, `seq`, `jobs`; wpisy bez `id` lub niebędące obiektami są pomijane przy odczycie.
32. Pliki `jobs.json`, `jobs.lock`, blokady uruchomień i logi wyjścia mają prawa 0600; katalogi 0770.

### Akcje (`actions.ts`)

33. Polecenie bash uruchamiane w odłączonej grupie procesów (`detached`), stdin zamknięty, stdout i stderr do pliku `cron/output/<id>-<YYYYMMDD-HHMMSS>.log`; wrapper dopisuje `[end: code N]` i zwraca kod polecenia.
34. Przed uruchomieniem `cwd` jest sprawdzany ponownie polityką ścieżek; odmowa → zdarzenie `process/error`, blokada uruchomienia zwolniona, zadanie nie liczy uruchomienia jako udane (błąd akcji).
35. Stare logi: zachowywanych jest `KEEP_LOGS_PER_JOB` najnowszych plików danego zadania; błąd usuwania jest pomijany.
36. Limit czasu: po `timeout_s` grupa procesów dostaje SIGTERM, po `KILL_GRACE_S` SIGKILL; do logu dopisywana jest notatka o przerwaniu; zdarzenie końca niesie `timed_out: true`.
37. Po zakończeniu procesu: `last_exit` zapisany w magazynie (błąd magazynu pomijany), zdarzenie `process` ze stanem `ok` (kod 0) albo `error`, polami `exit_code`, `tail` (ostatnie `TAIL_LINES` niepustych wierszy, każdy zamaskowany i ucięty do `TAIL_LINE_CHARS`), `elapsed_s`, `timed_out`.
38. Końcówka nieistniejącego logu to pusta lista.
39. Zdarzenie startu `process/running` z `pid` i `log`; komunikat zawiera zamaskowane polecenie ucięte do `PREVIEW_COMMAND_CHARS`.
40. Blokada nakładania: plik `cron/<id>.run.lock` zdobywany bez czekania; drugie zdobycie tej samej blokady (także z innego procesu) zwraca brak; zwolnienie pozwala zdobyć ponownie.
41. `terminate_job(id)` kończy procesy jednego zadania, `terminate_all()` wszystkich (koniec procesu Danaco Code); zwracają liczbę procesów.
42. Komunikat: dopisanie wiersza JSON `{ts, source: "cron", job, text}` do `inbox.jsonl` (katalog tworzony w razie potrzeby), zdarzenie `process/ok` z `inbox`.
43. Nieznany rodzaj akcji → błąd „Unknown action kind”.
44. Błąd kanału zdarzeń nigdy nie zmienia wyniku narzędzia ani nie przerywa wykonawcy.

### Wykonawca (`scheduler.ts`)

45. `claimDue(now)`: pod transakcją przegląda aktywne zadania; zadanie z `expires <= now` → `expired` bez uruchomienia.
46. Termin w przyszłości → brak działania.
47. Termin spóźniony o więcej niż `MISSED_GRACE_S` → przeliczony `next_run` od `now` bez uruchomienia i bez zużycia licznika (nienadrabianie).
48. Termin w tolerancji: `next_run` = następny po `now`, `runs + 1`, `last_run = now`; gdy `runs >= max_runs` → `completed`.
49. Dla akcji bash blokada uruchomienia zdobywana w transakcji; brak blokady (poprzednie trwa) → `next_run` przeliczony, licznik nietknięty, audyt `cron_skip_overlap`.
50. Zadanie z nieprawidłowymi danymi (np. zepsuty `schedule`) → `expired` i audyt `cron_invalid_job`; pozostałe zadania działają.
51. Nieudany zapis magazynu w `claimDue` zwalnia zdobyte blokady uruchomień i propaguje błąd.
52. Drugie `claimDue` dla tej samej chwili nic nie zwraca (terminy już przesunięte).
53. `runOnce(now)`: uruchamia przejęte zadania, zwraca liczbę uruchomionych; wyjątek jednej akcji zwalnia jej blokadę, zapisuje audyt `cron_error`, emituje `process/error` i nie przerywa pozostałych.
54. Okres obiegu: `TICK_S` (co najmniej 0,05; wartość nienumeryczna → domyślna).
55. `start()` uruchamia pętlę tylko raz (drugi start zwraca `false`), rejestruje sprzątanie na wyjściu procesu (`terminate_all`); `stop()` zatrzymuje pętlę; wyjątek obiegu nie zatrzymuje pętli (audyt `cron_loop_error`).

### Narzędzia (`tools.ts`)

56. `CronCreate`: błędy zadań i magazynu przechodzą jako `ToolError` z kodem źródłowym (`invalid_argument`, `protected_path`, `limit`, `unavailable`); sukces emituje zdarzenie `task/ok` z `target = id` i `next_run`; `text` to wiersz zadania; `data` zawiera `job` i jego pola rozpłaszczone.
57. `CronCreate` z `command` pyta bramkę uprawnień (`sideEffects: exec`, `target: schedule`); odmowa → `permission_denied`, `ask` bez zgody → `permission_required`.
58. `CronList`: `state` spoza listy → `invalid_argument`; pusty wykaz → `No cron jobs.`; `data = { jobs, count }`; wiersze zawierają `max_runs` jako `/M` po liczniku.
59. `CronDelete`: `id` wymagane (1–`MAX_ID` znaków); nieznany → `not_found`; sukces emituje `task/stopped` i zwraca `data = { id, deleted: true }`, `text = deleted <id>`.
60. Wyniki `CronCreate` i `CronList` są maskowane (polecenia mogą zawierać poświadczenia): tekst przechodzi przez `redactSecrets`.
61. Widok `CronCreate` pozostawia pola puste (`last_run`, `expires`, `max_runs`) poza listą; `CronList` jako tabela z komórkami `-` w pustych polach.
62. Rejestracja: `CRON_TOOLS` w kolejności `CronCreate`, `CronList`, `CronDelete`; `registerCron(registry)` rejestruje je wszystkie i zwraca wynik pierwszego błędu kolizji nazwy.

## Decyzje portu

- Brak zmiennej `DANACO_SESSION`: w Danaco Code katalog sesji zawsze pochodzi z `ToolContext.session.dir`; fallback do katalogu wyników rdzenia nie jest portowany.
- Blokady plików: Bun/Node nie udostępnia `flock`, dlatego blokady są plikami tworzonymi z flagą `wx` zawierającymi PID; blokada po martwym procesie jest uznawana za porzuconą i przejmowana.
- Polityka ścieżek (`mcp_guard.check_path`) nie ma odpowiednika w repozytorium; podsystem ma własny, wymienny przez wstrzyknięcie sprawdzacz: ścieżka musi istnieć, być katalogiem i leżeć poza `PROTECTED_ROOTS`.
- Maskowanie (`mcp_guard.mask`) zastąpione `redactSecrets` z `src/auth`.
- Komunikaty błędów, tekst zapasowy dla modelu (`next`, `last`, `runs`, `message:`, `No cron jobs.`, `deleted`), komunikaty zdarzeń oraz znaczniki w logach (`[end: code N]`, `[interrupted: time limit of N s exceeded]`) są po angielsku jako wierne tłumaczenie brzmienia pierwowzoru. Opisy narzędzi i pól wejścia zachowują tekst pierwowzoru.
- Środowisko pochodzi wyłącznie z `ToolContext.env`: usługa sesji czyta z niego grupę `TOOLS_CRON`, a proces polecenia dostaje z niego tylko zmienne systemowe hosta (`PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LANGUAGE`, `LC_ALL`, `TERM`, `TZ`, `TMPDIR`, `SHELL`, `XDG_CACHE_HOME`, `XDG_RUNTIME_DIR`) i zmienne z prefiksem `LC_`, bez nazw niosących poświadczenia (jak `command_environment` pierwowzoru; moduł `environment.ts`). Ścieżka względna `cwd` jest rozwiązywana względem `ToolContext.cwd`.
- Wykonawca harmonogramu startuje przy pierwszym wywołaniu narzędzia cron w sesji (domyślny wybór usługi `cachedResolver` woła `scheduler.start()` na nowej usłudze); pierwowzór startuje go przy starcie serwera, a rejestr narzędzi nie ma zdarzenia startu z kontekstem sesji.
- `CRON_TOOLS` buduje schematy z wartości domyślnych grupy (`createCronTools({})`); `createCronTools(env, resolve?)` buduje je dla podanego środowiska. Wykonanie zawsze korzysta z ustawień usługi sesji.
- Wartość `state: ""` w `CronList` jest odrzucana przez walidację schematu rejestru (enum), natomiast samo narzędzie traktuje pusty napis jak `all` (jak `choice_argument` pierwowzoru).
- Dziennik audytu i zdarzenia podglądu są ujściami wstrzykiwanymi do `CronService` (domyślnie puste); narzędzia dodatkowo przekazują zdarzenia przez `ctx.emit` jako widok.
