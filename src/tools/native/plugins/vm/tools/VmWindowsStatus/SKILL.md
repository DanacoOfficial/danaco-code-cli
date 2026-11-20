---
name: vm-windows-status
description: "Stan puli maszyn Windows w trzech wierszach: wolne gniazda, kolejka i własna sesja z czasem pracy, bezczynnością i czasem do samoczynnego zatrzymania. Używaj, gdy pada „czy maszyna Windows działa”, „ile jest wolnych gniazd”, „czy stoję w kolejce”, „kiedy maszyna sama się zatrzyma”, oraz przed VmWindowsStart, gdy nie wiadomo, czy sesja już istnieje."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmWindowsStatus
  plugin: vm
  version: "1.1.0"
---

# VmWindowsStatus — stan puli windows i własnej sesji

## Do czego służy

`VmWindowsStatus` odczytuje stan puli `windows` i zwraca trzy wiersze: `gniazda` (wolne i wszystkie, wolne miejsce w GB, znacznik `etag`), `kolejka` (długość i własna pozycja) oraz `sesja <identyfikator>` (stan `gotowa` albo `startuje`, gniazdo, czas pracy, bezczynność od 1 minuty, czas do samoczynnego zatrzymania). Gdy własnej sesji nie ma, trzeci wiersz ma wartość `brak` i wymienia inne sesje konta. Narzędzie niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| czy własna sesja maszyny Windows działa i ile ma czasu do samoczynnego zatrzymania | `VmWindowsStatus` |
| ile gniazd puli `windows` jest wolnych i jak długa jest kolejka | `VmWindowsStatus` |
| zajętość wszystkich pul jednym wywołaniem | `VmCatalog` z `occupancy: true` |
| zasoby, limity i skill maszyny | `VmWindowsInfo` |
| uruchomienie sesji | `VmWindowsStart` |
| zakończenie sesji | `VmWindowsStop` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: 1–100 znaków spośród liter, cyfr, `.`, `_`, `@`, `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI, więc wywołania bez tego pola trafiają do tej samej maszyny. |
| `unchanged_since` | string | nie | Znacznik `etag` z poprzedniego wyniku, 1–64 znaki. Zgodny daje wynik `bez zmian [etag …]`, niezgodny pełne trzy wiersze. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście (od 0); pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Znacznik `etag` (8 znaków szesnastkowych) zależy od liczby gniazd, liczby sesji, długości kolejki, własnej pozycji w kolejce oraz gotowości i gniazda własnej sesji. Czas pracy i bezczynność nie zmieniają znacznika.

## Przykłady

Sesja działająca, uruchomiona z limitem bezczynności 30 minut:

```json
{}
```

```text
gniazda: wolne 1/2, wolne miejsce 120.5 GB [etag df0ddc61]
kolejka: 1
sesja abcd1234: gotowa, gniazdo 2, trwa 2 min 5 s, bezczynna 2 min 5 s, samoczynne zatrzymanie za 27 min 55 s
```

Ponowne sprawdzenie ze znacznikiem poprzedniego wyniku:

```json
{ "unchanged_since": "df0ddc61" }
```

```text
bez zmian [etag df0ddc61]
```

Brak własnej sesji; gniazdo zajmuje inna sesja konta:

```json
{}
```

```text
gniazda: wolne 1/2, wolne miejsce 120.5 GB [etag 5c0d27f2]
kolejka: 0
sesja abcd1234: brak (inne sesje konta: inna-praca)
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca od razu, a wynik przychodzi zdarzeniem `result`; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta stan puli: nie uruchamia, nie zatrzymuje i nie zmienia maszyny, więc nie ma podglądu zmiany ani cofania.
- Wywołanie nie liczy się jako użycie maszyny: nie przesuwa terminu samoczynnego zatrzymania ustawionego przy starcie.
- Gotowości maszyny po `VmWindowsStart` nie trzeba sprawdzać tym narzędziem: wynik startu przychodzi sam, także po oczekiwaniu w kolejce.
- Stan dotyczy sesji wskazanej przez `vm_session`; bez tego pola jest to sesja domyślna tej sesji Code CLI.

## Pułapki i typowe błędy

- `EXIT 1 1.2 s` z komunikatem klienta maszyn w kolejnym wierszu — usługa maszyn nie odpowiedziała poprawnie; ponów po chwili, a przy powtórzeniu zgłoś to użytkownikowi.
- `ERR pool_not_assigned: Pula windows nie należy do przydziału maszyn tego profilu.` — profil nie ma dostępu do tej puli.
- `ERR invalid_argument: vm_session: niezgodne ze wzorcem ^[A-Za-z0-9._@-]+$` — identyfikator ze spacją albo innym niedozwolonym znakiem.
- `sesja …: brak` przy działającej maszynie oznacza zwykle inny identyfikator: maszyna uruchomiona z własnym `vm_session` wymaga tego samego pola w każdym wywołaniu.
- Wynik `bez zmian` nie podaje czasu do samoczynnego zatrzymania; aby go odczytać, wywołaj narzędzie bez `unchanged_since`.
- Odpytywanie stanu w pętli nie przyspiesza startu i zużywa kontekst; na zdarzenie wyniku należy po prostu poczekać.
- Wiersz `samoczynnie zatrzymano …` na początku wyniku informuje, że przy okazji tego wywołania zatrzymano inną sesję po limicie bezczynności.

## Narzędzia powiązane

- `VmWindowsStart` — uruchamia sesję; `VmWindowsStatus` pokazuje wcześniej, czy sesja już działa i czy jest wolne gniazdo.
- `VmWindowsStop` — kończy sesję i zwalnia gniazdo.
- `VmWindowsInfo` — opis puli i skill maszyny; nie podaje zajętości.
- `VmCatalog` — wykaz i zajętość wszystkich pul, bez danych o własnej sesji.
