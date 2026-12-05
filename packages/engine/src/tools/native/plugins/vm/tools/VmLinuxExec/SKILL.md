---
name: vm-linux-exec
description: "Wykonanie polecenia bash albo serii poleceń w działającej maszynie Linux (Debian 13) z wierszem stanu, kodem wyjścia i końcem wyjścia. Używaj, gdy pada „uruchom to na maszynie Linux”, „zbuduj na Linux”, „zainstaluj w maszynie”, „puść testy w czystym systemie”, „sprawdź, czy działa na Debian 13”, po uruchomieniu sesji narzędziem VmLinuxStart."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmLinuxExec
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmLinuxExec/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# VmLinuxExec — polecenia bash w maszynie Linux

## Do czego służy

`VmLinuxExec` wykonuje w maszynie `linux` (Debian 13) jedno polecenie bash albo serię do 20 poleceń, w katalogu pracy `/users/danaco/praca`. Wynik to wiersz stanu `OK 0 <czas>`, `EXIT <kod> <czas>` albo `TIMEOUT 124 <czas>` i wyjście polecenia: najpierw standardowe, potem błędów. W serii każde polecenie ma własny blok z etykietą `[n/N]`, a pierwszy błąd przerywa serię.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| budowa, instalacja, test albo diagnoza w maszynie Linux | `VmLinuxExec` |
| kilka kroków po kolei z przerwaniem po błędzie | `VmLinuxExec` z `commands` |
| polecenie na serwerze, bez maszyny | `Bash` |
| wysłanie plików do maszyny | `VmLinuxUpload` |
| pobranie wyników z maszyny | `VmLinuxGet` |
| uruchomienie maszyny przed pierwszym poleceniem | `VmLinuxStart` |
| odczyt skilla maszyny wymagany przed pierwszym poleceniem | `VmLinuxInfo` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: 1–100 znaków spośród liter, cyfr, `.`, `_`, `@`, `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI, więc wywołania bez tego pola trafiają do tej samej maszyny. |
| `command` | string | nie | Jedno polecenie bash (do 20 000 znaków) wykonywane w katalogu pracy `/users/danaco/praca`; wyklucza `commands`. Domyślnie brak. |
| `commands` | array<string> | nie | Od 1 do 20 poleceń wykonywanych kolejno, każde osobnym uruchomieniem; pierwszy błąd przerywa serię; wyklucza `command`. Domyślnie brak. |
| `timeout_s` | integer | nie | Limit czasu jednego polecenia w sekundach, 1–7200. Domyślnie 1800. |
| `cwd` | string | nie | Katalog polecenia względem katalogu pracy maszyny, bez `..` i bez ścieżki bezwzględnej; ustawiany przez `cd --` przed każdym poleceniem. Domyślnie katalog pracy. |
| `env` | object | nie | Zmienne środowiska `{nazwa: wartość}`; nazwa z liter, cyfr i `_`, nie od cyfry, wartość tekstowa. Domyślnie brak. |
| `stdin` | string | nie | Tekst przekazany na standardowe wejście każdego polecenia, do 1 000 000 znaków; nie może zawierać wiersza `DANACO_STDIN_END`. Domyślnie brak. |
| `output` | `auto`, `head`, `tail`, `stderr`, `errors`, `none` | nie | Część wyjścia w wyniku: `auto` i `tail` zachowują koniec, `head` początek, `stderr` sam strumień błędów, `errors` wiersze zawierające `error`, `błąd`, `blad`, `fail`, `exception`, `traceback`, `fatal` albo `denied`, `none` sam wiersz stanu. Domyślnie `auto`. |
| `output_filter` | string | nie | Wyrażenie regularne (do 500 znaków); wynik zawiera tylko pasujące wiersze. Pomijane przy `output: "errors"`. Domyślnie brak. |
| `quiet_on_success` | boolean | nie | Przy kodzie wyjścia 0 zwraca sam wiersz stanu. Domyślnie `false`. |
| `progress_regex` | string | nie | Wyrażenie regularne z grupą 1 liczbową (do 200 znaków); trafienie w wierszu wyjścia standardowego (nie błędów) daje wpis `postęp N%` w zdarzeniach stanu. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście (od 0); pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Wymagane jest dokładnie jedno z pól `command` i `commands`. Pola `cwd`, `env`, `stdin`, `timeout_s` i ustawienia wyjścia dotyczą każdego polecenia serii.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `linux`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmLinuxInfo` w `$DANACO_SESSION/native/vm/guides/linux.md`.

### Forma lokalna (`local`)

- Polecenie: `bash -lc` przez SSH w `/users/danaco/praca`, `setsid` i `timeout -s KILL` (limit polecenia plus 5 s); po limicie cała grupa procesów polecenia dostaje `KILL`, wynik `TIMEOUT 124`. Polecenie ma od 1 do 64000 znaków (`DANACO_CODE_CLI_VM_LOCAL_LINUX_COMMAND_MAX_CHARS`).
- Wyjście jest zbierane z procesu SSH albo środowiska kontenerów; limit operacji to `timeout_s` plus 60 s (`DANACO_CODE_CLI_TOOLS_VM_CLIENT_MARGIN_S`).
- Sesja, której gniazdo zwolnił stan albo start po utracie kontenera, daje błąd `maszyna sesji <vm_session> nie działa (<powód>), gniazdo zwolnione — zakończ sesję (Stop) albo zacznij od nowa (Start)`.
- Wymagania hosta Code CLI: `docker` albo `podman`, `/dev/kvm` z prawem odczytu i zapisu, co najmniej 2 wątki procesora, 2048 MB pamięci, 20 GB wolnego miejsca katalogu stanu, programy `ssh` i `ssh-keygen`; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"polecenie","polecenie":…,"czas_s":<timeout_s>}`; wyjście przychodzi ramkami `wyjscie`, kod z `wynik.kod`, a `wynik.przerwanie` = `przekroczony czas` daje `TIMEOUT 124`.
- Wynik zachowuje ostatnie 2000000 znaków wyjścia (`DANACO_CODE_CLI_TOOLS_VM_CAPTURE_CHARS`). Żądanie zmienia maszynę, więc nie jest ponawiane; brak połączenia daje kod 69 i treść `chmura <środowisko> nieosiągalna (<adres>): <powód>`.
- Adres chmury `linux`: `DANACO_CODE_CLI_VM_CLOUD_LINUX_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_LINUX_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Jedno polecenie; wyjście błędów stoi po wyjściu standardowym:

```json
{ "command": "bun install" }
```

```text
OK 0 3.1 s
ok
uwaga: brak pliku blokady
```

Seria przerwana na drugim poleceniu:

```json
{ "commands": ["bun install", "bun test", "bun run build"], "cwd": "src" }
```

```text
[1/3] OK 0 3.1 s
ok
uwaga: brak pliku blokady
[2/3] EXIT 1 4.2 s
FAIL src/main.test.ts
1 fail
pominięto 1 kolejnych poleceń
```

Polecenie czekające jest odrzucane przed uruchomieniem:

```json
{ "command": "sleep 60" }
```

```text
ERR waiting_command: Polecenie czekające (sleep) jest odrzucane. Wynik każdego zadania w tle jest doręczany samoczynnie; nie odpytuj i nie wstrzymuj pracy.
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "command": "bun install" }
```

```text
OK 0 3.1 s
ok
uwaga: brak pliku blokady
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "command": "bun install" }
```

```text
forma local niedostępna dla puli linux (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
- wirtualizacja KVM niedostępna: brak urządzenia /dev/kvm
forma cloud dostępna: wywołaj VmLinuxExec ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca od razu, a wynik przychodzi zdarzeniem `result`; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wynik przychodzi po zakończeniu polecenia albo serii; długie polecenie nie blokuje pracy, a jego postęp podaje `progress_regex`.
- Wymagana jest działająca sesja (`VmLinuxStart`) i odczyt skilla maszyny (`VmLinuxInfo`).
- Polecenia czekające są odrzucane przed uruchomieniem: `sleep`, `wait`, `watch`, `tail -f`, `read -t`, `inotifywait` oraz pętle odpytujące.
- Narzędzie nie ma podglądu ani cofania: skutków polecenia w maszynie nie przywraca `Undo`. Maszyna jest odizolowana i znika po `VmLinuxStop`.
- Każde wykonane polecenie przesuwa termin samoczynnego zatrzymania sesji uruchomionej z `ttl_min`.
- Forma `local`: polecenie działa przez SSH z kluczem hosta Code CLI; po `timeout_s` cała grupa procesów polecenia w maszynie dostaje `KILL`, a wynik ma stan `TIMEOUT`.

## Pułapki i typowe błędy

- `ERR skill_required: Skill maszyny maszyna-linux nie został odczytany … Najpierw wywołaj VmLinuxInfo.` — wykonaj `VmLinuxInfo` i ponów.
- `ERR waiting_command: Polecenie czekające (…) jest odrzucane.` — usuń czekanie; wynik przyjdzie sam.
- `ERR invalid_argument: Podaj dokładnie jedno z pól: command albo commands.` — podano oba pola albo żadne.
- `ERR invalid_argument: Pole cwd musi być ścieżką względną wobec katalogu pracy maszyny, bez „..”.`
- `ERR invalid_argument: timeout_s: najwyżej 7200` — dłuższą pracę podziel na etapy.
- `TIMEOUT 124 <czas>` — polecenie przekroczyło `timeout_s`; wynik jest oznaczony jako błąd.
- Polecenia serii i kolejne wywołania nie dzielą stanu: zmiana katalogu ani zmienna ustawiona w jednym poleceniu nie obowiązuje w następnym. Użyj `cwd` i `env` albo połącz kroki w jednym poleceniu.
- Polecenia wykonuje bash w maszynie, a nie na serwerze: ścieżki serwera nie istnieją w maszynie, pliki trzeba najpierw wysłać.
- `output: "errors"` przy braku pasujących wierszy zwraca sam wiersz stanu; pełne wyjście nie jest wtedy zapisywane, więc ponów bez tego trybu.

## Narzędzia powiązane

- `VmLinuxInfo` — odczyt skilla maszyny wymagany przed pierwszym poleceniem; podaje limit czasu polecenia w puli.
- `VmLinuxUpload` — wysyła katalog z serwera do katalogu pracy, w którym działają polecenia.
- `VmLinuxGet` — pobiera pliki wytworzone przez polecenia.
- `VmLinuxStart` — uruchamia sesję, w której działają polecenia.
- `Bash` — wykonuje polecenia na serwerze; `VmLinuxExec` wykonuje je w odizolowanej maszynie.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
