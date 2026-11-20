---
name: bash
description: "Wykonuje polecenie bash na hoście sesji jako zadanie w tle, z trwałą sesją terminala (katalog, zmienne, funkcje) i strażnicą poleceń czekających, interaktywnych oraz zmieniających pliki. Używaj, gdy pada „uruchom testy”, „zbuduj projekt”, „zainstaluj zależności”, „sprawdź wersję programu”, „uruchom skrypt”, „wykonaj polecenie w terminalu”, a zadanie nie ma własnego narzędzia."
license: "Plik LICENSE pluginu terminal"
metadata:
  tool: Bash
  plugin: terminal
  version: "1.1.0"
---

# Bash — polecenie bash w sesji terminala

## Do czego służy

`Bash` wykonuje polecenie bash na hoście sesji jako zadanie w tle i zwraca wiersz stanu (`OK`, `EXIT n`, `SIG nazwa`, `TIMEOUT` albo `STOP`) z czasem i licznikami oraz dobrany fragment wyjścia. Sesja terminala zachowuje między wywołaniami katalog, zmienne, funkcje, aliasy i opcje. Przed uruchomieniem strażnica ocenia tekst polecenia: polecenia czekające, interaktywne oraz masową edycję i usuwanie odrzuca, a nadpisanie istniejącego pliku wstrzymuje alarmem.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| budowanie, testy, instalacja pakietów, skrypty, programy wiersza poleceń | `Bash` |
| polecenie PowerShell (`pwsh`) na hoście sesji | `PowerShell` |
| odczyt pliku albo jego zakresu | `Read` (zamiast `cat`, `head`, `less`) |
| zmiana treści pliku, także zamiana w wielu plikach | `Edit` (zamiast `sed -i`, `perl -pi`) |
| zapis całego pliku | `Write` (zamiast `>` i `tee` na istniejący plik) |
| usunięcie plików i katalogów | `Delete` (zamiast `rm`, `find -delete`) |
| wyszukanie plików po nazwie albo treści | `SearchFile`, `SearchContent` (zamiast `find`, `grep -r`) |
| stan, wyjście, zatrzymanie albo ponowienie uruchomionego polecenia | `Work` |
| śledzenie wyjścia długiego polecenia | `Monitor` (zamiast `tail -f`) |
| czynność o wyznaczonej porze albo co pewien czas | `CronCreate` (zamiast `sleep` i pętli) |
| polecenie w maszynie wirtualnej Linux | `VmLinuxExec` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry. Wymagany jest wyłącznie `command` (do 100000 znaków i 120000 bajtów).

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `command` | string | tak | Polecenie bash do wykonania. Domyślnie brak (wymagany). |
| `cwd` | string | nie | Katalog jednorazowego wykonania; stan sesji terminala pozostaje bez zmian. Domyślnie katalog sesji terminala. |
| `timeout_s` | integer | nie | Limit czasu polecenia w sekundach; po nim polecenie jest zatrzymywane, a wynik niesie stan TIMEOUT. Domyślnie limit Operatora, a bez niego 3600. |
| `timeout` | integer | nie | Limit czasu polecenia w milisekundach (równoważnik timeout_s). Domyślnie limit Operatora, a bez niego 3 600 000. |
| `session_name` | string | nie | Nazwa sesji terminala; inna nazwa daje niezależny stan (katalog, zmienne, funkcje). Domyślnie main. |
| `restart` | boolean | nie | Czyści stan sesji terminala przed poleceniem. Domyślnie false. |
| `stdin` | string | nie | Tekst przekazany poleceniu na standardowe wejście, do 1000000 znaków. Domyślnie brak (wejście zamknięte). |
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

Znaczenie wartości i zależności:

- `session_name`, `restart`, `cwd`, `env`: sesja `main` jest wspólna dla wywołań bez `session_name`. Polecenie z `cwd` albo `env` jest jednorazowe: nie czyta i nie zapisuje zmian stanu sesji. Parametr `env` przyjmuje wyłącznie nazwy z listy Operatora (domyślnie `DANACO_SESSION`, `TMPDIR`); inną zmienną ustawia się w poleceniu: `NAZWA=wartość polecenie`.
- `timeout_s` i `timeout` wykluczają potrzebę programu `timeout`; limit Operatora parametr może tylko skrócić. Po limicie stan to `TIMEOUT`, a stan sesji pozostaje bez zmian.
- `output`: `auto` (koniec wyjścia, a przy kodzie różnym od 0 wiersze błędów z otoczeniem 2 wierszy; wyjście do 20 wierszy mieszczące się w limicie jest pokazywane w całości), `head_tail` (początek i koniec), `head`, `tail`, `stderr`, `errors` (stderr i wiersze błędów stdout), `summary` (sam wiersz stanu z licznikami), `none`.
- `output_filter` z `filter_context` zawęża treść do wierszy pasujących; wiersz stanu podaje `trafienia=n`. Grupy trafień rozdziela wiersz `--`.
- `quiet_on_success` jest domyślnie włączone dla poleceń zaczynających się od `make`, `npm install`, `npm ci`, `bun install`, `cargo build`, `pip install` i podobnych: przy kodzie 0 wraca sam wiersz stanu.
- `summary_regex`: ostatnie trafienie każdego wyrażenia trafia do wiersza stanu po znaku `|`, np. `| 12 pass, 1 fail`.
- `intended`: lista kluczy z wiersza „Kontynuacja wymaga powtórzenia wywołania z intended: […]” alarmu strażnicy (ścieżki celów albo identyfikator wzorca, np. `git-discard`, `overwrite-many`).
- `notify`: `error` i `none` wyciszają zdarzenie końcowe; wynik oddaje wtedy `Work` z `action: "result"`.
- `format: "json"` zwraca dane strukturalne; pola wybiera `fields`: `state`, `exit_code`, `signal`, `timed_out`, `duration_ms`, `lines`, `stderr_lines`, `error_lines`, `errors`, `matches`, `progress`, `summary`, `session_name`, `cwd`, `state_saved`, `overtook`, `operation`, `changed_files`, `stdout_path`, `stderr_path`, `output`, `omitted`.

Wiersz stanu: stan, czas, liczba wierszy stdout (`121L`), `stderr=nL`, `trafienia=n`, `wiersze_błędów=n`, procent postępu, `cwd=…` po zmianie katalogu sesji, uwagi (`stan sesji bez zmian (…)`, `migawka op-N (cofnięcie: Undo)`), a po znaku `|` trafienia `summary_regex`.

## Polecenia odrzucane przez strażnicę

Strażnica ocenia tekst polecenia przed uruchomieniem; polecenie odrzucone nie wykonuje żadnej części, także członów przed `;` i `&&`.

| Grupa | Rozpoznawane | Odpowiedź | Co zamiast |
|---|---|---|---|
| czekające | `sleep`, `wait`, `watch`, `tail -f`, `read -t`, `journalctl -f`, `docker logs -f`, pętle `until` i pętle odpytujące (`while ! test -f plik`), `time.sleep` w kodzie wbudowanym | `ERR waiting_command` | nic: wynik zadania przychodzi sam zdarzeniem `result`; wyjście działającego zadania śledzi `Monitor`, stan podaje `Work`, czynność o wyznaczonej porze zleca `CronCreate` (`at` albo `schedule`) |
| interaktywne: edytory (`vi`, `vim`, `nano`, `emacs`) | wywołanie bez `--version`, `--batch` | `ERR interactive_command` | `Edit` (zmiana treści), `Write` (zapis pliku) |
| interaktywne: `less`, `more` | zawsze | `ERR interactive_command` | `Read`; wyjście polecenia skraca `output: "tail"` albo `output_filter` |
| interaktywne: `top`, `htop`, `btop`, `iotop` | `top` bez `-b` | `ERR interactive_command` | `top -b -n 1` albo `ps aux --sort=-%cpu` |
| interaktywne: `ssh` bez polecenia, `telnet`, `ftp`, `sftp` bez `-b` | brak polecenia zdalnego | `ERR interactive_command` | `ssh -o BatchMode=yes host 'polecenie'`, `sftp -b plik host`, `curl` |
| interaktywne: `git` z `-i`, `-p`, `--interactive`, `--patch` | `rebase`, `add`, `checkout`, `stash`, `reset`, `restore`, `commit`, `clean` | `ERR interactive_command` | ścieżki podane jawnie; kolejność rewizji przez `GIT_SEQUENCE_EDITOR`; narzędzia `GitStage`, `GitCommit` |
| interaktywne: interpretery (`python3`, `node`, `irb`, `php`, `bc`, `redis-cli`) i klienty baz (`psql`, `mysql`, `sqlite3`) | brak skryptu, kodu w opcji i parametru `stdin` | `ERR interactive_command` | skrypt, `-c`/`-e`, treść w `stdin`; `psql -c`, `mysql -e`, `sqlite3 baza 'zapytanie'` |
| interaktywne: `docker`, `podman`, `kubectl` z `-it`, `-t` | `run`, `exec`, `attach` | `ERR interactive_command` | to samo polecenie bez opcji terminala |
| interaktywne: `gdb`, `su`, `crontab -e`, `screen`, `tmux`, `passwd`, `visudo` | wywołanie wymagające terminala | `ERR interactive_command` | `gdb -batch -ex`, `sudo -n polecenie`, `CronCreate`; `passwd` i `visudo` nie mają wariantu |
| masowa edycja | `sed -i`, `perl -pi` | `ERR destructive_command` | `Edit` (zamiana masowa z podglądem i cofaniem) |
| usuwanie | `rm`, `rm -r`, `unlink`, `shred`, `rmdir`, `find -delete`, `find -exec rm`, `xargs rm`, `rsync --delete` | `ERR destructive_command` | `Delete` (kosz sesji, cofnięcie przez `Undo`) |
| nadpisanie pliku | `>` na istniejący plik, `tee`, `truncate`, `dd of=`, `cp` na istniejący plik | `!!! ALARM`, polecenie nieuruchomione | `Write` albo `Edit`; świadome nadpisanie: ponowienie z `intended` |
| porzucenie zmian | `git reset --hard`, `git checkout -- plik`, `git checkout <rewizja> <ścieżka>`, `git apply -R` | `!!! ALARM` | `Undo`, narzędzia rodziny `Git`; świadomie: `intended: ["git-discard"]` |
| ścieżka chroniona | `.env`, `~/.ssh/id_rsa`, `/etc/shadow`, wnętrze `.git`, obszary chronione katalogu sesji | `ERR protected_path` | brak; dostęp jest zamknięty polityką |
| nazwa programu ze zmiennej | `$PROG arg` ze zmienną nieprzypisaną wcześniej w tym samym poleceniu i nieobecną w środowisku sesji (`PROG=ls; $PROG /` przechodzi), podstawienie polecenia `$(…)` w miejscu nazwy | `ERR unresolved_program` | nazwa programu podana jawnie |

Reguły uzupełniające:

- Przekierowanie tworzące nowy plik oraz dopisanie (`>>`) są dozwolone. Cele w katalogach roboczych (`$TMPDIR`, `/tmp`, `/var/tmp`) nie podlegają strażnicy plików; zwolnienie nie obejmuje katalogu sesji ani katalogu bieżącego.
- Nadpisanie istniejącego pliku poleceniem `cp`, `mv`, `install`, `ln -sf`, `sort -o` albo `patch` daje ten sam alarm co przekierowanie. Dopisanie do istniejącego pliku (`>>`) i przeniesienie pliku pod nową nazwę wykonują się od razu, a stan plików sprzed polecenia trafia do migawki (`migawka op-N` w wierszu stanu). Ponad próg liczby nadpisywanych plików ustawiony przez Operatora polecenie wymaga `intended: ["overwrite-many"]`.
- Polecenie potwierdzone przez `intended` zapisuje stan plików sprzed uruchomienia; cofa je `Undo`.
- Odrzucenie masowej edycji i usuwania jest polityką domyślną (`DANACO_TOOLS_TERMINAL_DESTRUCTIVE=reject`); przy wartości `alarm` ustawionej przez Operatora te polecenia dają alarm z potwierdzeniem w `intended`.
- Nazwa programu jest rozpoznawana także z katalogiem (`/bin/rm`), w cudzysłowie i z ukośnikiem wstecznym.

## Przykłady

Stan sesji między wywołaniami (dwa kolejne wywołania):

```json
{ "command": "cd /usr/share && export BUILD=release && pwd" }
```

```text
OK 0.0s 1L cwd=/usr/share
/usr/share
```

```json
{ "command": "echo \"$BUILD w $(pwd)\"" }
```

```text
OK 0.0s 1L
release w /usr/share
```

Polecenie zakończone błędem, z podsumowaniem w wierszu stanu:

```json
{ "command": "for i in $(seq 1 60); do echo \"krok $i\"; done; echo 'src/a.c:3: error: brak średnika'; echo 'krok 61'; echo '12 pass, 1 fail'; exit 2", "summary_regex": "\\d+ pass, \\d+ fail" }
```

```text
EXIT 2 0.0s 63L wiersze_błędów=2 stan sesji bez zmian (polecenie zakończyło powłokę) | 12 pass, 1 fail
krok 59
krok 60
src/a.c:3: error: brak średnika
krok 61
12 pass, 1 fail
[pominięto 455 zn.; pełny wynik: $DANACO_SESSION/native/work/work-6.1.stdout]
```

Filtr wyjścia i dane strukturalne:

```json
{ "command": "printf 'ok\\nwarn: a\\nok\\nwarn: b\\n'", "output_filter": "warn", "format": "json", "fields": ["state", "exit_code", "matches", "output"] }
```

```text
{"state":"OK","exit_code":0,"matches":2,"output":"warn: a\n--\nwarn: b"}
```

Treść na standardowe wejście interpretera:

```json
{ "command": "python3 -c 'import sys; print(sys.stdin.read().upper())'", "stdin": "tekst z wejścia" }
```

```text
OK 0.0s 1L
TEKST Z WEJŚCIA
```

Polecenie czekające:

```json
{ "command": "sleep 30 && echo gotowe" }
```

```text
ERR waiting_command: Polecenie czekające (sleep) jest odrzucane. Wynik każdego zadania w tle jest doręczany samoczynnie; nie odpytuj i nie wstrzymuj pracy.
```

Polecenie interaktywne:

```json
{ "command": "vim config.ini" }
```

```text
ERR interactive_command: Polecenie interaktywne (vim) jest odrzucane: zadanie w tle nie ma terminala. Treść pliku zmienia Edit, a zapisuje Write.
```

Masowa edycja i usuwanie:

```json
{ "command": "sed -i 's/a/b/' config.ini" }
```

```text
ERR destructive_command: Polecenie odrzucone: edycja plików w miejscu (sed -i) — sed -i 's/a/b/' config.ini. Zmianę treści wielu plików wykonuje Edit (zamiana masowa z podglądem).
```

```json
{ "command": "rm -rf build" }
```

```text
ERR destructive_command: Polecenie odrzucone: usuwanie drzewa katalogów (rm -r) — rm -rf build. Pliki i katalogi usuwa Delete (kosz sesji, cofnięcie przez Undo).
```

Nadpisanie istniejącego pliku: alarm, potem świadome ponowienie:

```json
{ "command": "echo 'a = 2' > config.ini" }
```

```text
!!! ALARM: POLECENIE ZMIENIA ALBO USUWA PLIKI POZA NARZĘDZIAMI EDYCJI !!!
  - przekierowanie nadpisujące plik (>): echo 'a = 2' > config.ini
Cele: config.ini
!!!
Polecenie nie zostało uruchomione. Plik zapisuje Write, a zmienia Edit.
Kontynuacja wymaga powtórzenia wywołania z intended: ["config.ini"].
```

```json
{ "command": "echo 'a = 2' > config.ini", "intended": ["config.ini"] }
```

```text
OK 0.0s migawka op-1 (cofnięcie: Undo)
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Nie ma parametru oczekiwania; po 60 s przychodzi zdarzenie `timer`, potem co 60 s `status` (okres zmienia `timer_interval_s`).
- Do kontekstu trafia najwyżej 1000 znaków (`max_chars` albo `max_output_chars`), cięte na granicach wierszy. Wiersz `[pominięto N zn.; pełny wynik: …]` wskazuje pliki pełnego wyjścia w `$DANACO_SESSION/native/work/`; wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Nadpisanie istniejącego pliku i porzucenie zmian gita dają `!!! ALARM` bez uruchomienia. Ponowienie z `intended` zapisuje migawkę `op-N`, którą cofa `Undo`.
- Polecenia jednej sesji wykonują się po kolei. Polecenie z `cwd` albo `env`, zatrzymane, przerwane limitem czasu albo kończące powłokę nie zmienia stanu sesji.
- Katalogi `$TMPDIR`, `/tmp` i `/var/tmp` są zwolnione ze strażnicy plików.

## Pułapki i typowe błędy

- `ERR waiting_command` — `sleep`, `wait`, `watch`, `tail -f`, `read -t`, pętla odpytująca. Usuń oczekiwanie: wynik przychodzi sam; wyjście śledzi `Monitor`, stan podaje `Work`, termin ustawia `CronCreate`.
- `ERR interactive_command` — edytor, `less`, `top`, `ssh` bez polecenia, `python3` bez skryptu, `git rebase -i`, `docker exec -it`. Zastosuj wariant z podpowiedzi; plik czyta `Read`, zmienia `Edit`.
- `ERR destructive_command` — `sed -i`, `perl -pi`, `rm`, `find -delete`, `xargs rm`, `rsync --delete`. Treść zmienia `Edit`, pliki usuwa `Delete`; parametr `intended` tego odrzucenia nie znosi.
- `ERR protected_path` — polecenie wymienia ścieżkę chronioną (`.env`, `~/.ssh`, wnętrze `.git`).
- `ERR unresolved_program: Polecenie odrzucone: nazwa programu nieustalona statycznie (rozwinięcie zmiennej $PROG) — $PROG /.` — nazwa programu ze zmiennej o nieznanej wartości albo z `$(…)`; podaj ją jawnie.
- `EXIT 125 … (nie ustawiono katalogu albo limitu zasobów)` — katalog z `cwd` nie istnieje.
- `ERR invalid_argument: env: zmienna HOME nie jest na liście dozwolonych` — ustaw zmienną w poleceniu: `HOME=/x polecenie`.
- `exit 2` kończy powłokę: wynik ma uwagę `stan sesji bez zmian`, a `cd` i `export` z tego polecenia przepadają. Kod błędu programu bez `exit` zachowuje stan.
- Potok zwraca kod ostatniego członu: `git status | wc -l` daje `OK` także przy błędzie `git`.

## Narzędzia powiązane

- `PowerShell` — to samo działanie dla poleceń `pwsh`; sesje obu narzędzi są osobne.
- `Work` — stan, wyjście, zapisany wynik, zatrzymanie i ponowienie zadania `work-N` uruchomionego przez `Bash`.
- `Monitor` — zdarzenia z nowymi wierszami wyjścia działającego polecenia; zastępuje `tail -f`.
- `Read` — odczyt plików; zastępuje `cat`, `head`, `less`.
- `Edit` — zmiana treści plików z podglądem i cofaniem; zastępuje `sed -i` i `perl -pi`.
- `Write` — zapis całego pliku; zastępuje przekierowanie `>` na istniejący plik.
- `Delete` — usuwanie do kosza sesji; zastępuje `rm` i `find -delete`.
- `Undo` — cofa migawkę `op-N` polecenia potwierdzonego przez `intended`.
- `CronCreate` — czynność o wyznaczonej porze albo cykliczna; zastępuje `sleep`, pętle i `crontab -e`.
- `SearchContent` — wyszukiwanie treści w plikach; zastępuje `grep -r`.
- `VmLinuxExec` — polecenie w odizolowanej maszynie Linux zamiast na hoście sesji.
