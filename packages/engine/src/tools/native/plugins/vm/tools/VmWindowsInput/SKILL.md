---
name: vm-windows-input
description: "Seria akcji myszy i klawiatury na ekranie maszyny Windows: ruch, kliknięcie, pisanie, wklejenie, klawisz, skrót klawiszowy i krótka pauza, z opcjonalnym zrzutem ekranu po serii. Używaj, gdy pada „kliknij w oknie”, „wpisz to w programie na Windows”, „naciśnij Enter”, „przeklikaj instalator”, „wciśnij Ctrl+S”, dla programu z oknem, którego nie da się obsłużyć poleceniem."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmWindowsInput
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmWindowsInput/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# VmWindowsInput — akcje myszy i klawiatury na ekranie maszyny Windows

## Do czego służy

`VmWindowsInput` wysyła do ekranu maszyny `windows` (Windows 11) od 1 do 50 akcji myszy i klawiatury wykonywanych kolejno jednym przesłaniem. Wynik to `N/N akcji`, a z `screenshot_after` także wiersz zrzutu ekranu `zrzut: <ścieżka> <szer.>x<wys.> <skrót>` wykonanego po serii. Współrzędne są podawane w pikselach ekranu i sprawdzane względem rozdzielczości ostatniego zrzutu.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| kliknięcie, pisanie albo skrót klawiszowy w oknie programu | `VmWindowsInput` |
| akcje i od razu obraz ekranu po nich | `VmWindowsInput` z `screenshot_after: true` |
| sam obraz ekranu albo ocena zmiany | `VmWindowsScreenshot` |
| uruchomienie programu z oknem | `VmWindowsExec` z `desktop: true` |
| wszystko, co da się zrobić poleceniem (instalacja cicha, pliki, rejestr) | `VmWindowsExec` |
| obejrzenie zapisanego zrzutu | `Read` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: 1–100 znaków spośród liter, cyfr, `.`, `_`, `@`, `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI, więc wywołania bez tego pola trafiają do tej samej maszyny. |
| `actions` | array<object> | tak | Od 1 do 50 akcji wykonywanych kolejno; każda ma pole `action` i pola właściwe dla rodzaju (tabela niżej). |
| `screenshot_after` | boolean | nie | Wykonuje zrzut ekranu po serii akcji do pliku w katalogu sesji; parametry obrazu poniżej dotyczą tego zrzutu. Domyślnie `false`. |
| `attach` | boolean | nie | Dołącza obraz PNG do danych wyniku, o ile plik ma najwyżej 3 000 000 bajtów; większy daje uwagę `obraz ponad limit załącznika`. Bez tego wynik podaje samą ścieżkę, wymiary i skrót. Domyślnie `false`. |
| `diff_since` | string | nie | Porównanie z poprzednim obrazem: `last` (ostatni pełny zrzut tej sesji maszyny, bez `region` i `scale`) albo ścieżka pliku PNG na serwerze; wynik dostaje dopisek `zmiana N% w x,y szer.xwys.` albo `zmiana 0%`. Domyślnie brak. |
| `region` | object | nie | Prostokąt obrazu do zachowania: `width` i `height` (wymagane, od 1) oraz `x` i `y` (od 0, domyślnie 0), w pikselach. Domyślnie cały obraz. |
| `scale` | number | nie | Skala zmniejszenia obrazu od 0.05 do 1, stosowana po wycięciu `region`. Domyślnie 1. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście (od 0); pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Rodzaje akcji (pole `action`):

| Akcja | Pola | Działanie |
|---|---|---|
| `move` | `x`, `y` (wymagane, liczby całkowite od 0) | przesuwa wskaźnik |
| `click` | `x`, `y` (opcjonalne), `button` (`1` lewy, `3` prawy; domyślnie `1`) | klika; bez `x` i `y` w miejscu ostatniej akcji `move` albo `click` tej samej serii; sama `x` albo sama `y` jest błędem |
| `type` | `text` (wymagane) | pisze tekst do 500 znaków bez znaków sterujących, w tym bez końca wiersza |
| `paste` | `text` (wymagane, do 5000 znaków) | wkleja tekst, także wielowierszowy; najwyżej jedna akcja `paste` w serii |
| `key` | `key` (wymagane), na przykład `enter`, `tab`, `esc`, `f5` | naciska klawisz; nazwa jest zamieniana na małe litery |
| `key_combo` | `keys` (wymagane, 2–5 nazw), na przykład `["ctrl", "s"]` | naciska klawisze razem |
| `pause` | `seconds` (domyślnie 1) | krótka przerwa między akcjami: więcej niż 0 i najwyżej 1 s (limit Operatora) |

Schemat akcji zawiera wyłącznie pola używane przez akcje tej puli: `action`, `x`, `y`, `button`, `text`, `key`, `keys`, `seconds`.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `windows`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmWindowsInfo` w `$DANACO_SESSION/native/vm/guides/windows.md`.

### Forma lokalna (`local`)

- Seria akcji jest wysyłana zdarzeniami RFB klienta VNC Code CLI (port VNC kontenera dockur, bez hasła); `paste` przechodzi przez schowek pulpitu Windows (do 10 s, `DANACO_CODE_CLI_VM_LOCAL_WINDOWS_CLIPBOARD_WAIT_S`); `key_combo` to klawisz łączony `ctrl-s`, polskie znaki mają keysymy Unicode.
- Klient VNC sprawdza serię przed połączeniem: najwyżej 100 akcji (`DANACO_CODE_CLI_VM_LOCAL_VNC_MAX_ACTIONS`), współrzędne 0–8192, `type` do 500 znaków, `paste` do 20000 znaków, jeden `paste` na serię, `pause` do 30 s (próg narzędzia `DANACO_CODE_CLI_TOOLS_VM_INPUT_PAUSE_MAX_S` = 1 s), do 4 członów klawisza; błędna akcja odrzuca całą serię bez wysyłania.
- Przerwana seria daje `sterowanie nie powiodło się: <powód> (wykonano N z M akcji)` i kod 1. Wymagania hosta Code CLI: `docker` albo `podman`, `/dev/kvm` z prawem odczytu i zapisu, co najmniej 2 wątki procesora, 4096 MB pamięci, 64 GB wolnego miejsca katalogu stanu, programy `ssh` i `ssh-keygen`; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"sterowanie","akcje":[…]}` z całą serią: `move` odpowiada `ruch [x, y]`, `click` odpowiada `klik [x, y]` albo `prawy [x, y]` (przycisk 3), `type` odpowiada `pisz`, `paste` odpowiada `wklej`, `key` i `key_combo` odpowiada `klawisz`, `pause` odpowiada `czekaj`.
- Limity akcji ustala chmura; limit operacji 300 s (`DANACO_CODE_CLI_TOOLS_VM_RUN_TIMEOUT_S`). Żądanie zmienia maszynę, więc nie jest ponawiane; brak połączenia daje kod 69 i treść `chmura <środowisko> nieosiągalna (<adres>): <powód>`.
- Adres chmury `windows`: `DANACO_CODE_CLI_VM_CLOUD_WINDOWS_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_WINDOWS_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Kliknięcie, wpisanie tekstu i klawisz Enter:

```json
{ "actions": [ { "action": "click", "x": 640, "y": 400 }, { "action": "type", "text": "notepad" }, { "action": "key", "key": "enter" } ] }
```

```text
3/3 akcji
```

Skrót klawiszowy ze zrzutem po serii i oceną zmiany ekranu:

```json
{ "actions": [ { "action": "key_combo", "keys": ["ctrl", "s"] }, { "action": "pause", "seconds": 1 } ], "screenshot_after": true, "diff_since": "last" }
```

```text
2/2 akcji
zrzut: $DANACO_SESSION/native/vm/screens/windows-abcd1234-ekran-4.png 1280x800 b3d3d40ce8ed; zmiana 0%
```

Współrzędna poza ekranem ostatniego zrzutu:

```json
{ "actions": [ { "action": "click", "x": 5000, "y": 10 } ] }
```

```text
ERR invalid_argument: Akcja click: x=5000 poza ekranem 1280x800.
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "actions": [{"action": "click", "x": 640, "y": 400}, {"action": "type", "text": "notepad"}, {"action": "key", "key": "enter"}] }
```

```text
3/3 akcji
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "actions": [{"action": "click", "x": 640, "y": 400}, {"action": "type", "text": "notepad"}, {"action": "key", "key": "enter"}] }
```

```text
forma local niedostępna dla puli windows (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
- wirtualizacja KVM niedostępna: brak urządzenia /dev/kvm
forma cloud dostępna: wywołaj VmWindowsInput ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca od razu, a wynik przychodzi zdarzeniem `result`; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Akcje działają na żywym ekranie maszyny i nie mają podglądu ani cofania: `Undo` nie odwraca kliknięcia. Przed serią ustal współrzędne zrzutem `VmWindowsScreenshot`.
- Cała seria jest przesyłana naraz; przy błędzie wynik ma postać `0/N akcji potwierdzonych` i nie wiadomo, ile akcji maszyna wykonała.
- Narzędzie nie służy do czekania: `pause` dłuższa niż 1 s jest odrzucana.
- Wymagana jest działająca sesja (`VmWindowsStart`); program z oknem uruchamia `VmWindowsExec` z `desktop: true`.
- Forma `local`: akcje wysyła klient VNC Code CLI na port 5900 kontenera; `paste` (jedna na wywołanie) przechodzi przez schowek pulpitu i `ctrl-v`. Klawisze łączy się `-` albo `+` (`ctrl-s`, `ctrl+s`), a polskie znaki w `type` są wysyłane wprost. Błąd `sterowanie nie powiodło się: … (wykonano N z M akcji)` oznacza, że serwer przyjął N akcji.

## Pułapki i typowe błędy

- `ERR invalid_argument: Akcja click wymaga pól x i y albo wcześniejszej akcji move w tej samej serii.` — pozycja wskaźnika nie przechodzi między wywołaniami.
- `ERR invalid_argument: Akcja click: x=5000 poza ekranem 1280x800.` — współrzędna spoza rozdzielczości ostatniego zrzutu.
- `ERR invalid_argument: Akcja type przyjmuje do 500 znaków bez znaków sterujących.` — dłuższy albo wielowierszowy tekst wyślij akcją `paste`, a Enter akcją `key`.
- `ERR invalid_argument: Seria akcji może zawierać jedną akcję paste.` — kolejny tekst wklej następnym wywołaniem.
- `ERR waiting_command: Akcja pause może trwać najwyżej 1 s.` — zamiast czekać, wykonaj zrzut i oceń `diff_since`.
- `ERR invalid_argument: actions[0].action: dozwolone: move, click, type, paste, key, pause, key_combo` — akcje `scroll`, `drag` i `tap` nie istnieją w tej puli; przewijaj akcją `key`.
- `0/N akcji potwierdzonych` i `EXIT 1 …` — błąd klienta maszyn, na przykład brak sesji; przed ponowieniem wykonaj zrzut, bo część akcji mogła zadziałać.
- Bez wcześniejszego zrzutu w bieżącej sesji maszyny współrzędne nie są sprawdzane; zrzut z `region` albo `scale` zachowuje jako granicę rozdzielczość pełnego ekranu.
- Pauza `seconds: 0` jest odrzucana przez schemat (`seconds: więcej niż 0`); pomiń akcję albo podaj na przykład 0.5.
- `ERR invalid_argument: Akcja click wymaga obu pól x i y albo żadnego z nich.` — kliknięcie z samą `x` albo samą `y`; podaj obie współrzędne.

## Narzędzia powiązane

- `VmWindowsScreenshot` — obraz ekranu i rozdzielczość, względem której sprawdzane są współrzędne; `screenshot_after` wykonuje ten sam zrzut po serii.
- `VmWindowsExec` — uruchamia program z oknem (`desktop: true`) i wykonuje wszystko, co da się zrobić poleceniem.
- `Read` — odczytuje plik PNG zrzutu, gdy trzeba obejrzeć ekran i ustalić współrzędne.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
