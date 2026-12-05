---
name: vm-design-studio-input
description: "Seria akcji myszy i klawiatury na ekranie sandboxa projektowego z opcjonalnym zrzutem po serii. Używaj, gdy pada „kliknij w oknie programu”, „wpisz tekst w sandboxie”, „naciśnij Ctrl+S w studiu”, „wklej tekst do edytora”, „obsłuż okno dialogowe”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioInput
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmDesignStudioInput/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


# VmDesignStudioInput — akcje na ekranie maszyny

## Do czego służy

`VmDesignStudioInput` wykonuje na ekranie maszyny puli `design-studio` serię od 1 do 50 akcji w podanej kolejności: ruch wskaźnika, kliknięcia, tekst, klawisze i krótkie pauzy. Cała seria jest wysyłana jednym poleceniem. Wynik to `N/N akcji`, a z `screenshot_after` także wiersz zrzutu ekranu wykonanego po serii, z tymi samymi opcjami obrazu co `VmDesignStudioScreenshot`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| obsługa interfejsu: mysz i klawiatura w oknie programu | `VmDesignStudioInput` |
| akcje i zrzut ekranu po nich jednym wywołaniem | `VmDesignStudioInput` z `screenshot_after` |
| sam zrzut ekranu | `VmDesignStudioScreenshot` |
| operacja możliwa bez okna: konwersja, budowa, skrypt | `VmDesignStudioExec` |
| ocena efektu pracy po akcjach | `VmDesignStudioSheet` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Profil sandboxa, którego dotyczy wywołanie; przy kilku sandboxach otwartych w tej samej sesji wskazuje właściwy. Domyślnie brak. |
| `actions` | array<object> | tak | Od 1 do 50 akcji wykonywanych kolejno; każda ma pole `action` i pola właściwe dla rodzaju akcji (tabela niżej). |
| `screenshot_after` | boolean | nie | Wykonuje zrzut ekranu po serii do katalogu sesji; wiersz zrzutu jest dopisywany do wyniku. Domyślnie `false`. |
| `attach` | boolean | nie | Dołącza obraz PNG do danych wyniku (pole `image`), o ile plik ma najwyżej 3 000 000 bajtów (`DANACO_CODE_CLI_TOOLS_VM_IMAGE_LIMIT_BYTES`); większy daje dopisek `; obraz ponad limit załącznika`. Dotyczy zrzutu z `screenshot_after`. Domyślnie `false`: wynik podaje ścieżkę, wymiary i skrót. |
| `diff_since` | string | nie | Porównanie z obrazem odniesienia: `last` (ostatni pełny zrzut ekranu tej sesji maszyny, wykonany bez `region` i `scale`) albo ścieżka pliku PNG na serwerze. Porównywany jest pełny zrzut, przed wycięciem i skalowaniem. Wynik dostaje dopisek `; zmiana N% w x,y SZERxWYS` albo `; zmiana 0%`. Dotyczy zrzutu z `screenshot_after`. Domyślnie brak. |
| `region` | object | nie | Prostokąt obrazu do zachowania w pikselach: `width` i `height` wymagane (od 1), `x` i `y` od 0, domyślnie 0. Dotyczy zrzutu z `screenshot_after`. Domyślnie cały obraz. |
| `scale` | number | nie | Skala zmniejszenia zapisanego obrazu, od 0.05 do 1. Dotyczy zrzutu z `screenshot_after`. Domyślnie 1. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Akcje puli `design-studio` (pole `action`):

| Akcja | Pola | Działanie |
|---|---|---|
| `move` | `x`, `y` | ruch wskaźnika |
| `click` | `x`, `y`, `button` | kliknięcie: z `x` i `y` w podanym punkcie, bez nich w miejscu ostatniego `move` albo `click` tej serii, sama `x` albo sama `y` jest błędem; `button` 1 lewy (domyślnie), 3 prawy |
| `type` | `text` | wpisanie tekstu do 500 znaków, bez znaków sterujących |
| `paste` | `text` | wklejenie tekstu, także wielowierszowego; najwyżej raz w serii |
| `key` | `key` | klawisz, na przykład `enter`, `tab`, `esc`, `f5`; nazwa jest zamieniana na małe litery |
| `key_combo` | `keys` | skrót z 2–5 klawiszy wciskanych razem, na przykład `["ctrl", "s"]` |
| `pause` | `seconds` | krótka pauza między akcjami: więcej niż 0, domyślnie 1 s, najwyżej 1 s (`DANACO_CODE_CLI_TOOLS_VM_INPUT_PAUSE_MAX_S`) |

Współrzędne `x` i `y` to liczby całkowite od 0 do 10000 w pikselach ekranu. Schemat elementu `actions` zawiera wyłącznie pola używane przez akcje tej puli: `action`, `x`, `y`, `button`, `text`, `key`, `keys`, `seconds`.

Forma `local`: akcje wysyła klient VNC Code CLI na port x11vnc sandboxa opublikowany na `DANACO_CODE_CLI_VM_LOCAL_BIND_ADDRESS`, z hasłem sesji; `pause` odmierza zegar Code CLI. Klawisze łączy się `-` albo `+` (`ctrl-s`, `ctrl+s`), polskie znaki w `type` są wysyłane wprost, a `paste` jest wpisywane znak po znaku. Błąd `sterowanie nie powiodło się: … (wykonano N z M akcji)` oznacza, że serwer przyjął N akcji; zrób zrzut przed powtórzeniem reszty.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `design-studio`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmDesignStudioInfo` w `$DANACO_SESSION/native/vm/guides/design-studio.md`.

### Forma lokalna (`local`)

- Seria akcji jest wysyłana zdarzeniami RFB klienta VNC Code CLI (port x11vnc sandboxa, hasło sesji); `key_combo` to klawisz łączony `ctrl-s`, polskie znaki mają keysymy Unicode.
- Klient VNC sprawdza serię przed połączeniem: najwyżej 100 akcji (`DANACO_CODE_CLI_VM_LOCAL_VNC_MAX_ACTIONS`), współrzędne 0–8192, `type` do 500 znaków, `paste` do 20000 znaków, jeden `paste` na serię, `pause` do 30 s (próg narzędzia `DANACO_CODE_CLI_TOOLS_VM_INPUT_PAUSE_MAX_S` = 1 s), do 4 członów klawisza; błędna akcja odrzuca całą serię bez wysyłania.
- Przerwana seria daje `sterowanie nie powiodło się: <powód> (wykonano N z M akcji)` i kod 1. Wymagania hosta Code CLI: `docker` albo `podman` (bez KVM), co najmniej 2 wątki procesora, 4096 MB pamięci i 20 GB wolnego miejsca katalogu stanu; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"sterowanie","akcje":[…]}` z całą serią: `move` odpowiada `ruch [x, y]`, `click` odpowiada `klik [x, y]` albo `prawy [x, y]` (przycisk 3), `type` odpowiada `pisz`, `paste` odpowiada `wklej`, `key` i `key_combo` odpowiada `klawisz`, `pause` odpowiada `czekaj`.
- Limity akcji ustala chmura; limit operacji 300 s (`DANACO_CODE_CLI_TOOLS_VM_RUN_TIMEOUT_S`). Żądanie zmienia maszynę, więc nie jest ponawiane; brak połączenia daje kod 69 i treść `chmura <środowisko> nieosiągalna (<adres>): <powód>`.
- Adres chmury `design-studio`: `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Po zrzucie pełnego ekranu: kliknięcie, tekst, skrót zapisu i zrzut z oceną zmiany (odpowiedź zaślepki klienta na rejestrze narzędzi):

```json
{"profile": "web", "actions": [{"action": "click", "x": 200, "y": 60}, {"action": "type", "text": "Nagłówek"}, {"action": "key_combo", "keys": ["ctrl", "s"]}], "screenshot_after": true, "diff_since": "last"}
```

```text
3/3 akcji
zrzut: $DANACO_SESSION/native/vm/screens/design-studio-abcd1234-ekran-2.png 1920x1080 5c26261255df; zmiana 0.39% w 0,0 90x90
```

Ruch, kliknięcie prawym przyciskiem w tym miejscu, wklejenie tekstu wielowierszowego, klawisz i pauza:

```json
{"profile": "web", "actions": [{"action": "move", "x": 300, "y": 400}, {"action": "click", "button": 3}, {"action": "paste", "text": "wiersz 1\nwiersz 2"}, {"action": "key", "key": "Enter"}, {"action": "pause", "seconds": 0.5}]}
```

```text
5/5 akcji
```

Kliknięcie bez współrzędnych i bez wcześniejszego ruchu:

```json
{"actions": [{"action": "click"}]}
```

```text
ERR invalid_argument: Akcja click wymaga pól x i y albo wcześniejszej akcji move w tej samej serii.
```

Pauza dłuższa niż próg Operatora:

```json
{"actions": [{"action": "pause", "seconds": 30}]}
```

```text
ERR waiting_command: Akcja pause może trwać najwyżej 1 s. Wynik kolejnego wywołania jest doręczany samoczynnie; nie należy czekać w narzędziu.
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "profile": "web", "actions": [{"action": "click", "x": 200, "y": 60}, {"action": "type", "text": "Nagłówek"}, {"action": "key_combo", "keys": ["ctrl", "s"]}], "screenshot_after": true, "diff_since": "last" }
```

```text
3/3 akcji
zrzut: $DANACO_SESSION/native/vm/screens/design-studio-abcd1234-ekran-2.png 1920x1080 5c26261255df; zmiana 0.39% w 0,0 90x90
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "profile": "web", "actions": [{"action": "click", "x": 200, "y": 60}, {"action": "type", "text": "Nagłówek"}, {"action": "key_combo", "keys": ["ctrl", "s"]}], "screenshot_after": true, "diff_since": "last" }
```

```text
forma local niedostępna dla puli design-studio (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
forma cloud dostępna: wywołaj VmDesignStudioInput ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Seria jest sprawdzana w całości przed wysłaniem: błąd w dowolnej akcji odrzuca wywołanie i żadna akcja nie jest wykonywana.
- Współrzędne są porównywane z wymiarami ostatniego zrzutu ekranu tej sesji maszyny; przed pierwszym zrzutem granica nie jest sprawdzana.
- Akcji wykonanych w maszynie nie da się cofnąć; `Undo` ich nie obejmuje. Zrzut po serii trafia zawsze do katalogu sesji.
- Po błędzie klienta wynik zaczyna się od `0/N akcji potwierdzonych`: nie wiadomo, ile akcji zdążyło się wykonać; zrzut nie jest wykonywany.

## Pułapki i typowe błędy

- `ERR invalid_argument: Akcja …: x=… poza ekranem SZERxWYS.` — punkt poza rozdzielczością pełnego ekranu z ostatniego zrzutu; zrzut z `region` albo `scale` tej granicy nie zmienia.
- `ERR invalid_argument: Akcja click wymaga pól x i y albo wcześniejszej akcji move w tej samej serii.` — położenie wskaźnika nie przechodzi między wywołaniami.
- `ERR invalid_argument: actions[0].action: dozwolone: move, click, type, paste, key, pause, key_combo` — akcje dotyku (`tap`, `swipe`, `drag`, `scroll`) nie istnieją w tej puli; przeciągania myszą nie ma.
- `ERR invalid_argument: Akcja type przyjmuje do 500 znaków bez znaków sterujących.` — dłuższy albo wielowierszowy tekst wyślij akcją `paste`.
- `ERR invalid_argument: Seria akcji może zawierać jedną akcję paste.` — kolejny tekst wklej następnym wywołaniem.
- Pauza `seconds: 0` jest odrzucana przez schemat (`seconds: więcej niż 0`); pomiń akcję albo podaj na przykład 0.5.
- `ERR invalid_argument: Akcja click wymaga obu pól x i y albo żadnego z nich.` — kliknięcie z samą `x` albo samą `y`; podaj obie współrzędne.
- `ERR waiting_command: Akcja pause może trwać najwyżej 1 s.` — pauza służy do odstępu między akcjami, nie do czekania na wynik; na efekt długiej operacji reaguj kolejnym wywołaniem.
- `0/N akcji potwierdzonych` z `EXIT 1 …` — klient odrzucił serię (brak sesji albo ekranu); sprawdź `VmDesignStudioStatus` i stan ekranu zrzutem.
- Interfejs potrzebuje czasu na reakcję: zrzut z `screenshot_after` może pokazać stan sprzed zakończenia animacji; w razie wątpliwości wykonaj kolejny zrzut osobnym wywołaniem.

## Narzędzia powiązane

- `VmDesignStudioScreenshot` — zapisuje ekran i wyznacza granicę współrzędnych dla akcji.
- `VmDesignStudioExec` — wykonuje polecenia w maszynie, gdy operacja nie wymaga ekranu.
- `VmDesignStudioSheet` — zwraca arkusz podglądu z oceną efektu po akcjach.
- `VmDesignStudioPreview` — podaje adres podglądu ekranu na żywo dla człowieka.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
