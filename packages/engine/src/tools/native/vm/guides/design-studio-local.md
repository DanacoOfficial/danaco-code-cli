<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/vm/guides/design-studio-local.md -->
<!-- Responsibility:   Documents design-studio-local.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->
# Maszyny wirtualne Code CLI: środowisko `design-studio`, forma lokalna (`local`)

| Pole | Wartość |
|---|---|
| Ścieżka dokumentu | `native/vm/guides/design-studio-local.md` · `src/tools/native/vm/guides/design-studio-local.md` |
| Klasa dokumentu | Specyfikacja |
| Wersja | 1.1.0 |
| Data | 2026-11-20 |
| Status | Obowiązujący |
| Odbiorcy | agent i Operator Danaco Code CLI pracujący narzędziami `VmDesignStudio*` w formie `local` |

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
   - 2.5 Zmienne stosu design-studio
   - 2.6 Zmienne klienta VNC formy lokalnej
- 3. Zachowanie
   - 3.1 Zdolność hosta i wymagania stosu
   - 3.2 Rdzeń formy lokalnej
   - 3.3 Stos design-studio
   - 3.4 Limity i czasy
   - 3.5 Kody wyjścia
- 4. Pliki i formaty
- 5. Polecenia
- 6. Kryteria odbioru

## 1. Przeznaczenie

Element: maszyny wirtualne środowiska `design-studio` (sandbox projektowy (Debian 13 z ekranem X11)) w formie `local`, obsługiwane narzędziami `VmDesignStudio*` programu `vm` Code CLI (`native/vm`, kopia w Code CLI `src/tools/native/vm`). Funkcja: start sesji maszyny z czystego wzorca, polecenia, przesył plików, ekran i zatrzymanie na maszynie użytkownika, na której działa Code CLI, z zasobów tej maszyny: środowiska kontenerów `docker` albo `podman`, procesora, pamięci i dysku. Każde wywołanie narzędzia działa w tle, a wynik doręcza Code CLI zdarzeniem `result`; narzędzia nie mają parametru oczekiwania.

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

Każde środowisko działa w dwóch niezależnych, współistniejących formach. Żadna zmienna konfiguracji nie wyłącza formy i nie istnieje przełącznik wykluczający jedną z nich. Formę wybiera każde wywołanie narzędzia `VmDesignStudio<Operacja>` osobno, według tabeli:

| Warunek | Skutek |
|---|---|
| wywołanie ma pole `form` z wartością `local` albo `cloud` | forma z pola, źródło „pole form” |
| pole `form` ma inną wartość | wywołanie odrzucone kodem `invalid_argument`; żadna operacja nie jest wykonana |
| brak pola, rejestr sesji ma wpis maszyny (`vm_session`, profil) | forma z rejestru, źródło „rejestr sesji” |
| brak pola i pola `profile`, sandboxy tej `vm_session` działają w obu formach | `ERR invalid_argument` z prośbą o pole `form` albo `profile`; `VmDesignStudioInfo` podaje wtedy formę domyślną |
| brak pola i wpisu, `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` = `local` albo `cloud` | forma z tej zmiennej, źródło „wartość domyślna” |
| brak pola i wpisu, `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` = `auto` albo wartość nieznana | `local`, gdy zdolność formy lokalnej dla środowiska `design-studio` ma `available: true`, w przeciwnym razie `cloud` |

Przed wykonaniem operacji narzędzie sprawdza zdolność wybranej formy. Jeżeli forma `local` jest niedostępna, to wynik jest błędem z kodem wyjścia `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE` (domyślnie 69), a żadna operacja maszyny nie jest wykonana. Treść wyniku:

```text
forma local niedostępna dla puli design-studio (<źródło wyboru>):
- <powód 1>
- <powód 2>
forma cloud dostępna: wywołaj VmDesignStudioStatus ponownie z form="cloud"
```

Gdy druga forma też jest niedostępna, ostatni wiersz brzmi `forma cloud również niedostępna:`, a po nim stoją jej powody. Dane wyniku: `exit_code`, `form`, `environment`, `available`, `reasons`, `details` i `other` (te same pola drugiej formy). `VmDesignStudioInfo` i `VmCatalog` nie odmawiają: podają stan obu form w wierszu `formy pracy` (`VmDesignStudioInfo`) albo `formy design-studio` (`VmCatalog`).

Pola wejścia i ścieżki hosta (`diff_since`, `target_dir`) są sprawdzane przed przekazaniem żądania formie; błędne wywołanie nie wykonuje żadnej operacji maszyny.

### 1.3 Rejestr sesji i nakładanie się form

| Zdarzenie | Skutek w rejestrze `$DANACO_SESSION/native/vm/sessions.json` |
|---|---|
| udany `VmDesignStudioStart` | wpis `design-studio/<vm_session>/<profil>` z formą wywołania |
| `VmDesignStudioStart` tej samej maszyny w drugiej formie, gdy wpis istnieje | odmowa `ERR form_conflict: Maszyna design-studio/<vm_session> działa w formie <forma>.` bez wywołania backendu; wpis i stan maszyny zostają (zatrzymanie `VmDesignStudioStop` w formie wpisu albo inna `vm_session`) |
| nieudany `VmDesignStudioStart` | brak zmiany |
| `VmDesignStudioStop` w formie wpisu | wpis usunięty |
| `VmDesignStudioStop` w formie innej niż wpis | wpis i stan sesji drugiej formy zostają |
| `VmDesignStudioProfile` | wpis przeniesiony pod klucz nowego profilu |
| samoczynne zatrzymanie po `ttl_min` | zatrzymanie w formie zapisanej w rejestrze |

Formy nakładają się bez ograniczeń: jedna sesja Code CLI prowadzi jednocześnie maszyny obu form (różne `vm_session` albo różne środowiska), a łączna liczba sesji maszyn jednej sesji Code CLI w obu formach nie przekracza `DANACO_CODE_CLI_TOOLS_VM_MAX_SESSIONS` (domyślnie 4). Code CLI uruchomiony wewnątrz maszyny formy chmury korzysta w niej z formy lokalnej, jeżeli ta maszyna ma środowisko kontenerów, KVM i zasoby stosu; formy tej maszyny i hosta Code CLI są od siebie niezależne. Znaczniki przesyłów i zrzutów w `$DANACO_SESSION/native/vm/state.json` mają klucz `<pula>/<vm_session>[/<profil>]` bez formy: wywołanie z jawnym `form` innym niż forma z rejestru korzysta ze znaczników maszyny drugiej formy, a `VmDesignStudioUpload` bez `replace=true` pomija wtedy pliki wysłane do tamtej maszyny.

Projekt sandboxa (`project` w `VmDesignStudioStart`) jest widoczny w sandboxie w całości (montowanie w formie lokalnej i ścieżka albo archiwum w formie chmury).

### 1.4 Narzędzia środowiska

| Narzędzie | Wykonanie w formie lokalnej |
|---|---|
| `VmDesignStudioInfo` | bez operacji maszyny: zdolność obu form, opis puli i skill z katalogu wzorców, zapis tego dokumentu w pliku sesji |
| `VmDesignStudioStatus` | sandboxy sesji z etykiet kontenerów studia i rejestr renderów; gniazda `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SLOTS` na rodzaj, bez kolejki |
| `VmDesignStudioStart` | obraz studia przy pierwszym starcie, kontener sandboxa z projektem tylko do odczytu w `/projekt`, program `studio-sesja`, gotowość w czasie `DANACO_CODE_CLI_VM_LOCAL_STUDIO_START_S` |
| `VmDesignStudioStop` | plan z wykazem niepobranych plików `/praca`, potem usunięcie kontenera i przeniesienie plików sesji do kosza stosu |
| `VmDesignStudioExec` | `<program> exec -w /praca` z `timeout --kill-after=<DANACO_CODE_CLI_VM_LOCAL_STUDIO_EXEC_KILL_AFTER_S>` i `bash -lc`; kod 124 programu `timeout` oznacza limit czasu |
| `VmDesignStudioUpload` | archiwum tar.gz w katalogu wymiany rozpakowane przez `studio-sesja przeslij` w `/praca` |
| `VmDesignStudioGet` | `studio-sesja pobierz` pakuje ścieżki w sandboxie, host rozpakowuje archiwum do `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RESULTS_MAX_MB` |
| `VmDesignStudioScreenshot` | klient VNC Code CLI na porcie x11vnc sandboxa opublikowanym na `DANACO_CODE_CLI_VM_LOCAL_BIND_ADDRESS`, z hasłem sesji |
| `VmDesignStudioInput` | zdarzenia RFB klienta VNC z hasłem sesji |
| `VmDesignStudioSheet` | `studio-sesja arkusz` w sandboxie; PNG i opis JSON w `/praca/.podglad` |
| `VmDesignStudioRender` | osobny kontener renderu bez sieci, rejestr `<katalog stanu>/design-studio/design-studio/renders/<id>`, wynik kopiowany do `<projekt>/renders/render-<id>` albo do odbioru `fetch_id` (przez katalog sesji `$DANACO_SESSION/native/vm/incoming/`, nadpisanie z migawką `Undo`) |
| `VmDesignStudioPreview` | adres `DANACO_CODE_CLI_VM_LOCAL_STUDIO_PREVIEW_URL` prowadzi wprost do noVNC sandboxa na hoście |
| `VmDesignStudioProfile` | `studio-sesja narzedzie` zamyka narzędzie poprzedniego profilu i uruchamia narzędzie nowego |

Opis parametrów i wyników każdego narzędzia zawiera jego skill w pluginie `vm` Code CLI (`native/plugins/vm/tools/<Narzędzie>/SKILL.md`). Funkcje narzędzi: `VmDesignStudioInfo` — opis puli z katalogu wzorców, skill maszyny, ten dokument i stan obu form; `VmDesignStudioStatus` — gniazda, kolejka i stan własnej sesji; `VmDesignStudioStart` — start sesji maszyny z wzorca; `VmDesignStudioStop` — zatrzymanie w dwóch krokach: plan, potem `plan_id`; `VmDesignStudioExec` — polecenie albo seria poleceń w maszynie; `VmDesignStudioUpload` — wysyłka katalogu hosta do maszyny; `VmDesignStudioGet` — pobranie plików z maszyny na host; `VmDesignStudioScreenshot` — zrzut ekranu PNG; `VmDesignStudioInput` — seria akcji ekranu; `VmDesignStudioSheet` — arkusz podglądu bieżącej pracy; `VmDesignStudioRender` — zlecenie, wykaz, anulowanie i odbiór renderu; `VmDesignStudioPreview` — adres podglądu noVNC; `VmDesignStudioProfile` — zmiana profilu sandboxa w obrębie rodzaju.

## 2. Parametry

### 2.1 Parametry wywołania

| Parametr | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany |
|---|---|---|---|---|
| `form` | tekst | brak: forma z rejestru sesji, potem `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` | `local`, `cloud` | forma wykonania wywołania; `VmDesignStudioInfo` z `form` zapisuje dokumentację tej formy, bez `form` obu form |
| `vm_session` | tekst | 8 pierwszych znaków identyfikatora sesji Code CLI | 1–100 znaków `[A-Za-z0-9._@-]` | inna wartość oznacza osobną maszynę; `VmDesignStudioInfo` nie ma tego pola |
| `profile` | tekst | brak; wymagany przy `VmDesignStudioStart` | `graphics`, `web`, `3d`, `animation`, `video` | sandbox sesji; profile `graphics` i `web` dzielą rodzaj `graphics`, `3d` i `animation` rodzaj `3d`, `video` rodzaj `video` |
| `project` (`VmDesignStudioStart`) | ścieżka hosta | brak (wymagany) | katalog na hoście Code CLI | projekt widoczny w sandboxie tylko do odczytu jako `/projekt` |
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

Katalog wzorców (`vms.json` i skille maszyn) obowiązuje obie formy: `VmDesignStudioInfo` i `VmCatalog` czytają z niego opis puli i skill maszyny. Jeżeli `DANACO_CODE_CLI_VM_LOCAL_CATALOG_DIR` zawiera `vms.json` na hoście Code CLI, to katalog jest czytany wprost; w przeciwnym razie narzędzie po zgodzie kontroli uprawnień (`sideEffects: network`, cel `<host>:<katalog>/`) kopiuje wykaz i skille z `DANACO_CODE_CLI_VM_LOCAL_CATALOG_HOST` programem `rsync` do katalogu kopii, nie częściej niż co `DANACO_CODE_CLI_VM_LOCAL_CATALOG_SYNC_INTERVAL_S` sekund.

Host bez katalogu wzorców (laptop, serwer klienta bez dostępu do `DANACO_CODE_CLI_VM_LOCAL_CATALOG_HOST`): `VmDesignStudioInfo` kończy się powodzeniem z wierszem `katalog wzorców niedostępny: <powód>`, zapisuje dokumentację środowiska i uznaje ją za odczyt skilla maszyny (gdy `include_skill` nie jest `false`), więc `VmDesignStudioStart` i `VmDesignStudioExec` nie zwracają `skill_required`. `VmCatalog` zwraca wtedy `ERR catalog_unavailable`.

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

### 2.5 Zmienne stosu design-studio

| Zmienna | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany |
|---|---|---|---|---|
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_MIN_CPUS` | liczba | `2` | liczba całkowita ≥ 0 | wymaganie stosu: najmniejsza liczba procesorów hosta |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_MIN_MEMORY_MB` | liczba | `4096` | liczba całkowita ≥ 0 | wymaganie stosu: najmniejsza pamięć hosta w MB |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_MIN_DISK_GB` | liczba | `20` | liczba całkowita ≥ 0 | wymaganie stosu: najmniejsze wolne miejsce katalogu stanu w GB |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_HOST_PROGRAMS` | tekst | pusty | tekst | programy hosta wymagane poza środowiskiem kontenerów (lista) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_BASE_IMAGE` | tekst | `debian:13` | tekst | obraz bazowy pliku budowy |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_PACKAGES` | tekst | `xvfb openbox x11vnc novnc websockify dbus python3 python3-pil xdotool x11-utils imagemagick librsvg2-bin poppler-utils ffmpeg inkscape chromium blender kdenlive melt nodejs npm fonts-dejavu-core fonts-noto-core ca-certificates procps util-linux coreutils tar gzip` | tekst | pakiety systemowe obrazu (ekran, programy profili, narzędzia arkusza) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_NPM_PACKAGES` | tekst | `hyperframes` | tekst | pakiety npm instalowane globalnie w obrazie (lista; `-` bez npm) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_PACKAGE_INSTALL` | tekst | `apt-get update && apt-get install -y --no-install-recommends {packages} && apt-get clean && rm -rf /var/lib/apt/lists/*` | tekst | polecenie instalacji pakietów systemowych (`{packages}`) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_NPM_INSTALL` | tekst | `npm install -g {packages}` | tekst | polecenie instalacji pakietów npm (`{packages}`) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_USER_SETUP` | tekst | `(getent group {gid} \|\| groupadd -g {gid} studio) && (getent passwd {uid} \|\| useradd -M -N -u {uid} -g {gid} -d {home} studio)` | tekst | polecenie zakładające konto sesji w obrazie (`{uid}`, `{gid}`, `{home}`); pomijane, gdy Code CLI działa jako root |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_IMAGE` | tekst | `danaco-vm-studio` | tekst | nazwa obrazu sandboxa (znacznik: skrót pliku budowy) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_BUILD_TIMEOUT_S` | liczba | `7200` | liczba całkowita ≥ 0 | limit czasu budowy obrazu w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RUNTIME_TIMEOUT_S` | liczba | `120` | liczba całkowita ≥ 0 | limit czasu krótkiego polecenia środowiska kontenerów (stan, porty, usunięcie) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_NAME_PREFIX` | tekst | `danaco-studio` | tekst | przedrostek nazw kontenerów sesji i renderów |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_LABEL` | tekst | `danaco.vm.studio` | tekst | przedrostek etykiet kontenerów (`.stan`, `.rola`, `.rodzaj`, `.render`) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_USER` | tekst | pusty | tekst | użytkownik procesów kontenera `uid:gid`; puste — uid:gid Code CLI (Docker bez uprawnień administratora: `0:0`) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_PODMAN_USERNS` | tekst | `keep-id` | tekst | tryb przestrzeni użytkowników Podmana bez uprawnień administratora (`-` bez opcji) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_INIT` | przełącznik | `true` | `1`, `true`, `on`, `yes`, `tak` albo `0`, `false`, `off`, `no`, `nie` | proces init kontenera (`--init`) zbierający procesy narzędzi |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_READ_ONLY` | przełącznik | `true` | `1`, `true`, `on`, `yes`, `tak` albo `0`, `false`, `off`, `no`, `nie` | system kontenera tylko do odczytu (`--read-only`) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_NETWORK` | tekst | pusty | tekst | sieć kontenera sesji; puste — sieć domyślna środowiska kontenerów, `none` — bez sieci, ekranu i podglądu |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_CPUS` | liczba | `0` | liczba całkowita ≥ 0 | limit procesorów kontenera sesji (0 bez limitu) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_MEMORY_MB` | liczba | `0` | liczba całkowita ≥ 0 | limit pamięci kontenerów sesji i renderu w MB (0 bez limitu) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SHM_MB` | liczba | `2048` | liczba całkowita ≥ 0 | rozmiar `/dev/shm` kontenera sesji w MB (przeglądarka) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_TMPFS_MB` | liczba | `8192` | liczba całkowita ≥ 0 | rozmiar tmpfs katalogu tymczasowego i domowego w MB |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SLOTS` | liczba | `2` | liczba całkowita ≥ 0 | liczba gniazd każdego rodzaju sandboxa na hoście |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_KINDS` | tekst | `graphics=graphics,web;3d=3d,animation;video=video` | tekst | rodzaje sandboxa i ich profile publiczne |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_TOOL_GRAPHICS` | tekst | `inkscape` | tekst | narzędzie główne profilu graphics (polecenie i argumenty) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_TOOL_WEB` | tekst | `chromium --no-sandbox --no-first-run --no-default-browser-check --user-data-dir=/users/studio/.chromium about:blank` | tekst | narzędzie główne profilu web |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_TOOL_3D` | tekst | `blender` | tekst | narzędzie główne profilu 3d |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_TOOL_ANIMATION` | tekst | `hyperframes-studio --no-sandbox --no-first-run --no-default-browser-check --user-data-dir=/users/studio/.chromium` | tekst | narzędzie główne profilu animation (przeglądarka z HyperFrames Studio) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_TOOL_VIDEO` | tekst | `kdenlive` | tekst | narzędzie główne profilu video |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_WORK_EXTENSIONS` | tekst | `blender=.blend;kdenlive=.kdenlive` | tekst | narzędzie na rozszerzenie pliku projektu wczytywanego do katalogu pracy przy starcie narzędzia |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_COMPOSITION_TOOL` | tekst | `hyperframes-studio` | tekst | narzędzie, dla którego kompozycja HyperFrames projektu jest kopiowana do katalogu pracy |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_COMPOSITION_PORT` | liczba | `3002` | liczba całkowita ≥ 0 | port podglądu `hyperframes preview` w kontenerze |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_COMPOSITION_COPY_MAX_MB` | liczba | `1024` | liczba całkowita ≥ 0 | największa kompozycja kopiowana z projektu w MB |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_BROWSER` | tekst | `chromium` | tekst | przeglądarka narzędzia kompozycji i zrzutów stron arkusza |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RESOLUTION` | tekst | `1920x1080x24` | tekst | rozdzielczość ekranu Xvfb |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_DISPLAY` | tekst | `:1` | tekst | numer ekranu X sesji |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_WINDOW_MANAGER` | tekst | `openbox --sm-disable` | tekst | menedżer okien ekranu (`-` bez menedżera) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_VNC_PORT` | liczba | `5900` | liczba całkowita ≥ 0 | port x11vnc w kontenerze |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_PREVIEW_PORT` | liczba | `6080` | liczba całkowita ≥ 0 | port websockify z noVNC w kontenerze |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_NOVNC_DIR` | tekst | `/usr/share/novnc` | ścieżka | katalog stron noVNC w obrazie |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_VNC_PASSWORD_CHARS` | liczba | `8` | liczba całkowita ≥ 0 | długość losowego hasła VNC sesji |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_PREVIEW_URL` | tekst | `http://{host}:{port}/vnc.html?autoconnect=1&resize=scale&password={password}` | adres URL | wzorzec adresu podglądu |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_START_S` | liczba | `90` | liczba całkowita ≥ 0 | limit gotowości ekranu i narzędzia po starcie kontenera w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_LOG_LINES` | liczba | `40` | liczba całkowita ≥ 0 | liczba wierszy końca dziennika kontenera w błędzie startu, renderu i postępie |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_TMP_DIR` | tekst | `/tmp` | ścieżka | katalog tymczasowy kontenerów (tmpfs) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_EXEC_TIMEOUT_EXIT` | liczba | `124` | liczba całkowita ≥ 0 | kod wyjścia programu limitu oznaczający przekroczenie czasu polecenia |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_WORK_DIR` | tekst | `/praca` | ścieżka | katalog pracy w kontenerze (jedyne miejsce zapisu) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_PROJECT_DIR` | tekst | `/projekt` | ścieżka | katalog projektu tylko do odczytu w kontenerze |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_HOME_DIR` | tekst | `/home/studio` | ścieżka | katalog domowy konta sesji (tmpfs) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SETTINGS_DIR` | tekst | `/run/studio` | ścieżka | katalog ustawień i hasła VNC sesji (tylko do odczytu) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_EXCHANGE_DIR` | tekst | `/run/wymiana` | ścieżka | katalog wymiany archiwów i obrazów z hostem |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RUN_STATE_DIR` | tekst | `/tmp/studio` | ścieżka | katalog stanu programu sesji (dzienniki, D-Bus, gotowość) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_PROGRAM_PATH` | tekst | `/usr/local/bin/studio-sesja` | ścieżka | ścieżka programu sesji w obrazie |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_COMPOSITION_TOOL_PATH` | tekst | `/usr/local/bin/hyperframes-studio` | ścieżka | ścieżka narzędzia kompozycji w obrazie |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_LANG` | tekst | `C.UTF-8` | tekst | język i kodowanie procesów kontenera |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_EXEC_TIMEOUT_PROGRAM` | tekst | `timeout` | tekst | program limitu czasu polecenia w kontenerze |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_EXEC_KILL_AFTER_S` | liczba | `10` | liczba całkowita ≥ 0 | czas od sygnału TERM do KILL po limicie polecenia w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_EXEC_INTERPRETER` | tekst | `bash -lc` | tekst | interpreter polecenia `exec` |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_UPLOAD_MAX_MB` | liczba | `4096` | liczba całkowita ≥ 0 | limit wysyłki do katalogu pracy w MB |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RESULTS_MAX_MB` | liczba | `16384` | liczba całkowita ≥ 0 | limit pobrania wyników w MB |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RESULTS_MAX_FILES` | liczba | `200000` | liczba całkowita ≥ 0 | limit liczby plików pobrania i wyników renderu |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_PATHS_MAX` | liczba | `50` | liczba całkowita ≥ 0 | największa liczba ścieżek jednego pobrania |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SKIPPED_MAX` | liczba | `50` | liczba całkowita ≥ 0 | liczba pozycji wykazu pominiętych plików w odpowiedzi |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SHEET_SETTLE_S` | liczba | `0.7` | liczba ≥ 0 | czas bez zmiany pliku, po którym arkusz powstaje |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SHEET_SETTLE_MAX_S` | liczba | `120` | liczba całkowita ≥ 0 | najdłuższe oczekiwanie na ustabilizowanie pliku arkusza w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SHEET_MAX_MB` | liczba | `32` | liczba całkowita ≥ 0 | największy obraz arkusza przyjmowany przez hosta w MB |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SHEET_TILE` | tekst | `480x300` | tekst | rozmiar miniatury arkusza |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SHEET_COLUMNS` | liczba | `3` | liczba całkowita ≥ 0 | liczba kolumn arkusza |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SHEET_PAGE_SIZES` | tekst | `1440x900,768x1024,390x844` | tekst | rozmiary okna przeglądarki dla stron i kompozycji |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SHEET_VIDEO_FRAMES` | liczba | `4` | liczba całkowita ≥ 0 | liczba klatek wideo w arkuszu |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SHEET_DOCUMENT_PAGES` | liczba | `4` | liczba całkowita ≥ 0 | liczba stron PDF w arkuszu |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SHEET_EDIT_FRAMES` | tekst | `0,50,100,200` | tekst | klatki projektu montażu renderowane przez melt do arkusza |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SHEET_BLEND_PERCENT` | liczba | `25` | liczba całkowita ≥ 0 | procent rozdzielczości podglądu sceny `.blend` (Workbench) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SHEET_KEEP` | liczba | `15` | liczba całkowita ≥ 0 | liczba arkuszy zachowywanych w katalogu `.podglad` |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SHEET_DEPTH` | liczba | `8` | liczba całkowita ≥ 0 | głębokość szukania bieżącej pracy w katalogu pracy |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SHEET_TOOL_TIMEOUT_S` | liczba | `120` | liczba całkowita ≥ 0 | limit czasu jednego programu miniatury w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_DIRECTORY` | tekst | `renders` | tekst | katalog wyników renderu w projekcie |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_INPUT_DIR` | tekst | `/wejscie` | ścieżka | katalog wejścia renderu w kontenerze (tylko do odczytu) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_OUTPUT_DIR` | tekst | `/wyniki` | ścieżka | katalog wyników renderu w kontenerze |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_STATE_DIR` | tekst | `/stan` | ścieżka | katalog stanu renderu w kontenerze |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_ORDER_FILE` | tekst | `/zlecenie.json` | ścieżka | plik zlecenia renderu w kontenerze (tylko do odczytu) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_LOCK_DIR` | tekst | `/run/blokada` | ścieżka | katalog blokady jednego renderu naraz w kontenerze |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_THREADS` | liczba | `8` | liczba całkowita ≥ 0 | limit wątków renderu (Blender, melt, ffmpeg) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_MAX_ACTIVE` | liczba | `4` | liczba całkowita ≥ 0 | najwięcej renderów w kolejce i w toku na hoście |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_MAX_S` | liczba | `28800` | liczba całkowita ≥ 0 | limit czasu jednego renderu w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_INPUT_MAX_MB` | liczba | `8192` | liczba całkowita ≥ 0 | limit wejścia renderu w MB |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_RESULTS_MAX_MB` | liczba | `32768` | liczba całkowita ≥ 0 | limit wyników renderu w MB |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_HIDE_S` | liczba | `3600` | liczba całkowita ≥ 0 | czas widoczności zakończonego renderu w wykazie bez `all` |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_KEEP_S` | liczba | `259200` | liczba całkowita ≥ 0 | czas przechowania wyników czekających na odbiór |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_RETENTION_S` | liczba | `172800` | liczba całkowita ≥ 0 | czas przechowania wpisu zakończonego renderu w rejestrze |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_PRIORITY` | tekst | `nice -n 19 ionice -c 3` | tekst | prefiks polecenia renderu obniżający priorytet procesora i dysku (`-` bez prefiksu) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_CPU_SHARES` | liczba | `2` | liczba całkowita ≥ 0 | udział procesora kontenera renderu (`--cpu-shares`) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_CPUS` | liczba | `0` | liczba całkowita ≥ 0 | limit procesorów kontenera renderu (0 bez limitu) |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_FPS` | liczba | `24` | liczba całkowita ≥ 0 | klatki na sekundę składania MP4, gdy scena ich nie podaje |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_VIDEO_CRF` | liczba | `16` | liczba całkowita ≥ 0 | CRF składania MP4 z sekwencji Blendera |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_MELT_CRF` | liczba | `18` | liczba całkowita ≥ 0 | CRF renderu melt bez ustawienia `crf` |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_SAMPLES_MAX` | liczba | `8192` | liczba całkowita ≥ 0 | największa liczba próbek renderu |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_SIZE_MIN` | liczba | `16` | liczba całkowita ≥ 0 | najmniejszy wymiar rozdzielczości renderu |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_SIZE_MAX` | liczba | `8192` | liczba całkowita ≥ 0 | największy wymiar rozdzielczości renderu |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_FRAME_MAX` | liczba | `1000000` | liczba całkowita ≥ 0 | największy numer klatki zakresu renderu |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_FPS_MAX` | liczba | `240` | liczba całkowita ≥ 0 | największa liczba klatek na sekundę renderu |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_CRF_MAX` | liczba | `51` | liczba całkowita ≥ 0 | największy CRF renderu |
| `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_COMPOSITION_WORKERS` | liczba | `4` | liczba całkowita ≥ 0 | najwięcej procesów renderu HyperFrames (nie więcej niż `RENDER_THREADS`) |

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

Wymagania i zasoby stosu `design-studio`:

| Wymaganie | Wartość domyślna | Zmienna |
|---|---|---|
| środowisko kontenerów | `docker` albo `podman` z udaną próbą `info` | `DANACO_CODE_CLI_VM_LOCAL_RUNTIME` |
| KVM | niewymagane | — |
| wątki procesora hosta | co najmniej 2 | `DANACO_CODE_CLI_VM_LOCAL_STUDIO_MIN_CPUS` |
| pamięć hosta | co najmniej 4096 MB | `DANACO_CODE_CLI_VM_LOCAL_STUDIO_MIN_MEMORY_MB` |
| wolne miejsce katalogu stanu | co najmniej 20 GB | `DANACO_CODE_CLI_VM_LOCAL_STUDIO_MIN_DISK_GB` |
| programy hosta | lista pusta | `DANACO_CODE_CLI_VM_LOCAL_STUDIO_HOST_PROGRAMS` |
| przydział sandboxa | bez limitu CPU i pamięci (`0`), `/dev/shm` 2048 MB, tmpfs 8192 MB | `DANACO_CODE_CLI_VM_LOCAL_STUDIO_CPUS`, `DANACO_CODE_CLI_VM_LOCAL_STUDIO_MEMORY_MB`, `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SHM_MB`, `DANACO_CODE_CLI_VM_LOCAL_STUDIO_TMPFS_MB` |
| gniazda | 2 na każdy rodzaj sandboxa (`graphics`, `3d`, `video`), bez kolejki | `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SLOTS` |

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

### 3.3 Stos design-studio

Sandbox: kontener z ekranem X11 (Xvfb `:1`, `1920x1080x24`), menedżerem okien `openbox --sm-disable`, x11vnc, websockify z noVNC i narzędziem głównym profilu. Katalog plików stosu: `<katalog stanu>/design-studio/design-studio/` (dalej `<studio>`).

| Etap | Działanie |
|---|---|
| obraz | obraz `danaco-vm-studio:<12 znaków skrótu SHA-256 pliku budowy>` powstaje poleceniem `build -t <obraz> -f - <studio>/build` z plikiem budowy na wejściu: system `debian:13`, pakiety `DANACO_CODE_CLI_VM_LOCAL_STUDIO_PACKAGES` instalowane poleceniem `DANACO_CODE_CLI_VM_LOCAL_STUDIO_PACKAGE_INSTALL` (Xvfb, openbox, x11vnc, websockify i noVNC, Inkscape, Chromium, Blender, Kdenlive, melt, narzędzia arkusza: Pillow, ImageMagick, librsvg, poppler, ffmpeg), pakiet npm `hyperframes`, konto sesji o uid i gid procesu Code CLI (`DANACO_CODE_CLI_VM_LOCAL_STUDIO_USER_SETUP`), program sesji `/usr/local/bin/studio-sesja` (Python 3) i `/usr/local/bin/hyperframes-studio`; limit budowy 7200 s; zmiana pakietów albo programu daje nowy znacznik i nową budowę przy najbliższym starcie; etapy budowy trafiają do zdarzeń stanu |
| rodzaje i gniazda | `DANACO_CODE_CLI_VM_LOCAL_STUDIO_KINDS` = `graphics=graphics,web;3d=3d,animation;video=video`: rodzaj `graphics` (profile `graphics`, `web`), `3d` (`3d`, `animation`), `video` (`video`); strefa w odpowiedziach nosi nazwę `design-studio-<rodzaj>`; jedna `vm_session` ma najwyżej jeden sandbox każdego rodzaju, rodzaj ma 2 gniazda na hoście; brak wolnego gniazda daje od razu błąd z wykazem sesji rodzaju |
| kontener sesji | `run -d` z nazwą `danaco-studio-…` (`DANACO_CODE_CLI_VM_LOCAL_STUDIO_NAME_PREFIX`), etykietami `danaco.vm.studio.stan` (skrót katalogu stanu), `danaco.vm.studio.rola=sesja`, `danaco.vm.studio.rodzaj` (`DANACO_CODE_CLI_VM_LOCAL_STUDIO_LABEL`); `--init`, system tylko do odczytu, `/tmp` i `/home/studio` w tmpfs 8192 MB, `/dev/shm` 2048 MB, sieć domyślna środowiska kontenerów (`DANACO_CODE_CLI_VM_LOCAL_STUDIO_NETWORK`; `none` wyłącza sieć oraz ekran i podgląd); projekt tylko do odczytu w `/projekt`, katalog pracy w `/praca` (jedyne miejsce zapisu na dysku), katalog wymiany w `/run/wymiana`, ustawienia i hasło VNC (plik 0600) tylko do odczytu w `/run/studio`; użytkownik procesów: `DANACO_CODE_CLI_VM_LOCAL_STUDIO_USER`, a pusty — uid:gid Code CLI; Podman bez uprawnień administratora dostaje `--userns=keep-id`, Docker bez uprawnień administratora (`info` z `rootless`) pracuje jako `0:0` kontenera, czyli konto Code CLI na hoście |
| program sesji | `studio-sesja start` stawia D-Bus, Xvfb, menedżer okien, x11vnc z hasłem sesji, websockify z noVNC (`/usr/share/novnc`) i narzędzie profilu: `graphics` — `inkscape`, `web` — `chromium`, `3d` — `blender`, `animation` — `hyperframes-studio`, `video` — `kdenlive`; Blender i Kdenlive wczytują najnowszy plik `.blend` albo `.kdenlive` projektu, HyperFrames Studio kopię kompozycji do 1024 MB; gotowość potwierdza `studio-sesja gotowosc 90`; nieudany rozruch usuwa kontener i pliki sesji, błąd zawiera 40 ostatnich wierszy dziennika kontenera |
| polecenie | `exec -w /praca -e DANACO_CODE_CLI_STUDIO_PROFILE=<profil> <kontener> timeout --kill-after=10 <limit> bash -lc <polecenie>`; kod 124 programu `timeout` daje `timedOut` i kod `DANACO_CODE_CLI_TOOLS_VM_TIMEOUT_CODE` |
| przesył | wysyłka: archiwum tar.gz w katalogu wymiany (plik o losowej nazwie, flaga `wx`) rozpakowane przez `studio-sesja przeslij` w `/praca` (zwykłe pliki i katalogi; `replace` czyści `/praca` poza `.podglad`), limit 4096 MB; pobranie: `studio-sesja pobierz` pakuje najwyżej 50 ścieżek bez dowiązań, plików specjalnych, `__pycache__` i `*.pyc`; host czyta archiwum z `O_NOFOLLOW` i `O_NONBLOCK`, wyłącznie zwykły plik do 16384 MB i 200000 plików |
| ekran | klient VNC Code CLI na `127.0.0.1` i porcie VNC hosta z hasłem sesji (zabezpieczenie `VNC Authentication`), limit równy czasowi pozostałemu operacji |
| podgląd i profil | podgląd: adres `http://{host}:{port}/vnc.html?autoconnect=1&resize=scale&password={password}` prowadzi wprost do noVNC sandboxa; profil: `studio-sesja narzedzie` zamyka narzędzie poprzedniego profilu i uruchamia narzędzie nowego w obrębie rodzaju; pliki w `/praca` zostają |
| arkusz | `studio-sesja arkusz` buduje arkusz pliku `file` albo najnowszego pliku bieżącej pracy profilu (do 8 poziomów, po ustabilizowaniu pliku przez 0.7 s, najdłużej 120 s): miniatury obrazu, SVG, PDF (4 strony), strony w szerokościach `1440x900,768x1024,390x844`, klatek wideo (4), sceny `.blend` w Workbench (25 %), klatek montażu melt (`0,50,100,200`); PNG (do 32 MB, kafel `480x300`, 3 kolumny) i opis JSON w `/praca/.podglad` (ostatnie 15); niezmieniony plik daje ten sam `arkusz_id`; pole `uzupelnienie` jest puste |
| render | wejście z `/praca` (do 8192 MB) trafia do rejestru `<studio>/renders/<id>`; render wykonuje osobny kontener (`danaco.vm.studio.rola=render`, bez sieci, `--cpu-shares 2`, przedrostek `nice -n 19 ionice -c 3`, limit 28800 s); blokada pliku w katalogu `.blokada` rejestru pozwala na jeden render naraz na hoście, aktywnych renderów jest najwyżej 4; Blender (`-t 8`) z sekwencji PNG składa MP4 (24 kl./s, CRF 16), HyperFrames renderuje kompozycję (4 procesy), melt projekt `.kdenlive` albo `.mlt` (CRF 18); każde `VmDesignStudioRender` i `VmDesignStudioStatus` odświeża rejestr: postęp z końca dziennika kontenera, po końcu kopia wyników do `<projekt>/renders/render-<id>` (kontrola zapisu strażnicy Code CLI); gdy zapis się nie uda, wyniki czekają na odbiór `fetch_id` przez 259200 s; zakończone wpisy znikają z wykazu po 3600 s, z rejestru po 172800 s |
| zatrzymanie | zatrzymanie i porządek przenoszą katalogi do `<studio>/trash/`, a opróżnia go kontener porządkowy obrazu studia (`run --rm --network none … rm -rf`) |

Wartość `-` ustawienia listowego (`DANACO_CODE_CLI_VM_LOCAL_STUDIO_NPM_PACKAGES`, `_HOST_PROGRAMS`, `_WINDOW_MANAGER`, `_RENDER_PRIORITY`, `_PODMAN_USERNS`) oznacza listę pustą; wartość pusta daje wartość domyślną.

Porty:

| Port kontenera | Usługa | Publikacja na hoście |
|---|---|---|
| 5900 (`DANACO_CODE_CLI_VM_LOCAL_STUDIO_VNC_PORT`) | x11vnc z hasłem sesji (`DANACO_CODE_CLI_VM_LOCAL_STUDIO_VNC_PASSWORD_CHARS` znaków) | `127.0.0.1:<port przydzielony>` |
| 6080 (`DANACO_CODE_CLI_VM_LOCAL_STUDIO_PREVIEW_PORT`) | websockify z noVNC | `127.0.0.1:<port przydzielony>`, adres `VmDesignStudioPreview` |
| 3002 (`DANACO_CODE_CLI_VM_LOCAL_STUDIO_COMPOSITION_PORT`) | serwer HyperFrames Studio profilu `animation` wewnątrz sandboxa | brak |

### 3.4 Limity i czasy

| Narzędzie | Limit operacji (`timeoutS` żądania) |
|---|---|
| `VmDesignStudioInfo` | bez operacji maszyny |
| `VmDesignStudioStatus` | `DANACO_CODE_CLI_TOOLS_VM_STATUS_TIMEOUT_S` (60 s) |
| `VmDesignStudioStart` | `DANACO_CODE_CLI_TOOLS_VM_START_QUEUE_S` + `DANACO_CODE_CLI_TOOLS_VM_START_TIMEOUT_S` (21600 s + 300 s) |
| `VmDesignStudioStop` | `DANACO_CODE_CLI_TOOLS_VM_STOP_TIMEOUT_S` (120 s); skróty plików planu: 120 s na 100 plików |
| `VmDesignStudioExec` | `timeout_s` (domyślnie `DANACO_CODE_CLI_TOOLS_VM_EXEC_TIMEOUT_DEFAULT_S`, 1800 s, najwyżej `DANACO_CODE_CLI_TOOLS_VM_EXEC_TIMEOUT_MAX_S`, 7200 s) + `DANACO_CODE_CLI_TOOLS_VM_CLIENT_MARGIN_S` (60 s) |
| `VmDesignStudioUpload` | `DANACO_CODE_CLI_TOOLS_VM_TRANSFER_TIMEOUT_S` (1800 s) |
| `VmDesignStudioGet` | `DANACO_CODE_CLI_TOOLS_VM_TRANSFER_TIMEOUT_S` (1800 s) |
| `VmDesignStudioScreenshot` | `DANACO_CODE_CLI_TOOLS_VM_SHORT_TIMEOUT_S` (120 s) |
| `VmDesignStudioInput` | `DANACO_CODE_CLI_TOOLS_VM_RUN_TIMEOUT_S` (300 s) na serię |
| `VmDesignStudioSheet` | `DANACO_CODE_CLI_TOOLS_VM_SHEET_TIMEOUT_S` (210 s) |
| `VmDesignStudioRender` | `DANACO_CODE_CLI_TOOLS_VM_RENDER_TIMEOUT_S` (600 s) |
| `VmDesignStudioPreview` | `DANACO_CODE_CLI_TOOLS_VM_SHORT_TIMEOUT_S` (120 s) |
| `VmDesignStudioProfile` | `DANACO_CODE_CLI_TOOLS_VM_RUN_TIMEOUT_S` (300 s) i odczyt stanu `DANACO_CODE_CLI_TOOLS_VM_STATUS_TIMEOUT_S` (60 s) |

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
| `native/vm/guides/design-studio-local.md` | konto repozytorium | 0644 | Markdown UTF-8 | ten dokument (źródło) |
| `src/tools/native/vm/guides/design-studio-local.md` | konto repozytorium | 0644 | Markdown UTF-8 | ten dokument w Code CLI; katalog zmienia `DANACO_CODE_CLI_TOOLS_VM_GUIDES_DIR` |
| `$DANACO_SESSION/native/vm/sessions.json` | konto Code CLI | 0644 | JSON UTF-8 | rejestr sesji form |
| `$DANACO_SESSION/native/vm/state.json` | konto Code CLI | 0644 | JSON UTF-8 | odczyty skilli, maszyny sesji (czasy, `ttl_min`, skróty wysłanych i pobranych plików, ostatni zrzut), znaczniki stanu pul |
| `$DANACO_SESSION/native/vm/pools/<pula>.md` | konto Code CLI | 0644 | Markdown | pełny opis puli i skill maszyny zapisany przez `Info` albo `VmCatalog` |
| `$DANACO_SESSION/native/vm/guides/<środowisko>[-<forma>].md` | konto Code CLI | 0644 | Markdown | ten dokument zapisany przez `Vm<Pula>Info` (z `form`: jedna forma, bez `form`: obie) |
| `$DANACO_SESSION/native/vm/screens/` | konto Code CLI | 0755 | PNG | zrzuty ekranu i arkusze |
| `$DANACO_SESSION/native/vm/uploads/` | konto Code CLI | 0755 | TSV (ścieżka, rozmiar) | wykazy wysyłek |
| `$DANACO_SESSION/native/vm/ui/` | konto Code CLI | 0755 | tekst | pełne drzewa interfejsu `VmAndroidUi` |
| `<katalog stanu>/design-studio/design-studio/build/` | konto Code CLI | 0700 | katalog | pusty kontekst budowy obrazu |
| `<katalog stanu>/design-studio/design-studio/sessions/<rodzaj>-<sesja>-<skrót>/` | konto Code CLI | 0700 | katalog | `sesja.json` (0600), `praca/`, `wymiana/`, `studio/` (ustawienia i hasło VNC) |
| `<katalog stanu>/design-studio/design-studio/renders/<id>/` | konto Code CLI | 0700 | katalog | `zadanie.json`, `zlecenie.json`, `wejscie/`, `wyniki/`, `stan/` |
| `<katalog stanu>/design-studio/design-studio/trash/` | konto kontenera | 0755 | katalog | pliki zatrzymanych sesji i renderów do usunięcia |
| `<katalog stanu>/design-studio/` | konto Code CLI | 0700 | katalog | katalog stanu środowiska; system plików tego katalogu wyznacza `disk_free_gb` i `wolne_gb` |

Format rejestru sesji `sessions.json`: obiekt JSON; klucz `<pula>/<vm_session>/<profil>`, wartość z polami `form` (`local` albo `cloud`), `pool`, `vmSession`, `profile` (pusty poza `design-studio`), `startedAt` (ms od 1970-01-01 UTC). Przykład:

```json
{"design-studio/abcd1234/graphics":{"form":"local","pool":"design-studio","vmSession":"abcd1234","profile":"graphics","startedAt":1795132800000}}
```

Format `session.json` sesji formy lokalnej: obiekt JSON z polami nazwy kontenera, gniazda, portów hosta (`ports`: port kontenera na port hosta) i czasów startu (ms); w sesji linux i windows także `session` (`vm_session`), `ready` (start zakończony) i `lost` (powód zwolnienia gniazda sesji utraconej, brak pola w sesji działającej). Format `WZORZEC.json`: obiekt JSON opisu wzorca (data budowy, system, wersje, ustawienia, odcisk klucza SSH hosta dla `linux` i `windows`).

## 5. Polecenia

| Polecenie | Opcje | Kody wyjścia | Skutek |
|---|---|---|---|
| `VmDesignStudioInfo` `{"form":"local"}` | `include_skill`, `section` | 0 | opis puli, skill, ten dokument w pliku sesji, wiersze `formy pracy` i `forma wywołania` |
| `VmDesignStudioStatus` `{"form":"local"}` | `vm_session`, `unchanged_since` | 0, 69, 124, 1 | gniazda, kolejka, stan własnej sesji |
| `VmDesignStudioStart` `{"form":"local","profile":"graphics","project":"/ścieżka/projektu"}` | `ttl_min`, `upload_dir`, `get_on_stop`, `target_dir` | 0, 69, 124, 1 | sesja maszyny gotowa, wpis rejestru z formą `local` |
| `VmDesignStudioExec` `{"form":"local","command":"uname -s"}` | `commands`, `timeout_s`, `cwd`, `env`, `stdin`, `output` | 0, kod polecenia, 69, 124, 1 | polecenie w maszynie |
| `VmDesignStudioStop` `{}`, potem `{"plan_id":"plan-N"}` | `get_paths`, `target_dir` | 0, 69, 124, 1 | plan, potem zatrzymanie w formie z rejestru |
| `docker info` albo `podman info` | brak | 0: środowisko kontenerów działa; inny: forma lokalna niedostępna | sprawdzenie warunku „środowisko kontenerów” |
| `nproc`, `free -m`, `df -BG $HOME/.local/share/danaco-code/vm` | brak | 0 | wątki, pamięć i wolne miejsce wobec wymagań stosu |
| `docker ps --filter label=danaco.vm.studio.rola=sesja` | `--all` | 0 | kontenery-maszyny środowiska na hoście |

## 6. Kryteria odbioru

| Kryterium | Polecenie kontrolne | Wynik oczekiwany |
|---|---|---|
| zdolność formy | `VmDesignStudioInfo` `{"form":"local","include_skill":false}` | wiersz `formy pracy:` zawiera `local dostępna`, ostatni wiersz `forma wywołania: local (pole form)` |
| dokumentacja w pliku sesji | `VmDesignStudioInfo` `{"form":"local"}` | wiersz `dokumentacja środowiska design-studio (local): $DANACO_SESSION/native/vm/guides/design-studio-local.md` |
| start | `VmDesignStudioStart` z polem `"form":"local"` | pierwszy wiersz `gotowa: design-studio/<vm_session>` |
| rejestr sesji | `jq -r '.["design-studio/<vm_session>/graphics"].form' $DANACO_SESSION/native/vm/sessions.json` | `local` |
| forma z rejestru | `VmDesignStudioStatus` `{}` | wiersz `sesja <vm_session>: gotowa`, bez pola `form` w wywołaniu |
| zatrzymanie | `VmDesignStudioStop` `{}`, potem `{"plan_id":"plan-N"}` | `zatrzymano design-studio/<vm_session>`; wpis rejestru usunięty |
| odmowa bez wirtualizacji | `VmDesignStudioStatus` `{"form":"local"}` na hoście bez `docker` i `podman` na `PATH` | kod 69, pierwszy wiersz `forma local niedostępna dla puli design-studio (pole form):` |

---

© 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
Kontakt: support@danaco-group.pl

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
