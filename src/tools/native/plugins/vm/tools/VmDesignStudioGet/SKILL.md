---
name: vm-design-studio-get
description: "Pobranie plików z katalogu pracy sandboxa projektowego do katalogu na serwerze, z alarmem przed nadpisaniem pliku o innej treści. Używaj, gdy pada „pobierz wyniki z sandboxa”, „ściągnij pliki z maszyny”, „zapisz efekt pracy w projekcie”, „zabierz raport przed zatrzymaniem”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioGet
  plugin: vm
  version: "1.1.0"
---

# VmDesignStudioGet — pobranie plików z maszyny

## Do czego służy

`VmDesignStudioGet` pobiera wskazane pliki i katalogi z maszyny puli `design-studio` do katalogu serwera `target_dir`. Pliki trafiają najpierw do katalogu sesji i są porównywane z celem: nowe są zapisywane, identyczne pomijane, a istniejący plik o innej treści wstrzymuje cały zapis alarmem. Wynik to wiersz `pobrano N plików (rozmiar) do <katalog>` z dopiskami i po jednym wierszu `ścieżka rozmiar skrót` na zapisany plik.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| pobranie wyników pracy z maszyny na serwer | `VmDesignStudioGet` |
| pobranie tylko plików zmienionych od poprzedniego pobrania | `VmDesignStudioGet` z `newer_only` |
| pobranie i zatrzymanie sesji jednym wywołaniem | `VmDesignStudioStop` z `plan_id`, `get_paths`, `target_dir` |
| wysłanie plików do maszyny | `VmDesignStudioUpload` |
| cofnięcie nadpisania pliku na serwerze | `Undo` |
| odbiór wyniku renderu finalnego | `VmDesignStudioRender` z `fetch_id` |
| obejrzenie arkusza podglądu przed pobraniem | `VmDesignStudioSheet` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Profil sandboxa, którego dotyczy wywołanie; przy kilku sandboxach otwartych w tej samej sesji wskazuje właściwy. Domyślnie brak. |
| `paths` | array<string> | tak | Ścieżki plików i katalogów względem `/praca`, od 1 do 100 pozycji, każda do 300 znaków, gwiazdka dozwolona. |
| `target_dir` | string | tak | Katalog docelowy na serwerze; ścieżka przechodzi kontrolę zapisu. Brakujące katalogi powstają. |
| `replace` | boolean | nie | Pozwala nadpisać pliki o innej treści; poprzednia treść trafia do migawki sesji (`op-N`). Domyślnie `false`. |
| `newer_only` | boolean | nie | Pomija pliki niezmienione od poprzedniego pobrania w tej sesji maszyny. Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Dopiski wiersza wyniku: `nadpisano K (op-N)`, `identyczne K`, `bez zmian od poprzedniego pobrania K`, `chronione pominięte K`, `pominięte przez maszynę: …`.

## Przykłady

Pobranie wyników; jeden plik pominęła maszyna (odpowiedź klienta z testów programu):

```json
{"paths": ["wynik/*"], "target_dir": "/srv/projekt/wyniki", "profile": "web"}
```

```text
pobrano 2 plików (78 B) do /srv/projekt/wyniki; pominięte przez maszynę: wynik/tmp.cache
wynik/baner.png 72 B ea2e756cfae7
wynik/baner.svg 6 B d4dc56669143
```

Ten sam cel po zmianie pliku w sandboxie: alarm i brak zapisu:

```json
{"paths": ["wynik/*"], "target_dir": "/srv/projekt/wyniki", "profile": "web"}
```

```text
!!! ALARM: pobranie nadpisałoby 1 plików o innej treści w /srv/projekt/wyniki; zapis wstrzymany, nic nie zmieniono.
- wynik/baner.svg (15 B)
Kontynuacja: to samo wywołanie z replace=true (poprzednia treść trafi do migawki sesji; cofnięcie narzędziem Undo).
```

Ponowienie z nadpisaniem:

```json
{"paths": ["wynik/*"], "target_dir": "/srv/projekt/wyniki", "profile": "web", "replace": true}
```

```text
pobrano 1 plików (15 B) do /srv/projekt/wyniki; nadpisano 1 (op-1), identyczne 1
wynik/baner.svg 15 B 1ebf5521a6ff
```

Plik, którego nie ma w `/praca`:

```json
{"paths": ["wynik/nie-ma.png"], "target_dir": "/srv/projekt/wyniki"}
```

```text
EXIT 1 1.2 s
brak pliku wynik/nie-ma.png
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Zapis na serwerze jest chroniony: istniejący plik o innej treści wstrzymuje cały zapis alarmem `!!! ALARM` z wykazem plików, a nic nie zostaje zmienione.
- To samo wywołanie z `replace: true` nadpisuje pliki jedną transakcją z migawką `op-N`; poprzednią treść przywraca `Undo`. Pliki nowe są zapisywane bez migawki.
- Pliki chronione w `target_dir` nie są zapisywane (`chronione pominięte K`).
- Limit czasu pobrania to 1800 s (`DANACO_TOOLS_VM_TRANSFER_TIMEOUT_S`); limit rozmiaru wyników podaje `VmDesignStudioInfo`.

## Pułapki i typowe błędy

- `!!! ALARM: pobranie nadpisałoby N plików o innej treści …` — wynik jest błędem i żaden plik, także nowy, nie został zapisany; porównaj treść i ponów z `replace: true` albo podaj inny `target_dir`.
- `EXIT 1 …` z komunikatem klienta — brak sesji albo brak wskazanego pliku w maszynie; nic nie zapisano.
- Wzorzec bez trafień nie jest błędem: gdy klient kończy pobranie bez plików, wynik brzmi `pobrano 0 plików (0 B) do <katalog>`; sprawdź ścieżki przez `VmDesignStudioExec`.
- `ERR protected_path: Ścieżka chroniona: dostęp odrzucony przez politykę.` — `target_dir` w obszarze chronionym.
- `ERR invalid_argument: Pole paths: wartość nie może zaczynać się od „-”.` — ścieżka nie może wyglądać jak opcja.
- Po `VmDesignStudioStop` pobranie jest niemożliwe: dane maszyny już nie istnieją.
- `newer_only` porównuje z poprzednim pobraniem w tej sesji maszyny, nie z zawartością `target_dir`: plik usunięty z serwera po pobraniu nie wróci, dopóki nie zmieni się w maszynie.
- Według skilla maszyny klient sandboxa wymaga obejrzenia arkusza podglądu przed pobraniem; odmowa przychodzi jako `EXIT` z komunikatem klienta. Najpierw `VmDesignStudioSheet`.

## Narzędzia powiązane

- `VmDesignStudioUpload` — wysyła pliki w przeciwnym kierunku, z serwera do maszyny.
- `VmDesignStudioStop` — pole `get_paths` pobiera pliki tuż przed zatrzymaniem; plan wymienia pliki niepobrane.
- `Undo` — przywraca treść plików nadpisanych przez pobranie z `replace: true`.
- `VmDesignStudioExec` — sprawdza w maszynie, jakie pliki istnieją, zanim zostaną pobrane.
- `VmDesignStudioSheet` — zwraca arkusz podglądu do obejrzenia przed pobraniem.
- `VmDesignStudioRender` — odbiera wynik renderu finalnego zleconego poza gniazdem.
