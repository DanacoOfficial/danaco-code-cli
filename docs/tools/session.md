<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Podsystem narzędzi `session` (Status, Report)

Port programu Danaco Session z `/danaco-nexus/danaco-projects/danaco-code-mcp/session` (moduły `status.py`, `report.py`,
`tools.py`, `taskfiles.py`, `program.py`) do narzędzi wbudowanych Danaco Code. Kod w `src/tools/session/`, testy
w `tests/tools/session/`.

## Narzędzia

| Nazwa | Parametry (typ, domyślnie) | Wynik |
|---|---|---|
| `Status` | `sections: string[]` (podzbiór `tasks, jobs, agents, activity, results, warnings`, najwyżej 6; domyślnie wszystkie), `activity_lines: integer` (0–50; domyślnie 10), `verbosity: quiet\|normal\|verbose` (normal), `format: text\|json\|markdown\|compact` (text), `fields: string[]` (brak), `unchanged_since: string` (brak) | Obiekt pulpitu (`schema_version, generated_at, session, account, server, counters, running` + klucze wybranych sekcji) z `etag`; tekst według `format`/`verbosity`; widok panel z keyvalue/table/log |
| `Report` | `action: add\|show\|render\|stats\|config\|activity\|export` (wymagany), `title` (≤120), `summary` (≤600), `items[]` (`{kind, text, ref?}`, ≤50), `scope: session\|today\|all` (session), `since` (RRRR-MM-DD albo RRRR-MM-DDTGG:MM[:SS]Z), `statuses[]` (≤8), `tools[]` (≤30), `limit` (1–500; 50), `export_format: md\|html\|json` (zmienna, md), `cursor`, `verbosity`, `format`, `unchanged_since` | Zależnie od akcji: `{added,total}`, `{title,summary,items,total}`, `{sections,sources,title?,summary?,report_file?,next_cursor?}`, `{stats}`, `{config}`, `{events,total,returned,next_cursor?}`, `{export_file,export_format,export_bytes}`; widok panel/markdown/keyvalue/table/timeline |

## Zmienne grupy `TOOLS_SESSION` (`DANACO_TOOLS_SESSION_<NAZWA>`)

| Zmienna | Domyślnie | Znaczenie |
|---|---|---|
| `STATUS_ENABLED` | `1` | Wyłączenie daje błąd `disabled` narzędzia Status |
| `REPORT_ENABLED` | `1` | Wyłączenie daje błąd `disabled` narzędzia Report |
| `ACTIVITY_LINES_DEFAULT` | `10` | Liczba wierszy dziennika w sekcji `activity` |
| `ACTIVITY_LINES_MAX` | `50` | Górna granica `activity_lines` |
| `OWN_ROWS_SLACK` | `500` | Dodatkowe wiersze dziennika czytane do odcisku etagu (pominięcie własnych wierszy Status) |
| `PROGRESS_MAX` | `80` | Przycięcie `last_progress` zadania w tle |
| `JOBS_FINISHED_SHOWN` | `5` | Najwyżej tyle zakończonych zadań w tle w wierszu `Jobs` |
| `TAIL_BYTES` | `65536` | Ile końca `activity.md` czyta pulpit |
| `SCAN_LIMIT` | `20971520` | Ile bajtów `activity.jsonl` czyta jeden przebieg liczników |
| `RUNNING_KEEP` | `200` | Najwyżej tyle trwających wywołań w pamięci |
| `TEXT_LIMIT` | `200` | Najdłuższy napis w obiekcie pulpitu |
| `ROW_LIMIT` | `200` | Najdłuższy wiersz dziennika (`format_row`) |
| `STATUS_WIDTH` | `10` | Szerokość kolumny stanu w wierszu dziennika |
| `TOOL_WIDTH` | `13` | Szerokość kolumny narzędzia w wierszu dziennika |
| `TITLE_MAX` | `120` | Długość `title` |
| `SUMMARY_MAX` | `600` | Długość `summary` |
| `ITEM_TEXT_MAX` | `500` | Długość `text` wpisu |
| `ITEM_REF_MAX` | `200` | Długość `ref` wpisu |
| `ITEMS_PER_CALL` | `50` | Najwyżej tyle wpisów w jednym `add` |
| `REPORT_MAX_LINES` | `40` | Pozycji na sekcję raportu i wielkość strony kursora `render` |
| `TARGETS_SHOWN` | `3` | Celów w wierszu `narzędzie ×n: …` |
| `STATS_TOOLS_SHOWN` | `10` | Narzędzi w `by_tool` statystyk |
| `REPORT_AUTOSAVE` | `1` | Zapis `report.md` przy `render` (scope=session) |
| `REPORT_EXPORT_FORMAT` | `md` | Domyślna postać `export` (nieznana wartość → `md`) |
| `EXPORT_EVENTS_MAX` | `50` | Ostatnich zdarzeń w HTML |
| `ACTIVITY_STATUSES_MAX` | `8` | Granica `statuses` |
| `ACTIVITY_TOOLS_MAX` | `30` | Granica `tools` |
| `ACTIVITY_LIMIT_DEFAULT` | `50` | Domyślny `limit` akcji activity |
| `ACTIVITY_LIMIT_MAX` | `500` | Górna granica `limit` |
| `ETAG_LEN` | `12` | Długość etagu (sha256) |
| `CURSOR_TTL_S` | `300` | Czas życia migawki kursora |
| `CURSOR_MAX` | `32` | Najwyżej tyle migawek w procesie |
| `TASKS_DIR` | (brak) | Katalog plików stanu zadań `<sesja>.json`; bez niej `$DANACO_SESSION/tasks` (gdy katalog `$DANACO_SESSION` jest zapisywalny albo jeszcze nie istnieje) albo `$TMPDIR/danaco-tools/tasks` |
| `RESULTS_DIR` | (brak) | Korzeń katalogów wyników sesji; bez niej katalog nadrzędny `ctx.session.dir` |
| `COPY_DIR` | (brak) | Katalog kopii `report.md`; bez niej `$DANACO_SESSION` |
| `JOBS_FILE` | `jobs.json` | Plik listy zadań w tle w katalogu sesji (źródło sekcji `jobs`) |
| `AGENTS_FILE` | `agents.json` | Plik listy agentów w katalogu sesji (źródło sekcji `agents`) |

## Zachowania i przypadki brzegowe

### Status

1. `sections` puste albo brak → wszystkie sekcje w stałej kolejności `tasks, jobs, agents, activity, results, warnings`; kolejność z wywołania nie ma znaczenia; powtórzone nazwy są scalane.
2. `sections` nie będące listą napisów, dłuższe niż 6 albo z nieznaną nazwą → `invalid_argument` z komunikatem `Argument error: sections: allowed tasks, jobs, agents, activity, results, warnings`.
3. `activity_lines` poza 0–50, nie liczba całkowita (napis, bool) → `invalid_argument` „Argument error: …”; napis z cyframi jest przyjmowany.
4. `activity_lines=0` daje `Recent (0):`; sekcja `activity` niewybrana → `last_events` nie jest czytane ani zwracane.
5. Wiersz zadań: `Tasks: N open (a in progress, b blocked, c ready) · d closed` + ` · overdue: n` tylko gdy n>0.
6. Wiersz `Jobs`: `Jobs: none` gdy pusto; trwające (`running`) najpierw jako `id RUNNING hh:mm:ss [· p %] [· label] [· progress: <clip 80>]`; zakończone: ostatnie 5 (`id OK`, `id EXIT <code> (<hh:mm:ss>Z)`, `id STOPPED`, `id LOST`, nieznany stan → wielkimi literami); nadwyżka `… +n`.
7. Wiersz `Agents`: `Agents: none`; inaczej `Agents: k working — <numer> <typ> <model> <czas> <koszt> USD · … · m finished` (gdy brak pracujących separator ` · `); koszt z dwoma miejscami, brak → `0.00`; brak typu/modelu → `-`.
8. Czas trwania `hh:mm:ss` z `since`/`started_at` ISO (także bez `Z`, ze spacją); niepoprawny czas → `--:--:--`; wartość ujemna → `00:00:00`.
9. Wiersz `Results: <katalog> (files: n, reports: n, overflow: n)`; `Recent (n):` i wiersze dziennika.
10. Wiersz ostrzeżeń pomijany, gdy brak; same `sections=["warnings"]` bez ostrzeżeń → tekst `Warnings: none` (markdown: `### Warnings\n- none`).
11. `verbosity=quiet` → jeden wiersz `OK tasks o/d · jobs r · agents w · denied n · errors n`; `verbose` dopisuje `Counters: calls, ok, errors, denied, limits, exits, masked, truncated`.
12. `format=compact` → wiersz quiet + sekcja `Recent` tylko gdy wybrana; `format=markdown` → bloki `### …` oddzielone pustym wierszem; `format=json` → cały obiekt danych.
13. Renderery tolerują obiekt rzadki (brak pól → zera, puste listy); wartości nieliczbowe i bool liczone jako 0.
14. Etag = skrót odcisku: wybrane sekcje bez `generated_at`, liczniki tylko `error, denied, limit, exited, stopped, masked, truncated, partial`, `running`, a `last_events` bez własnych wierszy `Status` (`^\d\d:\d\d:\d\dZ .{10} Status\s`); `unchanged_since` zgodny → tekst `= <etag>` i `unchanged: true` bez odnośników; wartość `none` wymusza pełny wynik; własne wywołania nie zmieniają etagu; zmiana sekcji niewybranej nie zmienia etagu.
15. `fields`: filtruje dane; `activity` jest aliasem `last_events`; `results` dodaje `results_dir`; nieznane pole → `invalid_argument`; tekst ma postać `pole=<json>`.
16. Dane zawsze zawierają klucze bazowe `schema_version, generated_at, session, account, server, counters, running`; klucze sekcji tylko dla wybranych.
17. Napisy obiektu są maskowane (`[MASKED]`) i przycięte do 200 znaków; nie niosą treści zadań.
18. Liczniki: scan `activity.jsonl` zlicza `calls` dla zdarzeń bez `running`, statusy `ok, unchanged, error, denied, limit, exited, stopped`, `masked` (detail `zamaskowano…`), `truncated`; `running` to otwarte wywołania bez zdarzenia końca (najwyżej 200), zamykane po `corr`/`ref`; uszkodzony/niepełny ostatni wiersz pomijany; plik, który zmalał albo zniknął, liczony od nowa; ponad 20 MB → `partial` i ostrzeżenie `counters from the last 20 MB of the log`.
19. Ostrzeżenia: `results truncated: n`, `tasks overdue: n`, `background jobs lost: n`, `counters from the last 20 MB of the log`.
20. Zadania (liczniki `total, open, pending, in_progress, blocked, ready, done, cancelled, overdue`) z pliku `<TASKS_DIR>/<sesja>.json`; brak/nieczytelny plik → zera; `ready` = pending bez otwartych blokad; `overdue` = otwarte z `due` < teraz.
21. `last_events` to ostatnie wiersze `activity.md` (ogon 64 KB; pierwszy wiersz ucięty pomijany; bez `  > …` i bez oznaczenia `Danaco Agent [`).
22. Wyłączenie `STATUS_ENABLED=0` → `disabled`.
23. Odnośniki: `session.json`, `tasks.md`, `activity.md` jako `file://` tylko gdy pliki istnieją; brak odnośników w odpowiedzi `unchanged`.
24. `digest`: `dashboard: tasks n, jobs n, agents n`; cel `pulpit` albo lista sekcji.

### Report — argumenty

25. Brak `action` → `invalid_argument` „Field action accepts only the values: add, show, render, stats, config; received "".”; nieznana → komunikat z pełną listą 7 akcji.
26. `scope` poza `session, today, all` → `invalid_argument`; brak → `session`.
27. `statuses`, `tools`, `limit` poza `action=activity` → „Argument error: <pole> applies to action=activity.”; `export_format` poza `export` → „Argument error: export_format applies to action=export.”
28. `cursor` dla akcji innych niż `render`/`activity` → „Field cursor applies only to action=render.”; kursor z `activity` użyty w `render` → „Cursor comes from action=activity.”; kursor z `render` użyty w `activity` → „Cursor comes from a report action other than activity.”; kursor nieznany/wygasły/zła postać → `cursor_expired`.
29. `since` niepoprawne → „Field since must have the form YYYY-MM-DD or YYYY-MM-DDTHH:MM[:SS]Z.”; `scope=today` → granica = max(since, dzisiejsza północ UTC); `session`/`all` bez `since` → bez granicy.
30. `items` dla `add`: niepusta lista ≤50 obiektów tylko z polami `kind, text, ref`; `kind` ∈ `done, problem, decision, next`; `text` niepusty po przycięciu, ≤500; `ref` napis ≤200; białe znaki w `text` zwijane; `text` i `ref` maskowane; pusty `ref` pomijany.
31. `title` 1–120, `summary` 1–600 (puste → bez zmiany); za długie → `invalid_argument`.
32. `statuses`: lista napisów ≤8, każdy ze zbioru `ok, unchanged, error, denied, limit, running, exited, stopped` (po `lower/strip`), bez powtórzeń; nieznany → komunikat z listą dozwolonych.
33. `tools`: lista niepustych napisów ≤30; klucz porównania = małe litery, bez `danaco_` i `_` (`Read` = `read` = `danaco_read`).
34. `limit`: 1–500 (napis z cyframi przyjmowany), domyślnie 50; `0`, `501`, `"x"` → błąd.
35. `export_format` poza `md, html, json` → błąd z listą; brak → zmienna `REPORT_EXPORT_FORMAT` (nieznana wartość zmiennej → `md`).

### Report — akcje

36. `add`: dopisuje wpisy do `reports/items.jsonl` (JSONL z `ts`), zapisuje `meta.json` (tylko podane `title`/`summary`, scalane z istniejącym); wynik `{added, total}`, tekst `OK n`, digest `Added n report entry/entries`; wymaga zgody `write`.
37. `show`: wpisy ręczne sesji zakresu od `start`, posortowane po `ts`, pogrupowane wg rodzaju (`Done/Problems/Decisions/Next`, pozycje z wcięciem dwu spacji), poprzedzone tytułem i streszczeniem; pusto → `0`; uszkodzone wiersze JSONL pomijane.
38. `render`: raport z sekcji `done` (wpisy + `Task <id>: <temat>[ — done_summary]` + `narzędzie ×n: cele(,+k)` dla zdarzeń write/exec/net ok), `problem` (wpisy + `narzędzie cel: digest (×n)` dla statusów error/denied/limit/exited + `Task <id> blocked: <temat> (waiting for …)` + noty o pominiętych sesjach), `decision`, `next` (wpisy + `In progress <id>: …` wg priorytetu + `Ready <id>: …` dla gotowych); puste sekcje pomijane; każda sekcja ≤ `REPORT_MAX_LINES` pozycji z `… +n`; wiersze maskowane; `sources = {events, tasks, items}`; `title`/`summary` z meta.
39. `render` tekst: tytuł, streszczenie, nagłówki sekcji i pozycje z wcięciem; pusto → `0`. Markdown: `# <tytuł|Session report>`, `## <sekcja>` z `- …`, stopka `Generated <ISO>; events n, tasks n, entries n.`
40. `render` przy `scope=session` i `REPORT_AUTOSAVE=1` zapisuje `reports/report.md` (atomowo, z oznaczeniem w pierwszym wierszu `<!-- MARK -->` i stopką `Saved by MARK.`, idempotentnie) i ustawia `report_file`; nieudany zapis → wiersz `warn: report was not written: <powód>` bez `report_file`; kopia do katalogu `COPY_DIR` albo `$DANACO_SESSION` (`report.md`) tylko gdy katalog istnieje i nazwa nie wskazuje innej sesji; nieudana kopia → `warn: report copy was not written (<ścieżka>): <powód>`; zapis wymaga zgody `write`.
41. `render` z pozycjami ponad limit: `next_cursor` na migawkę par `[rodzaj, wiersz]`; kolejne strony (`cursor`) mają wielkość `REPORT_MAX_LINES`, grupują pozycje w sekcje, zwracają `total`; brak nadwyżki → brak `next_cursor`.
42. Zdarzenia zakresu: z `activity.jsonl` sesji (`session` → bieżąca; `today`/`all` → wszystkie katalogi korzenia wyników, przy błędzie listowania bieżąca), filtrowane `ts >= start`, sortowane po `(ts, seq)`.
43. Zadania zakresu: pliki `<TASKS_DIR>/<sesja>.json` istniejące; nieczytelny albo z niepoprawnym JSON → pominięty z wierszem `Skipped tasks of sessions: <sesja> (<powód>)` w sekcji problemów i w `notes` statystyk; wybierane `updated_at >= start`.
44. `stats`: `events, by_status, by_tool` (10 najczęstszych), `errors` (error+limit), `denied`, `exited`, `stopped`, `unchanged`, `elapsed_ms`, `tasks` (liczniki statusów), `items` (tylko niezerowe), `first`/`last` gdy są zdarzenia; tekst `events=n errors=n …` (tylko niezerowe), wiersz `tools a=n b=n`, wiersz `tasks pending=n …`; pusto → `0`; noty dopisywane po tekście.
45. `config`: wiersze `name\tvalue\tsource` — znane zmienne z domyślną (`source=default`) albo z środowiska (`env`, wartość maskowana z nazwą), plus dodatkowe `DANACO_TOOLS_*`/`DANACO_CODE_CLI_TOOLS_*` ze środowiska; inne zmienne pomijane.
46. `activity`: zdarzenia po filtrach, ostatnie `limit` w kolejności czasu, wiersze `format_row` zamaskowane; nagłówek `activity: k of m events` gdy k<m; pusto → `0`; starsze zdarzenia na migawce (`next_cursor`), strony po `limit` od najnowszych, zwracane w kolejności czasu; dane `{events, total, returned}` z polami JSONL maskowanymi.
47. `export`: zapis `reports/report.<fmt>` atomowo (nadpisuje); `md` = markdown z oznaczeniem + kopia do `$DANACO_SESSION`; `html` = jeden plik bez skryptów i zasobów zewnętrznych, każda treść przez mask+escape, sekcje zawsze (`None.`), tabela zadań (`Number, Status, Subject, Progress, Due`; postęp `100%`, `in progress`, `—`, `0%`), `<pre>` z ostatnimi 50 zdarzeniami, stopka z sesją; `json` = koperta `{ok:true, …raport, generated_at, session}`; błąd zapisu → `internal` „Report export was not written: …”; tekst `OK export <ścieżka> (n B)`; wymaga zgody `write`.
48. `format_row`: `hh:mm:ssZ <STAN:<10> <narzędzie:<13> <cel> — <digest>[ [czas]]`, `EXIT n` dla exited; etykiety stanów `OK, UNCHANGED, ERROR, DENIED, LIMIT, RUNNING, EXIT, STOPPED`, ` […]` dla running, ≤200 znaków, wiersze `  > detail`.
49. `odmowa zgody` (`deny`/`ask`) dla akcji zapisujących → `permission`.
50. Wyłączenie `REPORT_ENABLED=0` → `disabled`.
51. `unchanged_since` zgodny z etagiem tekstu (`show`, `render`, `stats`, `activity`) → `= <etag>`.
52. Odnośnik `file://` do `reports/report.md` przy `add`, `show`, `render` gdy plik istnieje; `export` zwraca odnośnik do pliku eksportu.

## Decyzje portu i różnice względem pierwowzoru

- Sekcje `jobs` i `agents` pulpitu pierwowzór czyta przez czytniki programów shell i agents (`ProgramInfo.readers`); w porcie
  źródłem są pliki `JOBS_FILE` (`jobs.json`) i `AGENTS_FILE` (`agents.json`) w katalogu sesji — podsystemy shell i agents mają
  zapisywać tam listy obiektów o polach pierwowzoru (`id, state, since, label, exit_code, progress_pct, last_progress` oraz
  `number, state, type, model, started_at, cost_usd`). Brak pliku daje pustą sekcję.
- Ostrzeżenie `guard_source=fallback` (źródło polityki ścieżek rdzenia) nie ma odpowiednika w porcie i nie jest emitowane.
- Zasoby `danaco://session/*`, podgląd operatora `preview.emit`, zapis `session.json` i dziennik własnych wywołań prowadzi
  rdzeń pierwowzoru; w porcie odnośniki są wyłącznie `file://` (pole `links` w danych), a widok ViewModel zastępuje podgląd.
- Pola wspólne rdzenia pierwowzoru obsługiwane w porcie: `verbosity`, `format`, `unchanged_since`, `fields` (Status),
  `cursor` (Report). Pole `save_to` i `budget_tokens` nie są przeniesione (należą do rdzenia dostarczania wyniku).
- Komunikaty błędów, opisy narzędzi, treść raportu i pulpitu, etykiety sekcji i stanów oraz pole `digest` są po angielsku
  (wierne tłumaczenie treści pierwowzoru); znacznik maskowania to `[MASKED]`. Układ wierszy, kolejność pól i liczby są jak
  w pierwowzorze. Licznik `masked` nadal rozpoznaje wiersz szczegółów dziennika zaczynający się od `zamaskowano`, bo taki
  zapis ma `activity.jsonl` pierwowzoru.
- Środowisko pochodzi wyłącznie z `context.env`: ustawienia przez `readGroup(TOOLS_SESSION, context.env)`, a zmienne
  `DANACO_SESSION`, `DANACO_ACCOUNT`, `TMPDIR` (dalej `TEMP`, `TMP`, `/tmp`) i `HOME` z tego samego obiektu. Kod podsystemu
  nie czyta środowiska procesu; testy podają zmienne jawnie w kontekście.
- Zmienne `TASKS_DIR`, `RESULTS_DIR` i `COPY_DIR` należą do grupy `TOOLS_SESSION`; pierwowzór czyta katalog zadań ze
  zmiennej programu tasks, a kopię raportu zapisuje wyłącznie do `$DANACO_SESSION` (`COPY_DIR` bez wartości daje to samo).
- Zgoda `write` jest wymagana dla `add`, `export` oraz `render` z zapisem `report.md`; decyzja `ask` bez rozstrzygnięcia
  jest traktowana jak odmowa (`permission`).
- Pliki eksportu i kopii są zapisywane atomowo (`<plik>.<hex>.tmp` + `rename`) z trybem 0660 pomniejszonym o umask.

## Testy

`tests/tools/session/*.test.ts` (63 testy): `guard`, `activity`, `taskfiles`, `snapshots`, `status` (renderery, odcisk,
narzędzie), `report-build` (wpisy, sekcje, statystyki, konfiguracja, filtry activity, HTML), `report` (akcje narzędzia,
kursory, kopie, eksport, uprawnienia, przełączniki). Uruchomienie: `bun test tests/tools/session`.
