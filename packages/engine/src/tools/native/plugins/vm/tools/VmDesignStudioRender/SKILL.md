---
name: vm-design-studio-render
description: "Render finalny poza gniazdem sandboxa projektowego: zlecenie, wykaz, anulowanie i odbiór wyniku. Używaj, gdy pada „wyrenderuj scenę”, „zleć render finalny”, „jaki jest stan renderu”, „anuluj render”, „pobierz gotowy render”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioRender
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmDesignStudioRender/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# VmDesignStudioRender — render finalny poza gniazdem

## Do czego służy

`VmDesignStudioRender` obsługuje rendery finalne sandboxa projektowego w czterech trybach, z których każde wywołanie wybiera dokładnie jeden: `path` zleca render pliku albo katalogu z `/praca`, `list` wypisuje rendery konta, `cancel_id` anuluje render, a `fetch_id` z `target_dir` odbiera wynik do katalogu na serwerze. Render działa poza gniazdem sandboxa. Wynik to zwięzła odpowiedź klienta w zapisie `klucz: wartość`, `brak renderów` dla pustego wykazu albo `OK`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| zlecenie renderu finalnego | `VmDesignStudioRender` z `path` |
| stan i postęp zleconych renderów | `VmDesignStudioRender` z `list` |
| przerwanie renderu | `VmDesignStudioRender` z `cancel_id` |
| odbiór gotowego wyniku na serwer | `VmDesignStudioRender` z `fetch_id` i `target_dir` |
| szybki podgląd roboczy efektu | `VmDesignStudioSheet` |
| podgląd ekranu na żywo dla człowieka | `VmDesignStudioPreview` |
| pobranie zwykłych plików z `/praca` | `VmDesignStudioGet` |

## Polecenia i parametry

Narzędzie nie ma parametru wyboru polecenia; tryb wyznacza to z pól `path`, `list`, `cancel_id`, `fetch_id`, które zostało podane. Podanie dwóch albo żadnego jest błędem.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Profil sandboxa, którego dotyczy wywołanie; przy kilku sandboxach otwartych w tej samej sesji wskazuje właściwy. Domyślnie brak. |
| `path` | string | tryb | Plik albo katalog w `/praca` do renderu (według opcji narzędzia: plik `.blend`, kompozycja HyperFrames, plik `.kdenlive`). |
| `list` | boolean | tryb | Wykaz renderów konta. Domyślnie `false`. |
| `all` | boolean | nie | Z `list`: także starsze rendery. Domyślnie `false`. |
| `cancel_id` | string | tryb | Identyfikator renderu do anulowania, do 120 znaków. |
| `fetch_id` | string | tryb | Identyfikator renderu do odbioru, do 120 znaków; wymaga `target_dir`. |
| `target_dir` | string | z `fetch_id` | Katalog docelowy odbioru na serwerze; ścieżka przechodzi kontrolę zapisu. |
| `samples` | integer | nie | Liczba próbek renderu pliku `.blend`, od 1 do 100000. Domyślnie wartość projektu. |
| `resolution` | string | nie | Rozdzielczość w zapisie `SZERxWYS`, na przykład `1920x1080`. Domyślnie wartość projektu. |
| `frames` | string | nie | Pojedyncza klatka albo zakres od–do, na przykład `1-10`. Domyślnie wartość projektu. |
| `format` | `png`, `exr`, `mp4`, `webm`, `mov` | nie | Format wyniku. Domyślnie wartość projektu. |
| `quality` | `draft`, `looks`, `delivery` | nie | Jakość renderu HyperFrames. Domyślnie wartość projektu. |
| `fps` | integer | nie | Liczba klatek na sekundę, od 1 do 240. Domyślnie wartość projektu. |
| `crf` | integer | nie | Współczynnik jakości CRF, od 0 do 63; mniejszy daje lepszą jakość. Domyślnie wartość projektu. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Opcje `samples`, `resolution`, `frames`, `format`, `quality`, `fps` i `crf` działają wyłącznie z `path`; w pozostałych trybach są pomijane.

Forma `local`: wejście z `/praca` trafia do rejestru renderów w katalogu stanu formy lokalnej, a render wykonuje osobny kontener bez sieci o niskim priorytecie (`nice`, `ionice`, `--cpu-shares`), jeden naraz na hoście; sekwencja PNG z Blendera jest składana w MP4. Wyniki trafiają do `<projekt>/renders/render-<id>`, a gdy zapis w projekcie się nie uda, czekają na odbiór `fetch_id` przez `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_KEEP_S` (domyślnie 72 h). Stan renderów i dostarczenie wyników do projektu odświeża każde wywołanie `VmDesignStudioRender` i `VmDesignStudioStatus`, więc wynik gotowego renderu pojawia się w projekcie przy najbliższym z nich. Błąd `na tym hoście są już N aktywne rendery` to limit `DANACO_CODE_CLI_VM_LOCAL_STUDIO_RENDER_MAX_ACTIVE`.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `design-studio`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmDesignStudioInfo` w `$DANACO_SESSION/native/vm/guides/design-studio.md`.

### Forma lokalna (`local`)

- Zlecenie pakuje wejście z `/praca` (do 8192 MB) do rejestru `<katalog stanu>/design-studio/design-studio/renders/<id>`; render wykonuje osobny kontener bez sieci (`--cpu-shares 2`, `nice -n 19 ionice -c 3`, limit 28800 s), jeden naraz na hoście, najwyżej 4 aktywne. Blender (`-t 8`, MP4 24 kl./s, CRF 16), HyperFrames (4 procesy), melt (CRF 18).
- Wyniki trafiają do `<projekt>/renders/render-<id>` po kontroli zapisu; gdy zapis się nie uda, czekają na `fetch_id` 259200 s. Zakończone wpisy znikają z wykazu po 3600 s. Limit operacji 600 s.
- Wymagania hosta Code CLI: `docker` albo `podman` (bez KVM), co najmniej 2 wątki procesora, 4096 MB pamięci i 20 GB wolnego miejsca katalogu stanu; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Zlecenie `{"op":"renderuj","sciezka","ustawienia"}` w strefie sandboxa; wykaz `render-lista` i anulowanie `render-anuluj` w każdej strefie studia; odbiór `render-pobierz` rozpakowuje archiwum do `<target_dir>/render-<id>` (do 32768 MB, `DANACO_CODE_CLI_VM_CLOUD_RENDER_DOWNLOAD_MAX_MB`).
- Wykaz wymienia najwyżej 3 pliki katalogu klatek (`DANACO_CODE_CLI_VM_CLOUD_RENDER_FRAMES_LISTED`). Konto usługi nie dostaje uprawnień ACL do katalogu wyników w projekcie, więc wynik niezapisany w projekcie odbiera `fetch_id`. Wykaz i odbiór ponawiają nieudane nawiązanie połączenia.
- Adres chmury `design-studio`: `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Zlecenie renderu sceny (odpowiedź klienta z testów programu):

```json
{"path": "scena.blend", "samples": 64, "resolution": "1920x1080", "frames": "1-10", "format": "png", "profile": "3d"}
```

```text
render: 0123456789ab
stan: zlecony
```

Wykaz renderów konta:

```json
{"list": true}
```

```text
pozycje (2):
- render=0123456789ab, stan=trwa, postep=40%
- render=fedcba987654, stan=gotowy
```

Odbiór gotowego renderu; klient nie zwrócił danych:

```json
{"fetch_id": "fedcba987654", "target_dir": "/work/projekt/render"}
```

```text
OK
```

Dwa tryby naraz:

```json
{"list": true, "path": "x"}
```

```text
ERR invalid_argument: Podaj dokładnie jedno z pól: path (zlecenie renderu), list, cancel_id, fetch_id.
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "path": "scena.blend", "samples": 64, "resolution": "1920x1080", "frames": "1-10", "format": "png", "profile": "3d" }
```

```text
render: 0123456789ab
stan: zlecony
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "path": "scena.blend", "samples": 64, "resolution": "1920x1080", "frames": "1-10", "format": "png", "profile": "3d" }
```

```text
forma local niedostępna dla puli design-studio (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
forma cloud dostępna: wywołaj VmDesignStudioRender ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` z odpowiedzią na zlecenie, nie z gotowym renderem. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Render trwa poza gniazdem: po zleceniu sandbox można dalej używać albo zatrzymać. Stan sprawdza się trybem `list`, a wynik odbiera trybem `fetch_id`; narzędzie nie czeka na koniec renderu.
- Zlecenia i anulowania nie da się cofnąć; odbiór zapisuje pliki w `target_dir` po stronie klienta, bez migawki, więc `Undo` go nie obejmuje.
- Limit czasu jednego wywołania to 600 s (`DANACO_CODE_CLI_TOOLS_VM_RENDER_TIMEOUT_S`).

## Pułapki i typowe błędy

- `ERR invalid_argument: Podaj dokładnie jedno z pól: path (zlecenie renderu), list, cancel_id, fetch_id.` — podano dwa tryby albo żaden; `list: false` nie liczy się jako tryb.
- `ERR invalid_argument: Pole target_dir nie może być puste.` — `fetch_id` bez `target_dir`.
- `ERR invalid_argument: resolution: niezgodne ze wzorcem ^[0-9]+x[0-9]+$` — rozdzielczość to dwie liczby z literą `x`; `frames` to liczba albo zakres z łącznikiem.
- `EXIT 1 …` z komunikatem klienta — brak sandboxa, brak pliku w `/praca` albo nieznany identyfikator renderu.
- Wynik `OK` oznacza tylko przyjęcie polecenia bez danych zwrotnych; czy render się skończył, pokazuje `list`.
- Odbierz wynik do pustego albo nowego katalogu: odbiór nie ostrzega przed zastąpieniem istniejących plików.
- Identyfikator renderu pochodzi z odpowiedzi na zlecenie (`render: …`) albo z wykazu; identyfikator arkusza z `VmDesignStudioSheet` nim nie jest.

## Narzędzia powiązane

- `VmDesignStudioSheet` — daje szybki podgląd roboczy z oceną przed zleceniem renderu.
- `VmDesignStudioPreview` — podaje adres podglądu ekranu na żywo; nie tworzy wyniku końcowego.
- `VmDesignStudioGet` — pobiera zwykłe pliki z `/praca`; wynik renderu odbiera to narzędzie.
- `VmDesignStudioExec` — wykonuje polecenia w sandboxie, w tym przygotowanie plików do renderu.
- `VmDesignStudioStop` — kończy sandbox; zlecony render trwa dalej poza gniazdem.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
