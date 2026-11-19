<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Podsystem narzędzi `tasks` (TaskCreate, TaskGet, TaskList, TaskUpdate)

Port programu `danaco_tasks` (pliki `store.py`, `views.py`, `tools.py`, `program.py`) do narzędzi wbudowanych Danaco Code.
Kod: `/danaco-nexus/danaco-projects/danaco-code/src/tools/tasks/`, testy: `/danaco-nexus/danaco-projects/danaco-code/tests/tools/tasks/`.

## Układ modułów

| Moduł | Odpowiedzialność | Pierwowzór |
|---|---|---|
| `settings.ts` | grupa zmiennych `TOOLS_TASKS` (wszystkie limity, przełączniki, katalogi) | `SETTING_DEFAULTS`, stałe `store.py`, `views.py`, `tools.py` |
| `validation.ts` | walidacja pól zadania, list identyfikatorów, tagów, terminu, postępu; normalizacja wsadu | `clean_*`, `normalize` |
| `graph.ts` | cykle zależności, mapa `blocks`, gotowość zadania, widok publiczny zadania, czas ISO | `find_cycle`, `blocks_map`, `is_ready`, `public`, `iso` |
| `store.ts` | magazyn JSON sesji: odczyt, zapis atomowy, blokada pliku, sekcja krytyczna, haki | `TaskStore` |
| `mutations.ts` | czyste mutacje stanu: tworzenie wsadu, zmiana pól, tagów, metadanych, zależności, usuwanie, kontrola cykli | `TaskStore._create`, `_update`, `_apply*` |
| `mirror.ts` | kopia zadań w układzie katalogu zadań Code CLI (`<numer>.json`, `.lock`, `.highwatermark`) | `NativeMirror` |
| `filters.ts` | czas, filtrowanie, sortowanie, grupowanie, dane summary, drzewo, oś czasu, pasek postępu | `views.py` (część danych) |
| `render.ts` | tekst widoków list/summary/board/tree/timeline (zwarty i Markdown), karta zadania, plik `tasks.md` | `views.py` (część tekstowa) |
| `view-model.ts` | węzły ViewModel: tabela listy, drzewo, karty, oś czasu, panel potwierdzenia | nowe (wymóg Danaco Code) |
| `cursors.ts` | migawki stron listy i kursory `<token>.<pozycja>` | `cache.SnapshotStore` |
| `common.ts` | pomocnicze argumenty (liczba, przełącznik, wybór), identyfikatory, fabryka magazynu, etag, ostrzeżenia | `tools.py` (pomocnicze) |
| `board.ts` | zapis tablicy `tasks.md` do katalogu sesji i kopii w `$DANACO_SESSION` | `write_board` |
| `create.ts`, `get.ts`, `list.ts`, `update.ts` | definicje narzędzi | `task_create`, `task_get`, `task_list`, `task_update` |
| `index.ts` | `TASKS_TOOLS`, `registerTasks(registry)` | `tool_definitions` |

## Narzędzia

| Narzędzie | Parametry (typ, domyślna) | Wynik |
|---|---|---|
| `TaskCreate` | `subject` (string, wymagany bez `tasks`), `description` (string), `activeForm` (string), `status` (enum pending/in_progress/completed/blocked/cancelled, pending), `priority` (enum low/normal/high/urgent, normal), `tags` (string[]), `blockedBy` (string[]), `blocks` (string[]), `owner` (string), `metadata` (object), `ref` (string), `tasks` (object[], do 200), `dedupe` (boolean, z `DANACO_TOOLS_TASKS_DEDUPE`), `done_when` (string), `due` (string), `estimate_min` (integer), `parent_id` (string), `progress` (integer 0–100) | tekst `OK <numery>` (`dup=<n>` przy duplikatach, powyżej 10 numerów sama liczba) + wiersze `warn:`; dane `{created, rev, task|tasks, refs?, duplicates?}` |
| `TaskGet` | `taskId` (string, wymagany), `ids` (string[]), `history` (enum none/last/full, last), `since_rev` (integer, 0), `with_blockers` (boolean, false), `description_max_chars` (integer, 0), `unchanged_since` (string), `format` (enum text/compact/markdown/json) | karta zadania (wiersze tabulatorowe) albo Markdown; dane: jedno zadanie → pola zadania + `task` (kształt wbudowany `{id, subject, description, status, blocks, blockedBy}`) + `etag`; wiele → `{tasks, etag}` |
| `TaskList` | `status` (enum statusów + open/all, all), `owner` (string), `tag` (string), `view` (enum list/summary/board/tree/timeline, list), `ready` (boolean), `include_done` (boolean), `sort` (enum priority/updated/created/id, id), `order` (enum asc/desc, asc), `group_by` (enum status/owner/tag/priority), `search` (string), `overdue` (boolean), `changed_since` (integer), `limit` (integer 0–10000, 0), `offset` (integer, 0), `parent_id` (string), `cursor` (string), `format` (enum text/compact/markdown/json), `unchanged_since` (string) | wiersze zadań albo liczniki; dane `{total, returned, rev, tasks|counts…|groups, hidden_done?, next_cursor?, etag}` |
| `TaskUpdate` | `taskId` (string, wymagany), `ids` (string[]), `status` (enum statusów + deleted), `subject`, `description`, `activeForm`, `priority`, `owner`, `metadata`, `tags`, `add_tags`, `remove_tags`, `addBlockedBy`, `removeBlockedBy`, `addBlocks`, `removeBlocks`, `comment`, `done_summary`, `expect_rev` (integer), `done_when`, `due`, `estimate_min`, `parent_id`, `progress` | tekst `OK <id> r<rev>` / `OK <id> deleted` / `OK <n>` + `unblocked: …` + `warn:`; dane `{success, taskId, updatedFields, statusChange?, updated, deleted, unblocked?, rev}` |

Pole wykonawcy nosi nazwę `owner` wyłącznie ze względu na zgodność nazw pól z narzędziami wbudowanymi (jak w pierwowzorze).

## Zmienne grupy `TOOLS_TASKS` (zmienna główna `DANACO_CODE_CLI_TOOLS_TASKS`)

| Zmienna | Domyślna | Znaczenie |
|---|---|---|
| `DANACO_TOOLS_TASKS_MAX` | 500 | limit zadań sesji (kod `limit`) |
| `DANACO_TOOLS_TASKS_HISTORY_KEEP` | 50 | liczba zachowywanych wpisów historii zadania |
| `DANACO_TOOLS_TASKS_LIST_DONE_DAYS` | 7 | zamknięte starsze niż tyle dni są ukrywane w liście |
| `DANACO_TOOLS_TASKS_LIST_FORMAT` | compact | domyślny format listy (text, compact, markdown) |
| `DANACO_TOOLS_TASKS_AUTO_UNBLOCK` | true | wiersz `unblocked:` i pole `unblocked` w wyniku TaskUpdate |
| `DANACO_TOOLS_TASKS_BOARD_SYNC` | true | zapis tablicy `tasks.md` |
| `DANACO_TOOLS_TASKS_DEDUPE` | false | domyślna wartość `dedupe` w TaskCreate |
| `DANACO_TOOLS_TASKS_NATIVE_SYNC` | true | kopia zadań w układzie Code CLI |
| `DANACO_TOOLS_TASKS_PROGRESS_BAR` | true | pasek postępu w widokach i tablicy |
| `DANACO_TOOLS_TASKS_DIR` | (brak) | katalog pliku stanu; brak → `<katalog sesji>/tasks` |
| `DANACO_TOOLS_TASKS_NATIVE_DIR` | (brak) | katalog kopii Code CLI; brak → `$DANACO_CONFIG_DIR/tasks` (zmienna ze środowiska kontekstu), a bez niej kopia wyłączona |
| `DANACO_TOOLS_TASKS_CURSOR_PAGE` | 50 | rozmiar strony kursora, gdy `limit` = 0 |
| `DANACO_TOOLS_TASKS_CURSOR_TTL_S` | 300 | czas życia migawki kursora |
| `DANACO_TOOLS_TASKS_CURSOR_MAX` | 32 | liczba przechowywanych migawek |
| `DANACO_TOOLS_TASKS_ETAG_LEN` | 12 | długość etagu (4–64) |
| `DANACO_TOOLS_TASKS_SUBJECT_MAX` | 300 | długość tematu |
| `DANACO_TOOLS_TASKS_DESCRIPTION_MAX` | 20000 | długość opisu |
| `DANACO_TOOLS_TASKS_SHORT_MAX` | 400 | długość activeForm, done_when, comment, ref (przed wzorcem) |
| `DANACO_TOOLS_TASKS_TAGS_MAX` | 20 | liczba tagów |
| `DANACO_TOOLS_TASKS_TAG_MAX` | 40 | długość tagu |
| `DANACO_TOOLS_TASKS_ID_DIGITS_MAX` | 9 | liczba cyfr numeru zadania |
| `DANACO_TOOLS_TASKS_REF_MAX` | 31 | długość ref |
| `DANACO_TOOLS_TASKS_DUE_MAX` | 40 | długość pola due przed sprawdzeniem wzorca |
| `DANACO_TOOLS_TASKS_METADATA_MAX_CHARS` | 8192 | długość metadata po serializacji |
| `DANACO_TOOLS_TASKS_ASSIGNEE_MAX` | 80 | długość pola owner |
| `DANACO_TOOLS_TASKS_DONE_SUMMARY_MAX` | 300 | długość done_summary |
| `DANACO_TOOLS_TASKS_ESTIMATE_MAX` | 100000 | górna granica estimate_min |
| `DANACO_TOOLS_TASKS_PROGRESS_MAX` | 100 | górna granica progress |
| `DANACO_TOOLS_TASKS_BATCH_MAX` | 200 | liczba zadań we wsadzie |
| `DANACO_TOOLS_TASKS_LIST_LIMIT_MAX` | 10000 | górna granica limit |
| `DANACO_TOOLS_TASKS_LIST_OFFSET_MAX` | 1000000 | górna granica offset |
| `DANACO_TOOLS_TASKS_REV_MAX` | 1000000000 | górna granica since_rev, changed_since, expect_rev |
| `DANACO_TOOLS_TASKS_WARN_CLIP` | 190 | długość wiersza `warn:` |
| `DANACO_TOOLS_TASKS_PROGRESS_BAR_WIDTH` | 10 | szerokość paska postępu |
| `DANACO_TOOLS_TASKS_SHOWN_IDS_MAX` | 10 | powyżej tej liczby `OK` pokazuje liczbę zamiast numerów |
| `DANACO_TOOLS_TASKS_SESSION_NAME_MAX` | 80 | długość bezpiecznej nazwy sesji w nazwie pliku |
| `DANACO_TOOLS_TASKS_LOCK_TIMEOUT_MS` | 5000 | czas oczekiwania na blokadę pliku stanu |
| `DANACO_TOOLS_TASKS_LOCK_STALE_MS` | 30000 | wiek pliku blokady uznawany za porzucony |
| `DANACO_TOOLS_TASKS_LOCK_RETRY_MS` | 20 | odstęp między próbami zajęcia blokady |

## Zachowania i przypadki brzegowe (numerowane)

### Walidacja pól (`validation.ts`)

1. Pola o wartości `null` są pomijane; nieznany klucz zadania to `invalid_argument` z listą dozwolonych pól.
2. `subject` jest wymagany przy tworzeniu (brak, `null`, pusty napis po przycięciu → `invalid_argument`); tekst dłuższy niż limit → `invalid_argument` z podaną długością; wartość niebędąca napisem → `invalid_argument`.
3. `status` przy tworzeniu przyjmuje pięć statusów, przy zmianie dodatkowo `deleted`; inna wartość → `invalid_argument`.
4. `priority` spoza low/normal/high/urgent → `invalid_argument`.
5. `owner` przyjmuje napis albo liczbę całkowitą (numer agenta, zapisywany jako napis); `true`/`false` → `invalid_argument`; pusty napis przy zmianie usuwa przypisanie.
6. `tags`, `add_tags`, `remove_tags`: lista napisów; tag po przycięciu musi pasować do `^[\w.:/#+@-]{1,40}$`; duplikaty są scalane; powyżej 20 tagów → `invalid_argument`.
7. Listy identyfikatorów (`blockedBy`, `blocks`, `add*`, `remove*`, `ids`): element to napis albo liczba całkowita; `#12` → `12`; duplikaty pomijane; przy tworzeniu dozwolony także `ref` (`^[A-Za-z][A-Za-z0-9_.-]{0,30}$`); `true`, `null`, ułamek, napis spoza wzorca albo sama lista niebędąca tablicą → `invalid_argument`.
8. `metadata` musi być obiektem; serializacja dłuższa niż 8192 znaki → `invalid_argument`.
9. `due`: pusty dozwolony, inaczej `RRRR-MM-DD` albo `RRRR-MM-DD[T ]GG:MM[:SS][Z]`.
10. `estimate_min`: liczba całkowita 0–100000; `true` i ułamki odrzucone.
11. `progress`: liczba całkowita 0–100; napis z samymi cyframi jest przyjmowany; `true`, ułamek, `x`, 101, -1 → `invalid_argument`.
12. `parent_id`: numer zadania albo (przy tworzeniu) `ref`; inny napis oraz wartość niebędąca napisem ani liczbą całkowitą → `invalid_argument`.
13. `ref` musi zaczynać się literą; wartości `ref` we wsadzie muszą być unikalne.
14. `comment`, `activeForm`, `done_when` do 400 znaków; `done_summary` do 300; `description` do 20000.

### Magazyn (`store.ts`)

15. Brak pliku stanu daje stan świeży `{version: 1, rev: 0, next_id: 1, tasks: {}, native: {}}`.
16. Plik z niepoprawnym JSON: odczyt (snapshot, get, list) → `invalid_argument` z podpowiedzią, plik nienaruszony; zmiana (create/update) odkłada plik na bok jako `<plik>.corrupt-<sekundy zegara>` i zgłasza `invalid_argument`; kolejne wywołanie zaczyna od stanu pustego.
17. Nieudane odłożenie pliku → kod `permission` (EACCES/EPERM) albo `not_found` z powodem systemowym.
18. Plik nieczytelny (błąd I/O inny niż brak pliku) → `permission` lub `not_found` z komunikatem o nieczytelnym pliku; plik nie jest zmieniany ani resetowany.
19. Plik o złej strukturze (nie obiekt albo `tasks` nie jest obiektem) → `invalid_argument`; brakujące klucze stanu są uzupełniane świeżymi wartościami.
20. Zapis jest atomowy: plik tymczasowy w tym samym katalogu, potem `rename`; błąd zapisu nie zostawia pliku `.tmp` ani częściowego stanu.
21. Zmiana odbywa się pod blokadą pliku `<plik>.lock` na świeżo wczytanym stanie; równoległe wywołania (również z osobnych instancji magazynu) dają kolejne numery bez luk i duplikatów.
22. Numery zadań są kolejne i nigdy nieużywane ponownie (usunięcie nie zwalnia numeru); przy kopii Code CLI `next_id` ≥ `floor()+1`.
23. Rewizja magazynu `rev` rośnie o 1 przy każdym zapisie; zadania zmienione w zapisie dostają `grev = rev`.
24. Tworzenie: wsad niepusty; limit `MAX` liczony dla istniejących + nowych → `limit` z podpowiedzią; wsad jest atomowy (błąd dowolnego elementu → nic nie powstaje, `next_id` bez zmian).
25. `dedupe`: temat znormalizowany (bez wielkości liter, zbite odstępy) równy tematowi otwartego zadania daje duplikat `{id, ref?}` zamiast nowego zadania; `ref` duplikatu mapuje się na istniejący numer; zamknięte zadania nie są duplikatami.
26. Nowe zadanie: `status` pending, `priority` normal, `tags` [], `blockedBy` [], `rev` 1, `created_at = updated_at = iso(now)`, historia `[{rev: 1, ts, event: "created"}]`; pola opcjonalne niepuste trafiają do rekordu; status completed/cancelled ustawia `closed_at`.
27. `blockedBy`, `blocks`, `parent_id` nowych zadań wskazują `ref` z wsadu (także wprzód) albo istniejący numer; nieistniejące → `not_found` z listą brakujących; `blocks` dopisuje zadanie do `blockedBy` celu i loguje `{"blockedBy": ["+id"]}` w celu.
28. Po każdej zmianie wykrywany jest cykl `blockedBy` (`invalid_argument`, komunikat ze ścieżką cyklu i krokami „1 waits for 2”) i pętla `parent_id` (`invalid_argument` ze ścieżką); stan po błędzie pozostaje bez zmian.
29. `get(ids, history)`: brakujące numery → `not_found` „No such tasks: 5, 6.”; `history` 0 bez pola, N ostatnich, `null` cała; widok publiczny ma wyliczone `blocks` i nie ma `grev` (chyba że `keepRevision`).
30. Zmiana: pusta lista numerów → `invalid_argument`; brakujące numery → `not_found`; `expect_rev` różne od rewizji pierwszego zadania → `stale` „Task 1 has revision 1, expected 5.”; przy wielu zadaniach `subject`/`description` → `invalid_argument`, `expect_rev` → `invalid_argument`.
31. Zmiana skalarów: różnica względem wartości bieżącej trafia do `diff[k] = [old, new]`; pusty napis albo `null` usuwa pole; brak zmiany nie podnosi rewizji zadania ani magazynu (`fields` = []).
32. Zmiana statusu zwraca `statusChange {from, to}`; completed/cancelled ustawia `closed_at`, powrót do statusu otwartego usuwa `closed_at`.
33. Tagi: `tags` zastępuje, potem `remove_tags`, potem `add_tags` (dodawanie po usuwaniu); limit 20 sprawdzany po scaleniu.
34. `metadata` scala się z istniejącym; `null` usuwa klucz; pusty wynik usuwa pole; wpis historii `{"metadata": [posortowane klucze zmiany]}`.
35. `addBlockedBy`/`addBlocks` wskazujące nieistniejące zadania → `not_found` „Field addBlockedBy points to missing tasks: 99.”; `remove*` nieistniejących jest dozwolone i nic nie zmienia.
36. Zadanie nie może czekać na siebie ani blokować siebie → `invalid_argument`.
37. `addBlocks`/`removeBlocks` zmieniają `blockedBy` zadań docelowych z wpisem historii po obu stronach (`blocks: ["+2"]` u źródła, `blockedBy: ["+1"]` u celu).
38. `parent_id` przy zmianie: nieistniejący → `not_found`; pusty usuwa; zmiana logowana `[old, new]`.
39. `status: deleted` usuwa zadanie, zdejmuje je z `blockedBy` innych (wpis `{"blockedBy": ["-id"]}` z komentarzem „task <id> deleted”) i z `parent_id` dzieci.
40. `unblocked`: zadania pending/blocked czekające na zadania zakończone, anulowane albo usunięte w tej zmianie, które nie mają już otwartych blokad (posortowane numerycznie).
41. Historia jest przycinana do `HISTORY_KEEP` ostatnich wpisów; wpis ma `rev`, `ts`, `changes` i opcjonalnie `comment`; sam `comment` bez zmian też tworzy wpis.
42. Hak po zapisie (`onChange`) dostaje pełny stan i zwraca ostrzeżenia; błąd haka nie cofa zapisu i trafia do ostrzeżeń.

### Kopia Code CLI (`mirror.ts`)

43. Plik `<numer>.json`: `id`, `subject`, `description`, `activeForm?`, `status` (blocked → pending), `blocks`, `blockedBy`, `owner?`, `metadata?` (z `progress` i `danacoStatus: blocked`); zadania anulowane nie mają pliku.
44. Plik o cudzej treści (skrót inny niż zapamiętany) nie jest nadpisywany; ostrzeżenie tylko dla zadań zmienionych w tej zmianie.
45. `floor()` = max(`.highwatermark`, numery plików); nowe numery przeskakują zajęte; `.lock` i `.highwatermark` są utrzymywane.
46. Katalog niezapisywalny daje ostrzeżenie, nie błąd narzędzia.
47. Kopia jest wyłączona przy `NATIVE_SYNC=0`, braku katalogu bazowego (`NATIVE_DIR`, a bez niego `$DANACO_CONFIG_DIR/tasks`) albo braku identyfikatora sesji w kontekście.

### Filtry i widoki (`filters.ts`, `render.ts`)

48. Filtr `status`: wartość statusu, `open` (pending, in_progress, blocked) albo `all`; `owner` porównuje napis; `tag` dokładny; `parent_id` dokładny; `changed_since` → `grev > n`; `ready` → pending bez otwartych blokad; `search` bez wielkości liter w temacie, opisie i tagach; `overdue` → otwarte z `due` wcześniejszym niż teraz (sama data upływa z końcem doby UTC).
49. Zamknięte starsze niż `LIST_DONE_DAYS` są ukryte (licznik `hidden_done`, wiersz `hint:`) tylko gdy `include_done` fałszywe i brak jawnego filtra statusu; `done_days ≤ 0` nie ukrywa.
50. Sortowanie: `priority` (urgent, high, normal, low), `updated`, `created`, `id`; remis rozstrzyga numer; `order=desc` odwraca.
51. Grupowanie: `status` w kolejności tablicy (in_progress, pending, blocked, completed, cancelled); `tag` — zadanie w każdej grupie swoich tagów, bez tagów `-`; `owner`/`priority` — kolejność pierwszego wystąpienia.
52. Wiersz listy: `id<TAB>status<TAB>priority<TAB>temat` + `<TAB>` pary `owner=… wait=… due=… tags=…` (tylko niepuste); wartość ze spacją, `=`, `"` w cudzysłowie; pasek ` [████░░░░░░] 40 %` na końcu przy `PROGRESS_BAR`.
53. Pusta lista/board/tree/summary/timeline → `0` (tekst) albo `No tasks.` (Markdown).
54. `summary`: `total=… <status>=… progress=<pct>%`, wiersz `ready=…` (priorytetowo), wiersz `Progress: n tasks with progress, average m %` tylko z paskiem; `progress` = completed / (wszystkie − cancelled), zaokrąglenie; `progress_average` połówki w górę.
55. `board`: nagłówki `<status> <liczba>`, wiersze z wcięciem bez statusu i priorytetu, posortowane priorytetowo.
56. `tree`: kolejność drzewa `parent_id` (sieroty jako korzenie), wcięcie 2 spacje na głębokość.
57. `timeline`: grupy `overdue`, `today`, `this week` (do niedzieli włącznie, UTC), `later`, `no due`; nagłówek `== <grupa> (<n>) · <suma estimate_min> min ==` (suma pomijana dla 0); w grupie rosnąco wg `due`, potem kolejność wejściowa; `group_by` z `timeline` → `invalid_argument`.
58. Markdown: lista jako tabela `| id | status | priority | owner | subject | waiting on |`, board `## <status> (<n>)` + `- id. temat (owner)`, tree `- id. [status] temat` z wcięciem, summary `Tasks: n, progress p%` + tabela, timeline `## nagłówek` + `- id. [status] temat (due …)`.
59. Karta zadania: `id<TAB>status<TAB>priority<TAB>temat`, wiersz par `owner tags blockedBy blocks parent due estimate_min rev`, potem `activeForm=`, `done_when=`, `progress: n % [pasek]`, opis (ucięty do `description_max_chars` z `…`), `done_summary=`, wiersze `blocker <id> <status> <temat>[ · n %]`, wpisy historii `r<rev> <ts> <zmiany>[ — komentarz]`; Markdown: `## id. temat [status, priority]`.
60. Wpis historii: `event` albo pary `pole:old→new`; pola `blockedBy`, `blocks` (`+id`/`-id`) i `metadata` (klucze) są wypisywane jako lista po przecinku.
61. Postęp w karcie i sufiksie zadania blokującego tylko dla liczby całkowitej 0–100; inne wartości w pliku są ignorowane.
62. Pasek: `[` + pełne bloki `value div 10` + puste + `] n %`.

### Tablica `tasks.md` (`board.ts`)

63. Nagłówek `# Session tasks <sesja>`, `Updated: <iso> · revision <rev>`, wiersz `Counter: **open <pending+blocked> · in progress <n> · done <n>** · blocked <n> · cancelled <n> · progress <pct>%`; sekcje w kolejności tablicy z tytułami; brak zadań → `No tasks.`; plik kończy się jednym `\n`.
64. Wiersz: `- [x] **id** ~~temat~~` dla completed, `- [-]` dla cancelled bez przekreślenia, `- [ ]` dla pozostałych; notatki `owner …`, `priority …` (gdy ≠ normal), `due …`, `waiting on …`, `tags …`, done_summary, `Progress [pasek] n %`.
65. Tablica jest zapisywana po każdym zapisie magazynu do `<katalog sesji>/tasks.md` i do `$DANACO_SESSION/tasks.md`, gdy zmienna (ze środowiska kontekstu) wskazuje istniejący katalog z prawem zapisu i wejścia, którego nazwa nie kończy się ośmioma znakami szesnastkowymi innymi niż pierwsze osiem znaków identyfikatora sesji, a plik kopii nie pokrywa się z plikiem głównym; `BOARD_SYNC=0` wyłącza oba zapisy; nieudany zapis daje ostrzeżenie `warn: board tasks.md was not written…`, nie cofa zmiany.

### Narzędzia (`create.ts`, `get.ts`, `list.ts`, `update.ts`)

66. TaskCreate: `tasks` wyklucza pola trybu pojedynczego (`invalid_argument`); `tasks` niebędące niepustą listą → `invalid_argument`; brak `subject` i `tasks` → `invalid_argument` z podpowiedzią.
67. TaskCreate: `progress` w trybie pojedynczym i w elementach wsadu przechodzi przez walidator liczby (napis cyfrowy przyjęty).
68. TaskCreate: tekst `OK 1`, `OK 1,2,3`, `OK 12` (powyżej 10 numerów), `OK 1 dup=1`; dane: jedno zadanie → `task {id, subject}`, wiele → `tasks`; `refs`, `duplicates` tylko gdy niepuste; `dedupe` jawne ma pierwszeństwo przed zmienną.
69. TaskCreate i TaskUpdate wołają bramkę uprawnień (`sideEffects: write`); odmowa → `permission_denied`, pytanie → `permission_required`; narzędzia odczytu nie wołają bramki.
70. TaskGet: `taskId` wymagany (brak, `null`, pusty → `invalid_argument` z przykładem); `ids` dodaje zadania; brakujące → `not_found` „No such tasks: 9.”.
71. TaskGet: `history` none/last/full (domyślnie last); `since_rev > 0` zwraca wpisy o `rev` większym (nadrzędne nad `history`).
72. TaskGet: `with_blockers` dopisuje `blockers` `{id, status, subject, progress?}`; `description_max_chars` ucina opis; dane jednego zadania zawierają `task` w kształcie wbudowanym i nie zawierają `grev`.
73. TaskGet/TaskList: `etag` w danych; `unchanged_since` równe etagowi → tekst `= <etag>`, dane `{unchanged: true, etag}`.
74. TaskList: `view`, `sort`, `order`, `group_by` walidowane jako wybór; `tag`/`search` niebędące napisem → `invalid_argument`; `limit` 0–10000, `offset` 0–1000000, `changed_since` 0–10^9.
75. TaskList: stronicowanie `limit`/`offset` tylko w widokach list i timeline; gdy strona nie mieści reszty, powstaje migawka i `next_cursor`; `cursor` zwraca kolejną stronę (rozmiar `limit` albo `CURSOR_PAGE`); kursor nieznany, wygasły, z innej sesji albo o złej postaci → `cursor_expired`.
76. TaskList timeline ze stroną: stopka `…[+<pozostałe>L, cursor=<kursor>]`.
77. TaskList dane: `total`, `returned`, `rev`; `summary` → liczniki; `timeline` → `groups {name, count, estimate_min, tasks}`; inne → `tasks` (bez opisu i historii, tylko niepuste pola); `hidden_done` gdy > 0.
78. TaskList `format`: `markdown` daje tekst Markdown, `json` daje dane jako JSON; brak → `LIST_FORMAT`.
79. TaskUpdate: `taskId` wymagany; zmiany to pola `UPDATE_KEYS` niebędące `null`; `expect_rev` 0–10^9.
80. TaskUpdate tekst: `OK <id> r<rev>` (jedno zadanie), `OK <n>` (wiele), `OK <id> deleted`; wiersz `unblocked: 2` i pole `unblocked` tylko przy `AUTO_UNBLOCK`; ostrzeżenia `warn:` przycięte do 190 znaków.
81. TaskUpdate dane: `success`, `taskId`, `updatedFields` (pola pierwszego zadania), `statusChange` pierwszego zadania, `updated`, `deleted`, `rev`.
82. Błędy magazynu i narzędzi wracają jako `ToolError` z kodami `invalid_argument`, `not_found`, `stale`, `limit`, `permission`, `busy` (blokada pliku stanu zajęta dłużej niż `LOCK_TIMEOUT_MS`), `cursor_expired`, `permission_denied`, `permission_required`; wynik błędu nie zmienia stanu.
83. Katalog stanu: `DIR` → `<DIR>/<bezpieczna nazwa sesji>.json`; bez `DIR` → `<katalog sesji>/tasks/<sesja>.json`; nazwa sesji ograniczona do znaków `[A-Za-z0-9._-]` (inne → `_`), do 80 znaków, pusta → `no-session`; sesje są odizolowane.
84. Nieznane pole wejścia dowolnego narzędzia (`additionalProperties: false` w schemacie) → `invalid_argument` z nazwą pola, przed uruchomieniem narzędzia.
85. Widok ViewModel: TaskCreate/TaskUpdate → panel z listą par; TaskGet → karty; TaskList list → tabela ze stronicowaniem, tree → drzewo, board → karty wg statusu, summary → pary + postęp, timeline → oś czasu.

## Decyzje portu

- Komunikaty, nazwy grup osi czasu i tytuły tablicy są po angielsku (standard kodu Danaco Code); struktura tekstu (tabulatory, `OK`, `0`, `warn:`, `hint:`, `unblocked:`) bez zmian.
- Zasoby MCP (`danaco://task/{id}`, `danaco://tasks`), odnośniki `resource_link`, zdarzenia podglądu `preview.emit`, dziennik aktywności i pulpit sesji należą do rdzenia MCP i nie mają odpowiednika w kontrakcie `ToolDefinition`; widok ViewModel zastępuje podgląd operatora.
- Blokada pliku stanu używa pliku `.lock` tworzonego z flagą `wx` (brak `flock` w Bun); plik niesie czas zegara twórcy, a blokada starsza niż `LOCK_STALE_MS` albo o nieczytelnej treści jest usuwana; oczekiwanie dłuższe niż `LOCK_TIMEOUT_MS` daje kod `busy`.
- Pole `progress` w schemacie ma typ `integer | string`, bo pierwowzór przyjmuje napis z samymi cyframi, a rejestr Danaco Code waliduje schemat przed uruchomieniem narzędzia.
- Kursory żyją w pamięci procesu (jeden magazyn na zegar kontekstu), bez kopii na dysku; `cursor_expired` obejmuje kursor nieznany, wygasły, z innej sesji i o złej postaci.

## Środowisko

- Narzędzia nie czytają środowiska procesu. Jedynym źródłem zmiennych jest `ToolContext.env`; ustawienia grupy `TOOLS_TASKS` czyta `readTasksSettings(context.env)` przez `readGroup`, przy każdym wywołaniu narzędzia.
- Zmienne spoza grupy, czytane z `context.env`: `DANACO_SESSION` (katalog kopii tablicy `tasks.md`) i `DANACO_CONFIG_DIR` (katalog bazowy kopii Code CLI, gdy brak `DANACO_TOOLS_TASKS_NATIVE_DIR`).
- Identyfikator i katalog sesji pochodzą z `context.session` (odpowiednik identyfikatora sesji i katalogu wyników sesji pierwowzoru), czas z `context.clock`.
- Funkcje `writeBoard(ctx, settings, state)`, `makeStore(ctx, settings)` i `settingsFor(ctx)` biorą środowisko z kontekstu; `sessionCopyPath(primary, session, env)`, `writableSessionDir(env)` i `ownsSessionDir(session, env)` dostają je jako parametr.
