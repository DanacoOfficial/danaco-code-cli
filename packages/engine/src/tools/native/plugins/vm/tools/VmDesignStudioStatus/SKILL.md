---
name: vm-design-studio-status
description: "Stan puli design-studio w trzech wierszach: wolne gniazda, kolejka, własna sesja. Używaj, gdy pada „czy sandbox działa”, „czy jest wolne gniazdo”, „ile zostało do zatrzymania”, „która jestem w kolejce”, oraz przed `VmDesignStudioStart`, gdy nie wiadomo, czy sesja już istnieje."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioStatus
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmDesignStudioStatus/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


# VmDesignStudioStatus — stan puli i własnej sesji

## Do czego służy

`VmDesignStudioStatus` pyta klienta maszyn o stan puli `design-studio` i zwraca trzy wiersze: `gniazda: wolne W/N` (z wolnym miejscem na dysku i znacznikiem `etag`), `kolejka: N` (z własną pozycją, gdy sesja czeka) oraz `sesja <id>: …` ze stanem (`gotowa` albo `startuje`), gniazdem, czasem pracy, bezczynnością od jednej minuty i czasem do samoczynnego zatrzymania. Narzędzie nie uruchamia maszyny i nie zmienia stanu własnej sesji.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| czy własna sesja działa, w którym gnieździe i jak długo | `VmDesignStudioStatus` |
| wolne gniazda i długość kolejki przed startem | `VmDesignStudioStatus` |
| ile czasu zostało do samoczynnego zatrzymania | `VmDesignStudioStatus` |
| zajętość kilku pul jednym wywołaniem | `VmCatalog` z zajętością |
| limity, role i skill maszyny | `VmDesignStudioInfo` |
| uruchomienie albo zakończenie sesji | `VmDesignStudioStart`, `VmDesignStudioStop` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Profil sandboxa, którego dotyczy wywołanie; przy kilku sandboxach otwartych w tej samej sesji wskazuje właściwy. Domyślnie brak. |
| `unchanged_since` | string | nie | Znacznik `etag` z poprzedniego wyniku, od 1 do 64 znaków; zgodny daje jednowierszowy wynik `bez zmian [etag …]`, niezgodny pełny stan. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Znacznik `etag` liczy się z liczby gniazd, liczby sesji, długości kolejki, własnej pozycji w kolejce oraz gotowości i gniazda własnej sesji; upływ czasu go nie zmienia.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `design-studio`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmDesignStudioInfo` w `$DANACO_SESSION/native/vm/guides/design-studio.md`.

### Forma lokalna (`local`)

- Sandboxy z etykiet kontenerów `<DANACO_CODE_CLI_VM_LOCAL_STUDIO_LABEL>.*` tego konta na hoście; gniazda `DANACO_CODE_CLI_VM_LOCAL_STUDIO_SLOTS` (2) na każdy rodzaj (`graphics`, `3d`, `video`), bez kolejki. Odczyt odświeża rejestr renderów: postęp z dziennika kontenera renderu i kopia wyników do `<projekt>/renders/render-<id>`.
- Limit operacji 60 s (`DANACO_CODE_CLI_TOOLS_VM_STATUS_TIMEOUT_S`); błąd środowiska kontenerów daje kod 1 (`DANACO_CODE_CLI_VM_LOCAL_ERROR_CODE`).
- Wymagania hosta Code CLI: `docker` albo `podman` (bez KVM), co najmniej 2 wątki procesora, 4096 MB pamięci i 20 GB wolnego miejsca katalogu stanu; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"stan"}` w strefie profilu (`design-studio-graphics`, `design-studio-3d`, `design-studio-video`); bez `profile` strefa jedynego sandboxa sesji albo stan zbiorczy stref studia (gniazda zsumowane, sesje, kolejka, rendery z polem `strefa`).
- Nieudane nawiązanie połączenia jest ponawiane najwyżej 2 razy co 1000 ms (`DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRIES`, `DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRY_DELAY_MS`).
- Adres chmury `design-studio`: `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Stan puli z działającą sesją własną (odpowiedź klienta z testów programu):

```json
{"profile": "web"}
```

```text
gniazda: wolne 1/2, wolne miejsce 120.5 GB [etag 146d00f2]
kolejka: 1
sesja abcd1234: gotowa, gniazdo 1, trwa 2 min 5 s
```

Sesja o innej nazwie nie istnieje; nawias wymienia sesje konta:

```json
{"vm_session": "inna"}
```

```text
gniazda: wolne 1/2, wolne miejsce 120.5 GB [etag bed2fd07]
kolejka: 1
sesja inna: brak (inne sesje konta: abcd1234)
```

Ponowne zapytanie ze znacznikiem poprzedniego wyniku:

```json
{"unchanged_since": "146d00f2"}
```

```text
bez zmian [etag 146d00f2]
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "profile": "web" }
```

```text
gniazda: wolne 1/2, wolne miejsce 120.5 GB [etag 146d00f2]
kolejka: 1
sesja abcd1234: gotowa, gniazdo 1, trwa 2 min 5 s
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "profile": "web" }
```

```text
forma local niedostępna dla puli design-studio (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
forma cloud dostępna: wywołaj VmDesignStudioStatus ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta: nie uruchamia maszyny, nie wymaga odczytanego skilla i nie liczy się jako użycie maszyny, więc nie przesuwa samoczynnego zatrzymania ustawionego przez `ttl_min`.
- Dopisek `samoczynne zatrzymanie za …` pojawia się tylko dla sesji uruchomionej z `ttl_min`; dopisek `bezczynna …` podaje bezczynność zgłoszoną przez pulę, gdy wynosi co najmniej minutę.
- Jak każde narzędzie maszyn poza `VmDesignStudioInfo`, wywołanie zatrzymuje inne sesje maszyn tej sesji Code CLI, które przekroczyły `ttl_min` bez ustawionego zatrzymania na zegarze; wynik dostaje wtedy na początku wiersz `samoczynnie zatrzymano <pula>/<sesja> (bezczynność ponad N min)`.
- Gotowość po `VmDesignStudioStart` przychodzi sama zdarzeniem wyniku startu; odpytywanie stanu w oczekiwaniu na start jest zbędne.
- Forma `local`: stan pochodzi z rejestru sesji na hoście Code CLI i ze środowiska kontenerów; kolejka jest zawsze pusta, gniazda liczy rodzaj sandboxa wskazany profilem, a odpowiedź zawiera też rendery tego hosta (wywołanie odświeża ich stan).

## Pułapki i typowe błędy

- `sesja <id>: brak` — pod tą nazwą nie ma sesji; nawias `(inne sesje konta: …)` podaje nazwy do pola `vm_session`. Brak sesji nie jest błędem wywołania.
- `sesja <id>: startuje` — maszyna ma gniazdo, ale nie jest gotowa; polecenia wyślij po wyniku startu.
- `EXIT 1 …` z komunikatem klienta maszyn — usługa maszyn odmówiła; treść komunikatu jest w drugim wierszu.
- `EXIT 127 0 ms` z wierszem `Brak polecenia … w PATH.` — na serwerze nie ma klienta maszyn; zgłoś Operatorowi.
- `ERR pool_not_assigned: Pula design-studio nie należy do przydziału maszyn tego profilu.` — pula poza przydziałem profilu.
- `ERR invalid_argument: Pole vm_session: wartość nie może zaczynać się od „-”.` — popraw identyfikator sesji.
- Gdy klient zwróci tekst zamiast danych strukturalnych, wynik zawiera ten tekst bez trzech wierszy i bez `etag`.
- Przy dwóch sandboxach tej samej sesji wiersz sesji opisuje sandbox o profilu z pola `profile`; bez `profile` pierwszy z listy.

## Narzędzia powiązane

- `VmDesignStudioStart` — uruchamia sesję, której stan pokazuje to narzędzie.
- `VmDesignStudioStop` — kończy sesję w dwóch krokach.
- `VmDesignStudioInfo` — podaje limity puli, role i skill maszyny.
- `VmCatalog` — pokazuje zajętość wielu pul jednym wywołaniem.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
