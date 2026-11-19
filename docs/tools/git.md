<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Podsystem `git` — inwentarz narzędzi i przypadków brzegowych pierwowzoru

Źródła przeczytane w całości: `/danaco-nexus/danaco-projects/danaco-code-mcp/git/danaco_git/{tools,repo,status,history,writes,policy,program}.py`,
`git/PROGRAM.md`, `git/README.md`, testy `git/tests/{git_helpers,test_git_tools,test_read_operations,test_repo_policy,test_security,test_write_operations}.py`
oraz rdzeń `core/danaco_core/mcp_core.py` (ToolError, text_argument, integer_argument, boolean_argument, choice_argument, finalize_text),
`mcp_guard.py` (check_path, is_protected, mask, mask_result), `preview.py` (store_diff, emit), `mcp_environment.py` (command_environment).

Port: `src/tools/git/` (settings, guard, repo, status, history, policy, writes, output, tools, index), testy `tests/tools/git/`.

## Narzędzia

| Narzędzie | Parametry (typ, domyślnie) | Wynik (`data`) | Skutki |
|---|---|---|---|
| `GitStatus` | `repo` string (katalog roboczy), `untracked` enum normal/all/no (normal), `limit` integer 1–5000 (200) | `branch, upstream, ahead, behind, detached, initial, repo, staged[], unstaged[], untracked[], conflicts[], changes, clean` | read |
| `GitDiff` | `repo`, `paths` string[] (całe repo), `staged` boolean (false), `base` string (brak), `target` string (brak), `stat` boolean (false), `context` integer 0–200 (3) | `mode (worktree/staged/range), files[], file_count, added, removed, empty, hidden_by_policy, diff_ref` | read |
| `GitLog` | `repo`, `paths`, `range` string (HEAD), `author`, `since`, `until`, `grep` string (brak), `max_count` integer 1–500 (30), `skip` integer 0–1000000 (0) | `commits[] {hash, short, author, email, date, subject, refs}, count, next_skip` | read |
| `GitShow` | `repo`, `paths`, `rev` string (HEAD), `stat` boolean (false), `context` integer 0–200 (3) | `hash, short, author, email, date, subject, body, files[], file_count, added, removed, hidden_by_policy, diff_ref` | read |
| `GitBranch` | `repo`, `action` enum list/create/switch (list), `name` string (wymagane poza list), `start_point` string (HEAD), `switch` boolean (false) | list: `action, branches[] {name, current, hash, upstream, track, subject}, count, current`; create/switch: `action, name, current` | write (list: read) |
| `GitCommit` | `repo`, `message` string wymagane (1–20000 znaków), `files` string[] (brak), `all` boolean (false) | `hash, short, branch, subject, file_count, stat, diff_ref` | write |

Widoki: GitStatus → `keyValue` + `table` zmian; GitDiff i GitShow → węzeł `diff` (sekcje z nagłówkami plików) z panelem podsumowania;
GitLog → `timeline` (moment z daty autora); GitBranch → `table`; GitCommit → `panel` + `diff`.

## Zmienne grupy `TOOLS_GIT` (zmienna główna `DANACO_CODE_CLI_TOOLS_GIT`)

| Zmienna | Znaczenie | Domyślnie |
|---|---|---|
| `DANACO_TOOLS_GIT_TIMEOUT_S` | limit czasu jednego polecenia git (sekundy, najmniej 1) | 30 |
| `DANACO_TOOLS_GIT_KILL_GRACE_MS` | czas oczekiwania na zakończenie grupy procesów po SIGKILL | 2000 |
| `DANACO_TOOLS_GIT_PROTECTED_BRANCHES` | wzorce gałęzi chronionych (przecinki; pusta lista wyłącza) | `main,master,release/*` |
| `DANACO_TOOLS_GIT_CONVENTIONAL_COMMITS` | wymóg Conventional Commits (0 wyłącza) | 1 |
| `DANACO_TOOLS_GIT_PROTECTED_PATHS` | dodatkowe ścieżki chronione (przecinki); uzupełnia `DANACO_TOOLS_FILES_PATHS_PROTECTED` (dwukropki) z pierwowzoru | pusta |
| `DANACO_TOOLS_GIT_STATUS_LIMIT_DEFAULT` / `_MAX` | pozycje na grupę w tekście GitStatus | 200 / 5000 |
| `DANACO_TOOLS_GIT_LOG_MAX_COUNT_DEFAULT` / `_MAX` | rewizje na stronę GitLog | 30 / 500 |
| `DANACO_TOOLS_GIT_LOG_SKIP_MAX` | największa wartość `skip` | 1000000 |
| `DANACO_TOOLS_GIT_CONTEXT_DEFAULT` / `_MAX` | wiersze kontekstu diffu | 3 / 200 |
| `DANACO_TOOLS_GIT_MESSAGE_MAX_CHARS` | najdłuższy komunikat rewizji | 20000 |
| `DANACO_TOOLS_GIT_ERROR_MESSAGE_MAX_CHARS` | ucięcie komunikatu błędu git | 600 |
| `DANACO_TOOLS_GIT_HEADER_PREVIEW_CHARS` | fragment nagłówka komunikatu w błędzie konwencji | 80 |
| `DANACO_TOOLS_GIT_BLOCKED_FILES_SHOWN` | liczba plików wymienionych w odmowie polityki | 5 |
| `DANACO_TOOLS_GIT_SHORT_HASH_CHARS` | długość skrótu rewizji w wyniku GitCommit | 9 |
| `DANACO_TOOLS_GIT_RESULT_MAX_CHARS` | sufit znaków tekstu wyniku; nadwyżka do pliku | 10000 |
| `DANACO_TOOLS_GIT_PREVIEW_DIR` | podkatalog sesji na pliki `.diff` (diff_ref) | `preview/diffs` |
| `DANACO_TOOLS_GIT_OVERFLOW_DIR` | podkatalog sesji na pełną treść uciętego wyniku | `tools-results` |

## Ponumerowane zachowania i przypadki brzegowe

Komunikaty cytowane w punktach poniżej zachowują brzmienie pierwowzoru (język polski); port zwraca ich
angielskie odpowiedniki (zob. „Decyzje portu”).

### Wywołania git (repo)
1. Polecenie uruchamiane bez powłoki jako lista argumentów, z `-c core.quotepath=off -c color.ui=never -c core.fsmonitor=false`; odczyt dodatkowo `core.hooksPath=/dev/null`, `core.untrackedCache=false` i zerowanie `filter.<nazwa>.{clean,smudge,process}` (`required=false`) z konfiguracji repozytorium.
2. Środowisko procesu git powstaje z `context.env`: przechodzą wyłącznie `PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LANGUAGE`, `LC_ALL`, `TERM`, `TZ`, `TMPDIR`, `SHELL`, `XDG_CACHE_HOME`, `XDG_RUNTIME_DIR` oraz `LC_*`, bez nazw z fragmentami TOKEN/SECRET/PASSWORD/PASSWD/CREDENTIAL/API_KEY/APIKEY/PRIVATE_KEY/AUTH (`command_environment` pierwowzoru). Dochodzą `LC_ALL=C.UTF-8`, `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=true`, `GIT_PAGER=cat`; odczyt dodatkowo `GIT_OPTIONAL_LOCKS=0`, `GIT_CONFIG_NOSYSTEM=1`, `GIT_ATTR_NOSYSTEM=1`; zapis bez tych trzech. Program `git` jest szukany w katalogach `PATH` z `context.env`, a gdy go tam nie ma, używana jest ścieżka `/usr/bin/git`.
3. Proces we własnej grupie; po przekroczeniu `TIMEOUT_S` cała grupa dostaje SIGKILL (także haki i procesy potomne) i powstaje błąd `timeout` „Polecenie git przekroczyło limit N s”.
4. Brak programu git (OSError przy uruchomieniu) → `not_found`.
5. Niezerowy kod wyjścia bez `allow_failure` → `invalid_argument` z komunikatem stderr (albo stdout) zamaskowanym i uciętym do 600 znaków; przy pustym komunikacie „git zakończył się kodem N”. `allow_failure` zwraca stdout bez błędu.
6. `resolve(path)`: ścieżka (domyślnie katalog roboczy) przez `check_path` (odmowa → `protected_path`); plik zamiast katalogu → katalog nadrzędny; katalog nieistniejący → `not_found`; brak `rev-parse --show-toplevel` → `not_found` „To nie jest repozytorium git” z podpowiedzią o polu repo; korzeń repozytorium ponownie przez `check_path` (druga odmowa też `protected_path`).
7. `relative_paths`: każda ścieżka przez `check_path` względem korzenia (odmowa → `protected_path`); ścieżka poza repozytorium → `invalid_argument` „Ścieżka leży poza repozytorium”; wynik względny wobec korzenia; brak listy → pusta lista.
8. `revision`: wzorzec `^[A-Za-z0-9_./~^@{}+,-]+$`, bez wiodącego `-`, bez białych znaków, bez `:` (odrzuca `HEAD:plik`, `:/tekst`, `HEAD^{/a:b}`), bez `;`, `$()`; komunikat „Pole <name> zawiera niedozwoloną rewizję”.
9. `commit_of`: `rev-parse --verify --quiet --end-of-options <rev>^{commit}`; blob, drzewo i nieistniejąca nazwa → `invalid_argument` „Pole <name> nie wskazuje rewizji”.
10. `protected_pathspecs`: nazwy plików z `--name-only -z --no-renames`, pliki chronione (`is_protected`) → wykluczenia `:(exclude,literal)<ścieżka>` oraz liczba `hidden_by_policy`.
11. `branch_name`: pusta nazwa albo wiodący `-` → `invalid_argument`; reszta przez `git check-ref-format --branch` (odrzuca `a..b`, `a b`, `x.lock`).
12. `current_branch`: `rev-parse --abbrev-ref HEAD`, przy błędzie „HEAD”; `head_branch`: `symbolic-ref --quiet --short HEAD`, pusty napis przy odłączonym HEAD; `operation_in_progress`: `rebase-merge`/`rebase-apply` → rebase, `CHERRY_PICK_HEAD` → cherry-pick, `REVERT_HEAD` → revert.

### Ścieżki chronione i maskowanie (guard)
13. `check_path` odrzuca ścieżkę pustą albo ze znakiem zerowym; rozwija `~` (katalog `HOME` z `context.env`; bez tej zmiennej `~` zostaje dosłowne), ścieżkę względną wobec cwd, `..` i dowiązania.
14. Ścieżka jest chroniona, gdy leży pod jednym z korzeni (`DANACO_TOOLS_FILES_PATHS_PROTECTED` i `DANACO_TOOLS_GIT_PROTECTED_PATHS`), zawiera człon `.gnupg`, `.ssh`, `.sekrety`, jest plikiem środowiska (`.env`, `*.env`, `.env.*` poza `.example/.sample/.template/.dist/.tpl`) albo leży w `/root`, `/etc/shadow`, `/etc/gshadow`.
15. `mask` zastępuje znacznikiem `[MASKED]` bloki kluczy prywatnych, nagłówki Authorization/Bearer, znane formaty (JWT, `ghp_`, `github_pat_`, `sk-`, `AKIA`, `xox`, `glpat-`, `AIza`, `hf_`, `npm_`, `sk_live_`, `SG.`), hasła w URL, opcje poleceń (`--password`, `-p` klientów baz), nagłówki `x-…-key` oraz pary nazwa=wartość dla nazw z TOKEN/SECRET/PASSWORD/API_KEY/PRIVATE_KEY/AUTH (wartość od 8 znaków, bez zmiennych ze ścieżką); maskuje komunikaty błędów git. `maskResult` (odpowiednik `mask_result`) stosuje te same reguły ze znacznikiem `[MASKED: <rodzaj>]`, progiem ponad 16 znaków dla wartości par i pominięciem niecytowanych wyrażeń kodu; obejmuje tekst wyniku, dane, widok i pliki `.diff` każdego narzędzia (`mask_output=True` pierwowzoru).

### GitStatus (status)
16. Wiersz `## …` z `status --porcelain=v1 -b -z`: `main...origin/main [ahead 2, behind 1]` → branch/upstream/ahead/behind; `[gone]` → 0/0; `No commits yet on X` → initial; `HEAD (no branch)` → detached; pusty wiersz → branch „”.
17. Wpisy porcelain: kod dwuznakowy + ścieżka; `R`/`C` pobierają kolejny rekord jako `from` (brak rekordu → „”); wpisy krótsze niż 4 znaki pomijane; pusty wynik → brak wpisów.
18. Grupowanie: `??` → untracked; kody niescalone (`DD AU UD UA DU AA UU`) → conflicts; pierwsza litera ≠ spacja → staged (ze statusem nazwanym: modified, added, deleted, renamed, copied, typechange, unmerged; `from` przy rename), druga litera → unstaged; `changes` = suma grup; `clean` = brak zmian.
19. `untracked=normal` pokazuje katalog `untracked/`, `all` rozwija pliki, `no` pomija.
20. Tekst: nagłówek gałęzi (odłączony HEAD, „brak rewizji”, upstream z przodem i tyłem), grupy z liczbą i do `limit` pozycji z dopiskiem `… (+N)`, „brak zmian” dla czystego repozytorium.
21. Walidacja: `untracked` poza listą → `invalid_argument`; `limit` poza 1–5000 → `invalid_argument`.
22. Odczyt nie uruchamia `core.fsmonitor` ani filtrów `clean` z konfiguracji repozytorium.

### GitDiff / GitShow / GitLog (history)
23. `target` bez `base` → `invalid_argument` „Pole target wymaga pola base”; `staged` razem z `target` → `invalid_argument`; `base`/`target` z `-p` albo `rewizja:plik` → `invalid_argument`.
24. Tryby: bez pól → `worktree`; `staged=true` → `--cached` (`staged`); `base` (z `target` lub bez) → `range`.
25. Pliki chronione są wykluczone z numstat, patcha i statu (`hidden_by_policy` liczy ukryte); `--no-renames`, `--no-ext-diff`, `--no-textconv`.
26. `files[]` z `--numstat`: `added`, `removed`, `binary` (`-` → 0 i binary=true); `added`/`removed` to sumy; `empty` gdy brak plików.
27. `stat=true` → `--stat` zamiast `--unified=N`; `context` steruje `--unified`.
28. Pusty diff: tekst „Brak różnic (<mode>)”, bez pliku `.diff` (diff_ref pusty); niepusty: plik `.diff` w katalogu podglądu sesji, treść zamaskowana, `diff_ref` w `data`.
29. Długi wynik ucinany do `RESULT_MAX_CHARS` na granicy wiersza; pełna treść w pliku, ogon `…[+NL, plik=<ścieżka>]`.
30. Walidacja `paths`: wartość niebędąca listą napisów → `invalid_argument`; `../x` poza repozytorium → `invalid_argument`.
31. GitLog: `--format` z separatorami `\x1f`/`\x1e`, `--max-count=N+1` i `--skip`; `next_skip = skip + max_count` gdy jest więcej, inaczej null; `count` ≤ max_count.
32. GitLog filtry: `author`, `since`, `until`, `grep`, `paths`, `range` (walidowany jak rewizja; `--all` → `invalid_argument`); repozytorium bez rewizji („does not have any commits yet”) → pusta lista bez błędu; inna niepoprawna rewizja → błąd.
33. Tekst GitLog: `short data(16 znaków, T→spacja) autor: temat (refs)`, „Brak rewizji.” dla pustej listy, „…następne od skip=N” gdy jest kolejna strona; `max_count=0` → `invalid_argument`.
34. GitShow: `rev` domyślnie HEAD; metadane hash/short/author/email/date/subject/body (body przycięte); `paths` zawęża; `stat=true` daje zestawienie; nieistniejąca rewizja i `--output=x` → `invalid_argument`; pusta rewizja (bez patcha) → bez `diff_ref`, bez błędu.
35. GitShow dla blobu (`HEAD:cfg/secret.txt` lub jego hash) → błąd bez ujawnienia treści; GitDiff między blobami → błąd.

### Polityka zapisów (policy)
36. Gałęzie chronione z `PROTECTED_BRANCHES` (fnmatch): `main`, `master`, `release/1.2`; zmienna `prod` zmienia listę; pusta lista wyłącza ochronę; odmowa `permission` „Gałąź X jest chroniona…” z podpowiedzią o GitBranch.
37. Pliki z poświadczeniami po nazwie bez rozróżniania wielkości liter: `.env`, `.env.*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`, `id_ecdsa*`, `.netrc`, `*.kdbx`, `credentials`, `credentials.*`, `secrets.*`, `.credentials.json(.*)`, `*oauth*.json(.*)`; wyjątki `*.example`, `*.sample`, `*.template`, `*.pub`; `tokenizer.json`, `oauth.md`, `credentials.example` nie są wrażliwe.
38. `check_files`: plik wrażliwy albo chroniony (`is_protected` względem korzenia) → `permission` „Polityka zabrania rewizji plików z poświadczeniami: …” (najwyżej 5 nazw) z podpowiedzią o .gitignore.
39. `check_message`: białe znaki obcinane; pusty → `invalid_argument` „Komunikat rewizji jest wymagany”; nagłówek musi pasować do `^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^)\s]+\))?!?: \S.*$` (dopuszcza `fix!:`); `feat(cron) brak dwukropka`, `feat:brak spacji`, `feature: x` → `invalid_argument` z fragmentem nagłówka (80 znaków) i listą typów; `CONVENTIONAL_COMMITS=0` wyłącza wymóg, ale pusty komunikat nadal odrzuca.
40. `ensure_footer`: dopisuje stopkę `Co-Authored-By: Danaco Agent in Danaco Code CLI [danaco-agent-5-0] <support@danaco-group.pl>` po pustym wierszu; gdy ostatni akapit składa się wyłącznie z trailerów (`Klucz: wartość`) — po pojedynczym nowym wierszu; obecna stopka (bez rozróżniania wielkości liter) nie jest powielana; wynik kończy się `\n`.

### GitBranch (writes)
41. `list`: `for-each-ref refs/heads` z HEAD, nazwą, skrótem, upstream, śledzeniem i tematem; `current` z wpisu `*` albo z `current_branch`; tekst `* nazwa hash temat [upstream, track]`, „Brak gałęzi.” przy pustej liście.
42. `create`: nazwa sprawdzana; `start_point` walidowany jak rewizja (`-bad` → błąd); `switch=true` → `git switch -c`, inaczej `git branch`; wynik `current` to gałąź po operacji; istniejąca nazwa → błąd git `invalid_argument`.
43. `switch`: `git switch --no-guess <name>`; nieistniejąca gałąź → `invalid_argument`.
44. `name` wymagane dla create/switch (`invalid_argument` „Pole name jest wymagane”); `action=delete` → `invalid_argument` (poza listą); brak push, force i usuwania gałęzi.
45. `list` jest operacją odczytu (`resolve` z `read`), create/switch z `write`; przed zapisem bramka uprawnień (`deny`/`ask` → `permission`).

### GitCommit (writes)
46. Dokładnie jedno z `files` (niepusta lista) albo `all=true`; brak obu, oba naraz albo pusta lista → `invalid_argument`.
47. `files` niebędące listą niepustych napisów (np. `"a.txt"`, `[""]`) → `invalid_argument`; brak `message` → `invalid_argument`; `message` do 20000 znaków.
48. Kolejność kontroli: stan repozytorium (operacja w toku → `permission` „Trwa operacja rebase/cherry-pick/revert…”; odłączony HEAD → `permission`; gałąź chroniona → `permission`; `ls-files --unmerged` niepuste → `permission` „niescalone konflikty”), następnie komunikat i stopka, następnie `files` przez `relative_paths(op=write)` i `check_files`.
49. Migawka indeksu `write-tree` i `HEAD` przed zmianami; `files`: `git add -- <pliki>`, `commit --only -- <pliki>` (inne zaindeksowane zmiany zostają w indeksie); `all`: kontrola wszystkich zmienionych ścieżek (`status --untracked-files=all`, także `from` przy rename), potem `git add --all`.
50. Lista `diff --cached --name-only -z --no-renames [-- pliki]` przechodzi `check_files` (katalog z `id_rsa` w środku → odmowa, `KEY.PEM` przy `all` → odmowa, ścieżka chroniona przy `all` → odmowa); pusta lista → `no_match` „Brak zmian do rewizji w wybranym zakresie”.
51. Każdy błąd po migawce przywraca indeks `read-tree <migawka>` (tylko gdy HEAD się nie zmienił); po `timeout` usuwany jest `index.lock`, jeśli nie istniał przed wywołaniem; błędy przywracania są pomijane.
52. Komunikat przez `commit --file=-` (stdin); haki są wykonywane (bez `--no-verify`): hak kończący się błędem → `invalid_argument` z treścią stderr („blocked”) i HEAD bez zmian; hak zawieszony → `timeout`, grupa procesów zabita, indeks przywrócony.
53. Wynik: `hash`, `short` (9 znaków), `branch`, `subject` (pierwszy wiersz), `file_count`, `stat` (`--shortstat` bez plików chronionych), `patch` (`--unified=3` bez plików chronionych) → plik `.diff` i `diff_ref`; tekst `branch short: subject (stat)`; `verbosity=quiet` → `OK <short>`.
54. Usunięcie pliku (`files=["a.txt"]` po `rm`) tworzy rewizję z usunięciem; komunikat ze stopką nie powiela `Co-Authored-By`.
55. Błąd zapisu podglądu (plik `.diff`, zdarzenie) nie zmienia udanej rewizji w błąd (diff_ref pusty).
56. Plik poza repozytorium (`../outside.txt`) → `invalid_argument`; `.env` → `permission` (albo `protected_path` z guard).
57. Przed rewizją bramka uprawnień `ctx.permission({tool: "GitCommit", sideEffects: "write", target: repo})`; `deny`/`ask` → `permission`.

### Wspólne
58. Nazwy narzędzi: `GitStatus`, `GitDiff`, `GitLog`, `GitShow`, `GitBranch`, `GitCommit`; opisy zawierają „# Instrukcje”, „NIE należy używać”, „Przykład:”; instrukcje podsystemu wymieniają stopkę autorstwa.
59. Narzędzia odczytu mają adnotacje `readOnlyHint=true, idempotentHint=true`; zapisu `readOnlyHint=false, idempotentHint=false`; wszystkie `openWorldHint=false, destructiveHint=false`.
60. Błędy mają kody z listy pierwowzoru: `not_found`, `invalid_argument`, `protected_path`, `permission`, `no_match`, `timeout`; wynik ToolResult niesie widok, dane i tekst zapasowy.

## Decyzje portu
- Komunikaty błędów i tekst zapasowy są po angielsku (standard kodu); struktura i informacje odpowiadają pierwowzorowi.
- Zdarzenia podglądu (`preview.emit`) zastępuje model widoku zwracany w `ToolResult.view`; plik `.diff` (`diff_ref`) powstaje w katalogu sesji `ctx.session.dir/<PREVIEW_DIR>`.
- Decyzja bramki `ask` bez operatora jest traktowana jak odmowa z osobnym komunikatem (narzędzie nie prowadzi dialogu).
- Środowisko jest wyłącznie przekazywane: narzędzie bierze `context.env` i podaje je w dół (`readGitSettings(env)`, `new GitRunner(settings, clock, env)`); podsystem nie czyta środowiska procesu. Ustawienia czyta `readGroup` grupy `TOOLS_GIT`; lista `DANACO_TOOLS_FILES_PATHS_PROTECTED` kontroli ścieżek pierwowzoru jest czytana tym samym sposobem (grupa `TOOLS_FILES`), a `HOME` i `PATH` pochodzą z tego samego `env`.
- `DANACO_TOOLS_GIT_CONVENTIONAL_COMMITS`: wymóg wyłącza wyłącznie wartość `0` (jak w pierwowzorze); słowa `false`, `no`, `off` zostawiają wymóg włączony.
- Schemat wejścia niesie górne granice pierwowzoru (`limit` 5000, `context` 200, `max_count` 500); granice z ustawień sprawdza dodatkowo narzędzie.
- Kontrola ścieżek i maskowanie są własnym modułem podsystemu (`guard.ts`) z listą zapasową pierwowzoru (bez zewnętrznego modułu `secrets_guard`); dziennik audytu decyzji, wyłącznik `DANACO_TOOLS_CORE_MASK_RESULTS`, przycinanie katalogu plików `.diff` i limit rozmiaru pliku `.diff` należą do rdzenia i nie są tu odtwarzane.

## Pokrycie testami (`tests/tools/git/`)

| Plik testów | Przypadki |
|---|---|
| `repo-guard.test.ts` | 1–15, 21 (ścieżka chroniona), zmienne grupy, środowisko z `context.env`, maskowanie wyniku |
| `status.test.ts` | 16–22 |
| `history.test.ts` | 23–34 |
| `security.test.ts` | 10, 25, 35, 55 |
| `policy.test.ts` | 36–40 |
| `writes.test.ts` | 3, 41–43, 46, 48–52, 54, 56 |
| `tools.test.ts` | 28–29 (output), 44–45, 47, 53, 57–60 |

Niepokryte: fragment przypadku 53 dotyczący `verbosity=quiet` → `OK <skrót>` — pola wspólne rdzenia (`verbosity`, `format`, `fields`,
`meta`, `save_to`) nie należą do kontraktu `ToolDefinition` i są poza zakresem podsystemu.

Uruchomienie: `cd /danaco-nexus/danaco-projects/danaco-code && bun test tests/tools/git` (80 testów) oraz `bunx tsc -p tsconfig.json`.
