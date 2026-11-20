---
name: vm-linux-get
description: "Pobranie plików z katalogu pracy maszyny Linux do katalogu na serwerze, z wykazem rozmiarów i skrótów oraz alarmem przed nadpisaniem pliku o innej treści. Używaj, gdy pada „pobierz wyniki z maszyny Linux”, „zabierz zbudowane pliki”, „ściągnij logi z maszyny”, „skopiuj to z maszyny na serwer”, oraz zawsze przed zatrzymaniem maszyny, na której powstały potrzebne pliki."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmLinuxGet
  plugin: vm
  version: "1.1.0"
---

# VmLinuxGet — pobranie plików z maszyny Linux na serwer

## Do czego służy

`VmLinuxGet` pobiera pliki i katalogi z katalogu pracy maszyny `linux` (`/home/danaco/praca`) do katalogu na serwerze. Pliki trafiają najpierw do katalogu sesji i są porównywane z zawartością `target_dir`: nowe są zapisywane, identyczne pomijane, a plik o innej treści wstrzymuje cały zapis alarmem. Wynik to wiersz podsumowania `pobrano N plików (rozmiar) do <katalog>` z uwagami oraz po jednym wierszu `ścieżka rozmiar skrót` na zapisany plik.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| zabranie wyników budowania, raportów albo logów z maszyny Linux | `VmLinuxGet` |
| ponowne pobranie tylko plików zmienionych od poprzedniego pobrania | `VmLinuxGet` z `newer_only: true` |
| pobranie ostatnich plików razem z zatrzymaniem maszyny | `VmLinuxStop` z `plan_id`, `get_paths` i `target_dir` |
| wysłanie plików z serwera do maszyny | `VmLinuxUpload` |
| podgląd treści albo wykaz plików w maszynie bez pobierania | `VmLinuxExec` |
| cofnięcie nadpisania pliku na serwerze | `Undo` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: 1–100 znaków spośród liter, cyfr, `.`, `_`, `@`, `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI, więc wywołania bez tego pola trafiają do tej samej maszyny. |
| `paths` | array<string> | tak | Od 1 do 100 ścieżek plików albo katalogów względem katalogu pracy maszyny; gwiazdka dozwolona; wartość nie może zaczynać się od `-`. |
| `target_dir` | string | tak | Katalog docelowy na serwerze (do 4096 znaków); pliki zachowują ścieżki względne. Ścieżka względna jest liczona od katalogu roboczego wywołania. |
| `replace` | boolean | nie | Pozwala nadpisać pliki o innej treści; poprzednia treść trafia do migawki sesji (operacja `op-N`). Domyślnie `false`. |
| `newer_only` | boolean | nie | Pomija pliki niezmienione od poprzedniego pobrania w bieżącej sesji maszyny. Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście (od 0); pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Uwagi w wierszu podsumowania: `nadpisano N (op-N)`, `identyczne N`, `bez zmian od poprzedniego pobrania N`, `chronione pominięte N`, `pominięte przez maszynę: …`. Skrót to 12 pierwszych znaków sha256 treści.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `linux`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmLinuxInfo` w `$DANACO_SESSION/native/vm/guides/linux.md`.

### Forma lokalna (`local`)

- Pobranie: `tar --hard-dereference -chzf - | base64 -w 0` w maszynie przez SSH; ścieżki względne wobec `/home/danaco/praca`, bez `..`, ścieżek bezwzględnych i znaków powłoki.
- Najwyżej 50 ścieżek (`DANACO_VM_LOCAL_DOWNLOAD_MAX_PATHS`), wyniki do 2048 MB (`DANACO_VM_LOCAL_RESULTS_MAX_MB`) i 20000 plików. Limit operacji 1800 s.
- Wymagania hosta Code CLI: `docker` albo `podman`, `/dev/kvm` z prawem odczytu i zapisu, co najmniej 2 wątki procesora, 2048 MB pamięci, 20 GB wolnego miejsca katalogu stanu, programy `ssh` i `ssh-keygen`; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"pobierz","sciezki":[…]}`; archiwum przychodzi ramką `dane` i jest rozpakowywane w katalogu sesji przed porównaniem z `target_dir`.
- Limity: 4096 MB (`DANACO_VM_CLOUD_DOWNLOAD_MAX_MB`) i 200000 plików. Nieudane nawiązanie połączenia jest ponawiane najwyżej 2 razy co 1000 ms (`DANACO_VM_CLOUD_CONNECT_RETRIES`, `DANACO_VM_CLOUD_CONNECT_RETRY_DELAY_MS`).
- Adres chmury `linux`: `DANACO_VM_CLOUD_LINUX_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_VM_CLOUD_LINUX_TOKEN_FILE` albo `DANACO_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Pierwsze pobranie katalogu `dist`:

```json
{ "paths": ["dist"], "target_dir": "/projekty/app/wyniki" }
```

```text
pobrano 2 plików (11 B) do /projekty/app/wyniki
dist/app.js 4 B a405eba78bf2
dist/raport.txt 7 B 743029077b62
```

Ponowne pobranie po zmianie pliku w maszynie; zapis wstrzymany alarmem:

```json
{ "paths": ["dist"], "target_dir": "/projekty/app/wyniki" }
```

```text
!!! ALARM: pobranie nadpisałoby 1 plików o innej treści w /projekty/app/wyniki; zapis wstrzymany, nic nie zmieniono.
- dist/app.js (9 B)
Kontynuacja: to samo wywołanie z replace=true (poprzednia treść trafi do migawki sesji; cofnięcie narzędziem Undo).
```

To samo wywołanie z zgodą na nadpisanie:

```json
{ "paths": ["dist"], "target_dir": "/projekty/app/wyniki", "replace": true }
```

```text
pobrano 1 plików (9 B) do /projekty/app/wyniki; nadpisano 1 (op-1), identyczne 1
dist/app.js 9 B 81fa2dbdc165
```

Pobranie przyrostowe bez zmian w maszynie:

```json
{ "paths": ["dist"], "target_dir": "/projekty/app/wyniki", "newer_only": true }
```

```text
pobrano 0 plików (0 B) do /projekty/app/wyniki; bez zmian od poprzedniego pobrania 2
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "paths": ["dist"], "target_dir": "/projekty/app/wyniki" }
```

```text
pobrano 2 plików (11 B) do /projekty/app/wyniki
dist/app.js 4 B a405eba78bf2
dist/raport.txt 7 B 743029077b62
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "paths": ["dist"], "target_dir": "/projekty/app/wyniki" }
```

```text
forma local niedostępna dla puli linux (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
- wirtualizacja KVM niedostępna: brak urządzenia /dev/kvm
forma cloud dostępna: wywołaj VmLinuxGet ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca od razu, a wynik przychodzi zdarzeniem `result`; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Alarm przed zapisem: gdy choć jeden pobrany plik różni się treścią od istniejącego w `target_dir`, wynik zaczyna się od `!!! ALARM`, jest błędem i żaden plik nie zostaje zapisany, także nowy.
- Nadpisanie wymaga ponowienia z `replace: true`; poprzednia treść trafia do migawki sesji jako operacja `op-N`, którą cofa `Undo`.
- Pliki nowe są zapisywane bez migawki; plików identycznych narzędzie nie zapisuje.
- Ścieżki chronione nie są zapisywane: plik docelowy objęty ochroną jest pomijany i liczony w `chronione pominięte N`.
- Wymagana jest działająca sesja; po `VmLinuxStop` dane maszyny nie istnieją.
- Forma `local`: wyniki przechodzą jako tar.gz przez SSH (dowiązania rozwinięte; archiwum z dowiązaniem, plikiem specjalnym albo ścieżką poza katalog jest odrzucane w całości); limit `DANACO_VM_LOCAL_RESULTS_MAX_MB`, najwyżej `DANACO_VM_LOCAL_DOWNLOAD_MAX_PATHS` ścieżek.

## Pułapki i typowe błędy

- `ERR invalid_argument: target_dir: wymagane` albo `paths: wymagane` — oba pola są obowiązkowe.
- `ERR invalid_argument: Pole paths: wartość nie może zaczynać się od „-”.` — ścieżki podaje się względem katalogu pracy, bez opcji.
- `ERR protected_path: Ścieżka chroniona: dostęp odrzucony przez politykę.` — `target_dir` leży w obszarze chronionym; wybierz inny katalog.
- `EXIT 1 …` z komunikatem klienta maszyn — pobranie nieudane (np. brak sesji albo brak ścieżki w maszynie); nic nie zapisano.
- `!!! ALARM` nie jest awarią: sprawdź wykaz plików i ponów z `replace: true` albo wskaż pusty `target_dir`.
- `pobrano 0 plików …; identyczne N` oznacza, że pliki już są na serwerze w tej samej treści.
- Ścieżki w `paths` są liczone od katalogu pracy maszyny (`/home/danaco/praca`), a nie od katalogu serwera; plik spoza katalogu pracy trzeba najpierw skopiować tam poleceniem `VmLinuxExec`.
- Rozmiar pobrania ogranicza limit `wyniki` puli podawany przez `VmLinuxInfo`.

## Narzędzia powiązane

- `VmLinuxUpload` — przesył w drugą stronę: wysyła katalog z serwera do maszyny.
- `VmLinuxStop` — kończy sesję; z `get_paths` pobiera pliki tym samym mechanizmem tuż przed zatrzymaniem, a jego plan wymienia pliki niepobrane od ostatniego `VmLinuxGet`.
- `VmLinuxExec` — wytwarza pliki w maszynie i pozwala sprawdzić ich położenie przed pobraniem.
- `Undo` — cofa nadpisanie plików w `target_dir` (operacja `op-N` z wyniku).
