<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/vm/guides/windows-local.md -->
<!-- Responsibility:   Documents windows-local.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->
# Maszyny wirtualne Code CLI: środowisko `windows`, forma lokalna (`local`)

| Pole | Wartość |
|---|---|
| Ścieżka dokumentu | `native/vm/guides/windows-local.md` · `src/tools/native/vm/guides/windows-local.md` |
| Klasa dokumentu | Specyfikacja |
| Wersja | 1.1.0 |
| Data | 2026-11-20 |
| Status | Obowiązujący |
| Odbiorcy | agent i Operator Danaco Code CLI pracujący narzędziami `VmWindows*` w formie `local` |

## Spis treści

- 1. Przeznaczenie
   - 1.1 Definicje
   - 1.2 Formy pracy i wybór formy
   - 1.3 Rejestr sesji i nakładanie się form
   - 1.4 Narzędzia środowiska
- 2. Parametry
   - 2.1 Parametry wywołania
   - 2.2 Zmienne wspólne obu form
   - 2.3 Zmienne katalogu wzorców
   - 2.4 Zmienne rdzenia formy lokalnej
   - 2.5 Zmienne stosu windows
   - 2.6 Zmienne klienta VNC formy lokalnej
- 3. Zachowanie
   - 3.1 Zdolność hosta i wymagania stosu
   - 3.2 Rdzeń formy lokalnej
   - 3.3 Stos windows
   - 3.4 Limity i czasy
   - 3.5 Kody wyjścia
- 4. Pliki i formaty
- 5. Polecenia
- 6. Kryteria odbioru

## 1. Przeznaczenie

Element: maszyny wirtualne środowiska `windows` (Windows 11) w formie `local`, obsługiwane narzędziami `VmWindows*` programu `vm` Code CLI (`native/vm`, kopia w Code CLI `src/tools/native/vm`). Funkcja: start sesji maszyny z czystego wzorca, polecenia, przesył plików, ekran i zatrzymanie na maszynie użytkownika, na której działa Code CLI, z zasobów tej maszyny: środowiska kontenerów `docker` albo `podman`, KVM, procesora, pamięci i dysku. Każde wywołanie narzędzia działa w tle, a wynik doręcza Code CLI zdarzeniem `result`; narzędzia nie mają parametru oczekiwania.

Zakres: wybór formy, rejestr sesji, zdolność hosta, stos lokalny środowiska (obrazy, wzorzec, porty, katalog stanu, wymagania hosta, zasoby), limity, kody wyjścia, zmienne konfiguracji z wartościami domyślnymi. Wyłączenia: forma chmury tego środowiska, pozostałe środowiska, treść skilli maszyn z katalogu wzorców.

### 1.1 Definicje

| Termin | Definicja |
|---|---|
| **środowisko** | rodzaj maszyny wirtualnej: `linux` (Debian 13), `windows` (Windows 11), `android` (Android 15) albo `design-studio` (sandbox projektowy); nazwa środowiska jest nazwą puli narzędzi |
| **forma pracy** | sposób wykonania operacji maszyny: `local` albo `cloud`; para środowisko i forma daje jeden z 8 trybów |
| **forma lokalna** (`local`) | maszyna budowana jako kontener na hoście, na którym działa Code CLI, z zasobów tego hosta, według stosu maszyn Danaco |
| **forma chmury** (`cloud`) | gotowa maszyna Danaco w osobnej chmurze środowiska, osiągana protokołem maszyn Danaco pod adresem połączenia środowiska |
| **sesja maszyny** | maszyna wskazana polem `vm_session` (1–100 znaków spośród liter, cyfr, `.`, `_`, `@`, `-`; domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI); w `design-studio` także profil sandboxa |
| **pula** | zbiór gniazd jednego środowiska; w formie chmury pula `design-studio` dzieli się na strefy `design-studio-graphics`, `design-studio-3d` i `design-studio-video` |
| **gniazdo** | miejsce na jedną działającą sesję maszyny w puli |
| **wzorzec** | czysty obraz dysku maszyny; każda sesja startuje z wzorca, zapisuje zmiany we własnej warstwie i traci je przy zatrzymaniu |
| **zdolność formy** | wynik sprawdzenia, czy forma obsłuży środowisko: pola `form`, `environment`, `available` (true albo false), `reasons` (powody niedostępności) i `details` (pary nazwa–wartość opisujące host albo połączenie) |
| **rejestr sesji** | plik JSON `$DANACO_SESSION/native/vm/sessions.json` z formą każdej sesji maszyny uruchomionej w sesji Code CLI |
| **`$DANACO_SESSION`** | katalog sesji Code CLI, ścieżka bezwzględna ze zmiennej środowiska procesu Code CLI; pliki narzędzi maszyn leżą w `$DANACO_SESSION/native/vm/` |
| **katalog wzorców** | katalog z wykazem pul `vms.json` i skillami maszyn `<katalog wzorców>/skills/<skill>/SKILL.md`, domyślnie bez stałej serwerowej: Code CLI szuka katalogu w `DANACO_CODE_CLI_VM_LOCAL_CATALOG_DIR`, obok programu (`catalog`) i w katalogu danych użytkownika (`$XDG_DATA_HOME/danaco-code/catalog`, bez `XDG_DATA_HOME`: `$HOME/.local/share/danaco-code/catalog`) |
| **środowisko kontenerów** | program `docker` albo `podman` hosta Code CLI, wybrany zmienną `DANACO_CODE_CLI_VM_LOCAL_RUNTIME`; każdy proces formy lokalnej uruchamia Code CLI przez ten program |
| **KVM** | sprzętowa wirtualizacja jądra Linux dostępna przez urządzenie `DANACO_CODE_CLI_VM_LOCAL_KVM_DEVICE` (domyślnie `/dev/kvm`) |
| **stos** | obraz kontenera, wzorzec i operacje jednego środowiska formy lokalnej |
| **katalog stanu** | `DANACO_CODE_CLI_VM_LOCAL_STORAGE_DIR`, a przy wartości pustej `$XDG_DATA_HOME/danaco-code/vm`, bez `XDG_DATA_HOME` `$HOME/.local/share/danaco-code/vm`; `$HOME` i `$XDG_DATA_HOME` to zmienne środowiska procesu Code CLI ze ścieżkami bezwzględnymi |
| **kontener-maszyna** | kontener środowiska kontenerów, w którym działa maszyna jednej sesji |

### 1.2 Formy pracy i wybór formy

Każde środowisko działa w dwóch niezależnych, współistniejących formach. Żadna zmienna konfiguracji nie wyłącza formy i nie istnieje przełącznik wykluczający jedną z nich. Formę wybiera każde wywołanie narzędzia `VmWindows<Operacja>` osobno, według tabeli:

| Warunek | Skutek |
|---|---|
| wywołanie ma pole `form` z wartością `local` albo `cloud` | forma z pola, źródło „pole form” |
| pole `form` ma inną wartość | wywołanie odrzucone kodem `invalid_argument`; żadna operacja nie jest wykonana |
| brak pola, rejestr sesji ma wpis maszyny (`vm_session`) | forma z rejestru, źródło „rejestr sesji” |
| brak pola i wpisu, `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` = `local` albo `cloud` | forma z tej zmiennej, źródło „wartość domyślna” |
| brak pola i wpisu, `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` = `auto` albo wartość nieznana | `local`, gdy zdolność formy lokalnej dla środowiska `windows` ma `available: true`, w przeciwnym razie `cloud` |

Przed wykonaniem operacji narzędzie sprawdza zdolność wybranej formy. Jeżeli forma `local` jest niedostępna, to wynik jest błędem z kodem wyjścia `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE` (domyślnie 69), a żadna operacja maszyny nie jest wykonana. Treść wyniku:

```text
forma local niedostępna dla puli windows (<źródło wyboru>):
- <powód 1>
- <powód 2>
forma cloud dostępna: wywołaj VmWindowsStatus ponownie z form="cloud"
```

Gdy druga forma też jest niedostępna, ostatni wiersz brzmi `forma cloud również niedostępna:`, a po nim stoją jej powody. Dane wyniku: `exit_code`, `form`, `environment`, `available`, `reasons`, `details` i `other` (te same pola drugiej formy). `VmWindowsInfo` i `VmCatalog` nie odmawiają: podają stan obu form w wierszu `formy pracy` (`VmWindowsInfo`) albo `formy windows` (`VmCatalog`).

Pola wejścia i ścieżki hosta (`diff_since`, `target_dir`) są sprawdzane przed przekazaniem żądania formie; błędne wywołanie nie wykonuje żadnej operacji maszyny.

### 1.3 Rejestr sesji i nakładanie się form

| Zdarzenie | Skutek w rejestrze `$DANACO_SESSION/native/vm/sessions.json` |
|---|---|
| udany `VmWindowsStart` | wpis `windows/<vm_session>` z formą wywołania |
| `VmWindowsStart` tej samej maszyny w drugiej formie, gdy wpis istnieje | odmowa `ERR form_conflict: Maszyna windows/<vm_session> działa w formie <forma>.` bez wywołania backendu; wpis i stan maszyny zostają (zatrzymanie `VmWindowsStop` w formie wpisu albo inna `vm_session`) |
| nieudany `VmWindowsStart` | brak zmiany |
| `VmWindowsStop` w formie wpisu | wpis usunięty |
| `VmWindowsStop` w formie innej niż wpis | wpis i stan sesji drugiej formy zostają |
| samoczynne zatrzymanie po `ttl_min` | zatrzymanie w formie zapisanej w rejestrze |

Formy nakładają się bez ograniczeń: jedna sesja Code CLI prowadzi jednocześnie maszyny obu form (różne `vm_session` albo różne środowiska), a łączna liczba sesji maszyn jednej sesji Code CLI w obu formach nie przekracza `DANACO_CODE_CLI_TOOLS_VM_MAX_SESSIONS` (domyślnie 4). Code CLI uruchomiony wewnątrz maszyny formy chmury korzysta w niej z formy lokalnej, jeżeli ta maszyna ma środowisko kontenerów, KVM i zasoby stosu; formy tej maszyny i hosta Code CLI są od siebie niezależne. Znaczniki przesyłów i zrzutów w `$DANACO_SESSION/native/vm/state.json` mają klucz `<pula>/<vm_session>` bez formy: wywołanie z jawnym `form` innym niż forma z rejestru korzysta ze znaczników maszyny drugiej formy, a `VmWindowsUpload` bez `replace=true` pomija wtedy pliki wysłane do tamtej maszyny.

### 1.4 Narzędzia środowiska

| Narzędzie | Wykonanie w formie lokalnej |
|---|---|
| `VmWindowsInfo` | bez operacji maszyny: zdolność obu form, opis puli i skill z katalogu wzorców, zapis tego dokumentu w pliku sesji |
| `VmWindowsStatus` | sesje z etykiet kontenerów środowiska `windows`, gniazda `DANACO_CODE_CLI_VM_LOCAL_SLOTS`, kolejka zawsze pusta |
| `VmWindowsStart` | instalacja wzorca Windows przy pierwszym starcie, warstwa sesji, kontener dockur, gotowość po SSH (`DANACO_CODE_CLI_VM_LOCAL_WINDOWS_START_S`) i pulpicie (`DANACO_CODE_CLI_VM_LOCAL_WINDOWS_DESKTOP_WAIT_S`) |
| `VmWindowsStop` | plan z wykazem niepobranych plików (skróty `Get-FileHash` w maszynie), potem usunięcie kontenera i katalogu sesji |
| `VmWindowsExec` | skrypt PowerShell `-EncodedCommand` przez SSH w `C:\praca`; `desktop=true` uruchamia program w sesji pulpitu zadaniem harmonogramu |
| `VmWindowsUpload` | pliki przez katalog wymiany `\\host.lan\Data` i `robocopy` (`replace=true` jako `/MIR`, bez katalogu `.srodowisko`) |
| `VmWindowsGet` | `robocopy` z katalogu pracy do katalogu wymiany, potem kopia na host |
| `VmWindowsScreenshot` | klient VNC Code CLI na porcie VNC kontenera (5900) opublikowanym na `DANACO_CODE_CLI_VM_LOCAL_BIND_ADDRESS`, bez hasła, PNG 8-bitowy RGBA |
| `VmWindowsInput` | zdarzenia RFB klienta VNC; `paste` przez schowek pulpitu (`DANACO_CODE_CLI_VM_LOCAL_WINDOWS_CLIPBOARD_WAIT_S`) |

Opis parametrów i wyników każdego narzędzia zawiera jego skill w pluginie `vm` Code CLI (`native/plugins/vm/tools/<Narzędzie>/SKILL.md`). Funkcje narzędzi: `VmWindowsInfo` — opis puli z katalogu wzorców, skill maszyny, ten dokument i stan obu form; `VmWindowsStatus` — gniazda, kolejka i stan własnej sesji; `VmWindowsStart` — start sesji maszyny z wzorca; `VmWindowsStop` — zatrzymanie w dwóch krokach: plan, potem `plan_id`; `VmWindowsExec` — polecenie albo seria poleceń w maszynie; `VmWindowsUpload` — wysyłka katalogu hosta do maszyny; `VmWindowsGet` — pobranie plików z maszyny na host; `VmWindowsScreenshot` — zrzut ekranu PNG; `VmWindowsInput` — seria akcji ekranu.

## 2. Parametry

### 2.1 Parametry wywołania

| Parametr | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany |
|---|---|---|---|---|
| `form` | tekst | brak: forma z rejestru sesji, potem `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` | `local`, `cloud` | forma wykonania wywołania; `VmWindowsInfo` z `form` zapisuje dokumentację tej formy, bez `form` obu form |
| `vm_session` | tekst | 8 pierwszych znaków identyfikatora sesji Code CLI | 1–100 znaków `[A-Za-z0-9._@-]` | inna wartość oznacza osobną maszynę; `VmWindowsInfo` nie ma tego pola |
| `max_chars` | liczba | 1000 | ≥ 0 | znaki wyniku w kontekście; pełny wynik zawsze w `$DANACO_SESSION/native/results/work-N.txt` |

Zmienne konfiguracji czyta Code CLI ze środowiska procesu przy każdym wywołaniu. Wartość pusta albo nieczytelna (liczba ujemna, tekst w miejscu liczby, słowo spoza listy przełącznika) daje wartość domyślną. Pola `{nazwa}` w wartościach tekstowych są wypełniane w chwili użycia.

### 2.2 Zmienne wspólne obu form

| Zmienna | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany |
|---|---|---|---|---|
| `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` | tekst | `auto` | tekst | forma wywołania bez pola `form` i bez sesji w rejestrze: `auto`, `local` albo `cloud`; inna wartość działa jak `auto` |
| `DANACO_CODE_CLI_TOOLS_VM_SESSIONS_FILE` | tekst | `sessions.json` | ścieżka | plik rejestru sesji form w `$DANACO_SESSION/native/vm/` |
| `DANACO_CODE_CLI_TOOLS_VM_SKILL_GUARD` | przełącznik | `true` | `1`, `true`, `on`, `yes`, `tak` albo `0`, `false`, `off`, `no`, `nie` | wymóg odczytu skilla przed `Start` i `Exec` |
| `DANACO_CODE_CLI_TOOLS_VM_GUIDES_DIR` | tekst | pusty | ścieżka | katalog dokumentacji środowisk czytanej przez `Vm<Pula>Info`; pusty oznacza katalog `guides` programu `vm` |
| `DANACO_CODE_CLI_TOOLS_VM_SESSION_CHARS` | liczba | `8` | liczba całkowita ≥ 0 | liczba pierwszych znaków identyfikatora sesji Code CLI w domyślnej wartości `vm_session` |
| `DANACO_CODE_CLI_TOOLS_VM_START_QUEUE_S` | liczba | `21600` | liczba całkowita ≥ 0 | najdłuższy czas oczekiwania startu w kolejce puli (pole `czekaj_s` nagłówka startu) w sekundach |
| `DANACO_CODE_CLI_TOOLS_VM_START_TIMEOUT_S` | liczba | `300` | liczba całkowita ≥ 0 | zapas limitu operacji startu ponad czas kolejki w sekundach |
| `DANACO_CODE_CLI_TOOLS_VM_EXEC_TIMEOUT_DEFAULT_S` | liczba | `1800` | liczba całkowita ≥ 0 | limit jednego polecenia `Exec` bez pola `timeout_s` w sekundach |
| `DANACO_CODE_CLI_TOOLS_VM_EXEC_TIMEOUT_MAX_S` | liczba | `7200` | liczba całkowita ≥ 0 | górna granica limitu jednego polecenia `Exec` w sekundach |
| `DANACO_CODE_CLI_TOOLS_VM_CLIENT_MARGIN_S` | liczba | `60` | liczba całkowita ≥ 0 | zapas limitu operacji `Exec` ponad limit polecenia w sekundach |
| `DANACO_CODE_CLI_TOOLS_VM_STATUS_TIMEOUT_S` | liczba | `60` | liczba całkowita ≥ 0 | limit operacji `Status`, zajętości `VmCatalog` i odczytu stanu po zmianie profilu studia w sekundach |
| `DANACO_CODE_CLI_TOOLS_VM_STOP_TIMEOUT_S` | liczba | `120` | liczba całkowita ≥ 0 | limit operacji zatrzymania maszyny w sekundach |
| `DANACO_CODE_CLI_TOOLS_VM_TRANSFER_TIMEOUT_S` | liczba | `1800` | liczba całkowita ≥ 0 | limit operacji `Upload` i `Get` w sekundach |
| `DANACO_CODE_CLI_TOOLS_VM_INSTALL_TIMEOUT_S` | liczba | `900` | liczba całkowita ≥ 0 | limit operacji `VmAndroidInstall` w sekundach |
| `DANACO_CODE_CLI_TOOLS_VM_RUN_TIMEOUT_S` | liczba | `300` | liczba całkowita ≥ 0 | limit operacji `VmAndroidRun`, `VmAndroidLogcat`, serii `Input` ekranu VNC i `VmDesignStudioProfile` w sekundach |
| `DANACO_CODE_CLI_TOOLS_VM_SHORT_TIMEOUT_S` | liczba | `120` | liczba całkowita ≥ 0 | limit operacji `Screenshot`, `VmAndroidUi` i `VmDesignStudioPreview` w sekundach |
| `DANACO_CODE_CLI_TOOLS_VM_TOUCH_TIMEOUT_S` | liczba | `60` | liczba całkowita ≥ 0 | limit jednego gestu `VmAndroidInput` w sekundach |
| `DANACO_CODE_CLI_TOOLS_VM_RENDER_TIMEOUT_S` | liczba | `600` | liczba całkowita ≥ 0 | limit operacji `VmDesignStudioRender` w sekundach |
| `DANACO_CODE_CLI_TOOLS_VM_SHEET_TIMEOUT_S` | liczba | `210` | liczba całkowita ≥ 0 | limit operacji `VmDesignStudioSheet` w sekundach |
| `DANACO_CODE_CLI_TOOLS_VM_INPUT_PAUSE_MAX_S` | liczba | `1` | liczba całkowita ≥ 0 | najdłuższa akcja `pause` |
| `DANACO_CODE_CLI_TOOLS_VM_IMAGE_LIMIT_BYTES` | liczba | `3000000` | liczba całkowita ≥ 0 | największy obraz dołączany przy `attach=true` |
| `DANACO_CODE_CLI_TOOLS_VM_MAX_SESSIONS` | liczba | `4` | liczba całkowita ≥ 0 | najwyższa liczba sesji maszyn jednej sesji Code CLI w obu formach łącznie |
| `DANACO_CODE_CLI_TOOLS_VM_MAX_TTL_MIN` | liczba | `240` | liczba całkowita ≥ 0 | górna granica `ttl_min` |
| `DANACO_CODE_CLI_TOOLS_VM_UPLOAD_MAX_FILES` | liczba | `20000` | liczba całkowita ≥ 0 | najwyższa liczba plików jednej wysyłki `Upload` i jednego pobrania `Get` |
| `DANACO_CODE_CLI_TOOLS_VM_LISTING_MAX_FILES` | liczba | `5000` | liczba całkowita ≥ 0 | najwyższa liczba plików wykazu planu zatrzymania |
| `DANACO_CODE_CLI_TOOLS_VM_LISTING_TIMEOUT_S` | liczba | `60` | liczba całkowita ≥ 0 | limit czasu polecenia wykazu plików maszyny w planie zatrzymania (s) |
| `DANACO_CODE_CLI_TOOLS_VM_HASH_BATCH` | liczba | `100` | liczba całkowita ≥ 0 | liczba plików w jednym poleceniu skrótów SHA-256 planu zatrzymania |
| `DANACO_CODE_CLI_TOOLS_VM_HASH_TIMEOUT_S` | liczba | `120` | liczba całkowita ≥ 0 | limit czasu jednego polecenia skrótów SHA-256 planu zatrzymania (s) |
| `DANACO_CODE_CLI_TOOLS_VM_PLAN_SAMPLE` | liczba | `12` | liczba całkowita ≥ 0 | liczba plików wymienianych w wyniku planu zatrzymania |
| `DANACO_CODE_CLI_TOOLS_VM_START_LOG_LINES` | liczba | `3` | liczba całkowita ≥ 0 | liczba końcowych wierszy dziennika startu w wyniku |
| `DANACO_CODE_CLI_TOOLS_VM_IDLE_SHOWN_S` | liczba | `60` | liczba całkowita ≥ 0 | próg bezczynności sesji (s), od którego wiersz stanu ją podaje |
| `DANACO_CODE_CLI_TOOLS_VM_DESCRIPTION_CHARS` | liczba | `160` | liczba całkowita ≥ 0 | najwyższa liczba znaków opisu puli w skrócie Info i VmCatalog |
| `DANACO_CODE_CLI_TOOLS_VM_CRASH_LINES` | liczba | `30` | liczba całkowita ≥ 0 | liczba wierszy bufora awarii dołączanych po nieudanym starcie aplikacji Android |
| `DANACO_CODE_CLI_TOOLS_VM_FRAMES_KEPT` | liczba | `5` | liczba całkowita ≥ 0 | liczba ramek stosu spoza pakietu zachowywanych w dzienniku Android bez wskazanego pakietu |
| `DANACO_CODE_CLI_TOOLS_VM_DEVICE_CLOCK_TIMEOUT_S` | liczba | `30` | liczba całkowita ≥ 0 | limit czasu odczytu zegara urządzenia Android przed dziennikiem (s) |
| `DANACO_CODE_CLI_TOOLS_VM_CAPTURE_CHARS` | liczba | `2000000` | liczba całkowita ≥ 0 | długość zachowanego końca wyjścia operacji w znakach |
| `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE` | liczba | `69` | liczba całkowita ≥ 0 | kod wyjścia wyniku formy niedostępnej i operacji odrzuconej przez backend bez zdolności |
| `DANACO_CODE_CLI_TOOLS_VM_TIMEOUT_CODE` | liczba | `124` | liczba całkowita ≥ 0 | kod wyjścia operacji przerwanej po limicie czasu przez backend |

### 2.3 Zmienne katalogu wzorców

Katalog wzorców (`vms.json` i skille maszyn) obowiązuje obie formy: `VmWindowsInfo` i `VmCatalog` czytają z niego opis puli i skill maszyny. Jeżeli `DANACO_CODE_CLI_VM_LOCAL_CATALOG_DIR` zawiera `vms.json` na hoście Code CLI, to katalog jest czytany wprost; w przeciwnym razie narzędzie po zgodzie kontroli uprawnień (`sideEffects: network`, cel `<host>:<katalog>/`) kopiuje wykaz i skille z `DANACO_CODE_CLI_VM_LOCAL_CATALOG_HOST` programem `rsync` do katalogu kopii, nie częściej niż co `DANACO_CODE_CLI_VM_LOCAL_CATALOG_SYNC_INTERVAL_S` sekund.

Host bez katalogu wzorców (laptop, serwer klienta bez dostępu do `DANACO_CODE_CLI_VM_LOCAL_CATALOG_HOST`): `VmWindowsInfo` kończy się powodzeniem z wierszem `katalog wzorców niedostępny: <powód>`, zapisuje dokumentację środowiska i uznaje ją za odczyt skilla maszyny (gdy `include_skill` nie jest `false`), więc `VmWindowsStart` i `VmWindowsExec` nie zwracają `skill_required`. `VmCatalog` zwraca wtedy `ERR catalog_unavailable`.

| Zmienna | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany |
|---|---|---|---|---|
| `DANACO_CODE_CLI_VM_LOCAL_CATALOG_DIR` | tekst | pusty | ścieżka | katalog wzorców na hoście Code CLI albo katalog źródłowy na hoście katalogu; pusty oznacza wyszukanie obok programu i w katalogu danych użytkownika |
| `DANACO_CODE_CLI_VM_LOCAL_CATALOG_HOST` | tekst | pusty | tekst | host, z którego rsync przez SSH kopiuje katalog leżący poza hostem Code CLI; pusty wyłącza ten transport |
| `DANACO_CODE_CLI_VM_LOCAL_CATALOG_URL` | tekst | pusty | adres https | adres https katalogu wzorców (`vms.json` oraz `skills/<skill>/SKILL.md`); transport działa bez SSH, wymaga zgody na dostęp do sieci i ma pierwszeństwo przed rsync; pusty go wyłącza |
| `DANACO_CODE_CLI_VM_LOCAL_ACCEL` | tekst | `auto` | `auto`, `kvm`, `hvf`, `whpx`, `tcg` | mechanizm akceleracji maszyn: `auto` wybiera kvm (Linux), hvf (macOS) albo whpx (Windows); brak akceleracji sprzętowej daje ostrzeżenie i emulację programową tcg, nie blokadę; w kontenerze działa wyłącznie kvm albo tcg |
| `DANACO_CODE_CLI_VM_LOCAL_CATALOG_CACHE_DIR` | tekst | pusty | ścieżka | katalog kopii; puste oznacza podkatalog `vm-catalog` katalogu pamięci podręcznej użytkownika Code CLI |
| `DANACO_CODE_CLI_VM_LOCAL_CATALOG_SYNC_PROGRAM` | tekst | `rsync` | tekst | program kopii uruchamiany przez `context.spawn` |
| `DANACO_CODE_CLI_VM_LOCAL_CATALOG_SYNC_SHELL` | tekst | `ssh -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=30` | tekst | powłoka zdalna programu kopii (opcja `-e`) |
| `DANACO_CODE_CLI_VM_LOCAL_CATALOG_SYNC_INTERVAL_S` | liczba | `600` | liczba całkowita ≥ 0 | najkrótszy odstęp między kopiami w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_CATALOG_SYNC_TIMEOUT_S` | liczba | `300` | liczba całkowita ≥ 0 | limit czasu kopii w sekundach |

### 2.4 Zmienne rdzenia formy lokalnej

| Zmienna | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany |
|---|---|---|---|---|
| `DANACO_CODE_CLI_VM_LOCAL_RUNTIME` | tekst | `auto` | tekst | środowisko kontenerów: `auto`, `docker` albo `podman`; inna wartość działa jak `auto` |
| `DANACO_CODE_CLI_VM_LOCAL_RUNTIME_ORDER` | tekst | `docker podman` | tekst | kolejność prób przy `auto`, rodzaje rozdzielone odstępem |
| `DANACO_CODE_CLI_VM_LOCAL_RUNTIME_PROBE_TIMEOUT_S` | liczba | `15` | liczba całkowita ≥ 0 | limit czasu próby `<program> info` w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_RUNTIME_PROBE_TTL_S` | liczba | `300` | liczba całkowita ≥ 0 | czas ważności udanej próby `info` w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_DOCKER_HOST_ID` | tekst | `{uid}:{gid}` | tekst | konto procesów kontenera linux i kontenerów pomocniczych w docker, pod którym pliki w katalogach hosta należą do konta Code CLI |
| `DANACO_CODE_CLI_VM_LOCAL_PODMAN_HOST_ID` | tekst | `0:0` | tekst | to samo dla podman bez uprawnień administratora (konto `root` kontenera to konto Code CLI) |
| `DANACO_CODE_CLI_VM_LOCAL_DOCKER_KVM_ARGS` | tekst | `--group-add {kvm_gid}` | tekst | argumenty dostępu do KVM w docker; `{kvm_gid}` to grupa urządzenia KVM |
| `DANACO_CODE_CLI_VM_LOCAL_PODMAN_KVM_ARGS` | tekst | `--group-add keep-groups` | tekst | argumenty dostępu do KVM w podman |
| `DANACO_CODE_CLI_VM_LOCAL_KVM_DEVICE` | tekst | `/dev/kvm` | tekst | urządzenie KVM przekazywane kontenerom; dla dockera sprawdzane jest jego istnienie (urządzenie otwiera demon), dla podmana odczyt i zapis kontem Code CLI |
| `DANACO_CODE_CLI_VM_LOCAL_STORAGE_DIR` | tekst | pusty | ścieżka | katalog stanu; puste oznacza `$XDG_DATA_HOME/danaco-code/vm` (bez `XDG_DATA_HOME`: `$HOME/.local/share/danaco-code/vm`) |
| `DANACO_CODE_CLI_VM_LOCAL_CPU_SHARE_PCT` | liczba | `75` | liczba całkowita ≥ 0 | udział wątków hosta przydzielany maszynie, w procentach |
| `DANACO_CODE_CLI_VM_LOCAL_MEMORY_SHARE_PCT` | liczba | `50` | liczba całkowita ≥ 0 | udział pamięci hosta przydzielany maszynie, w procentach |
| `DANACO_CODE_CLI_VM_LOCAL_SLOTS` | liczba | `2` | liczba całkowita ≥ 0 | najwyższa liczba działających sesji jednego środowiska na hoście |
| `DANACO_CODE_CLI_VM_LOCAL_CONTAINER_PREFIX` | tekst | `danaco-vm` | tekst | przedrostek nazw kontenerów |
| `DANACO_CODE_CLI_VM_LOCAL_LABEL_PREFIX` | tekst | `pl.danaco.vm` | tekst | przedrostek etykiet kontenerów |
| `DANACO_CODE_CLI_VM_LOCAL_NAME_MAX_CHARS` | liczba | `40` | liczba całkowita ≥ 0 | najdłuższa część nazwy kontenera z sesji i z profilu |
| `DANACO_CODE_CLI_VM_LOCAL_BIND_ADDRESS` | tekst | `127.0.0.1` | tekst | adres hosta publikowanych portów |
| `DANACO_CODE_CLI_VM_LOCAL_COMMAND_TIMEOUT_S` | liczba | `60` | liczba całkowita ≥ 0 | limit czasu krótkich poleceń środowiska kontenerów i SSH w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_PULL_TIMEOUT_S` | liczba | `1800` | liczba całkowita ≥ 0 | limit czasu pobrania obrazu kontenera w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_READY_INTERVAL_S` | liczba | `2` | liczba całkowita ≥ 0 | odstęp prób gotowości maszyny w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_HELPER_MOUNT` | tekst | `/cel` | ścieżka | punkt podpięcia katalogu hosta w kontenerach pomocniczych |
| `DANACO_CODE_CLI_VM_LOCAL_PURGE_COMMAND` | tekst | `find {mount} -mindepth 1 -delete` | tekst | polecenie kontenera pomocniczego usuwające pliki zapisane przez konto `root` |
| `DANACO_CODE_CLI_VM_LOCAL_CHOWN_COMMAND` | tekst | `chown -R {id} {mount}` | tekst | polecenie kontenera pomocniczego oddające pliki kontu Code CLI |
| `DANACO_CODE_CLI_VM_LOCAL_ERROR_CODE` | liczba | `1` | liczba całkowita ≥ 0 | kod wyjścia operacji odrzuconej przez stos |
| `DANACO_CODE_CLI_VM_LOCAL_ERROR_TAIL_CHARS` | liczba | `300` | liczba całkowita ≥ 0 | długość końca komunikatu procesu w opisie błędu |
| `DANACO_CODE_CLI_VM_LOCAL_SSH_PROGRAM` | tekst | `ssh` | tekst | program SSH hosta |
| `DANACO_CODE_CLI_VM_LOCAL_SSH_KEYGEN_PROGRAM` | tekst | `ssh-keygen` | tekst | program tworzący klucz hosta |
| `DANACO_CODE_CLI_VM_LOCAL_SCP_PROGRAM` | tekst | `scp` | tekst | program kopii plików między hostem a maszyną linux; archiwum przesyłu idzie z pliku do pliku, bez kopii w pamięci Code CLI |
| `DANACO_CODE_CLI_VM_LOCAL_SSH_KEY_FILE` | tekst | `ssh/id_ed25519` | ścieżka | plik klucza hosta względem katalogu stanu |
| `DANACO_CODE_CLI_VM_LOCAL_SSH_KEY_COMMENT` | tekst | `danaco-code@{host}` | tekst | komentarz klucza; `{host}` to nazwa hosta |
| `DANACO_CODE_CLI_VM_LOCAL_SSH_CONNECT_TIMEOUT_S` | liczba | `10` | liczba całkowita ≥ 0 | `ConnectTimeout` SSH w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_SSH_ALIVE_INTERVAL_S` | liczba | `30` | liczba całkowita ≥ 0 | `ServerAliveInterval` SSH w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_SSH_PROBE_TIMEOUT_S` | liczba | `15` | liczba całkowita ≥ 0 | limit jednej próby gotowości SSH w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_UPLOAD_MAX_MB` | liczba | `2048` | liczba całkowita ≥ 0 | największy łączny rozmiar plików `Upload` |
| `DANACO_CODE_CLI_VM_LOCAL_RESULTS_MAX_MB` | liczba | `2048` | liczba całkowita ≥ 0 | największy łączny rozmiar plików `Get` |
| `DANACO_CODE_CLI_VM_LOCAL_ARCHIVE_MAX_FILES` | liczba | `20000` | liczba całkowita ≥ 0 | najwyższa liczba plików jednego przesyłu |
| `DANACO_CODE_CLI_VM_LOCAL_DOWNLOAD_MAX_PATHS` | liczba | `50` | liczba całkowita ≥ 0 | najwyższa liczba ścieżek jednego `Get` |

### 2.5 Zmienne stosu windows

| Zmienna | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany |
|---|---|---|---|---|
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_IMAGE` | tekst | `docker.io/dockurr/windows@sha256:0cff9eb0e7aee9953e55bc682852ca4fdca233145a58ae1ec94f0b0c01a2ed30` | tekst | obraz dockur z Windows i `qemu-img` |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_ENV` | tekst | `VERSION=11e REGION=pl-PL KEYBOARD=pl-PL RAM_CHECK=N DISK_FMT=qcow2 USER_PORTS=22 BALLOONING=Y BALLOONING_RAM_THRESHOLD=70 BALLOONING_RAM_THRESHOLD_HARD=85` | tekst | zmienne dockur rozdzielone odstępem |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_RESOURCE_ENV` | tekst | `RAM_SIZE={memory_gb}G CPU_CORES={cpus} BALLOONING_MIN_MEM={balloon_gb}G` | tekst | zmienne dockur z przydziału zasobów |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_RUN_ARGS` | tekst | `--device /dev/net/tun --cap-add NET_ADMIN --stop-timeout 120` | tekst | dodatkowe argumenty kontenera |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_USER` | tekst | `danaco` | tekst | konto Windows (pole `USERNAME` pliku konta i konto SSH) |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_WORK_DIR` | tekst | `C:\praca` | ścieżka | katalog pracy maszyny windows |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_SHARE` | tekst | `\\host.lan\Data` | tekst | udział katalogu wymiany widziany w Windows |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_STORAGE_MOUNT` | tekst | `/storage` | ścieżka | punkt podpięcia dysku sesji w kontenerze dockur |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_TEMPLATE_MOUNT` | tekst | `/wzorzec` | ścieżka | punkt podpięcia wzorca |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_OEM_MOUNT` | tekst | `/oem` | ścieżka | punkt podpięcia skryptu pierwszego logowania |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_SHARED_MOUNT` | tekst | `/shared` | ścieżka | punkt podpięcia katalogu wymiany |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_DISK_FILE` | tekst | `data.qcow2` | ścieżka | plik dysku wzorca i warstwy sesji maszyny windows |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_STATE_FILES` | tekst | `windows.base windows.boot windows.mac windows.rom windows.vars windows.ver` | tekst | pliki stanu dockur kopiowane z wzorca do sesji |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_QEMU_IMG_PROGRAM` | tekst | `qemu-img` | tekst | program `qemu-img` w obrazie dockur |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_AUTHORIZED_KEYS_FILE` | tekst | `C:\ProgramData\ssh\administrators_authorized_keys` | ścieżka Windows | plik kluczy administratorów OpenSSH, do którego skrypt OEM wpisuje klucz hosta Code CLI |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_SSH_SHELL` | tekst | `C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe` | ścieżka Windows | powłoka OpenSSH ustawiana przez skrypt OEM |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_TIMEOUT_CLEANUP_COMMAND` | tekst | `dotnet build-server shutdown 2>$null \| Out-Null` | polecenie PowerShell | polecenie dopisywane do sprzątania po przekroczeniu czasu polecenia |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_SSH_PORT` | liczba | `22` | liczba całkowita ≥ 0 | port SSH kontenera |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_VNC_PORT` | liczba | `5900` | liczba całkowita ≥ 0 | port ekranu VNC kontenera |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_WEB_PORT` | liczba | `8006` | liczba całkowita ≥ 0 | port podglądu ekranu w przeglądarce |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_RDP_PORT` | liczba | `3389` | liczba całkowita ≥ 0 | port RDP kontenera (TCP i UDP) |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_MIN_CPUS` | liczba | `2` | liczba całkowita ≥ 0 | wymagana liczba wątków procesora hosta i najmniejszy przydział vCPU |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_MAX_CPUS` | liczba | `16` | liczba całkowita ≥ 0 | najwyższy przydział vCPU maszyny windows |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_MIN_MEMORY_MB` | liczba | `4096` | liczba całkowita ≥ 0 | wymagana pamięć hosta i najmniejszy przydział pamięci maszyny w MB |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_MAX_MEMORY_MB` | liczba | `32768` | liczba całkowita ≥ 0 | najwyższy przydział pamięci maszyny windows w MB |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_BALLOON_MIN_MB` | liczba | `4096` | liczba całkowita ≥ 0 | najmniejsza pamięć Windows przy ściskaniu balonem |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_MIN_DISK_GB` | liczba | `64` | liczba całkowita ≥ 0 | wymagane wolne miejsce katalogu stanu w GB |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_START_S` | liczba | `300` | liczba całkowita ≥ 0 | najdłuższy czas do odpowiedzi SSH maszyny windows po starcie w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_DESKTOP_WAIT_S` | liczba | `90` | liczba całkowita ≥ 0 | najdłuższe oczekiwanie na pulpit po odpowiedzi SSH |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_TEMPLATE_TIMEOUT_S` | liczba | `7200` | liczba całkowita ≥ 0 | najdłuższa instalacja wzorca |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_TEMPLATE_POLL_S` | liczba | `30` | liczba całkowita ≥ 0 | odstęp sprawdzania końca instalacji i notatek postępu |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_STOP_GRACE_S` | liczba | `180` | liczba całkowita ≥ 0 | czas zamknięcia ACPI po instalacji wzorca |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_PASSWORD_BYTES` | liczba | `18` | liczba całkowita ≥ 0 | liczba losowych bajtów hasła konta |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_COMMAND_MAX_CHARS` | liczba | `16000` | liczba całkowita ≥ 0 | najdłuższe polecenie `VmWindowsExec` w znakach |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_OUTPUT_WIDTH` | liczba | `4096` | liczba całkowita ≥ 0 | szerokość wierszy wyjścia PowerShell |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_VNC_TIMEOUT_S` | liczba | `60` | liczba całkowita ≥ 0 | limit czasu połączenia VNC |
| `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_CLIPBOARD_WAIT_S` | liczba | `10` | liczba całkowita ≥ 0 | najdłuższe oczekiwanie na schowek pulpitu przed wklejeniem |

### 2.6 Zmienne klienta VNC formy lokalnej

| Zmienna | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany |
|---|---|---|---|---|
| `DANACO_CODE_CLI_VM_LOCAL_VNC_MAX_ACTIONS` | liczba | `100` | liczba całkowita ≥ 0 | najwyższa liczba akcji jednej serii `vncInput` |
| `DANACO_CODE_CLI_VM_LOCAL_VNC_COORDINATE_MAX` | liczba | `8192` | liczba całkowita ≥ 0 | najwyższa współrzędna akcji `move` i `click` (najwyżej 65535) |
| `DANACO_CODE_CLI_VM_LOCAL_VNC_TYPE_MAX_CHARS` | liczba | `500` | liczba całkowita ≥ 0 | najdłuższy tekst akcji `type` w znakach |
| `DANACO_CODE_CLI_VM_LOCAL_VNC_PASTE_MAX_CHARS` | liczba | `20000` | liczba całkowita ≥ 0 | najdłuższy tekst akcji `paste` w znakach |
| `DANACO_CODE_CLI_VM_LOCAL_VNC_PAUSE_MAX_S` | liczba | `30` | liczba całkowita ≥ 0 | najdłuższa akcja `pause` w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_VNC_KEY_PARTS_MAX` | liczba | `4` | liczba całkowita ≥ 0 | najwyższa liczba członów kombinacji klawiszy |
| `DANACO_CODE_CLI_VM_LOCAL_VNC_SCREEN_SIDE_MAX` | liczba | `8192` | liczba całkowita ≥ 0 | najdłuższy bok ekranu serwera w pikselach (granica pamięci bufora ekranu) |
| `DANACO_CODE_CLI_VM_LOCAL_VNC_SERVER_TEXT_MAX_BYTES` | liczba | `200` | liczba całkowita ≥ 0 | najdłuższy tekst serwera (powód odmowy, nazwa ekranu) przenoszony do wyniku w bajtach; nadwyżka jest pomijana |
| `DANACO_CODE_CLI_VM_LOCAL_VNC_SHARED` | przełącznik | `true` | `1`, `true`, `on`, `yes`, `tak` albo `0`, `false`, `off`, `no`, `nie` | flaga współdzielenia w `ClientInit`: włączona zostawia połączenia innych widzów (podgląd noVNC), wyłączona prosi serwer o ich rozłączenie |

## 3. Zachowanie

### 3.1 Zdolność hosta i wymagania stosu

Zdolność formy lokalnej sprawdza kolejno warunki z tabeli. Każdy niespełniony warunek dopisuje powód; jeżeli lista powodów nie jest pusta, to forma jest niedostępna.

| Warunek | Źródło wartości | Powód niedostępności |
|---|---|---|
| środowisko kontenerów | `DANACO_CODE_CLI_VM_LOCAL_RUNTIME` (`auto`, `docker`, `podman`) i kolejność `DANACO_CODE_CLI_VM_LOCAL_RUNTIME_ORDER`; program szukany na `PATH` wywołania, próba `<program> info` z limitem `DANACO_CODE_CLI_VM_LOCAL_RUNTIME_PROBE_TIMEOUT_S` | `środowisko kontenerów docker: brak programu na PATH`; `środowisko kontenerów docker (/usr/bin/docker info): <koniec komunikatu programu>` |
| Akceleracja sprzętowa (gdy stos z niej korzysta) | docker: istnienie `DANACO_CODE_CLI_VM_LOCAL_KVM_DEVICE` (urządzenie otwiera demon i przekazuje `--device` z `--group-add`); podman i brak działającego środowiska kontenerów (wtedy pierwsze z `DANACO_CODE_CLI_VM_LOCAL_RUNTIME_ORDER`): odczyt i zapis kontem Code CLI | ostrzeżenie `akceleracja kvm niedostępna (brak urządzenia /dev/kvm); maszyna użyje emulacji programowej tcg i będzie wolniejsza`; brak blokady |
| procesor | liczba wątków hosta wobec wymagania stosu | `za mało wątków procesora: host 2, wymagane 4` |
| pamięć | pamięć całkowita hosta wobec wymagania stosu | `za mało pamięci: host 2048 MB, wymagane 4096 MB` |
| dysk | wolne miejsce systemu plików katalogu stanu środowiska wobec wymagania stosu | `za mało wolnego miejsca w <katalog stanu>/<środowisko>: 12.5 GB, wymagane 64 GB` |
| programy hosta | programy wymagane przez stos, szukane na `PATH` wywołania | `brak programów hosta na PATH: ssh, ssh-keygen` |

Udana próba `info` obowiązuje przez `DANACO_CODE_CLI_VM_LOCAL_RUNTIME_PROBE_TTL_S` sekund (domyślnie 300) i jest wspólna dla równoległych sprawdzeń; nieudana jest powtarzana przy następnym sprawdzeniu. Pole `details` dostępnej formy: `host` (nazwa hosta), `runtime` (rodzaj i ścieżka programu), `cpus`, `memory_mb`, `disk_free_gb`, `state_dir`. Wyjątek w czasie sprawdzenia jest powodem niedostępności z treścią wyjątku.

Wymagania i zasoby stosu `windows`:

| Wymaganie | Wartość domyślna | Zmienna |
|---|---|---|
| środowisko kontenerów | `docker` albo `podman` z udaną próbą `info` | `DANACO_CODE_CLI_VM_LOCAL_RUNTIME` |
| akceleracja sprzętowa | preferowana: kvm (Linux, odczyt i zapis `/dev/kvm`), hvf (macOS), whpx (Windows); brak daje emulację tcg z ostrzeżeniem | `DANACO_CODE_CLI_VM_LOCAL_ACCEL`, `DANACO_CODE_CLI_VM_LOCAL_KVM_DEVICE` |
| wątki procesora hosta | co najmniej 2 | `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_MIN_CPUS` |
| pamięć hosta | co najmniej 4096 MB | `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_MIN_MEMORY_MB` |
| wolne miejsce katalogu stanu | co najmniej 64 GB | `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_MIN_DISK_GB` |
| programy hosta | `ssh`, `ssh-keygen` | `DANACO_CODE_CLI_VM_LOCAL_SSH_PROGRAM`, `DANACO_CODE_CLI_VM_LOCAL_SSH_KEYGEN_PROGRAM` |
| przydział maszyny | 75 % wątków (2–16 vCPU), 50 % pamięci (4096–32768 MB), balon pamięci do 4096 MB | `DANACO_CODE_CLI_VM_LOCAL_CPU_SHARE_PCT`, `DANACO_CODE_CLI_VM_LOCAL_MEMORY_SHARE_PCT`, `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_MAX_CPUS`, `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_MAX_MEMORY_MB`, `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_BALLOON_MIN_MB` |
| gniazda | 2 działające sesje środowiska na hoście (0 działa jak 1), bez kolejki; gniazdo sesji utraconej (kontener nie działa, katalog sesji został) zwalniają stan puli i start | `DANACO_CODE_CLI_VM_LOCAL_SLOTS` |

### 3.2 Rdzeń formy lokalnej

| Element | Zasada |
|---|---|
| nazwa kontenera | linux i windows: `<DANACO_CODE_CLI_VM_LOCAL_CONTAINER_PREFIX>-<środowisko>-<skrót katalogu stanu>-<vm_session>` (przykład: `danaco-vm-linux-3f2a9c1e-abcd1234`), kontener budowy wzorca `<DANACO_CODE_CLI_VM_LOCAL_CONTAINER_PREFIX>-<środowisko>-<skrót katalogu stanu>-template`; android: `<DANACO_CODE_CLI_VM_LOCAL_CONTAINER_PREFIX>-android-<skrót katalogu stanu>-<gniazdo albo template>`; design-studio: kontener z nazwą rodzaju sandboxa, sesji i skrótu katalogu stanu studia. Skrót to 8 znaków SHA-256 ścieżki katalogu stanu środowiska, więc konta i hosty na wspólnym środowisku kontenerów nie zderzają się nazwami, a wykaz kontenerów linux i windows filtruje etykietę `pl.danaco.vm.root=<katalog stanu>`; znaki spoza `[a-z0-9-]` są zamieniane na `-`, część z sesji i profilu ma najwyżej `DANACO_CODE_CLI_VM_LOCAL_NAME_MAX_CHARS` znaków, a nazwa zmieniona tym zapisem dostaje 6 znaków skrótu SHA-256 sesji |
| etykiety | `<DANACO_CODE_CLI_VM_LOCAL_LABEL_PREFIX>.form=local`, `.environment`, `.session` (dokładna wartość `vm_session`), `.profile`, `.slot`, `.started` (ms), `.account`, `.kind` (`session` albo `template`), `.state` (katalog sesji) |
| porty | publikowane wyłącznie na adresie `DANACO_CODE_CLI_VM_LOCAL_BIND_ADDRESS` (domyślnie `127.0.0.1`) pod portami hosta przydzielonymi przez środowisko kontenerów (`-p 127.0.0.1::<port kontenera>`); port hosta odczytuje `<program> port` |
| konto procesów | `--user` z `DANACO_CODE_CLI_VM_LOCAL_DOCKER_HOST_ID` (docker, domyślnie `{uid}:{gid}` konta Code CLI) albo `DANACO_CODE_CLI_VM_LOCAL_PODMAN_HOST_ID` (podman, domyślnie `0:0`, czyli konto Code CLI w przestrzeni użytkownika) |
| dostęp do KVM | `--device <DANACO_CODE_CLI_VM_LOCAL_KVM_DEVICE>` z `DANACO_CODE_CLI_VM_LOCAL_DOCKER_KVM_ARGS` (`--group-add {kvm_gid}`) albo `DANACO_CODE_CLI_VM_LOCAL_PODMAN_KVM_ARGS` (`--group-add keep-groups`) |
| przydział zasobów | vCPU: `DANACO_CODE_CLI_VM_LOCAL_CPU_SHARE_PCT` % wątków hosta (domyślnie 75), pamięć: `DANACO_CODE_CLI_VM_LOCAL_MEMORY_SHARE_PCT` % pamięci hosta (domyślnie 50), oba w granicach `MIN_*` i `MAX_*` stosu; odpowiedź startu podaje pole `przydzial` |
| sesja trwająca | start sesji, której kontener działa i jest gotowy, zwraca `juz_trwala: true` bez ponownego startu; kontener zatrzymany albo niegotowy jest usuwany i sesja startuje od nowa |
| sesja utracona | linux i windows: gotowa sesja, której kontener przestał działać (zatrzymany albo usunięty poza Code CLI), choć katalog sesji został, traci gniazdo przy najbliższym `Vm<Pula>Status`, `Vm<Pula>Start` dowolnej sesji albo `VmCatalog` z `occupancy=true`: stan kontenera potwierdza `<program> inspect`, rezerwacja `<katalog stanu>/<środowisko>/slots/<n>` znika, `session.json` dostaje `ready: false` i powód `lost`, sesja wypada z `sesje`, a wynik `Status` i `Start` ma wiersz `gniazdo <n> zwolnione: maszyna sesji <vm_session> nie działa (<powód>); katalog sesji zostaje do Stop albo ponownego Start tej sesji` (powód: `kontener zatrzymany` albo `kontener usunięty`); operacje tej sesji kończą się błędem `maszyna sesji <vm_session> nie działa (<powód>), gniazdo zwolnione — zakończ sesję (Stop) albo zacznij od nowa (Start)`, a jej `Stop` albo `Start` usuwa kontener i katalog sesji |
| stan puli | `Vm<Pula>Status` i `VmCatalog` z `occupancy=true` czytają sesje z etykiet kontenerów (`<program> ps`, `<program> inspect`) i widzą maszyny wszystkich sesji Code CLI tego konta na hoście; `wolne_gb` dotyczy systemu plików katalogu stanu |
| obrazy i sieć | brakujący obraz kontenera jest pobierany (`pull`, limit `DANACO_CODE_CLI_VM_LOCAL_PULL_TIMEOUT_S`) albo budowany (android: obraz bazowy, SDK i bundletool; design-studio: obraz bazowy, pakiety systemu i npm) po zgodzie kontroli uprawnień (`sideEffects: network`, cel: nazwa obrazu albo źródła budowy); odmowa kończy start błędem bez pobrania i budowy |
| limit operacji | po `timeoutS` żądania (zmienne `DANACO_TOOLS_VM_*_TIMEOUT_S`) operacja jest przerywana, wynik ma `timedOut: true` i kod `DANACO_CODE_CLI_TOOLS_VM_TIMEOUT_CODE` (domyślnie 124); nieudany albo przerwany start usuwa kontener i pliki sesji |
| błąd stosu | wynik z kodem `DANACO_CODE_CLI_VM_LOCAL_ERROR_CODE` (domyślnie 1) i opisem po polsku w strumieniu błędów, z końcem komunikatu procesu do `DANACO_CODE_CLI_VM_LOCAL_ERROR_TAIL_CHARS` znaków |

Prawa katalogów stanu: katalog główny stanu (`DANACO_CODE_CLI_VM_LOCAL_STORAGE_DIR`, domyślnie `$XDG_DATA_HOME/danaco-code/vm`), katalog środowiska, katalogi sesji i wzorców mają prawa 0700 (istniejący katalog konta Code CLI z szerszymi prawami dostaje 0700 przy pierwszej operacji), więc dyski maszyn, `session.json`, `known_hosts`, klucze i katalogi wymiany widzi wyłącznie konto Code CLI; katalogi wymiany Windows mają 0777 wyłącznie pod rodzicem 0700. Przesył nie trzyma plików w pamięci Code CLI: archiwa powstają i są rozpakowywane z plików w dwóch przebiegach (pierwszy sprawdza nazwy, typy wpisów i sumę rozmiarów z nagłówków z limitami, zanim cokolwiek zapisze), a katalogi wymiany są kopiowane plik po pliku.

### 3.3 Stos windows

Maszyna: obraz dockur `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_IMAGE` (`docker.io/dockurr/windows@sha256:0cff9eb0e7aee9953e55bc682852ca4fdca233145a58ae1ec94f0b0c01a2ed30`, QEMU/KVM), Windows 11 z kontem `danaco`, OpenSSH z PowerShell jako powłoką, katalog pracy `C:\praca`, ekran VNC na porcie 5900 kontenera, podgląd w przeglądarce na porcie 8006, RDP na porcie 3389.

| Etap | Działanie |
|---|---|
| wzorzec | przy pierwszym starcie albo po zmianie klucza SSH hosta: plik konta `<katalog stanu>/windows/account.env` (`USERNAME` i losowe `PASSWORD` z 18 bajtów, prawa 0600, przekazywany kontenerowi przez `--env-file`, nigdy w argumentach ani w środowisku Code CLI), skrypt `<katalog stanu>/windows/oem/install.bat` (OpenSSH, klucz hosta w `administrators_authorized_keys`, PowerShell jako powłoka SSH, bez uśpienia i blokady ekranu), instalacja dockur w `<katalog stanu>/windows/template-build/` (po zgodzie kontroli uprawnień, cel: obraz stosu) z notatką postępu co 30 s i adresem podglądu instalacji, gotowość po odpowiedzi SSH (do 7200 s), zamknięcie ACPI (`stop -t 180`), oddanie plików kontu Code CLI (`chown -R {id} {mount}`), zapis `<katalog stanu>/windows/template/` z `WZORZEC.json` |
| sesja | pliki stanu dockur `windows.base windows.boot windows.mac windows.rom windows.vars windows.ver` skopiowane z wzorca, warstwa `<katalog stanu>/windows/sessions/<nazwa kontenera>/storage/data.qcow2` nad `/wzorzec/data.qcow2`, katalog wymiany `<katalog stanu>/windows/sessions/<nazwa kontenera>/shared/` widoczny w Windows jako `\\host.lan\Data` (`wejscie` i `wyjscie`), zmienne dockur `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_ENV` i `RAM_SIZE`, `CPU_CORES`, `BALLOONING_MIN_MEM` z przydziału, argumenty `--device /dev/net/tun --cap-add NET_ADMIN --stop-timeout 120`; gotowość po SSH (do 300 s) i po starcie pulpitu (`explorer`, do 90 s); odpowiedź startu: `katalog_pracy`, `gniazdo`, `podglad` (adres podglądu w przeglądarce), `vnc` (adres serwera VNC), `przydzial` |
| polecenie | skrypt PowerShell (`-EncodedCommand`, kod programu przez `exit $LASTEXITCODE`, szerokość wierszy 4096) w `C:\praca`; `desktop=true` uruchamia program z oknem zadaniem harmonogramu w sesji pulpitu i zwraca plik dziennika `.srodowisko\okno-<id>.log`; po limicie czasu procesy uruchomione z katalogu pracy są kończone; polecenie ma od 1 do 16000 znaków |
| przesył | katalog wymiany i `robocopy` (`replace=true` jako `/MIR`, bez katalogu `.srodowisko`); ścieżki pobrania bez `..`, liter dysków i znaków niedozwolonych w nazwach Windows; katalog wymiany jest czyszczony po każdym przesyle |
| ekran | klient VNC Code CLI (protokół RFB 3.3, 3.7, 3.8, zabezpieczenie `None`), limit połączenia 60 s (`DANACO_CODE_CLI_VM_LOCAL_WINDOWS_VNC_TIMEOUT_S`); seria akcji sprawdzana przed przygotowaniem schowka dla `paste`; schowek pulpitu czeka do 10 s |
| zatrzymanie | usunięcie kontenera i katalogu sesji |

Porty:

| Port kontenera | Usługa | Publikacja na hoście |
|---|---|---|
| 22 (`DANACO_CODE_CLI_VM_LOCAL_WINDOWS_SSH_PORT`) | OpenSSH Windows, powłoka PowerShell | `127.0.0.1:<port przydzielony>` |
| 5900 (`DANACO_CODE_CLI_VM_LOCAL_WINDOWS_VNC_PORT`) | ekran VNC (QEMU), bez hasła | `127.0.0.1:<port przydzielony>`, pole `vnc` odpowiedzi startu |
| 8006 (`DANACO_CODE_CLI_VM_LOCAL_WINDOWS_WEB_PORT`) | podgląd ekranu w przeglądarce (dockur) | `http://127.0.0.1:<port przydzielony>`, pole `podglad` odpowiedzi startu |
| 3389/tcp i 3389/udp (`DANACO_CODE_CLI_VM_LOCAL_WINDOWS_RDP_PORT`) | RDP | `127.0.0.1:<port przydzielony>` |

Ekran VNC (port 5900 kontenera) i podgląd noVNC (port 8006) obrazu dockur są publikowane wyłącznie na `DANACO_CODE_CLI_VM_LOCAL_BIND_ADDRESS` (`127.0.0.1`) bez hasła VNC: każde konto lokalne hosta Code CLI może połączyć się z pulpitem maszyny i danymi projektu. Na hoście wieloużytkownikowym (współdzielony laptop, serwer klienta) używaj formy chmury albo ogranicz konta hosta.

### 3.4 Limity i czasy

| Narzędzie | Limit operacji (`timeoutS` żądania) |
|---|---|
| `VmWindowsInfo` | bez operacji maszyny |
| `VmWindowsStatus` | `DANACO_CODE_CLI_TOOLS_VM_STATUS_TIMEOUT_S` (60 s) |
| `VmWindowsStart` | `DANACO_CODE_CLI_TOOLS_VM_START_QUEUE_S` + `DANACO_CODE_CLI_TOOLS_VM_START_TIMEOUT_S` (21600 s + 300 s) |
| `VmWindowsStop` | `DANACO_CODE_CLI_TOOLS_VM_STOP_TIMEOUT_S` (120 s); skróty plików planu: 120 s na 100 plików |
| `VmWindowsExec` | `timeout_s` (domyślnie `DANACO_CODE_CLI_TOOLS_VM_EXEC_TIMEOUT_DEFAULT_S`, 1800 s, najwyżej `DANACO_CODE_CLI_TOOLS_VM_EXEC_TIMEOUT_MAX_S`, 7200 s) + `DANACO_CODE_CLI_TOOLS_VM_CLIENT_MARGIN_S` (60 s) |
| `VmWindowsUpload` | `DANACO_CODE_CLI_TOOLS_VM_TRANSFER_TIMEOUT_S` (1800 s) |
| `VmWindowsGet` | `DANACO_CODE_CLI_TOOLS_VM_TRANSFER_TIMEOUT_S` (1800 s) |
| `VmWindowsScreenshot` | `DANACO_CODE_CLI_TOOLS_VM_SHORT_TIMEOUT_S` (120 s) |
| `VmWindowsInput` | `DANACO_CODE_CLI_TOOLS_VM_RUN_TIMEOUT_S` (300 s) na serię |

### 3.5 Kody wyjścia

| Kod | Warunek | Skutek | Treść |
|---|---|---|---|
| 0 | operacja udana | wynik narzędzia bez błędu | odpowiedź operacji |
| kod polecenia | `Exec`: polecenie zakończone kodem różnym od 0 | wiersz `EXIT <kod> <czas>` | wyjście polecenia |
| 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`) | host nie ma zdolności formy lokalnej dla środowiska | operacja niewykonana | `forma local niedostępna dla puli <pula> (<źródło>):` i powody |
| 124 (`DANACO_CODE_CLI_TOOLS_VM_TIMEOUT_CODE`) | upływ limitu operacji albo polecenia | procesy operacji przerwane, wynik z `timedOut: true` | `TIMEOUT 124 <czas>` (`Exec`) albo `przekroczony limit operacji <N> s` |
| 1 (`DANACO_CODE_CLI_VM_LOCAL_ERROR_CODE`) | stos odrzucił operację albo proces środowiska kontenerów zakończył się błędem | wynik błędu, maszyna bez zmian albo usunięta (nieudany start) | opis po polsku: `brak wolnego gniazda puli <pula> na tym hoście (zajęte N/N: <sesje>)` (`linux`, `windows`), `brak wolnego gniazda rodzaju <rodzaj>: zajęte N/N (sesje: …)` (`design-studio`) |

## 4. Pliki i formaty

| Ścieżka | Konto:grupa | Tryb | Format | Rola |
|---|---|---|---|---|
| `native/vm/guides/windows-local.md` | konto repozytorium | 0644 | Markdown UTF-8 | ten dokument (źródło) |
| `src/tools/native/vm/guides/windows-local.md` | konto repozytorium | 0644 | Markdown UTF-8 | ten dokument w Code CLI; katalog zmienia `DANACO_CODE_CLI_TOOLS_VM_GUIDES_DIR` |
| `$DANACO_SESSION/native/vm/sessions.json` | konto Code CLI | 0644 | JSON UTF-8 | rejestr sesji form |
| `$DANACO_SESSION/native/vm/state.json` | konto Code CLI | 0644 | JSON UTF-8 | odczyty skilli, maszyny sesji (czasy, `ttl_min`, skróty wysłanych i pobranych plików, ostatni zrzut), znaczniki stanu pul |
| `$DANACO_SESSION/native/vm/pools/<pula>.md` | konto Code CLI | 0644 | Markdown | pełny opis puli i skill maszyny zapisany przez `Info` albo `VmCatalog` |
| `$DANACO_SESSION/native/vm/guides/<środowisko>[-<forma>].md` | konto Code CLI | 0644 | Markdown | ten dokument zapisany przez `Vm<Pula>Info` (z `form`: jedna forma, bez `form`: obie) |
| `$DANACO_SESSION/native/vm/screens/` | konto Code CLI | 0755 | PNG | zrzuty ekranu i arkusze |
| `$DANACO_SESSION/native/vm/uploads/` | konto Code CLI | 0755 | TSV (ścieżka, rozmiar) | wykazy wysyłek |
| `$DANACO_SESSION/native/vm/ui/` | konto Code CLI | 0755 | tekst | pełne drzewa interfejsu `VmAndroidUi` |
| `<katalog stanu>/ssh/id_ed25519`, `.pub` | konto Code CLI | 0600 | klucz OpenSSH ed25519 | klucz hosta do SSH maszyn linux i windows |
| `<katalog stanu>/windows/account.env` | konto Code CLI | 0600 | wiersze `NAZWA=wartość` | `USERNAME` i `PASSWORD` konta Windows, przekazywane przez `--env-file` |
| `<katalog stanu>/windows/oem/install.bat` | konto Code CLI | 0644 | skrypt CMD | konfiguracja pierwszego logowania wzorca |
| `<katalog stanu>/windows/template/` | konto Code CLI | 0700 | katalog | `data.qcow2`, pliki stanu dockur, `WZORZEC.json` |
| `<katalog stanu>/windows/template-build/` | konto Code CLI | 0700 | katalog | instalacja wzorca, zarazem blokada przed drugą budową |
| `<katalog stanu>/windows/sessions/<nazwa kontenera>/` | konto Code CLI | 0700 | katalog | `storage/` (warstwa `data.qcow2` i pliki stanu), `shared/` (wymiana), `session.json`, `known_hosts` |
| `<katalog stanu>/windows/slots/<n>/` | konto Code CLI | 0700 | katalog | rezerwacja gniazda `n` (utworzenie katalogu jest atomowe), plik `sesja` z nazwą kontenera sesji |
| `<katalog stanu>/windows/` | konto Code CLI | 0700 | katalog | katalog stanu środowiska; system plików tego katalogu wyznacza `disk_free_gb` i `wolne_gb` |

Format rejestru sesji `sessions.json`: obiekt JSON; klucz `<pula>/<vm_session>`, wartość z polami `form` (`local` albo `cloud`), `pool`, `vmSession`, `profile` (pusty poza `design-studio`), `startedAt` (ms od 1970-01-01 UTC). Przykład:

```json
{"windows/abcd1234":{"form":"local","pool":"windows","vmSession":"abcd1234","profile":"","startedAt":1795132800000}}
```

Format `session.json` sesji formy lokalnej: obiekt JSON z polami nazwy kontenera, gniazda, portów hosta (`ports`: port kontenera na port hosta) i czasów startu (ms); w sesji linux i windows także `session` (`vm_session`), `ready` (start zakończony) i `lost` (powód zwolnienia gniazda sesji utraconej, brak pola w sesji działającej). Format `WZORZEC.json`: obiekt JSON opisu wzorca (data budowy, system, wersje, ustawienia, odcisk klucza SSH hosta dla `linux` i `windows`).

## 5. Polecenia

| Polecenie | Opcje | Kody wyjścia | Skutek |
|---|---|---|---|
| `VmWindowsInfo` `{"form":"local"}` | `include_skill`, `section` | 0 | opis puli, skill, ten dokument w pliku sesji, wiersze `formy pracy` i `forma wywołania` |
| `VmWindowsStatus` `{"form":"local"}` | `vm_session`, `unchanged_since` | 0, 69, 124, 1 | gniazda, kolejka, stan własnej sesji |
| `VmWindowsStart` `{"form":"local"}` | `ttl_min`, `upload_dir`, `get_on_stop`, `target_dir` | 0, 69, 124, 1 | sesja maszyny gotowa, wpis rejestru z formą `local` |
| `VmWindowsExec` `{"form":"local","command":"$PSVersionTable.PSVersion"}` | `commands`, `timeout_s`, `cwd`, `env`, `stdin`, `output` | 0, kod polecenia, 69, 124, 1 | polecenie w maszynie |
| `VmWindowsStop` `{}`, potem `{"plan_id":"plan-N"}` | `get_paths`, `target_dir` | 0, 69, 124, 1 | plan, potem zatrzymanie w formie z rejestru |
| `docker info` albo `podman info` | brak | 0: środowisko kontenerów działa; inny: forma lokalna niedostępna | sprawdzenie warunku „środowisko kontenerów” |
| `test -r /dev/kvm -a -w /dev/kvm` | brak | 0: dostęp do KVM; 1: brak urządzenia albo prawa | sprawdzenie warunku „KVM” |
| `nproc`, `free -m`, `df -BG $HOME/.local/share/danaco-code/vm` | brak | 0 | wątki, pamięć i wolne miejsce wobec wymagań stosu |
| `docker ps --filter label=pl.danaco.vm.environment=windows` | `--all` | 0 | kontenery-maszyny środowiska na hoście |

## 6. Kryteria odbioru

| Kryterium | Polecenie kontrolne | Wynik oczekiwany |
|---|---|---|
| zdolność formy | `VmWindowsInfo` `{"form":"local","include_skill":false}` | wiersz `formy pracy:` zawiera `local dostępna`, ostatni wiersz `forma wywołania: local (pole form)` |
| dokumentacja w pliku sesji | `VmWindowsInfo` `{"form":"local"}` | wiersz `dokumentacja środowiska windows (local): $DANACO_SESSION/native/vm/guides/windows-local.md` |
| start | `VmWindowsStart` z polem `"form":"local"` | pierwszy wiersz `gotowa: windows/<vm_session>` |
| rejestr sesji | `jq -r '.["windows/<vm_session>"].form' $DANACO_SESSION/native/vm/sessions.json` | `local` |
| forma z rejestru | `VmWindowsStatus` `{}` | wiersz `sesja <vm_session>: gotowa`, bez pola `form` w wywołaniu |
| zatrzymanie | `VmWindowsStop` `{}`, potem `{"plan_id":"plan-N"}` | `zatrzymano windows/<vm_session>`; wpis rejestru usunięty |
| odmowa bez wirtualizacji | `VmWindowsStatus` `{"form":"local"}` na hoście bez `docker` i `podman` na `PATH` | kod 69, pierwszy wiersz `forma local niedostępna dla puli windows (pole form):` |

---

© 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
Kontakt: support@danaco-group.pl

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
