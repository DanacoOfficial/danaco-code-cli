<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Podsystem narzędzi `agents` — inwentarz pierwowzoru i port

Pierwowzór: `agents/danaco_agents/program.py` (ładuje serwer legacy
`/danaco-nexus/danaco-programs/agents/danaco-mcp/danaco-agents-mcp.py`, logika w
`background_agents.py`, obserwator i zasoby w `agent_watch.py`, układ komunikatów w
`agent_display.py`). Port: `src/tools/agents/`, testy `tests/tools/agents/`.

## Narzędzia

| Narzędzie | Parametry (typ, domyślnie) | Wynik |
|---|---|---|
| `AgentStart` | `task` (string, wymagany, 20–100000 znaków), `description` (string, ≤120, domyślnie początek `task`), `type` (enum typów konta, domyślnie typ roli albo typ domyślny konta), `notify` (`none`/`finish`/`error`, domyślnie `finish`), `role` (`researcher`/`executor`/`controller`/`debugger`, domyślnie brak), `model` (string ≤200, domyślnie model roli/konta/typu), `effort` (`low`/`medium`/`high`/`xhigh`/`max`), `directory` (string ≤4096, domyślnie cwd sesji), `max_turns` (integer 0–1000, domyślnie 0), `budget_usd` (number 0–1000, domyślnie 0), `write_scope` (array ≤10 niepustych ścieżek), `worktree` (boolean, domyślnie z roli) | tekst opisu agenta (cel, zadanie, podagent, konto, proces, ostatni krok) + zdanie o pracy w tle; widok: karta agenta; `data`: wpis agenta i odnośniki |
| `AgentResult` | `number` (integer 1–100000, wymagany), `wait_s` (integer 0–3, domyślnie 0; większa wartość skracana do 3), `full` (boolean, domyślnie false) | tekst opisu agenta z wynikiem skróconym (40 wierszy / 4000 znaków) albo pełnym (≤10000 znaków); `data` zgodne z `RESULT_OUTPUT_SCHEMA` (`number`, `state`, `type`, `model`, `description`, `duration`, `costUsd`, `resultPath`, `message`); widok: karta + oś czasu |
| `AgentSend` | `number` (integer, wymagany), `text` (string 1–50000, wymagany) | opis agenta z wierszem wiadomości + zdanie: wiadomość czeka na krok albo wznowiono agenta; widok: karta |
| `AgentStop` | `number` (integer, wymagany) | opis agenta po zatrzymaniu (bez wyniku); ponowne zatrzymanie zwraca ten sam stan; widok: karta |
| `AgentList` | `state` (`all`/`working`/`finished`/`failed`/`stopped`/`error`/`starting`/`ready`, domyślnie `all`), `wait_s` (integer 0–3, domyślnie 0) | wykaz agentów sesji: `- #N stan: opis | type | model | time | cost USD | result: ścieżka`; widok: karty agentów |

Wszystkie schematy wejścia są płaskie, zawsze mają pole `required` (także puste) i
`additionalProperties: false`.

## Zmienne grupy `TOOLS_AGENTS` (`DANACO_TOOLS_AGENTS_*`)

| Zmienna | Domyślnie | Źródło w pierwowzorze |
|---|---|---|
| `BASE_DIR_TEMPLATE` | `/{host}/danaco-cache/accounts/{user}/agenci-w-tle` | `background_agents.base_dir` |
| `TASK_MIN_CHARS` / `TASK_MAX_CHARS` | 20 / 100000 | `text_argument(low=20)` |
| `DESCRIPTION_MAX_CHARS` | 120 | `text_argument(high=120)` |
| `MODEL_MAX_CHARS` | 200 | `text_argument(high=200)` |
| `DIRECTORY_MAX_CHARS` | 4096 | `text_argument(high=4096)` |
| `MESSAGE_MAX_CHARS` | 50000 | `tool_send` |
| `NUMBER_MAX` | 100000 | `agent_number` |
| `MAX_TURNS` | 1000 | `A.MAX_TURNS` |
| `MAX_BUDGET_USD` | 1000 | `A.MAX_BUDGET_USD` |
| `MAX_SCOPE_DIRS` | 10 | `A.MAX_SCOPE_DIRS` |
| `RUNNING_LIMIT` | 5 | `agents.json limit_jednoczesnych` (plik niedostępny; wartość do potwierdzenia) |
| `TOTAL_LIMIT` | 1000 | `agent_registry.TOTAL_LIMIT` |
| `WAIT_MAX_S` | 3 | `WAIT_MAX_S` (reguła 3 s) |
| `RESULT_WAIT_MAX_S` / `LIST_WAIT_MAX_S` | 1800 / 600 | zakresy `number_argument` |
| `RESULT_POLL_MS` / `LIST_POLL_MS` | 1000 / 1000 | odpytywanie co 1 s w `result`, `LIST_WAIT_POLL_S` |
| `START_WAIT_S` / `START_POLL_MS` | 2 / 300 | `launch(czekaj_s=2)`, `wait_for_model_account` |
| `RESULT_MAX_LINES` / `RESULT_MAX_CHARS` | 40 / 4000 | `RESULT_MAX_LINES`, `RESULT_MAX_CHARS` |
| `FULL_RESULT_LIMIT` | 10000 | `FULL_RESULT_LIMIT` |
| `RESULT_STEP_MAX` | 60 | `RESULT_STEP_MAX` |
| `RESULT_REFRESH_S` | 2 | `RESULT_REFRESH_S` |
| `GOAL_LIMIT` | 120 | `truncate(opis, 120)`, `shorten(..., 120)` |
| `STEP_LIMIT` | 160 | `truncate(opis, 160)` ostatniego kroku |
| `ERROR_LIMIT` | 500 | `truncate(błąd, 500)` |
| `REQUEST_MAX` | 300 | `REQUEST_MAX` prośby agenta |
| `REFERENCE_MAX_CHARS` / `REFERENCE_MAX_WORDS` | 400 / 10 | `agent_display.file_reference` |
| `STOP_WAIT_S` / `STOP_GRACE_S` / `STOP_POLL_MS` | 2.5 / 15 / 300 | `STOP_WAIT_S`, `STOP_GRACE_S` |
| `FOLLOW` / `FOLLOW_STEP_S` | false / 30 | tryb FOLLOW serwera, `FOLLOW_STEP_S` |
| `NOTIFY_DEFAULT` | `finish` | `W.NOTIFY_DEFAULT` |
| `TYPES` | `ogolny,rozpoznanie,wykonawca,weryfikator,orkiestrator` | `agents.json miejsca` |
| `DEFAULT_TYPE` | `ogolny` | `account_default_type` |
| `MODELS` | (pusta = bez ograniczenia) | `agents.json modele` |
| `DEFAULT_MODEL` | (pusta) | `model_domyslny` |
| `CLI_COMMAND` | `danaco-code` | `gateway_runner.profile_command` |
| `CLI_ARGS` | `-p,--output-format,stream-json,--input-format,stream-json,--verbose` | wiersz polecenia Code CLI |
| `WORK_TIME_S` | 14400 | `agents.json czas_pracy_s` (do potwierdzenia) |
| `IDLE_CLOSE_S` | 60 | `agents.json zamkniecie_po_bezczynnosci_s` (do potwierdzenia) |
| `IDLE_POLL_MS` | 500 | pętla `run_process` |
| `MAILBOX_RECHECK_MS` | 700 | oczekiwanie 0,7 s przed końcem procesu w tle |
| `MODEL_LABEL` | `Danaco Agent [danaco-agent-5-0]` | `mcp_core.MARK_MODEL` |

## Ponumerowane zachowania i przypadki brzegowe

1. Nazwy narzędzi po build: `AgentStart`, `AgentResult`, `AgentSend`, `AgentStop`, `AgentList`; żadna
   dawna nazwa (`danaco_agent_*`, `mcp__danaco-agents-mcp__*`, `danaco_read`, `danaco_shell`) nie występuje
   w opisach ani w wynikach.
2. Schematy wejścia: płaskie, `required` zawsze obecne, `additionalProperties: false`; pole `number`
   ma `minimum: 1` i przykład `[3]`.
3. `AgentStart.task` wymagane, po przycięciu od 20 do 100000 znaków; krótsze daje `invalid_argument`.
4. `AgentStart.write_scope` musi być listą ≤10 niepustych napisów; inaczej `invalid_argument`.
5. `write_scope`: ścieżki rozwijane do bezwzględnych względem katalogu roboczego, deduplikowane; ścieżka
   z mniej niż dwoma ukośnikami (np. `/tmp`) jest „zbyt ogólna” → `invalid_argument`.
6. `write_scope` nakładający się na zakres pracującego agenta sesji (równość albo przodek/potomek) → błąd
   `limit` z opisem kolizji („overlaps … of agent #N”).
7. `type` spoza listy typów konta → `invalid_argument`; pusty → typ domyślny konta.
8. `model` spoza listy dozwolonych (gdy lista niepusta) → `invalid_argument`; pusty → model domyślny.
9. `effort` spoza `low/medium/high/xhigh/max` → `invalid_argument`.
10. `max_turns` poza 0–1000, `budget_usd` poza 0–1000 → `invalid_argument` (schemat i logika).
11. `notify` spoza `none/finish/error` → `invalid_argument`; pusty → wartość domyślna (`finish`).
12. `role` spoza `researcher/executor/controller/debugger` → `invalid_argument`; `executor` i `debugger`
    domyślnie `worktree: true`, pozostałe `false`; jawne `worktree` nadpisuje.
13. Limit równoczesnych agentów sesji (`RUNNING_LIMIT`): przekroczenie → `limit` („Limit of N concurrently
    working agents in this session.”, wskazówka: AgentResult albo AgentStop).
14. Pułap łączny agentów serwera (`TOTAL_LIMIT` = 1000, liczony po wszystkich sesjach w katalogu
    bazowym) → `limit`.
15. Głębokość 1: proces z `DANACO_SUBAGENT=1` nie uruchamia kolejnych agentów → `permission`.
16. Numer nowego agenta = największy istniejący numer sesji + 1 (katalog `NNN` trzycyfrowy); pierwszy agent
    ma numer 1.
17. Katalog agenta: `<base>/<bezpieczna_sesja>/<NNN>/` z `agent.json`, `skrzynka/0001.json` (zadanie
    startowe jako wiadomość nr 1 od „main agent”), `srodowisko.json` (środowisko procesu w tle, 0600),
    `przebieg.jsonl`, `runner.log`, `wynik.txt`.
18. Bezpieczna nazwa sesji: znaki spoza `[A-Za-z0-9_.-]` zamieniane na `_`, do 120 znaków, bez kropek na
    brzegach; pusta → `bez-sesji`.
19. `AgentStart` czeka najwyżej 2 s (`START_WAIT_S`) co 300 ms na przypisanie konta modelu, potem wraca.
20. Tekst `AgentStart`: opis agenta z zadaniem; dla stanu pracującego dopisek „Work runs in the
    background; result: AgentResult, further order: AgentSend.” (teksty wyniku, opisy narzędzi i
    komunikaty błędów `ToolError` są po angielsku: wierne tłumaczenie treści pierwowzoru).
21. `AgentStart` zapisuje w `data` wpis agenta i odnośniki `danaco://agent/N/status` oraz katalog agenta.
22. Opis agenta (wspólny dla Start/Result/Send/Stop): wiersze `goal:`, `task:` (ścieżka pliku, gdy
    zadanie jest odsyłaczem do jednego pliku), `message (from X, GG:MM UTC):`, `subagent: #N | type: T |
    state: etykieta`, `account: … | model: <MODEL_LABEL> | system account: …`, `process: background PID,
    Code CLI PID | time: M:SS | turns: n`, `last step: …`; w pełnym wyniku dodatkowo `| level: model`.
23. Etykiety stanu w tekście: `starting`, `working`, `ready (waiting for a message)`, `finished`,
    `error`, `stopped`; te same nazwy (bez dopisku) w `data`; wartości w `agent.json` zostają jak w
    pierwowzorze (`uruchamianie`, `pracuje`, `gotowy`, `zakonczony`, `blad`, `zatrzymany`); nieznany
    stan → `error`.
24. Wiersz roli pojawia się tylko, gdy agent ma rolę, zakres zapisu, budżet albo effort: `role: …, effort:
    …, max turns: …, cost: X of Y USD`; potem `write scope:` i `worktree:`.
25. Błąd agenta → wiersz `error: …`; prośba agenta do agenta głównego → wiersz `request to the main
    agent (czas): …` (≤300 znaków).
26. Wynik skrócony: pierwsze 40 wierszy, potem obcięcie do 4000 znaków; nagłówek `result (truncated to
    40 lines / 4000 characters):` tylko gdy skrócono; dopisek „Full result in file: <ścieżka>” z sufiksem
    „(or AgentResult with full=true).” przy skróceniu.
27. `full=true`: wynik do 10000 znaków; gdy dłuższy — `[shown X of Y characters; full content in file: …]`.
28. Plik `wynik.txt` jest zapisywany atomowo (plik tymczasowy + zamiana) z prawami 0600.
29. Agent w stanie pracującym bez wyniku → wiersz „Work in progress; result: AgentResult with wait_s
    or a notification at the nearest step.”
30. `refresh`: agent w stanie `uruchamianie`/`pracuje`, którego proces w tle nie żyje, jest pokazywany jako
    `error` z komunikatem „the background process ended without saving its state” i czasem końca.
31. `duration`: `M:SS` poniżej godziny, `H:MM:SS` od godziny; `-` bez czasu początku; dla stanów końcowych
    liczony do czasu końca, inaczej do teraz (zegar kontekstu).
32. `AgentResult.number` nieznany w sesji → `not_found`, bez rozróżnienia, czy istnieje w innej sesji.
33. `AgentResult.wait_s`: schemat dopuszcza 0–3 (większa wartość odpada na walidacji schematu jako
    `invalid_argument`); logika dodatkowo skraca wartość do `WAIT_MAX_S`; czekanie odpytuje stan co 1 s,
    dopóki agent pracuje albo ma nieodebraną wiadomość w skrzynce.
34. Podczas czekania `AgentResult` emituje postęp: `agent N (typ) · stan · hh:mm:ss · last step: …`
    (krok ≤60 znaków, `-` gdy brak); wpis odświeżany nie częściej niż co 2 s.
35. `result_clock`: `M:SS` albo `H:MM:SS` → `hh:mm:ss`; inny format → `-`.
36. `AgentResult.data.resultPath`: ścieżka `wynik.txt`, gdy plik istnieje, inaczej `null`; `costUsd` z
    `koszt_laczny_usd` (0 gdy brak).
37. Odnośniki `AgentResult`: `danaco://agent/N/result` (gdy plik istnieje), `danaco://agent/N/status`, a
    przy błędzie katalog agenta (`file://`).
38. `AgentSend.text` wymagane 1–50000 znaków; pusta po przycięciu → `invalid_argument`.
39. `AgentSend` do agenta w stanie `błąd` bez założonej sesji CLI → `conflict` („Agent #N did not start
    working (…); start a new one.”).
40. `AgentSend` do żywego procesu: dopisuje `skrzynka/NNNN.json` (`od`, `czas`, `tekst`) i zwraca
    „The message will reach the running agent at its nearest step.”
41. `AgentSend` do martwego procesu: usuwa znaczniki `zatrzymaj` i `powiadomiono`, ustawia stan
    `uruchamianie`, zeruje `koniec` i `blad`, zwiększa `wznowien`, uruchamia nowy proces i zwraca
    „The finished agent was resumed (--resume) with this message.”; nowy proces dostaje środowisko
    z kontekstu bieżącego wywołania.
42. Numer wiadomości w skrzynce = liczba plików `.json` + `.odebrane` + 1, zapis `0001.json`.
43. `AgentSend` pokazuje wiersz `message (from main agent, GG:MM UTC): tekst`.
44. `AgentStop` agenta już zakończonego (stan końcowy i proces martwy) zwraca ten sam stan bez zmian.
45. `AgentStop` pracującego: zapisuje znacznik `zatrzymaj`, czeka do 2,5 s co 300 ms na koniec procesu;
    gdy proces żyje — SIGTERM grupy procesu po pozostałym czasie łaski (15 − 2,5 s) w tle.
46. Odnośniki `AgentStop`: stan agenta oraz wynik częściowy, gdy `wynik.txt` istnieje.
47. `AgentList.state` spoza filtrów → `invalid_argument`; filtry: `all` (bez filtra), `working`
    (uruchamianie, pracuje), `finished` (gotowy, zakonczony), `failed`/`error` (blad), `stopped`,
    `starting`, `ready`.
48. `AgentList` bez agentów: „Agents of this session: none. AgentStart starts an agent.”; z filtrem ≠ all:
    „Agents of this session in state X: none.”
49. `AgentList` z agentami: nagłówek „Agents of this session (N, filter X); agent result: AgentResult.” i
    wiersz na agenta: `- #N stan: opis(≤120) | type T | model L | time D | cost C USD` + ` | result:
    ścieżka`, gdy plik istnieje (stan w nazwie angielskiej, jak `STATE_NAMES` pierwowzoru).
50. `AgentList.wait_s`: schemat 0–3, logika skraca do `WAIT_MAX_S`; bez agentów w sesji wraca od
    razu; czeka na zmianę migawki `(numer, stan)` co 1 s; postęp:
    `waiting for a state change · N working · G:MM:SS`.
51. Odnośniki `AgentList`: `danaco://agents` i `danaco://agent/N/status` każdego agenta z wykazu.
52. `FOLLOW=true`: `AgentStart` czeka do końca tury agenta krokami `AgentResult wait_s=30`, zwraca
    `<start>\n\n--- result of agent #N ---\n<wynik>`; anulowanie (sygnał) zatrzymuje agenta i zwraca
    `<start>\n\nCall cancelled: agent #N stopped.`; `FOLLOW=false` (domyślnie) wraca od razu.
53. `FOLLOW` czeka wyłącznie na agenta uruchomionego w tym samym wywołaniu (numer z wpisu agenta).
54. Uprawnienia: `AgentStart` (`exec`), `AgentSend` i `AgentStop` (`write`) pytają bramkę; `deny` i `ask`
    bez zgody → `permission`; `AgentResult` i `AgentList` są tylko do odczytu (bez pytania).
55. Adnotacje: Start `destructiveHint: true, openWorldHint: true`; Send `destructiveHint: true`; Stop
    `destructiveHint: true, idempotentHint: true`; Result i List `readOnlyHint: true, idempotentHint: true`.
56. Proces w tle: nowa grupa procesu (przeżywa koniec wywołania), stdin z `/dev/null`, stdout i stderr
    do `runner.log`; środowisko budowane wyłącznie z `context.env`: `PATH`, `HOME`, `USER`, `LANG`,
    `LC_ALL`, `TMPDIR`, zmienne grupy `TOOLS_AGENTS` oraz `DANACO_SUBAGENT=1`; to samo środowisko jest
    zapisywane w `srodowisko.json` katalogu agenta i z niego czytane przez proces w tle.
57. Proces w tle: pierwsze uruchomienie z `--session-id <id>`, wznowienie z `--resume <sesja_cli>`;
    zdarzenie `system/init` zapisuje `sesja_cli` i `sesja_zalozona`; `assistant` → `ostatni_krok` (≤160) i
    stan `pracuje`; `result` → `wynik`, `tur+1`, stan `gotowy` albo `blad` (`is_error`), koszty.
58. Proces w tle kończy się stanem `zatrzymany` po znaczniku `zatrzymaj`, `blad` po wyjątku (komunikat
    ≤500 znaków), `zakonczony` po zamknięciu wejścia przez bezczynność; nowa wiadomość w skrzynce tuż przed
    końcem jest jeszcze obsługiwana (ponowne sprawdzenie po 0,7 s).
59. `truncate`: łączy białe znaki w pojedyncze odstępy; dłuższy tekst obcina do `limit−1` znaków plus `…`.
60. `file_reference`: jednowierszowy tekst ≤400 znaków z jedną ścieżką bezwzględną i najwyżej 10 innymi
    słowami ze słownika odsyłaczy → pokazywana jest sama ścieżka.
61. Katalog agenta w wyniku błędu uruchomienia procesu jest usuwany, a błąd zgłaszany jako
    `internal` („Starting the background process failed”).
62. Widoki: Start/Send/Stop — karta agenta (`cards`) z polami stan, typ, model, czas, koszt; Result —
    karta plus oś czasu (`timeline`) zdarzeń start/koniec; List — karty wszystkich agentów.
63. Komunikaty błędów argumentów odnoszą się do nowych nazw narzędzi (np. „list: AgentList”).

## Środowisko

- Narzędzia czytają zmienne wyłącznie z `ToolContext.env`; ustawienia grupy `TOOLS_AGENTS` daje
  `readAgentsSettings(env)` (`readGroup`), nazwy zmiennych grupy `groupNames`.
- Konto systemowe (katalog stanu `{user}`, pole `konto_systemowe`): `USER` z przekazanego środowiska,
  a bez niego wpis uid procesu w `/etc/passwd`.
- `~` w `write_scope` rozwija się do `HOME` z przekazanego środowiska.
- Proces w tle (`runner.ts` uruchomiony jako program) nie czyta środowiska procesu: dostaje je z pliku
  `srodowisko.json` i przekazuje dalej do Code CLI razem z `DANACO_AGENT_NUMBER`.
- `AGENTS_TOOLS` to definicje z domyślnymi granicami schematu; `agentsToolsFromEnv(env)` buduje
  definicje z granicami ze środowiska; `registerAgents(registry, tools)` rejestruje je w rejestrze.

## Decyzje portu

- Obserwator rejestru (wątek-demon, powiadomienia `notifications/message`, zasoby MCP `danaco://…`)
  nie ma odpowiednika w kontrakcie `ToolDefinition`; odnośniki są zwracane w `data.links`, a postęp
  oczekiwania przez `ctx.emit(progress)`.
- Plik `agents.json` i `roles.json` konta są niedostępne w tym repozytorium; typy, modele, limity i
  domyślne wartości ról pochodzą z grupy `TOOLS_AGENTS`.
- Poza zakresem portu pozostają reguły pliku konta z `background_agents.py`: limity typów i seria
  uruchomień, zgoda na typ, budżet sesji i zespołu, ograniczenie katalogu roboczego, wyłączenie
  pełnego wyniku, rejestr agentów wszystkich sesji oraz usuwanie podpisu nadzorcy z treści.
- Wiersz `account:` pokazuje etykietę `gateway` (brama API wybiera konto), bez odczytu limitów kont.
- Worktree git i budżet zespołu z `roles.json` nie są portowane (brak pliku ról); pole `worktree` jest
  zapisywane we wpisie agenta i pokazywane w opisie.
