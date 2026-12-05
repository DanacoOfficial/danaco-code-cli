---
name: vm-android-ui
description: "Elementy interfejsu na ekranie urządzenia Android z tekstem, identyfikatorem zasobu i współrzędnymi środka. Używaj, gdy pada „gdzie jest przycisk”, „co jest na ekranie aplikacji”, „znajdź pole hasła”, „czy pojawił się komunikat”, oraz przed każdym dotknięciem elementu."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmAndroidUi
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmAndroidUi/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


# VmAndroidUi — elementy interfejsu urządzenia Android

## Do czego służy

`VmAndroidUi` odczytuje drzewo interfejsu bieżącego ekranu urządzenia puli `android` i zwraca elementy klikalne oraz elementy z tekstem, po jednym w wierszu `tekst|id-zasobu x,y`, gdzie `x,y` to środek elementu gotowy dla akcji `tap`. Pierwszy wiersz podaje `elementy: K z N` i ścieżkę pełnego drzewa w `$DANACO_SESSION/native/vm/ui/work-N.txt`. Narzędzie niczego nie zmienia w urządzeniu.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| współrzędne przycisku albo pola przed dotknięciem | `VmAndroidUi` |
| czy na ekranie jest oczekiwany tekst | `VmAndroidUi` z `find` |
| wygląd ekranu, obraz, układ graficzny | `VmAndroidScreenshot` |
| dotknięcie, tekst, gest | `VmAndroidInput` |
| dziennik aplikacji i wyjątki | `VmAndroidLogcat` |
| pełne drzewo interfejsu ze wszystkimi atrybutami | `Read` na pliku ze ścieżki w wyniku |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `find` | string | nie | Wyrażenie regularne, od 1 do 200 znaków, bez rozróżniania wielkości liter; zawęża wynik do wierszy, w których pasuje tekst albo identyfikator. Domyślnie brak: wszystkie elementy klikalne i z tekstem. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Element bez tekstu, który nie jest klikalny, jest pomijany; element klikalny bez tekstu ma wiersz zaczynający się od `|`. Tekstem elementu jest jego napis, a przy braku napisu opis dostępności.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `android`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmAndroidInfo` w `$DANACO_SESSION/native/vm/guides/android.md`.

### Forma lokalna (`local`)

- `uiautomator dump` w urządzeniu: elementy z tekstem, opisem albo klikalne, ze środkiem i granicami, najwyżej 300 (`DANACO_CODE_CLI_VM_LOCAL_ANDROID_UI_MAX_ELEMENTS`).
- Limit operacji 120 s (`DANACO_CODE_CLI_TOOLS_VM_SHORT_TIMEOUT_S`).
- Wymagania hosta Code CLI: `docker` albo `podman`, `/dev/kvm` z prawem odczytu i zapisu, co najmniej 4 wątki procesora, 4096 MB pamięci i 24 GB wolnego miejsca katalogu stanu; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"ui"}`; drzewo elementów podaje chmura w polu `wynik`.
- Nieudane nawiązanie połączenia jest ponawiane najwyżej 2 razy co 1000 ms (`DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRIES`, `DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRY_DELAY_MS`).
- Adres chmury `android`: `DANACO_CODE_CLI_VM_CLOUD_ANDROID_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_ANDROID_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Wszystkie elementy klikalne i z tekstem (odpowiedź klienta z testów programu):

```json
{}
```

```text
elementy: 3 z 4; pełne drzewo: $DANACO_SESSION/native/vm/ui/work-42.txt
Zaloguj|pl.example.app:id/login 540,1200
Hasło|pl.example.app:id/pass 540,900
|pl.example.app:id/menu 50,60
```

Zawężenie wyrażeniem regularnym:

```json
{"find": "login|hasło"}
```

```text
elementy: 2 z 4; pełne drzewo: $DANACO_SESSION/native/vm/ui/work-43.txt
Zaloguj|pl.example.app:id/login 540,1200
Hasło|pl.example.app:id/pass 540,900
```

Niepoprawne wyrażenie:

```json
{"find": "("}
```

```text
ERR invalid_argument: Pole find nie jest poprawnym wyrażeniem regularnym.
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud" }
```

```text
elementy: 3 z 4; pełne drzewo: $DANACO_SESSION/native/vm/ui/work-42.txt
Zaloguj|pl.example.app:id/login 540,1200
Hasło|pl.example.app:id/pass 540,900
|pl.example.app:id/menu 50,60
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local" }
```

```text
forma local niedostępna dla puli android (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
- wirtualizacja KVM niedostępna: brak urządzenia /dev/kvm
forma cloud dostępna: wywołaj VmAndroidUi ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Narzędzie wyłącznie czyta ekran: nie dotyka interfejsu i nie zmienia stanu aplikacji.
- Pełna odpowiedź klienta trafia do pliku drzewa w katalogu sesji przy każdym wywołaniu; w wyniku są tylko wiersze elementów.
- Liczba `N` w `elementy: K z N` obejmuje wszystkie elementy drzewa, także pominięte.
- Forma `local`: drzewo pochodzi z `uiautomator dump`; stos przekazuje najwyżej 300 elementów (`DANACO_CODE_CLI_VM_LOCAL_ANDROID_UI_MAX_ELEMENTS`) z tekstem, opisem albo klikalnych, każdy ze środkiem i granicami.

## Pułapki i typowe błędy

- `ERR invalid_argument: Pole find nie jest poprawnym wyrażeniem regularnym.` — znaki specjalne (`(`, `[`, `+`, `?`) poprzedź ukośnikiem wstecznym.
- `elementy: 0 z N` — nic nie pasuje do `find` albo ekran nie ma elementów z tekstem (widok rysowany w całości, gra, mapa); użyj `VmAndroidScreenshot`.
- `EXIT 1 …` z komunikatem klienta — brak sesji albo interfejs niedostępny; sprawdź `VmAndroidStatus`.
- Współrzędne opisują ekran w chwili odczytu: po przewinięciu, zmianie ekranu albo obrocie odczytaj elementy ponownie przed dotknięciem.
- Elementy poza widocznym obszarem listy nie występują w wyniku; przewiń akcją `scroll` w `VmAndroidInput` i odczytaj ponownie.
- `find` dopasowuje cały wiersz `tekst|id-zasobu x,y`, więc wzorzec liczbowy może trafić we współrzędne.
- Gdy klient zwróci tekst zamiast danych strukturalnych, wynik zawiera jego wiersze bez przekształcenia.
- `ERR pool_not_assigned: Pula android nie należy do przydziału maszyn tego profilu.` — pula poza przydziałem profilu.

## Narzędzia powiązane

- `VmAndroidInput` — wykonuje dotknięcia w punktach podanych przez to narzędzie.
- `VmAndroidScreenshot` — zapisuje obraz ekranu, gdy liczy się wygląd, a nie tekst.
- `VmAndroidLogcat` — zwraca dziennik urządzenia; nie opisuje ekranu.
- `Read` — czyta plik pełnego drzewa interfejsu wskazany w wyniku.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
