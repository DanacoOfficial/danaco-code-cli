---
name: vm-android-start
description: "Start sesji emulatora Android 15 (telefon albo tablet) z czystego wzorca, z kolejką, opcjonalną wysyłką katalogu i samoczynnym zatrzymaniem po bezczynności. Używaj, gdy pada „uruchom emulator”, „odpal Androida”, „przetestuj APK na tablecie”, „potrzebuję urządzenia z Androidem”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmAndroidStart
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmAndroidStart/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# VmAndroidStart — start sesji emulatora Android

## Do czego służy

`VmAndroidStart` uruchamia sesję emulatora Android 15 (telefon albo tablet) z czystego wzorca i zajmuje gniazdo puli `android` do zatrzymania. Przy zajętych gniazdach wywołanie stoi w kolejce, a wynik przychodzi dopiero z gotowością urządzenia: wiersz `gotowa: android/<sesja> po <czas>`, wiersz z gniazdem i katalogiem pracy oraz ostrzeżenia klienta. Jedno wywołanie może też wysłać katalog do `wejscie` i ustawić samoczynne zatrzymanie po bezczynności.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| uruchomienie nowej sesji | `VmAndroidStart` |
| start i wysyłka plików jednym wywołaniem | `VmAndroidStart` z `upload_dir` |
| sprawdzenie, czy sesja już działa i czy jest wolne gniazdo | `VmAndroidStatus` |
| odczyt skilla maszyny wymagany przed startem | `VmAndroidInfo` |
| dosłanie plików do działającej sesji | `VmAndroidUpload` |
| zakończenie sesji i zwolnienie gniazda | `VmAndroidStop` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `upload_dir` | string | nie | Katalog na serwerze wysyłany do `wejscie` od razu po starcie, tak jak `VmAndroidUpload`; wynik dostaje wiersz wysyłki. Domyślnie brak. |
| `ttl_min` | integer | nie | Minuty bezczynności (bez operacji innych niż `VmAndroidInfo` i `VmAndroidStatus`), po których sesja zatrzymuje się sama. Schemat przyjmuje od 1 do 1440, limit Operatora to 240 (`DANACO_CODE_CLI_TOOLS_VM_MAX_TTL_MIN`). Domyślnie brak: bez samoczynnego zatrzymania po stronie narzędzia, a przy sesji, która już działała, obowiązuje limit (z `get_on_stop` i `target_dir`) z poprzedniego startu. |
| `get_on_stop` | array<string> | nie | Ścieżki w maszynie pobierane do `target_dir` przed samoczynnym zatrzymaniem, do 100 pozycji; wymaga `ttl_min` i `target_dir`. Domyślnie brak. |
| `target_dir` | string | nie | Katalog docelowy na serwerze dla `get_on_stop`. Domyślnie brak. |
| `profile` | `phone`, `tablet` | nie | Rodzaj urządzenia. Domyślnie `phone`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

## Formy pracy

- `ERR form_conflict` — ta `vm_session` działa w drugiej formie; zatrzymaj ją w formie z komunikatu albo podaj inną `vm_session`.

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `android`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmAndroidInfo` w `$DANACO_SESSION/native/vm/guides/android.md`.

### Forma lokalna (`local`)

- Pierwszy start buduje obraz `DANACO_CODE_CLI_VM_LOCAL_ANDROID_IMAGE` (Android SDK, emulator, bundletool; wymaga sieci, do 3600 s) i wzorzec AVD (Android 15, API 35). Sesja zajmuje gniazdo albo czeka w kolejce plików do 21600 s (`DANACO_CODE_CLI_TOOLS_VM_START_QUEUE_S`); emulator 4 vCPU i 4096 MB, ekran `phone` `1080x2400@420` albo `tablet` `1600x2560@320`; gotowość po starcie systemu (do 240 s), pulpicie, `adb root` i próbie sieci; brak sieci nie przerywa startu.
- Ponowny start działającej sesji zwraca `juz_trwala` bez ponownego startu; start trwający w innym wywołaniu jest przeczekiwany.
- Nieudany albo przerwany start usuwa kontener i pliki sesji; wpis rejestru sesji powstaje wyłącznie po udanym starcie. Wymagania hosta Code CLI: `docker` albo `podman`, `/dev/kvm` z prawem odczytu i zapisu, co najmniej 4 wątki procesora, 4096 MB pamięci i 24 GB wolnego miejsca katalogu stanu; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"start","tryb":"praca","czekaj_s":21600,"profil":"telefon"}`; chmura stawia maszynę z czystego wzorca albo kolejkuje start, a komunikaty kolejki i rozruchu z ramek `postep` trafiają do zdarzeń stanu. Limit operacji 21600 s + 300 s.
- Profil `phone` jest wysyłany jako `telefon`, `tablet` jako `tablet`.
- Żądanie zmienia maszynę, więc nie jest ponawiane; brak połączenia daje kod 69 i treść `chmura <środowisko> nieosiągalna (<adres>): <powód>`. Odmowa chmury (ramka `koniec` z `ok: false`) daje kod 1 (`DANACO_CODE_CLI_VM_CLOUD_FAILURE_CODE`) z treścią pola `blad`.
- Adres chmury `android`: `DANACO_CODE_CLI_VM_CLOUD_ANDROID_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_ANDROID_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Tablet z wysyłką katalogu i samoczynnym zatrzymaniem po 30 minutach bezczynności (odpowiedź klienta z testów programu):

```json
{"profile": "tablet", "ttl_min": 30, "upload_dir": "/work/projekt/build"}
```

```text
gotowa: android/abcd1234 po 1.2 s, samoczynne zatrzymanie po 30 min bezczynności
gniazdo 1, katalog pracy wejscie
wysłano 1 plików (12 B) w 1.2 s; wykaz: $DANACO_SESSION/native/vm/uploads/work-7.txt
```

Start przed odczytem skilla maszyny:

```json
{"profile": "tablet"}
```

```text
ERR skill_required: Skill maszyny android-emulator nie został odczytany … Najpierw wywołaj VmAndroidInfo.
```

Limit Operatora dla `ttl_min`:

```json
{"ttl_min": 500}
```

```text
ERR invalid_argument: Pole ttl_min może wynosić najwyżej 240 (limit Operatora).
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "profile": "tablet", "ttl_min": 30, "upload_dir": "/work/projekt/build" }
```

```text
gotowa: android/abcd1234 po 1.2 s, samoczynne zatrzymanie po 30 min bezczynności
gniazdo 1, katalog pracy wejscie
wysłano 1 plików (12 B) w 1.2 s; wykaz: $DANACO_SESSION/native/vm/uploads/work-7.txt
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "profile": "tablet", "ttl_min": 30, "upload_dir": "/work/projekt/build" }
```

```text
forma local niedostępna dla puli android (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
- wirtualizacja KVM niedostępna: brak urządzenia /dev/kvm
forma cloud dostępna: wywołaj VmAndroidStart ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` w chwili gotowości maszyny. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Oczekiwanie na gniazdo trwa do 21600 s, a rozruch do 300 s (`DANACO_CODE_CLI_TOOLS_VM_START_QUEUE_S`, `DANACO_CODE_CLI_TOOLS_VM_START_TIMEOUT_S`); etapy kolejki i rozruchu trafiają do zdarzeń stanu zadania. W tym czasie wykonuj inną pracę.
- Sesja startuje z czystego wzorca; po zatrzymaniu maszyna i jej dane znikają.
- `ttl_min` ustawia na zegarze Code CLI zatrzymanie po bezczynności: każda operacja poza `VmAndroidInfo` i `VmAndroidStatus` przesuwa termin, a wynik zatrzymania (z pobraniem `get_on_stop`) przychodzi osobnym zdarzeniem.
- Jedna sesja Code CLI może mieć najwyżej 4 sesje maszyn naraz (`DANACO_CODE_CLI_TOOLS_VM_MAX_SESSIONS`).
- Forma `local`: pierwszy start na hoście buduje obraz i wzorzec AVD (raz, kilkanaście minut).

## Pułapki i typowe błędy

- `ERR skill_required: Skill maszyny android-emulator nie został odczytany …` — najpierw `VmAndroidInfo`.
- Rozdzielczość ekranu zależy od `profile`; współrzędne dla `VmAndroidInput` bierz ze zrzutu albo z `VmAndroidUi` tej sesji.
- `ERR invalid_argument: Pole ttl_min może wynosić najwyżej 240 (limit Operatora).` — schemat dopuszcza 1440, limit Operatora jest niższy.
- `ERR invalid_argument: Pole get_on_stop wymaga pól ttl_min i target_dir.` — podaj wszystkie trzy pola.
- `ERR session_limit: Limit Operatora: najwyżej 4 sesji maszyn naraz; działają: ….` — zatrzymaj zbędną sesję.
- `EXIT 1 …` z komunikatem klienta — start odrzucony przez usługę maszyn; sesja nie powstała.
- Dopisek `sesja już działała — bez ponownego startu z wzorca` oznacza, że maszyna nie została odtworzona: pliki i stan z wcześniejszej pracy zostają. Bez nowego `ttl_min` obowiązuje dotychczasowy limit bezczynności, co wiersz gotowości oznacza dopiskiem `(limit z poprzedniego startu)`.
- `target_dir` jest sprawdzany dopiero przy samoczynnym zatrzymaniu; gdy pobranie się nie uda (także przez konflikt z istniejącym plikiem o innej treści), maszyna działa dalej i zajmuje gniazdo.
- Błąd wysyłki `upload_dir` oznacza wynik jako błąd, choć sesja już działa (wynik ma wiersz `gotowa`); ponów samą wysyłkę przez `VmAndroidUpload`. Brak katalogu jest błędem przed startem.

## Narzędzia powiązane

- `VmAndroidInfo` — odczyt skilla maszyny wymagany przed startem.
- `VmAndroidStatus` — pokazuje, czy sesja już działa i ile jest wolnych gniazd.
- `VmAndroidUpload` — dosyła pliki do działającej sesji; `upload_dir` robi to samo przy starcie.
- `VmAndroidStop` — kończy sesję i zwalnia gniazdo.
- `VmAndroidExec` — wykonuje polecenia w uruchomionej maszynie.
- `VmAndroidInstall` — instaluje aplikację z plików wysłanych do sesji.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
