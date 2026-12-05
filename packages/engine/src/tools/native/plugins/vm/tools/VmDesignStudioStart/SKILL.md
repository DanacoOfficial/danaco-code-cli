---
name: vm-design-studio-start
description: "Start sandboxa projektowego z ekranem dla jednego katalogu projektu i profilu (grafika, strony, 3D, animacja, wideo), z kolejką i samoczynnym zatrzymaniem po bezczynności. Używaj, gdy pada „otwórz studio dla projektu”, „uruchom sandbox graficzny”, „potrzebuję Blendera z ekranem”, „zacznij pracę nad stroną w studiu”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioStart
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmDesignStudioStart/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# VmDesignStudioStart — start sesji sandboxa projektowego

## Do czego służy

`VmDesignStudioStart` uruchamia sandbox projektowy z ekranem i narzędziem głównym profilu dla jednego katalogu projektu i zajmuje gniazdo do zatrzymania. Przy zajętych gniazdach wywołanie stoi w kolejce, a wynik przychodzi dopiero z gotowością: wiersz `gotowa: design-studio/<sesja> po <czas>`, wiersz z gniazdem i katalogiem pracy `/praca` oraz ostrzeżenia klienta. Jedno wywołanie może też wysłać dodatkowy katalog i ustawić samoczynne zatrzymanie po bezczynności.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| uruchomienie nowej sesji | `VmDesignStudioStart` |
| start i wysyłka plików jednym wywołaniem | `VmDesignStudioStart` z `upload_dir` |
| sprawdzenie, czy sesja już działa i czy jest wolne gniazdo | `VmDesignStudioStatus` |
| odczyt skilla maszyny wymagany przed startem | `VmDesignStudioInfo` |
| dosłanie plików do działającej sesji | `VmDesignStudioUpload` |
| zakończenie sesji i zwolnienie gniazda | `VmDesignStudioStop` |
| inne narzędzie główne w tym samym sandboxie | `VmDesignStudioProfile` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | tak | Profil sandboxa: wyznacza narzędzie główne na ekranie i rodzaj sandboxa. Domyślnie brak. |
| `project` | string | tak | Katalog projektu na serwerze udostępniany sandboxowi; ścieżka przechodzi kontrolę odczytu. Domyślnie brak. |
| `upload_dir` | string | nie | Katalog na serwerze wysyłany do `/praca` od razu po starcie, tak jak `VmDesignStudioUpload`; wynik dostaje wiersz wysyłki. Domyślnie brak. |
| `ttl_min` | integer | nie | Minuty bezczynności (bez operacji innych niż `VmDesignStudioInfo` i `VmDesignStudioStatus`), po których sesja zatrzymuje się sama. Schemat przyjmuje od 1 do 1440, limit Operatora to 240 (`DANACO_CODE_CLI_TOOLS_VM_MAX_TTL_MIN`). Domyślnie brak: bez samoczynnego zatrzymania po stronie narzędzia, a przy sesji, która już działała, obowiązuje limit (z `get_on_stop` i `target_dir`) z poprzedniego startu. |
| `get_on_stop` | array<string> | nie | Ścieżki w maszynie pobierane do `target_dir` przed samoczynnym zatrzymaniem, do 100 pozycji; wymaga `ttl_min` i `target_dir`. Domyślnie brak. |
| `target_dir` | string | nie | Katalog docelowy na serwerze dla `get_on_stop`. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Schemat wymaga `profile` i `project`; wywołanie bez któregokolwiek jest odrzucane `ERR invalid_argument` przed utworzeniem zadania. Rodzaje sandboxa według opisu pul z `VmDesignStudioInfo`: `graphics` i `web`, `3d` i `animation`, `video`.

Forma `local`: sandbox to kontener Docker albo Podman na hoście Code CLI z obrazu budowanego lokalnie (Debian 13, Xvfb, openbox, x11vnc z hasłem sesji, websockify i noVNC, programy profili z `DANACO_CODE_CLI_VM_LOCAL_STUDIO_PACKAGES`); pierwszy start buduje obraz i trwa najdłużej, a etapy budowy przychodzą zdarzeniami stanu. Projekt jest zamontowany tylko do odczytu w `/projekt`, zapis wyłącznie w `/praca`. Każdy rodzaj sandboxa ma na hoście `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SLOTS` gniazd (domyślnie 2) i nie ma kolejki: `brak wolnego gniazda rodzaju …` wymaga zatrzymania sesji tego rodzaju albo wyższego limitu. Błąd `sandbox nie wystartował: …` z końcem dziennika kontenera oznacza brak programu w obrazie albo za krótki `DANACO_CODE_CLI_VM_LOCAL_STUDIO_START_S`; kontener i pliki sesji są wtedy usuwane.

## Formy pracy

- `ERR form_conflict` — ta `vm_session` działa w drugiej formie; zatrzymaj ją w formie z komunikatu albo podaj inną `vm_session`.

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `design-studio`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmDesignStudioInfo` w `$DANACO_SESSION/native/vm/guides/design-studio.md`.

### Forma lokalna (`local`)

- Pierwszy start buduje obraz `DANACO_CODE_CLI_VM_LOCAL_STUDIO_IMAGE` ze znacznikiem skrótu pliku budowy (Xvfb, x11vnc, noVNC, Inkscape, Chromium, Blender, Kdenlive, HyperFrames; do 7200 s). `project` jest montowany tylko do odczytu w `/projekt`, praca leży w `/praca`; profil wybiera rodzaj sandboxa (`graphics` i `web` na `graphics`, `3d` i `animation` na `3d`, `video` na `video`), 2 gniazda na rodzaj; gotowość `studio-sesja gotowosc` do 90 s.
- Brak wolnego gniazda rodzaju daje od razu błąd `brak wolnego gniazda rodzaju <rodzaj>: zajęte N/2 (sesje: …) — zatrzymaj sesję albo zmień DANACO_CODE_CLI_VM_LOCAL_STUDIO_SLOTS`; forma lokalna studia nie ma kolejki. Ponowny start działającego sandboxa zwraca `juz_trwala` bez ponownego startu.
- Nieudany albo przerwany start usuwa kontener i pliki sesji; wpis rejestru sesji powstaje wyłącznie po udanym starcie. Wymagania hosta Code CLI: `docker` albo `podman` (bez KVM), co najmniej 2 wątki procesora, 4096 MB pamięci i 20 GB wolnego miejsca katalogu stanu; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"start","tryb":"praca","czekaj_s":21600,"profil":"grafika","projekt":…}`; chmura stawia maszynę z czystego wzorca albo kolejkuje start, a komunikaty kolejki i rozruchu z ramek `postep` trafiają do zdarzeń stanu. Limit operacji 21600 s + 300 s.
- Profil jest wysyłany pod nazwą chmury (`grafika`, `strony`, `3d`, `animacja`, `wideo`), a strefę wybiera przypisanie profili ze `strefy`. Projekt: ścieżka hosta dla `unix://`, a dla `tls://` i `tcp://` archiwum tar.gz katalogu z polami `projekt`, `projekt_archiwum: true` i `rozmiar` (do 2048 MB, `DANACO_CODE_CLI_VM_CLOUD_PROJECT_MAX_MB`); brama chmury podaje je sandboxowi jako `/projekt`.
- Żądanie zmienia maszynę, więc nie jest ponawiane; brak połączenia daje kod 69 i treść `chmura <środowisko> nieosiągalna (<adres>): <powód>`. Odmowa chmury (ramka `koniec` z `ok: false`) daje kod 1 (`DANACO_CODE_CLI_VM_CLOUD_FAILURE_CODE`) z treścią pola `blad`.
- Adres chmury `design-studio`: `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Sandbox profilu `web` z samoczynnym zatrzymaniem po 60 minutach i pobraniem wyników (odpowiedź klienta z testów programu):

```json
{"profile": "web", "project": "/work/projekt/strona", "ttl_min": 60, "get_on_stop": ["wynik"], "target_dir": "/work/projekt/wyniki"}
```

```text
gotowa: design-studio/abcd1234 po 1.2 s, samoczynne zatrzymanie po 60 min bezczynności
gniazdo 2, katalog pracy /praca
uwaga: wzorzec sprzed 30 dni
```

Ponowny start działającej sesji niczego nie uruchamia od nowa:

```json
{"profile": "web", "project": "/work/projekt/strona"}
```

```text
gotowa: design-studio/abcd1234 po 1.2 s, samoczynne zatrzymanie po 60 min bezczynności (limit z poprzedniego startu)
gniazdo 2, sesja już działała — bez ponownego startu z wzorca
```

Brak katalogu projektu: wywołanie z samym polem `profile` (wejście `{"profile": "web"}`) jest odrzucane przez schemat, zanim powstanie zadanie w tle:

```text
ERR invalid_argument: project: wymagane
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "profile": "web", "project": "/work/projekt/strona", "ttl_min": 60, "get_on_stop": ["wynik"], "target_dir": "/work/projekt/wyniki" }
```

```text
gotowa: design-studio/abcd1234 po 1.2 s, samoczynne zatrzymanie po 60 min bezczynności
gniazdo 2, katalog pracy /praca
uwaga: wzorzec sprzed 30 dni
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "profile": "web", "project": "/work/projekt/strona", "ttl_min": 60, "get_on_stop": ["wynik"], "target_dir": "/work/projekt/wyniki" }
```

```text
forma local niedostępna dla puli design-studio (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
forma cloud dostępna: wywołaj VmDesignStudioStart ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` w chwili gotowości maszyny. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Oczekiwanie na gniazdo trwa do 21600 s, a rozruch do 300 s (`DANACO_CODE_CLI_TOOLS_VM_START_QUEUE_S`, `DANACO_CODE_CLI_TOOLS_VM_START_TIMEOUT_S`); etapy kolejki i rozruchu trafiają do zdarzeń stanu zadania. W tym czasie wykonuj inną pracę.
- Sesja startuje z czystego wzorca; po zatrzymaniu maszyna i jej dane znikają.
- `ttl_min` ustawia na zegarze Code CLI zatrzymanie po bezczynności: każda operacja poza `VmDesignStudioInfo` i `VmDesignStudioStatus` przesuwa termin, a wynik zatrzymania (z pobraniem `get_on_stop`) przychodzi osobnym zdarzeniem.
- Jedna sesja Code CLI może mieć najwyżej 4 sesje maszyn naraz (`DANACO_CODE_CLI_TOOLS_VM_MAX_SESSIONS`).

## Pułapki i typowe błędy

- `ERR skill_required: Skill maszyny vm-design-studio nie został odczytany …` — najpierw `VmDesignStudioInfo`.
- `ERR invalid_argument: project: wymagane` albo `profile: wymagane` — podaj oba pola.
- `ERR invalid_argument: Pole ttl_min może wynosić najwyżej 240 (limit Operatora).` — schemat dopuszcza 1440, limit Operatora jest niższy.
- `ERR invalid_argument: Pole get_on_stop wymaga pól ttl_min i target_dir.` — podaj wszystkie trzy pola.
- `ERR session_limit: Limit Operatora: najwyżej 4 sesji maszyn naraz; działają: ….` — zatrzymaj zbędną sesję.
- `EXIT 1 …` z komunikatem klienta — start odrzucony przez usługę maszyn; sesja nie powstała.
- Dopisek `sesja już działała — bez ponownego startu z wzorca` oznacza, że pliki i stan z wcześniejszej pracy zostają; zmianę profilu wykonuje `VmDesignStudioProfile`.
- Stan narzędzi (`ttl_min`, `get_on_stop`, znaczniki przesyłów, ostatni zrzut) jest osobny dla każdego profilu sandboxa; przy kilku sandboxach wskaż właściwy polem `profile`.
- `target_dir` jest sprawdzany dopiero przy samoczynnym zatrzymaniu; gdy pobranie się nie uda (także przez konflikt z istniejącym plikiem o innej treści), maszyna działa dalej i zajmuje gniazdo.
- Błąd wysyłki `upload_dir` oznacza wynik jako błąd, choć sesja już działa (wynik ma wiersz `gotowa`); ponów samą wysyłkę przez `VmDesignStudioUpload`. Brak katalogu jest błędem przed startem.

## Narzędzia powiązane

- `VmDesignStudioInfo` — odczyt skilla maszyny wymagany przed startem.
- `VmDesignStudioStatus` — pokazuje, czy sesja już działa i ile jest wolnych gniazd.
- `VmDesignStudioUpload` — dosyła pliki do działającej sesji; `upload_dir` robi to samo przy starcie.
- `VmDesignStudioStop` — kończy sesję i zwalnia gniazdo.
- `VmDesignStudioExec` — wykonuje polecenia w uruchomionej maszynie.
- `VmDesignStudioProfile` — zmienia narzędzie główne bez nowego startu.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
