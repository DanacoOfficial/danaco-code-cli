---
name: power-shell
description: "Wykonuje polecenie PowerShell (`pwsh`) na hoście sesji jako zadanie w tle, w trwałym procesie sesji terminala (zmienne, funkcje, środowisko, katalog i obiekty żywe między wywołaniami), ze strażnicą poleceń czekających, interaktywnych oraz zmieniających pliki. Używaj, gdy pada „uruchom skrypt ps1”, „wykonaj cmdlet”, „sprawdź to w pwsh”, „przetwórz obiekty potokiem”, „uruchom moduł PowerShell”."
license: "Plik LICENSE pluginu terminal"
metadata:
  tool: PowerShell
  plugin: terminal
  version: "1.1.0"
---

# PowerShell — polecenie pwsh w sesji terminala

## Do czego służy

`PowerShell` wykonuje polecenie `pwsh` na hoście sesji jako zadanie w tle i zwraca wiersz stanu (`OK`, `ERRORS n`, `EXIT n`, `SIG nazwa`, `TIMEOUT` albo `STOP`) z czasem i licznikami oraz dobrany fragment wyjścia. Polecenia sesji wykonuje jeden trwały proces, więc zmienne, funkcje, środowisko, katalog i obiekty żywe pozostają między wywołaniami. Przed uruchomieniem strażnica ocenia tekst polecenia: polecenia czekające, interaktywne oraz masową edycję i usuwanie odrzuca, a nadpisanie istniejącego pliku wstrzymuje alarmem.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| cmdlety, skrypty `.ps1`, moduły PowerShell, potoki obiektów na hoście sesji | `PowerShell` |
| polecenia bash, budowanie, testy, programy wiersza poleceń | `Bash` |
| PowerShell w systemie Windows (rejestr, usługi, programy `.exe`) | `VmWindowsExec` |
| odczyt pliku | `Read` (zamiast `Get-Content`) |
| zmiana treści pliku, także zamiana w wielu plikach | `Edit` (zamiast potoku `-replace` z `Set-Content`) |
| zapis całego pliku | `Write` (zamiast `Set-Content`, `Out-File` na istniejący plik) |
| usunięcie plików i katalogów | `Delete` (zamiast `Remove-Item`) |
| stan, wyjście, zatrzymanie albo ponowienie uruchomionego polecenia | `Work` |
| śledzenie wyjścia długiego polecenia | `Monitor` (zamiast `Get-Content -Wait`) |
| czynność o wyznaczonej porze albo co pewien czas | `CronCreate` (zamiast `Start-Sleep` i pętli) |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry. Wymagany jest wyłącznie `command` (do 100000 znaków i 120000 bajtów).

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `command` | string | tak | Polecenie PowerShell do wykonania. Domyślnie brak (wymagany). |
| `cwd` | string | nie | Katalog jednorazowego wykonania; stan sesji terminala pozostaje bez zmian. Domyślnie katalog sesji terminala. |
| `timeout_s` | integer | nie | Limit czasu polecenia w sekundach; po nim polecenie jest zatrzymywane, a wynik niesie stan TIMEOUT. Domyślnie limit Operatora, a bez niego 3600. |
| `timeout` | integer | nie | Limit czasu polecenia w milisekundach (równoważnik timeout_s). Domyślnie limit Operatora, a bez niego 3 600 000. |
| `session_name` | string | nie | Nazwa sesji terminala; inna nazwa daje niezależny stan (katalog, zmienne, funkcje). Domyślnie main. |
| `restart` | boolean | nie | Czyści stan sesji terminala przed poleceniem. Domyślnie false. |
| `stdin` | string | nie | Tekst przekazany poleceniu na standardowe wejście, do 1000000 znaków; czytają ją wyłącznie programy zewnętrzne uruchomione w poleceniu, kod PowerShell jej nie widzi. Domyślnie brak (wejście zamknięte). |
| `env` | object | nie | Dodatkowe zmienne środowiska {nazwa: wartość} z listy dozwolonej Operatora (DANACO_SESSION, TMPDIR); bez poświadczeń; stan sesji pozostaje bez zmian. Domyślnie brak. |
| `max_output_chars` | integer | nie | Najwyższa liczba znaków wyniku w kontekście (równoważnik max_chars). Domyślnie 1000. |
| `tail` | boolean | nie | Zwraca koniec wyjścia; równoważne output=tail, gdy output jest pominięty. Domyślnie false. |
| `merge_stderr` | boolean | nie | Zapisuje stderr razem ze stdout w kolejności zdarzeń. Domyślnie false. |
| `description` | string | nie | Krótki opis polecenia; służy jako label, gdy label jest pominięty. Domyślnie brak. |
| `label` | string | nie | Etykieta zadania widoczna w wykazie zadań i w zdarzeniach stanu. Domyślnie początek description. |
| `output` | `auto`, `head_tail`, `head`, `tail`, `stderr`, `errors`, `summary`, `none` | nie | Tryb wyjścia w wyniku: auto (koniec wyjścia, a przy błędzie wiersze błędów z otoczeniem), head_tail, head, tail, stderr, errors, summary (sam wiersz stanu z licznikami) albo none. Domyślnie auto. |
| `output_filter` | string | nie | Wyrażenie regularne; wynik zawiera tylko pasujące wiersze, a wiersz stanu liczbę trafień. Domyślnie brak. |
| `filter_context` | integer | nie | Liczba wierszy otoczenia wokół trafień output_filter. Domyślnie 0. |
| `dedupe_lines` | boolean | nie | Zwija kolejne identyczne wiersze do postaci wiersz (×N). Domyślnie true. |
| `quiet_on_success` | boolean | nie | Przy kodzie wyjścia 0 zwraca sam wiersz stanu. Domyślnie true dla poleceń budowania i instalacji z listy Operatora, w pozostałych false. |
| `max_mem_mb` | integer | nie | Limit pamięci wirtualnej polecenia w MB, nie większy od limitu Operatora; 0 oznacza limit Operatora. Domyślnie 0. |
| `max_cpu_s` | integer | nie | Limit czasu CPU polecenia w sekundach, nie większy od limitu Operatora; 0 oznacza limit Operatora. Domyślnie 0. |
| `nice` | integer | nie | Obniżenie priorytetu polecenia (nice), nie mniejsze od wartości Operatora. Domyślnie 0. |
| `progress_regex` | string | nie | Wyrażenie regularne z grupą 1 liczbową, przykład: (\d+)%; ostatnie trafienie daje procent postępu w zdarzeniach stanu długiego zadania. Domyślnie wartość DANACO_TOOLS_TERMINAL_PROGRESS_REGEX (pusta: postępem jest ostatni wiersz wyjścia). |
| `summary_regex` | string albo array | nie | Wyrażenia regularne, których ostatnie trafienia trafiają do wiersza stanu, przykład: ["\\d+ pass", "\\d+ fail"]. Domyślnie brak. |
| `intended` | array<string> | nie | Cele nadpisania albo porzucenia zmian wymienione w alarmie strażnicy, potwierdzone jako zamierzone; ich stan sprzed polecenia trafia do migawki cofanej przez Undo. Domyślnie brak. |
| `notify` | `exit`, `error`, `none` | nie | Zdarzenie końcowe polecenia: exit (zawsze), error (tylko wynik inny niż powodzenie) albo none (bez zdarzenia końcowego; wynik zostaje w pliku sesji i w wykazie Work). Odrzucenie, alarm strażnicy oraz zdarzenia timera długiego zadania przychodzą zawsze. Domyślnie wartość DANACO_TOOLS_TERMINAL_NOTIFY (exit). |
| `timer_interval_s` | integer | nie | Okres zdarzeń stanu tego polecenia w sekundach po przekroczeniu progu długiego zadania, w granicach ustawionych przez Operatora (domyślnie od 10 do 600). Domyślnie okres Operatora (60). |
| `changed_files` | boolean | nie | Dodaje wykaz plików repozytorium git zmienionych przez polecenie. Domyślnie wartość DANACO_TOOLS_TERMINAL_CHANGED_FILES (false). |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet (sam wiersz stanu przy powodzeniu), normal albo verbose (dodatkowo ścieżki plików wyjścia). Domyślnie normal. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json (dane strukturalne). Domyślnie text. |
| `fields` | array<string> | nie | Nazwy pól danych strukturalnych do zwrócenia zamiast pełnego wyniku. Domyślnie wszystkie. |
| `on_error` | `continue`, `stop` | nie | Wartość $ErrorActionPreference: continue (błąd niekończący nie przerywa polecenia) albo stop (pierwszy błąd przerywa). Domyślnie continue. |

Znaczenie wartości i zależności:

- `on_error`: `continue` (domyślnie) — błąd niekończący nie przerywa polecenia, wiersz stanu to `ERRORS n`, a kod wyjścia pozostaje 0; `stop` — pierwszy błąd przerywa polecenie ze stanem `EXIT 1`.
- Kod wyjścia programu zewnętrznego wywołanego jako ostatni staje się stanem polecenia: `bash -c 'exit 3'` daje `EXIT 3`. Wyjątek (`throw`) daje `EXIT 1`.
- `session_name`, `restart`: sesja `main` jest wspólna dla wywołań bez `session_name`; sesja bez własnego katalogu zaczyna w katalogu sesji `Bash` o tej samej nazwie. `restart: true` kończy proces sesji i czyści jej stan.
- `cwd`, `env`: polecenie jednorazowe w osobnej przestrzeni wykonania; dostaje kopię zmiennych i funkcji sesji, a jego przypisania, funkcje, katalog i środowisko nie wracają do sesji. Zmiana wnętrza obiektu sesji (dodanie elementu do listy) jest jednak widoczna w sesji. Parametr `env` przyjmuje wyłącznie nazwy z listy Operatora (domyślnie `DANACO_SESSION`, `TMPDIR`); inną zmienną ustawia się w poleceniu: `$env:NAZWA = 'wartość'`.
- `stdin`: treść trafia na standardowe wejście programów zewnętrznych (`cat`, `python3`); zmienna `$input` jej nie zawiera. Polecenie ze `stdin`, `max_mem_mb`, `max_cpu_s` albo `nice` wykonuje osobny proces ze stanem sesji odtworzonym z migawki (start około 0,3 s zamiast kilku milisekund).
- `output`, `output_filter`, `filter_context`, `summary_regex`, `quiet_on_success`, `notify`, `intended`, `format` i `fields` działają jak w narzędziu `Bash`: tryb `auto` pokazuje przy powodzeniu koniec wyjścia, a przy błędzie wiersze błędów z otoczeniem; `intended` przyjmuje klucze z wiersza „Kontynuacja wymaga powtórzenia wywołania z intended: […]”.
- Proces sesji bez polecenia przez 900 s jest kończony; stan zostaje w migawce i wraca przy następnym poleceniu.

## Polecenia odrzucane przez strażnicę

Strażnica ocenia tekst polecenia przed uruchomieniem; polecenie odrzucone nie wykonuje żadnej części.

| Grupa | Rozpoznawane | Odpowiedź | Co zamiast |
|---|---|---|---|
| czekające: wstrzymanie | `Start-Sleep`, `[Threading.Thread]::Sleep`, `[Threading.Tasks.Task]::Delay`, `timeout /t` | `ERR waiting_command` | nic: wynik zadania przychodzi sam zdarzeniem `result`; czynność o wyznaczonej porze zleca `CronCreate` |
| czekające: oczekiwanie na proces albo plik | cmdlety `Wait-…` (np. `Wait-Process`), `Start-Process -Wait`, `.WaitForExit()`, `Get-Content -Wait`, `ReadKey()`, `[Console]::In.ReadToEnd()` | `ERR waiting_command` | program uruchomiony wprost w poleceniu (zadanie trwa do jego końca); wyjście śledzi `Monitor`, stan podaje `Work` |
| czekające: pętle | `while ($true)`, `for (;;)`, pętle `while` i `until` z `Test-Path`, `Get-Process`, `Test-Connection`, `Invoke-WebRequest` w warunku | `ERR waiting_command` | jedno sprawdzenie stanu; powtarzanie zleca `CronCreate` z `schedule` |
| interaktywne: pytanie o wartość | `Read-Host`, `Get-Credential`, `Out-GridView`, `Enter-PSSession`, `Show-Command`, `pause`, `$Host.UI.ReadLine()`, `$Host.UI.PromptForChoice()` | `ERR interactive_command` | wartość w poleceniu (zmienna albo argument) |
| interaktywne: potwierdzenie | opcja `-Confirm` | `ERR interactive_command` | pominięcie `-Confirm` albo `-Confirm:$false` |
| interaktywne: programy terminalowe | `vim`, `less`, `top`, `ssh` bez polecenia i pozostałe z listy narzędzia `Bash` | `ERR interactive_command` | `Edit`, `Read`, wariant nieinteraktywny z podpowiedzi |
| masowa edycja | potok `-replace` z `Set-Content` na ten sam plik; programy zewnętrzne `sed -i`, `perl -pi`, `ruby -i`, `awk -i inplace`, `ex -sc` | `ERR destructive_command` | `Edit` (zamiana masowa z podglądem i cofaniem) |
| usuwanie | `Remove-Item` (także aliasy `rm`, `del`, `erase`, `ri`, `rd`, `rmdir` oraz `-Recurse`), także na końcu potoku; programy zewnętrzne `find -delete`, `find -exec rm`, `xargs rm`, `unlink`, `shred`, `git rm`, `rsync --delete` | `ERR destructive_command` | `Delete` (kosz sesji, cofnięcie przez `Undo`) |
| nadpisanie pliku | `Set-Content`, `Out-File`, `Tee-Object` bez `-Append`, `>` na istniejący plik, `Copy-Item` na istniejący plik, `Move-Item -Force`, programy zewnętrzne `truncate`, `dd of=` | `!!! ALARM`, polecenie nieuruchomione | `Write` albo `Edit`; świadome nadpisanie: ponowienie z `intended` |
| porzucenie zmian | `git reset --hard`, `git checkout -- plik` | `!!! ALARM` | `Undo`, narzędzia rodziny `Git`; świadomie: `intended: ["git-discard"]` |
| ścieżka chroniona | `$env:HOME/.ssh/id_rsa`, `.env`, wnętrze `.git`, obszary chronione katalogu sesji | `ERR protected_path` | brak; dostęp jest zamknięty polityką |

Reguły uzupełniające:

- Utworzenie nowego pliku (`Out-File`, `>`) i dopisanie (`Add-Content`, `>>`) są dozwolone; dopisanie do istniejącego pliku zapisuje migawkę (`migawka op-N` w wierszu stanu).
- Cele w katalogach roboczych (`$TMPDIR`, `/tmp`, `/var/tmp`) nie podlegają strażnicy plików.
- Polecenie potwierdzone przez `intended` zapisuje stan plików sprzed uruchomienia; cofa je `Undo`.
- Pętla skończona, której treść jest samym napisem (`foreach ($i in 1..3) { "wiersz $i" }`), wykonuje się i wypisuje napisy. Odrzucana jako `pętla zajęta bez polecenia w treści` jest pętla o treści pustej (`foreach ($i in 1..3) { }`); pętla bez końca i pętla odpytująca są odrzucane także z napisem w treści.
- Błąd składni polecenia ma postać `Syntax error: At line:1 char:N` z fragmentem polecenia i opisem, a `Write-Error` na poziomie polecenia postać `Write-Error: treść`; treść błędu nie zawiera wierszy kodu prowadzącego polecenie.

## Przykłady

Stan sesji między wywołaniami (dwa kolejne wywołania):

```json
{ "command": "$x = 41; function Add-One($n) { $n + 1 }; Add-One $x" }
```

```text
OK 0.4s 1L
42
```

```json
{ "command": "\"x=$x\"; Get-ChildItem Env:TMPDIR | Select-Object -ExpandProperty Name" }
```

```text
OK 0.0s 2L
x=41
TMPDIR
```

Potok obiektów:

```json
{ "command": "1..3 | ForEach-Object { [pscustomobject]@{ n = $_; kw = $_ * $_ } } | ConvertTo-Json -Compress" }
```

```text
OK 0.0s 1L
[{"n":1,"kw":1},{"n":2,"kw":4},{"n":3,"kw":9}]
```

Błąd niekończący w danych strukturalnych (stan `ERRORS`, kod wyjścia 0):

```json
{ "command": "Get-Item brak.txt; 'dalej'", "format": "json", "fields": ["state", "exit_code", "errors", "output"] }
```

```text
{"state":"ERRORS","exit_code":0,"errors":1,"output":"Get-Item: Cannot find path '/usr/brak.txt' because it does not exist.\ndalej"}
```

Treść na standardowe wejście programu zewnętrznego:

```json
{ "command": "cat | wc -l", "stdin": "a\nb\nc\n" }
```

```text
OK 0.3s 1L
3
```

Polecenie czekające:

```json
{ "command": "Start-Sleep -Seconds 10; Get-Date" }
```

```text
ERR waiting_command: Polecenie czekające (start-sleep) jest odrzucane. Wynik każdego zadania w tle jest doręczany samoczynnie; nie odpytuj i nie wstrzymuj pracy.
```

Polecenie interaktywne:

```json
{ "command": "$name = Read-Host 'Nazwa'" }
```

```text
ERR interactive_command: Polecenie interaktywne jest odrzucane. Wartość przekaż w poleceniu (zmienna albo argument); parametr stdin trafia wyłącznie do programów zewnętrznych.
```

Masowa edycja i usuwanie:

```json
{ "command": "(Get-Content cfg.ini) -replace 'a','b' | Set-Content cfg.ini" }
```

```text
ERR destructive_command: Polecenie odrzucone: edycja pliku potokiem -replace | Set-Content — (Get-Content cfg.ini) -replace 'a','b' | Set-Content cfg.ini. Zmianę treści wielu plików wykonuje Edit (zamiana masowa z podglądem).
```

```json
{ "command": "Remove-Item -Recurse -Force logs" }
```

```text
ERR destructive_command: Polecenie odrzucone: usuwanie drzewa katalogów (Remove-Item -Recurse) — Remove-Item -Recurse -Force logs. Pliki i katalogi usuwa Delete (kosz sesji, cofnięcie przez Undo).
```

Nadpisanie istniejącego pliku: alarm, potem świadome ponowienie:

```json
{ "command": "Set-Content -Path cfg.ini -Value 'a = 2'" }
```

```text
!!! ALARM: POLECENIE ZMIENIA ALBO USUWA PLIKI POZA NARZĘDZIAMI EDYCJI !!!
  - nadpisanie treści pliku (Set-Content, Out-File): Set-Content -Path cfg.ini -Value 'a = 2'
Cele: cfg.ini
!!!
Polecenie nie zostało uruchomione. Plik zapisuje Write, a zmienia Edit.
Kontynuacja wymaga powtórzenia wywołania z intended: ["cfg.ini"].
```

```json
{ "command": "Set-Content -Path cfg.ini -Value 'a = 2'", "intended": ["cfg.ini"] }
```

```text
OK 0.0s migawka op-1 (cofnięcie: Undo)
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Nie ma parametru oczekiwania; po 60 s przychodzi zdarzenie `timer`, potem co 60 s `status` (okres zmienia `timer_interval_s`).
- Do kontekstu trafia najwyżej 1000 znaków (`max_chars` albo `max_output_chars`), cięte na granicach wierszy. Pełne wyjście leży w `$DANACO_SESSION/native/work/`, a wynik w `$DANACO_SESSION/native/results/work-N.txt`.
- Nadpisanie istniejącego pliku i porzucenie zmian gita dają `!!! ALARM` bez uruchomienia. Ponowienie z `intended` zapisuje migawkę `op-N`, którą cofa `Undo`.
- Polecenia jednej sesji wykonują się po kolei. Polecenie z `cwd` albo `env` nie zmienia stanu sesji; `exit`, limit czasu i zatrzymanie kończą proces sesji, a następne polecenie dostaje stan z ostatniej migawki.
- Katalogi `$TMPDIR`, `/tmp` i `/var/tmp` są zwolnione ze strażnicy plików.

## Pułapki i typowe błędy

- `ERR waiting_command` — `Start-Sleep`, `Wait-Process`, `Start-Process -Wait`, `Get-Content -Wait`, pętla `while ($true)` albo odpytująca. Usuń oczekiwanie: wynik przychodzi sam; wyjście śledzi `Monitor`, stan podaje `Work`, termin ustawia `CronCreate`.
- `ERR interactive_command` — `Read-Host`, `Get-Credential`, `-Confirm`, `pause`. Wartość podaj w poleceniu (zmienna albo argument); użyj `-Confirm:$false`.
- `ERR destructive_command` — `Remove-Item` (także `rm`), potok `-replace` z `Set-Content` oraz programy zewnętrzne edycji w miejscu i usuwania (`sed -i`, `perl -pi`, `find -delete`, `unlink`, `git rm`). Pliki usuwa `Delete`, treść zmienia `Edit`; parametr `intended` tego odrzucenia nie znosi.
- `ERR protected_path` — polecenie wymienia ścieżkę chronioną (`.env`, `~/.ssh`).
- `ERR unavailable: Brak programu pwsh na hoście sesji.` — polecenia PowerShell w maszynie Windows wykonuje `VmWindowsExec`.
- `ERR invalid_argument: env: zmienna PATH nie jest na liście dozwolonych` — ustaw ją w poleceniu: `$env:PATH = '…'`.
- Stan `ERRORS n` ma kod wyjścia 0: polecenie doszło do końca mimo błędów. Gdy pierwszy błąd ma przerwać pracę, ustaw `on_error: "stop"`.
- `$input` nie zawiera treści parametru `stdin`; czytają ją programy zewnętrzne.

## Narzędzia powiązane

- `Bash` — to samo działanie dla poleceń bash; sesje obu narzędzi są osobne, wspólny jest tylko katalog początkowy.
- `Work` — stan, wyjście, zapisany wynik, zatrzymanie i ponowienie zadania; polecenie `sessions` pokazuje proces sesji `pwsh`.
- `Monitor` — zdarzenia z nowymi wierszami wyjścia działającego polecenia; zastępuje `Get-Content -Wait`.
- `Read` — odczyt plików; zastępuje `Get-Content`.
- `Edit` — zmiana treści plików z podglądem i cofaniem; zastępuje potok `-replace` z `Set-Content`.
- `Write` — zapis całego pliku; zastępuje `Set-Content` i `Out-File` na istniejący plik.
- `Delete` — usuwanie do kosza sesji; zastępuje `Remove-Item`.
- `Undo` — cofa migawkę `op-N` polecenia potwierdzonego przez `intended`.
- `CronCreate` — czynność o wyznaczonej porze albo cykliczna; zastępuje `Start-Sleep` i pętle.
- `VmWindowsExec` — PowerShell w maszynie Windows, gdy zadanie wymaga systemu Windows albo host nie ma `pwsh`.
