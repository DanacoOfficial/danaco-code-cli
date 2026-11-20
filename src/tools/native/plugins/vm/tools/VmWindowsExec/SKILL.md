---
name: vm-windows-exec
description: "Wykonanie polecenia PowerShell albo serii poleceń w działającej maszynie Windows (Windows 11) z wierszem stanu, kodem wyjścia i końcem wyjścia. Używaj, gdy pada „uruchom to na maszynie Windows”, „zbuduj na Windows”, „zainstaluj w maszynie”, „puść testy w czystym systemie”, „sprawdź, czy działa na Windows 11”, po uruchomieniu sesji narzędziem VmWindowsStart."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmWindowsExec
  plugin: vm
  version: "1.1.0"
---

# VmWindowsExec — polecenia PowerShell w maszynie Windows

## Do czego służy

`VmWindowsExec` wykonuje w maszynie `windows` (Windows 11) jedno polecenie PowerShell albo serię do 20 poleceń, w katalogu pracy `C:\praca`. Wynik to wiersz stanu `OK 0 <czas>`, `EXIT <kod> <czas>` albo `TIMEOUT 124 <czas>` i wyjście polecenia: najpierw standardowe, potem błędów. W serii każde polecenie ma własny blok z etykietą `[n/N]`, a pierwszy błąd przerywa serię.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| budowa, instalacja, test albo diagnoza w maszynie Windows | `VmWindowsExec` |
| kilka kroków po kolei z przerwaniem po błędzie | `VmWindowsExec` z `commands` |
| uruchomienie programu z oknem, widocznego na ekranie maszyny | `VmWindowsExec` z `desktop: true` |
| klikanie i pisanie w oknie programu | `VmWindowsInput` |
| polecenie na serwerze, bez maszyny | `PowerShell` |
| wysłanie plików do maszyny | `VmWindowsUpload` |
| pobranie wyników z maszyny | `VmWindowsGet` |
| uruchomienie maszyny przed pierwszym poleceniem | `VmWindowsStart` |
| odczyt skilla maszyny wymagany przed pierwszym poleceniem | `VmWindowsInfo` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: 1–100 znaków spośród liter, cyfr, `.`, `_`, `@`, `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI, więc wywołania bez tego pola trafiają do tej samej maszyny. |
| `command` | string | nie | Jedno polecenie PowerShell (do 20 000 znaków) wykonywane w katalogu pracy `C:\praca`; wyklucza `commands`. Domyślnie brak. |
| `commands` | array<string> | nie | Od 1 do 20 poleceń wykonywanych kolejno, każde osobnym uruchomieniem; pierwszy błąd przerywa serię; wyklucza `command`. Domyślnie brak. |
| `timeout_s` | integer | nie | Limit czasu jednego polecenia w sekundach, 1–7200. Domyślnie 1800. |
| `cwd` | string | nie | Katalog polecenia względem katalogu pracy maszyny, bez `..` i bez ścieżki bezwzględnej; ustawiany przez `Set-Location -LiteralPath` przed każdym poleceniem. Domyślnie katalog pracy. |
| `env` | object | nie | Zmienne środowiska `{nazwa: wartość}`; nazwa z liter, cyfr i `_`, nie od cyfry, wartość tekstowa. Domyślnie brak. |
| `stdin` | string | nie | Tekst do 1 000 000 znaków przekazywany na standardowe wejście każdego polecenia: polecenie działa w procesie potomnym PowerShell z wejściem z pliku tymczasowego, więc programy natywne i `[Console]::In` czytają ten tekst. Domyślnie brak. |
| `output` | `auto`, `head`, `tail`, `stderr`, `errors`, `none` | nie | Część wyjścia w wyniku: `auto` i `tail` zachowują koniec, `head` początek, `stderr` sam strumień błędów, `errors` wiersze zawierające `error`, `błąd`, `blad`, `fail`, `exception`, `traceback`, `fatal` albo `denied`, `none` sam wiersz stanu. Domyślnie `auto`. |
| `output_filter` | string | nie | Wyrażenie regularne (do 500 znaków); wynik zawiera tylko pasujące wiersze. Pomijane przy `output: "errors"`. Domyślnie brak. |
| `quiet_on_success` | boolean | nie | Przy kodzie wyjścia 0 zwraca sam wiersz stanu. Domyślnie `false`. |
| `progress_regex` | string | nie | Wyrażenie regularne z grupą 1 liczbową (do 200 znaków); trafienie w wierszu wyjścia standardowego (nie błędów) daje wpis `postęp N%` w zdarzeniach stanu. Domyślnie brak. |
| `desktop` | boolean | nie | Uruchamia polecenie w sesji pulpitu maszyny; potrzebne dla programu z oknem obsługiwanego przez ekran (`VmWindowsScreenshot`, `VmWindowsInput`). Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście (od 0); pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Wymagane jest dokładnie jedno z pól `command` i `commands`. Pola `cwd`, `env`, `stdin`, `timeout_s` i ustawienia wyjścia dotyczą każdego polecenia serii.

## Przykłady

Jedno polecenie; wyjście błędów stoi po wyjściu standardowym:

```json
{ "command": "npm install" }
```

```text
OK 0 3.1 s
ok
uwaga: brak pliku blokady
```

Seria przerwana na drugim poleceniu:

```json
{ "commands": ["npm install", "npm test", "npm run build"], "cwd": "src" }
```

```text
[1/3] OK 0 3.1 s
ok
uwaga: brak pliku blokady
[2/3] EXIT 1 4.2 s
FAIL src/main.test.ts
1 fail
pominięto 1 kolejnych poleceń
```

Polecenie czekające jest odrzucane przed uruchomieniem:

```json
{ "command": "Start-Sleep -Seconds 60" }
```

```text
ERR waiting_command: Polecenie czekające (start-sleep) jest odrzucane. Wynik każdego zadania w tle jest doręczany samoczynnie; nie odpytuj i nie wstrzymuj pracy.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca od razu, a wynik przychodzi zdarzeniem `result`; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wynik przychodzi po zakończeniu polecenia albo serii; długie polecenie nie blokuje pracy, a jego postęp podaje `progress_regex`.
- Wymagana jest działająca sesja (`VmWindowsStart`) i odczyt skilla maszyny (`VmWindowsInfo`).
- Polecenia czekające są odrzucane przed uruchomieniem: `Start-Sleep`, `Wait-Process`, `Get-Content -Wait` oraz pętle odpytujące.
- Narzędzie nie ma podglądu ani cofania: skutków polecenia w maszynie nie przywraca `Undo`. Maszyna jest odizolowana i znika po `VmWindowsStop`.
- Każde wykonane polecenie przesuwa termin samoczynnego zatrzymania sesji uruchomionej z `ttl_min`.

## Pułapki i typowe błędy

- `ERR skill_required: Skill maszyny maszyna-windows nie został odczytany w tej sesji. Najpierw wywołaj VmWindowsInfo.` — wykonaj `VmWindowsInfo` i ponów.
- `ERR waiting_command: Polecenie czekające (…) jest odrzucane.` — usuń czekanie; wynik przyjdzie sam.
- `ERR invalid_argument: Podaj dokładnie jedno z pól: command albo commands.` — podano oba pola albo żadne.
- `ERR invalid_argument: Pole cwd musi być ścieżką względną wobec katalogu pracy maszyny, bez „..”.`
- `ERR invalid_argument: timeout_s: najwyżej 7200` — dłuższą pracę podziel na etapy.
- `TIMEOUT 124 <czas>` — polecenie przekroczyło `timeout_s`; wynik jest oznaczony jako błąd.
- Polecenia serii i kolejne wywołania nie dzielą stanu: zmiana katalogu ani zmienna ustawiona w jednym poleceniu nie obowiązuje w następnym. Użyj `cwd` i `env` albo połącz kroki w jednym poleceniu.
- Polecenia wykonuje PowerShell w maszynie: składnia bash (`export`, `ls -la`) nie obowiązuje, a ścieżki serwera nie istnieją w maszynie.
- Program z oknem uruchomiony bez `desktop: true` nie działa w sesji pulpitu; do pracy z ekranem maszyny ustaw `desktop: true`.
- `output: "errors"` przy braku pasujących wierszy zwraca sam wiersz stanu; pełne wyjście nie jest wtedy zapisywane, więc ponów bez tego trybu.

## Narzędzia powiązane

- `VmWindowsInfo` — odczyt skilla maszyny wymagany przed pierwszym poleceniem; podaje limit czasu polecenia w puli.
- `VmWindowsUpload` — wysyła katalog z serwera do katalogu pracy, w którym działają polecenia.
- `VmWindowsGet` — pobiera pliki wytworzone przez polecenia.
- `VmWindowsStart` — uruchamia sesję, w której działają polecenia.
- `PowerShell` — wykonuje polecenia na serwerze; `VmWindowsExec` wykonuje je w odizolowanej maszynie.
- `VmWindowsInput` — steruje myszą i klawiaturą programu z oknem uruchomionego z `desktop: true`.
