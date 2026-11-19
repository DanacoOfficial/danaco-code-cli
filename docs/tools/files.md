<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Podsystem `files` — inwentarz narzędzi i przypadków brzegowych pierwowzoru

Źródło: `/danaco-nexus/danaco-projects/danaco-code-mcp/files/danaco_files/{read_tools,write_tools,search,ops,state,events,program}.py`
oraz testy `files/tests/*.py`. Port: `src/tools/files/`, testy `tests/tools/files/`.

## Tabela narzędzi

| Narzędzie | Parametry (typ, domyślna) | Wynik |
|---|---|---|
| `Read` | `file_path` (string), `paths` (string[], brak; razem ≤ 20), `offset` (int, 1; 0 = 1), `limit` (int, 2000), `ranges` ([[od,do]], brak; ≤ 50), `tail` (int), `around` ({pattern, context 0–100 = 3}), `symbol` (string), `syntax` (outline\|symbols), `outline_first` (bool, false), `json_path` (string), `json_depth` (int 0–20), `diff_since` (sha-prefix \| last), `known` ({ścieżka: sha-prefix ≥ 6}), `header_only` (bool, false), `numbers` (bool, true), `max_chars` (int 200–10000, 10000), `max_columns` (int ≥ 20, 4000), `encoding` (string, wykrywane), `pages` (string, pierwsze 20), `pdf_mode` (text\|image, text), `unchanged_since` (etag) | wiersze `N\tTEKST` z etagiem w pierwszym wierszu, linie sterujące `…[+NL, offset=M]`, dane: path, kind, size, mtime, sha256, encoding, eol, byte_order_mark, lines, from, to, next_offset, truncated, pages, pages_read, mime, width, height, outline, files, files_read, overflow_file, hidden_by_policy, first, last, bytes, converted, around_hits |
| `SearchFile` | `pattern` (string, wymagany), `path` (string, cwd), `sort` (mtime\|name\|size, mtime), `order` (asc\|desc), `limit` (int ≥ 1, 1000), `offset` (int, 0), `type` (f\|d\|l, f), `max_depth` (int, 0), `newer_than`/`older_than` (string), `include_hidden` (bool, false), `respect_gitignore` (bool, false), `exclude` (string[] ≤ 50), `count_only` (bool), `group_by` (dir\|ext\|none), `group_depth` (int 1–20, 1), `columns` (string[] z path,size,mtime,mode,type,lines), `path_style` (absolute\|relative\|factored), `view` (list\|tree\|sizes), `exclude_preset` (string[] ≤ 8, vcs), `min_size`/`max_size` (string), `name_regex` (string ≤ 1000), `cursor`, `unchanged_since` | ścieżki posortowane, `…[+NL, cursor=ID.N]`; dane: total, scanned, hidden_by_policy, excluded_by_preset, truncated, entries |
| `SearchContent` | `pattern` (string ≤ 5000, wymagany), `path`, `paths` (≤ 200), `glob`, `type`, `output_mode` (content\|files_with_matches\|count, files_with_matches), `-A`/`-B`/`-C` (0–100), `-i`, `-n` (true), `multiline`, `head_limit` (int, 1000), `offset` (0), `fixed_strings`, `sort` (path\|mtime), `max_columns` (500), `max_count_per_file` (0), `files_without_match`, `adaptive`, `count_by` (file\|dir\|ext), `dedupe_lines`, `only_matching`, `trim`, `enclosing`, `replace`, `threads` (0), `max_filesize` (10M), `cursor`, `unchanged_since` | wiersze `plik:wiersz:tekst` / ścieżki / `plik:liczba`, `…[+NL, cursor=…]`; dane: files_searched, files_matched, matches_total, truncated, next_offset, hidden_by_policy, timed_out, matches |
| `Stat` | `paths` (string[] ≤ 200, wymagany), `columns` (string[] z exists,type,size,mtime,mode,account,symlink,sha256,lines,encoding,eol,protected; domyślnie type,size,mtime), `hash` (bool), `known` ({ścieżka: sha-prefix}), `unchanged_since` | wiersz `ścieżka\tkolumny…`, `ścieżka\tmissing`, `ścieżka\tprotected`, `ścieżka\t=`; dane: count, entries, hidden_by_policy |
| `Write` | `file_path` (wymagany), `content` xor `content_from`, `mode` (create\|overwrite\|append\|prepend, overwrite), `expect_sha256` (hex 8–64), `mkdir_parents` (false), `mode_octal` (string), `eol` (keep\|lf\|crlf), `skip_if_identical` (true), `diff` (none\|stat\|unified, stat; unified przy dry_run), `validate` (off\|warn\|reject, warn), `dry_run` (false), `encoding` (utf-8\|base64\|cp1250\|iso-8859-2), `backup` (false), `final_newline` (keep\|add\|strip) | potwierdzenie `OK <sha8> <N>B +A-R` / `OK = <sha8>` / `DRY …`, diff unified; dane: sha256, bytes, lines, added, removed, created, identical, dry_run |
| `Edit` | `file_path` (wymagany), `old_string`+`new_string`, `replace_all`, `occurrence` (≥ 1), `expected_count`, `regex`, `whitespace` (exact\|trailing\|indent\|normalize), `whole_word`, `in_lines` ([od,do]), `line_range` ([od,do]), `insert_after`/`insert_before`, `at_line`, `edits` (1–200 elementów), `apply` (sequential\|independent), `on_missing` (error\|skip), `undo` (8 hex), `expect_sha256`, `dry_run`, `diff`, `context_lines` (0–50), `validate`, `backup` | `OK <N>x <sha8> +A-R undo=<id>` / `DRY …` / `OK undo <sha8>`; dane: sha256, bytes, lines, added, removed, replacements, skipped, undo_id, dry_run, identical, undone |
| `NotebookEdit` | `file_path`, `action` (read\|replace\|insert\|delete\|move\|copy\|clear_outputs\|normalize\|export\|ops; wymagany), `cell_id`, `index`, `new_index`, `cell_type` (code\|markdown\|raw), `source`, `view` (full\|outline), `index_range`, `cell_ids`, `outputs` (none\|summary\|text\|full, summary), `find`, `source_max_chars` (2000), `ops` (1–200), `expect_sha256`, `export_format` (py\|md), `syntax_check` (false), `dry_run`, `backup`, `unchanged_since` | odczyt: `[N] typ id exec=K` + źródło z wcięciem + `out: …`; zmiana: `OK <akcja> <sha8>` / `OK <N>ops <sha8>`; dane: sha256, bytes, count, shown, changed_cells, items, dry_run, ids_assigned, ids_missing |

## Zmienne grupy TOOLS_FILES (`DANACO_TOOLS_FILES_<NAZWA>`)

MAX_BATCH 20, MAX_STAT_PATHS 200, MAX_GREP_PATHS 200, CONTROL_RESERVE 160, LIST_RESERVE 500, LIST_BUDGET_MIN 200, RESULT_MAX_CHARS 10000,
RESULT_MIN_CHARS 500, READ_MAX_LINES 2000, READ_MAX_CHARS 10000, READ_MIN_CHARS 200, READ_MAX_COLUMNS 4000, READ_FULL_MAX_BYTES 67108864,
READ_SNAPSHOT_MAX_KB 256, READ_OUTLINE_THRESHOLD 0, READ_NUMBERS true, READ_ENCODING_FALLBACK utf-8,cp1250,iso-8859-2, READ_IMAGE_MODE block,
READ_IMAGE_MAX_BYTES 3500000, READ_IMAGE_MAX_DIM 2000, READ_PDF_MAX_PAGES 20, READ_PDF_IMAGE_PAGES 3, READ_PDF_DPI 100,
READ_AROUND_MAX_MATCHES 50, READ_RANGES_MAX 50, READ_HEAD_BYTES 8192, READ_BATCH_MIN_CHARS 400, GLOB_MAX_RESULTS 1000, GLOB_TIMEOUT_S 30,
GLOB_SCAN_MAX 3000000, GLOB_EXCLUDE_DEFAULT vcs, GLOB_BRACE_MAX 1000, GLOB_LINES_COLUMN_MAX_KB 1024, GREP_MAX_MATCHES 1000,
GREP_MAX_LINE_CHARS 500, GREP_TIMEOUT_S 60, GREP_BACKEND rg, GREP_MAX_FILESIZE 10M, GREP_THREADS 0, GREP_COUNT_FIRST_MAX 50,
GREP_STORE_MAX 20000, GREP_MATCHES_MAX 2000, RESULT_LINKS_MAX 20, CURSOR_TTL_S 300, CURSOR_MAX 32, ETAG_LEN 12, STATE_DIR
(puste = `$TMPDIR/danaco-tools/files-state`), STATE_MAX_ENTRIES 5000, STATE_MAX_SNAPSHOTS 200, STALE_CHECK true, BACKUP false, BACKUP_DIR
(puste = `<STATE_DIR>/backups`), MAX_BYTES 10485760, ROOTS_ALLOWED (lista), PATHS_PROTECTED (lista), MASK_RESULTS true, EDIT_UNDO_KEEP 20,
EDIT_BATCH true, EDIT_MAX_EDITS 200, EDIT_MAX_MATCHES 100000, EDIT_CONTEXT_LINES 0, EDIT_WHITESPACE exact, EDIT_DIFF stat, EDIT_VALIDATE warn,
WRITE_DIFF stat, WRITE_VALIDATE warn, WRITE_SKIP_IDENTICAL true, DIFF_MAX_CHARS 1048576, DIFF_MAX_LINES 20000, STAT_EXACT_LINES 4000,
NOTEBOOK_OUTPUTS summary, NOTEBOOK_SOURCE_MAX_CHARS 2000, NOTEBOOK_SYNTAX_CHECK false, PROGRAM_TIMEOUT_S 60, PDF_TIMEOUT_S 120,
MESSAGE_MAX 400, HINT_MAX 200, CLOSEST_MIN_RATIO 50, CLOSEST_SCAN_LINES 20000, LIST_LINES_MAX 6, CONTEXT_VIEW_MAX_ROWS 200,
PREVIEW_FIRST_HITS 10.

## Ponumerowane zachowania i przypadki brzegowe

### Wspólne
1. Każda ścieżka wejściowa przechodzi kontrolę polityki przed dotknięciem systemu plików; ścieżka chroniona daje błąd `protected_path`
   bez ujawnienia istnienia pliku (ten sam komunikat dla pliku istniejącego i brakującego).
2. Chronione są: korzenie z `PATHS_PROTECTED`, człony `.sekrety`, `.ssh`, `.gnupg`, pliki `.env`, `.env.*` (poza szablonami `.example`,
   `.sample`, `.template`, `.dist`, `.tpl`), `*.env`, drzewa `/root`, `/etc/shadow`, `/etc/gshadow`; także dostęp przez `..` i dowiązania.
3. Pusta ścieżka albo ścieżka ze znakiem NUL jest odrzucana jako `protected_path`.
4. Wyniki `Read` i `SearchContent` przechodzą maskowanie poświadczeń (`[MASKED: <rodzaj>]`), wyłączane tylko przez `MASK_RESULTS=0`;
   `SearchFile` i `Stat` nie są maskowane. Wartości par nazwa=wartość do 16 znaków i wyrażenia kodu pozostają.
5. Etag wyniku to pierwsze `ETAG_LEN` znaków sha256 treści; `unchanged_since` równe etagowi daje `= <etag>` bez treści i bez bloków.
6. Pola nieznane lub złego typu to `invalid_argument` (walidacja schematu w rejestrze) — nigdy błąd wewnętrzny.
7. Linie sterujące: `…[+NL, offset=M]` (Read), `…[+NL, cursor=ID.N]` (listy), `warn: …`, `hint: …`.
8. Stronicowanie list: migawka wyniku z kursorem `ID.N`; kolejna strona nie powtarza wyszukiwania; kursor zły albo wygasły to
   `cursor_expired`; migawki ograniczone `CURSOR_MAX` i `CURSOR_TTL_S`; migawka należy do sesji.
9. Budżet strony listy = `RESULT_MAX_CHARS` − `LIST_RESERVE` (nie mniej niż `LIST_BUDGET_MIN`); wiersze mieszczą się razem
   z separatorami, co najmniej jeden wiersz.

### Read
10. `file_path` albo `paths` wymagane; brak obu to `invalid_argument` z podpowiedzią; duplikaty ścieżek są usuwane.
11. Więcej niż `MAX_BATCH` (20) plików to `invalid_argument`.
12. `max_chars` 200–10000, przycięte do limitu wyniku; budżet treści = max_chars − `CONTROL_RESERVE`.
13. Ścieżka nieistniejąca → `not_found` z podpowiedzią `SearchFile pattern="*" path="<katalog>"`.
14. Katalog → `invalid_argument` z podpowiedzią listowania; FIFO, urządzenie, gniazdo → `invalid_argument` (bez blokowania).
15. Plik binarny → `binary` z opisem sygnatury (ZIP, gzip, ELF, SQLite, bzip2, xz, 7z, Ogg, MP3, FLAC albo „binary data”) i rozmiarem;
    treść nie jest zwracana; odczyt nie jest rejestrowany.
16. Plik większy niż `READ_FULL_MAX_BYTES` → `too_large` z podpowiedzią (SearchContent / Stat).
17. Kodowanie: BOM (UTF-8, UTF-16 LE/BE, UTF-32) ma pierwszeństwo; potem `utf-8`, `cp1250`, `iso-8859-2` (lista `READ_ENCODING_FALLBACK`);
    jawne `encoding` wygrywa (błędne bajty → U+FFFD); nieznana nazwa → `invalid_argument`.
18. Końce wierszy: `lf`, `crlf`, `cr`, `mixed`, `none`; liczba wierszy liczy ostatni wiersz bez końca; `\r\n` na granicy porcji to jedna para.
19. Wiersze numerowane `N\tTEKST`; `numbers=false` daje sam tekst; notatnik nigdy nie numeruje.
20. Pusty plik daje `0L`; `offset` ponad liczbę wierszy → `invalid_argument`; `offset=0` oznacza 1.
21. Domyślny `limit` z `READ_MAX_LINES`; ucięcie domyślne daje `…[+NL, offset=M]` i `next_offset`; jawny `limit` nie dodaje linii.
22. Budżet znaków ucina na granicy wiersza; nadwyżka (pominięte wiersze) wraca w danych wyniku jako `overflow` (pierwowzór zapisuje ją
    w pliku rdzenia), a linia sterująca podaje `offset` następnego wiersza.
23. Wiersze dłuższe niż `max_columns` kończą się `…[+N chars]`.
24. Selektory `ranges`, `around`, `tail`, `symbol`, `json_path` wykluczają się (`invalid_argument` przy dwu); `json_depth` bez `json_path`
    liczy się jako `json_path`.
25. `ranges`: niepusta lista par `[od, do]`, od ≥ 1, do ≥ od, ≤ 50 zakresów, przycięte do pliku i scalone.
26. `around`: obiekt z `pattern` (regex) i `context` 0–100 (domyślnie 3); brak trafień → `no_match`; błędne wyrażenie → `invalid_argument`;
    najwyżej 50 trafień; dane `around_hits`.
27. `tail` ≥ 1 daje ostatnie N wierszy.
28. `symbol`: zakres klasy/funkcji Pythona (`Klasa.metoda` albo nazwa); brak → `no_match` z listą podobnych; inne języki przez ctags.
29. `json_path` (`a.b[0].c`, `$["k"]`): brak klucza/indeksu → `no_match` z listą dostępnych kluczy; zły JSON → `invalid_argument`;
    `json_depth` zastępuje głębsze poddrzewa `{…N}` / `[…N]`.
30. `syntax=outline`: zarys (ast dla .py, nagłówki Markdown poza blokami kodu, klucze JSON z typem i rozmiarem, kolumny CSV/TSV, ctags,
    wzorce regex); pusty zarys daje `0`; dane `outline` = metoda.
31. `syntax=symbols`: dla Pythona wiersze `N: def Klasa.metoda(args)` bez treści; inne pliki i Python z błędem składni dają wynik zarysu;
    wygrywa z `symbol` i innymi selektorami; `syntax` o innej wartości → `invalid_argument`.
32. `outline_first=true` bez selektorów/offset/limit daje zarys; `READ_OUTLINE_THRESHOLD` > 0 robi to automatycznie dla dużych plików.
33. `header_only`: jeden wiersz `kind=… size=… mtime=… encoding=… eol=… lines=… sha256=<8>`; odczyt rejestrowany jako częściowy bez wierszy.
34. `diff_since=<sha-prefix|last>`: migawka tej samej treści daje `= <sha8>`, inna daje diff unified; brak migawki → pełna treść
    z `warn: no snapshot for diff_since`; migawki do `READ_SNAPSHOT_MAX_KB`, najwyżej `STATE_MAX_SNAPSHOTS` na sesję.
35. Notatnik `.ipynb`: wiersze `[cell N typ id=…]`, źródło, `[outputs: N (rodzaje)]` bez treści wyjść; zły JSON → `invalid_argument`.
36. Obraz (PNG, JPEG, GIF, WebP; BMP/TIFF/ICO po konwersji): tekst `image`, blok obrazu base64 (w widoku węzeł `preview`), odnośnik
    do pliku źródłowego; dane width, height, mime, converted; `READ_IMAGE_MODE=describe` daje tylko `image WxH mime NB`; ponad
    `READ_IMAGE_MAX_BYTES`/`MAX_DIM` skalowanie programem `magick` (4 próby, bok ×0,7), brak programu → `too_large`.
37. PDF: strony `pages` („3”, „1-5”, „2,5-7”), domyślnie 1–20 (`READ_PDF_MAX_PAGES`); ponad limit albo poza dokumentem → `invalid_argument`;
    tekst z nagłówkami `[page N]`; skan bez tekstu daje `hint`; `pdf_mode=image` renderuje do `READ_PDF_IMAGE_PAGES` stron jako PNG
    z linią `…[+N pages, pages="a-b"]`; brak `pdfinfo` → `invalid_argument`.
38. Odczyt wielu plików: grupy `ścieżka` + wiersze z wcięciem dwu spacji; budżet dzielony (co najmniej `READ_BATCH_MIN_CHARS`);
    `known[ścieżka]` (≥ 6 znaków) zgodny z sha daje `  = <sha8>` i pełną rejestrację; błędy per plik `  ERR kod: komunikat`;
    `files_read` i `hidden_by_policy`; brak jakiegokolwiek odczytanego pliku → wynik błędny.
39. Rejestr odczytów: każdy odczyt zapisuje sha256, mtime, rozmiar, `partial` i zakresy pokazanych wierszy; częściowe odczyty tej samej
    treści sumują zakresy; pełny odczyt nie jest obniżany; nowa treść zeruje zakresy; ścieżki normalizowane przez realpath (dowiązanie
    i cel to jeden wpis); rejestr trwa w pliku JSON sesji (0600) ograniczonym `STATE_MAX_ENTRIES`.
40. Pierwszy wiersz wyniku: `@ etag=<etag>`; w odczycie wielu plików jedna linia etagu.
41. Ścieżka chroniona nie rejestruje odczytu; podmiana pliku na chroniony po kontroli (weryfikacja po otwarciu) → `protected_path`.

### SearchFile
42. `pattern` wymagany; `*` nie przechodzi katalogów, `**` tak, `?`, `[abc]`, `[!abc]`, `{a,b}` (zagnieżdżone); rozwinięcie ponad
    `GLOB_BRACE_MAX` alternatyw → `invalid_argument`.
43. Wzorzec bezwzględny dzieli się na katalog startowy (prefiks statyczny) i wzorzec względny.
44. `path` nieistniejący → `not_found`; plik zamiast katalogu → `invalid_argument`; katalog chroniony → `protected_path`.
45. Wpisy ukryte pomijane bez `include_hidden`, chyba że wzorzec ma człon z kropką.
46. Zestawy wykluczeń `vcs` (.git,.hg,.svn,.bzr), `deps`, `build`, `cache`; domyślnie `GLOB_EXCLUDE_DEFAULT`; `none` wyłącza; nieznana
    nazwa → `invalid_argument`; licznik `excluded_by_preset`.
47. `exclude` w stylu gitignore: bez `/` pasuje do dowolnego członu, z `/` od korzenia; obejmuje podkatalogi; ≤ 50 wzorców.
48. `type` f/d/l (lstat; dowiązanie jest typu l); `max_depth` 0 = bez limitu; `name_regex` ≤ 1000 znaków, błędne → `invalid_argument`.
49. Filtry `newer_than`/`older_than`: względne (`30m`, `2h`, `7d`, `2w`), ISO, albo plik wzorcowy (po kontroli polityki — plik chroniony
    daje `protected_path` niezależnie od istnienia); nieczytelny → `invalid_argument`; wartość nienapisowa → `invalid_argument`.
50. `min_size`/`max_size`: `10k`, `2M`, `1G`; nieczytelny → `invalid_argument`; dotyczy tylko plików.
51. Wpisy chronione pomijane w trakcie przeszukiwania i liczone w `hidden_by_policy`; katalogi chronione nie są przeglądane.
52. Przekroczenie `GLOB_TIMEOUT_S` albo `GLOB_SCAN_MAX` wpisów przerywa z `warn: search stopped after the time limit; result incomplete`.
53. Sortowanie: `mtime` malejąco (domyślnie), `name` rosnąco, `size` malejąco; `order` nadpisuje.
54. `count_only` daje samą liczbę; brak wyników daje `0`.
55. `limit`/`offset`/`cursor`: strona wiersze + `…[+NL, cursor=…]`; kolumna `lines` liczona tylko dla wpisów pokazanej strony
    (leniwy render; pliki ponad `GLOB_LINES_COLUMN_MAX_KB` dają `-`); kursor odtwarza render kolumn.
56. `columns`: size, mtime (ISO UTC), mode (ósemkowo), type, lines; nieznana → `invalid_argument` z listą dozwolonych.
57. `path_style`: absolute, relative, factored (`prefiks/` + wiersze z wcięciem).
58. `view=tree`: drzewo z wcięciami i licznikami plików w katalogach; `group_by=dir|ext` z `group_depth`: `klucz\tliczba` malejąco.
59. `view=sizes`: wiersz na katalog (rozmiar wyrównany do prawej, liczba plików, dwie spacje, ścieżka) od największych, `.` dla plików
    w korzeniu, `group_depth` dokłada wiersze zagnieżdżone, wiersz `total: <rozmiar> in <N> files` na ostatniej stronie; `count_only`
    daje sam wiersz total; `type=d` → `invalid_argument`; pusty wynik → `total: 0 B in 0 files`.
60. Rozmiar czytelny: `300 B`, `1.1 kB`, `1.4 MB` (podstawa 1024, jedno miejsce po przecinku).
61. `respect_gitignore` (tylko type f) używa listy `rg --files`; brak `rg` → zwykłe przeszukiwanie.
62. Nazwy plików spoza UTF-8 trafiają do wyniku bez błędu wewnętrznego.
63. Dane: total, scanned, hidden_by_policy, excluded_by_preset, truncated, entries (tylko dla zwykłej listy).

### SearchContent
64. `pattern` wymagany (≤ 5000); `path` domyślnie cwd; `paths` ≤ 200; każdy korzeń po kontroli polityki (`protected_path`, `not_found`).
65. `output_mode`: files_with_matches (domyślnie), content (`plik:N:tekst`, kontekst `plik-N-tekst`, separator `--`), count (`plik:N`).
66. `-A`/`-B`/`-C` tylko w content; `-n=false` pomija numery; `format=compact` grupuje wiersze pod ścieżką (`  N:tekst`).
67. `-i`, `fixed_strings`, `multiline` (`-U --multiline-dotall`), `glob` (wiele wzorców rozdzielonych spacją), `type`, `max_count_per_file`,
    `threads`, `max_filesize`, `only_matching` (tylko content).
68. Brak programu `rg` → `not_found` z podpowiedzią o `GREP_BACKEND`; wzorzec odrzucony przez rg → `invalid_argument`.
69. Brak trafień daje `0`; `files_without_match` zwraca pliki bez trafień (bez odnośników).
70. `count_by` file/dir/ext: `klucz:liczba` malejąco (`klucz\tliczba` w compact); inna wartość → `invalid_argument`.
71. `adaptive` w content przy trafieniach ponad `GREP_COUNT_FIRST_MAX`: liczniki zamiast treści i `hint: N matches in M files; …`.
72. `dedupe_lines`: `tekst\t×N\tplik:wiersz,…(+K)`; `trim`; `enclosing` dokłada `\t@Klasa.metoda` dla Pythona.
73. `replace` (tylko content): podgląd zamiany z `$1`/`${name}`; zły szablon → `invalid_argument`; bez zapisu.
74. Chronione pliki: wykluczenia `--glob '!…'` w poleceniu oraz filtr wyniku (druga warstwa); `hidden_by_policy`.
75. Przekroczenie `GREP_TIMEOUT_S` zabija proces i daje `warn:` oraz `timed_out`.
76. Stronicowanie `head_limit` (0 = bez limitu) / `offset` / `cursor`; `next_offset` w danych przy kursorze.
77. Odnośniki do plików przy files_with_matches, gdy plików ≤ `RESULT_LINKS_MAX`; w content/count/count_by/files_without_match brak.
78. Wiersze dłuższe niż `max_columns` (500) obcinane; dane `matches` (≤ `GREP_MATCHES_MAX`) w content.
79. Wartości nienapisowe pól `path`, `glob`, `type`, `pattern` → `invalid_argument`.

### Stat
80. `paths` wymagane, ≤ 200; puste → `invalid_argument`; `columns` nieznana → `invalid_argument` z listą.
81. Ścieżka nieistniejąca: `ścieżka\tmissing`; chroniona: `ścieżka\tprotected` bez metadanych, licznik `hidden_by_policy`; jedna ścieżka
    chroniona jako jedyna → błąd `protected_path`; dowiązanie do celu chronionego też odrzucone.
82. Domyślne kolumny type, size, mtime; `hash` dołącza sha256; kolumny sha256/lines/encoding/eol wymagają skanu pliku zwykłego;
    FIFO i urządzenia dają typ `o` bez skanowania.
83. `known[ścieżka]` zgodny z sha daje `ścieżka\t=`.
84. `symlink` podaje cel dowiązania; `account` nazwę konta; `protected` kolumna zawsze `0` dla wpisów niechronionych.
85. Odnośniki do istniejących plików zwykłych spoza listy chronionej (katalogi i dowiązania bez odnośnika).

### Write
86. Dokładnie jedno z `content` i `content_from` (inaczej `invalid_argument`); `content_from` przechodzi kontrolę odczytu
    (`protected_path`, `not_found`).
87. `mode=create` przy istniejącym pliku → `exists`; `expect_sha256` przy braku pliku → `stale`.
88. Nadpisanie istniejącego pliku wymaga odczytu w sesji (`stale` „plik nie był odczytany”) albo zgodnego `expect_sha256`; zmiana po
    odczycie → `stale`; `STALE_CHECK=0` wyłącza kontrolę.
89. `skip_if_identical` (domyślnie true): identyczna treść daje `OK = <sha8>`, plik nietknięty; `false` wymusza zapis.
90. `append`/`prepend` zachowują BOM i kodowanie; nowy plik przy append powstaje.
91. BOM i CRLF istniejącego pliku są zachowane; `eol` lf/crlf wymusza; `final_newline` add/strip.
92. `encoding=base64` zapisuje bajty; zły base64 → `invalid_argument`; `cp1250`/`iso-8859-2` kodują; znak poza kodowaniem →
    `invalid_argument`; kodowanie istniejącego pliku jest zachowane.
93. `mkdir_parents` tworzy katalogi; brak katalogu nadrzędnego → `not_found`; `mode_octal` 1–4 cyfr ósemkowych, inne → `invalid_argument`.
94. Wynik większy niż `MAX_BYTES` → `too_large`, plik nie powstaje.
95. `validate`: json/ipynb (JSON), toml, py (`python3`), xml — `warn:` albo `invalid_argument` (reject) z plikiem bez zmian.
96. `ROOTS_ALLOWED`: zapis poza korzeniami → `protected_path`.
97. `backup` (pole albo `BACKUP=1`): kopia `<nazwa>.<czas>.<sha8>.bak` (0600) w `BACKUP_DIR`; brak możliwości utworzenia kopii →
    `invalid_argument`, zapis przerwany; odnośnik „backup copy”.
98. `dry_run`: diff unified, walidacja, rozmiar, bez zapisu (katalogi nie powstają); potwierdzenie `DRY …`.
99. Zapis atomowy: plik tymczasowy `.dcc-tmp-*` + rename; prawa, konto i grupa zachowane; nowy plik publikowany przez `link` (istniejący
    równolegle → `stale`); plik z twardymi dowiązaniami, cudzego konta albo katalog bez prawa zapisu → zapis w miejscu
    z `warn: non-atomic write …`; zmiana pliku między odczytem a podmianą → `stale`; błąd nie zostawia plików tymczasowych.
100. Błędy uprawnień → `permission` z komunikatem bez surowego błędu systemu.
101. Oznaczenie Danaco: wiersz komentarza w plikach z komentarzem (po shebangu, wierszu kodowania, frontmatter, DOCTYPE, `<?xml`, `<?php`),
     pole `_danaco` w JSON-obiekcie, plik obok `<nazwa>.danaco.txt` dla JSON innego, CSV/TSV i binariów; idempotentnie.
102. Potwierdzenie: `OK <sha8> <N>B +A-R` (compact), `OK <sha8> <N>B` (quiet), `OK = <sha8>` (identyczne); `diff=unified` dokłada diff.
103. Po zapisie plik jest zarejestrowany jako odczytany w nowej postaci.
104. Przed zapisem narzędzie pyta bramkę uprawnień (`write`); odmowa albo wymóg pytania operatora → `permission` bez zmiany pliku.

### Edit
105. Dokładnie jeden sposób zmiany: `old_string`+`new_string`, `line_range`, `insert_after`/`insert_before`/`at_line`, `edits`, `undo`;
     inaczej `invalid_argument`; `new_string` wymagany; `insert_after` i `insert_before` razem → `invalid_argument`; pusta kotwica
     → `invalid_argument`.
106. `old_string == new_string` (bez regex) → `invalid_argument`; `occurrence` wyklucza `replace_all`; `regex` wyklucza `whitespace`.
107. Brak dopasowania → `no_match` z diagnozą: CRLF vs LF, różnica białych znaków (tabulatory), wielkość liter, najbliższy fragment
     `lines A–B (N%)` z pierwszą różnicą; podpowiedź `line_range=[A,B]` albo `whitespace=`.
108. Wiele dopasowań bez `replace_all`/`occurrence`/`expected_count` → `ambiguous` z numerami wierszy (≤ 6, potem `…`).
109. `expected_count` niezgodny → `ambiguous` (albo `no_match` przy 0); `occurrence` ponad liczbę → `no_match`; ponad `EDIT_MAX_MATCHES` → `limit`.
110. `regex`: MULTILINE; grupy `$1`, `$<name>` w `new_string`; złe wyrażenie → `invalid_argument`.
111. `whitespace`: trailing, indent (dopasowanie wcięć spacje↔tabulatory z przeliczeniem `new_string`), normalize (ciągi białych znaków).
112. `whole_word` ogranicza do całych słów; `in_lines` ogranicza obszar (poza plikiem → `invalid_argument`).
113. `line_range` zastępuje wiersze (pusty `new_string` usuwa); poza plikiem → `invalid_argument`; brakujący końcowy `\n` dopisywany.
114. `insert_after`/`insert_before`: kotwica musi wskazywać jeden wiersz (dokładny wiersz wygrywa); `at_line` zawęża; wiele → `ambiguous`;
     brak → `no_match`; `at_line` bez kotwicy wstawia na pozycji 1…N+1; wstawienie po ostatnim wierszu bez `\n` dodaje `\n` przed.
115. Edycja wymaga odczytu w sesji albo `expect_sha256` (`stale`); zmiana po odczycie → `stale`.
116. Odczyt częściowy uprawnia do `old_string`; operacje po numerach wierszy (line_range, insert, at_line) wymagają odczytanych zakresów
     → `stale` „lines A–B were not read”; odczyt częściowy bez zakresów odmawia operacji wierszowych.
117. Plik nieistniejący: `old_string=""` tworzy plik (katalog nadrzędny musi istnieć → `not_found`); inne operacje → `not_found`.
118. Katalog → `invalid_argument`; plik binarny → `binary`; brak prawa odczytu → `permission`.
119. `edits` (1–200): transakcja — wszystko albo nic; błąd wskazuje numer zmiany `Zero changes written; change N of M does not match`;
     `apply=sequential` widzi wynik poprzednich, `independent` liczy na tekście wejściowym i odrzuca nakładające się zmiany
     (`invalid_argument`); `on_missing=skip` pomija brak dopasowania i raportuje `skipped`; `edits` wyklucza pola pojedynczej zmiany;
     `EDIT_BATCH=0` wyłącza (`disabled`); elementy z nieznanymi polami → `invalid_argument`.
120. Plik CRLF: `old_string`/`new_string`/kotwica normalizowane do LF, zapis z powrotem w CRLF; BOM i kodowanie zachowane;
     znak poza kodowaniem → `invalid_argument`.
121. Zmiana zerowa (regex pasuje do tego samego) daje `OK 0x <sha8> +0-0` bez zapisu.
122. `undo=<id>`: przywraca migawkę (`OK undo <sha8>`), plik utworzony przez edycję jest usuwany (`OK undo -`); inny plik →
     `invalid_argument`; plik zmieniony po edycji → `stale`; brak migawki → `not_found`; zły format → `invalid_argument`;
     `EDIT_UNDO_KEEP` migawek na sesję (0 wyłącza).
123. `dry_run` daje diff bez zapisu (`DRY Nx <sha8> +A-R`, `undo_id` pusty); `diff=unified` i `context_lines` (fragmenty `N\ttekst`
     rozdzielone `…`) dokładają treść.
124. `validate` jak w Write; `backup` jak w Write; oznaczenie Danaco dopisywane raz.
125. Dowiązanie: edytowany jest cel, dowiązanie zostaje; równoległe edycje jednego pliku są serializowane (blokada per ścieżka).
126. Potwierdzenie `OK Nx <sha8> +A-R undo=<id>`; odnośniki: zmieniony plik `changed: +A/−R lines`, kopia, `preview (dry_run)`,
     `restored (undo <id>)`; błędy bez odnośników.

### NotebookEdit
127. `file_path` i `action` wymagane; akcje read, replace, insert, delete, move, copy, clear_outputs, normalize, export, ops.
128. `read`/`export` to odczyt (kontrola `read`); reszta to zapis (kontrola `write` + `ROOTS_ALLOWED`); plik nieistniejący → `not_found`.
129. Notatnik: tylko nbformat 4; brak `metadata`, `cells`, `nbformat_minor`; komórka bez `metadata`, kod bez `outputs`/`execution_count`,
     źródło nienapisowe → `invalid_argument` z listą problemów (≤ 3); zły JSON → `invalid_argument`.
130. Styl zapisu (wcięcie JSON, końcowy `\n`, BOM, CRLF) jest odtwarzany bajt w bajt.
131. `read`: `[N] typ id exec=K`, źródło z wcięciem dwu spacji (puste wiersze bez spacji), `outputs`: summary (`out: stream stdout 1L`,
     `display_data [image/png 3 KB], text/plain 1L`, `error E: msg`), text (`out> …`), full (JSON bez obrazów), none; `view=outline`
     (`[N] typ id exec=K pierwszy wiersz (NL, M out)`); `index_range`, `cell_ids`, `find` zawężają; `source_max_chars` ucina
     z `…[+N chars; source_max_chars]`; brak komórek daje `0`; rejestruje odczyt; `ids_missing` i `warn:` dla komórek bez poprawnego id.
132. `export` py (`# %% [typ] N`, markdown jako komentarze) albo md (bloki ```lang```); dane `count`.
133. Zmiana wymaga odczytu w sesji albo `expect_sha256` (`stale`).
134. Komórkę wskazuje `cell_id` (litery, cyfry, `_`, `-`, ≤ 64) albo `index` od 0; oba różne → błąd; brak → błąd; poza zakresem → błąd.
135. `replace` wymaga `source` albo `cell_type`; zmiana źródła czyści wyjścia i numer wykonania; zmiana typu porządkuje pola.
136. `insert`: po `cell_id` albo na `index` (0…N), nie oba; domyślnie typ code na pozycji 0; nowe id tylko dla nbformat_minor ≥ 5.
137. `delete`, `move` (`new_index` 0…N−1), `copy` (po oryginale albo `new_index` 0…N; nowy id), `clear_outputs` (jedna komórka code albo wszystkie;
     markdown → błąd), `normalize` (wyjścia, numery wykonania, metadane collapsed/scrolled/ExecuteTime/execution, `widgets`).
138. `ops` (1–200) tylko akcje replace/insert/delete/move/clear_outputs/copy; element z nieznanym polem albo akcją → `invalid_argument`;
     transakcja — błąd nie zapisuje nic; potwierdzenie `OK <N>ops <sha8>`.
139. Komórki bez poprawnego albo z powtórzonym id (nbformat_minor ≥ 5) dostają nowe id przy każdym zapisie; `warn: assigned cell ids: N`
     i `ids_assigned`; pole `id` wstawiane w porządku alfabetycznym kluczy.
140. Metadane notatnika dostają `danaco`; wynik ponad `MAX_BYTES` → `too_large`.
141. `syntax_check` (albo `NOTEBOOK_SYNTAX_CHECK`): składnia zmienionych komórek code Pythona (magic `%`/`!` jako `pass`) → `warn:`.
142. `dry_run` daje `DRY <akcja> <sha8>` bez zapisu; `backup` jak w Write; odnośniki `saved: N cells`, `preview (dry_run)`, `copy`.
143. Wynik odczytu dłuższy niż limit dostaje odnośnik do notatnika.

### Zdarzenia podglądu i widok
144. Write/Edit/NotebookEdit emitują zdarzenie `change` (ctx.emit) z diffem unified i `+A -R` (także przy `diff=none`); brak zdarzenia przy
     `dry_run`, pominiętym zapisie identycznym i błędzie; plik chroniony/sekret (`.env`, `*credentials*`, `*.pem`, …), zbyt duży
     (`DIFF_MAX_CHARS`/`DIFF_MAX_LINES`) albo binarny daje samo podsumowanie.
145. SearchFile/SearchContent emitują zdarzenie `search` (liczba trafień i pierwsze 10 pozycji) tylko przy nowym wyszukiwaniu.
146. Widok wyniku: Read → log z wierszami i keyValue metadanych (obraz → preview); Write/Edit/NotebookEdit → węzeł `diff` z sekcjami
     i keyValue potwierdzenia; SearchFile → tabela albo drzewo; SearchContent → tabela trafień; Stat → tabela; odnośniki jako akcje
     węzła; błąd → ToolError (rejestr buduje widok błędu).

## Moduły portu

| Moduł | Rola |
|---|---|
| `settings.ts` | grupa `TOOLS_FILES`, katalogi stanu i kopii, limit wyniku i budżet listy |
| `guard.ts` | kanonizacja i ochrona ścieżek, wzorce wykluczeń dla rg, maskowanie poświadczeń |
| `state.ts` | rejestr odczytów sesji i migawki `diff_since` |
| `paging.ts` | etag, `unchanged_since`, migawki kursorów, mieszczenie wierszy w budżecie |
| `programs.ts` | odnajdywanie i uruchamianie programów pomocniczych |
| `ops.ts`, `diff.ts`, `json-ops.ts` | skan pliku, typ, kodowania, wiersze, zakresy; operacje różnicy; wycinek JSON i komórki notatnika |
| `outline.ts` | zarys i symbole (python3, ctags, Markdown, JSON, CSV, wzorce) |
| `media.ts` | wymiary i przygotowanie obrazów, PDF |
| `glob.ts`, `glob-views.ts` | wyszukiwanie plików i widoki (sort, tree, group, factored, sizes) |
| `grep.ts` | `rg --json`, składanie wierszy, metadane Stat |
| `common.ts` | kontekst wywołania, pomocniki argumentów, składanie wyniku i widoku |
| `read.ts`, `read-select.ts`, `read-media.ts` | narzędzie Read |
| `searchfile.ts`, `searchcontent.ts`, `stat.ts` | narzędzia SearchFile, SearchContent, Stat |
| `write-doc.ts`, `write-io.ts`, `marking.ts`, `write-undo.ts` | dokument tekstowy, zapis atomowy, kopie, oznaczenie, undo |
| `write.ts`, `edit.ts`, `edit-plan.ts`, `edit-diagnose.ts`, `notebook-model.ts`, `notebook.ts` | narzędzia Write, Edit, NotebookEdit |
| `index.ts` | `FILES_TOOLS`, `registerFiles` |

## Pokrycie testami

Testy w `tests/tools/files/`: `guard.test.ts` (1–9, 39), `read.test.ts` (10–40), `searchfile.test.ts` (42–63), `searchcontent.test.ts`
(64–79), `stat.test.ts` (80–85), `write.test.ts` (86–104, 143), `edit.test.ts` (105–126), `notebook.test.ts` (127–142),
`index.test.ts` (6, rejestracja, zmienne). Przypadki bez testu: 41 (podmiana pliku na chroniony między kontrolą a otwarciem — wymaga
podstawienia `open`), 100 (komunikaty `permission` dla EACCES — proces testowy ma prawa zapisu), część 99 (plik cudzego konta,
katalog bez prawa zapisu — wymaga drugiego konta); część 28 (symbol przez ctags dla innych języków) i 36 (konwersja BMP/TIFF/ICO)
zależy od programów katalogu i jest sprawdzana warunkowo.

## Decyzje portu

- Komunikaty błędów, podpowiedzi, linie `warn:`/`hint:`, nagłówki `[cell …]`, `[page …]`, `total: …` są po angielsku (standard kodu);
  format i gramatyka linii (`OK …`, `ERR kod: …`, `…[+NL, …]`) są zachowane.
- Ochrona ścieżek: lista zapasowa pierwowzoru (bez modułu `secrets_guard`) plus `PATHS_PROTECTED`.
- Składnia Pythona (zarys, symbole, obejmujące funkcje, walidacja) przez `python3 -I` (program katalogu), z zapasowym zarysem regex,
  gdy interpretera brak.
- Walidacja TOML przez `Bun.TOML`, XML przez kontrolę zrównoważenia znaczników (bez DOCTYPE/ENTITY).
- Bloki obrazów (pierwowzór: bloki `image` MCP) są węzłami `preview` widoku z adresem `data:`; odnośniki `resource_link` są akcjami węzła
  i polem `links` danych; zdarzenia podglądu (`change`, `search`, postęp) idą przez `ctx.emit`.
- Nazwy plików spoza UTF-8 w `SearchFile` są odczytywane jako bajty i pokazywane z ucieczką `\xNN` dla bajtów powyżej 127.
- Nadwyżka wyniku Read wraca w danych (`overflow`) zamiast pliku rdzenia; `save_to`, `format`, `fields`, `verbosity` należą do rdzenia
  i nie są polami narzędzi portu (poza `format=compact` SearchContent).
- Bramka uprawnień: Write, Edit i NotebookEdit pytają `ctx.permission` przed zapisem; `deny` i `ask` dają błąd `permission` bez zmiany pliku.
- Środowisko: narzędzia biorą zmienne wyłącznie z `context.env` (`ToolContext.env`) i przekazują je w dół jako parametr; grupa
  `TOOLS_FILES` jest czytana przez `readGroup(TOOLS_FILES, env)`, a `PATH`, `HOME` i `TMPDIR` (dla wyszukiwania programów, środowiska
  procesów potomnych, rozwijania `~` oraz katalogów stanu i kopii) pochodzą z tego samego obiektu. Brak `PATH` daje `/usr/bin:/bin`;
  brak `TMPDIR`, `TEMP` i `TMP` daje `/tmp`; brak `HOME` daje katalog domowy z wpisu konta w systemie.
