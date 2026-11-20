---
name: vm-android-exec
description: "Polecenie albo seria poleceń w powłoce urządzenia Android z wierszem stanu, kodem wyjścia i końcem wyjścia. Używaj, gdy pada „wykonaj polecenie na emulatorze”, „sprawdź pakiety na urządzeniu”, „uruchom testy instrumentalne”, „wyczyść dane aplikacji”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmAndroidExec
  plugin: vm
  version: "1.1.0"
---

# VmAndroidExec — polecenia w urządzeniu Android

## Do czego służy

`VmAndroidExec` wykonuje jedno polecenie powłoki urządzenia (`command`) albo serię do 20 poleceń (`commands`) w maszynie puli `android`. Wynik to wiersz stanu `OK 0 <czas>`, `EXIT <kod> <czas>` albo `TIMEOUT 124 <czas>` i wyjście polecenia (strumień wyjścia, potem strumień błędów); w serii każdy blok poprzedza `[i/n]`, a pierwszy błąd przerywa serię. Wynik przychodzi po zakończeniu polecenia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| polecenie w maszynie, jego kod wyjścia i wyjście | `VmAndroidExec` |
| kilka poleceń po kolei z przerwaniem na błędzie | `VmAndroidExec` z `commands` |
| wysłanie plików do maszyny, pobranie wyników | `VmAndroidUpload`, `VmAndroidGet` |
| obsługa okna albo ekranu | `VmAndroidInput` |
| instalacja i uruchomienie aplikacji | `VmAndroidInstall`, `VmAndroidRun` |
| dziennik urządzenia | `VmAndroidLogcat` |
| polecenie na serwerze, poza maszyną | `Bash` |

## Polecenia i parametry

Narzędzie nie ma poleceń. Wymagane jest dokładnie jedno z pól `command` i `commands`.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `command` | string | jedno z dwóch | Polecenie powłoki urządzenia, od 1 do 20000 znaków; wyklucza `commands`. Domyślnie brak. |
| `commands` | array<string> | jedno z dwóch | Od 1 do 20 poleceń wykonywanych kolejno, każde osobnym wywołaniem powłoki; pierwszy kod różny od 0 przerywa serię. Wyklucza `command`. Domyślnie brak. |
| `timeout_s` | integer | nie | Limit czasu jednego polecenia w maszynie, od 1 do 7200 s. Domyślnie 1800. |
| `cwd` | string | nie | Katalog polecenia względem katalogu pracy maszyny, bez `..` i bez ścieżki bezwzględnej. Domyślnie katalog pracy. |
| `env` | object | nie | Zmienne środowiska `{nazwa: wartość}`; nazwa z liter, cyfr i `_`, bez cyfry na początku, wartość tekstowa. Domyślnie brak. |
| `stdin` | string | nie | Tekst na standardowe wejście polecenia, do 1 000 000 znaków; w serii dostaje go każde polecenie. Domyślnie brak. |
| `output` | `auto`, `head`, `tail`, `stderr`, `errors`, `none` | nie | Część wyjścia w wyniku: `auto` i `tail` zachowują koniec, `head` początek, `stderr` sam strumień błędów, `errors` wiersze pasujące do wzorca błędów (`error`, `błąd`, `blad`, `fail`, `exception`, `traceback`, `fatal`, `denied`, bez rozróżniania wielkości liter), `none` sam wiersz stanu. Domyślnie `auto`. |
| `output_filter` | string | nie | Wyrażenie regularne, do 500 znaków; wynik zawiera tylko pasujące wiersze. W trybie `errors` jest pomijane. Domyślnie brak. |
| `quiet_on_success` | boolean | nie | Przy kodzie wyjścia 0 zwraca sam wiersz stanu. Domyślnie `false`. |
| `progress_regex` | string | nie | Wyrażenie regularne z pierwszą grupą liczbową, do 200 znaków; trafienie w wierszu wyjścia standardowego (nie błędów) daje zdarzenie stanu `postęp N%`. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

## Przykłady

Jedno polecenie (odpowiedź klienta z testów programu):

```json
{"command": "getprop ro.build.version.release"}
```

```text
OK 0 1.2 s
15
```

Seria przerwana na pierwszym błędzie:

```json
{"commands": ["echo ok", "ls /sdcard/brak", "echo dalej"]}
```

```text
[1/3] OK 0 1.2 s
ok
[2/3] EXIT 1 1.2 s
ls: /sdcard/brak: No such file or directory
pominięto 1 kolejnych poleceń
```

Przekroczony limit czasu polecenia:

```json
{"command": "am instrument -w pl.example.app.test/androidx.test.runner.AndroidJUnitRunner", "timeout_s": 60}
```

```text
TIMEOUT 124 1 min 0 s
```

Polecenie czekające:

```json
{"command": "sleep 30"}
```

```text
ERR waiting_command: Polecenie czekające (sleep) jest odrzucane. Wynik każdego zadania w tle jest doręczany samoczynnie; nie odpytuj i nie wstrzymuj pracy.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` po zakończeniu polecenia. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`), z dłuższego zachowywany jest koniec, a przy `output=head` początek; pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Wynik z kodem różnym od 0 jest oznaczony jako błąd; kody wszystkich wykonanych poleceń są w danych wyniku (`exit_codes`).
- Polecenia czekające i odpytujące (`sleep`, `wait`, `watch`, `tail -f`, `read -t`, `inotifywait`, pętle odpytujące) są odrzucane przed wysłaniem do maszyny.
- Narzędzie zmienia wyłącznie stan maszyny: nie ma podglądu ani cofania, a skutków polecenia w maszynie nie obejmuje `Undo`.

## Pułapki i typowe błędy

- `ERR skill_required: Skill maszyny android-emulator nie został odczytany w tej sesji.` — najpierw `VmAndroidInfo`.
- `ERR invalid_argument: Podaj dokładnie jedno z pól: command albo commands.` — brak obu pól albo oba naraz.
- `ERR waiting_command: Polecenie czekające (…) jest odrzucane.` — usuń oczekiwanie; długie zadanie uruchom zwykłym poleceniem z odpowiednim `timeout_s`, wynik przyjdzie sam.
- `ERR invalid_argument: Pole cwd musi być ścieżką względną wobec katalogu pracy maszyny, bez „..”.` — katalog spoza katalogu pracy ustaw w samym poleceniu (`cd /ścieżka && …`).
- `ERR invalid_argument: Pole env: nazwa „…” albo jej wartość jest niepoprawna.` — nazwa ze spacją albo wartość nietekstowa.
- `ERR invalid_argument: Pole output_filter nie jest poprawnym wyrażeniem regularnym: ….` — to samo dotyczy `progress_regex`.
- `ERR invalid_argument: Pole stdin nie może zawierać wiersza DANACO_STDIN_END.` — wyślij dane plikiem przez `VmAndroidUpload`.
- `TIMEOUT 124 <czas>` — polecenie przekroczyło `timeout_s`; zwiększ limit (najwyżej 7200 s) albo podziel pracę.
- `EXIT <kod>` z komunikatem klienta o braku sesji — maszyna nie działa; sprawdź `VmAndroidStatus`.
- Stan powłoki nie przechodzi między poleceniami serii ani między wywołaniami: `cd` i zmienne z jednego polecenia nie obowiązują w następnym. Użyj `cwd`, `env` albo połącz kroki operatorem `&&` w jednym poleceniu.
- Powłoka urządzenia działa z uprawnieniami administratora urządzenia (według skilla maszyny): plik utworzony poleceniem może być nieczytelny dla aplikacji, dopóki nie dostanie praw odczytu.

## Narzędzia powiązane

- `VmAndroidInfo` — odczyt skilla maszyny wymagany przed pierwszym poleceniem.
- `VmAndroidUpload` — wysyła pliki do katalogu pracy maszyny przed poleceniem.
- `VmAndroidGet` — pobiera pliki wytworzone przez polecenie.
- `VmAndroidInstall` — instaluje pakiet aplikacji bez ręcznego wywołania instalatora.
- `VmAndroidLogcat` — zwraca dziennik urządzenia w zwięzłej postaci.
- `Bash` — wykonuje polecenia na serwerze, poza maszyną.
