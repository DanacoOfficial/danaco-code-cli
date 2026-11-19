<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Podsystem `lsp` — inwentarz narzędzi i przypadków brzegowych

Port programu `danaco_lsp` (danaco-code-mcp) do narzędzi wbudowanych Danaco Code. Źródła pierwowzoru:
`lsp/danaco_lsp/{client,files,operations,pool,servers,symbols,tools,program}.py`, `PROGRAM.md`, `README.md`
oraz testy `lsp/tests/{fake_server,lsp_helpers,test_client_pool,test_lsp_tools,test_operations,test_security,test_symbols}.py`.

Moduły portu: `src/tools/lsp/{settings,guard,files,servers,symbols-python,symbols-regex,symbols-index,protocol,client,pool,normalize,operation,render,lsp-tool,search-tool,index}.ts`.

## Narzędzia

| Narzędzie | Parametry (typ, domyślnie) | Wynik |
|---|---|---|
| `Lsp` | `operation` (string, enum: definition, references, hover, document_symbols, workspace_symbols, diagnostics; wymagane), `file` (string), `line` (integer 1–10 000 000, domyślnie 1), `column` (integer 1–100 000, domyślnie 1), `query` (string), `language` (string, enum: python, typescript, javascript, go, rust, c, cpp), `root` (string), `include_declaration` (boolean, true), `limit` (integer 1–500, 100), `timeout_s` (number 1–120, 20) | `data`: `operation`, `analysis` (lsp, ast, ctags, regex, index, text), `server`, `language`, `file`, `root`, `locations[]` {path, line, column, end_line, end_column, text} albo `symbols[]` {name, kind, path, line, end_line, container, detail} albo `diagnostics[]` {line, column, severity, message, source, code} albo `hover`, `count`, `total`, `warning`, `word`, `hits`; widok: tabela pozycji, symboli lub diagnostyki albo panel hover; tekst zapasowy wiersz po wierszu |
| `SearchCode` | `query` (string 1–500, wymagane), `path` (string, katalog roboczy), `kind` (string), `match` (string, enum: substring, prefix, exact, regex; substring), `glob` (string), `language` (string), `limit` (integer 1–500, 50) | `data`: `symbols[]`, `count`, `total`, `root`, `analysis` (lsp albo index), `sources` {ast, ctags, regex: liczba plików}, `hits`; widok: tabela symboli; tekst `ścieżka:wiersz rodzaj nazwa (kontener)` |

Oba narzędzia są tylko do odczytu (`readOnlyHint`, `idempotentHint`). Uruchomienie procesu serwera języka, `ctags` i `python3` przechodzi przez
bramkę uprawnień `ctx.permission` jako `exec`; odmowa albo pytanie bez zgody oznacza pracę bez procesu zewnętrznego (analiza lokalna).

## Zmienne grupy TOOLS_LSP (`DANACO_TOOLS_LSP_*`)

| Zmienna | Pierwowzór | Domyślnie |
|---|---|---|
| `SERVERS` | `servers.SERVERS_VARIABLE`; `off` wyłącza serwery języków | `auto` |
| `IDLE_S` | `pool.DEFAULT_IDLE_S` | 300 |
| `MAX_SERVERS` | `pool.DEFAULT_MAX` | 4 |
| `REAP_INTERVAL_S` | `pool.REAP_INTERVAL_S` | 15 |
| `INITIALIZE_TIMEOUT_S` | `client.INITIALIZE_TIMEOUT_S` | 40 |
| `REQUEST_TIMEOUT_S` | `client.REQUEST_TIMEOUT_S` | 20 |
| `CLOSE_GRACE_S` | `client.CLOSE_GRACE_S` | 2 |
| `WRITE_QUEUE_LIMIT` | `client.WRITE_QUEUE_LIMIT` | 512 |
| `STDERR_KEEP_LINES` | `client._drain_stderr` (20 wierszy) | 20 |
| `MAX_FILE_BYTES` | `symbols.MAX_FILE_BYTES` | 1000000 |
| `MAX_FILES` | `symbols.MAX_FILES` | 20000 |
| `CTAGS_TIMEOUT_S` | `symbols.CTAGS_TIMEOUT_S` | 20 |
| `PYTHON_TIMEOUT_S` | nowa: czas kontroli składni `python3 -I` | 20 |
| `PREVIEW_FIRST` | `tools.PREVIEW_FIRST` | 5 |
| `DEFAULT_LIMIT` | `Lsp.limit` | 100 |
| `SEARCH_DEFAULT_LIMIT` | `SearchCode.limit` | 50 |
| `LIMIT_MAX` | górna granica `limit` | 500 |
| `DEFAULT_TIMEOUT_S` | `Lsp.timeout_s` | 20 |
| `TIMEOUT_MAX_S` | górna granica `timeout_s` | 120 |
| `LINE_MAX` | górna granica `line` | 10000000 |
| `COLUMN_MAX` | górna granica `column` | 100000 |
| `QUERY_MAX_CHARS` | `text_argument(..., high=500)` | 500 |
| `TEXT_PREVIEW_CHARS` | przycięcie tekstu wiersza w pozycji | 200 |
| `MESSAGE_MAX_CHARS` | przycięcie komunikatu diagnostyki | 500 |

Ścieżki chronione: dodatkowo czytana jest zmienna `DANACO_TOOLS_FILES_PATHS_PROTECTED` (lista rozdzielona dwukropkami), wspólna z podsystemem `files`.

## Środowisko

Narzędzia czytają zmienne wyłącznie z `context.env` (`ToolContext.env`) i przekazują je w dół jako parametr: `readLspSettings(env)`,
`readProtectedEntries(env)`, `isProtected(ścieżka, cwd, env)`, `checkPath(ścieżka, cwd, env)`, `whichIn(env)`, `ctagsAvailable(env)`,
`ctagsSymbols(pliki, ustawienia, env)`, opcje `env` klasy `Pool` i `LspClient`. Zmienne ustawień czyta tylko `readGroup` grup `TOOLS_LSP`
i `TOOLS_FILES`. Ze zmiennych hosta używane są: `PATH` (wyszukiwanie serwera języka, `ctags` i `python3` przez `Bun.which`) oraz `HOME`
(rozwinięcie `~` w ścieżce; bez `HOME` ścieżka zostaje bez rozwinięcia). Proces serwera języka, `ctags` i `python3` dostają środowisko
`commandEnvironment(env)`, odpowiednik `mcp_environment.command_environment()` pierwowzoru: `PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`,
`LANGUAGE`, `LC_ALL`, `TERM`, `TZ`, `TMPDIR`, `SHELL`, `XDG_CACHE_HOME`, `XDG_RUNTIME_DIR` i zmienne `LC_*`, bez nazw z fragmentem
`TOKEN`, `SECRET`, `PASSWORD`, `PASSWD`, `CREDENTIAL`, `API_KEY`, `APIKEY`, `PRIVATE_KEY`, `AUTH`. Granice liczbowe schematu wejścia
(`LINE_MAX`, `COLUMN_MAX`, `LIMIT_MAX`, `TIMEOUT_MAX_S`) są liczone przy budowie definicji z `LspToolOptions.env`; tablica `LSP_TOOLS`
powstaje bez środowiska, więc niesie wartości domyślne grupy. Wspólna pula serwerów zapamiętuje środowisko pierwszego wywołania.

## Przypadki i zachowania (ponumerowane)

### A. Argumenty i walidacja
1. `Lsp` bez `operation` albo z operacją spoza listy → `invalid_argument` („operation is required” / „must be one of …”).
2. `definition`, `references`, `hover`, `document_symbols`, `diagnostics` bez `file` → `invalid_argument` „operation X requires field file”.
3. `workspace_symbols` bez `query` → `invalid_argument`.
4. `line` poza 1–10 000 000, `column` poza 1–100 000, `limit` poza 1–500, `timeout_s` poza 1–120 → `invalid_argument` (walidacja schematu).
5. `file` nieistniejący → `not_found` „File does not exist: <ścieżka>”.
6. `file` o nieobsługiwanym rozszerzeniu (np. `pyproject.toml`) → `invalid_argument` „Unsupported file extension: .toml” z podpowiedzią listy rozszerzeń.
7. `language` spoza listy (np. `cobol`) → `invalid_argument` „Unknown language: cobol” z listą dostępnych.
8. `root` wskazujący nieistniejący katalog → `not_found` „Directory does not exist: …”.
9. `root` domyślny: najbliższy katalog nadrzędny pliku ze znacznikiem projektu (`pyproject.toml`, `setup.py`, `package.json`, `tsconfig.json`, `go.mod`, `Cargo.toml`, `compile_commands.json`, `.git`), bez znacznika katalog pliku; bez pliku katalog roboczy (`ctx.cwd`).
10. `SearchCode` bez `query` → `invalid_argument`; `query` dłuższe niż 500 znaków → `invalid_argument`.
11. `SearchCode` `match` spoza listy → `invalid_argument`; `language` spoza listy → `invalid_argument`; `limit` 0 → `invalid_argument`.
12. `SearchCode` `match=regex` z niepoprawnym wyrażeniem (np. `(`) → `invalid_argument` „Invalid regular expression: …”.
13. `SearchCode` `path` nieistniejący → `not_found` „Path does not exist: …”; brak `path` → katalog roboczy.
14. `SearchCode` `path` wskazujący plik → przeszukiwany tylko ten plik, `root` w wyniku to katalog pliku.

### B. Ścieżki chronione i maskowanie
15. `file`, `root` i `path` przechodzą przez `checkPath`; ścieżka chroniona → `protected_path` „Protected path: access denied by policy.” (komunikat nie ujawnia istnienia pliku).
16. Ścieżka pusta albo ze znakiem zerowym → `protected_path`.
17. Reguły ochrony: wpisy `DANACO_TOOLS_FILES_PATHS_PROTECTED` (postać leksykalna i rozwiązana), człony `.sekrety`, `.ssh`, `.gnupg`, pliki `.env`, `*.env`, `.env.*` poza szablonami (`.example`, `.sample`, `.template`, `.dist`, `.tpl`), drzewo `/root`, `/etc/shadow`, `/etc/gshadow`.
18. Lokalizacje i symbole z plików chronionych w odpowiedzi serwera są odrzucane; wiersze takich plików nie są czytane (`lineOf` zwraca pusty napis).
19. `hover` jest pusty, gdy definicja symbolu (żądanie `textDocument/definition`, tylko dla serwera z `definitionProvider`) leży w pliku chronionym.
20. Indeks lokalny pomija katalogi i pliki chronione; `SearchCode` przez serwer odfiltrowuje symbole z plików chronionych.
21. Tekst wyniku i `hover` przechodzą przez maskowanie poświadczeń (`[MASKED: <kind>]`: blok klucza prywatnego, nagłówek Authorization/Bearer, znane tokeny, dane w URL, pary nazwa=wartość z TOKEN/SECRET/PASSWORD/API_KEY/PRIVATE_KEY/AUTH dłuższe niż 16 znaków).

### C. Serwery języków, klient i pula
22. Tabela języków: python (`pyright-langserver --stdio`, `pylsp`, `jedi-language-server`), typescript/javascript (`typescript-language-server --stdio`), go (`gopls`), rust (`rust-analyzer`), c/cpp (`clangd`); rozszerzenia jak w PROGRAM.md; `languageFor` ignoruje wielkość liter rozszerzenia; `.txt` → brak języka.
23. `languageId`: `.tsx` → `typescriptreact`, `.jsx` → `javascriptreact`, `.h` → `c`, `.hh`/`.hxx` → `cpp`, inaczej nazwa języka.
24. `findServer`: pierwszy kandydat obecny w PATH przekazanego środowiska (`whichIn(env)`, `Bun.which`); `SERVERS=off` → zawsze brak; nieznany język → brak. `availability()` daje język → nazwa serwera albo pusty napis.
25. Ramki LSP: `Content-Length: N\r\n\r\n<body>`; strumień pusty → koniec; body krótsze niż długość → koniec; brak nagłówka Content-Length → pusta ramka `{}`; body niebędące obiektem JSON → `{}`.
26. `pathToUri`/`uriToPath`: `file:///tmp/a%20b/%C5%BC.py` ↔ `/tmp/a b/ż.py`; napis bez `file:` wraca bez zmian.
27. `start(timeout)`: `initialize` z `rootUri`, `workspaceFolders`, `clientInfo danaco-lsp`, `initializationOptions` tylko dla `rust-analyzer` (bez skryptów budowania i makr proceduralnych, `checkOnSave: false`); po odpowiedzi `initialized`; przekroczenie czasu albo awaria → `LspError timeout`/`not_found`, proces zamknięty.
28. `request`: identyfikatory rosnące; odpowiedź z `error` → `LspError invalid_argument` z komunikatem serwera; brak odpowiedzi w `timeout` → `LspError timeout` „Language server did not answer <method> within <t> s.”; zakończony proces → `LspError not_found` z ostatnimi 3 wierszami stderr; żądanie do klienta bez procesu → `LspError not_found` „Language server is not running.”.
29. Żądania serwera: `workspace/configuration` → wartości z bezpiecznych ustawień serwera (sekcja `rust-analyzer.procMacro` → `{enable:false}`, obca sekcja → null); `workspace/workspaceFolders` → korzeń; inne → `null`. Powiadomienia serwera bez `id` są ignorowane poza `publishDiagnostics`.
30. Zapis do serwera przez kolejkę: serwer nieczytający nie blokuje wywołania; kolejka pełna (512) → `LspError timeout` „Language server is not receiving data (write queue is full).”; zapis po zamknięciu stdin → `LspError not_found`.
31. `syncDocument`: pierwszy raz `didOpen` (wersja 1), zmieniona treść na dysku → `didChange` z pełną treścią i wersją +1 oraz wyczyszczeniem diagnostyki URI, niezmieniona → bez powiadomienia; plik nieczytelny/za duży → `LspError too_large`.
32. `diagnostics(uri, timeout)`: przy `diagnosticProvider` żądanie `textDocument/diagnostic` (lista `items`), błąd żądania → przejście do oczekiwania; oczekiwanie na `publishDiagnostics` do `timeout`, brak → pusta lista.
33. `close()`: `shutdown` + `exit`, odczekanie `CLOSE_GRACE_S`, SIGTERM i SIGKILL całej grupy procesów (potomkowie), idempotentne.
34. Pula: jeden klient na parę (język, korzeń); martwy klient zamykany i zastępowany; brak serwera dla języka → `LspError not_found` „No language server for <język> on this host.”.
35. Pula: limit `MAX_SERVERS` (co najmniej 1; wartość niepoprawna → domyślna) — najdawniej używany serwer jest wyjmowany i zamykany poza blokadą puli.
36. Pula: `reap(now)` zamyka klientów bezczynnych dłużej niż `IDLE_S` oraz martwych i zwraca liczbę zamkniętych; wątek wygaszania uruchamiany przy pierwszym użyciu, odstęp `min(REAP_INTERVAL_S, max(0.05, IDLE_S/4))`; `shutdown()` zamyka wszystko i jest idempotentny.
37. Start serwera jest zapisywany w dzienniku zdarzeń puli (`lsp_start`, język, nazwa serwera).

### D. Operacje przez serwer i normalizacja
38. Kolumny: `toLspColumn(text, column)` zamienia kolumnę od 1 (znaki) na jednostki UTF-16 od 0 (`a😀bc`: 1→0, 3→3); `fromLspColumn` odwrotnie (0→1, 3→3, 99→len+1).
39. `normalizeLocations`: `Location`, `Location[]`, `LocationLink[]` (`targetUri`, `targetSelectionRange`) → {path, line, column, end_line, end_column, text (wiersz przycięty do 200 znaków)}; wpisy niebędące obiektami pomijane; `null` → pusta lista.
40. `hoverText`: `contents` jako napis, `MarkupContent`, `MarkedString` albo lista → fragmenty niepuste połączone podwójnym nowym wierszem; `null` → pusty napis.
41. `normalizeSymbols`: hierarchia `DocumentSymbol[]` → płaska lista z kontenerem `A` → `A.B`, pozycja z `selectionRange`, koniec z `range`, `detail`; `SymbolInformation[]` z `location.uri` i `containerName`; nieznany `kind` (np. 999) → `variable`; `kind` wg tabeli LSP (5 class, 6 method, 12 function, 13 variable, 14 constant, 11 interface, 23 struct, 10 enum, 26 type, 7/8/20/22 field, 2–4/19 module).
42. `normalizeDiagnostics`: {line, column, severity (1 error, 2 warning, 3 information, 4 hint; brak → error), message (przycięty do 500), source, code jako napis (brak → pusty)}.
43. `definition`/`references` z serwera → `locations` ograniczone `limit`, `count` = min, `total` = wszystkie; `references` z `context.includeDeclaration`; pusta odpowiedź → `locations: []`.
44. `document_symbols` przez serwer po `syncDocument`; `workspace_symbols` przez `workspace/symbol` bez synchronizacji.
45. `diagnostics` przez serwer: `syncDocument`, potem `client.diagnostics(uri, timeout_s)`.
46. Błąd serwera `invalid_argument` (odpowiedź `error`) przerywa operację jako `invalid_argument`; inne błędy klienta (timeout, awaria, start nieudany) → przejście do analizy lokalnej z `warning` „Language server unavailable (<powód>); local analysis used.”.
47. Wynik niesie `server` (nazwa polecenia) tylko dla `analysis=lsp`, inaczej pusty napis.

### E. Analiza lokalna (bez serwera)
48. `document_symbols` → `fileSymbols`: Python → `ast` (parser wcięć: klasy, funkcje, metody, pola klas, stałe `NAZWA` pisane wielkimi literami, zmienne; kontener zagnieżdżony `A.B`; `detail` `def run(self, value, *rest, key)` / `async def load(path)`; `end_line` końca bloku; błąd składni, znak zerowy → pusta lista; przypisania krotkowe i pętle pomijane), inne języki → `ctags` (gdy dostępny i coś zwrócił), potem reguły regex (javascript, typescript = javascript + interface/type/enum, go, rust, c, cpp = c + class); język bez reguł → pusta lista i źródło `none`.
49. `workspace_symbols` → `search(root, query)` z indeksu lokalnego (`analysis=index`).
50. Plik nieczytelny albo większy niż `MAX_FILE_BYTES` → `too_large` „File is unreadable or larger than N bytes.”.
51. `definition`/`hover`/`references` lokalnie: `wordAt(text, line, column)` (identyfikator na pozycji albo tuż przed nią; `$` dozwolone); brak identyfikatora → `no_match` „No identifier at line L, column C.”.
52. `references` lokalnie → `findUses` (całe słowo, granice `[\w$]`), `analysis=text`, `word` w wyniku, limit pozycji.
53. `definition` lokalnie → `search(mode=exact)`; brak → `not_found` „Definition of <word> not found in local index.” z podpowiedzią „No language server; use SearchContent or SearchCode.”; trafienia → lokalizacje z `column 1` i tekstem wiersza.
54. `hover` lokalnie → `kind detail|name — path:line` pierwszej definicji (`analysis=index`).
55. `diagnostics` lokalnie: tylko Python (`python3 -I` `ast.parse`): poprawny → pusta lista `analysis=ast`; błąd składni → jedna pozycja {line, column, severity error, message, source ast}; inny język → `not_found` „No language server for <język>; diagnostics unavailable.” z podpowiedzią „Run the compiler or linter through Bash.”; brak `python3` → `not_found`.
56. `limit` obcina symbole z `total` większym niż `count`.

### F. Indeks lokalny i SearchCode
57. `iterFiles`: tylko pliki z obsługiwanym rozszerzeniem, posortowane, bez katalogów `.git .hg .svn node_modules __pycache__ .venv venv .tox .mypy_cache .pytest_cache dist build target .worktrees .idea .vscode`, bez chronionych, tylko zwykłe pliki do `MAX_FILE_BYTES` (potoki FIFO i urządzenia pomijane bez blokady), najwyżej `MAX_FILES`; `root` będący plikiem → `[root]`; `language` zawęża; `glob` dopasowuje ścieżkę względną albo nazwę (`sample.*`, `web/*.js`).
58. `readText`: zwykły plik do limitu → tekst UTF-8 (znaki niepoprawne zastępowane); FIFO, urządzenie, brak pliku, za duży → `null`.
59. `index`: Python przez `ast` (licznik `sources.ast`), reszta przez `ctags` jednym procesem (`sources.ctags` = liczba plików), a gdy ctags brak albo nic nie zwrócił → regex per plik (`sources.regex`); zwraca też flagę `files_capped` gdy osiągnięto `MAX_FILES`.
60. `ctagsSymbols`: `ctags --output-format=json --fields=+nKSes --sort=no -f - -L -` z listą plików na stdin, timeout `CTAGS_TIMEOUT_S`; wiersze nie-JSON i `_type != tag` pomijane; błąd uruchomienia/timeout → pusta lista; pusta lista plików → pusta lista.
61. `normalizeKind`: małe litery, przycięcie, aliasy (member→method, func/def→function, var→variable, const→constant, namespace/package→module, typedef→type, trait→interface, macro→constant, property→field).
62. `matches`: substring bez rozróżniania wielkości (domyślnie), prefix bez rozróżniania, exact, regex (`RegExp.test`); puste query pasuje do wszystkiego.
63. Porządek wyników `search`: dokładne dopasowania, potem prefiksowe, potem reszta; dalej ścieżka i wiersz; `total` to liczba wszystkich trafień, `truncated` gdy więcej niż `limit`.
64. `SearchCode` z `language` i dostępnym serwerem oraz `match=substring` → zapytanie `workspace_symbols` przez serwer (`analysis=lsp`), filtr `kind`; brak wyników, błąd operacji (`ToolError`), brak zgody `exec` albo brak serwera → indeks lokalny (`analysis=index`); awaria serwera w trakcie operacji daje symbole z analizy lokalnej operacji pod etykietą `analysis=lsp`, jak w pierwowzorze (`_server_search` nie sprawdza pola `analysis`); `match` inny niż substring omija serwer.
65. `SearchCode` tekst: `ścieżka_względna:wiersz kind nazwa (kontener)`; brak → „No symbols.”; `total > count` → „…showing N of M; narrow query, kind or path or raise limit.”; `files_capped` → „warning: only N files were searched.”.
66. `Lsp` tekst: pozycje `ścieżka:wiersz:kolumna tekst`; symbole jak wyżej; diagnostyka `wiersz:kolumna severity message [code]`; brak → „No results.”; hover pusty → „No hover information.”; `warning` dołączane jako „warning: …”.
67. Ścieżki w tekście są względne wobec `root`, gdy leżą pod nim; inaczej bezwzględne.
68. `hits` w danych: `{count, first: [„plik:wiersz” × PREVIEW_FIRST]}` (odpowiednik zdarzenia podglądu `search` pierwowzoru).
69. Widok: `Lsp` → tabela (kolumny zależne od rodzaju pozycji) albo panel hover; `SearchCode` → tabela symboli; przy ostrzeżeniu dodatkowy węzeł markdown z `severity warning`.

### G. Decyzje portu
- Zdarzenia podglądu operatora (`preview.emit`) nie istnieją w tym repozytorium; ich treść (`hits`, `pattern`, `path`, `analysis`) trafia do `data`.
- Komunikaty wyniku i błędów są po angielsku (standard kodu), o tej samej strukturze co w pierwowzorze.
- Analiza Pythona `ast` jest zastąpiona parserem wcięć w TypeScript dla symboli (bez zależności od interpretera) i `python3 -I` dla kontroli składni (`diagnostics`); etykieta `analysis=ast` zachowana.
- Proces serwera uruchamia `node:child_process.spawn` z `detached: true` (osobna grupa procesów), aby `close()` mogło zakończyć potomków.
- Uruchomienie serwera języka, `ctags` i `python3` jest bramkowane `ctx.permission` (`exec`); `deny` i `ask` bez zgody oznaczają analizę bez procesu zewnętrznego.
