---
name: vm-android-start
description: "Start sesji emulatora Android 15 (telefon albo tablet) z czystego wzorca, z kolejką, opcjonalną wysyłką katalogu i samoczynnym zatrzymaniem po bezczynności. Używaj, gdy pada „uruchom emulator”, „odpal Androida”, „przetestuj APK na tablecie”, „potrzebuję urządzenia z Androidem”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmAndroidStart
  plugin: vm
  version: "1.1.0"
---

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
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `upload_dir` | string | nie | Katalog na serwerze wysyłany do `wejscie` od razu po starcie, tak jak `VmAndroidUpload`; wynik dostaje wiersz wysyłki. Domyślnie brak. |
| `ttl_min` | integer | nie | Minuty bezczynności (bez operacji innych niż `VmAndroidInfo` i `VmAndroidStatus`), po których sesja zatrzymuje się sama. Schemat przyjmuje od 1 do 1440, limit Operatora to 240 (`DANACO_TOOLS_VM_MAX_TTL_MIN`). Domyślnie brak: bez samoczynnego zatrzymania po stronie narzędzia, a przy sesji, która już działała, obowiązuje limit (z `get_on_stop` i `target_dir`) z poprzedniego startu. |
| `get_on_stop` | array<string> | nie | Ścieżki w maszynie pobierane do `target_dir` przed samoczynnym zatrzymaniem, do 100 pozycji; wymaga `ttl_min` i `target_dir`. Domyślnie brak. |
| `target_dir` | string | nie | Katalog docelowy na serwerze dla `get_on_stop`. Domyślnie brak. |
| `profile` | `phone`, `tablet` | nie | Rodzaj urządzenia. Domyślnie `phone`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

## Przykłady

Tablet z wysyłką katalogu i samoczynnym zatrzymaniem po 30 minutach bezczynności (odpowiedź klienta z testów programu):

```json
{"profile": "tablet", "ttl_min": 30, "upload_dir": "/srv/projekt/build"}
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
ERR skill_required: Skill maszyny android-emulator nie został odczytany w tej sesji. Najpierw wywołaj VmAndroidInfo.
```

Limit Operatora dla `ttl_min`:

```json
{"ttl_min": 500}
```

```text
ERR invalid_argument: Pole ttl_min może wynosić najwyżej 240 (limit Operatora).
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` w chwili gotowości maszyny. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Oczekiwanie na gniazdo trwa do 21600 s, a rozruch do 300 s (`DANACO_TOOLS_VM_START_QUEUE_S`, `DANACO_TOOLS_VM_START_TIMEOUT_S`); etapy kolejki i rozruchu trafiają do zdarzeń stanu zadania. W tym czasie wykonuj inną pracę.
- Sesja startuje z czystego wzorca; po zatrzymaniu maszyna i jej dane znikają.
- `ttl_min` ustawia na zegarze Code CLI zatrzymanie po bezczynności: każda operacja poza `VmAndroidInfo` i `VmAndroidStatus` przesuwa termin, a wynik zatrzymania (z pobraniem `get_on_stop`) przychodzi osobnym zdarzeniem.
- Jedna sesja Code CLI może mieć najwyżej 4 sesje maszyn naraz (`DANACO_TOOLS_VM_MAX_SESSIONS`).

## Pułapki i typowe błędy

- `ERR skill_required: Skill maszyny android-emulator nie został odczytany w tej sesji.` — najpierw `VmAndroidInfo`.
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
