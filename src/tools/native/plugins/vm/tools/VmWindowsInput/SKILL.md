---
name: vm-windows-input
description: "Seria akcji myszy i klawiatury na ekranie maszyny Windows: ruch, kliknięcie, pisanie, wklejenie, klawisz, skrót klawiszowy i krótka pauza, z opcjonalnym zrzutem ekranu po serii. Używaj, gdy pada „kliknij w oknie”, „wpisz to w programie na Windows”, „naciśnij Enter”, „przeklikaj instalator”, „wciśnij Ctrl+S”, dla programu z oknem, którego nie da się obsłużyć poleceniem."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmWindowsInput
  plugin: vm
  version: "1.1.0"
---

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
| `key` | `key` (wymagane), np. `enter`, `tab`, `esc`, `f5` | naciska klawisz; nazwa jest zamieniana na małe litery |
| `key_combo` | `keys` (wymagane, 2–5 nazw), np. `["ctrl", "s"]` | naciska klawisze razem |
| `pause` | `seconds` (domyślnie 1) | krótka przerwa między akcjami: więcej niż 0 i najwyżej 1 s (limit Operatora) |

Schemat akcji zawiera wyłącznie pola używane przez akcje tej puli: `action`, `x`, `y`, `button`, `text`, `key`, `keys`, `seconds`.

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

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca od razu, a wynik przychodzi zdarzeniem `result`; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Akcje działają na żywym ekranie maszyny i nie mają podglądu ani cofania: `Undo` nie odwraca kliknięcia. Przed serią ustal współrzędne zrzutem `VmWindowsScreenshot`.
- Cała seria jest przesyłana naraz; przy błędzie wynik ma postać `0/N akcji potwierdzonych` i nie wiadomo, ile akcji maszyna wykonała.
- Narzędzie nie służy do czekania: `pause` dłuższa niż 1 s jest odrzucana.
- Wymagana jest działająca sesja (`VmWindowsStart`); program z oknem uruchamia `VmWindowsExec` z `desktop: true`.

## Pułapki i typowe błędy

- `ERR invalid_argument: Akcja click wymaga pól x i y albo wcześniejszej akcji move w tej samej serii.` — pozycja wskaźnika nie przechodzi między wywołaniami.
- `ERR invalid_argument: Akcja click: x=5000 poza ekranem 1280x800.` — współrzędna spoza rozdzielczości ostatniego zrzutu.
- `ERR invalid_argument: Akcja type przyjmuje do 500 znaków bez znaków sterujących.` — dłuższy albo wielowierszowy tekst wyślij akcją `paste`, a Enter akcją `key`.
- `ERR invalid_argument: Seria akcji może zawierać jedną akcję paste.` — kolejny tekst wklej następnym wywołaniem.
- `ERR waiting_command: Akcja pause może trwać najwyżej 1 s.` — zamiast czekać, wykonaj zrzut i oceń `diff_since`.
- `ERR invalid_argument: actions[0].action: dozwolone: move, click, type, paste, key, pause, key_combo` — akcje `scroll`, `drag` i `tap` nie istnieją w tej puli; przewijaj akcją `key`.
- `0/N akcji potwierdzonych` i `EXIT 1 …` — błąd klienta maszyn, np. brak sesji; przed ponowieniem wykonaj zrzut, bo część akcji mogła zadziałać.
- Bez wcześniejszego zrzutu w tej sesji maszyny współrzędne nie są sprawdzane; zrzut z `region` albo `scale` zachowuje jako granicę rozdzielczość pełnego ekranu.
- Pauza `seconds: 0` jest odrzucana przez schemat (`seconds: więcej niż 0`); pomiń akcję albo podaj na przykład 0.5.
- `ERR invalid_argument: Akcja click wymaga obu pól x i y albo żadnego z nich.` — kliknięcie z samą `x` albo samą `y`; podaj obie współrzędne.

## Narzędzia powiązane

- `VmWindowsScreenshot` — obraz ekranu i rozdzielczość, względem której sprawdzane są współrzędne; `screenshot_after` wykonuje ten sam zrzut po serii.
- `VmWindowsExec` — uruchamia program z oknem (`desktop: true`) i wykonuje wszystko, co da się zrobić poleceniem.
- `Read` — odczytuje plik PNG zrzutu, gdy trzeba obejrzeć ekran i ustalić współrzędne.
