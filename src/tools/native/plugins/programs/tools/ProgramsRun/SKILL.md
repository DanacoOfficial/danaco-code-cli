---
name: programs-run
description: "Uruchomienie polecenia bash z programami katalogu na serwerze programów: pliki wejściowe w $INPUT_DIR, wyniki z $OUTPUT_DIR przenoszone do katalogu wyników, kod wyjścia, czas, wykaz plików i wyjście. Używaj, gdy pada „uruchom to programem z katalogu”, „przelicz na serwerze programów”, „wyrenderuj”, „zakoduj plik”, „zrób OCR tego PDF”, oraz dla każdej długiej albo ciężkiej pracy programem katalogu na plikach."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsRun
  plugin: programs
  version: "1.1.0"
---

# ProgramsRun — uruchomienie programów katalogu na plikach

## Do czego służy

`ProgramsRun` wykonuje jedno polecenie bash z programami katalogu na serwerze programów. Pliki z `files` są widoczne w `$INPUT_DIR`, polecenie działa w `$OUTPUT_DIR`, a wszystko, co tam powstanie, trafia do katalogu wyników. Wynik to wiersz stanu `EXIT kod · czas · N plików rozmiar → katalog` (także `STOP`, `TIMEOUT n s`, `SIG nazwa`), pliki z rozmiarami, uwagi i wyjście polecenia. Z innego serwera narzędzie samo wysyła pliki wejściowe i pobiera wyniki.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| praca programem katalogu na plikach: render, kodowanie, konwersja, OCR, model lokalny, audyt | `ProgramsRun` |
| to samo z serwera innego niż serwer programów (pliki są wysyłane i pobierane samoczynnie) | `ProgramsRun` |
| praca długa albo ciężka z kontrolą plików wynikowych, limitem pamięci i priorytetem | `ProgramsRun` z `expect_files`, `max_mem_mb`, `nice` |
| zwykłe polecenia systemu sesji: `ls`, `git`, budowanie i testy projektu w jego katalogu | `Bash` |
| polecenie zmieniające pliki projektu w miejscu | `Bash` albo narzędzia plików; `ProgramsRun` zapisuje do katalogu wyników |
| wybór programu do zadania | `SearchPrograms`, `ProgramsCatalog` albo narzędzie kategorii |
| opcje i pułapki programu przed uruchomieniem | `ProgramsDescribe` |
| stan, wyjście i zatrzymanie trwającego uruchomienia | `Work` |
| cofnięcie zmiany poza katalogiem wyników albo odzyskanie zastąpionych wyników | `Undo` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry. Wymagany jest tylko `command`.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `command` | string | tak | Polecenie bash, od 1 do 20000 znaków, wykonywane w `$OUTPUT_DIR` w powłoce logowania; pliki wejściowe czyta z `$INPUT_DIR`. Potoki, przekierowania i kilka poleceń są dozwolone. |
| `files` | array<string> | nie | Do 100 plików albo katalogów udostępnianych w `$INPUT_DIR` pod własną nazwą; ścieżka względna jest liczona od katalogu roboczego wywołania. Nazwy (ostatni człon ścieżki) muszą być różne. Domyślnie brak plików. |
| `results_dir` | string | nie | Katalog, do którego trafia zawartość `$OUTPUT_DIR`, do 4096 znaków; ścieżka względna od katalogu roboczego. Domyślnie `nexus-results/<data-godzina>-work-N` w katalogu roboczym. |
| `timeout_s` | integer | nie | Limit czasu polecenia w sekundach, od 10 do 86400. Domyślnie 3600. |
| `keep_work` | boolean | nie | `true` zostawia katalog roboczy uruchomienia (`input` i `output`) i dopisuje do wyniku wiersz `katalog roboczy: …`. Domyślnie `false`. |
| `expect_files` | array<string> | nie | Do 50 wzorców plików (`*`, `**`, `?`), które muszą powstać w katalogu wyników; wzorzec bez `/` jest dopasowywany także do samej nazwy pliku w podkatalogu. Brak daje wiersz `BRAK oczekiwanych plików: …` i wynik z błędem. Domyślnie brak. |
| `replace` | boolean | nie | `true` zezwala na katalog wyników z zawartością; poprzednia zawartość trafia do kosza sesji. Domyślnie `false`. |
| `progress_regex` | string | nie | Wyrażenie regularne wiersza postępu, do 200 znaków; grupa 1 daje `N%` w zdarzeniach stanu, bez grupy całe dopasowanie. Domyślnie brak: stanem jest ostatni wiersz wyjścia. |
| `output` | `auto`, `errors`, `none` | nie | Wyjście polecenia w wyniku: `auto` to stdout i stderr (stderr pod wierszem `--- stderr ---`), `errors` to wiersze z oznakami błędu, a przy niepowodzeniu także 10 ostatnich wierszy stderr, `none` pomija wyjście. Domyślnie `auto`. |
| `intended` | array<string> | nie | Do 50 celów spoza `$OUTPUT_DIR` wymienionych w alarmie, przepisanych dokładnie z komunikatu; potwierdza zamiar zmiany. Domyślnie brak. |
| `max_mem_mb` | integer | nie | Limit pamięci wirtualnej procesu polecenia w MB; 0 oznacza limit Operatora. Domyślnie 0. |
| `max_cpu_s` | integer | nie | Limit czasu CPU procesu polecenia w sekundach; 0 oznacza limit Operatora. Domyślnie 0. |
| `nice` | integer | nie | Obniżenie priorytetu, od 0 do 19; obowiązuje wartość nie mniejsza od ustawionej przez Operatora. Domyślnie 0. |
| `notify` | `all`, `error`, `none` | nie | Zdarzenie wyniku uruchomionego polecenia: `all` zawsze, `error` tylko przy błędzie, `none` nigdy (wynik zostaje w pliku sesji i w `Work`). Odrzucenia przed uruchomieniem są doręczane zawsze. Domyślnie `all`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, najmniej 0; przy ucięciu zostaje początek i koniec wyniku. Domyślnie 1000. |

Zależności i znaczenie wartości:

- `intended` ma znaczenie wyłącznie po alarmie; lista musi zawierać wszystkie cele z komunikatu.
- `replace` idzie w parze z `results_dir`: katalog domyślny jest nowy przy każdym uruchomieniu.
- Wartość `max_mem_mb` albo `max_cpu_s` większa od limitu Operatora jest obniżana, a wynik dostaje wiersz `limit Operatora: max_mem_mb`.
- Wykaz plików w wyniku obejmuje do 20 pozycji; dalsze zastępuje wiersz `… +N`.
- `max_mem_mb` i `max_cpu_s` ograniczają każdy proces polecenia osobno, nie sumę procesów.
- Dwa pliki wejściowe o tej samej nazwie z różnych katalogów kończą wywołanie błędem `ERR invalid_argument: … nazwy muszą być różne; powtórzone: …`.
- Domyślnie działa jedno uruchomienie naraz; liczbę równoległych uruchomień ustala Operator.
- Pusty katalog wyników założony domyślnie jest usuwany (razem z pustym katalogiem `nexus-results`), a wiersz stanu nie podaje wtedy ścieżki; katalog z `results_dir` zostaje zawsze.
- Niepoprawne `progress_regex` daje `ERR invalid_argument: Niepoprawne progress_regex: …`, a katalog wyników, którego nie da się założyć, `ERR results_dir: Nie można założyć katalogu wyników …`; oba przed uruchomieniem polecenia.
- Kontrolę kart ustawia Operator zmienną `DANACO_TOOLS_PROGRAMS_CARD_GATE`: `block` (domyślnie), `warn` (polecenie rusza, a wynik dostaje wiersz `karty nieodczytane: …`) albo `off`.

## Przykłady

Pierwsze użycie programu w sesji: wywołanie jest wstrzymane, wynik zawiera kartę skróconą programu i zapisuje ją jako odczytaną:

```json
{
  "command": "gron $INPUT_DIR/dane.json > sciezki.txt",
  "files": [
    "dane.json"
  ],
  "results_dir": "wynik",
  "expect_files": [
    "sciezki.txt"
  ]
}
```

```text
ERR card_required: polecenie nie zostało uruchomione; karty programów (gron) są poniżej i zostały zapisane jako odczytane. Sprawdź polecenie i powtórz wywołanie.
gron [data] dev (0.7.1) /danaco-nexus/danaco-programs/bin/gron etag=b520fd4e
Wywołanie (przykład): gron dane.json | grep cena | gron --ungron
Pułapki:
- Wybrany element tablicy po gron -u ma przed sobą null w miejscu pominiętych indeksów — pojedynczy element bierz z jq.
- --no-sort daje kolejność nieokreśloną — nie używaj przy diff.
- Plik z BOM albo komentarzami (JSONC) kończy się kodem 3 — usuń BOM sed '1s/^\xEF\xBB\xBF//'.
- gron --version wypisuje „dev”; wydanie to 0.7.1.
```

To samo wywołanie powtórzone bez zmian: plik wynikowy w katalogu wyników.

```json
{
  "command": "gron $INPUT_DIR/dane.json > sciezki.txt",
  "files": [
    "dane.json"
  ],
  "results_dir": "wynik",
  "expect_files": [
    "sciezki.txt"
  ]
}
```

```text
EXIT 0 · 0,0 s · 1 plik 57 B → /danaco-nexus/danaco-cache/accounts/danaco-official/tmp/pp-probe/cwd/wynik
sciezki.txt 57 B
```

Ponowny zapis do katalogu z zawartością bez `replace`:

```json
{"command": "gron $INPUT_DIR/dane.json > sciezki.txt", "files": ["dane.json"], "results_dir": "wynik"}
```

```text
ERR results_exist: Katalog wyników /danaco-nexus/danaco-cache/accounts/danaco-official/tmp/pp-probe/cwd/wynik zawiera 1 poz. Podaj replace=true (poprzednia zawartość trafi do kosza sesji) albo inny results_dir.
```

Zastąpienie wyników z kontrolą plików: brakuje pliku pasującego do `*.csv`, a poprzednia zawartość jest w koszu sesji:

```json
{
  "command": "jq -r .wersja $INPUT_DIR/dane.json > wersja.txt",
  "files": [
    "/danaco-nexus/danaco-cache/accounts/danaco-official/tmp/pp-probe/cwd/dane.json"
  ],
  "results_dir": "/danaco-nexus/danaco-cache/accounts/danaco-official/tmp/pp-probe/cwd/wynik",
  "replace": true,
  "expect_files": [
    "wersja.txt",
    "*.csv"
  ]
}
```

```text
EXIT 0 · 0,0 s · 1 plik 6 B → /danaco-nexus/danaco-cache/accounts/danaco-official/tmp/pp-probe/cwd/wynik
wersja.txt 6 B
BRAK oczekiwanych plików: *.csv
poprzednia zawartość katalogu wyników w koszu sesji: op-1 (Undo)
```

Polecenie zapisujące poza `$OUTPUT_DIR`: alarm, polecenie nie rusza:

```json
{
  "command": "jq -r .name $INPUT_DIR/dane.json > /danaco-nexus/danaco-cache/accounts/danaco-official/tmp/pp-probe/cwd/notatka.txt",
  "files": [
    "/danaco-nexus/danaco-cache/accounts/danaco-official/tmp/pp-probe/cwd/dane.json"
  ]
}
```

```text
!!! ALARM: POLECENIE ZMIENIA ALBO USUWA PLIKI POZA KATALOGIEM WYNIKÓW — NIE URUCHOMIONO !!!
  - przekierowanie nadpisujące plik (>): jq -r .name $INPUT_DIR/dane.json > /danaco-nexus/danaco-cache/accounts/danaco-official/tmp/pp-probe/cwd/notatka.txt
Cele poza $OUTPUT_DIR: /danaco-nexus/danaco-cache/accounts/danaco-official/tmp/pp-probe/cwd/notatka.txt
Jeżeli te zmiany są zamierzone, powtórz wywołanie z intended=["/danaco-nexus/danaco-cache/accounts/danaco-official/tmp/pp-probe/cwd/notatka.txt"]
!!!
```

To samo polecenie z potwierdzeniem w `intended`, gdy plik celu już istnieje i jego treść się zmienia: zmiana wykonana, jej cofnięcie umożliwia `Undo` (cel nowy albo niezmieniony nie daje wiersza `zmiany poza katalogiem wyników`):

```json
{
  "command": "jq -r .name $INPUT_DIR/dane.json > /danaco-nexus/danaco-cache/accounts/danaco-official/tmp/pp-probe/cwd/notatka.txt",
  "files": [
    "dane.json"
  ],
  "intended": [
    "/danaco-nexus/danaco-cache/accounts/danaco-official/tmp/pp-probe/cwd/notatka.txt"
  ]
}
```

```text
EXIT 0 · 0,0 s · 0 plików
zmiany poza katalogiem wyników: op-1 (Undo)
```

Polecenie zakończone błędem, wyjście ograniczone do wierszy błędów:

```json
{"command": "gron /nie/ma/pliku.json", "output": "errors"}
```

```text
EXIT 1 · 0,0 s · 0 plików
open /nie/ma/pliku.json: no such file or directory
```

Postęp z wyrażenia regularnego i wynik bez wyjścia polecenia:

```json
{
  "command": "for i in 25 50 100; do echo \"klatki $i%\"; done; jq -n '{gotowe:true}' > stan.json",
  "progress_regex": "(\\d+)%",
  "output": "none",
  "results_dir": "stan"
}
```

```text
EXIT 0 · 0,0 s · 1 plik 21 B → /danaco-nexus/danaco-cache/accounts/danaco-official/tmp/pp-probe/cwd/stan
stan.json 21 B
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`, a postęp (ostatni wiersz wyjścia albo procent z `progress_regex`) zdarzeniami stanu. Parametru oczekiwania nie ma; stan i zatrzymanie obsługuje `Work`.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, a pełne wyjście polecenia w plikach sesji.
- Kontrole przed startem (czekanie, przydział profilu, pliki wejściowe, karty, alarm, katalog wyników, zgoda) odrzucają wywołanie bez uruchomienia polecenia.
- Karta: program bez odczytanej karty wstrzymuje pierwsze wywołanie (`ERR card_required`), a wynik zawiera kartę skróconą i zapisuje ją jako odczytaną.
- Alarm (dwa kroki): polecenie zmieniające albo usuwające pliki poza `$OUTPUT_DIR` rusza dopiero po powtórzeniu celów w `intended`; istniejące cele dostają migawkę, a zmianę ich treści cofa `Undo`.
- Katalog wyników z zawartością wymaga `replace: true`; poprzednia zawartość trafia do kosza sesji (`Undo`).
- Uruchomienia czekają w kolejce zadań ciężkich (stan `w kolejce zadań ciężkich: N`); zatrzymanie kończy polecenie także na serwerze programów.

## Pułapki i typowe błędy

- `ERR card_required: polecenie nie zostało uruchomione; karty programów (…) są poniżej…` — przeczytaj kartę z wyniku i powtórz wywołanie bez zmian.
- `!!! ALARM: POLECENIE ZMIENIA ALBO USUWA PLIKI POZA KATALOGIEM WYNIKÓW — NIE URUCHOMIONO !!!` — zapisuj ścieżkami względnymi do `$OUTPUT_DIR` albo powtórz wywołanie z `intended` z komunikatu. Alarm wywołuje ścieżka bezwzględna, `~`, `..`, zmienna inna niż `$OUTPUT_DIR` i zmiana po `cd`.
- `ERR results_exist: Katalog wyników … zawiera N poz.` — podaj `replace: true` albo inny `results_dir`.
- `ERR not_found: Nie ma plików wejściowych: …` — ścieżka względna jest liczona od katalogu roboczego wywołania.
- `ERR waiting_command: Polecenie czekające (…) jest odrzucane.` — usuń czekanie z polecenia.
- `ERR outside_assignment`, `ERR protected_path`, `ERR permission_denied`, `ERR command_rejected` — program spoza przydziału profilu, plik chroniony, brak zgody, polecenie odrzucone przez strażnicę terminala.
- `BRAK oczekiwanych plików: …` przy `EXIT 0` to wynik z błędem.
- Plik wejściowy to `$INPUT_DIR/nazwa`, nie `nazwa`: katalogiem bieżącym polecenia jest `$OUTPUT_DIR`.
- Praca zdalna: `ERR nexus_unreachable`, `ERR stage_failed`; `UWAGA: pobranie wyników nie powiodło się` zostawia katalog roboczy.

## Narzędzia powiązane

- `Bash` — zwykłe polecenia systemu sesji w katalogu projektu; `ProgramsRun` jest do pracy programem katalogu na plikach wejściowych z wynikami w osobnym katalogu.
- `ProgramsDescribe` — karta i instrukcja programu; odczyt przed uruchomieniem oszczędza wstrzymane pierwsze wywołanie.
- `SearchPrograms` — znajduje program do zadania opisanego słowami.
- `ProgramsCatalog` — wykaz kategorii i programów katalogu.
- `Work` — stan, wyjście, ponowne doręczenie wyniku i zatrzymanie trwającego uruchomienia.
- `Undo` — cofa zmianę celów potwierdzonych w `intended` i przywraca zawartość katalogu wyników zastąpioną przez `replace`.
