---
name: vm-linux-start
description: "Uruchomienie sesji maszyny Linux (Debian 13) z czystego wzorca, z opcjonalną wysyłką katalogu i samoczynnym zatrzymaniem po bezczynności. Używaj, gdy pada „uruchom maszynę Linux”, „postaw czysty system Linux”, „sprawdź to na Linux”, „zbuduj to w odizolowanym systemie”, oraz gdy zadanie wymaga systemu Debian 13, którego nie zastąpi polecenie na serwerze."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmLinuxStart
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmLinuxStart/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# VmLinuxStart — uruchomienie sesji maszyny Linux

## Do czego służy

`VmLinuxStart` uruchamia sesję maszyny `linux` (Debian 13) z czystego wzorca i zajmuje gniazdo puli do wywołania `VmLinuxStop`. Przy zajętych gniazdach żądanie stoi w kolejce, a wynik przychodzi dopiero po rozruchu. Wynik to wiersz `gotowa: linux/<sesja> po <czas>`, wiersz z gniazdem i katalogiem pracy (`/users/danaco/praca`), ostrzeżenia klienta maszyn oraz, przy `upload_dir`, wiersz wysyłki.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| czysty system Debian 13 do budowy, instalacji albo testu | `VmLinuxStart` |
| start i wysyłka katalogu projektu jednym wywołaniem | `VmLinuxStart` z `upload_dir` |
| sprawdzenie, czy sesja już działa albo czy jest wolne gniazdo | `VmLinuxStatus` |
| odczyt skilla maszyny wymagany przed startem | `VmLinuxInfo` |
| dosłanie plików do działającej maszyny | `VmLinuxUpload` |
| polecenie w maszynie | `VmLinuxExec` |
| polecenie na serwerze, bez maszyny | `Bash` |
| zakończenie sesji | `VmLinuxStop` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: 1–100 znaków spośród liter, cyfr, `.`, `_`, `@`, `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI, więc wywołania bez tego pola trafiają do tej samej maszyny. |
| `upload_dir` | string | nie | Katalog na serwerze (do 4096 znaków) wysyłany do katalogu pracy maszyny od razu po starcie. Domyślnie brak. |
| `ttl_min` | integer | nie | Minuty bezczynności, po których sesja jest zatrzymywana samoczynnie; schemat przyjmuje 1–1440, limit Operatora wynosi domyślnie 240. Bezczynność przerywa każda operacja na maszynie poza odczytem opisu i stanu. Domyślnie brak: bez samoczynnego zatrzymania. |
| `get_on_stop` | array<string> | nie | Do 100 ścieżek względem katalogu pracy maszyny pobieranych do `target_dir` przed samoczynnym zatrzymaniem; wymaga `ttl_min` i `target_dir`. Domyślnie brak. |
| `target_dir` | string | nie | Katalog docelowy na serwerze dla `get_on_stop`. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście (od 0); pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Zależności: `get_on_stop` bez `ttl_min` albo bez `target_dir` jest odrzucane. Ponowne wywołanie dla sesji już działającej nie uruchamia maszyny od nowa (wiersz `sesja już działała — bez ponownego startu z wzorca`), a bez `ttl_min` zachowuje dotychczasowy limit bezczynności razem z `get_on_stop` i `target_dir` (dopisek `limit z poprzedniego startu`); wywołanie z `ttl_min` zapisuje nowe wartości wszystkich trzech pól.

## Formy pracy

- `ERR form_conflict` — ta `vm_session` działa w drugiej formie; zatrzymaj ją w formie z komunikatu albo podaj inną `vm_session`.

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `linux`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmLinuxInfo` w `$DANACO_SESSION/native/vm/guides/linux.md`.

### Forma lokalna (`local`)

- Pierwszy start (i start po zmianie klucza SSH hosta) buduje wzorzec: plik sum i obraz Debiana 13 spod `https://cloud.debian.org/images/cloud/trixie/latest/` po zgodzie kontroli uprawnień, cloud-init z pakietami, do 1800 s; minuty budowy trafiają do zdarzeń stanu. Sesja: warstwa qcow2 nad wzorcem, kontener z QEMU/KVM, gotowość po odpowiedzi SSH do 180 s; przydział 75 % wątków (2–16 vCPU) i 50 % pamięci (2048–16384 MB).
- Brak wolnego gniazda daje od razu błąd `brak wolnego gniazda puli linux na tym hoście (zajęte N/N: <sesje>)`; forma lokalna tego środowiska nie ma kolejki. Ponowny start działającej sesji zwraca `juz_trwala` bez ponownego startu.
- Gniazdo gotowej sesji, której kontener przestał działać, a katalog sesji został, start zwalnia przed wyborem gniazda (stan kontenera z `<program> inspect`) i dopisuje wiersz `gniazdo <n> zwolnione: maszyna sesji <vm_session> nie działa (<powód>); katalog sesji zostaje do Stop albo ponownego Start tej sesji`; start sesji utraconej usuwa jej kontener i katalog i zaczyna od wzorca.
- Nieudany albo przerwany start usuwa kontener i pliki sesji; wpis rejestru sesji powstaje wyłącznie po udanym starcie. Wymagania hosta Code CLI: `docker` albo `podman`, `/dev/kvm` z prawem odczytu i zapisu, co najmniej 2 wątki procesora, 2048 MB pamięci, 20 GB wolnego miejsca katalogu stanu, programy `ssh` i `ssh-keygen`; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"start","tryb":"praca","czekaj_s":21600}`; chmura stawia maszynę z czystego wzorca albo kolejkuje start, a komunikaty kolejki i rozruchu z ramek `postep` trafiają do zdarzeń stanu. Limit operacji 21600 s + 300 s.
- Rola konta w chmurze ustala limit bezczynności i najdłuższy czas sesji (wiersz `role` opisu puli).
- Żądanie zmienia maszynę, więc nie jest ponawiane; brak połączenia daje kod 69 i treść `chmura <środowisko> nieosiągalna (<adres>): <powód>`. Odmowa chmury (ramka `koniec` z `ok: false`) daje kod 1 (`DANACO_CODE_CLI_VM_CLOUD_FAILURE_CODE`) z treścią pola `blad`.
- Adres chmury `linux`: `DANACO_CODE_CLI_VM_CLOUD_LINUX_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_LINUX_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Start z samoczynnym zatrzymaniem po 30 minutach bezczynności:

```json
{ "ttl_min": 30 }
```

```text
gotowa: linux/abcd1234 po 41.5 s, samoczynne zatrzymanie po 30 min bezczynności
gniazdo 2, katalog pracy /users/danaco/praca
```

Wywołanie dla sesji już działającej, z wysyłką katalogu:

```json
{ "ttl_min": 30, "upload_dir": "/projekty/app" }
```

```text
gotowa: linux/abcd1234 po 800 ms, samoczynne zatrzymanie po 30 min bezczynności
gniazdo 2, katalog pracy /users/danaco/praca, sesja już działała — bez ponownego startu z wzorca
wysłano 3 plików (37 B) w 2.3 s; wykaz: $DANACO_SESSION/native/vm/uploads/work-19.txt
```

Pobranie przed samoczynnym zatrzymaniem bez wymaganych pól:

```json
{ "get_on_stop": ["wynik"] }
```

```text
ERR invalid_argument: Pole get_on_stop wymaga pól ttl_min i target_dir.
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "ttl_min": 30 }
```

```text
gotowa: linux/abcd1234 po 41.5 s, samoczynne zatrzymanie po 30 min bezczynności
gniazdo 2, katalog pracy /users/danaco/praca
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "ttl_min": 30 }
```

```text
forma local niedostępna dla puli linux (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
- wirtualizacja KVM niedostępna: brak urządzenia /dev/kvm
forma cloud dostępna: wywołaj VmLinuxStart ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca od razu, a wynik przychodzi zdarzeniem `result`; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Gotowość maszyny przychodzi sama, także po godzinach w kolejce; etapy kolejki i rozruchu trafiają do zdarzeń stanu. Nie należy odpytywać `VmLinuxStatus`.
- Wymagany jest wcześniejszy odczyt skilla maszyny: `VmLinuxInfo` albo `VmCatalog` z `pool`.
- Sesja startuje z czystego wzorca i znika po zatrzymaniu wraz z danymi; wyniki trzeba pobrać wcześniej.
- Z `ttl_min` zegar sesji po upływie bezczynności sam zatrzymuje maszynę, pobiera przedtem `get_on_stop` do `target_dir` i doręcza wynik zdarzeniem; nieudane pobranie zostawia maszynę działającą.
- Jedna sesja Code CLI może mieć naraz najwyżej 4 sesje maszyn (limit Operatora).
- Forma `local`: pierwszy start na hoście buduje wzorzec Debiana 13 (obraz chmurowy sprawdzany skrótem SHA-512, cloud-init, zwykle kilka minut; postęp w notatkach zadania); bez wolnego gniazda hosta (`DANACO_CODE_CLI_VM_LOCAL_SLOTS`) start kończy się błędem z wykazem zajmujących sesji, bez kolejki.

## Pułapki i typowe błędy

- `ERR skill_required: Skill maszyny maszyna-linux nie został odczytany … Najpierw wywołaj VmLinuxInfo.` — wykonaj `VmLinuxInfo` i ponów.
- `ERR session_limit: Limit Operatora: najwyżej 4 sesji maszyn naraz; działają: …` — zatrzymaj zbędną sesję narzędziem Stop jej puli.
- `ERR invalid_argument: Pole ttl_min może wynosić najwyżej 240 (limit Operatora).` — schemat dopuszcza 1440, limit Operatora jest niższy.
- `ERR invalid_argument: Pole get_on_stop wymaga pól ttl_min i target_dir.` — podaj wszystkie trzy pola.
- `EXIT 1 1.2 s` z komunikatem klienta maszyn — start nieudany; sesja nie powstała.
- Ponowny start działającej sesji bez `ttl_min` nie zmienia jej samoczynnego zatrzymania. Ponowny start z `ttl_min` zastępuje także `get_on_stop` i `target_dir`: podaj je ponownie, gdy pobranie przed zatrzymaniem ma zostać.
- Błąd wysyłki `upload_dir` oznacza wynik jako błędny, lecz maszyna działa: ponów samą wysyłkę przez `VmLinuxUpload`; wynik zawiera wtedy wiersz `gotowa` i wiersz błędu. Katalog nieistniejący daje `ERR invalid_argument: Katalog do wysłania nie istnieje albo nie jest katalogiem: …` przed startem, bez zajęcia gniazda.
- Sesja bez `ttl_min` zajmuje gniazdo do `VmLinuxStop`; nie zostawiaj jej po zakończeniu pracy.

## Narzędzia powiązane

- `VmLinuxInfo` — odczyt skilla maszyny wymagany przed startem; podaje limity i katalog pracy.
- `VmLinuxStatus` — pokazuje, czy sesja już działa, ile gniazd jest wolnych i ile zostało do samoczynnego zatrzymania.
- `VmLinuxUpload` — dosyła pliki do działającej maszyny; `upload_dir` wykonuje tę samą wysyłkę od razu po starcie.
- `VmLinuxExec` — wykonuje polecenia w uruchomionej maszynie.
- `VmLinuxStop` — kończy sesję w dwóch krokach i zwalnia gniazdo.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
