<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/vm/guides/design-studio-cloud.md -->
<!-- Responsibility:   Documents design-studio-cloud.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->
# Maszyny wirtualne Code CLI: środowisko `design-studio`, forma chmury (`cloud`)

| Pole | Wartość |
|---|---|
| Ścieżka dokumentu | `native/vm/guides/design-studio-cloud.md` · `src/tools/native/vm/guides/design-studio-cloud.md` |
| Klasa dokumentu | Specyfikacja |
| Wersja | 1.1.0 |
| Data | 2026-11-20 |
| Status | Obowiązujący |
| Odbiorcy | agent i Operator Danaco Code CLI pracujący narzędziami `VmDesignStudio*` w formie `cloud` |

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
   - 2.4 Zmienne chmury design-studio
   - 2.5 Zmienne wspólne czterech chmur
- 3. Zachowanie
   - 3.1 Adres połączenia, transport i uwierzytelnienie
   - 3.2 Protokół
   - 3.3 Limity, ponowienia i rozliczenie
   - 3.4 Operacje chmury design-studio
   - 3.5 Limity czasu operacji
   - 3.6 Kody wyjścia
- 4. Pliki i formaty
- 5. Polecenia
- 6. Kryteria odbioru

## 1. Przeznaczenie

Element: maszyny wirtualne środowiska `design-studio` (sandbox projektowy (Debian 13 z ekranem X11)) w formie `cloud`, obsługiwane narzędziami `VmDesignStudio*` programu `vm` Code CLI (`native/vm`, kopia w Code CLI `src/tools/native/vm`). Funkcja: start sesji maszyny z czystego wzorca, polecenia, przesył plików, ekran i zatrzymanie w chmurze maszyn Danaco środowiska `design-studio`, osiąganej z hosta Code CLI adresem `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT` protokołem maszyn Danaco. Każde wywołanie narzędzia działa w tle, a wynik doręcza Code CLI zdarzeniem `result`; narzędzia nie mają parametru oczekiwania.

Zakres: wybór formy, rejestr sesji, adres połączenia chmury środowiska, transport, uwierzytelnienie, protokół, rozliczenie, limity, kody wyjścia, zmienne konfiguracji z wartościami domyślnymi. Wyłączenia: forma lokalna tego środowiska, budowa maszyn po stronie chmury, pozostałe środowiska, treść skilli maszyn z katalogu wzorców.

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
| **katalog wzorców** | katalog z wykazem pul `vms.json` i skillami maszyn `<katalog wzorców>/skills/<skill>/SKILL.md`, domyślnie `<korzeń programów>/catalog` |
| **adres połączenia** | wartość `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT`: `unix:///ścieżka.sock`, `tls://host:port` albo `tcp://127.0.0.1:port`; chmura środowiska `design-studio` ma własny adres, niezależny od trzech pozostałych chmur |
| **usługa maszyn Danaco** | program `vm-broker` prowadzący pule maszyn, przydział gniazd, kolejkę, limity ról i czas sesji; słucha na gnieździe uniksowym `/run/danaco-vm-broker/api.sock` |
| **brama chmury** | usługa przyjmująca połączenia `tls://` i `tcp://`, sprawdzająca wiersz uwierzytelnienia i przekazująca dalej protokół maszyn Danaco bez zmian |
| **token** | ciąg znaków z pliku tokenu (bez końcowych białych znaków), wysyłany wyłącznie w wierszu uwierzytelnienia połączeń `tls://` i `tcp://` |
| **ramka** | jeden wiersz JSON zakończony znakiem nowego wiersza, z polem `typ`; ramka `dane` poprzedza blok bajtów o długości `rozmiar` |
| **strefa** | pula maszyn usługi: `linux`, `windows`, `android`, a w studiu `design-studio-graphics`, `design-studio-3d`, `design-studio-video` |
| **rozliczenie** | wiersz JSONL dopisywany po każdym wywołaniu formy chmury, które nawiązało łącze |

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

Przed wykonaniem operacji narzędzie sprawdza zdolność wybranej formy. Jeżeli forma `cloud` jest niedostępna, to wynik jest błędem z kodem wyjścia `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE` (domyślnie 69), a żadna operacja maszyny nie jest wykonana. Treść wyniku:

```text
forma cloud niedostępna dla puli design-studio (<źródło wyboru>):
- <powód 1>
- <powód 2>
forma local dostępna: wywołaj VmDesignStudioStatus ponownie z form="local"
```

Gdy druga forma też jest niedostępna, ostatni wiersz brzmi `forma local również niedostępna:`, a po nim stoją jej powody. Dane wyniku: `exit_code`, `form`, `environment`, `available`, `reasons`, `details` i `other` (te same pola drugiej formy). `VmDesignStudioInfo` i `VmCatalog` nie odmawiają: podają stan obu form w wierszu `formy pracy` (`VmDesignStudioInfo`) albo `formy design-studio` (`VmCatalog`).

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

| Narzędzie | Wykonanie w formie chmury |
|---|---|
| `VmDesignStudioInfo` | bez połączenia: zdolność obu form (adres, gniazdo albo token), opis puli i skill z katalogu wzorców, zapis tego dokumentu |
| `VmDesignStudioStatus` | `{"op":"stan"}` w strefie profilu; bez profilu strefa jedynej sesji zadania albo stan zbiorczy stref studia |
| `VmDesignStudioStart` | `{"op":"start","tryb":"praca","czekaj_s":21600,"profil","projekt"}`; projekt ścieżką hosta (`unix://`) albo archiwum z `projekt_archiwum: true` (`tls://`, `tcp://`) |
| `VmDesignStudioStop` | plan z wykazem niepobranych plików `/praca`, potem `{"op":"koniec","wymus":false,"gniazdo":0}` w strefie sandboxa |
| `VmDesignStudioExec` | `{"op":"polecenie","polecenie","czas_s"}` w strefie sandboxa |
| `VmDesignStudioUpload` | `{"op":"przeslij","zastap","rozmiar"}` i archiwum tar.gz katalogu |
| `VmDesignStudioGet` | `{"op":"pobierz","sciezki"}`; archiwum z ramki `dane` |
| `VmDesignStudioScreenshot` | `{"op":"ekran"}`; PNG z ramki `dane` |
| `VmDesignStudioInput` | `{"op":"sterowanie","akcje"}` z akcjami `ruch`, `klik`, `prawy`, `pisz`, `wklej`, `klawisz`, `czekaj` |
| `VmDesignStudioSheet` | `{"op":"arkusz","tylko_stan","czekaj_s","profil","plik"}`; PNG z ramki `dane` |
| `VmDesignStudioRender` | `renderuj`, `render-lista`, `render-anuluj`, `render-pobierz` w strefach studia |
| `VmDesignStudioPreview` | `{"op":"podglad"}`; polecenie tunelu i adres podglądu podaje chmura |
| `VmDesignStudioProfile` | `{"op":"zmien-profil","profil"}` w strefie profilu docelowego |

Opis parametrów i wyników każdego narzędzia zawiera jego skill w pluginie `vm` Code CLI (`native/plugins/vm/tools/<Narzędzie>/SKILL.md`). Funkcje narzędzi: `VmDesignStudioInfo` — opis puli z katalogu wzorców, skill maszyny, ten dokument i stan obu form; `VmDesignStudioStatus` — gniazda, kolejka i stan własnej sesji; `VmDesignStudioStart` — start sesji maszyny z wzorca; `VmDesignStudioStop` — zatrzymanie w dwóch krokach: plan, potem `plan_id`; `VmDesignStudioExec` — polecenie albo seria poleceń w maszynie; `VmDesignStudioUpload` — wysyłka katalogu hosta do maszyny; `VmDesignStudioGet` — pobranie plików z maszyny na host; `VmDesignStudioScreenshot` — zrzut ekranu PNG; `VmDesignStudioInput` — seria akcji ekranu; `VmDesignStudioSheet` — arkusz podglądu bieżącej pracy; `VmDesignStudioRender` — zlecenie, wykaz, anulowanie i odbiór renderu; `VmDesignStudioPreview` — adres podglądu noVNC; `VmDesignStudioProfile` — zmiana profilu sandboxa w obrębie rodzaju.

## 2. Parametry

### 2.1 Parametry wywołania

| Parametr | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany |
|---|---|---|---|---|
| `form` | tekst | brak: forma z rejestru sesji, potem `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` | `local`, `cloud` | forma wykonania wywołania; `VmDesignStudioInfo` z `form` zapisuje dokumentację tej formy, bez `form` obu form |
| `vm_session` | tekst | 8 pierwszych znaków identyfikatora sesji Code CLI | 1–100 znaków `[A-Za-z0-9._@-]` | inna wartość oznacza osobną maszynę; `VmDesignStudioInfo` nie ma tego pola |
| `profile` | tekst | brak; wymagany przy `VmDesignStudioStart` | `graphics`, `web`, `3d`, `animation`, `video` | sandbox sesji; profile `graphics` i `web` dzielą rodzaj `graphics`, `3d` i `animation` rodzaj `3d`, `video` rodzaj `video`; w nagłówkach chmury nazwy `grafika`, `strony`, `3d`, `animacja`, `wideo` |
| `project` (`VmDesignStudioStart`) | ścieżka hosta | brak (wymagany) | katalog na hoście Code CLI | projekt widoczny w sandboxie tylko do odczytu jako `/projekt`; ścieżka albo archiwum z `projekt_archiwum: true` |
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
| `DANACO_CODE_CLI_VM_LOCAL_CATALOG_DIR` | tekst | `<korzeń programów>/catalog` | ścieżka | katalog wzorców na hoście katalogu (i na hoście Code CLI, gdy tam leży) |
| `DANACO_CODE_CLI_VM_LOCAL_CATALOG_HOST` | tekst | pusty | tekst | host, z którego kopiowany jest katalog leżący poza maszyną użytkownika; pusta wartość oznacza brak kopii zdalnej |
| `DANACO_CODE_CLI_VM_LOCAL_CATALOG_CACHE_DIR` | tekst | pusty | ścieżka | katalog kopii; puste oznacza podkatalog `vm-catalog` katalogu pamięci podręcznej użytkownika Code CLI |
| `DANACO_CODE_CLI_VM_LOCAL_CATALOG_SYNC_PROGRAM` | tekst | `rsync` | tekst | program kopii uruchamiany przez `context.spawn` |
| `DANACO_CODE_CLI_VM_LOCAL_CATALOG_SYNC_SHELL` | tekst | `ssh -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=30` | tekst | powłoka zdalna programu kopii (opcja `-e`) |
| `DANACO_CODE_CLI_VM_LOCAL_CATALOG_SYNC_INTERVAL_S` | liczba | `600` | liczba całkowita ≥ 0 | najkrótszy odstęp między kopiami w sekundach |
| `DANACO_CODE_CLI_VM_LOCAL_CATALOG_SYNC_TIMEOUT_S` | liczba | `300` | liczba całkowita ≥ 0 | limit czasu kopii w sekundach |

### 2.4 Zmienne chmury design-studio

| Zmienna | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany |
|---|---|---|---|---|
| `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT` | tekst | (pusty) | tekst | punkt połączenia chmury środowiska: `unix:///ścieżka.sock`, `tls://host:port` albo `tcp://127.0.0.1:port` |
| `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TOKEN_FILE` | tekst | pusty | ścieżka | plik tokenu chmury środowiska; puste oznacza `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE` |
| `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TLS_CA_FILE` | tekst | pusty | ścieżka | plik PEM zaufanych CA dla `tls`; puste oznacza `DANACO_CODE_CLI_VM_CLOUD_TLS_CA_FILE` |
| `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TLS_SERVER_NAME` | tekst | pusty | tekst | nazwa SNI i weryfikacji certyfikatu; puste oznacza host z adresu |

### 2.5 Zmienne wspólne czterech chmur

| Zmienna | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany |
|---|---|---|---|---|
| `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE` | tekst | pusty | ścieżka | plik tokenu dla `tls` i `tcp` (treść bez końcowych białych znaków); wymagany, gdy środowisko nie ma własnego |
| `DANACO_CODE_CLI_VM_CLOUD_TLS_CA_FILE` | tekst | pusty | ścieżka | plik PEM zaufanych CA; puste oznacza CA systemu |
| `DANACO_CODE_CLI_VM_CLOUD_CLIENT_NAME` | tekst | `danaco-code` | tekst | pole `klient` wiersza uwierzytelnienia |
| `DANACO_CODE_CLI_VM_CLOUD_CLIENT_VERSION` | tekst | `1.1.0` | tekst | pole `wersja` wiersza uwierzytelnienia |
| `DANACO_CODE_CLI_VM_CLOUD_CONNECT_TIMEOUT_S` | liczba | `15` | liczba całkowita ≥ 0 | limit nawiązania połączenia (z uzgodnieniem TLS) w sekundach |
| `DANACO_CODE_CLI_VM_CLOUD_AUTH_TIMEOUT_S` | liczba | `15` | liczba całkowita ≥ 0 | limit odpowiedzi na wiersz uwierzytelnienia w sekundach |
| `DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRIES` | liczba | `2` | liczba całkowita ≥ 0 | liczba ponowień nieudanego nawiązania połączenia dla operacji tylko do odczytu |
| `DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRY_DELAY_MS` | liczba | `1000` | liczba całkowita ≥ 0 | odstęp ponowień w milisekundach |
| `DANACO_CODE_CLI_VM_CLOUD_HEADER_MAX_BYTES` | liczba | `1048576` | liczba całkowita ≥ 0 | największy wiersz nagłówka żądania wysyłany przez Code CLI; wartość domyślna jest równa limitowi strumienia usługi maszyn Danaco (1 MiB) |
| `DANACO_CODE_CLI_VM_CLOUD_FRAME_MAX_BYTES` | liczba | `16777216` | liczba całkowita ≥ 0 | największy wiersz ramki odpowiedzi |
| `DANACO_CODE_CLI_VM_CLOUD_UPLOAD_MAX_MB` | liczba | `2048` | liczba całkowita ≥ 0 | największa wysyłka katalogu |
| `DANACO_CODE_CLI_VM_CLOUD_PROJECT_MAX_MB` | liczba | `2048` | liczba całkowita ≥ 0 | największe archiwum projektu sandboxa dla punktu zdalnego |
| `DANACO_CODE_CLI_VM_CLOUD_DOWNLOAD_MAX_MB` | liczba | `4096` | liczba całkowita ≥ 0 | największe archiwum pobrania |
| `DANACO_CODE_CLI_VM_CLOUD_RENDER_DOWNLOAD_MAX_MB` | liczba | `32768` | liczba całkowita ≥ 0 | największy wynik renderu |
| `DANACO_CODE_CLI_VM_CLOUD_IMAGE_MAX_MB` | liczba | `64` | liczba całkowita ≥ 0 | największy obraz ekranu albo arkusza |
| `DANACO_CODE_CLI_VM_CLOUD_ARCHIVE_MAX_FILES` | liczba | `200000` | liczba całkowita ≥ 0 | najwięcej plików archiwum w obie strony |
| `DANACO_CODE_CLI_VM_CLOUD_LOGCAT_LINES` | liczba | `500` | liczba całkowita ≥ 0 | liczba wierszy dziennika Androida bez pola `lines` |
| `DANACO_CODE_CLI_VM_CLOUD_SWIPE_MS` | liczba | `300` | liczba całkowita ≥ 0 | czas gestu przesunięcia w milisekundach |
| `DANACO_CODE_CLI_VM_CLOUD_SHEET_WAIT_S` | liczba | `30` | liczba całkowita ≥ 0 | czas, przez który chmura czeka na trwające generowanie arkusza z obrazem, w sekundach |
| `DANACO_CODE_CLI_VM_CLOUD_SHEET_FILE_WAIT_S` | liczba | `90` | liczba całkowita ≥ 0 | czas, przez który chmura czeka na arkusz pliku z pola `file`, w sekundach |
| `DANACO_CODE_CLI_VM_CLOUD_SHEET_STATE_WAIT_S` | liczba | `0` | liczba całkowita ≥ 0 | czas, przez który chmura czeka na arkusz przy odczycie samego stanu, w sekundach |
| `DANACO_CODE_CLI_VM_CLOUD_RENDER_FRAMES_LISTED` | liczba | `3` | liczba całkowita ≥ 0 | najwięcej plików katalogu wymienianych w wykazie renderów; większy katalog jest liczony |
| `DANACO_CODE_CLI_VM_CLOUD_POOLS_CACHE_S` | liczba | `300` | liczba całkowita ≥ 0 | czas pamiętania przypisania profili studia do stref |
| `DANACO_CODE_CLI_VM_CLOUD_PROJECT_TRANSFER` | tekst | `auto` | tekst | projekt sandboxa: `auto` (ścieżka dla `unix`, archiwum dla `tls` i `tcp`), `path` albo `archive` |
| `DANACO_CODE_CLI_VM_CLOUD_FAILURE_CODE` | liczba | `1` | liczba całkowita ≥ 0 | kod wyjścia odmowy chmury i błędu strony klienta |
| `DANACO_CODE_CLI_VM_CLOUD_BILLING_FILE` | tekst | `cloud-billing.jsonl` | ścieżka | plik rozliczenia JSONL w `$DANACO_SESSION/native/vm/` |

## 3. Zachowanie

### 3.1 Adres połączenia, transport i uwierzytelnienie

Chmura środowiska `design-studio` ma adres `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT` (domyślnie pusty: bez ustawionego adresu forma chmurowa jest niedostępna, a przyczyna wskazuje zmienną; adres może być gniazdem `unix://`, adresem `tls://` albo `tcp://` na pętli zwrotnej). Każda z czterech chmur (`LINUX`, `WINDOWS`, `ANDROID`, `DESIGN_STUDIO`) ma własną zmienną adresu, tokenu i certyfikatów.

| Zapis adresu | Transport | Uwierzytelnienie | Warunek zdolności |
|---|---|---|---|
| `unix:///ścieżka.sock` | gniazdo uniksowe na hoście Code CLI | konto procesu odczytane przez usługę z jądra | gniazdo istnieje, jest gniazdem, konto Code CLI ma prawo odczytu i zapisu (grupa gniazda) |
| `tls://host:port` | TLS z weryfikacją certyfikatu i nazwy hosta; zaufane CA systemu albo plik `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TLS_CA_FILE` (pusty: `DANACO_CODE_CLI_VM_CLOUD_TLS_CA_FILE`); nazwa weryfikacji `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TLS_SERVER_NAME` (pusta: host z adresu) | wiersz uwierzytelnienia z tokenem | czytelny plik tokenu i plik CA (gdy podany) |
| `tcp://127.0.0.1:port`, `tcp://[::1]:port` | TCP wyłącznie na pętli zwrotnej (tunel do bramy chmury) | wiersz uwierzytelnienia z tokenem | czytelny plik tokenu; inny host jest powodem niedostępności |

Zdolność formy chmury nie otwiera połączenia: sprawdza zapis adresu, gniazdo albo pliki tokenu i CA. Pole `details` dostępnej formy: `połączenie` (adres), a dla `tls` i `tcp` także `uwierzytelnienie: token`. Powody niedostępności:

| Warunek | Powód |
|---|---|
| brak gniazda | `brak gniazda /run/danaco-vm-broker/api.sock (DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT)` |
| plik nie jest gniazdem | `<ścieżka> nie jest gniazdem (DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT)` |
| brak prawa do gniazda | `brak dostępu do gniazda <ścieżka> (konto bez uprawnień grupy gniazda) (DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT)` |
| `unix://` ze ścieżką względną | `adres unix:// wymaga ścieżki bezwzględnej gniazda (unix:///ścieżka.sock) (DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT)` |
| `tcp://` na adresie innym niż pętla zwrotna | `transport tcp:// działa tylko na pętli zwrotnej (127.0.0.1 albo [::1]); połączenie zdalne wymaga tls:// (DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT)` |
| inny schemat adresu | `nieobsługiwany transport <schemat> (unix://, tls://, tcp://) (DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT)` |
| adres z poświadczeniami | `adres nie może zawierać poświadczeń; token podaje plik tokenu (DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT)` |
| brak tokenu dla `tls` i `tcp` | `transport wymaga tokenu, a DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TOKEN_FILE i DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE są puste` |
| plik tokenu albo CA nieczytelny | `plik tokenu <ścieżka> nieczytelny`, `plik certyfikatów CA <ścieżka> nieczytelny` |

Połączenie `tls://` poprzedza prośba do kontroli uprawnień (`sideEffects: network`, cel `tls://host:port`); odmowa daje kod 69 i treść `brak zgody na połączenie z chmurą tls://host:port`.

Dla `tls` i `tcp` pierwszy wiersz połączenia to:

```json
{"typ":"uwierzytelnienie","token":"<treść pliku tokenu>","klient":"danaco-code","wersja":"1.1.0","srodowisko":"design-studio"}
```

Pola `klient` i `wersja` pochodzą z `DANACO_CODE_CLI_VM_CLOUD_CLIENT_NAME` i `DANACO_CODE_CLI_VM_CLOUD_CLIENT_VERSION`. Token pochodzi z pliku `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TOKEN_FILE`, a przy wartości pustej z `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Chmura odpowiada `{"typ":"uwierzytelniono"}` w czasie `DANACO_CODE_CLI_VM_CLOUD_AUTH_TIMEOUT_S` (15 s) albo ramką `{"typ":"koniec","ok":false,"blad":"<powód>"}`; odmowa daje kod 69 i treść `chmura odrzuciła uwierzytelnienie: <powód>`. Treść tokenu nie trafia do środowiska procesów, dziennika, notatek postępu, rozliczenia ani wyniku; ciąg tokenu powtórzony przez chmurę jest zastępowany przez `[MASKED: token]`.

### 3.2 Protokół

Każde żądanie otwiera nowe połączenie (limit nawiązania `DANACO_CODE_CLI_VM_CLOUD_CONNECT_TIMEOUT_S`, 15 s, z uzgodnieniem TLS). Żądanie to jeden wiersz JSON nagłówka (najwyżej `DANACO_CODE_CLI_VM_CLOUD_HEADER_MAX_BYTES`, 1048576 bajtów) z polami `op`, `strefa`, `zadanie` (`vm_session`) i polami operacji; gdy nagłówek ma pole `rozmiar`, zaraz po nim idzie tyle bajtów archiwum tar.gz. Odpowiedź to ramki:

| Ramka | Pola | Skutek w Code CLI |
|---|---|---|
| `wyjscie` | `tekst` (porcja wyjścia polecenia) | wiersze wyjścia polecenia; wynik zachowuje ostatnie `DANACO_CODE_CLI_TOOLS_VM_CAPTURE_CHARS` znaków (2000000) |
| `postep` | `tekst` (komunikat kolejki i rozruchu) | zdarzenie stanu zadania (do 200 znaków) |
| `dane` | `rozmiar`, po ramce tyle bajtów | archiwum wyników albo obraz PNG |
| `koniec` | `ok` (true albo false), `wynik` (dokument JSON odpowiedzi), `blad` (powód odmowy) | koniec odpowiedzi; `ok: false` daje kod `DANACO_CODE_CLI_VM_CLOUD_FAILURE_CODE` z treścią `blad` |

Ramka dłuższa niż `DANACO_CODE_CLI_VM_CLOUD_FRAME_MAX_BYTES` (16777216 bajtów) jest błędem protokołu. Przykład wymiany `stan`:

```text
> {"op":"stan","strefa":"linux","zadanie":"abcd1234"}
< {"typ":"koniec","ok":true,"wynik":{"gniazda":2,"sesje":[{"zadanie":"abcd1234","gniazdo":1,"gotowa":true,"trwa_s":95}],"kolejka":[],"wolne_gb":412}}
```

Archiwa obu kierunków to tar.gz zgodne z archiwami maszyn Danaco: zwykłe pliki i katalogi, bez dowiązań i bez ścieżek wychodzących poza katalog; dowiązania i pliki specjalne katalogu wysyłanego są pomijane i wymieniane w strumieniu błędów (`pominięte dowiązania i pliki specjalne: …`).

**Pole `projekt_archiwum`** — rozszerzenie protokołu dla bramy chmury, używane wyłącznie przez `VmDesignStudioStart`: przy `DANACO_CODE_CLI_VM_CLOUD_PROJECT_TRANSFER` = `auto` adres `unix://` dostaje ścieżkę katalogu projektu na hoście (`"projekt":"/ścieżka/projektu"`), a adres `tls://` albo `tcp://` dostaje nagłówek z polami `projekt` (nazwa katalogu), `projekt_archiwum: true` i `rozmiar`, po nim archiwum tar.gz katalogu projektu (do `DANACO_CODE_CLI_VM_CLOUD_PROJECT_MAX_MB`, 2048 MB). Brama rozpakowuje archiwum przed startem i podaje je sandboxowi jako `/projekt`. Wartość `path` wymusza ścieżkę, `archive` archiwum.

### 3.3 Limity, ponowienia i rozliczenie

| Warunek | Skutek |
|---|---|
| upływ `timeoutS` żądania (zmienne `DANACO_TOOLS_VM_*_TIMEOUT_S`) | połączenie zerwane, `timedOut: true`, kod 124, wynik z wyjściem zebranym do chwili przerwania |
| nieudane nawiązanie połączenia w operacji tylko do odczytu (`stan`, `strefy`, `pobierz`, `ekran`, `ui`, `dziennik`, `arkusz`, `podglad`, wykaz i odbiór renderu) | ponowienie najwyżej `DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRIES` (2) razy co `DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRY_DELAY_MS` (1000 ms) |
| nieudane nawiązanie połączenia w operacji zmieniającej maszynę | brak ponowienia, kod 69, treść `chmura <środowisko> nieosiągalna (<adres>): <powód>` |
| żądanie wysłane | brak ponowienia |
| odrzucony certyfikat TLS (uzgodnienie) | brak ponowienia (błąd powtarzalny), kod 69, treść `chmura <środowisko> nieosiągalna (<adres>): certyfikat chmury odrzucony: <powód>` |
| dane ramek `dane` i archiwa wysyłki | zapis porcjami do plików `$DANACO_SESSION/native/vm/cloud-transfer/` (prawa 0600) i wysyłka z pliku z obsługą przeciwciśnienia; rozpakowanie strumieniowe w dwóch przebiegach z limitem sumy rozmiarów z nagłówków przed zapisem; pliki usuwane po operacji, więc pamięć Code CLI nie zależy od rozmiaru przesyłu |
| wysyłka ponad `DANACO_CODE_CLI_VM_CLOUD_UPLOAD_MAX_MB` (2048 MB), projekt ponad `DANACO_CODE_CLI_VM_CLOUD_PROJECT_MAX_MB` (2048 MB), pobranie ponad `DANACO_CODE_CLI_VM_CLOUD_DOWNLOAD_MAX_MB` (4096 MB), wynik renderu ponad `DANACO_CODE_CLI_VM_CLOUD_RENDER_DOWNLOAD_MAX_MB` (32768 MB), obraz ponad `DANACO_CODE_CLI_VM_CLOUD_IMAGE_MAX_MB` (64 MB), archiwum ponad `DANACO_CODE_CLI_VM_CLOUD_ARCHIVE_MAX_FILES` (200000 plików) | operacja przerwana, kod `DANACO_CODE_CLI_VM_CLOUD_FAILURE_CODE` (1) |

Każde wywołanie formy chmury, które nawiązało łącze, dopisuje wiersz JSONL do `$DANACO_SESSION/native/vm/cloud-billing.jsonl` (`DANACO_CODE_CLI_VM_CLOUD_BILLING_FILE`). Nieudany zapis dopisuje do strumienia błędów wynik `rozliczenie niezapisane: <powód>` i nie zmienia kodu wyjścia.

### 3.4 Operacje chmury design-studio

Nagłówki żądań narzędzi `VmDesignStudio*` (pola `strefa` i `zadanie` w każdym nagłówku poza `strefy`):

| Narzędzie | Nagłówek i wynik |
|---|---|
| `VmDesignStudioInfo` | bez połączenia: zdolność obu form (adres, gniazdo albo token), opis puli i skill z katalogu wzorców, zapis tego dokumentu |
| `VmDesignStudioStatus` | `{"op":"stan"}` w strefie profilu; bez profilu strefa jedynej sesji zadania albo stan zbiorczy stref studia |
| `VmDesignStudioStart` | `{"op":"start","tryb":"praca","czekaj_s":21600,"profil","projekt"}`; projekt ścieżką hosta (`unix://`) albo archiwum z `projekt_archiwum: true` (`tls://`, `tcp://`) |
| `VmDesignStudioStop` | plan z wykazem niepobranych plików `/praca`, potem `{"op":"koniec","wymus":false,"gniazdo":0}` w strefie sandboxa |
| `VmDesignStudioExec` | `{"op":"polecenie","polecenie","czas_s"}` w strefie sandboxa |
| `VmDesignStudioUpload` | `{"op":"przeslij","zastap","rozmiar"}` i archiwum tar.gz katalogu |
| `VmDesignStudioGet` | `{"op":"pobierz","sciezki"}`; archiwum z ramki `dane` |
| `VmDesignStudioScreenshot` | `{"op":"ekran"}`; PNG z ramki `dane` |
| `VmDesignStudioInput` | `{"op":"sterowanie","akcje"}` z akcjami `ruch`, `klik`, `prawy`, `pisz`, `wklej`, `klawisz`, `czekaj` |
| `VmDesignStudioSheet` | `{"op":"arkusz","tylko_stan","czekaj_s","profil","plik"}`; PNG z ramki `dane` |
| `VmDesignStudioRender` | `renderuj`, `render-lista`, `render-anuluj`, `render-pobierz` w strefach studia |
| `VmDesignStudioPreview` | `{"op":"podglad"}`; polecenie tunelu i adres podglądu podaje chmura |
| `VmDesignStudioProfile` | `{"op":"zmien-profil","profil"}` w strefie profilu docelowego |
| `VmCatalog` z `occupancy=true` | `{"op":"strefy"}` bez `strefa`; zajętość stref środowiska `design-studio` |

Kolejkę, przydział gniazd, limity ról i czas sesji prowadzi chmura; Code CLI przekazuje jej żądania, a komunikaty kolejki i rozruchu z ramek `postep` trafiają do zdarzeń stanu zadania. Sesja startuje z czystego wzorca maszyny Danaco i znika po zatrzymaniu; limit bezczynności i najdłuższy czas sesji ustala rola konta w chmurze (wiersz `role` opisu puli).

Strefę studia wyznacza profil: Code CLI pyta chmurę operacją `{"op":"strefy"}`, której opis każdej strefy podaje listę `profile`, i pamięta przypisanie profili do stref przez `DANACO_CODE_CLI_VM_CLOUD_POOLS_CACHE_S` (300 s) osobno dla każdego adresu; profil nieznany po odświeżeniu przypisania daje `nieznany profil studia "<profil>"; profile: …`. Bez `profile` operacja trafia do jedynej strefy studia z sesją zadania; brak takiej strefy daje `nie masz otwartego sandboxa studia — start z polami profile i project`, kilka stref `masz kilka sandboxów studia (…) — wskaż profile`. `VmDesignStudioStatus` bez profilu i bez jedynej strefy sesji zwraca stan zbiorczy stref studia (`gniazda` zsumowane, `sesje`, `kolejka`, `rendery` z polem `strefa`).

| Operacja | Nagłówek | Wynik |
|---|---|---|
| arkusz | `{"op":"arkusz","tylko_stan","czekaj_s","profil","plik"}`; `czekaj_s` z `DANACO_CODE_CLI_VM_CLOUD_SHEET_FILE_WAIT_S` (90 s, z `file`), `DANACO_CODE_CLI_VM_CLOUD_SHEET_STATE_WAIT_S` (0 s, sam stan) albo `DANACO_CODE_CLI_VM_CLOUD_SHEET_WAIT_S` (30 s) | JSON pól `arkusz_id`, `czas`, `profil`, `zrodlo`, `ocena`, `plik`, `uzupelnienie`, `pliki_dodatkowe`; PNG w pliku docelowym (w katalogu: `studio-arkusz-<arkusz_id>.png`) |
| zlecenie renderu | `{"op":"renderuj","sciezka","ustawienia"}` (`probki`, `rozdzielczosc`, `klatki`, `format`, `jakosc`, `fps`, `crf`) | JSON z `katalog_wynikow: null` i `dostarczenie` (`projekt albo pobranie` dla projektu na hoście, `pobranie` dla archiwum) |
| wykaz i anulowanie renderu | `{"op":"render-lista","wszystkie"}`, `{"op":"render-anuluj","render"}` w każdej strefie studia | lista renderów z polem `strefa` (katalog z ponad `DANACO_CODE_CLI_VM_CLOUD_RENDER_FRAMES_LISTED`, 3, plikami jako `katalogi_klatek`), odpowiedź pierwszej strefy, która anulowała |
| odbiór renderu | `{"op":"render-pobierz","render"}` w kolejnych strefach studia | archiwum rozpakowane do `<target_dir>/render-<id>` (do `DANACO_CODE_CLI_VM_CLOUD_RENDER_DOWNLOAD_MAX_MB`, 32768 MB) |
| podgląd | `{"op":"podglad"}` | polecenie tunelu SSH i adres noVNC podane przez chmurę |
| profil | `{"op":"zmien-profil","profil"}` w strefie profilu docelowego | JSON; potem odczyt `stan` w strefie nowego profilu |

Forma chmury nie nadaje kontu usługi uprawnień ACL do katalogu wyników renderu w projekcie; wynik renderu, którego usługa nie zapisała w projekcie, odbiera się polem `fetch_id`. Odbiór polem `fetch_id` idzie tym samym torem co `VmDesignStudioGet`: backend zapisuje wyniki w `$DANACO_SESSION/native/vm/incoming/<id wywołania>/render-<id>`, a do `<target_dir>/render-<id>` trafiają pliki nowe (przeniesienie) i pliki o innej treści (transakcja z migawką, cofnięcie narzędziem `Undo`); wynik podaje liczbę plików, nadpisania i pominięcia.

### 3.5 Limity czasu operacji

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

### 3.6 Kody wyjścia

| Kod | Warunek | Skutek | Treść |
|---|---|---|---|
| 0 | operacja udana | wynik narzędzia bez błędu | odpowiedź operacji (`wynik` ramki `koniec`) |
| kod polecenia | `Exec`: `wynik.kod` różny od 0 | wiersz `EXIT <kod> <czas>` | wyjście polecenia |
| 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`) | adres niepoprawny, brak gniazda, brak tokenu, brak połączenia, odmowa uwierzytelnienia, odmowa kontroli uprawnień | operacja niewykonana | `forma cloud niedostępna dla puli <pula> (<źródło>):` z powodami albo `chmura <środowisko> nieosiągalna (<adres>): <powód>` |
| 124 (`DANACO_CODE_CLI_TOOLS_VM_TIMEOUT_CODE`) | upływ limitu operacji albo `wynik.przerwanie` = `przekroczony czas` | połączenie zerwane, `timedOut: true` | `TIMEOUT 124 <czas>` (`Exec`) albo `przekroczono limit operacji <N> s` |
| 1 (`DANACO_CODE_CLI_VM_CLOUD_FAILURE_CODE`) | ramka `koniec` z `ok: false`, błąd archiwum, przekroczony limit rozmiaru, błąd protokołu | wynik błędu | treść pola `blad` albo opis błędu po polsku |

## 4. Pliki i formaty

| Ścieżka | Konto:grupa | Tryb | Format | Rola |
|---|---|---|---|---|
| `native/vm/guides/design-studio-cloud.md` | konto repozytorium | 0644 | Markdown UTF-8 | ten dokument (źródło) |
| `src/tools/native/vm/guides/design-studio-cloud.md` | konto repozytorium | 0644 | Markdown UTF-8 | ten dokument w Code CLI; katalog zmienia `DANACO_CODE_CLI_TOOLS_VM_GUIDES_DIR` |
| `$DANACO_SESSION/native/vm/sessions.json` | konto Code CLI | 0644 | JSON UTF-8 | rejestr sesji form |
| `$DANACO_SESSION/native/vm/state.json` | konto Code CLI | 0644 | JSON UTF-8 | odczyty skilli, maszyny sesji (czasy, `ttl_min`, skróty wysłanych i pobranych plików, ostatni zrzut), znaczniki stanu pul |
| `$DANACO_SESSION/native/vm/pools/<pula>.md` | konto Code CLI | 0644 | Markdown | pełny opis puli i skill maszyny zapisany przez `Info` albo `VmCatalog` |
| `$DANACO_SESSION/native/vm/guides/<środowisko>[-<forma>].md` | konto Code CLI | 0644 | Markdown | ten dokument zapisany przez `Vm<Pula>Info` (z `form`: jedna forma, bez `form`: obie) |
| `$DANACO_SESSION/native/vm/screens/` | konto Code CLI | 0755 | PNG | zrzuty ekranu i arkusze |
| `$DANACO_SESSION/native/vm/uploads/` | konto Code CLI | 0755 | TSV (ścieżka, rozmiar) | wykazy wysyłek |
| `$DANACO_SESSION/native/vm/ui/` | konto Code CLI | 0755 | tekst | pełne drzewa interfejsu `VmAndroidUi` |
| `$DANACO_SESSION/native/vm/cloud-billing.jsonl` | konto Code CLI | 0644 | JSONL UTF-8 | rozliczenie formy chmury |
| `/run/danaco-vm-broker/api.sock` | konto usługi:grupa gniazda | 0660 | gniazdo uniksowe | adres chmury `design-studio` ustawiany przez Operatora (`DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT`) |
| plik `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE` | konto Code CLI | 0600 | tekst UTF-8 | token dla `tls://` i `tcp://` |
| plik `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TLS_CA_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TLS_CA_FILE` | konto Code CLI | 0644 | PEM | zaufane CA dla `tls://` |

Format rejestru sesji `sessions.json`: obiekt JSON; klucz `<pula>/<vm_session>/<profil>`, wartość z polami `form` (`local` albo `cloud`), `pool`, `vmSession`, `profile` (pusty poza `design-studio`), `startedAt` (ms od 1970-01-01 UTC). Przykład:

```json
{"design-studio/abcd1234/graphics":{"form":"cloud","pool":"design-studio","vmSession":"abcd1234","profile":"graphics","startedAt":1795132800000}}
```

Format wiersza rozliczenia `cloud-billing.jsonl` (UTF-8, jeden obiekt JSON na wiersz): `czas` (ISO 8601), `forma` (`cloud`), `srodowisko`, `polaczenie` (adres), `operacja`, `zadanie`, `strefy` (lista), `operacje_protokolu` (lista `op`), `kod`, `przekroczono_czas`, `czas_ms`, `wyslano_bajtow`, `odebrano_bajtow` oraz `rozliczenie` (lista pól `wynik.rozliczenie`, gdy chmura je podaje). Wiersz nie zawiera tokenu, treści poleceń ani danych. Przykład:

```json
{"czas":"2026-11-20T08:00:00.000Z","forma":"cloud","srodowisko":"design-studio","polaczenie":"unix:///run/danaco-vm-broker/api.sock","operacja":"status","zadanie":"abcd1234","strefy":["design-studio-graphics"],"operacje_protokolu":["stan"],"kod":0,"przekroczono_czas":false,"czas_ms":42,"wyslano_bajtow":61,"odebrano_bajtow":180}
```

## 5. Polecenia

| Polecenie | Opcje | Kody wyjścia | Skutek |
|---|---|---|---|
| `VmDesignStudioInfo` `{"form":"cloud"}` | `include_skill`, `section` | 0 | opis puli, skill, ten dokument w pliku sesji, wiersze `formy pracy` i `forma wywołania` |
| `VmDesignStudioStatus` `{"form":"cloud"}` | `vm_session`, `unchanged_since` | 0, 69, 124, 1 | gniazda, kolejka, stan własnej sesji |
| `VmDesignStudioStart` `{"form":"cloud","profile":"graphics","project":"/ścieżka/projektu"}` | `ttl_min`, `upload_dir`, `get_on_stop`, `target_dir` | 0, 69, 124, 1 | sesja maszyny gotowa, wpis rejestru z formą `cloud` |
| `VmDesignStudioExec` `{"form":"cloud","command":"uname -s"}` | `commands`, `timeout_s`, `cwd`, `env`, `stdin`, `output` | 0, kod polecenia, 69, 124, 1 | polecenie w maszynie |
| `VmDesignStudioStop` `{}`, potem `{"plan_id":"plan-N"}` | `get_paths`, `target_dir` | 0, 69, 124, 1 | plan, potem zatrzymanie w formie z rejestru |
| `test -S /run/danaco-vm-broker/api.sock` | brak | 0: gniazdo istnieje; 1: brak | sprawdzenie adresu `unix://` |
| `openssl s_client -connect <host>:<port> -verify_return_error -servername <nazwa>` | `-CAfile <plik CA>` | 0: certyfikat zweryfikowany; 1: błąd | sprawdzenie adresu `tls://` |
| `tail -n 5 $DANACO_SESSION/native/vm/cloud-billing.jsonl` | brak | 0 | ostatnie wiersze rozliczenia |

## 6. Kryteria odbioru

| Kryterium | Polecenie kontrolne | Wynik oczekiwany |
|---|---|---|
| zdolność formy | `VmDesignStudioInfo` `{"form":"cloud","include_skill":false}` | wiersz `formy pracy:` zawiera `cloud dostępna`, ostatni wiersz `forma wywołania: cloud (pole form)` |
| dokumentacja w pliku sesji | `VmDesignStudioInfo` `{"form":"cloud"}` | wiersz `dokumentacja środowiska design-studio (cloud): $DANACO_SESSION/native/vm/guides/design-studio-cloud.md` |
| start | `VmDesignStudioStart` z polem `"form":"cloud"` | pierwszy wiersz `gotowa: design-studio/<vm_session>` |
| rejestr sesji | `jq -r '.["design-studio/<vm_session>/graphics"].form' $DANACO_SESSION/native/vm/sessions.json` | `cloud` |
| forma z rejestru | `VmDesignStudioStatus` `{}` | wiersz `sesja <vm_session>: gotowa`, bez pola `form` w wywołaniu |
| zatrzymanie | `VmDesignStudioStop` `{}`, potem `{"plan_id":"plan-N"}` | `zatrzymano design-studio/<vm_session>`; wpis rejestru usunięty |
| odmowa bez gniazda | `VmDesignStudioStatus` `{"form":"cloud"}` przy `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT=unix:///brak.sock` | kod 69, powód `brak gniazda /brak.sock (DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT)` |
| rozliczenie | `tail -n 1 $DANACO_SESSION/native/vm/cloud-billing.jsonl` | obiekt JSON z `"forma":"cloud"`, `"srodowisko":"design-studio"`, bez pola `token` |

---

© 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
Kontakt: support@danaco-group.pl

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
