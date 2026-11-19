<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Podsystem narzędzi `vm` — maszyny wirtualne Danaco

Port programu `vm` serwera MCP Danaco (`/danaco-nexus/danaco-projects/danaco-code-mcp/vm`) do narzędzi wbudowanych
Danaco Code. Podsystem wystawia narzędzie `VmCatalog` oraz 42 narzędzia pul `Vm<Pula><Operacja>` dla pul `windows`,
`android`, `linux` i `design-studio`. Narzędzia pul powstają z tabeli danych (pula × operacja) i fabryki definicji,
a każda operacja wywołuje klienta `danaco-vm [--zadanie ID] <pula> <operacja> …`. Sesja maszyny jest jednorazowa:
po `Stop` maszyna i jej dane znikają, więc wyniki pobiera się narzędziem `Get` wcześniej.

Katalog kodu: `src/tools/vm/`; testy: `tests/tools/vm/`; zmienne: grupa `TOOLS_VM`
(`DANACO_CODE_CLI_TOOLS_VM` jako zmienna główna, `DANACO_TOOLS_VM_<NAZWA>` jako zmienne podrzędne).

## Tabela narzędzi

Pole `job` (napis, do `JOB_MAX_CHARS` znaków, domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI) występuje
w każdym narzędziu puli poza `Info`. Pole `profile` (wyliczenie `graphics|web|3d|animation|video`) występuje w każdym
narzędziu puli `design-studio` poza `Info`; przy `Start` jest wymagane. Kolumna „wynik” podaje rodzaj widoku i tekst.

| Narzędzie | Pule | Parametry (typ, domyślna) | Wynik |
|---|---|---|---|
| `VmCatalog` | — | `pool` (string, brak), `include_skill` (boolean, true; tylko z `pool`) | markdown: wykaz maszyn albo szczegóły puli ze skillem; `data.links` z odnośnikami do skilli i `vms.json` |
| `Vm<P>Info` | wszystkie | `include_skill` (boolean, true) | panel: opis puli z `vms.json`, ścieżka skilla, treść SKILL.md |
| `Vm<P>Status` | wszystkie | `job`, [`profile`] | panel: wyjście `danaco-vm stan`; zdarzenie podglądu `ok`/`error` |
| `Vm<P>Start` | wszystkie | `job`, `wait_s` (integer 0–86400, brak); android: `profile` (`phone|tablet`); design-studio: `profile` i `project` (string ≤4096) wymagane | panel: wyjście `start`; zdarzenia `running` → `ok`/`error` |
| `Vm<P>Stop` | wszystkie | `job`, [`profile`] | panel: wyjście `stop`; zdarzenie `stopped`/`error` |
| `Vm<P>Exec` | wszystkie | `job`, `command` (string 1–20000, wymagane), `timeout_s` (integer 1–7200, brak); windows: `desktop` (boolean, false); [`profile`] | panel: `exit code: N` i wyjście polecenia |
| `Vm<P>Upload` | wszystkie | `job`, `source_dir` (string ≤4096, wymagane), `replace` (boolean, false), [`profile`] | panel: wyjście `przeslij` |
| `Vm<P>Get` | wszystkie | `job`, `paths` (array 1–100 napisów, wymagane), `target_dir` (string ≤4096, wymagane), [`profile`] | panel: wyjście `pobierz` |
| `Vm<P>Screenshot` | windows, android, design-studio | `job`, `path` (string ≤4096, domyślnie plik w `$TMPDIR`), [`profile`] | preview (obraz PNG, `file://`), tekst z wierszem `screenshot: <ścieżka>`; `data.image` (base64) do `IMAGE_LIMIT_BYTES`; zdarzenie z polem `screenshot` |
| `Vm<P>Input` | windows, android, design-studio | `job`, `actions` (array 1–50 obiektów, wymagane), [`profile`] | panel: wyjście `vnc` (windows, design-studio) albo kolejnych poleceń dotyku (android) |
| `VmAndroidInstall` | android | `job`, `file` (string ≤4096, wymagane) | panel: wyjście `instaluj` |
| `VmAndroidRun` | android | `job`, `package` (string ≤300, wymagane), `activity` (string ≤300, brak) | panel: wyjście `uruchom` |
| `VmAndroidUi` | android | `job` | panel: wyjście `ui` |
| `VmAndroidLogcat` | android | `job`, `package` (string ≤300), `lines` (integer 1–100000), `filter` (string ≤500) | log: wiersze dziennika |
| `VmDesignStudioSheet` | design-studio | `job`, `target` (string ≤4096) albo `state` (boolean, false) — dokładnie jedno; `file` (string ≤4096), `wait_s` (integer 0–3600), `profile` | panel: JSON arkusza; zdarzenie z polem `sheet` |
| `VmDesignStudioRender` | design-studio | `job`; dokładnie jedno z: `path` (string ≤4096), `list` (boolean), `cancel_id` (string ≤120), `fetch_id` (string ≤120) + `target_dir`; opcje `all`, `wait_s` (0–86400), `samples` (1–100000), `resolution` (≤20), `frames` (≤40), `format` (`png|exr|mp4|webm|mov`), `quality` (`draft|looks|delivery`), `fps` (1–240), `crf` (0–63); `profile` | panel: wyjście `renderuj` |
| `VmDesignStudioPreview` | design-studio | `job`, `profile` | panel: tunel i adres noVNC; zdarzenie z polem `url` |
| `VmDesignStudioProfile` | design-studio | `job`, `new_profile` (wyliczenie, wymagane), `profile` | panel: wyjście `zmien-profil` |

Operacje pul: windows — info, status, start, stop, exec, upload, get, screenshot, input (9); android — jak windows
oraz install, run, ui, logcat (13); linux — info, status, start, stop, exec, upload, get (7); design-studio — jak windows
oraz sheet, render, preview, profile (13). Razem 42 narzędzia pul i `VmCatalog` = 43.

## Zmienne grupy `TOOLS_VM`

| Zmienna | Domyślna | Znaczenie |
|---|---|---|
| `DANACO_TOOLS_VM_CLIENT` | `danaco-vm` | nazwa polecenia klienta pul |
| `DANACO_TOOLS_VM_RESULT_LIMIT` | 10000 | znaków wyniku narzędzia; reszta trafia do pliku w `$TMPDIR` |
| `DANACO_TOOLS_VM_IMAGE_LIMIT_BYTES` | 3000000 | największy zrzut dołączany jako obraz base64 |
| `DANACO_TOOLS_VM_SUMMARY_CHARS` | 160 | znaków opisu zdarzenia podglądu |
| `DANACO_TOOLS_VM_JOB_MAX_CHARS` | 120 | długość pola `job` |
| `DANACO_TOOLS_VM_JOB_SESSION_CHARS` | 8 | znaków identyfikatora sesji w domyślnym `job` |
| `DANACO_TOOLS_VM_TEXT_MAX_CHARS` | 4096 | domyślna długość pól tekstowych (ścieżki) |
| `DANACO_TOOLS_VM_COMMAND_MAX_CHARS` | 20000 | długość pola `command` |
| `DANACO_TOOLS_VM_PATHS_MAX` | 100 | liczba ścieżek w `Get` |
| `DANACO_TOOLS_VM_ACTIONS_MAX` | 50 | liczba akcji w `Input` |
| `DANACO_TOOLS_VM_COORDINATE_MAX` | 10000 | największa współrzędna akcji |
| `DANACO_TOOLS_VM_WAIT_MAX_S` | 86400 | największe `wait_s` dla `Start` i `Render` |
| `DANACO_TOOLS_VM_SHEET_WAIT_MAX_S` | 3600 | największe `wait_s` dla `Sheet` |
| `DANACO_TOOLS_VM_EXEC_TIMEOUT_MAX_S` | 7200 | największe `timeout_s` dla `Exec` |
| `DANACO_TOOLS_VM_EXEC_TIMEOUT_DEFAULT_S` | 1800 | czas klienta `Exec` bez `timeout_s` (plus margines) |
| `DANACO_TOOLS_VM_CLIENT_MARGIN_S` | 60 | margines czasu klienta ponad `timeout_s` w `Exec` |
| `DANACO_TOOLS_VM_STATUS_TIMEOUT_S` | 60 | czas klienta `Status` |
| `DANACO_TOOLS_VM_START_TIMEOUT_S` | 300 | czas klienta `Start` (plus `wait_s`) |
| `DANACO_TOOLS_VM_STOP_TIMEOUT_S` | 120 | czas klienta `Stop` |
| `DANACO_TOOLS_VM_TRANSFER_TIMEOUT_S` | 1800 | czas klienta `Upload` i `Get` |
| `DANACO_TOOLS_VM_INSTALL_TIMEOUT_S` | 900 | czas klienta `Install` |
| `DANACO_TOOLS_VM_RUN_TIMEOUT_S` | 300 | czas klienta `Run`, `Logcat`, `Profile` i `Input` (vnc) |
| `DANACO_TOOLS_VM_SHORT_TIMEOUT_S` | 120 | czas klienta `Ui`, `Screenshot`, `Preview` |
| `DANACO_TOOLS_VM_TOUCH_TIMEOUT_S` | 60 | czas klienta jednej akcji dotyku (android) |
| `DANACO_TOOLS_VM_RENDER_TIMEOUT_S` | 600 | czas klienta `Render` |
| `DANACO_TOOLS_VM_SHEET_WAIT_DEFAULT_S` | 90 | domyślne czekanie `Sheet` |
| `DANACO_TOOLS_VM_SHEET_MARGIN_S` | 120 | margines czasu klienta `Sheet` ponad czekanie |
| `DANACO_TOOLS_VM_PAUSE_MAX_S` | 60 | największa pauza akcji `pause` |
| `DANACO_TOOLS_VM_LOGCAT_LINES_MAX` | 100000 | największa liczba linii `Logcat` |
| `DANACO_TOOLS_VM_SAMPLES_MAX` | 100000 | największa liczba próbek renderu |
| `DANACO_TOOLS_VM_FPS_MAX` | 240 | największe `fps` |
| `DANACO_TOOLS_VM_CRF_MAX` | 63 | największe `crf` |
| `DANACO_TOOLS_VM_PAUSE_DEFAULT_S` | 1 | domyślny czas akcji `pause` |
| `DANACO_TOOLS_VM_CLICK_BUTTON_MAX` | 3 | największy numer przycisku akcji `click` |
| `DANACO_TOOLS_VM_TYPE_MAX_CHARS` | 5000 | długość tekstu akcji `type` i `paste` (vnc) |
| `DANACO_TOOLS_VM_TOUCH_TYPE_MAX_CHARS` | 2000 | długość tekstu akcji `type` (android) |
| `DANACO_TOOLS_VM_KEY_MAX_CHARS` | 60 | długość nazwy klawisza i nazwy puli w `VmCatalog` |
| `DANACO_TOOLS_VM_PACKAGE_MAX_CHARS` | 300 | długość pól `package` i `activity` |
| `DANACO_TOOLS_VM_FILTER_MAX_CHARS` | 500 | długość pola `filter` |
| `DANACO_TOOLS_VM_PROFILE_MAX_CHARS` | 40 | długość pól `profile` i `new_profile` |
| `DANACO_TOOLS_VM_ANDROID_PROFILE_MAX_CHARS` | 20 | długość pola `profile` puli android |
| `DANACO_TOOLS_VM_FRAMES_MAX_CHARS` | 40 | długość pola `frames` |
| `DANACO_TOOLS_VM_RESOLUTION_MAX_CHARS` | 20 | długość pola `resolution` |
| `DANACO_TOOLS_VM_FORMAT_MAX_CHARS` | 10 | długość pola `format` |
| `DANACO_TOOLS_VM_QUALITY_MAX_CHARS` | 20 | długość pola `quality` |
| `DANACO_TOOLS_VM_TIMEOUT_EXIT_CODE` | 124 | kod wyniku po przekroczeniu czasu klienta |
| `DANACO_TOOLS_VM_MISSING_CLIENT_EXIT_CODE` | 127 | kod wyniku przy braku polecenia klienta |
| `DANACO_TOOLS_VM_CATALOG_DIR` | brak | katalog programów z `vms.json` i skillami (odpowiednik `DANACO_CATALOG`) |
| `DANACO_TOOLS_VM_CATALOG_MODE` | brak (`local`, gdy nazwa hosta równa `NEXUS_HOST`, inaczej `remote`) | tryb katalogu (odpowiednik `DANACO_PROGRAMS_MODE`) |
| `DANACO_TOOLS_VM_NEXUS_HOST` | `danaco-nexus` | nazwa hosta nexusa |
| `DANACO_TOOLS_VM_NEXUS_CATALOG` | `/danaco-nexus/danaco-programs/catalog` | katalog programów na nexusie |
| `DANACO_TOOLS_VM_GROUP_LIMIT` | 500 | znaków opisu maszyny w wykazie |
| `DANACO_TOOLS_VM_SKILL_MARGIN` | 700 | zapas znaków na nagłówek skilla w szczegółach puli |
| `DANACO_TOOLS_VM_SKILL_MIN_ROOM` | 1000 | najmniejsza liczba znaków skilla w szczegółach puli |
| `DANACO_TOOLS_VM_PREVIEW_ENABLED` | true | emisja zdarzeń podglądu operatora |
| `DANACO_TOOLS_VM_SYNC_INTERVAL_S` | 600 | odstęp odświeżeń własnej kopii katalogu po udanej synchronizacji (s) |
| `DANACO_TOOLS_VM_SYNC_RETRY_S` | 180 | odstęp ponowienia synchronizacji po porażce albo braku zgody (s) |
| `DANACO_TOOLS_VM_SYNC_TIMEOUT_S` | 300 | limit czasu polecenia `rsync` (s) |

Środowisko jest wyłącznie przekazywane: narzędzie czyta `context.env` przy każdym wywołaniu i podaje je w dół jako
parametr; `buildVmTools(env)` używa środowiska tylko do limitów w schematach wejścia, a `VM_TOOLS` ma schematy
o limitach domyślnych. Zmienne spoza grupy czytane z przekazanego środowiska: `DANACO_ASSIGNMENT` (plik przydziału),
`DANACO_CODE_CLI_SESSION_ID` (domyślny `job`), `DANACO_TOOLS_FILES_PATHS_PROTECTED` (ścieżki chronione, rozdzielone
dwukropkami), `DANACO_CODE_CLI_TOOLS_PROGRAMS` (zmienna główna programu Programs: wzmianka o `ProgramsDescribe`
i własna kopia katalogu), `TMPDIR` (dalej `TEMP`, `TMP`, na końcu `/tmp`), `PATH`, `XDG_CACHE_HOME`, `HOME` (bez niej
katalog domowy z wpisu konta w systemie).

## Zachowania i przypadki brzegowe

### Nazwy, katalog narzędzi i przydział

1. Nazwa narzędzia to `Vm` + pula + operacja w PascalCase: `VmDesignStudioScreenshot`, `VmWindowsInfo`.
2. Lista narzędzi: `VmCatalog` pierwszy, potem pule w kolejności windows, android, linux, design-studio, a w puli
   operacje w kolejności info, status, start, stop, exec, upload, get, screenshot, input, install, run, ui, logcat,
   sheet, render, preview, profile. Razem 43 narzędzia.
3. Pula bez grafiki (linux) nie ma `Screenshot` ani `Input`; wywołanie `VmLinuxScreenshot` to nieznane narzędzie.
4. Przydział maszyn: `DANACO_ASSIGNMENT` wskazuje plik JSON z sekcją `vms` (`{"zones": [...], "all": false}`). Brak
   zmiennej albo brak sekcji `vms` = wszystkie pule; `all: true` = wszystkie pule; nazwa grupy (np. `design-studio`
   w `vms.json`) obejmuje wszystkie jej pule.
5. Plik przydziału nieczytelny, niepoprawny JSON, `vms` niebędące obiektem, `zones` niebędące listą napisów albo
   `all` niebędące wartością logiczną zamyka wszystkie pule (zostaje tylko `VmCatalog`). Wykaz widoczny w przydziale
   zwraca `visibleVmTools(env)`; `VM_TOOLS` i `registerVm` obejmują wszystkie narzędzia, a przydział jest
   sprawdzany przy każdym wywołaniu (p. 7).
6. Plik przydziału jest czytany przy każdym wywołaniu, więc zmiana działa bez restartu.
7. Wywołanie narzędzia puli spoza przydziału kończy się błędem `forbidden` bez wywołania klienta i bez zdarzenia podglądu.

### Argumenty

8. Pole tekstowe puste albo brak = brak wartości; pole wymagane puste → `invalid_argument` „field X is required”.
9. Pole tekstowe dłuższe niż limit (domyślnie 4096; `job` 120; `command` 20000; `package`/`activity` 300; `filter` 500;
   `cancel_id`/`fetch_id` 120; `frames` 40; `resolution` 20; `format` 10; `quality` 20) → `invalid_argument`.
10. Pole całkowite przyjmuje liczbę całkowitą albo napis z cyframi (również ze znakiem minus); wartość logiczna, ułamek
    i wartość spoza zakresu → `invalid_argument` „must be an integer from L to H”.
11. Pole logiczne przyjmuje wyłącznie `true`/`false`.
12. Ścieżka (`paths[]`, `project`, `file`, `package`, `activity`, `cancel_id`, `fetch_id`, wartości opcji renderu) musi być
    niepustym napisem i nie może zaczynać się od `-` (ochrona przed wstrzyknięciem flagi klienta).
13. Ścieżka po stronie serwera (`source_dir` — odczyt; `target_dir`, `target`, `path` zrzutu — zapis) przechodzi kontrolę
    ścieżek chronionych: ścieżka chroniona → `invalid_argument` „field X: protected path, access denied by policy” bez
    wywołania klienta.
14. Ścieżki chronione: wpisy `DANACO_TOOLS_FILES_PATHS_PROTECTED` (dwukropki), człony `.sekrety`, `.ssh`, `.gnupg`,
    pliki `.env`, `.env.*` (poza szablonami `.example`, `.sample`, `.template`, `.dist`, `.tpl`), `*.env`, drzewo `/root`,
    `/etc/shadow`, `/etc/gshadow`; ścieżka pusta albo ze znakiem zerowym jest chroniona; porównanie na postaci leksykalnej
    i rozwiązanej (dowiązania).
15. Pole spoza schematu → `invalid_argument` (schemat `additionalProperties: false`).
16. `profile` (design-studio) przyjmuje `graphics|web|3d|animation|video` i jest tłumaczone na `--profil
    grafika|strony|3d|animacja|wideo`; inna wartość → `invalid_argument`.
17. `profile` (android, tylko `Start`) przyjmuje `phone|tablet` → `--profil telefon|tablet`.

### Identyfikator zadania i polecenie klienta

18. `job` jawny trafia jako `--zadanie <job>` przed nazwą puli.
19. Bez `job`: 8 pierwszych znaków `DANACO_CODE_CLI_SESSION_ID` — wartości UUID bez odstępów i małymi literami,
    inaczej surowej wartości tej zmiennej.
20. Bez `job` i bez zmiennych sesji polecenie nie ma `--zadanie`.
21. Polecenie: `danaco-vm [--zadanie ID] <pula> <operacja> …`, stdin zamknięty, środowisko procesu z listy dozwolonej:
    `PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LANGUAGE`, `LC_ALL`, `TERM`, `TZ`, `TMPDIR`, `SHELL`, `XDG_CACHE_HOME`,
    `XDG_RUNTIME_DIR` i zmienne `LC_*`, bez nazw niosących poświadczenia (TOKEN, SECRET, PASSWORD, PASSWD, CREDENTIAL,
    API_KEY, APIKEY, PRIVATE_KEY, AUTH).
22. Czasownik `exec`: windows `ssh`, pozostałe `shell`. `status` = `stan`, `get` = `pobierz`, `upload` = `przeslij`,
    `install` = `instaluj`, `run` = `uruchom`, `render` = `renderuj`, `sheet` = `arkusz`, `preview` = `podglad`,
    `profile` = `zmien-profil`, `screenshot` = `ekran`, `input` = `vnc` albo `dotknij|przesun|pisz|klawisz`.
23. Przekroczenie czasu klienta → kod 124 i tekst „client time limit exceeded (N s)” z częściowym stdout.
24. Brak polecenia `danaco-vm` w PATH → kod 127 i tekst „danaco-vm command not found in PATH”; wynik jest błędem
    (`isError`), nie wyjątkiem.
25. stdout i stderr są łączone (stderr po stdout, rozdzielone nowym wierszem).
26. Kod wyjścia różny od zera → tekst zaczyna się od `exit code: N` i wynik ma `isError: true`; kod 0 → sam tekst
    wyjścia albo `exit code: 0`, gdy wyjście puste.
27. Wynik dłuższy niż `RESULT_LIMIT` jest ucięty, a całość zapisana w pliku `$TMPDIR/danaco-vm-<pula>-<etykieta>-<czas>-
    <los>.txt`; dopisek „[result truncated to N characters; full text: <ścieżka>]”; gdy zapis się nie powiedzie —
    „[result truncated; saving the full text failed]”. Dwa kolejne pliki mają różne nazwy.

### Operacje

28. `Status`: `stan`, czas 60 s; design-studio dokłada `--profil`.
29. `Start`: `start [--czekaj N] [--profil P] [--projekt DIR]`; czas klienta 300 s + `wait_s`; android bez `profile`
    nie dokłada `--profil`; design-studio bez `profile` albo `project` → `invalid_argument` „design-studio start
    requires profile and project”.
30. `Stop`: `stop`, czas 120 s; design-studio dokłada `--profil`.
31. `Exec`: `<ssh|shell> <command> [--czas N] [--pulpit] [--profil P]`; czas klienta `(timeout_s ?? 1800) + 60`;
    `--pulpit` tylko dla windows przy `desktop: true`.
32. `Get`: `pobierz <paths…> --do <target_dir> [--profil P]`, czas 1800 s; `paths` puste albo >100 → `invalid_argument`
    „field paths must be a list of 1 to 100 paths”.
33. `Upload`: `przeslij <source_dir> [--zastap] [--profil P]`, czas 1800 s.
34. `Install`: `instaluj <file>`, czas 900 s. `Run`: `uruchom <package> [activity]`, czas 300 s. `Ui`: `ui`, czas 120 s.
35. `Logcat`: `logcat [package] [--linie N] [--filtr F]`, czas 300 s; wynik jako widok logu.
36. `Render`: dokładnie jedno z `path`, `list`, `cancel_id`, `fetch_id`; inaczej `invalid_argument` „provide exactly one
    of: path, list, cancel_id, fetch_id”. `list` → `renderuj --lista [--wszystkie] [--czekaj N]`; `cancel_id` →
    `--anuluj ID`; `fetch_id` → `--pobierz ID --do <target_dir>` (`target_dir` wymagany i kontrolowany); `path` →
    `renderuj <path> [--probki N] [--rozdzielczosc WxH] [--klatki A-B] [--format F] [--jakosc Q] [--fps N] [--crf N]`;
    `format` poza `png|exr|mp4|webm|mov` i `quality` poza `draft|looks|delivery` → `invalid_argument`; czas 600 s.
37. `Sheet`: dokładnie jedno z `target` i `state: true`, inaczej `invalid_argument`; `--stan` albo `--do <target>`;
    `--plik <file>`, `--czekaj N`; czas klienta `(wait_s ?? 90) + 120`.
38. `Preview`: `podglad [--profil P]`, czas 120 s. `Profile`: `zmien-profil <P> [--profil Q]`, czas 300 s; `new_profile`
    poza wyliczeniem → `invalid_argument`.
39. `Screenshot`: `ekran <path> [--profil P]`, czas 120 s; bez `path` plik `$TMPDIR/danaco-vm-<pula>-screenshot-<czas>-
    <los>.png` (trzy kolejne wywołania dają trzy różne pliki); przy powodzeniu tekst kończy wiersz `screenshot: <ścieżka>`,
    a plik PNG do `IMAGE_LIMIT_BYTES` trafia do `data.image` (base64, `image/png`); plik nieczytelny albo większy →
    sam tekst; przy kodzie ≠ 0 zwykły wynik błędu bez obrazu.
40. `Input` (windows, design-studio): `vnc` + tokeny akcji: `move x y`, `click button` (1–3, domyślnie 1), `type text`,
    `paste text` (≤5000), `key key` (≤60), `pause seconds` (0–60, domyślnie 1); akcja bez `action` z listy → `invalid_argument`;
    czas 300 s.
41. `Input` (android): każda akcja osobnym poleceniem `dotknij x y`, `przesun x y x2 y2`, `pisz text` (≤2000),
    `klawisz key` (≤60); czas 60 s na akcję; wynik to wiersze `<polecenie>: code N` z wyjściem; pierwszy kod ≠ 0
    przerywa resztę akcji i daje `isError`.
42. `actions` puste albo >50 → `invalid_argument` „field actions must be a list of 1 to 50 actions”.
43. `Info`: czyta `vms.json` z katalogu programów (grupa puli albo sama pula); dla każdej maszyny wiersz
    `Pool <nazwa>: <system>, slots: N, skill: <skill>` oraz `description`, `limits`, `role_limits`, `permissions`,
    `profiles`; brak pliku → „machine listing (vms.json) unavailable: …”; zawsze wiersz ze ścieżką SKILL.md i skillem
    wspólnym `maszyny-wirtualne`; `include_skill: true` dokłada `--- SKILL ---` i treść; skill nieczytelny → „skill
    unreadable: …”. Wynik przycięty jak w p. 27.

### Podgląd operatora

44. Zdarzenia podglądu emitują wyłącznie `status`, `start`, `stop`, `screenshot`, `sheet`, `preview`; `exec`, `upload`,
    `get`, `info` i pozostałe nie emitują nic.
45. Zdarzenie: `kind: "vm"`, `tool` (nazwa narzędzia), `family: "Vm"`, `state`, `target` = `<pula>/<job>` (sama pula
    bez job), `summary` = wyjście klienta w jednym wierszu do 160 znaków (ucięte na granicy słowa z wielokropkiem).
46. `Start` emituje najpierw `running` („starting session, waiting for a slot”), a po odpowiedzi klienta `ok` albo `error`.
47. `Stop` udany → `stopped`; kod ≠ 0 → `error`. Inne operacje: `ok` albo `error`.
48. `Screenshot` dokłada `screenshot` (ścieżka z wiersza `screenshot:` wyjścia albo z pola `path`); `Preview` dokłada
    `url` (pierwszy adres `http(s)://` z wyjścia, bez końcowych `.,;)`); `Sheet` dokłada `sheet` (pole `target`).
49. Błąd argumentów nie emituje zdarzeń. Wyłączenie `DANACO_TOOLS_VM_PREVIEW_ENABLED=0` wyłącza emisję.
50. Zdarzenia trafiają przez `ctx.emit` jako widok `keyvalue` z identyfikatorem `vm-preview`, a ostatnie zdarzenie
    także do `data.preview` wyniku.

### Uprawnienia

51. Operacje `start`, `stop`, `exec`, `input`, `install`, `run`, `render`, `profile` proszą bramkę o zgodę ze skutkiem
    `exec`; `upload`, `get`, `screenshot`, `sheet` ze skutkiem `write`; `info`, `status`, `ui`, `logcat`, `preview`
    i `VmCatalog` są odczytem bez pytania.
52. Decyzja `deny` → `permission_denied` z powodem; `ask` → `permission_required`; klient nie jest wywoływany.
    `updatedInput` zastępuje wejście.

### VmCatalog

53. Bez `pool`: tekst zasad wspólnych (czysty wzorzec, zniknięcie po stop, kolejka priorytetów, obowiązek odczytu skilla)
    i jeden wiersz na maszynę: ``- <pula> — <system>, N slots[, profiles …], skill `…`[, wrapper `…`]: <opis do 500 znaków>``;
    pule wspólnej nazwy (`groups`) tworzą jeden wiersz `- <grupa> — <system>, pools: a (profiles …); b, N slots each,
    skill …: opis`. Nagłówek `Machines (N):`.
54. Wzmianka o `ProgramsDescribe` w zasadach tylko, gdy zmienna główna `DANACO_CODE_CLI_TOOLS_PROGRAMS` nie ma wartości
    wyłączającej (`0`, `false`, `no`, `off`).
55. Wykaz jest ograniczony do przydziału maszyn (p. 4–5): maszyny spoza przydziału nie występują.
56. Brak `vms.json`, niepoprawny JSON albo brak słownika `vms` → tekst „the catalog has no machine listing (vms.json)
    — pools are not described here”.
57. `include_skill` bez `pool` → `invalid_argument` „field include_skill works only together with field pool”.
58. `pool` nieznany (także spoza przydziału) → `invalid_argument` „machine „X” does not exist. Available pools: a, b”
    (lista pul i grup; „none”, gdy pusto); porównanie bez wielkości liter i odstępów.
59. Z `pool` (pula): szczegóły — system, opis, dostęp (`danaco-vm <pula> <operacja>` i wrapper), gniazda z rodzajem i
    rezerwą, zasoby (CPU, RAM), uprawnienia, limity (polecenie, przesłanie, wyniki, program), role (gniazda,
    sesja/bezczynność w `h`, `min`, `s` albo `?`), programy we wzorcu (`template.header`, `template.tools`).
60. Z `pool` (grupa): nagłówek „Shared name `X` covers pools:” z wierszem każdej puli (rodzaj albo system, profile,
    gniazda), a potem pełne szczegóły pierwszej puli.
61. `include_skill: true` (domyślnie) dokłada sekcję `--- SKILL: <ścieżka> ---` z treścią skilla przyciętą do
    `RESULT_LIMIT − długość pokazanych części − SKILL_MARGIN` (nie mniej niż `SKILL_MIN_ROOM`) z dopiskiem
    „[… showing N characters of the skill; full text: <ścieżka>]”; skill nieobecny → „(machine skill `X` unavailable in
    the catalog)”; `include_skill: false` pomija sekcję, a tekst szczegółów jest przedrostkiem wersji ze skillem.
62. Odnośniki (`data.links`): skill każdej puli (jedna pozycja na skill), skill wspólny, `vms.json`; w tej kolejności;
    niezależne od `include_skill`; dla wykazu bez `pool` jedna pozycja `danaco://programs/vms`. Błąd → brak odnośników.
63. Katalog programów: `CATALOG_DIR`, inaczej w trybie `local` `NEXUS_CATALOG`, w trybie `remote`
    `$XDG_CACHE_HOME/danaco-programs/catalog`, a bez `XDG_CACHE_HOME` `$HOME/.cache/danaco-programs/catalog`.
63a. Tryb `remote` z wyłączonym programem Programs: `VmCatalog` przed odczytem wykazu odświeża w tle własną kopię
    (`rsync -a -e "ssh -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=30"` z `NEXUS_HOST:NEXUS_CATALOG/`,
    tylko `vms.json`, `skills/*/SKILL.md` i `skills/*/references/`), gdy znacznik `.synced-vm` jest starszy niż
    `SYNC_INTERVAL_S`, żadne odświeżenie nie trwa i od porażki minęło `SYNC_RETRY_S`. Wywołanie nie czeka na wynik
    i czyta istniejącą kopię. Połączenie wymaga zgody bramki (`network`); brak zgody liczy się jak porażka.
64. Polecenie w tekście wykazu: `command` z `vms.json` (domyślnie `danaco-vm`).
65. Wynik `VmCatalog` dłuższy niż `RESULT_LIMIT` jest ucięty na granicy wiersza z dopiskiem i pełną treścią w pliku.

### Opisy narzędzi

66. Opis narzędzia puli: pierwszy wiersz, pusty wiersz, `# Instructions` z punktami (opis podstawowy, zasada `job`;
    dla `start` i `exec` punkt o odczycie skilla narzędziem `Vm<P>Info`), pusty wiersz, zdanie „Do NOT …” wskazujące
    narzędzie tej samej puli (np. opis `VmLinuxStatus` wskazuje `VmLinuxStart`, `VmAndroidUi` — `VmAndroidInput`).
67. Adnotacje: `info`, `status`, `ui`, `logcat`, `preview` tylko do odczytu; `stop` i `exec` destrukcyjne; reszta zapis.
68. Tytuł narzędzia: `<tytuł operacji> (<pula>)`, np. „Session start (linux)”.

## Różnice względem pierwowzoru

- Zasób MCP `danaco://programs/vms` i bloki `resource_link` nie mają odpowiednika; odnośniki trafiają do `data.links`.
- Odświeżanie własnej kopii katalogu pyta bramkę uprawnień o zgodę na połączenie (kontrakt narzędzi); pierwowzór
  uruchamiał `rsync` bez pytania.
- Pula spoza przydziału kończy wywołanie błędem `ToolError("forbidden")`; pierwowzór zwracał wynik tekstowy ze
  znacznikiem błędu.
- Schemat `VmCatalog` nie zawęża pola `pool` wyliczeniem pul z `vms.json`; nazwę sprawdza samo narzędzie.
- Zmienna sesji ma jedną nazwę `DANACO_CODE_CLI_SESSION_ID`, a wyłącznik programu Programs jedną zmienną główną;
  dawne nazwy zapasowe nie są czytane.
- Komunikaty tekstowe wyników i błędów są po angielsku (standard kodu Danaco Code); flagi i operacje klienta pozostają
  polskie, bo należą do interfejsu `danaco-vm`.
- Maskowanie poświadczeń w wyniku wykonuje rdzeń, nie podsystem (jak w pierwowzorze).
