<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/virtual-machines.md -->
<!-- Responsibility:   Documents virtual-machines.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Maszyny wirtualne lokalne i migawki
Odpowiedzialność: Dokument opisuje maszyny wirtualne programu vm w formie lokalnej: wybór formy, wymagania hosta, akcelerację, konfigurację puli, katalog wzorców, migawki maszyn oraz kody wyjścia.
Zależności:       Moduł src/tools/native/vm wraz z przewodnikami w katalogu guides.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Maszyny wirtualne lokalne i migawki

Dokument opisuje maszyny wirtualne programu `vm` Code CLI w formie lokalnej: wybór formy, środowiska,
konfigurację puli lokalnej, akcelerację, katalog wzorców oraz migawki maszyn. Szczegółowe opisy
parametrów i zachowania każdego środowiska zawierają przewodniki programu w katalogu
`src/tools/native/vm/guides` (osiem trybów: cztery środowiska w dwóch formach).

## 1. Środowiska i formy

| Środowisko (pula) | Maszyna | Narzędzia |
|---|---|---|
| `linux` | Debian 13 | `VmLinux*` |
| `windows` | Windows 11 | `VmWindows*` |
| `android` | Android 15 | `VmAndroid*` |
| `design-studio` | sandbox projektowy | `VmDesignStudio*` |

Każde środowisko działa w dwóch współistniejących formach, wybieranych dla każdego wywołania osobno:

- `local` — maszyna budowana jako kontener na hoście, na którym działa Code CLI, z zasobów tego hosta;
- `cloud` — gotowa maszyna Danaco osiągana przez usługę chmurową.

Formę wybiera pole `form` wywołania (`local` albo `cloud`; inna wartość kończy się błędem
`invalid_argument`). Bez pola obowiązuje forma zapisana w rejestrze sesji dla danej maszyny, a w jego
braku zmienna `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (domyślnie `auto`: forma `local`, gdy host ma zdolność
do jej obsługi, w przeciwnym razie `cloud`). Ta sama maszyna nie może działać jednocześnie w obu
formach; próba startu w drugiej formie kończy się odmową `ERR form_conflict`.

Przykłady (wywołania narzędzi):

```
VmLinuxStart form="local" vm_session="build"
VmLinuxExec form="local" vm_session="build" command="uname -a"
VmLinuxStop form="local" vm_session="build"
```

Sesje maszyn są rejestrowane w pliku `$DANACO_SESSION/native/vm/sessions.json`. Łączna liczba sesji
maszyn jednej sesji Code CLI nie przekracza `DANACO_CODE_CLI_TOOLS_VM_MAX_SESSIONS` (domyślnie `4`).

## 2. Wymagania hosta formy lokalnej

Forma lokalna wymaga środowiska kontenerów (`docker` albo `podman`), akceleracji sprzętowej
(zalecanej, nie wymaganej) i katalogu wzorców. Gdy host nie spełnia wymagań, operacja kończy się
kodem wyjścia `69` (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), a komunikat wymienia powody niedostępności.
Narzędzia `Vm<Pula>Info` oraz `VmCatalog` nie odmawiają: podają stan obu form.

### 2.1. Akceleracja

| Wartość `DANACO_CODE_CLI_VM_LOCAL_ACCEL` | Znaczenie |
|---|---|
| `auto` (domyślna) | `kvm` w systemie Linux, `hvf` w systemie macOS, `whpx` w systemie Windows, w pozostałych `tcg` |
| `kvm`, `hvf`, `whpx` | wymuszenie mechanizmu sprzętowego |
| `tcg` | emulacja programowa |

Brak akceleracji sprzętowej nie blokuje maszyny: Code CLI wypisuje ostrzeżenie i używa emulacji
programowej `tcg`, która jest wolniejsza. Akceleracja inna niż `kvm` nie jest dostępna wewnątrz
kontenera. Urządzenie `kvm` wskazuje `DANACO_CODE_CLI_VM_LOCAL_KVM_DEVICE` (domyślnie `/dev/kvm`).

## 3. Konfiguracja puli lokalnej

Zmienne mają przedrostek `DANACO_CODE_CLI_VM_LOCAL_`. Wartość pusta albo nieczytelna daje wartość domyślną.
Przełączniki przyjmują `1`, `true`, `on`, `yes`, `tak` albo `0`, `false`, `off`, `no`, `nie`.

| Zmienna (po przedrostku) | Wartość domyślna | Znaczenie |
|---|---|---|
| `RUNTIME` | `auto` | środowisko kontenerów: `auto`, `docker`, `podman` |
| `RUNTIME_ORDER` | `docker podman` | kolejność wyboru przy `auto` |
| `RUNTIME_PROBE_TIMEOUT_S` | `15` | limit sprawdzenia środowiska kontenerów, s |
| `RUNTIME_PROBE_TTL_S` | `300` | czas ważności wyniku sprawdzenia, s |
| `KVM_DEVICE` | `/dev/kvm` | urządzenie akceleracji `kvm` |
| `ACCEL` | `auto` | mechanizm akceleracji (sekcja 2.1) |
| `STORAGE_DIR` | pusta (katalog danych produktu, podkatalog `vm`) | katalog stanu maszyn |
| `CPU_SHARE_PCT` | `75` | udział procesora hosta przydzielany maszynom |
| `MEMORY_SHARE_PCT` | `50` | udział pamięci hosta przydzielany maszynom |
| `SLOTS` | `2` | liczba gniazd (równoczesnych maszyn) puli |
| `CONTAINER_PREFIX` | `danaco-vm` | przedrostek nazw kontenerów |
| `BIND_ADDRESS` | `127.0.0.1` | adres, pod którym publikowane są porty maszyn |
| `COMMAND_TIMEOUT_S` | `60` | limit pojedynczego polecenia środowiska kontenerów, s |
| `PULL_TIMEOUT_S` | `1800` | limit pobrania obrazu, s |
| `READY_INTERVAL_S` | `2` | odstęp sprawdzania gotowości maszyny, s |
| `SSH_PROGRAM`, `SSH_KEYGEN_PROGRAM`, `SCP_PROGRAM` | `ssh`, `ssh-keygen`, `scp` | programy łączności z maszyną |
| `SSH_KEY_FILE` | `ssh/id_ed25519` | klucz łączności z maszyną w katalogu stanu |
| `SSH_CONNECT_TIMEOUT_S` | `10` | limit nawiązania połączenia, s |
| `SSH_ALIVE_INTERVAL_S` | `30` | odstęp pakietów podtrzymania, s |
| `UPLOAD_MAX_MB` | `2048` | limit wysyłki do maszyny, MB |
| `RESULTS_MAX_MB` | `2048` | limit pobrania z maszyny, MB |
| `ARCHIVE_MAX_FILES` | `20000` | limit liczby plików w archiwum przesyłu |
| `DOWNLOAD_MAX_PATHS` | `50` | limit liczby ścieżek jednego pobrania |
| `ERROR_CODE` | `1` | kod wyjścia odmowy stosu |

Zmienne wspólne obu form: `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`), `DANACO_CODE_CLI_TOOLS_VM_MAX_SESSIONS`
(`4`), `DANACO_CODE_CLI_TOOLS_VM_START_QUEUE_S` (`21600`), `DANACO_CODE_CLI_TOOLS_VM_START_TIMEOUT_S` (`300`),
`DANACO_CODE_CLI_TOOLS_VM_EXEC_TIMEOUT_DEFAULT_S` (`1800`), `DANACO_CODE_CLI_TOOLS_VM_EXEC_TIMEOUT_MAX_S` (`7200`),
`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE` (`69`), `DANACO_CODE_CLI_TOOLS_VM_TIMEOUT_CODE` (`124`).

Przykład:

```
export DANACO_CODE_CLI_VM_LOCAL_RUNTIME=podman
export DANACO_CODE_CLI_VM_LOCAL_SLOTS=1
export DANACO_CODE_CLI_VM_LOCAL_ACCEL=tcg
```

## 4. Katalog wzorców

Katalog wzorców zawiera wykaz pul `vms.json` oraz skille maszyn. Code CLI szuka go w kolejności:
`DANACO_CODE_CLI_VM_LOCAL_CATALOG_DIR`, katalog `catalog` obok programu, katalog danych użytkownika
(`$XDG_DATA_HOME/danaco-code/catalog`, a bez `XDG_DATA_HOME` `$HOME/.local/share/danaco-code/catalog`).
Katalog można zasilić dwoma transportami, wymagającymi zgody na dostęp do sieci:

| Zmienna (po przedrostku `DANACO_CODE_CLI_VM_LOCAL_`) | Wartość domyślna | Znaczenie |
|---|---|---|
| `CATALOG_DIR` | pusta | jawny katalog wzorców |
| `CATALOG_URL` | pusta | adres HTTPS katalogu; transport bez SSH, ma pierwszeństwo przed `rsync`; pusty go wyłącza |
| `CATALOG_HOST` | pusta | host źródła synchronizacji `rsync` przez SSH |
| `CATALOG_CACHE_DIR` | pusta | katalog pamięci podręcznej katalogu |
| `CATALOG_SYNC_PROGRAM` | `rsync` | program synchronizacji |
| `CATALOG_SYNC_INTERVAL_S` | `600` | odstęp odświeżania, s |
| `CATALOG_SYNC_TIMEOUT_S` | `300` | limit synchronizacji, s |

Host bez katalogu wzorców nie przerywa pracy narzędzi informacyjnych: `Vm<Pula>Info` kończy się
powodzeniem z wierszem `katalog wzorców niedostępny: <powód>`.

## 5. Migawki maszyn

Moduł migawek maszyn lokalnych realizuje cztery działania: `create` (tworzenie), `list` (lista),
`restore` (przywrócenie) i `delete` (usunięcie). Migawka obejmuje stan dysku albo systemu plików
kontenera w chwili zatrzymania; nie obejmuje pamięci maszyny.

| Pula | Mechanizm | Zachowanie |
|---|---|---|
| `linux`, `windows` | wewnętrzne migawki dysku `qcow2` (program `qemu-img`) | tworzenie, przywrócenie i usunięcie zatrzymują kontener maszyny na czas operacji (oczekiwanie do 120 s) i zawsze uruchamiają go ponownie, także po błędzie; lista jest odczytywana bez zatrzymania |
| `design-studio` | zatwierdzenie obrazu kontenera (`commit`) | migawka jest obrazem o znaczniku nazwy migawki; przywrócenie odtwarza kontener z tego obrazu |

Nazwa migawki: litery, cyfry, `.`, `_`, `-`; zaczyna się od litery albo cyfry; do 64 znaków. Odpowiedź
zawiera pola `migawka`, `dzialanie`, `backend` (`qcow2` albo `container`), `migawki` (nazwa, czas
utworzenia, rozmiar) oraz `uruchomiono_ponownie`. Po ponownym uruchomieniu porty hosta są
odczytywane na nowo.

Ograniczenia stanu bieżącego:

- operacja migawki jest zaimplementowana w backendach lokalnych puli `linux`, `windows` i
  `design-studio`, lecz wykaz narzędzi `Vm*` nie zawiera dla niej osobnego narzędzia;
- forma `cloud` odrzuca operację komunikatem „migawki maszyn są dostępne tylko w formie lokalnej;
  usługa chmurowa nie udostępnia operacji migawki”;
- pula `android` nie ma operacji migawki.

### 5.1. Błędy migawek

| Komunikat | Przyczyna |
|---|---|
| `nazwa migawki „<nazwa>” jest niepoprawna: …` | nazwa nie spełnia wzorca |
| `migawka <nazwa> już istnieje` | tworzenie migawki o istniejącej nazwie |
| `migawka <nazwa> nie istnieje` | przywrócenie albo usunięcie nieistniejącej migawki |
| `lista migawek: …` | odczyt listy zakończył się błędem programu |
| `zatrzymanie maszyny`, `ponowne uruchomienie maszyny` | błąd środowiska kontenerów w kroku operacji |

Błędy stosu maszyn kończą się kodem wyjścia `1` (`DANACO_CODE_CLI_VM_LOCAL_ERROR_CODE`).

## 6. Kody wyjścia narzędzi

| Kod | Warunek |
|---|---|
| `0` | operacja udana |
| kod polecenia | `Exec`: polecenie zakończone kodem różnym od 0 (wiersz `EXIT <kod> <czas>`) |
| `69` | forma niedostępna na hoście (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`) |
| `124` | upłynął limit operacji albo polecenia (`DANACO_CODE_CLI_TOOLS_VM_TIMEOUT_CODE`) |
| `1` | stos odrzucił operację albo środowisko kontenerów zakończyło się błędem |

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
