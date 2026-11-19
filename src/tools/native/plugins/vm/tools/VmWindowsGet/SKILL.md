---
name: vm-windows-get
description: "Pobranie plików z katalogu pracy maszyny Windows do katalogu na serwerze, z wykazem rozmiarów i skrótów oraz alarmem przed nadpisaniem pliku o innej treści. Używaj, gdy pada „pobierz wyniki z maszyny Windows”, „zabierz zbudowane pliki”, „ściągnij logi z maszyny”, „skopiuj to z maszyny na serwer”, oraz zawsze przed zatrzymaniem maszyny, na której powstały potrzebne pliki."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmWindowsGet
  plugin: vm
  version: "1.1.0"
---

# VmWindowsGet — pobranie plików z maszyny Windows na serwer

## Do czego służy

`VmWindowsGet` pobiera pliki i katalogi z katalogu pracy maszyny `windows` (`C:\praca`) do katalogu na serwerze. Pliki trafiają najpierw do katalogu sesji i są porównywane z zawartością `target_dir`: nowe są zapisywane, identyczne pomijane, a plik o innej treści wstrzymuje cały zapis alarmem. Wynik to wiersz podsumowania `pobrano N plików (rozmiar) do <katalog>` z uwagami oraz po jednym wierszu `ścieżka rozmiar skrót` na zapisany plik.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| zabranie wyników budowania, raportów albo logów z maszyny Windows | `VmWindowsGet` |
| ponowne pobranie tylko plików zmienionych od poprzedniego pobrania | `VmWindowsGet` z `newer_only: true` |
| pobranie ostatnich plików razem z zatrzymaniem maszyny | `VmWindowsStop` z `plan_id`, `get_paths` i `target_dir` |
| wysłanie plików z serwera do maszyny | `VmWindowsUpload` |
| podgląd treści albo wykaz plików w maszynie bez pobierania | `VmWindowsExec` |
| cofnięcie nadpisania pliku na serwerze | `Undo` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: 1–100 znaków spośród liter, cyfr, `.`, `_`, `@`, `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI, więc wywołania bez tego pola trafiają do tej samej maszyny. |
| `paths` | array<string> | tak | Od 1 do 100 ścieżek plików albo katalogów względem katalogu pracy maszyny; gwiazdka dozwolona; wartość nie może zaczynać się od `-`. |
| `target_dir` | string | tak | Katalog docelowy na serwerze (do 4096 znaków); pliki zachowują ścieżki względne. Ścieżka względna jest liczona od katalogu roboczego wywołania. |
| `replace` | boolean | nie | Pozwala nadpisać pliki o innej treści; poprzednia treść trafia do migawki sesji (operacja `op-N`). Domyślnie `false`. |
| `newer_only` | boolean | nie | Pomija pliki niezmienione od poprzedniego pobrania w tej sesji maszyny. Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście (od 0); pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Uwagi w wierszu podsumowania: `nadpisano N (op-N)`, `identyczne N`, `bez zmian od poprzedniego pobrania N`, `chronione pominięte N`, `pominięte przez maszynę: …`. Skrót to 12 pierwszych znaków sha256 treści.

## Przykłady

Pierwsze pobranie katalogu `dist`:

```json
{ "paths": ["dist"], "target_dir": "/projekty/app/wyniki" }
```

```text
pobrano 2 plików (11 B) do /projekty/app/wyniki
dist/app.js 4 B a405eba78bf2
dist/raport.txt 7 B 743029077b62
```

Ponowne pobranie po zmianie pliku w maszynie; zapis wstrzymany alarmem:

```json
{ "paths": ["dist"], "target_dir": "/projekty/app/wyniki" }
```

```text
!!! ALARM: pobranie nadpisałoby 1 plików o innej treści w /projekty/app/wyniki; zapis wstrzymany, nic nie zmieniono.
- dist/app.js (9 B)
Kontynuacja: to samo wywołanie z replace=true (poprzednia treść trafi do migawki sesji; cofnięcie narzędziem Undo).
```

To samo wywołanie z zgodą na nadpisanie:

```json
{ "paths": ["dist"], "target_dir": "/projekty/app/wyniki", "replace": true }
```

```text
pobrano 1 plików (9 B) do /projekty/app/wyniki; nadpisano 1 (op-1), identyczne 1
dist/app.js 9 B 81fa2dbdc165
```

Pobranie przyrostowe bez zmian w maszynie:

```json
{ "paths": ["dist"], "target_dir": "/projekty/app/wyniki", "newer_only": true }
```

```text
pobrano 0 plików (0 B) do /projekty/app/wyniki; bez zmian od poprzedniego pobrania 2
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca od razu, a wynik przychodzi zdarzeniem `result`; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Alarm przed zapisem: gdy choć jeden pobrany plik różni się treścią od istniejącego w `target_dir`, wynik zaczyna się od `!!! ALARM`, jest błędem i żaden plik nie zostaje zapisany, także nowy.
- Nadpisanie wymaga ponowienia z `replace: true`; poprzednia treść trafia do migawki sesji jako operacja `op-N`, którą cofa `Undo`.
- Pliki nowe są zapisywane bez migawki; plików identycznych narzędzie nie zapisuje.
- Ścieżki chronione nie są zapisywane: plik docelowy objęty ochroną jest pomijany i liczony w `chronione pominięte N`.
- Wymagana jest działająca sesja; po `VmWindowsStop` dane maszyny nie istnieją.

## Pułapki i typowe błędy

- `ERR invalid_argument: target_dir: wymagane` albo `paths: wymagane` — oba pola są obowiązkowe.
- `ERR invalid_argument: Pole paths: wartość nie może zaczynać się od „-”.` — ścieżki podaje się względem katalogu pracy, bez opcji.
- `ERR protected_path: Ścieżka chroniona: dostęp odrzucony przez politykę.` — `target_dir` leży w obszarze chronionym; wybierz inny katalog.
- `EXIT 1 …` z komunikatem klienta maszyn — pobranie nieudane (np. brak sesji albo brak ścieżki w maszynie); nic nie zapisano.
- `!!! ALARM` nie jest awarią: sprawdź wykaz plików i ponów z `replace: true` albo wskaż pusty `target_dir`.
- `pobrano 0 plików …; identyczne N` oznacza, że pliki już są na serwerze w tej samej treści.
- Ścieżki w `paths` są liczone od katalogu pracy maszyny (`C:\praca`), a nie od katalogu serwera; plik spoza katalogu pracy trzeba najpierw skopiować tam poleceniem `VmWindowsExec`.
- Rozmiar pobrania ogranicza limit `wyniki` puli podawany przez `VmWindowsInfo`.

## Narzędzia powiązane

- `VmWindowsUpload` — przesył w drugą stronę: wysyła katalog z serwera do maszyny.
- `VmWindowsStop` — kończy sesję; z `get_paths` pobiera pliki tym samym mechanizmem tuż przed zatrzymaniem, a jego plan wymienia pliki niepobrane od ostatniego `VmWindowsGet`.
- `VmWindowsExec` — wytwarza pliki w maszynie i pozwala sprawdzić ich położenie przed pobraniem.
- `Undo` — cofa nadpisanie plików w `target_dir` (operacja `op-N` z wyniku).
