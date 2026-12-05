---
name: vm-android-input
description: "Seria gestów i klawiszy na ekranie urządzenia Android z opcjonalnym zrzutem po serii. Używaj, gdy pada „kliknij przycisk w aplikacji”, „wpisz login na emulatorze”, „przewiń listę”, „naciśnij wstecz”, „przejdź przez ekran logowania”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmAndroidInput
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmAndroidInput/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


# VmAndroidInput — akcje na ekranie maszyny

## Do czego służy

`VmAndroidInput` wykonuje na ekranie maszyny puli `android` serię od 1 do 50 akcji w podanej kolejności: gesty dotyku, tekst i klawisze. Każda akcja jest wysyłana osobno, a pierwszy błąd przerywa serię. Wynik to `N/N akcji`, a z `screenshot_after` także wiersz zrzutu ekranu wykonanego po serii, z tymi samymi opcjami obrazu co `VmAndroidScreenshot`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| obsługa interfejsu: dotknięcia, gesty, tekst, klawisze | `VmAndroidInput` |
| akcje i zrzut ekranu po nich jednym wywołaniem | `VmAndroidInput` z `screenshot_after` |
| sam zrzut ekranu | `VmAndroidScreenshot` |
| współrzędne i teksty elementów przed dotknięciem | `VmAndroidUi` |
| uruchomienie aplikacji po nazwie pakietu | `VmAndroidRun` |
| polecenie w urządzeniu | `VmAndroidExec` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `actions` | array<object> | tak | Od 1 do 50 akcji wykonywanych kolejno; każda ma pole `action` i pola właściwe dla rodzaju akcji (tabela niżej). |
| `screenshot_after` | boolean | nie | Wykonuje zrzut ekranu po serii do katalogu sesji; wiersz zrzutu jest dopisywany do wyniku. Domyślnie `false`. |
| `attach` | boolean | nie | Dołącza obraz PNG do danych wyniku (pole `image`), o ile plik ma najwyżej 3 000 000 bajtów (`DANACO_CODE_CLI_TOOLS_VM_IMAGE_LIMIT_BYTES`); większy daje dopisek `; obraz ponad limit załącznika`. Dotyczy zrzutu z `screenshot_after`. Domyślnie `false`: wynik podaje ścieżkę, wymiary i skrót. |
| `diff_since` | string | nie | Porównanie z obrazem odniesienia: `last` (ostatni pełny zrzut ekranu tej sesji maszyny, wykonany bez `region` i `scale`) albo ścieżka pliku PNG na serwerze. Porównywany jest pełny zrzut, przed wycięciem i skalowaniem. Wynik dostaje dopisek `; zmiana N% w x,y SZERxWYS` albo `; zmiana 0%`. Dotyczy zrzutu z `screenshot_after`. Domyślnie brak. |
| `region` | object | nie | Prostokąt obrazu do zachowania w pikselach: `width` i `height` wymagane (od 1), `x` i `y` od 0, domyślnie 0. Dotyczy zrzutu z `screenshot_after`. Domyślnie cały obraz. |
| `scale` | number | nie | Skala zmniejszenia zapisanego obrazu, od 0.05 do 1. Dotyczy zrzutu z `screenshot_after`. Domyślnie 1. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Akcje puli `android` (pole `action`):

| Akcja | Pola | Działanie |
|---|---|---|
| `tap` | `x`, `y` | dotknięcie punktu |
| `swipe`, `drag` | `x`, `y`, `x2`, `y2` | przesunięcie palcem od punktu początkowego do końcowego |
| `scroll` | `x`, `y`, `direction`, `amount` | przewinięcie treści: gest z punktu o `amount` pikseli (domyślnie 400) w stronę przeciwną do `direction` (`up`, `down`, `left`, `right`; domyślnie `down`) |
| `type` | `text` | wpisanie tekstu w aktywnym polu |
| `key` | `key` | klawisz urządzenia; nazwy podaje skill maszyny (`wstecz`, `home`, `enter`) |

Współrzędne `x`, `y`, `x2`, `y2` to liczby całkowite od 0 do 10000 w pikselach ekranu. Schemat elementu `actions` zawiera wyłącznie pola używane przez akcje tej puli: `action`, `x`, `y`, `x2`, `y2`, `text`, `key`, `direction`, `amount`.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `android`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmAndroidInfo` w `$DANACO_SESSION/native/vm/guides/android.md`.

### Forma lokalna (`local`)

- Każda akcja to osobne żądanie z jednym gestem polecenia `input` urządzenia przez adb: `tap` odpowiada `input tap`, `swipe` i `drag` odpowiada `input swipe … 300`, `scroll`, potem przesunięcie o `amount` pikseli, `type` odpowiada `input text` (1–500 znaków ASCII), `key` odpowiada `input keyevent` (nazwy `enter`, `back`, `home`, `tab`, `del`, `menu`, `power`, `app_switch` i ich polskie odpowiedniki, `KEYCODE_…` albo kod liczbowy).
- Współrzędne od 0 do 8192 (`DANACO_CODE_CLI_VM_LOCAL_ANDROID_MAX_COORDINATE`); błąd gestu przerywa serię, a wynik podaje liczbę wykonanych akcji. Limit 60 s na gest.
- Wymagania hosta Code CLI: `docker` albo `podman`, `/dev/kvm` z prawem odczytu i zapisu, co najmniej 4 wątki procesora, 4096 MB pamięci i 24 GB wolnego miejsca katalogu stanu; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Każda akcja to osobny nagłówek `{"op":"sterowanie","akcje":[…]}` z jedną akcją: `klik [x, y]`, `przesun {od, do, ms: 300}` (także `drag` i `scroll`), `pisz`, `klawisz` (nazwa przekazywana bez zmian).
- Żądanie zmienia maszynę, więc nie jest ponawiane; brak połączenia daje kod 69 i treść `chmura <środowisko> nieosiągalna (<adres>): <powód>`. Odmowa chmury (ramka `koniec` z `ok: false`) daje kod 1 (`DANACO_CODE_CLI_VM_CLOUD_FAILURE_CODE`) z treścią pola `blad`.
- Adres chmury `android`: `DANACO_CODE_CLI_VM_CLOUD_ANDROID_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_ANDROID_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Po zrzucie pełnego ekranu: dotknięcie pola, tekst, klawisz i zrzut z oceną zmiany (odpowiedź zaślepki klienta na rejestrze narzędzi):

```json
{"actions": [{"action": "tap", "x": 540, "y": 120}, {"action": "type", "text": "jan@example.pl"}, {"action": "key", "key": "enter"}], "screenshot_after": true, "diff_since": "last"}
```

```text
3/3 akcji
zrzut: $DANACO_SESSION/native/vm/screens/android-abcd1234-ekran-2.png 1080x240 a5af1eaee395; zmiana 1.39% w 0,0 60x60
```

Przewinięcie i przesunięcie:

```json
{"actions": [{"action": "scroll", "x": 540, "y": 200, "direction": "down", "amount": 100}, {"action": "swipe", "x": 900, "y": 120, "x2": 100, "y2": 120}]}
```

```text
2/2 akcji
```

Błąd drugiej akcji przerywa serię:

```json
{"actions": [{"action": "tap", "x": 1, "y": 1}, {"action": "type", "text": "x"}, {"action": "key", "key": "home"}]}
```

```text
1/3 akcji; błąd w akcji 2 (type)
EXIT 1 1.2 s
pole nieaktywne
```

Punkt poza ekranem ostatniego zrzutu (1080x240):

```json
{"actions": [{"action": "tap", "x": 2000, "y": 10}]}
```

```text
ERR invalid_argument: Akcja tap: x=2000 poza ekranem 1080x240.
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "actions": [{"action": "tap", "x": 540, "y": 120}, {"action": "type", "text": "jan@example.pl"}, {"action": "key", "key": "enter"}], "screenshot_after": true, "diff_since": "last" }
```

```text
3/3 akcji
zrzut: $DANACO_SESSION/native/vm/screens/android-abcd1234-ekran-2.png 1080x240 a5af1eaee395; zmiana 1.39% w 0,0 60x60
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "actions": [{"action": "tap", "x": 540, "y": 120}, {"action": "type", "text": "jan@example.pl"}, {"action": "key", "key": "enter"}], "screenshot_after": true, "diff_since": "last" }
```

```text
forma local niedostępna dla puli android (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
- wirtualizacja KVM niedostępna: brak urządzenia /dev/kvm
forma cloud dostępna: wywołaj VmAndroidInput ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Seria jest sprawdzana w całości przed wysłaniem: błąd w dowolnej akcji odrzuca wywołanie i żadna akcja nie jest wykonywana.
- Współrzędne są porównywane z wymiarami ostatniego zrzutu ekranu tej sesji maszyny; przed pierwszym zrzutem granica nie jest sprawdzana.
- Akcji wykonanych w maszynie nie da się cofnąć; `Undo` ich nie obejmuje. Zrzut po serii trafia zawsze do katalogu sesji.
- Po błędzie klienta wynik podaje liczbę akcji wykonanych przed błędem i numer akcji, która zawiodła; zrzut nie jest wykonywany.
- Forma `local`: `type` przyjmuje tylko ASCII (do 500 znaków), a `key` nazwy `enter`, `wstecz`, `home`, `tab`, `del`, `menu`, `power`, `gora`, `dol`, `lewo`, `prawo`, `KEYCODE_…` albo kod liczbowy.

## Pułapki i typowe błędy

- `ERR invalid_argument: Akcja …: x=… poza ekranem SZERxWYS.` — punkt poza rozdzielczością pełnego ekranu z ostatniego zrzutu; zrzut z `region` albo `scale` tej granicy nie zmienia.
- `ERR invalid_argument: Akcja swipe wymaga pola x2 (liczba całkowita od 0).` — `swipe` i `drag` wymagają czterech współrzędnych, `tap` i `scroll` dwóch.
- `ERR invalid_argument: actions[0].action: dozwolone: tap, swipe, type, key, drag, scroll` — akcje myszy (`move`, `click`, `paste`, `key_combo`, `pause`) nie istnieją w puli `android`.
- `ERR invalid_argument: Akcja key wymaga pola key.` — to samo dotyczy `text` w akcji `type`; puste wartości są odrzucane.
- Według skilla maszyny wpisywanie przyjmuje od 1 do 500 znaków ASCII: tekst z polskimi znakami kończy się błędem klienta `EXIT`; schemat dopuszcza do 5000 znaków.
- Kierunek `scroll` opisuje ruch treści: `down` przesuwa palec w górę o `amount` pikseli, więc treść niżej wchodzi na ekran; ujemna współrzędna końca gestu jest zastępowana zerem.
- Nazwy klawiszy są przekazywane klientowi bez zmian; nazwa spoza zestawu ze skilla maszyny daje błąd klienta w wyniku serii.
- Interfejs potrzebuje czasu na reakcję: zrzut z `screenshot_after` może pokazać stan sprzed zakończenia animacji; w razie wątpliwości wykonaj kolejny zrzut osobnym wywołaniem.

## Narzędzia powiązane

- `VmAndroidScreenshot` — zapisuje ekran i wyznacza granicę współrzędnych dla akcji.
- `VmAndroidExec` — wykonuje polecenia w maszynie, gdy operacja nie wymaga ekranu.
- `VmAndroidUi` — podaje współrzędne środka elementów do akcji `tap`.
- `VmAndroidRun` — uruchamia aplikację bez szukania ikony na ekranie.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
