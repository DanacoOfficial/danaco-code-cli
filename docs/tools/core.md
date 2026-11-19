<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Podsystem `core` — wsparcie rdzenia dla narzędzi wbudowanych

Port części pakietu `danaco_core` (pierwowzór: `/danaco-nexus/danaco-projects/danaco-code-mcp/core/danaco_core`), z których korzystają
podsystemy narzędzi: `mcp_guard`, `preview`, `results_output`, `cache`, fragmenty `mcp_core` (przelew wyniku, renderowanie par i wierszy,
lint tekstu, ustawienia) oraz `mcp_environment` (katalog sesji, filtr zmiennych). Podsystem nie wystawia żadnego narzędzia MCP:
`CORE_TOOLS` jest tablicą pustą, a `registerCore` nie rejestruje nic. Kod leży w `src/tools/core/`, testy w `tests/tools/core/`.

## Moduły i eksporty

| Moduł | Eksporty | Pierwowzór |
|---|---|---|
| `settings.ts` | `TOOLS_CORE` (grupa zmiennych), `TOOLS_FILES_GUARD`, `CoreSettings`, `coreSettings`, `resultLimit`, `readToolHint`, `maskResultsEnabled`, `previewEnabled`, `saveOverwriteEnabled`, `protectedPathsSetting` | `mcp_core.result_limit/read_tool_hint` |
| `setting.ts` | `setting`, `parseSetting`, `SettingKind` | `mcp_core.setting` |
| `environment.ts` | `CoreRuntime`, `runtimeOf`, `tempDir`, `sessionId`, `serverName`, `configRoot`, `writableSessionDir`, `ownsSessionDir`, `sessionBases`, `findSessionDirs`, `resolveSessionDir`, `codeCliSessionId`, `isCredentialName`, `serverEnvironment`, `commandEnvironment` | `mcp_environment` |
| `audit.ts` | `auditFile`, `audit` | `mcp_guard.audit_file/audit` |
| `mask.ts` | `MASK`, `mask`, `maskResult`, `maskValue`, `MaskKind` | `mcp_guard.mask/mask_result`, `mcp_core._mask_value` |
| `guard.ts` | `PolicyDenied`, `canonical`, `isUnder`, `protectedEntries`, `protectedRoots`, `isProtected`, `checkPath`, `filterPaths`, `partitionPaths`, `exclusionGlobs`, `guardStatus`, `installSecretsGuard`, `SecretsGuard`, `GuardStatus` | `mcp_guard` |
| `cache.ts` | `etagLength`, `etag`, `isUnchanged`, `fileValidator`, `cacheDir`, `ContentCache`, `CursorExpired`, `SnapshotStore`, `splitCursor`, `ContentCacheOptions`, `SnapshotStoreOptions`, `SnapshotRecord` | `cache` |
| `overflow.ts` | `MARK_FULL`, `MARK_SHORT`, `MARK_MODEL`, `stampText`, `stripMark`, `LinkCollector`, `overflowDir`, `storeOverflow`, `deliver`, `finalizeText`, `linesIn`, `CoreLink`, `ToolLink`, `DeliverOptions` | `mcp_core` |
| `render.ts` | `scrub`, `sanitize`, `kvValue`, `isEmpty`, `renderPairs`, `renderRows`, `renderJson`, `withoutEmpty`, `lintText` | `mcp_core` |
| `results-output.ts` | `SaveError`, `resultsDir`, `safeSession`, `sessionDir`, `saveRoots`, `resolveSaveTarget`, `sizeText`, `saveText`, `SavedText`, `SaveOptions` | `results_output` |
| `preview.ts` | `PREVIEW_KINDS`, `PREVIEW_STATES`, `previewDirectory`, `storeDiff`, `pruneDiffs`, `emit`, `latest`, `renderPreviewMarkdown`, `family`, `PreviewEvent`, `PreviewKind` | `preview`, `naming.family` |
| `index.ts` | `CORE_TOOLS`, `registerCore` oraz ponowny eksport powyższych | — |

Środowisko jest wyłącznie przekazywane: funkcje przyjmują wymagany `CoreRuntime` (`env`, `clock`, `cwd`, `sessionDir`, `sessionId`)
albo samo `env: EnvSource`. Narzędzie buduje `CoreRuntime` funkcją `runtimeOf(context)` z `ToolContext` (`context.env`,
`context.clock`, `context.cwd`, `context.session`); kod podsystemu nie czyta środowiska procesu, katalogu procesu ani zegara
systemowego. Zbiór odnośników `LinkCollector` tworzy wywołujący dla jednego wywołania i przekazuje go w opcjach (`collector`).

## Zmienne grupy `TOOLS_CORE` (`DANACO_TOOLS_CORE_<NAZWA>`)

Zmienna główna grupy to `DANACO_CODE_CLI_TOOLS_CORE`. Zmienne są czytane wyłącznie przez `defineGroup`/`readGroup`
z `src/config/index.ts` pod nazwą `DANACO_TOOLS_CORE_<NAZWA>`; inne formy nazw nie są rozpoznawane.

| Zmienna | Typ | Domyślna | Znaczenie |
|---|---|---|---|
| `DANACO_TOOLS_CORE_ETAG_LEN` | liczba | 12 | długość etagu (ograniczana do przedziału `ETAG_LEN_MIN`–`ETAG_LEN_MAX`) |
| `DANACO_TOOLS_CORE_ETAG_LEN_MIN` | liczba | 4 | dolna granica długości etagu |
| `DANACO_TOOLS_CORE_ETAG_LEN_MAX` | liczba | 64 | górna granica długości etagu |
| `DANACO_TOOLS_CORE_CACHE_DIR` | tekst | `""` → `$TMPDIR/danaco-tools/cache` | katalog cache dyskowego i migawek (`cursors/`) |
| `DANACO_TOOLS_CORE_CACHE_MAX_MB` | liczba | 64 | limit dysku `ContentCache` |
| `DANACO_TOOLS_CORE_CACHE_MEMORY_BYTES` | liczba | 33554432 | limit pamięci `ContentCache` |
| `DANACO_TOOLS_CORE_CURSOR_TTL_S` | liczba | 300 | czas życia migawki kursora |
| `DANACO_TOOLS_CORE_CURSOR_MAX` | liczba | 32 | najwyżej tyle migawek na proces |
| `DANACO_TOOLS_CORE_CURSOR_ID_BYTES` | liczba | 9 | długość części losowej kursora (token_urlsafe) |
| `DANACO_TOOLS_CORE_AUDIT_FILE` | tekst | `""` → `$TMPDIR/danaco-tools/audit.jsonl` | dziennik bezpieczeństwa |
| `DANACO_TOOLS_CORE_GUARDS_DIR` | tekst | `""` | katalog `secrets_guard.py` (tylko raportowany w `guardStatus`) |
| `DANACO_TOOLS_CORE_MASK_RESULTS` | przełącznik | true | maskowanie treści wyniku (wyłącza wartość fałszywa: `0`, `false`, `no`, `off`) |
| `DANACO_TOOLS_CORE_MASK_MIN_VALUE` | liczba | 8 | próg długości wartości pary w `mask` |
| `DANACO_TOOLS_CORE_MASK_MIN_RESULT_VALUE` | liczba | 16 | próg długości wartości pary w `maskResult` |
| `DANACO_TOOLS_CORE_PATH_HASH_LEN` | liczba | 12 | długość skrótu `path_hash` w dzienniku bezpieczeństwa |
| `DANACO_TOOLS_CORE_RESULT_MAX_CHARS` | liczba | 10000 | sufit znaków wyniku |
| `DANACO_TOOLS_CORE_CHARS_PER_TOKEN` | liczba | 2 | znaki na token w `resultLimit` |
| `DANACO_TOOLS_CORE_RESULT_MARGIN_PCT` | liczba | 20 | margines procentowy w `resultLimit` (ograniczany 0–90) |
| `DANACO_TOOLS_CORE_RESULT_MIN_CHARS` | liczba | 500 | dolna granica `resultLimit` |
| `DANACO_TOOLS_CORE_OUTPUT_TOKENS` | liczba | 25000 | wartość zastępcza, gdy brak `MAX_MCP_OUTPUT_TOKENS` |
| `DANACO_TOOLS_CORE_READ_TOOL` | tekst | `mcp__Danaco__Read` | nazwa narzędzia odczytu w komunikacie przelewu |
| `DANACO_TOOLS_CORE_OVERFLOW_DIR_NAME` | tekst | `danaco-tools-results` | nazwa katalogu nadwyżki pod `$TMPDIR` albo `~/.cache` |
| `DANACO_TOOLS_CORE_OVERFLOW_KEEP_S` | liczba | 172800 | retencja plików nadwyżki |
| `DANACO_TOOLS_CORE_OVERFLOW_ATTEMPTS` | liczba | 5 | próby utworzenia pliku nadwyżki |
| `DANACO_TOOLS_CORE_LINK_DESCRIPTION_MAX` | liczba | 80 | długość opisu odnośnika |
| `DANACO_TOOLS_CORE_RESULTS_DIR` | tekst | `""` → `$TMPDIR/danaco-tools/activity` | katalog wyników sesji |
| `DANACO_TOOLS_CORE_SAVE_TO_ROOTS` | tekst | `""` | dodatkowe korzenie `save_to` (dwukropki) |
| `DANACO_TOOLS_CORE_SAVE_TO_OVERWRITE` | tekst | `0` | tylko dosłowne `1` nadpisuje zamiast sufiksu `-2` |
| `DANACO_TOOLS_CORE_SAVE_PREVIEW_LINES` | liczba | 10 | wiersze podglądu po zapisie |
| `DANACO_TOOLS_CORE_SAVE_NAME_ATTEMPTS` | liczba | 999 | najwyższy indeks sufiksu kolizji |
| `DANACO_TOOLS_CORE_SESSION_NAME_MAX` | liczba | 80 | długość bezpiecznego identyfikatora sesji |
| `DANACO_TOOLS_CORE_PREVIEW_ENABLED` | tekst | `1` | kanał podglądu (wyłącza tylko dosłowne `0`) |
| `DANACO_TOOLS_CORE_PREVIEW_KEEP_PER_KIND` | liczba | 20 | zdarzeń na rodzaj w `<rodzaj>.json` |
| `DANACO_TOOLS_CORE_PREVIEW_MAX_BYTES` | liczba | 8388608 | rotacja `events.jsonl` |
| `DANACO_TOOLS_CORE_PREVIEW_DIFF_MAX_BYTES` | liczba | 2097152 | ucięcie pojedynczego diffu |
| `DANACO_TOOLS_CORE_PREVIEW_DIFFS_MAX_FILES` | liczba | 500 | limit liczby plików `.diff` |
| `DANACO_TOOLS_CORE_PREVIEW_DIFFS_MAX_BYTES` | liczba | 209715200 | limit sumy rozmiarów `.diff` |
| `DANACO_TOOLS_CORE_PREVIEW_PRUNE_EVERY` | liczba | 50 | co ile diffów czyszczenie |
| `DANACO_TOOLS_CORE_PREVIEW_NAME_MAX` | liczba | 100 | długość nazwy pliku w nazwie diffu |
| `DANACO_TOOLS_CORE_PREVIEW_ROWS` | liczba | 10 | wierszy na sekcję w widoku Markdown |
| `DANACO_TOOLS_CORE_PREVIEW_TARGET_MAX` | liczba | 120 | długość celu w widoku Markdown |
| `DANACO_TOOLS_CORE_PREVIEW_SUMMARY_MAX` | liczba | 160 | długość opisu w widoku Markdown |

Spoza grupy: `DANACO_TOOLS_FILES_PATHS_PROTECTED` (grupa `TOOLS_FILES`, lista ścieżek rozdzielona dwukropkami, czytana przez
`readGroup`) oraz zmienne hosta odczytywane z przekazanego środowiska: `MAX_MCP_OUTPUT_TOKENS`, `TMPDIR`, `HOME`, `USER`,
`DANACO_CONFIG_DIR`, `DANACO_CODE_CLI_SESSION_ID`, `DANACO_SESSION`, `DANACO_CONFIG_ROOT`. Hierarchia `setting` czyta
`DANACO_TOOLS_<OBSZAR>_<PARAM>` przez jednoczłonową grupę `TOOLS_<OBSZAR>`.

## Ponumerowana lista zachowań i przypadków brzegowych

### Ustawienia i środowisko (`settings.ts`, `setting.ts`, `environment.ts`)

1. `coreSettings(env)` czyta grupę `TOOLS_CORE` przez `readGroup`; pusta wartość zmiennej liczy się jak brak zmiennej, a liczba nieczytelna daje wartość domyślną.
2. `runtimeOf(context)` zwraca `{env, clock, cwd, sessionDir, sessionId}` z `ToolContext`; żadne pole nie jest uzupełniane z procesu.
3. `setting(area, param, callValue, default, kind, choices, runtime)`: wartość wywołania różna od `null`/`undefined`/`""` wygrywa; potem `DANACO_TOOLS_<AREA>_<PARAM>`, potem `DANACO_TOOLS_CORE_<PARAM>`, potem domyślna; pusta wartość zmiennej jest pomijana; wartość nieczytelna (zły int/float/bool, wartość spoza `choices`) zapisuje zdarzenie `setting_invalid` z nazwą zmiennej i rodzajem (bez wartości) i przechodzi do następnego poziomu.
4. Rodzaje `setting`: `int`, `float`, `bool` (`1,true,yes,tak,on` / `0,false,no,nie,off`), `list` (podział na `,`, `:` i białe znaki, puste pomijane), `str` z opcjonalnymi `choices`.
5. `resultLimit`: `max(500, min(tokens·charsPerToken·(100−margin)/100, RESULT_MAX_CHARS))`, `tokens` z `MAX_MCP_OUTPUT_TOKENS` (zmienna hosta, liczba całkowita; zastępczo `OUTPUT_TOKENS` = 25000), `charsPerToken` nie mniej niż 0,1, `margin` ograniczony do 0–90; domyślnie 10000; `MAX_MCP_OUTPUT_TOKENS=4000` daje 6400.
6. `readToolHint`: `DANACO_TOOLS_CORE_READ_TOOL` po przycięciu albo `mcp__Danaco__Read`.
7. `maskResultsEnabled`: wyłącza wyłącznie wartość fałszywa (`0`, `false`, `no`, `off`); nieczytelna wartość zostawia włączone. `previewEnabled`: wyłącza tylko dosłowne `0` (po przycięciu). `saveOverwriteEnabled`: włącza tylko dosłowne `1` (po przycięciu).
8. `tempDir`: `TMPDIR` albo `os.tmpdir()`. `sessionId`: `DANACO_CODE_CLI_SESSION_ID` albo `proces-<ppid>`. `configRoot`: `DANACO_CONFIG_ROOT` albo `/<serwer>/danaco-config` (serwer = hostname do pierwszej kropki).
9. `writableSessionDir`: `$DANACO_SESSION` po przycięciu, gdy istnieje jako katalog i konto ma prawo zapisu i wejścia; inaczej `""`. `ownsSessionDir(session)`: katalog zapisywalny, którego nazwa nie kończy się 8 znakami szesnastkowymi innej sesji.
10. `sessionBases`: `<dirname(DANACO_CONFIG_DIR)>/sessions`, `$HOME/sessions`, `/<serwer>/danaco-users/sessions/<USER>` — bez duplikatów, puste zmienne pomijane.
11. `findSessionDirs(id8)`: układy `*-{id8}`, `*/*-{id8}`, `*/*/*-{id8}` oraz układy `subagents/` (5 wzorców); tylko istniejące katalogi, bez duplikatów.
12. `resolveSessionDir`: `$DANACO_SESSION` gdy istnieje jako katalog; inaczej najnowszy (mtime) katalog po `id8` z `DANACO_CODE_CLI_SESSION_ID`; brak identyfikatora albo brak trafień → `""`; nieaktualna zmienna jest przeliczana.
13. `codeCliSessionId`: `DANACO_CODE_CLI_SESSION_ID`, tylko gdy jest UUID (po przycięciu, małe litery); inaczej `""`.
14. `isCredentialName`: nazwa z `PASSTHROUGH_NAMES` (`MAX_MCP_OUTPUT_TOKENS`) nie jest poświadczeniem; poza rodziną `DANACO_TOOLS_*`/`DCC_TOOLS_*`/`DANACO_CODE_CLI_TOOLS_*` wystarczy fragment (`TOKEN`, `SECRET`, …); w rodzinie liczy się cały człon (`BUDGET_TOKENS` przechodzi, `API_KEY` nie).
15. `serverEnvironment`: zmienne z listy nazw serwera albo o prefiksach `LC_`, `DANACO_`, `DCC_`, bez znacznika i bez nazw poświadczeń; `commandEnvironment`: zestaw systemowy i prefiks `LC_` plus `extra`.

### Dziennik bezpieczeństwa (`audit.ts`)

16. `auditFile`: `DANACO_TOOLS_CORE_AUDIT_FILE` albo `<tempDir>/danaco-tools/audit.jsonl`.
17. `audit(event)`: dopisuje JSONL z `ts` (`YYYY-MM-DDTHH:MM:SSZ` z zegara), `session` i polami zdarzenia; katalog 0700, plik 0600, `O_APPEND`; nigdy nie rzuca (błąd zapisu, wartość nieserializowalna); nie zapisuje treści plików ani ścieżek jawnych; polskie znaki bez ucieczek.

### Maskowanie (`mask.ts`)

18. `mask("")` → `""`; `maskResult("")` → `["", []]`.
19. Kolejność reguł: klucz prywatny (blok `-----BEGIN … PRIVATE KEY-----` do `END` albo do końca tekstu), nagłówek autoryzacji (`Authorization:`/`Proxy-Authorization:` cała reszta wiersza), token Bearer (`bearer <8+ znaków>`), token dostawcy (JWT, `ghp_`, `github_pat_`, `sk-`, `AKIA`, `xox`, `glpat-`, `AIza`, `hf_`, `npm_`, `sk_live_`/`rk_test_`, `SG.`), dane w adresie URL (`schemat://użytkownik:hasło@`), hasło w poleceniu (`--password`, `--token`, `--api-key` …), hasło bazy (`mysql … -p<hasło>`, `sshpass -p`), nagłówek z kluczem (`x-…-key:`), para nazwa=wartość.
20. Para nazwa=wartość: nazwa zawiera fragment `TOKEN|SECRET|SEKRET|KLUCZ|HASLO|HASŁO|PASSWORD|PASSWD|CREDENTIAL|API_KEY|APIKEY|PRIVATE_KEY|AUTH`; separator `=` albo `:` z opcjonalnym cudzysłowem; wartość w cudzysłowie, apostrofach albo do białego znaku/przecinka/średnika. Nie maskuje: nazwy z sufiksem ścieżki (`_FILE`, `_PATH`, `_PATHS`, `_DIR`, `_PLIK`, `_SCIEZKA`, `_KATALOG`, `_TOKENS`, `_SECRETS`, także z dodatkowym członem), wartości krótszej niż 8 znaków w `mask` (`API_TOKEN=12345678` maskowane, `1234567` nie), wartości o długości ≤16 w `maskResult`, w `maskResult` także niecytowanej wartości będącej wyrażeniem kodu (znaki `()$<>{}[]` albo odwołanie z kropką `a.b`).
21. `mask` używa znacznika `[MASKED]`; `maskResult` znacznika `[MASKED: <rodzaj>]` i zwraca listę rodzajów (jeden wpis na zamaskowany fragment); rodzaje: `private key`, `authorization header`, `Bearer token`, `provider token`, `credentials in URL`, `password in command`, `key header`, `credential value`.
22. Brak fałszywych trafień: `DANACO_TOOLS_CORE_BUDGET_TOKENS=0`, `DANACO_TOOLS_FILES_PATHS_PROTECTED=/a/b:/c`, `TOKEN_FILE=/etc/danaco/file`, `author=Jan Kowalski`, proza o tokenach, `MAX_TOKENS=4000` pozostają bez zmian.
23. `maskValue(value, found)`: rekurencyjnie napisy, tablice, obiekty; inne wartości bez zmian; rodzaje dopisywane do `found`.

### Polityka ścieżek (`guard.ts`)

24. `PolicyDenied` to `ToolError` z kodem `protected_path` i domyślnym komunikatem `Protected path: access denied by policy.`; komunikat nie ujawnia istnienia ścieżki.
25. `canonical(path, cwd, env)`: pusta, biała, z bajtem zerowym albo niebędąca napisem → `PolicyDenied` z komunikatem o pustej ścieżce; `~` rozwijane do `HOME`; względna łączona z `cwd` (wywołujący podaje `cwd` z kontekstu; `isProtected` i `checkPath` przy pustym `cwd` biorą `runtime.cwd`); `normpath` (`sub//x` → `/base/sub/x`, `link/../link/file`); druga postać `realpath` (dowiązania; przy braku pliku rozwiązywany najgłębszy istniejący przedrostek).
26. `isUnder(path, root)`: `/` obejmuje wszystko; granica członu (`/ab` nie leży pod `/a`; `/a` leży pod `/a` i pod `/a/`).
27. `protectedEntries`: `DANACO_TOOLS_FILES_PATHS_PROTECTED` dzielone dwukropkami, puste i białe pomijane, wpisy bez przycinania jak w pierwowzorze (`"a: b : :c d"` → `["a"," b ","c d"]`); przycięcie następuje w `protectedRoots`.
28. `protectedRoots`: każdy wpis rozwijany (`~`, względny wobec cwd, `..`) w postaci leksykalnej i realpath, bez duplikatów.
29. `isProtected`: błąd kanonizacji → `true`; sprawdzane są obie postacie (leksykalna i rozwiązana); chronione gdy pod którymkolwiek korzeniem; człon `.gnupg` zawsze; bez `secrets_guard` także człony `.sekrety`, `.ssh`, pliki środowiska (`.env`, `*.env`, `.env.*` poza szablonami `.example .sample .template .dist .tpl`), drzewo `/root`, `/etc/shadow`, `/etc/gshadow` (także `/etc/shadow-`); z zainstalowanym `secrets_guard` wołany `secretPath(item)` i `secretPath(item + "/")` z ustawionym `cwd`; wyjątek guardu → `true` (fail-closed).
30. `checkPath(op, path, cwd, tool)`: zwraca ścieżkę rozwiązaną albo rzuca `PolicyDenied`; zapisuje zdarzenie `path` z `tool`, `op`, `decision` (`allow`/`deny`) i `path_hash` (pierwsze `PATH_HASH_LEN` znaków, domyślnie 12, sha256 ścieżki rozwiązanej); ścieżka niepoprawna → zdarzenie z `reason: "invalid"` bez `path_hash`; pierwsze wywołanie w procesie zapisuje raz zdarzenie `guard_source` (`source`, `file`, `reason`).
31. Odmowa dla `/root`, `/root/notes.txt`, `/root/sub/new.txt`, `/root/.bashrc` przy każdej operacji, gdy `/root` jest wpisem chronionym; `/rootless/file.txt`, `/etc/hostname` pozostają otwarte.
32. `filterPaths`/`partitionPaths`: kolejność zachowana; `partitionPaths` zwraca `[dozwolone, liczba ukrytych]`; `cwd` przekazywane do `isProtected`.
33. `exclusionGlobs(root)`: `!**/<człon>/**` dla członów zależnych od stanu guardu (`ALWAYS` albo `FALLBACK`), potem `!**/<ścieżka względna>/**` dla korzeni chronionych leżących w `root` (nie równych `root`).
34. `guardStatus`: `source` (`secrets_guard` albo `fallback`), `file`, `reason`, `protected_env`; w Danaco Code domyślnie `fallback` z przyczyną, że moduł Pythona nie jest ładowany; `installSecretsGuard(guard | null, reason)` podmienia źródło na czas sesji.

### Cache i kursory (`cache.ts`)

35. `etagLength`: 4 ≤ `DANACO_TOOLS_CORE_ETAG_LEN` ≤ 64; wartość nieczytelna → 12.
36. `etag(content, length?)`: sha256 napisu (UTF-8), bajtów albo struktury JSON serializowanej deterministycznie (klucze posortowane, bez odstępów); `etag("a", 6) === etag("a").slice(0, 6)`; `etag({"b":1,"a":[1,2]}) === etag({"a":[1,2],"b":1})`.
37. `isUnchanged(unchangedSince, current)`: tylko niepusty napis po przycięciu równy `current`; `null`, `""`, `"  "`, liczba → `false`.
38. `fileValidator(path)`: `[path, ino, mtimeNs, size]` albo `[]` dla nieistniejącego pliku; zmiana treści zmienia walidator.
39. `ContentCache`: LRU w pamięci (limit bajtów = suma długości wartości; `get` odświeża pozycję; nadmiar usuwa najstarsze); wpis z innym walidatorem jest odrzucany i usuwany; `directory=""` wyłącza dysk; na dysku plik `<sha256(key)[:40]>.json` 0600 w katalogu 0700 z `{key, validator, value}`, zapis przez plik tymczasowy i `rename`; trafienie z dysku odświeża `mtime` i trafia do pamięci; po zapisie czyszczenie dysku do `CACHE_MAX_MB` (najstarsze `mtime` pierwsze); `clear()` czyści pamięć.
40. `CursorExpired` to `ToolError` z kodem `cursor_expired`.
41. `splitCursor`: postać `^[A-Za-z0-9_-]{4,32}\.\d{1,9}$`; inna (`brak`, `../../etc/passwd`, `""`, `null`) → `CursorExpired` z komunikatem o niepoprawnej postaci.
42. `SnapshotStore.put(items, meta, session)`: kursor `<id>.0`; migawka w pamięci i w pliku `<id>.json` 0600 (katalog 0700, `O_EXCL`); przed wstawieniem wygaszanie po TTL; nadmiar ponad `CURSOR_MAX` usuwa najstarsze z pamięci i dysku; pliki w katalogu starsze niż TTL usuwane (także po innych procesach).
43. `SnapshotStore.get(cursor, session)`: pamięć, potem dysk (odrzucany gdy starszy niż TTL); brak, wygaśnięcie albo inna sesja (`record.session` niepuste, `session` niepuste, różne) → `CursorExpired`; pusta sesja po którejkolwiek stronie nie blokuje.
44. `SnapshotStore.page(cursor, size, session)`: `[items[start:start+max(1,size)], nextCursor | null, total]`; ten sam kursor daje tę samą stronę; zmiana źródła nie wpływa na migawkę; ostatnia strona ma `next = null`.

### Przelew wyniku i oznaczenia (`overflow.ts`)

45. `MARK_FULL`, `MARK_SHORT`, `MARK_MODEL` jak w pierwowzorze; `stampText(text, verbosity)` dokłada pierwszy wiersz (pełny przy `verbose`), idempotentnie; `stripMark` usuwa pierwszy wiersz zaczynający się od `MARK_SHORT`.
46. `overflowDir(name)`: `$TMPDIR` albo `~/.cache`, podkatalog `name` (domyślnie `danaco-tools-results`) tworzony z trybem 0700.
47. Czyszczenie nadwyżki: pliki `*.txt` starsze niż `OVERFLOW_KEEP_S` są usuwane; błąd `stat`/`unlink` (cudzy plik) pomijany.
48. Plik nadwyżki: `<label>-<YYYYmmdd-HHMMSS>-<hex6>.txt`, `O_EXCL` 0600, do 5 prób; brak możliwości utworzenia → `storeOverflow` zwraca `""`; błąd katalogu → `""`.
49. `storeOverflow(label, text, directoryName, runtime, collector)`: po zapisie dokłada odnośnik `overflow` z opisem `result overflow (<N> lines)` (`linesIn`: liczba `\n` plus 1, gdy tekst nie kończy się nową linią i nie jest pusty).
50. `deliver(text, label, limit)`: efektywny limit `min(limit, resultLimit())`; tekst w granicach wraca bez zmian; dłuższy ucinany do limitu i cofany do ostatniej nowej linii, jeśli jest w drugiej połowie cięcia; dopisek `\n[… shown <len(cut)> of <len(text)> characters; full content: <ścieżka> (read the file with the <readToolHint> tool)]` albo `full content was not saved]`.
51. `finalizeText(text, limit, label)`: `[text, false, ""]` w granicach; inaczej cięcie cofane do nowej linii, jeśli jest w ostatnich 2/3 cięcia; `omitted` = liczba `\n` w reszcie (+1, gdy tekst nie kończy się `\n`); dopisek `\n…[+<N>L, file=<ścieżka>]` albo `\n…[+<N>L]` bez pliku; zwraca `[tekst, true, ścieżka]`.
52. `LinkCollector`: `begin()` czyści, `note(path, description, kind, rel)` dokłada odnośnik rdzenia (bez `begin` tworzy listę), `add(pathOrUri, description, mime, name)` dokłada odnośnik narzędzia (opis przycinany do `LINK_DESCRIPTION_MAX`), `take()` zwraca `[core, tool]` i czyści.

### Renderowanie i lint (`render.ts`)

53. `scrub`: samotne surogaty U+DC80–U+DCFF → `\xNN`, inne samotne surogaty → `�`; rekurencyjnie w tablicach i obiektach (także klucze); pozostałe wartości bez zmian.
54. `sanitize`: usuwa BOM z początku, sekwencje ANSI, `\r\n` → `\n`, znaki sterujące poza `\n` i `\t`, puste wiersze na początku i końcu.
55. `kvValue`: wartość logiczna → `1`/`0`; pusty tekst albo tekst z białym znakiem, `=` lub `"` w cudzysłowie z ucieczkami `\\`, `\"`, `\n`; inaczej dosłownie.
56. `isEmpty`: `null`, `undefined`, `""`, `[]`, `{}`; `0` i `false` nie są puste.
57. `renderPairs(data, order)`: `klucz=wartość` rozdzielone spacją dla skalarów niepustych w podanej kolejności (domyślnie kolejność kluczy); `{"exitCode":0,"name":"","n":null}` → `exitCode=0`.
58. `renderRows(rows, order)`: wiersze rozdzielone tabulatorem, brakujący klucz → `""`, bez nagłówka.
59. `renderJson`: JSON bez odstępów, bez pól pustych (rekurencyjnie w obiektach), z zachowaniem kolejności kluczy; `{"ok":true,"exitCode":0,"timedOut":false,"e":""}` → `{"ok":true,"exitCode":0,"timedOut":false}`.
60. `lintText(text, mode, verbatim)`: fragmenty `verbatim` zastępowane słowem `content`; pierwszy wiersz `@ …` pomijany; reguły w kolejności (nazwy naruszeń po angielsku): `blank lines at the start or end`, `double blank line`, `BOM character`, `exception traceback`, `ANSI sequences`, `decorative line` (poza `markdown`), `Markdown heading` (poza `markdown`), `pictographic symbols` (kategoria `So` powyżej U+2190), `trailing spaces`, `filler phrase` (`Sukces`, `Success`, `Gotowe`, `Done`, `Wynik:`, `Result:`, `Operacja zakończona`, `Poniżej`, `Oto `), `empty field value` (`=None|null|[]|{}`), `technical metadata in text` (`elapsed_ms`, `request_id`, … poza wierszami `…[` i `hint:`).
61. Dokument z nagłówkami przekazany jako `verbatim` przechodzi czysto; bez oznaczenia jest sprawdzany; nagłówek dodany przez narzędzie zgłasza `Markdown heading`; `"Sukces\n" + dokument` z `verbatim` → `["filler phrase"]`.

### Zapis `save_to` (`results-output.ts`)

62. `SaveError` to `ToolError` z kodem `invalid_argument`.
63. `resultsDir`: `DANACO_TOOLS_CORE_RESULTS_DIR` albo `<tempDir>/danaco-tools/activity`; `safeSession`: znaki poza `[A-Za-z0-9._-]` → `_`, do 80 znaków, kropki z końców usuwane, pusty → `bez-sesji`; `sessionDir(session, create)` tworzy katalog 0770.
64. `saveRoots`: realpath katalogu wyników plus wpisy `DANACO_TOOLS_CORE_SAVE_TO_ROOTS` (dwukropki, `~` rozwijane, realpath).
65. `resolveSaveTarget`: pusty, biały, z bajtem zerowym albo nienapis → `SaveError`; bezwzględna poza korzeniami → `SaveError`; względna rozwiązywana pod `<sesja>/files/` i nie może wyjść z tego katalogu (także przez dowiązanie) ani być nim samym (`"."`, `"../x.txt"`, `"a/../../x.txt"`); cel przechodzi `checkPath("write")` (ścieżka chroniona → `PolicyDenied`, plik nie powstaje).
66. Tworzenie pliku: katalogi 0770; `O_EXCL` 0660; kolizja → `x-2.txt`, `x-3.txt`…; ponad 999 → `SaveError`; przy `SAVE_TO_OVERWRITE=1` zapis do pliku tymczasowego `<cel>.<hex6>.tmp` i `rename` na cel (bez sufiksu).
67. Treść pliku: pierwszy wiersz `MARK_FULL`, chyba że tekst już zaczyna się od `MARK_SHORT`; błąd zapisu usuwa niedokończony plik i rzuca `SaveError` z komunikatem systemowym.
68. Wynik `saveText`: `{saved_to, bytes, sha8, lines, preview}`; `bytes` liczy oznaczenie; `preview` to pierwsze `SAVE_PREVIEW_LINES` wierszy (nieczytelna wartość → 10; `previewLines` z wywołania wygrywa; `fullPreview` daje całość); dokładany odnośnik `save_to write (<rozmiar>)` rodzaju `session` (ścieżka względna, `rel`) albo `file`.
69. `sizeText`: `< 1024` → `N B`; `< 1 MiB` → `x,y KB`; inaczej `x,y MB` (przecinek dziesiętny).

### Podgląd operatora (`preview.ts`)

70. Rodzaje `task, process, search, change, agent, vm, report, web, git`; stany `running, ok, error, stopped`; stan nieznany → `ok`; rodzaj nieznany → `emit` zwraca `null`.
71. `previewDirectory(create)`: `<zapisywalny $DANACO_SESSION>/preview` albo `<katalog wyników sesji>/preview`; `create` tworzy `preview/` i `preview/diffs/` z trybem 0770 (chmod po utworzeniu).
72. Wyłączony podgląd (`PREVIEW_ENABLED=0`): `emit` → `null`, `storeDiff` → `""`.
73. `emit(kind, tool, state, target, summary, extra)`: zdarzenie `{ts (ISO z milisekundami, Z), tool, family (rodzina nazwy albo nazwa), kind, state, target, summary, …extra}`; pola `extra` o wartości `null`/`undefined`/`""`/`[]`/`{}` pomijane; napisy maskowane rekurencyjnie (`mask`); dopisanie do `events.jsonl` (0660, `O_APPEND`), rotacja do `events.jsonl.1`, gdy plik przekracza `PREVIEW_MAX_BYTES`; `<kind>.json` z najnowszymi `KEEP_PER_KIND` zdarzeniami (najnowsze pierwsze; dla `process, task, agent, vm` deduplikacja po kluczu `job` → `task_ref` → `target`); każdy błąd → `null` bez wyjątku.
74. `storeDiff(target, diff)`: pusty (po przycięciu) → `""`; plik `diffs/<YYYYmmdd-HHMMSS>-<pid>-<seq4>-<basename[:100]>.diff` 0600 z treścią po `maskResult`, uciętą do `DIFF_MAX_BYTES`; co `PRUNE_EVERY` (seq % 50 === 1) czyszczenie `pruneDiffs`; błąd zapisu → `""`.
75. `pruneDiffs(folder, maxFiles, maxBytes)`: sortowanie po `mtime` malejąco; pliki ponad limit liczby albo gdy suma przekroczy limit bajtów są usuwane; zwraca liczbę usuniętych; brak katalogu → 0.
76. `latest(kind)` czyta `<kind>.json` (brak albo zły JSON → `[]`). `renderPreviewMarkdown`: `# Podgląd sesji`, sekcje `Procesy, Wyszukiwania, Zmiany plików, Git, Sieć, Agenci, Zadania, Maszyny, Raport` z tabelą `czas | stan | narzędzie | cel | opis` (10 wierszy, cel do 120 znaków, opis do 160 z `|` ucieczonym i nowymi liniami zamienionymi na spację, `diff_ref` jako odnośnik); bez zdarzeń `Brak zdarzeń podglądu.`; wynik kończy się `\n`.

### Rejestr narzędzi

77. `CORE_TOOLS` jest pustą tablicą; `registerCore(registry)` nie rejestruje niczego i zwraca `ok`.
