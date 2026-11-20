---
name: vm-android-get
description: "Pobranie plików z urządzenia Android do katalogu na serwerze, z alarmem przed nadpisaniem pliku o innej treści. Używaj, gdy pada „pobierz wyniki z emulatora”, „ściągnij pliki z maszyny”, „zapisz efekt pracy w projekcie”, „zabierz raport przed zatrzymaniem”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmAndroidGet
  plugin: vm
  version: "1.1.0"
---

# VmAndroidGet — pobranie plików z maszyny

## Do czego służy

`VmAndroidGet` pobiera wskazane pliki i katalogi z maszyny puli `android` do katalogu serwera `target_dir`. Pliki trafiają najpierw do katalogu sesji i są porównywane z celem: nowe są zapisywane, identyczne pomijane, a istniejący plik o innej treści wstrzymuje cały zapis alarmem. Wynik to wiersz `pobrano N plików (rozmiar) do <katalog>` z dopiskami i po jednym wierszu `ścieżka rozmiar skrót` na zapisany plik; ścieżka pliku to ścieżka urządzenia bez początkowego `/`, odtworzona pod `target_dir`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| pobranie wyników pracy z maszyny na serwer | `VmAndroidGet` |
| pobranie tylko plików zmienionych od poprzedniego pobrania | `VmAndroidGet` z `newer_only` |
| pobranie i zatrzymanie sesji jednym wywołaniem | `VmAndroidStop` z `plan_id`, `get_paths`, `target_dir` |
| wysłanie plików do maszyny | `VmAndroidUpload` |
| cofnięcie nadpisania pliku na serwerze | `Undo` |
| zrzut ekranu urządzenia | `VmAndroidScreenshot` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `paths` | array<string> | tak | Ścieżki plików i katalogów w urządzeniu, od 1 do 100 pozycji, każda do 300 znaków, gwiazdka dozwolona. Według skilla maszyny klient pobiera z `/sdcard/`, `/storage/emulated/0/` i `/data/local/tmp/` i odtwarza ścieżkę urządzenia pod `target_dir`. |
| `target_dir` | string | tak | Katalog docelowy na serwerze; ścieżka przechodzi kontrolę zapisu. Brakujące katalogi powstają. |
| `replace` | boolean | nie | Pozwala nadpisać pliki o innej treści; poprzednia treść trafia do migawki sesji (`op-N`). Domyślnie `false`. |
| `newer_only` | boolean | nie | Pomija pliki niezmienione od poprzedniego pobrania w bieżącej sesji maszyny. Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Dopiski wiersza wyniku: `nadpisano K (op-N)`, `identyczne K`, `bez zmian od poprzedniego pobrania K`, `chronione pominięte K`, `pominięte przez maszynę: …`.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `android`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmAndroidInfo` w `$DANACO_SESSION/native/vm/guides/android.md`.

### Forma lokalna (`local`)

- Pobranie: ścieżki w `/sdcard/`, `/storage/emulated/0/` albo `/data/local/tmp/` (ścieżka względna liczy się od `/sdcard/`), wzorce przez `ls -d` do 200 trafień, `adb pull` do `wymiana/wyjscie`, potem archiwum na host ze ścieżką urządzenia (`sdcard/Download/raport.txt`).
- Najwyżej 50 ścieżek (`DANACO_VM_LOCAL_DOWNLOAD_MAX_PATHS`), wyniki do 2048 MB (`DANACO_VM_LOCAL_RESULTS_MAX_MB`) i 20000 plików. Limit operacji 1800 s.
- Wymagania hosta Code CLI: `docker` albo `podman`, `/dev/kvm` z prawem odczytu i zapisu, co najmniej 4 wątki procesora, 4096 MB pamięci i 24 GB wolnego miejsca katalogu stanu; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"pobierz","sciezki":[…]}`; archiwum przychodzi ramką `dane` i jest rozpakowywane w katalogu sesji przed porównaniem z `target_dir`.
- Limity: 4096 MB (`DANACO_VM_CLOUD_DOWNLOAD_MAX_MB`) i 200000 plików. Nieudane nawiązanie połączenia jest ponawiane najwyżej 2 razy co 1000 ms (`DANACO_VM_CLOUD_CONNECT_RETRIES`, `DANACO_VM_CLOUD_CONNECT_RETRY_DELAY_MS`).
- Adres chmury `android`: `DANACO_VM_CLOUD_ANDROID_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_VM_CLOUD_ANDROID_TOKEN_FILE` albo `DANACO_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Pobranie katalogu wyników (odpowiedź zaślepki klienta na rejestrze narzędzi):

```json
{"paths": ["/sdcard/Download/wynik"], "target_dir": "/srv/projekt/odbior"}
```

```text
pobrano 2 plików (18 B) do /srv/projekt/odbior
sdcard/Download/wynik/log.txt 15 B e8e5a66e15b7
sdcard/Download/wynik/raport.txt 3 B 2d27fbdf4e8c
```

Ten sam cel po zmianie pliku w urządzeniu: alarm i brak zapisu:

```json
{"paths": ["/sdcard/Download/wynik"], "target_dir": "/srv/projekt/odbior"}
```

```text
!!! ALARM: pobranie nadpisałoby 1 plików o innej treści w /srv/projekt/odbior; zapis wstrzymany, nic nie zmieniono.
- sdcard/Download/wynik/raport.txt (9 B)
Kontynuacja: to samo wywołanie z replace=true (poprzednia treść trafi do migawki sesji; cofnięcie narzędziem Undo).
```

Ponowienie z nadpisaniem:

```json
{"paths": ["/sdcard/Download/wynik"], "target_dir": "/srv/projekt/odbior", "replace": true}
```

```text
pobrano 1 plików (9 B) do /srv/projekt/odbior; nadpisano 1 (op-1), identyczne 1
sdcard/Download/wynik/raport.txt 9 B fb7db1891f01
```

Tylko pliki zmienione od poprzedniego pobrania:

```json
{"paths": ["/sdcard/Download/wynik"], "target_dir": "/srv/projekt/odbior", "newer_only": true}
```

```text
pobrano 0 plików (0 B) do /srv/projekt/odbior; bez zmian od poprzedniego pobrania 2
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "paths": ["/sdcard/Download/wynik"], "target_dir": "/srv/projekt/odbior" }
```

```text
pobrano 2 plików (18 B) do /srv/projekt/odbior
sdcard/Download/wynik/log.txt 15 B e8e5a66e15b7
sdcard/Download/wynik/raport.txt 3 B 2d27fbdf4e8c
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "paths": ["/sdcard/Download/wynik"], "target_dir": "/srv/projekt/odbior" }
```

```text
forma local niedostępna dla puli android (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
- wirtualizacja KVM niedostępna: brak urządzenia /dev/kvm
forma cloud dostępna: wywołaj VmAndroidGet ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Zapis na serwerze jest chroniony: istniejący plik o innej treści wstrzymuje cały zapis alarmem `!!! ALARM` z wykazem plików, a nic nie zostaje zmienione.
- To samo wywołanie z `replace: true` nadpisuje pliki jedną transakcją z migawką `op-N`; poprzednią treść przywraca `Undo`. Pliki nowe są zapisywane bez migawki.
- Pliki chronione w `target_dir` nie są zapisywane (`chronione pominięte K`).
- Limit czasu pobrania to 1800 s (`DANACO_TOOLS_VM_TRANSFER_TIMEOUT_S`); limit rozmiaru wyników podaje `VmAndroidInfo`.
- Forma `local` (tak samo jak forma `cloud`): dozwolone są ścieżki w `/sdcard/`, `/storage/emulated/0/` i `/data/local/tmp/` (`DANACO_VM_LOCAL_ANDROID_DOWNLOAD_PREFIXES`), ścieżka względna liczy się od `/sdcard/`, wzorce rozwija `ls -d`; pliki trafiają do `target_dir` ze ścieżką urządzenia, np. `sdcard/Download/raport.txt`.

## Pułapki i typowe błędy

- `!!! ALARM: pobranie nadpisałoby N plików o innej treści …` — wynik jest błędem i żaden plik, także nowy, nie został zapisany; porównaj treść i ponów z `replace: true` albo podaj inny `target_dir`.
- `EXIT 1 …` z komunikatem klienta — brak sesji albo brak wskazanego pliku w maszynie; nic nie zapisano.
- Wzorzec bez trafień nie jest błędem: gdy klient kończy pobranie bez plików, wynik brzmi `pobrano 0 plików (0 B) do <katalog>`; sprawdź ścieżki przez `VmAndroidExec`.
- `ERR protected_path: Ścieżka chroniona: dostęp odrzucony przez politykę.` — `target_dir` w obszarze chronionym.
- `ERR invalid_argument: Pole paths: wartość nie może zaczynać się od „-”.` — ścieżka nie może wyglądać jak opcja.
- Po `VmAndroidStop` pobranie jest niemożliwe: dane maszyny już nie istnieją.
- `newer_only` porównuje z poprzednim pobraniem w bieżącej sesji maszyny, nie z zawartością `target_dir`: plik usunięty z serwera po pobraniu nie wróci, dopóki nie zmieni się w maszynie.
- W puli `android` `paths` to ścieżki urządzenia (na przykład `/sdcard/Download/raport.txt`), a nie ścieżki względne jak w pozostałych pulach; katalog `wejscie` służy do wysyłki.

## Narzędzia powiązane

- `VmAndroidUpload` — wysyła pliki w przeciwnym kierunku, z serwera do maszyny.
- `VmAndroidStop` — pole `get_paths` pobiera pliki tuż przed zatrzymaniem sesji.
- `Undo` — przywraca treść plików nadpisanych przez pobranie z `replace: true`.
- `VmAndroidExec` — sprawdza w maszynie, jakie pliki istnieją, zanim zostaną pobrane.
- `VmAndroidScreenshot` — zapisuje zrzut ekranu bez pobierania plików z urządzenia.
