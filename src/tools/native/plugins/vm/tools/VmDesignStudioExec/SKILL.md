---
name: vm-design-studio-exec
description: "Polecenie bash albo seria poleceń w katalogu pracy sandboxa projektowego z wierszem stanu, kodem wyjścia i końcem wyjścia. Używaj, gdy pada „uruchom w sandboxie”, „zbuduj stronę w studiu”, „przekonwertuj plik w sandboxie”, „wykonaj skrypt Blendera bez okna”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioExec
  plugin: vm
  version: "1.1.0"
---

# VmDesignStudioExec — polecenia w sandboxie projektowym

## Do czego służy

`VmDesignStudioExec` wykonuje jedno polecenie bash (`command`) albo serię do 20 poleceń (`commands`) w maszynie puli `design-studio`, w katalogu pracy `/praca`. Wynik to wiersz stanu `OK 0 <czas>`, `EXIT <kod> <czas>` albo `TIMEOUT 124 <czas>` i wyjście polecenia (strumień wyjścia, potem strumień błędów); w serii każdy blok poprzedza `[i/n]`, a pierwszy błąd przerywa serię. Wynik przychodzi po zakończeniu polecenia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| polecenie w maszynie, jego kod wyjścia i wyjście | `VmDesignStudioExec` |
| kilka poleceń po kolei z przerwaniem na błędzie | `VmDesignStudioExec` z `commands` |
| wysłanie plików do maszyny, pobranie wyników | `VmDesignStudioUpload`, `VmDesignStudioGet` |
| obsługa okna albo ekranu | `VmDesignStudioInput` |
| render finalny sceny, animacji albo filmu | `VmDesignStudioRender` |
| ocena efektu pracy | `VmDesignStudioSheet` |
| polecenie na serwerze, poza maszyną | `Bash` |

## Polecenia i parametry

Narzędzie nie ma poleceń. Wymagane jest dokładnie jedno z pól `command` i `commands`.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Profil sandboxa, którego dotyczy wywołanie; przy kilku sandboxach otwartych w tej samej sesji wskazuje właściwy. Domyślnie brak. |
| `command` | string | jedno z dwóch | Polecenie bash, od 1 do 20000 znaków; wyklucza `commands`. Domyślnie brak. |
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
{"command": "node --version", "profile": "web"}
```

```text
OK 0 1.2 s
v22.11.0
```

Seria w podkatalogu ze zmienną środowiska, przerwana na pierwszym błędzie:

```json
{"commands": ["npm ci", "npm run build", "npm test"], "cwd": "strona", "env": {"NODE_ENV": "production"}, "timeout_s": 600}
```

```text
[1/3] OK 0 41.0 s
added 212 packages
[2/3] EXIT 2 8.4 s
krok 1
error: brak pliku src/main.ts
pominięto 1 kolejnych poleceń
```

Same wiersze błędów:

```json
{"command": "npm run build", "output": "errors"}
```

```text
EXIT 2 8.4 s
error: brak pliku src/main.ts
```

Polecenie czekające:

```json
{"command": "tail -f build.log"}
```

```text
ERR waiting_command: Polecenie czekające (tail -f) jest odrzucane. Wynik każdego zadania w tle jest doręczany samoczynnie; nie odpytuj i nie wstrzymuj pracy.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` po zakończeniu polecenia. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`), z dłuższego zachowywany jest koniec, a przy `output=head` początek; pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Wynik z kodem różnym od 0 jest oznaczony jako błąd; kody wszystkich wykonanych poleceń są w danych wyniku (`exit_codes`).
- Polecenia czekające i odpytujące (`sleep`, `wait`, `watch`, `tail -f`, `read -t`, `inotifywait`, pętle odpytujące) są odrzucane przed wysłaniem do maszyny.
- Narzędzie zmienia wyłącznie stan maszyny: nie ma podglądu ani cofania, a skutków polecenia w maszynie nie obejmuje `Undo`.

## Pułapki i typowe błędy

- `ERR skill_required: Skill maszyny vm-design-studio nie został odczytany w tej sesji.` — najpierw `VmDesignStudioInfo`.
- `ERR invalid_argument: Podaj dokładnie jedno z pól: command albo commands.` — brak obu pól albo oba naraz.
- `ERR waiting_command: Polecenie czekające (…) jest odrzucane.` — usuń oczekiwanie; długie zadanie uruchom zwykłym poleceniem z odpowiednim `timeout_s`, wynik przyjdzie sam.
- `ERR invalid_argument: Pole cwd musi być ścieżką względną wobec katalogu pracy maszyny, bez „..”.` — katalog spoza katalogu pracy ustaw w samym poleceniu (`cd /ścieżka && …`).
- `ERR invalid_argument: Pole env: nazwa „…” albo jej wartość jest niepoprawna.` — nazwa ze spacją albo wartość nietekstowa.
- `ERR invalid_argument: Pole output_filter nie jest poprawnym wyrażeniem regularnym: ….` — to samo dotyczy `progress_regex`.
- `ERR invalid_argument: Pole stdin nie może zawierać wiersza DANACO_STDIN_END.` — wyślij dane plikiem przez `VmDesignStudioUpload`.
- Przy kilku sandboxach tej sesji klient odrzuca wywołanie bez `profile` (`EXIT`, według skilla maszyny).
- `TIMEOUT 124 <czas>` — polecenie przekroczyło `timeout_s`; zwiększ limit (najwyżej 7200 s) albo podziel pracę.
- `EXIT <kod>` z komunikatem o braku sesji — sprawdź `VmDesignStudioStatus`.
- Stan powłoki nie przechodzi między poleceniami serii ani między wywołaniami: `cd` i zmienne z jednego polecenia nie obowiązują w następnym. Użyj `cwd`, `env` albo połącz kroki operatorem `&&` w jednym poleceniu.
- Polecenia zapisujące w `/praca` odświeżają arkusz podglądu (według skilla maszyny); efekt oceń przez `VmDesignStudioSheet`.

## Narzędzia powiązane

- `VmDesignStudioInfo` — odczyt skilla maszyny wymagany przed pierwszym poleceniem.
- `VmDesignStudioUpload` — wysyła pliki do katalogu pracy maszyny przed poleceniem.
- `VmDesignStudioGet` — pobiera pliki wytworzone przez polecenie.
- `VmDesignStudioRender` — zleca render finalny poza gniazdem zamiast długiego polecenia w sandboxie.
- `VmDesignStudioSheet` — zwraca arkusz podglądu z oceną efektu pracy.
- `Bash` — wykonuje polecenia na serwerze, poza maszyną.
