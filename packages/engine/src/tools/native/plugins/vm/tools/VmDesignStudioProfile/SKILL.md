---
name: vm-design-studio-profile
description: "Zmiana profilu działającego sandboxa projektowego, czyli narzędzia głównego na ekranie, w obrębie tego samego rodzaju sandboxa. Używaj, gdy pada „przełącz studio na grafikę”, „zmień profil sandboxa”, „potrzebuję innego narzędzia w tym samym sandboxie”, „przejdź z 3D do animacji”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioProfile
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmDesignStudioProfile/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


# VmDesignStudioProfile — zmiana narzędzia głównego sandboxa

## Do czego służy

`VmDesignStudioProfile` zmienia profil działającego sandboxa projektowego, czyli narzędzie główne otwarte na ekranie, na inny profil tego samego rodzaju sandboxa. Pliki w `/praca` zostają. Po zmianie narzędzie pyta o stan puli i zwraca jeden wiersz: `profil zmieniony na <profil>; sesja gotowa`, `…; sesja jeszcze się przełącza` albo `…; gotowość niepotwierdzona (brak sesji w stanie puli)`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| inne narzędzie główne w tym samym sandboxie, bez utraty plików | `VmDesignStudioProfile` |
| profil innego rodzaju sandboxa | `VmDesignStudioStart` z innym `profile` i tym samym `project` (drugi sandbox obok) |
| inny katalog projektu | `VmDesignStudioStop`, potem `VmDesignStudioStart` |
| jaki profil ma działająca sesja i czy jest gotowa | `VmDesignStudioStatus` |
| które profile należą do jednego rodzaju sandboxa | `VmDesignStudioInfo` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Bieżący profil sandboxa, który ma zostać przełączony; potrzebny przy kilku sandboxach tej samej sesji. Domyślnie brak. |
| `new_profile` | `graphics`, `web`, `3d`, `animation`, `video` | tak | Profil docelowy. Musi należeć do tego samego rodzaju sandboxa co bieżący. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Rodzaje sandboxa według opisu pul z `VmDesignStudioInfo`: `graphics` i `web`, `3d` i `animation`, `video`.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `design-studio`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmDesignStudioInfo` w `$DANACO_SESSION/native/vm/guides/design-studio.md`.

### Forma lokalna (`local`)

- `studio-sesja narzedzie` zamyka narzędzie poprzedniego profilu i uruchamia narzędzie nowego (`inkscape`, `chromium`, `blender`, `hyperframes-studio`, `kdenlive`) w tym samym kontenerze; profil spoza rodzaju sandboxa jest odrzucany. Pliki w `/praca` zostają.
- Wpis rejestru sesji przechodzi pod klucz nowego profilu. Limit operacji 300 s i odczyt stanu 60 s.
- Wymagania hosta Code CLI: `docker` albo `podman` (bez KVM), co najmniej 2 wątki procesora, 4096 MB pamięci i 20 GB wolnego miejsca katalogu stanu; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"zmien-profil","profil":"<nazwa chmury>"}` w strefie profilu docelowego, potem `stan` tej strefy.
- Żądanie zmienia maszynę, więc nie jest ponawiane; brak połączenia daje kod 69 i treść `chmura <środowisko> nieosiągalna (<adres>): <powód>`. Odmowa chmury (ramka `koniec` z `ok: false`) daje kod 1 (`DANACO_CODE_CLI_VM_CLOUD_FAILURE_CODE`) z treścią pola `blad`.
- Adres chmury `design-studio`: `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Zmiana z profilu `web` na `graphics` (odpowiedź klienta z testów programu):

```json
{"new_profile": "graphics", "profile": "web"}
```

```text
profil zmieniony na graphics; sesja gotowa
```

Zmiana przyjęta, sandbox jeszcze się przełącza:

```json
{"new_profile": "graphics"}
```

```text
profil zmieniony na graphics; sesja jeszcze się przełącza
```

Profil innego rodzaju sandboxa (wynik z odpowiedzią zaślepki klienta; brzmienie drugiego wiersza podaje klient maszyn):

```json
{"new_profile": "3d"}
```

```text
EXIT 1 1.2 s
profil 3d należy do innego rodzaju sandboxa
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "new_profile": "graphics", "profile": "web" }
```

```text
profil zmieniony na graphics; sesja gotowa
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "new_profile": "graphics", "profile": "web" }
```

```text
forma local niedostępna dla puli design-studio (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
forma cloud dostępna: wywołaj VmDesignStudioProfile ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Zmiana wymienia narzędzie główne na ekranie i arkusz podglądu; pliki w `/praca` zostają (według skilla maszyny). Zmianę odwraca wyłącznie ponowna zmiana profilu; `Undo` jej nie obejmuje.
- Gotowość jest potwierdzana jednym odczytem stanu puli zaraz po zmianie; narzędzie nie czeka na koniec przełączania.
- Limit czasu zmiany to 300 s (`DANACO_CODE_CLI_TOOLS_VM_RUN_TIMEOUT_S`).
- Forma `local`: program sesji zamyka narzędzie główne poprzedniego profilu (niezapisana praca w jego oknie przepada, pliki w `/praca` zostają) i uruchamia narzędzie nowego profilu z `DANACO_CODE_CLI_VM_LOCAL_STUDIO_TOOL_<PROFIL>`; Blender i Kdenlive wczytują najnowszy plik projektu danego rodzaju.

## Pułapki i typowe błędy

- `profil "…" nie należy do sandboxa …` (forma `local`) — profil innego rodzaju wymaga osobnego `VmDesignStudioStart`.
- `EXIT 1 …` z komunikatem klienta — profil docelowy należy do innego rodzaju sandboxa albo sandbox nie działa; profil pozostaje bez zmian. Dla innego rodzaju uruchom drugi sandbox przez `VmDesignStudioStart`.
- `…; sesja jeszcze się przełącza` — zmiana przyjęta, narzędzie główne dopiero się otwiera; gotowość sprawdź przez `VmDesignStudioStatus` z `profile` równym nowemu profilowi.
- `…; gotowość niepotwierdzona (brak sesji w stanie puli)` — odczyt stanu nie znalazł sesji albo się nie udał; zmiana mogła się powieść, sprawdź `VmDesignStudioStatus`.
- `ERR invalid_argument: new_profile: dozwolone: graphics, web, 3d, animation, video` — nazwa profilu spoza listy; nazwy są angielskie.
- Potwierdzenie gotowości szuka sesji o tej samej nazwie w stanie puli dla nowego profilu; przy innej nazwie sesji podaj `vm_session`, inaczej wynik kończy się dopiskiem o gotowości niepotwierdzonej.
- Zapisz pracę w narzędziu głównym przed zmianą (na przykład akcją `key_combo` w `VmDesignStudioInput`).
- `ERR pool_not_assigned: Pula design-studio nie należy do przydziału maszyn tego profilu.` — pula poza przydziałem profilu.

## Narzędzia powiązane

- `VmDesignStudioStart` — uruchamia sandbox z profilem i projektem; potrzebny dla profilu innego rodzaju.
- `VmDesignStudioStatus` — pokazuje stan sesji po zmianie profilu.
- `VmDesignStudioInfo` — opisuje pule sandboxa i profile należące do jednego rodzaju.
- `VmDesignStudioInput` — obsługuje okno narzędzia głównego, w tym zapis pracy przed zmianą.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
