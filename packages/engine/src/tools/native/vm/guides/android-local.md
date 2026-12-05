<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/vm/guides/android-local.md -->
<!-- Responsibility:   Documents android-local.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->
# Maszyny wirtualne Code CLI: środowisko `android`, forma lokalna (`local`)

| Pole | Wartość |
|---|---|
| Ścieżka dokumentu | `native/vm/guides/android-local.md` · `src/tools/native/vm/guides/android-local.md` |
| Klasa dokumentu | Specyfikacja |
| Wersja | 1.1.0 |
| Data | 2026-11-20 |
| Status | Obowiązujący |
| Odbiorcy | agent i Operator Danaco Code CLI pracujący narzędziami `VmAndroid*` w formie `local` |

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
   - 2.5 Zmienne stosu android
- 3. Zachowanie
   - 3.1 Zdolność hosta i wymagania stosu
   - 3.2 Rdzeń formy lokalnej
   - 3.3 Stos android
   - 3.4 Limity i czasy
   - 3.5 Kody wyjścia
- 4. Pliki i formaty
- 5. Polecenia
- 6. Kryteria odbioru

## 1. Przeznaczenie

Element: maszyny wirtualne środowiska `android` (Android 15) w formie `local`, obsługiwane narzędziami `VmAndroid*` programu `vm` Code CLI (`native/vm`, kopia w Code CLI `src/tools/native/vm`). Funkcja: start sesji maszyny z czystego wzorca, polecenia, przesył plików, ekran i zatrzymanie na maszynie użytkownika, na której działa Code CLI, z zasobów tej maszyny: środowiska kontenerów `docker` albo `podman`, KVM, procesora, pamięci i dysku. Każde wywołanie narzędzia działa w tle, a wynik doręcza Code CLI zdarzeniem `result`; narzędzia nie mają parametru oczekiwania.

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

Każde środowisko działa w dwóch niezależnych, współistniejących formach. Żadna zmienna konfiguracji nie wyłącza formy i nie istnieje przełącznik wykluczający jedną z nich. Formę wybiera każde wywołanie narzędzia `VmAndroid<Operacja>` osobno, według tabeli:

| Warunek | Skutek |
|---|---|
| wywołanie ma pole `form` z wartością `local` albo `cloud` | forma z pola, źródło „pole form” |
| pole `form` ma inną wartość | wywołanie odrzucone kodem `invalid_argument`; żadna operacja nie jest wykonana |
| brak pola, rejestr sesji ma wpis maszyny (`vm_session`) | forma z rejestru, źródło „rejestr sesji” |
| brak pola i wpisu, `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` = `local` albo `cloud` | forma z tej zmiennej, źródło „wartość domyślna” |
| brak pola i wpisu, `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` = `auto` albo wartość nieznana | `local`, gdy zdolność formy lokalnej dla środowiska `android` ma `available: true`, w przeciwnym razie `cloud` |

Przed wykonaniem operacji narzędzie sprawdza zdolność wybranej formy. Jeżeli forma `local` jest niedostępna, to wynik jest błędem z kodem wyjścia `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE` (domyślnie 69), a żadna operacja maszyny nie jest wykonana. Treść wyniku:

```text
forma local niedostępna dla puli android (<źródło wyboru>):
- <powód 1>
- <powód 2>
forma cloud dostępna: wywołaj VmAndroidStatus ponownie z form="cloud"
```

Gdy druga forma też jest niedostępna, ostatni wiersz brzmi `forma cloud również niedostępna:`, a po nim stoją jej powody. Dane wyniku: `exit_code`, `form`, `environment`, `available`, `reasons`, `details` i `other` (te same pola drugiej formy). `VmAndroidInfo` i `VmCatalog` nie odmawiają: podają stan obu form w wierszu `formy pracy` (`VmAndroidInfo`) albo `formy android` (`VmCatalog`).

Pola wejścia i ścieżki hosta (`diff_since`, `target_dir`, `package` i `activity` przy `VmAndroidInstall` z `run=true`) są sprawdzane przed przekazaniem żądania formie; błędne wywołanie nie wykonuje żadnej operacji maszyny.

### 1.3 Rejestr sesji i nakładanie się form

| Zdarzenie | Skutek w rejestrze `$DANACO_SESSION/native/vm/sessions.json` |
|---|---|
| udany `VmAndroidStart` | wpis `android/<vm_session>` z formą wywołania |
| `VmAndroidStart` tej samej maszyny w drugiej formie, gdy wpis istnieje | odmowa `ERR form_conflict: Maszyna android/<vm_session> działa w formie <forma>.` bez wywołania backendu; wpis i stan maszyny zostają (zatrzymanie `VmAndroidStop` w formie wpisu albo inna `vm_session`) |
| nieudany `VmAndroidStart` | brak zmiany |
| `VmAndroidStop` w formie wpisu | wpis usunięty |
| `VmAndroidStop` w formie innej niż wpis | wpis i stan sesji drugiej formy zostają |
| samoczynne zatrzymanie po `ttl_min` | zatrzymanie w formie zapisanej w rejestrze |

Formy nakładają się bez ograniczeń: jedna sesja Code CLI prowadzi jednocześnie maszyny obu form (różne `vm_session` albo różne środowiska), a łączna liczba sesji maszyn jednej sesji Code CLI w obu formach nie przekracza `DANACO_CODE_CLI_TOOLS_VM_MAX_SESSIONS` (domyślnie 4). Code CLI uruchomiony wewnątrz maszyny formy chmury korzysta w niej z formy lokalnej, jeżeli ta maszyna ma środowisko kontenerów, KVM i zasoby stosu; formy tej maszyny i hosta Code CLI są od siebie niezależne. Znaczniki przesyłów i zrzutów w `$DANACO_SESSION/native/vm/state.json` mają klucz `<pula>/<vm_session>` bez formy: wywołanie z jawnym `form` innym niż forma z rejestru korzysta ze znaczników maszyny drugiej formy, a `VmAndroidUpload` bez `replace=true` pomija wtedy pliki wysłane do tamtej maszyny.

### 1.4 Narzędzia środowiska

| Narzędzie | Wykonanie w formie lokalnej |
|---|---|
| `VmAndroidInfo` | bez operacji maszyny: zdolność obu form, opis puli i skill z katalogu wzorców, zapis tego dokumentu w pliku sesji |
| `VmAndroidStatus` | gniazda `<stan>/slots`, sesje z plików `session.json`, kolejka z plików `<stan>/queue` |
| `VmAndroidStart` | obraz stosu i wzorzec AVD przy pierwszym starcie, gniazdo albo kolejka do `DANACO_CODE_CLI_TOOLS_VM_START_QUEUE_S`, emulator w kontenerze, gotowość po starcie systemu (`DANACO_CODE_CLI_VM_LOCAL_ANDROID_BOOT_TIMEOUT_S`) |
| `VmAndroidStop` | plan bez wykazu niepobranych plików, potem usunięcie kontenera i katalogu gniazda |
| `VmAndroidExec` | `setsid sh -c` w kontenerze, powłoka urządzenia przez adb, `timeout -s KILL` (limit polecenia plus `DANACO_CODE_CLI_VM_LOCAL_ANDROID_EXEC_KILL_MARGIN_S`) |
| `VmAndroidUpload` | archiwum tar.gz rozpakowane do `<katalog stanu>/android/slots/<n>/wymiana/wejscie` (`/wymiana/wejscie` w kontenerze); wynik wymienia pakiety `.apk` i `.aab` |
| `VmAndroidGet` | `adb pull` ścieżek z katalogów `DANACO_CODE_CLI_VM_LOCAL_ANDROID_DOWNLOAD_PREFIXES` do `<katalog stanu>/android/slots/<n>/wymiana/wyjscie`, potem archiwum na host |
| `VmAndroidScreenshot` | `adb exec-out screencap -p`, kontrola sygnatury PNG |
| `VmAndroidInput` | jeden gest `adb shell input` na żądanie: `tap`, `swipe` (także `drag` i `scroll`), `text`, `keyevent` |
| `VmAndroidInstall` | APK: `adb install -r -t -g`; AAB: `bundletool build-apks` i `extract-apks` dla urządzenia, `adb install-multiple` |
| `VmAndroidRun` | `cmd package resolve-activity`, `am start -W`, czas startu z `TotalTime` |
| `VmAndroidUi` | `uiautomator dump`, najwyżej `DANACO_CODE_CLI_VM_LOCAL_ANDROID_UI_MAX_ELEMENTS` elementów |
| `VmAndroidLogcat` | `logcat -d -v threadtime -t <wiersze>`, bufor `crash` po wierszu `--- bufor awarii ---` |

Opis parametrów i wyników każdego narzędzia zawiera jego skill w pluginie `vm` Code CLI (`native/plugins/vm/tools/<Narzędzie>/SKILL.md`). Funkcje narzędzi: `VmAndroidInfo` — opis puli z katalogu wzorców, skill maszyny, ten dokument i stan obu form; `VmAndroidStatus` — gniazda, kolejka i stan własnej sesji; `VmAndroidStart` — start sesji maszyny z wzorca; `VmAndroidStop` — zatrzymanie w dwóch krokach: plan, potem `plan_id`; `VmAndroidExec` — polecenie albo seria poleceń w maszynie; `VmAndroidUpload` — wysyłka katalogu hosta do maszyny; `VmAndroidGet` — pobranie plików z maszyny na host; `VmAndroidScreenshot` — zrzut ekranu PNG; `VmAndroidInput` — seria akcji ekranu; `VmAndroidInstall` — instalacja pakietu `.apk` albo `.aab`; `VmAndroidRun` — uruchomienie aplikacji; `VmAndroidUi` — elementy interfejsu z tekstem i środkiem; `VmAndroidLogcat` — dziennik urządzenia.

## 2. Parametry

### 2.1 Parametry wywołania

| Parametr | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany |
|---|---|---|---|---|
| `form` | tekst | brak: forma z rejestru sesji, potem `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` | `local`, `cloud` | forma wykonania wywołania; `VmAndroidInfo` z `form` zapisuje dokumentację tej formy, bez `form` obu form |
| `vm_session` | tekst | 8 pierwszych znaków identyfikatora sesji Code CLI | 1–100 znaków `[A-Za-z0-9._@-]` | inna wartość oznacza osobną maszynę; `VmAndroidInfo` nie ma tego pola |
| `profile` (`VmAndroidStart`) | tekst | `phone` | `phone`, `tablet` | rodzaj urządzenia: ekran `1080x2400@420` albo `1600x2560@320` |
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

Katalog wzorców (`vms.json` i skille maszyn) obowiązuje obie formy: `VmAndroidInfo` i `VmCatalog` czytają z niego opis puli i skill maszyny. Jeżeli `DANACO_CODE_CLI_VM_LOCAL_CATALOG_DIR` zawiera `vms.json` na hoście Code CLI, to katalog jest czytany wprost; w przeciwnym razie narzędzie po zgodzie kontroli uprawnień (`sideEffects: network`, cel `<host>:<katalog>/`) kopiuje wykaz i skille z `DANACO_CODE_CLI_VM_LOCAL_CATALOG_HOST` programem `rsync` do katalogu kopii, nie częściej niż co `DANACO_CODE_CLI_VM_LOCAL_CATALOG_SYNC_INTERVAL_S` sekund.

Host bez katalogu wzorców (laptop, serwer klienta bez dostępu do `DANACO_CODE_CLI_VM_LOCAL_CATALOG_HOST`): `VmAndroidInfo` kończy się powodzeniem z wierszem `katalog wzorców niedostępny: <powód>`, zapisuje dokumentację środowiska i uznaje ją za odczyt skilla maszyny (gdy `include_skill` nie jest `false`), więc `VmAndroidStart` i `VmAndroidExec` nie zwracają `skill_required`. `VmCatalog` zwraca wtedy `ERR catalog_unavailable`.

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

### 2.5 Zmienne stosu android

| Zmienna | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany |
|---|---|---|---|---|
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_IMAGE` | tekst | `danaco/vm-local-android:1` | tekst | obraz stosu budowany lokalnie przy pierwszym starcie |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_BASE_IMAGE` | tekst | `debian:bookworm-slim@sha256:3783cc01769c7b2b1b83a5c5ad96c815348e28ed7da68e2e3687004faa906251` | tekst | obraz bazowy przepisu |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_SYSTEM_PACKAGES` | tekst | `libx11-6 libx11-xcb1 libxext6 libxrender1 libxfixes3 libxi6 libxkbcommon0 libnss3 libdrm2 libgbm1 libpulse0 ca-certificates socat curl unzip` | tekst | pakiety Debiana: biblioteki emulatora bez okna i programy budowy |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_JAVA_PACKAGE` | tekst | `openjdk-17-jre-headless` | tekst | Java dla `sdkmanager`, `apkanalyzer`, `keytool` i bundletool |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_CMDLINE_TOOLS_URL` | tekst | `https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip` | adres URL | archiwum Android SDK Command-line Tools |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_SDK_PACKAGES` | tekst | `platform-tools emulator` | tekst | pakiety `sdkmanager` poza obrazem systemu, rozdzielone odstępami |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_SYSTEM_IMAGE` | tekst | `system-images;android-35;google_apis;x86_64` | tekst | pakiet obrazu systemu; wyznacza platformę, znacznik i ABI AVD |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_BUNDLETOOL_URL` | tekst | `https://github.com/google/bundletool/releases/download/1.18.3/bundletool-all-1.18.3.jar` | adres URL | plik JAR bundletool |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_BUILD_TIMEOUT_S` | liczba | `3600` | liczba całkowita ≥ 0 | limit budowy obrazu w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_SDK_DIR` | tekst | pusty | ścieżka | SDK hosta podpinane tylko do odczytu w miejscu SDK obrazu; puste oznacza SDK obrazu |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_CONTAINER_SDK_DIR` | tekst | `/sdk` | ścieżka | katalog Android SDK w kontenerze |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_CONTAINER_BUNDLETOOL` | tekst | `/opt/bundletool/bundletool.jar` | tekst | bundletool w kontenerze |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_APK_ANALYZER` | tekst | `cmdline-tools/latest/bin/apkanalyzer` | tekst | `apkanalyzer` względem katalogu SDK |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_CONTAINER_JAVA` | tekst | `java` | tekst | program Java w kontenerze (bundletool) |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_CONTAINER_KEYTOOL` | tekst | `keytool` | tekst | program `keytool` w kontenerze (klucz debug) |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_MOUNT_SESSION` | tekst | `/sesja` | tekst | katalog sesji w kontenerze |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_MOUNT_TEMPLATE` | tekst | `/wzorzec` | tekst | katalog wzorca w kontenerze |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_MOUNT_EXCHANGE` | tekst | `/wymiana` | tekst | katalog wymiany plików w kontenerze |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_MOUNT_DEVICE_TOOLS` | tekst | `/urzadzenie` | tekst | katalog narzędzi urządzenia w kontenerze |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_PIDS_LIMIT` | liczba | `4096` | liczba całkowita ≥ 0 | limit procesów kontenera |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_ADB_SERVER_PORT` | liczba | `5037` | liczba całkowita ≥ 0 | port serwera adb w kontenerze |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_CONSOLE_PORT` | liczba | `5554` | liczba całkowita ≥ 0 | port konsoli emulatora (numer urządzenia `emulator-<port>`) |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_ADB_PUBLISH_PORT` | liczba | `0` | liczba całkowita ≥ 0 | pierwszy port publikacji serwera adb na `127.0.0.1` (gniazdo `n`: port + n − 1); 0 bez publikacji |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_SLOTS` | liczba | `2` | liczba całkowita ≥ 0 | najwyższa liczba sesji naraz przed ograniczeniem zasobami hosta |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_CPUS` | liczba | `4` | liczba całkowita ≥ 0 | procesory emulatora (`hw.cpu.ncore`) i wymaganie wobec hosta |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_MEMORY_MB` | liczba | `4096` | liczba całkowita ≥ 0 | pamięć emulatora (`hw.ramSize`) i wymaganie wobec hosta |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_HEAP_MB` | liczba | `512` | liczba całkowita ≥ 0 | sterta maszyny wirtualnej Androida (`vm.heapSize`) |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_DISK_GB` | liczba | `24` | liczba całkowita ≥ 0 | wolny dysk wymagany na obraz, wzorzec i sesje |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_DATA_PARTITION` | tekst | `8G` | tekst | partycja danych AVD (`disk.dataPartition.size`) |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_GPU_MODE` | tekst | `swiftshader_indirect` | tekst | tryb grafiki emulatora |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_PHONE_SCREEN` | tekst | `1080x2400@420` | tekst | ekran profilu `phone`: szerokość, wysokość, dpi |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_TABLET_SCREEN` | tekst | `1600x2560@320` | tekst | ekran profilu `tablet` |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_DEVICE_TOOLS_DIR` | tekst | (pusta) | ścieżka | katalog hosta z podkatalogiem `bin` narzędzi urządzenia; pusta wartość albo brak podkatalogu pomija krok |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_DEVICE_BIN_DIR` | tekst | `/data/local/tmp/bin` | ścieżka | katalog narzędzi w urządzeniu, dopisywany do `PATH` poleceń |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_LOCALE` | tekst | `pl-PL` | tekst | język urządzenia we wzorcu i w specyfikacji AAB |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_TIMEZONE` | tekst | `Europe/Warsaw` | tekst | strefa czasu urządzenia we wzorcu |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_NETWORK_PROBE_HOST` | tekst | `example.org` | tekst | nazwa sprawdzana przez `ping` po połączeniu Wi-Fi |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_NETWORK_PROBE_COMMAND` | tekst | `ping -c 1 -W 3 {host}` | polecenie powłoki urządzenia | próba sieci urządzenia; `{host}` to `NETWORK_PROBE_HOST` |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_NETWORK_WIFI_COMMAND` | tekst | `svc wifi enable; cmd wifi connect-network AndroidWifi open` | polecenie powłoki urządzenia | włączenie Wi-Fi emulatora przed próbą sieci |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_DOWNLOAD_BASE` | tekst | `/sdcard/` | ścieżka urządzenia | katalog, od którego liczą się względne ścieżki pobrania |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_RUN_TIMEOUT_S` | liczba | `120` | liczba całkowita ≥ 0 | limit startu kontenera |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_STEP_TIMEOUT_S` | liczba | `120` | liczba całkowita ≥ 0 | limit jednego kroku adb albo środowiska kontenerów |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_PROBE_TIMEOUT_S` | liczba | `15` | liczba całkowita ≥ 0 | limit jednej próby stanu urządzenia |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_BOOT_TIMEOUT_S` | liczba | `240` | liczba całkowita ≥ 0 | limit startu systemu sesji |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_TEMPLATE_BOOT_TIMEOUT_S` | liczba | `300` | liczba całkowita ≥ 0 | limit startu systemu przy budowie wzorca |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_LAUNCHER_WAIT_S` | liczba | `60` | liczba całkowita ≥ 0 | najdłuższe oczekiwanie na pulpit po starcie systemu |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_NETWORK_WAIT_S` | liczba | `60` | liczba całkowita ≥ 0 | najdłuższe oczekiwanie na internet w urządzeniu |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_ROOT_ATTEMPTS` | liczba | `3` | liczba całkowita ≥ 0 | liczba prób `adb root` |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_ROOT_WAIT_S` | liczba | `30` | liczba całkowita ≥ 0 | oczekiwanie na uid 0 po jednej próbie |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_LOG_LINES` | liczba | `15` | liczba całkowita ≥ 0 | liczba wierszy końca dziennika kontenera w błędzie startu emulatora |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_SHUTDOWN_WAIT_S` | liczba | `120` | liczba całkowita ≥ 0 | oczekiwanie na koniec kontenera po wyłączeniu wzorca |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_SETTLE_S` | liczba | `5` | liczba całkowita ≥ 0 | pauza po `adb root` i restarcie systemu przy budowie wzorca |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_CONVERT_TIMEOUT_S` | liczba | `1800` | liczba całkowita ≥ 0 | limit spłaszczenia jednego obrazu dysku |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_POLL_MS` | liczba | `1000` | liczba całkowita ≥ 0 | odstęp prób stanu urządzenia i kolejki w milisekundach |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_EXEC_KILL_MARGIN_S` | liczba | `5` | liczba całkowita ≥ 0 | margines `timeout -s KILL` ponad limit polecenia |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_COMMAND_MAX_CHARS` | liczba | `16000` | liczba całkowita ≥ 0 | najdłuższe polecenie urządzenia |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_TYPE_MAX_CHARS` | liczba | `500` | liczba całkowita ≥ 0 | najdłuższy tekst akcji `type` |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_SWIPE_MS` | liczba | `300` | liczba całkowita ≥ 0 | czas gestu przesunięcia |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_MAX_COORDINATE` | liczba | `8192` | liczba całkowita ≥ 0 | największa współrzędna gestu |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_LOGCAT_LINES` | liczba | `500` | liczba całkowita ≥ 0 | liczba wierszy dziennika bez pola `lines` |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_LOGCAT_LINES_MIN` | liczba | `10` | liczba całkowita ≥ 0 | najmniejsza liczba wierszy dziennika |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_LOGCAT_LINES_MAX` | liczba | `5000` | liczba całkowita ≥ 0 | największa liczba wierszy dziennika |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_CRASH_LINES` | liczba | `200` | liczba całkowita ≥ 0 | liczba wierszy bufora awarii |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_LOG_MAX_CHARS` | liczba | `400000` | liczba całkowita ≥ 0 | limit znaków dziennika w wyniku |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_CRASH_MAX_CHARS` | liczba | `50000` | liczba całkowita ≥ 0 | limit znaków bufora awarii w wyniku |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_UI_MAX_ELEMENTS` | liczba | `300` | liczba całkowita ≥ 0 | najwyższa liczba elementów drzewa interfejsu |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_DOWNLOAD_PREFIXES` | tekst | `/sdcard/ /storage/emulated/0/ /data/local/tmp/` | tekst | katalogi urządzenia dozwolone dla pobrania, rozdzielone odstępami |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_DOWNLOAD_MAX_MATCHES` | liczba | `200` | liczba całkowita ≥ 0 | najwyższa liczba trafień wzorca jednej ścieżki |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_LISTED_MAX` | liczba | `50` | liczba całkowita ≥ 0 | najwięcej pozycji wykazów w odpowiedzi `upload` i `get` (pakiety, ścieżki, pominięte pliki) |
| `DANACO_CODE_CLI_VM_LOCAL_ANDROID_DEBUG_KEYSTORE_PASS` | tekst | `android` | tekst | hasło klucza debug podpisującego APK z AAB (jawne jak w Android SDK) |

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

Wymagania i zasoby stosu `android`:

| Wymaganie | Wartość domyślna | Zmienna |
|---|---|---|
| środowisko kontenerów | `docker` albo `podman` z udaną próbą `info` | `DANACO_CODE_CLI_VM_LOCAL_RUNTIME` |
| akceleracja sprzętowa | preferowana: kvm (Linux, odczyt i zapis `/dev/kvm`), hvf (macOS), whpx (Windows); brak daje emulację tcg z ostrzeżeniem | `DANACO_CODE_CLI_VM_LOCAL_ACCEL`, `DANACO_CODE_CLI_VM_LOCAL_KVM_DEVICE` |
| wątki procesora hosta | co najmniej 4 | `DANACO_CODE_CLI_VM_LOCAL_ANDROID_CPUS` |
| pamięć hosta | co najmniej 4096 MB | `DANACO_CODE_CLI_VM_LOCAL_ANDROID_MEMORY_MB` |
| wolne miejsce katalogu stanu | co najmniej 24 GB | `DANACO_CODE_CLI_VM_LOCAL_ANDROID_DISK_GB` |
| programy hosta | brak poza środowiskiem kontenerów | — |
| przydział emulatora | 4 vCPU, 4096 MB pamięci, sterta 512 MB, partycja danych `8G` | `DANACO_CODE_CLI_VM_LOCAL_ANDROID_CPUS`, `DANACO_CODE_CLI_VM_LOCAL_ANDROID_MEMORY_MB`, `DANACO_CODE_CLI_VM_LOCAL_ANDROID_HEAP_MB`, `DANACO_CODE_CLI_VM_LOCAL_ANDROID_DATA_PARTITION` |
| gniazda | 2, ograniczone do liczby emulatorów, które pomieszczą procesory i pamięć hosta, co najmniej 1; kolejka do 21600 s | `DANACO_CODE_CLI_VM_LOCAL_ANDROID_SLOTS`, `DANACO_CODE_CLI_TOOLS_VM_START_QUEUE_S` |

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

### 3.3 Stos android

Maszyna: emulator Androida 15 (API 35, obraz `system-images;android-35;google_apis;x86_64`) bez okna z KVM w kontenerze, sesja na warstwach qcow2 nad wzorcem AVD, adb wewnątrz kontenera. Katalog stanu stosu: `<katalog stanu>/android` (dalej `<stan>`).

| Etap | Działanie |
|---|---|
| obraz | gdy środowisko kontenerów nie zna obrazu `danaco/vm-local-android:1`, stos buduje go poleceniem `build -t danaco/vm-local-android:1 -f - <stan>/image-context` z przepisem na wejściu: obraz bazowy `DANACO_CODE_CLI_VM_LOCAL_ANDROID_BASE_IMAGE`, pakiety `DANACO_CODE_CLI_VM_LOCAL_ANDROID_SYSTEM_PACKAGES` i `openjdk-17-jre-headless`, Android SDK w `/sdk` (Command-line Tools z `DANACO_CODE_CLI_VM_LOCAL_ANDROID_CMDLINE_TOOLS_URL`, `sdkmanager` z pakietami `platform-tools emulator` i obrazem systemu po akceptacji licencji), bundletool w `/opt/bundletool/bundletool.jar`; budowa jednorazowa, wymaga sieci, limit 3600 s, kroki w notatkach zadania; `DANACO_CODE_CLI_VM_LOCAL_ANDROID_SDK_DIR` podpina SDK hosta tylko do odczytu w miejscu SDK obrazu |
| wzorzec AVD | pierwszy start (brak `<stan>/template/avd/danaco.avd/userdata-qemu.img`) zakłada AVD `danaco` (bez Sklepu Play, kamer i dźwięku, zimny start), uruchamia go (limit 300 s), ustawia urządzenie (bez animacji, ekran nie gaśnie, instalacja z adb bez weryfikacji, strefa `Europe/Warsaw`, język `pl-PL`), zapisuje sieć Wi-Fi `AndroidWifi`, restartuje system, zamyka go i spłaszcza warstwy qcow2 programem `qemu-img` z SDK obrazu; opis: `<stan>/template/WZORZEC.json`; start równoległy czeka na budowę innego procesu (blokada `<stan>/template.lock` z numerem procesu; blokada procesu, który nie działa, jest zdejmowana); usunięcie `<stan>/template` wymusza nowy wzorzec |
| sesja | gniazdo `<stan>/slots/<n>` z `session.json` i katalogami `sesja` (AVD z dowiązaniami do obrazów wzorca, katalog domowy, pliki tymczasowe, klucz debug) oraz `wymiana` (`wejscie`, `wyjscie`); kontener `<DANACO_CODE_CLI_VM_LOCAL_CONTAINER_PREFIX>-android-<skrót>-<n>` (`<skrót>`: 8 znaków SHA-256 ścieżki `<stan>`), etykiety rdzenia `.form=local`, `.environment=android`, `.kind=session`, `.slot`, `.session`, `.profile`, konto procesów i dostęp do KVM rdzenia, `--cap-drop ALL`, `no-new-privileges`, `--pids-limit 4096`; montowania: wzorzec tylko do odczytu w `/wzorzec`, `sesja` w `/sesja`, `wymiana` w `/wymiana`, narzędzia urządzenia w `/urzadzenie` (gdy istnieje `<korzeń programów>/code/android-emulator/urzadzenie/bin`); emulator: `-no-window -no-audio -no-boot-anim -gpu swiftshader_indirect -no-metrics -ports 5554,5555 -no-snapshot`; po starcie systemu (240 s): pulpit (60 s), `adb root` (3 próby co 30 s), Wi-Fi z próbą `ping example.org` (60 s; brak sieci nie przerywa startu, wynik podaje przyczynę), narzędzia urządzenia w `/data/local/tmp/bin`; profile `phone` (ekran `1080x2400@420`) i `tablet` (`1600x2560@320`) różnią się tylko ekranem w `config.ini` sesji |
| kolejka | przy zajętych gniazdach start czeka najwyżej `DANACO_CODE_CLI_TOOLS_VM_START_QUEUE_S` (21600 s) w kolejce plików `<stan>/queue`; gniazdo zajmuje pierwszy wpis żywego procesu; gniazda porzucone (start przerwany razem z procesem, gotowa sesja bez działającego kontenera) są zwalniane przy każdym przejściu; ponowny start tej samej `vm_session` przy działającej sesji zwraca `juz_trwala`, a start trwający w innym wywołaniu jest przeczekiwany |
| polecenie | `setsid sh -c` w kontenerze z `timeout -s KILL <limit polecenia + 5>` i powłoką urządzenia przez adb, polecenie do 16000 znaków, `PATH` urządzenia uzupełniony o `/data/local/tmp/bin`; po limicie albo zatrzymaniu zadania grupa procesów w kontenerze dostaje `SIGKILL`, wynik ma `timedOut` i kod 124 |
| przesył | wysyłka: tar.gz rozpakowany do `<stan>/slots/<n>/wymiana/wejscie` (`/wymiana/wejscie` w kontenerze), `replace` czyści katalog, limity 2048 MB i 20000 plików, wynik wymienia pakiety `.apk` i `.aab` (najwyżej 50 pozycji); pobranie: od 1 do 50 ścieżek w katalogach `/sdcard/`, `/storage/emulated/0/`, `/data/local/tmp/` (ścieżka względna liczy się od `/sdcard/`, bez `..` i znaków powłoki), wzorce przez `ls -d` do 200 trafień, `adb pull` do `<stan>/slots/<n>/wymiana/wyjscie`, potem archiwum ze ścieżką urządzenia (`sdcard/Download/raport.txt`) w limitach 2048 MB i 20000 plików |
| ekran i dotyk | zrzut `adb exec-out screencap -p` z kontrolą sygnatury PNG; jeden gest na żądanie: `input tap`, `input swipe … 300`, `input text` (1–500 znaków ASCII, odstęp jako `%s`), `input keyevent` (nazwy `enter`, `wstecz`, `back`, `esc`, `home`, `start`, `tab`, `del`, `backspace`, `delete`, `menu`, `aplikacje`, `app_switch`, `power`, `gora`, `dol`, `lewo`, `prawo`, `spacja`, `szukaj`, `glosniej`, `ciszej`, zapis `KEYCODE_…` albo kod liczbowy); współrzędne od 0 do 8192; błąd gestu przerywa serię |
| aplikacje | instalacja pliku z `<stan>/slots/<n>/wymiana/wejscie` bez dowiązań na ścieżce: APK z pakietem z `apkanalyzer manifest application-id` i `adb install -r -t -g`; AAB z kluczem debug sesji (`keytool`, hasło `android`), `bundletool build-apks` i `extract-apks` dla specyfikacji urządzenia (ABI z obrazu systemu, język `pl-PL`, gęstość i API z urządzenia), `adb install-multiple`; uruchomienie: aktywność podana albo startowa z `cmd package resolve-activity`, `am start -W`, czas startu z `TotalTime` (limit 120 s) |
| interfejs i dziennik | `uiautomator dump`: elementy z tekstem, opisem albo klikalne, ze środkiem (`srodek`) i granicami, najwyżej 300; `logcat -d -v threadtime -t <wiersze>` (bez `lines` 500, zakres 10–5000), proces pakietu (`pidof`), filtr znaczników, po wierszu `--- bufor awarii ---` bufor `crash` (200 wierszy); limity tekstu 400000 i 50000 znaków |
| zatrzymanie | usunięcie kontenera i katalogu gniazda (warstwy sesji, przesłane i pobierane pliki) |

Różnice wobec puli android maszyn Danaco: brak przekazania portów hosta (`host_ports`) i trybu `wzorzec` z zatwierdzaniem (wzorzec buduje pierwszy start); Android SDK, Java i bundletool pochodzą z obrazu stosu.

Porty:

| Port kontenera | Usługa | Publikacja na hoście |
|---|---|---|
| 5554 i 5555 (`DANACO_CODE_CLI_VM_LOCAL_ANDROID_CONSOLE_PORT`, +1) | konsola i adb emulatora wewnątrz kontenera | brak |
| 5037 (`DANACO_CODE_CLI_VM_LOCAL_ANDROID_ADB_SERVER_PORT`) | serwer adb kontenera | brak przy `DANACO_CODE_CLI_VM_LOCAL_ANDROID_ADB_PUBLISH_PORT` = 0; przy wartości N > 0 gniazdo `n` publikuje `127.0.0.1:<N + n - 1>` |

### 3.4 Limity i czasy

| Narzędzie | Limit operacji (`timeoutS` żądania) |
|---|---|
| `VmAndroidInfo` | bez operacji maszyny |
| `VmAndroidStatus` | `DANACO_CODE_CLI_TOOLS_VM_STATUS_TIMEOUT_S` (60 s) |
| `VmAndroidStart` | `DANACO_CODE_CLI_TOOLS_VM_START_QUEUE_S` + `DANACO_CODE_CLI_TOOLS_VM_START_TIMEOUT_S` (21600 s + 300 s) |
| `VmAndroidStop` | `DANACO_CODE_CLI_TOOLS_VM_STOP_TIMEOUT_S` (120 s); skróty plików planu: 120 s na 100 plików |
| `VmAndroidExec` | `timeout_s` (domyślnie `DANACO_CODE_CLI_TOOLS_VM_EXEC_TIMEOUT_DEFAULT_S`, 1800 s, najwyżej `DANACO_CODE_CLI_TOOLS_VM_EXEC_TIMEOUT_MAX_S`, 7200 s) + `DANACO_CODE_CLI_TOOLS_VM_CLIENT_MARGIN_S` (60 s) |
| `VmAndroidUpload` | `DANACO_CODE_CLI_TOOLS_VM_TRANSFER_TIMEOUT_S` (1800 s) |
| `VmAndroidGet` | `DANACO_CODE_CLI_TOOLS_VM_TRANSFER_TIMEOUT_S` (1800 s) |
| `VmAndroidScreenshot` | `DANACO_CODE_CLI_TOOLS_VM_SHORT_TIMEOUT_S` (120 s) |
| `VmAndroidInput` | `DANACO_CODE_CLI_TOOLS_VM_TOUCH_TIMEOUT_S` (60 s) na każdy gest |
| `VmAndroidInstall` | `DANACO_CODE_CLI_TOOLS_VM_INSTALL_TIMEOUT_S` (900 s) |
| `VmAndroidRun` | `DANACO_CODE_CLI_TOOLS_VM_RUN_TIMEOUT_S` (300 s) |
| `VmAndroidUi` | `DANACO_CODE_CLI_TOOLS_VM_SHORT_TIMEOUT_S` (120 s) |
| `VmAndroidLogcat` | `DANACO_CODE_CLI_TOOLS_VM_RUN_TIMEOUT_S` (300 s) |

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
| `native/vm/guides/android-local.md` | konto repozytorium | 0644 | Markdown UTF-8 | ten dokument (źródło) |
| `src/tools/native/vm/guides/android-local.md` | konto repozytorium | 0644 | Markdown UTF-8 | ten dokument w Code CLI; katalog zmienia `DANACO_CODE_CLI_TOOLS_VM_GUIDES_DIR` |
| `$DANACO_SESSION/native/vm/sessions.json` | konto Code CLI | 0644 | JSON UTF-8 | rejestr sesji form |
| `$DANACO_SESSION/native/vm/state.json` | konto Code CLI | 0644 | JSON UTF-8 | odczyty skilli, maszyny sesji (czasy, `ttl_min`, skróty wysłanych i pobranych plików, ostatni zrzut), znaczniki stanu pul |
| `$DANACO_SESSION/native/vm/pools/<pula>.md` | konto Code CLI | 0644 | Markdown | pełny opis puli i skill maszyny zapisany przez `Info` albo `VmCatalog` |
| `$DANACO_SESSION/native/vm/guides/<środowisko>[-<forma>].md` | konto Code CLI | 0644 | Markdown | ten dokument zapisany przez `Vm<Pula>Info` (z `form`: jedna forma, bez `form`: obie) |
| `$DANACO_SESSION/native/vm/screens/` | konto Code CLI | 0755 | PNG | zrzuty ekranu i arkusze |
| `$DANACO_SESSION/native/vm/uploads/` | konto Code CLI | 0755 | TSV (ścieżka, rozmiar) | wykazy wysyłek |
| `$DANACO_SESSION/native/vm/ui/` | konto Code CLI | 0755 | tekst | pełne drzewa interfejsu `VmAndroidUi` |
| `<katalog stanu>/android/image-context/` | konto Code CLI | 0700 | katalog | pusty kontekst budowy obrazu |
| `<katalog stanu>/android/template/avd/danaco.avd/` | konto Code CLI | 0700 | katalog AVD | wzorzec urządzenia |
| `<katalog stanu>/android/template/WZORZEC.json` | konto Code CLI | 0644 | JSON UTF-8 | data, Android, API, język, wersja emulatora, obraz systemu, ustawienia |
| `<katalog stanu>/android/template.lock` | konto Code CLI | 0644 | numer procesu | blokada budowy wzorca |
| `<katalog stanu>/android/slots/<n>/` | konto Code CLI | 0700 | katalog | `session.json`, `sesja/`, `wymiana/wejscie`, `wymiana/wyjscie` |
| `<katalog stanu>/android/queue/<plik>` | konto Code CLI | 0644 | JSON UTF-8 `{"zadanie","since","pid"}` | wpis kolejki startu |
| `<katalog stanu>/android/` | konto Code CLI | 0700 | katalog | katalog stanu środowiska; system plików tego katalogu wyznacza `disk_free_gb` i `wolne_gb` |

Format rejestru sesji `sessions.json`: obiekt JSON; klucz `<pula>/<vm_session>`, wartość z polami `form` (`local` albo `cloud`), `pool`, `vmSession`, `profile` (pusty poza `design-studio`), `startedAt` (ms od 1970-01-01 UTC). Przykład:

```json
{"android/abcd1234":{"form":"local","pool":"android","vmSession":"abcd1234","profile":"","startedAt":1795132800000}}
```

Format `session.json` sesji formy lokalnej: obiekt JSON z polami nazwy kontenera, gniazda, portów hosta (`ports`: port kontenera na port hosta) i czasów startu (ms); w sesji linux i windows także `session` (`vm_session`), `ready` (start zakończony) i `lost` (powód zwolnienia gniazda sesji utraconej, brak pola w sesji działającej). Format `WZORZEC.json`: obiekt JSON opisu wzorca (data budowy, system, wersje, ustawienia, odcisk klucza SSH hosta dla `linux` i `windows`).

## 5. Polecenia

| Polecenie | Opcje | Kody wyjścia | Skutek |
|---|---|---|---|
| `VmAndroidInfo` `{"form":"local"}` | `include_skill`, `section` | 0 | opis puli, skill, ten dokument w pliku sesji, wiersze `formy pracy` i `forma wywołania` |
| `VmAndroidStatus` `{"form":"local"}` | `vm_session`, `unchanged_since` | 0, 69, 124, 1 | gniazda, kolejka, stan własnej sesji |
| `VmAndroidStart` `{"form":"local","profile":"phone"}` | `ttl_min`, `upload_dir`, `get_on_stop`, `target_dir` | 0, 69, 124, 1 | sesja maszyny gotowa, wpis rejestru z formą `local` |
| `VmAndroidExec` `{"form":"local","command":"getprop ro.build.version.release"}` | `commands`, `timeout_s`, `cwd`, `env`, `stdin`, `output` | 0, kod polecenia, 69, 124, 1 | polecenie w maszynie |
| `VmAndroidStop` `{}`, potem `{"plan_id":"plan-N"}` | `get_paths`, `target_dir` | 0, 69, 124, 1 | plan, potem zatrzymanie w formie z rejestru |
| `docker info` albo `podman info` | brak | 0: środowisko kontenerów działa; inny: forma lokalna niedostępna | sprawdzenie warunku „środowisko kontenerów” |
| `test -r /dev/kvm -a -w /dev/kvm` | brak | 0: dostęp do KVM; 1: brak urządzenia albo prawa | sprawdzenie warunku „KVM” |
| `nproc`, `free -m`, `df -BG $HOME/.local/share/danaco-code/vm` | brak | 0 | wątki, pamięć i wolne miejsce wobec wymagań stosu |
| `docker ps --filter label=pl.danaco.vm.environment=android` | `--all` | 0 | kontenery-maszyny środowiska na hoście |

## 6. Kryteria odbioru

| Kryterium | Polecenie kontrolne | Wynik oczekiwany |
|---|---|---|
| zdolność formy | `VmAndroidInfo` `{"form":"local","include_skill":false}` | wiersz `formy pracy:` zawiera `local dostępna`, ostatni wiersz `forma wywołania: local (pole form)` |
| dokumentacja w pliku sesji | `VmAndroidInfo` `{"form":"local"}` | wiersz `dokumentacja środowiska android (local): $DANACO_SESSION/native/vm/guides/android-local.md` |
| start | `VmAndroidStart` z polem `"form":"local"` | pierwszy wiersz `gotowa: android/<vm_session>` |
| rejestr sesji | `jq -r '.["android/<vm_session>"].form' $DANACO_SESSION/native/vm/sessions.json` | `local` |
| forma z rejestru | `VmAndroidStatus` `{}` | wiersz `sesja <vm_session>: gotowa`, bez pola `form` w wywołaniu |
| zatrzymanie | `VmAndroidStop` `{}`, potem `{"plan_id":"plan-N"}` | `zatrzymano android/<vm_session>`; wpis rejestru usunięty |
| odmowa bez wirtualizacji | `VmAndroidStatus` `{"form":"local"}` na hoście bez `docker` i `podman` na `PATH` | kod 69, pierwszy wiersz `forma local niedostępna dla puli android (pole form):` |

---

© 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
Kontakt: support@danaco-group.pl

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
