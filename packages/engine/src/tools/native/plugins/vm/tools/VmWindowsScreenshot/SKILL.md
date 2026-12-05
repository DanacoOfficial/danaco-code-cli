---
name: vm-windows-screenshot
description: "Zrzut ekranu maszyny Windows do pliku PNG ze ścieżką, wymiarami i skrótem oraz oceną zmiany względem poprzedniego zrzutu bez oglądania obrazu. Używaj, gdy pada „pokaż ekran maszyny Windows”, „zrób zrzut ekranu”, „co widać w oknie programu”, „czy okno się otworzyło”, „czy coś się zmieniło na ekranie”, oraz przed serią akcji myszy, aby ustalić współrzędne."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmWindowsScreenshot
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmWindowsScreenshot/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# VmWindowsScreenshot — zrzut ekranu maszyny Windows do pliku PNG

## Do czego służy

`VmWindowsScreenshot` zapisuje bieżący obraz ekranu maszyny `windows` (Windows 11) do pliku PNG na serwerze. Wynik to jeden wiersz `zrzut: <ścieżka> <szer.>x<wys.> <skrót>`, z opcjonalnym dopiskiem o zmianie względem poprzedniego obrazu. Sam obraz nie trafia do kontekstu: ogląda się go, czytając plik narzędziem `Read`, albo dołącza do danych wyniku parametrem `attach`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| obraz ekranu maszyny Windows w pliku PNG | `VmWindowsScreenshot` |
| czy ekran zmienił się po akcji, bez oglądania obrazu | `VmWindowsScreenshot` z `diff_since: "last"` |
| wycinek okna albo pomniejszony obraz | `VmWindowsScreenshot` z `region` i `scale` |
| akcje myszy i klawiatury ze zrzutem po serii | `VmWindowsInput` z `screenshot_after: true` |
| wynik tekstowy programu albo stan plików | `VmWindowsExec` |
| obejrzenie zapisanego pliku PNG | `Read` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: 1–100 znaków spośród liter, cyfr, `.`, `_`, `@`, `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI, więc wywołania bez tego pola trafiają do tej samej maszyny. |
| `path` | string | nie | Plik PNG do zapisu na serwerze (do 4096 znaków). Domyślnie `$DANACO_SESSION/native/vm/screens/windows-<sesja>-ekran-<N>.png`. |
| `attach` | boolean | nie | Dołącza obraz PNG do danych wyniku, o ile plik ma najwyżej 3 000 000 bajtów; większy daje uwagę `obraz ponad limit załącznika`. Bez tego wynik podaje samą ścieżkę, wymiary i skrót. Domyślnie `false`. |
| `diff_since` | string | nie | Porównanie z poprzednim obrazem: `last` (ostatni pełny zrzut tej sesji maszyny, bez `region` i `scale`) albo ścieżka pliku PNG na serwerze; wynik dostaje dopisek `zmiana N% w x,y szer.xwys.` albo `zmiana 0%`. Domyślnie brak. |
| `region` | object | nie | Prostokąt obrazu do zachowania: `width` i `height` (wymagane, od 1) oraz `x` i `y` (od 0, domyślnie 0), w pikselach. Domyślnie cały obraz. |
| `scale` | number | nie | Skala zmniejszenia obrazu od 0.05 do 1, stosowana po wycięciu `region`. Domyślnie 1. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście (od 0); pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Kolejność przetwarzania: zapis pełnego zrzutu, porównanie `diff_since` na pełnym obrazie, potem wycięcie `region` i zmniejszenie `scale` zapisane w tym samym pliku. Wymiary i skrót w wyniku dotyczą pliku po zmniejszeniu. Wymiary ostatniego zapisanego zrzutu służą narzędziu `VmWindowsInput` do kontroli współrzędnych.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `windows`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmWindowsInfo` w `$DANACO_SESSION/native/vm/guides/windows.md`.

### Forma lokalna (`local`)

- Zrzut: klient VNC Code CLI (RFB 3.3, 3.7, 3.8) łączy się z portem VNC kontenera dockur (5900) opublikowanym na `127.0.0.1` (`DANACO_CODE_CLI_VM_LOCAL_BIND_ADDRESS`), bez hasła, limit 60 s (`DANACO_CODE_CLI_VM_LOCAL_WINDOWS_VNC_TIMEOUT_S`); obraz to PNG 8-bitowy RGBA, bok ekranu do 8192 px (`DANACO_CODE_CLI_VM_LOCAL_VNC_SCREEN_SIDE_MAX`).
- Błąd połączenia daje `zrzut ekranu nie powiódł się: <powód>` (na przykład `brak połączenia z 127.0.0.1:<port> (ECONNREFUSED)`) i kod 1. Limit operacji 120 s.
- Wymagania hosta Code CLI: `docker` albo `podman`, `/dev/kvm` z prawem odczytu i zapisu, co najmniej 2 wątki procesora, 4096 MB pamięci, 64 GB wolnego miejsca katalogu stanu, programy `ssh` i `ssh-keygen`; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"ekran"}`; obraz PNG przychodzi ramką `dane` (do 64 MB, `DANACO_CODE_CLI_VM_CLOUD_IMAGE_MAX_MB`). Brak obrazu w odpowiedzi daje błąd `usługa nie przesłała obrazu ekranu`.
- Nieudane nawiązanie połączenia jest ponawiane najwyżej 2 razy co 1000 ms (`DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRIES`, `DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRY_DELAY_MS`).
- Adres chmury `windows`: `DANACO_CODE_CLI_VM_CLOUD_WINDOWS_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_WINDOWS_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Zrzut do katalogu sesji:

```json
{}
```

```text
zrzut: $DANACO_SESSION/native/vm/screens/windows-abcd1234-ekran-1.png 1280x800 da1de61305e4
```

Porównanie z poprzednim zrzutem; zmienił się prostokąt 200x100 w punkcie 400,300:

```json
{ "diff_since": "last" }
```

```text
zrzut: $DANACO_SESSION/native/vm/screens/windows-abcd1234-ekran-2.png 1280x800 b3d3d40ce8ed; zmiana 1.95% w 400,300 200x100
```

Wycinek okna pomniejszony o połowę, zapisany we wskazanym pliku:

```json
{ "path": "/projekty/app/ekran.png", "region": { "x": 400, "y": 300, "width": 200, "height": 100 }, "scale": 0.5 }
```

```text
zrzut: /projekty/app/ekran.png 100x50 d72473380ffc
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud" }
```

```text
zrzut: $DANACO_SESSION/native/vm/screens/windows-abcd1234-ekran-1.png 1280x800 da1de61305e4
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local" }
```

```text
forma local niedostępna dla puli windows (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
- wirtualizacja KVM niedostępna: brak urządzenia /dev/kvm
forma cloud dostępna: wywołaj VmWindowsScreenshot ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca od razu, a wynik przychodzi zdarzeniem `result`; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie zapisuje plik PNG na serwerze i nie zmienia maszyny. Zapis pod własną ścieżką `path` nadpisuje istniejący plik bez podglądu i bez migawki; ścieżka domyślna w katalogu sesji jest zawsze nowa.
- Obraz nie trafia do kontekstu, dopóki nie ustawisz `attach: true`; do oceny, czy ekran się zmienił, wystarcza `diff_since`.
- Wymagana jest działająca sesja (`VmWindowsStart`); program z oknem uruchamia `VmWindowsExec` z `desktop: true`.
- Zrzut przesuwa termin samoczynnego zatrzymania sesji uruchomionej z `ttl_min`.
- Forma `local`: zrzut pobiera klient VNC Code CLI z portu 5900 kontenera opublikowanego na `127.0.0.1` pod portem efemerycznym.

## Pułapki i typowe błędy

- `EXIT 1 …` z komunikatem klienta maszyn — zrzut nieudany, na przykład sesja nie działa; sprawdź `VmWindowsStatus`.
- `zrzut: klient nie zapisał pliku <ścieżka>` — maszyna nie zwróciła obrazu; wynik jest błędem, ponów po chwili.
- `ERR unsupported_image: Pola region i scale wymagają obrazu PNG 8-bitowego bez przeplotu.` — zrzut został zapisany bez zmian pod podaną ścieżką; pomiń `region` i `scale`.
- Dopisek `brak poprzedniego zrzutu do porównania` przy `diff_since: "last"` oznacza pierwszy zrzut tej sesji maszyny; dopisek `obraz odniesienia nieczytelny` oznacza błędną ścieżkę pliku odniesienia, a `porównanie niedostępne dla tego wariantu PNG` obraz spoza PNG 8-bitowego bez przeplotu. Obrazy o różnych wymiarach dają `zmiana 100%` na całym obrazie.
- Zrzut z `region` albo `scale` zapisuje plik zmniejszony, ale granicą współrzędnych `VmWindowsInput` pozostaje rozdzielczość pełnego ekranu, a `diff_since: "last"` porównuje z ostatnim zrzutem pełnym (bez `region` i `scale`).
- Współrzędne akcji w `VmWindowsInput` odnoszą się do pełnego ekranu, a nie do wycinka `region`.

## Narzędzia powiązane

- `VmWindowsInput` — wysyła akcje myszy i klawiatury; z `screenshot_after: true` wykonuje zrzut po serii w tym samym wywołaniu.
- `VmWindowsExec` — uruchamia program z oknem (`desktop: true`) i podaje wyniki tekstowe, których nie trzeba odczytywać z obrazu.
- `Read` — odczytuje zapisany plik PNG, gdy obraz trzeba obejrzeć.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
