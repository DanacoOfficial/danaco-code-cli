---
name: vm-android-get
description: "Pobranie plików z urządzenia Android do katalogu na serwerze, z alarmem przed nadpisaniem pliku o innej treści. Używaj, gdy pada „pobierz wyniki z emulatora”, „ściągnij pliki z maszyny”, „zapisz efekt pracy w projekcie”, „zabierz raport przed zatrzymaniem”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmAndroidGet
  plugin: vm
  version: "1.1.0"
---

# VmAndroidGet — pobranie plików z maszyny

## Do czego służy

`VmAndroidGet` pobiera wskazane pliki i katalogi z maszyny puli `android` do katalogu serwera `target_dir`. Pliki trafiają najpierw do katalogu sesji i są porównywane z celem: nowe są zapisywane, identyczne pomijane, a istniejący plik o innej treści wstrzymuje cały zapis alarmem. Wynik to wiersz `pobrano N plików (rozmiar) do <katalog>` z dopiskami i po jednym wierszu `ścieżka rozmiar skrót` na zapisany plik; ścieżka pliku to ścieżka urządzenia bez początkowego `/`, odtworzona pod `target_dir`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| pobranie wyników pracy z maszyny na serwer | `VmAndroidGet` |
| pobranie tylko plików zmienionych od poprzedniego pobrania | `VmAndroidGet` z `newer_only` |
| pobranie i zatrzymanie sesji jednym wywołaniem | `VmAndroidStop` z `plan_id`, `get_paths`, `target_dir` |
| wysłanie plików do maszyny | `VmAndroidUpload` |
| cofnięcie nadpisania pliku na serwerze | `Undo` |
| zrzut ekranu urządzenia | `VmAndroidScreenshot` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `paths` | array<string> | tak | Ścieżki plików i katalogów w urządzeniu, od 1 do 100 pozycji, każda do 300 znaków, gwiazdka dozwolona. Według skilla maszyny klient pobiera z `/sdcard/`, `/storage/emulated/0/` i `/data/local/tmp/` i odtwarza ścieżkę urządzenia pod `target_dir`. |
| `target_dir` | string | tak | Katalog docelowy na serwerze; ścieżka przechodzi kontrolę zapisu. Brakujące katalogi powstają. |
| `replace` | boolean | nie | Pozwala nadpisać pliki o innej treści; poprzednia treść trafia do migawki sesji (`op-N`). Domyślnie `false`. |
| `newer_only` | boolean | nie | Pomija pliki niezmienione od poprzedniego pobrania w tej sesji maszyny. Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Dopiski wiersza wyniku: `nadpisano K (op-N)`, `identyczne K`, `bez zmian od poprzedniego pobrania K`, `chronione pominięte K`, `pominięte przez maszynę: …`.

## Przykłady

Pobranie katalogu wyników (odpowiedź zaślepki klienta na rejestrze narzędzi):

```json
{"paths": ["/sdcard/Download/wynik"], "target_dir": "/srv/projekt/odbior"}
```

```text
pobrano 2 plików (18 B) do /srv/projekt/odbior
sdcard/Download/wynik/log.txt 15 B e8e5a66e15b7
sdcard/Download/wynik/raport.txt 3 B 2d27fbdf4e8c
```

Ten sam cel po zmianie pliku w urządzeniu: alarm i brak zapisu:

```json
{"paths": ["/sdcard/Download/wynik"], "target_dir": "/srv/projekt/odbior"}
```

```text
!!! ALARM: pobranie nadpisałoby 1 plików o innej treści w /srv/projekt/odbior; zapis wstrzymany, nic nie zmieniono.
- sdcard/Download/wynik/raport.txt (9 B)
Kontynuacja: to samo wywołanie z replace=true (poprzednia treść trafi do migawki sesji; cofnięcie narzędziem Undo).
```

Ponowienie z nadpisaniem:

```json
{"paths": ["/sdcard/Download/wynik"], "target_dir": "/srv/projekt/odbior", "replace": true}
```

```text
pobrano 1 plików (9 B) do /srv/projekt/odbior; nadpisano 1 (op-1), identyczne 1
sdcard/Download/wynik/raport.txt 9 B fb7db1891f01
```

Tylko pliki zmienione od poprzedniego pobrania:

```json
{"paths": ["/sdcard/Download/wynik"], "target_dir": "/srv/projekt/odbior", "newer_only": true}
```

```text
pobrano 0 plików (0 B) do /srv/projekt/odbior; bez zmian od poprzedniego pobrania 2
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Zapis na serwerze jest chroniony: istniejący plik o innej treści wstrzymuje cały zapis alarmem `!!! ALARM` z wykazem plików, a nic nie zostaje zmienione.
- To samo wywołanie z `replace: true` nadpisuje pliki jedną transakcją z migawką `op-N`; poprzednią treść przywraca `Undo`. Pliki nowe są zapisywane bez migawki.
- Pliki chronione w `target_dir` nie są zapisywane (`chronione pominięte K`).
- Limit czasu pobrania to 1800 s (`DANACO_TOOLS_VM_TRANSFER_TIMEOUT_S`); limit rozmiaru wyników podaje `VmAndroidInfo`.

## Pułapki i typowe błędy

- `!!! ALARM: pobranie nadpisałoby N plików o innej treści …` — wynik jest błędem i żaden plik, także nowy, nie został zapisany; porównaj treść i ponów z `replace: true` albo podaj inny `target_dir`.
- `EXIT 1 …` z komunikatem klienta — brak sesji albo brak wskazanego pliku w maszynie; nic nie zapisano.
- Wzorzec bez trafień nie jest błędem: gdy klient kończy pobranie bez plików, wynik brzmi `pobrano 0 plików (0 B) do <katalog>`; sprawdź ścieżki przez `VmAndroidExec`.
- `ERR protected_path: Ścieżka chroniona: dostęp odrzucony przez politykę.` — `target_dir` w obszarze chronionym.
- `ERR invalid_argument: Pole paths: wartość nie może zaczynać się od „-”.` — ścieżka nie może wyglądać jak opcja.
- Po `VmAndroidStop` pobranie jest niemożliwe: dane maszyny już nie istnieją.
- `newer_only` porównuje z poprzednim pobraniem w tej sesji maszyny, nie z zawartością `target_dir`: plik usunięty z serwera po pobraniu nie wróci, dopóki nie zmieni się w maszynie.
- W puli `android` `paths` to ścieżki urządzenia (na przykład `/sdcard/Download/raport.txt`), a nie ścieżki względne jak w pozostałych pulach; katalog `wejscie` służy do wysyłki.

## Narzędzia powiązane

- `VmAndroidUpload` — wysyła pliki w przeciwnym kierunku, z serwera do maszyny.
- `VmAndroidStop` — pole `get_paths` pobiera pliki tuż przed zatrzymaniem sesji.
- `Undo` — przywraca treść plików nadpisanych przez pobranie z `replace: true`.
- `VmAndroidExec` — sprawdza w maszynie, jakie pliki istnieją, zanim zostaną pobrane.
- `VmAndroidScreenshot` — zapisuje zrzut ekranu bez pobierania plików z urządzenia.
