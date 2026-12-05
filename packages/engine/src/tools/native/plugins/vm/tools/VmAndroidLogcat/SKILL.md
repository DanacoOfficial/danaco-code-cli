---
name: vm-android-logcat
description: "Dziennik urządzenia Android z filtrem poziomu, pakietu i znaczników oraz skróconymi śladami stosu. Używaj, gdy pada „dlaczego aplikacja się wywala”, „pokaż logcat”, „jakie błędy zgłasza aplikacja”, „pokaż logi Fluttera”, „co się stało po uruchomieniu”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmAndroidLogcat
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmAndroidLogcat/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# VmAndroidLogcat — dziennik urządzenia Android

## Do czego służy

`VmAndroidLogcat` pobiera dziennik urządzenia puli `android` i zwraca go w zwięzłej postaci: domyślnie wiersze poziomu ostrzeżeń i wyższego, z co najmniej trzema kolejnymi identycznymi wierszami zwiniętymi do jednego z licznikiem `(×N)` i śladami stosu skróconymi. Z `package` zostają ramki stosu tego pakietu, a bez `package` pierwszych 5 ramek każdego śladu; pominięte ramki zastępuje wiersz `… N ramek pominiętych` na końcu śladu. Pusty dziennik daje wynik `brak wierszy dziennika`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| błędy i ostrzeżenia urządzenia albo aplikacji | `VmAndroidLogcat` |
| dziennik jednej aplikacji ze skróconym śladem stosu | `VmAndroidLogcat` z `package` |
| tylko wiersze od ostatniego uruchomienia aplikacji | `VmAndroidLogcat` z `since_start` |
| start aplikacji z dziennikiem w jednym wywołaniu | `VmAndroidRun` z `logcat_lines` |
| co widać na ekranie | `VmAndroidUi`, `VmAndroidScreenshot` |
| inne źródła diagnostyki urządzenia | `VmAndroidExec` (`dumpsys`, `getprop`) |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `package` | string | nie | Zawęża dziennik do pakietu i wyznacza ramki stosu, które zostają w wyniku. Domyślnie brak: dziennik całego urządzenia. |
| `lines` | integer | nie | Liczba wierszy pobieranych z urządzenia, od 1 do 100000. Domyślnie wartość klienta (500). |
| `filter` | string | nie | Znaczniki dziennika w zapisie `znacznik:poziom`, na przykład `flutter:V *:S`, do 500 znaków; zastępuje `level`. Domyślnie brak. |
| `level` | `V`, `D`, `I`, `W`, `E`, `F` | nie | Najniższy poziom wierszy: szczegółowy, diagnostyczny, informacyjny, ostrzeżenie, błąd, krytyczny. Pomijany, gdy podano `filter`. Domyślnie `W`. |
| `since_start` | boolean | nie | Zostawia wiersze od ostatniego udanego `VmAndroidRun` (albo `VmAndroidInstall` z `run`) w bieżącej sesji maszyny; wiersze bez znacznika czasu zostają. Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `android`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmAndroidInfo` w `$DANACO_SESSION/native/vm/guides/android.md`.

### Forma lokalna (`local`)

- `logcat -d -v threadtime -t <wiersze>` (bez `lines` 500, zakres 10–5000), proces pakietu z `pidof`, filtr znaczników; po wierszu `--- bufor awarii ---` bufor `crash` (200 wierszy). Teksty do 400000 i 50000 znaków.
- Limit operacji 300 s (`DANACO_CODE_CLI_TOOLS_VM_RUN_TIMEOUT_S`).
- Wymagania hosta Code CLI: `docker` albo `podman`, `/dev/kvm` z prawem odczytu i zapisu, co najmniej 4 wątki procesora, 4096 MB pamięci i 24 GB wolnego miejsca katalogu stanu; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"dziennik","pakiet","linie","filtr"}`; bez `lines` pole `linie` = 500 (`DANACO_CODE_CLI_VM_CLOUD_LOGCAT_LINES`); pole `awarie` odpowiedzi trafia po wierszu `--- bufor awarii ---`.
- Nieudane nawiązanie połączenia jest ponawiane najwyżej 2 razy co 1000 ms (`DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRIES`, `DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRY_DELAY_MS`).
- Adres chmury `android`: `DANACO_CODE_CLI_VM_CLOUD_ANDROID_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_ANDROID_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Błędy jednej aplikacji; ramki spoza pakietu zastąpione licznikiem (dziennik z testów programu):

```json
{"package": "pl.example.app", "level": "E", "lines": 200}
```

```text
11-19 15:00:03.000 E AndroidRuntime: FATAL EXCEPTION: main
11-19 15:00:03.000 E AndroidRuntime: java.lang.IllegalStateException: brak konfiguracji
11-19 15:00:03.000 E AndroidRuntime: 	at pl.example.app.Main.onCreate(Main.kt:27)
  … 2 ramek pominiętych
```

Znaczniki zamiast poziomu, tylko od ostatniego uruchomienia; bez `package` ślad stosu zostaje do 5 ramek:

```json
{"filter": "AndroidRuntime:E *:S", "since_start": true}
```

```text
11-19 15:00:03.000 E AndroidRuntime: FATAL EXCEPTION: main
11-19 15:00:03.000 E AndroidRuntime: java.lang.IllegalStateException: brak konfiguracji
11-19 15:00:03.000 E AndroidRuntime: 	at android.os.Handler.dispatch(Handler.java:1)
11-19 15:00:03.000 E AndroidRuntime: 	at pl.example.app.Main.onCreate(Main.kt:27)
11-19 15:00:03.000 E AndroidRuntime: 	at java.lang.Thread.run(Thread.java:2)
```

Powtórzone wiersze są zwijane z licznikiem:

```json
{"lines": 100}
```

```text
11-19 15:00:04.000 W Choreographer: Skipped 30 frames (×3)
11-19 15:00:05.000 E app: brak sieci
```

Brak wierszy na żądanym poziomie:

```json
{}
```

```text
brak wierszy dziennika
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "package": "pl.example.app", "level": "E", "lines": 200 }
```

```text
11-19 15:00:03.000 E AndroidRuntime: FATAL EXCEPTION: main
11-19 15:00:03.000 E AndroidRuntime: java.lang.IllegalStateException: brak konfiguracji
11-19 15:00:03.000 E AndroidRuntime: 	at pl.example.app.Main.onCreate(Main.kt:27)
  … 2 ramek pominiętych
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "package": "pl.example.app", "level": "E", "lines": 200 }
```

```text
forma local niedostępna dla puli android (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
- wirtualizacja KVM niedostępna: brak urządzenia /dev/kvm
forma cloud dostępna: wywołaj VmAndroidLogcat ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`), z dłuższego zachowywany jest koniec; pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Narzędzie wyłącznie czyta dziennik: nie czyści go i nie zmienia stanu urządzenia.
- `since_start` porównuje znaczniki czasu wierszy z czasem urządzenia zapisanym przy ostatnim uruchomieniu aplikacji, bez udziału zegara serwera; gdy urządzenie nie podało czasu, porównanie używa czasu serwera z chwili uruchomienia pomniejszonego o 1 s.
- Limit czasu odczytu to 300 s (`DANACO_CODE_CLI_TOOLS_VM_RUN_TIMEOUT_S`).
- Forma `local`: bez `lines` stos czyta 500 wierszy (`DANACO_CODE_CLI_VM_LOCAL_ANDROID_LOGCAT_LINES`, zakres 10–5000), a po wierszu `--- bufor awarii ---` dołącza bufor `crash` urządzenia.

## Pułapki i typowe błędy

- `brak wierszy dziennika` przy domyślnym poziomie `W` nie oznacza, że aplikacja nic nie zapisała: wiersze informacyjne i diagnostyczne wymagają `level: "I"` albo `"D"`.
- `filter` zastępuje `level` w całości i przyjmuje wyłącznie znaczniki dziennika (`znacznik:poziom`); wyrażenie regularne ani fragment tekstu nie zadziała. Bez końcowego `*:S` zostają wiersze pozostałych znaczników.
- `since_start` bez wcześniejszego `VmAndroidRun` w bieżącej sesji maszyny niczego nie zawęża: wynik obejmuje cały pobrany dziennik.
- `lines` ogranicza liczbę wierszy pobieranych z urządzenia przed filtrem `since_start` i skracaniem; przy gadatliwej aplikacji zwiększ `lines`, aby początek awarii nie wypadł.
- Bez `package` ślad stosu jest obcinany do 5 pierwszych ramek, które zwykle należą do systemu; ramki aplikacji pokaże wywołanie z `package`.
- `EXIT 1 …` z komunikatem klienta — brak sesji; sprawdź `VmAndroidStatus`.
- `ERR invalid_argument: level: dozwolone: V, D, I, W, E, F` — poziom podaje jedna wielka litera.
- `ERR pool_not_assigned: Pula android nie należy do przydziału maszyn tego profilu.` — pula poza przydziałem profilu.

## Narzędzia powiązane

- `VmAndroidRun` — uruchamia aplikację i wyznacza chwilę, od której liczy `since_start`.
- `VmAndroidInstall` — instaluje aplikację; z `run` także wyznacza chwilę startu.
- `VmAndroidUi` — podaje elementy ekranu; nie zastępuje dziennika.
- `VmAndroidExec` — wykonuje inne polecenia diagnostyczne urządzenia.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
