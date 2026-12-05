---
name: vm-design-studio-screenshot
description: "Zrzut ekranu sandboxa projektowego do pliku PNG ze ścieżką, wymiarami, skrótem i opcjonalną oceną zmiany ekranu. Używaj, gdy pada „zrób zrzut ekranu sandboxa”, „pokaż, co jest na ekranie”, „czy ekran się zmienił”, „wytnij fragment ekranu”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioScreenshot
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmDesignStudioScreenshot/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# VmDesignStudioScreenshot — zrzut ekranu maszyny

## Do czego służy

`VmDesignStudioScreenshot` zapisuje bieżący ekran maszyny puli `design-studio` do pliku PNG w `$DANACO_SESSION/native/vm/screens/` albo pod wskazaną ścieżką i zwraca jeden wiersz: `zrzut: <ścieżka> <szer>x<wys> <skrót>`. Obraz nie trafia do kontekstu, dopóki nie zażąda tego `attach`. Z `diff_since` wiersz dostaje procent zmienionych pikseli i prostokąt zmian, co pozwala ocenić skutek akcji bez oglądania obrazu.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| zapis ekranu do pliku i jego wymiary | `VmDesignStudioScreenshot` |
| czy ekran zmienił się po akcji | `VmDesignStudioScreenshot` z `diff_since` |
| zrzut od razu po serii akcji | `VmDesignStudioInput` z `screenshot_after` |
| arkusz podglądu z oceną wyniku pracy | `VmDesignStudioSheet` |
| podgląd ekranu na żywo dla człowieka | `VmDesignStudioPreview` |
| obejrzenie zapisanego obrazu | `Read` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Profil sandboxa, którego dotyczy wywołanie; przy kilku sandboxach otwartych w tej samej sesji wskazuje właściwy. Domyślnie brak. |
| `path` | string | nie | Plik PNG do zapisu na serwerze; ścieżka przechodzi kontrolę zapisu. Domyślnie `$DANACO_SESSION/native/vm/screens/design-studio-<sesja>-ekran-N.png`. |
| `attach` | boolean | nie | Dołącza obraz PNG do danych wyniku (pole `image`), o ile plik ma najwyżej 3 000 000 bajtów (`DANACO_CODE_CLI_TOOLS_VM_IMAGE_LIMIT_BYTES`); większy daje dopisek `; obraz ponad limit załącznika`. Domyślnie `false`: wynik podaje ścieżkę, wymiary i skrót. |
| `diff_since` | string | nie | Porównanie z obrazem odniesienia: `last` (ostatni pełny zrzut ekranu tej sesji maszyny, wykonany bez `region` i `scale`) albo ścieżka pliku PNG na serwerze. Wynik dostaje dopisek `; zmiana N% w x,y SZERxWYS` albo `; zmiana 0%`. Domyślnie brak. |
| `region` | object | nie | Prostokąt obrazu do zachowania w pikselach: `width` i `height` wymagane (od 1), `x` i `y` od 0, domyślnie 0. Domyślnie cały obraz. |
| `scale` | number | nie | Skala zmniejszenia zapisanego obrazu, od 0.05 do 1. Domyślnie 1. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Porównanie `diff_since` liczy się na pełnym obrazie, przed zastosowaniem `region` i `scale`; prostokąt zmian jest podany w pikselach ekranu.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `design-studio`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmDesignStudioInfo` w `$DANACO_SESSION/native/vm/guides/design-studio.md`.

### Forma lokalna (`local`)

- Zrzut: klient VNC Code CLI (RFB 3.3, 3.7, 3.8) łączy się z portem x11vnc sandboxa (5900) opublikowanym na `127.0.0.1` (`DANACO_CODE_CLI_VM_LOCAL_BIND_ADDRESS`), z hasłem sesji (VNC Authentication); obraz to PNG 8-bitowy RGBA, bok ekranu do 8192 px (`DANACO_CODE_CLI_VM_LOCAL_VNC_SCREEN_SIDE_MAX`).
- Błąd połączenia daje `zrzut ekranu nie powiódł się: <powód>` (na przykład `brak połączenia z 127.0.0.1:<port> (ECONNREFUSED)`) i kod 1. Limit operacji 120 s.
- Wymagania hosta Code CLI: `docker` albo `podman` (bez KVM), co najmniej 2 wątki procesora, 4096 MB pamięci i 20 GB wolnego miejsca katalogu stanu; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"ekran"}`; obraz PNG przychodzi ramką `dane` (do 64 MB, `DANACO_CODE_CLI_VM_CLOUD_IMAGE_MAX_MB`). Brak obrazu w odpowiedzi daje błąd `usługa nie przesłała obrazu ekranu`.
- Nieudane nawiązanie połączenia jest ponawiane najwyżej 2 razy co 1000 ms (`DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRIES`, `DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRY_DELAY_MS`).
- Adres chmury `design-studio`: `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Zrzut do katalogu sesji (obraz zaślepki klienta na rejestrze narzędzi):

```json
{"profile": "web"}
```

```text
zrzut: $DANACO_SESSION/native/vm/screens/design-studio-abcd1234-ekran-1.png 1920x1080 495414efb346
```

Porównanie z poprzednim zrzutem:

```json
{"diff_since": "last"}
```

```text
zrzut: $DANACO_SESSION/native/vm/screens/design-studio-abcd1234-ekran-2.png 1920x1080 5c26261255df; zmiana 0.39% w 0,0 90x90
```

Wycinek w skali 0.5 zapisany w katalogu projektu:

```json
{"path": "/work/projekt/ekran.png", "region": {"x": 0, "y": 0, "width": 200, "height": 40}, "scale": 0.5}
```

```text
zrzut: /work/projekt/ekran.png 100x20 732fab2f865e
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "profile": "web" }
```

```text
zrzut: $DANACO_SESSION/native/vm/screens/design-studio-abcd1234-ekran-1.png 1920x1080 495414efb346
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "profile": "web" }
```

```text
forma local niedostępna dla puli design-studio (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
forma cloud dostępna: wywołaj VmDesignStudioScreenshot ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Narzędzie zapisuje jeden plik PNG; domyślna ścieżka w katalogu sesji ma kolejny numer i niczego nie nadpisuje. Wskazany `path` jest zapisywany bez podglądu i migawki, więc nie wskazuj pliku, którego treść ma zostać.
- Ostatni zrzut sesji maszyny jest zapamiętywany (także zrzut z `VmDesignStudioInput` z `screenshot_after`): ostatni pełny zrzut służy jako odniesienie `diff_since: "last"`, a rozdzielczość pełnego ekranu ostatniego zrzutu jest granicą współrzędnych w `VmDesignStudioInput`. Plik zapisany pod wskazanym `path` nie zmienia numeracji plików w katalogu sesji.
- Forma `local`: obraz pobiera klient VNC Code CLI z portu x11vnc sandboxa opublikowanego na `DANACO_CODE_CLI_VM_LOCAL_BIND_ADDRESS` (domyślnie 127.0.0.1), z hasłem sesji.

## Pułapki i typowe błędy

- `ekran sandboxa wymaga sieci kontenera` (forma `local`) — `DANACO_CODE_CLI_VM_LOCAL_STUDIO_NETWORK=none` wyłącza zrzut, sterowanie i podgląd.
- Zrzut z `region` albo `scale` zapisuje plik zmniejszony, ale granicą współrzędnych `VmDesignStudioInput` pozostaje rozdzielczość pełnego ekranu, a `diff_since: "last"` porównuje z ostatnim zrzutem pełnym (bez `region` i `scale`).
- `…; brak poprzedniego zrzutu do porównania` — `diff_since: "last"` przy pierwszym zrzucie sesji; wynik nie jest błędem.
- `…; obraz odniesienia nieczytelny` — ścieżka z `diff_since` nie istnieje; `…; porównanie niedostępne dla tego wariantu PNG` — obraz nie jest 8-bitowym PNG bez przeplotu.
- `ERR unsupported_image: Pola region i scale wymagają obrazu PNG 8-bitowego bez przeplotu.` — plik został zapisany bez zmian; pomiń `region` i `scale`.
- `…; obraz ponad limit załącznika` — `attach` pominięty, bo plik przekracza 3 000 000 bajtów; zmniejsz obraz przez `scale` albo `region`.
- `zrzut: klient nie zapisał pliku …` albo `EXIT 1 …` — brak sesji albo ekranu; sprawdź `VmDesignStudioStatus`.
- Sam wiersz wyniku nie pokazuje treści ekranu: obraz obejrzyj przez `Read`; wynik pracy oceniaj arkuszem `VmDesignStudioSheet`.

## Narzędzia powiązane

- `VmDesignStudioInput` — wykonuje akcje na ekranie; granicą współrzędnych są wymiary ostatniego zrzutu.
- `VmDesignStudioSheet` — zwraca arkusz podglądu z oceną wyniku pracy.
- `VmDesignStudioPreview` — podaje adres podglądu ekranu na żywo dla człowieka.
- `Read` — otwiera zapisany plik PNG, gdy trzeba zobaczyć obraz.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
