---
name: vm-design-studio-status
description: "Stan puli design-studio w trzech wierszach: wolne gniazda, kolejka, własna sesja. Używaj, gdy pada „czy sandbox działa”, „czy jest wolne gniazdo”, „ile zostało do zatrzymania”, „która jestem w kolejce”, oraz przed `VmDesignStudioStart`, gdy nie wiadomo, czy sesja już istnieje."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioStatus
  plugin: vm
  version: "1.1.0"
---

# VmDesignStudioStatus — stan puli i własnej sesji

## Do czego służy

`VmDesignStudioStatus` pyta klienta maszyn o stan puli `design-studio` i zwraca trzy wiersze: `gniazda: wolne W/N` (z wolnym miejscem na dysku i znacznikiem `etag`), `kolejka: N` (z własną pozycją, gdy sesja czeka) oraz `sesja <id>: …` ze stanem (`gotowa` albo `startuje`), gniazdem, czasem pracy, bezczynnością od jednej minuty i czasem do samoczynnego zatrzymania. Narzędzie nie uruchamia maszyny i nie zmienia stanu własnej sesji.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| czy własna sesja działa, w którym gnieździe i jak długo | `VmDesignStudioStatus` |
| wolne gniazda i długość kolejki przed startem | `VmDesignStudioStatus` |
| ile czasu zostało do samoczynnego zatrzymania | `VmDesignStudioStatus` |
| zajętość kilku pul jednym wywołaniem | `VmCatalog` z zajętością |
| limity, role i skill maszyny | `VmDesignStudioInfo` |
| uruchomienie albo zakończenie sesji | `VmDesignStudioStart`, `VmDesignStudioStop` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Profil sandboxa, którego dotyczy wywołanie; przy kilku sandboxach otwartych w tej samej sesji wskazuje właściwy. Domyślnie brak. |
| `unchanged_since` | string | nie | Znacznik `etag` z poprzedniego wyniku, od 1 do 64 znaków; zgodny daje jednowierszowy wynik `bez zmian [etag …]`, niezgodny pełny stan. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Znacznik `etag` liczy się z liczby gniazd, liczby sesji, długości kolejki, własnej pozycji w kolejce oraz gotowości i gniazda własnej sesji; upływ czasu go nie zmienia.

## Przykłady

Stan puli z działającą sesją własną (odpowiedź klienta z testów programu):

```json
{"profile": "web"}
```

```text
gniazda: wolne 1/2, wolne miejsce 120.5 GB [etag 146d00f2]
kolejka: 1
sesja abcd1234: gotowa, gniazdo 1, trwa 2 min 5 s
```

Sesja o innej nazwie nie istnieje; nawias wymienia sesje konta:

```json
{"vm_session": "inna"}
```

```text
gniazda: wolne 1/2, wolne miejsce 120.5 GB [etag bed2fd07]
kolejka: 1
sesja inna: brak (inne sesje konta: abcd1234)
```

Ponowne zapytanie ze znacznikiem poprzedniego wyniku:

```json
{"unchanged_since": "146d00f2"}
```

```text
bez zmian [etag 146d00f2]
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta: nie uruchamia maszyny, nie wymaga odczytanego skilla i nie liczy się jako użycie maszyny, więc nie przesuwa samoczynnego zatrzymania ustawionego przez `ttl_min`.
- Dopisek `samoczynne zatrzymanie za …` pojawia się tylko dla sesji uruchomionej z `ttl_min`; dopisek `bezczynna …` podaje bezczynność zgłoszoną przez pulę, gdy wynosi co najmniej minutę.
- Jak każde narzędzie maszyn poza `VmDesignStudioInfo`, wywołanie zatrzymuje inne sesje maszyn tej sesji Code CLI, które przekroczyły `ttl_min` bez ustawionego zatrzymania na zegarze; wynik dostaje wtedy na początku wiersz `samoczynnie zatrzymano <pula>/<sesja> (bezczynność ponad N min)`.
- Gotowość po `VmDesignStudioStart` przychodzi sama zdarzeniem wyniku startu; odpytywanie stanu w oczekiwaniu na start jest zbędne.

## Pułapki i typowe błędy

- `sesja <id>: brak` — pod tą nazwą nie ma sesji; nawias `(inne sesje konta: …)` podaje nazwy do pola `vm_session`. Brak sesji nie jest błędem wywołania.
- `sesja <id>: startuje` — maszyna ma gniazdo, ale nie jest gotowa; polecenia wyślij po wyniku startu.
- `EXIT 1 …` z komunikatem klienta maszyn — usługa maszyn odmówiła; treść komunikatu jest w drugim wierszu.
- `EXIT 127 0 ms` z wierszem `Brak polecenia … w PATH.` — na serwerze nie ma klienta maszyn; zgłoś Operatorowi.
- `ERR pool_not_assigned: Pula design-studio nie należy do przydziału maszyn tego profilu.` — pula poza przydziałem profilu.
- `ERR invalid_argument: Pole vm_session: wartość nie może zaczynać się od „-”.` — popraw identyfikator sesji.
- Gdy klient zwróci tekst zamiast danych strukturalnych, wynik zawiera ten tekst bez trzech wierszy i bez `etag`.
- Przy dwóch sandboxach tej samej sesji wiersz sesji opisuje sandbox o profilu z pola `profile`; bez `profile` pierwszy z listy.

## Narzędzia powiązane

- `VmDesignStudioStart` — uruchamia sesję, której stan pokazuje to narzędzie.
- `VmDesignStudioStop` — kończy sesję w dwóch krokach.
- `VmDesignStudioInfo` — podaje limity puli, role i skill maszyny.
- `VmCatalog` — pokazuje zajętość wielu pul jednym wywołaniem.
