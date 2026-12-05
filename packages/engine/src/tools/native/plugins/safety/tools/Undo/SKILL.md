---
name: undo
description: "Cofanie operacji zmieniających pliki wykonanych w sesji: ostatniej, wskazanej identyfikatorem albo wszystkich zmian jednego pliku od podanego momentu, z wykazem operacji, różnicą treści, podglądem i ochroną przed nadpisaniem późniejszych zmian. Używaj, gdy pada „cofnij ostatnią zmianę”, „przywróć poprzednią wersję pliku”, „wycofaj tę edycję”, „co zostało zmienione w bieżącej sesji”, „pokaż różnicę operacji”, „przywróć usunięty plik”."
license: "Plik LICENSE pluginu safety"
metadata:
  tool: Undo
  plugin: safety
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/safety/tools/Undo/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Undo — cofanie operacji zmieniających pliki

## Do czego służy

`Undo` przywraca stan plików sprzed operacji zapisanej w dzienniku sesji. Każdy zapis narzędzi `Write`, `Edit`, `NotebookEdit` i `Delete` oraz zmiany plików wykryte po poleceniu terminala (`migawka op-N`) są operacją `op-N` z migawką treści sprzed zmiany. Narzędzie cofa ostatnią operację, operację wskazaną albo cały łańcuch zmian jednego pliku; podaje też wykaz operacji i różnicę treści. Wynik cofnięcia to `op-M: cofnięto op-N, plików K` z wierszem na plik.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| cofnięcie ostatniej zmiany plików w sesji | `Undo` (polecenie `last`) |
| cofnięcie konkretnej operacji `op-N` | `Undo` z `action: "operation"` |
| powrót jednego pliku do stanu sprzed serii zmian | `Undo` z `action: "file"` |
| wykaz zmian sesji, także usunięć | `Undo` z `action: "list"` |
| różnica treści wprowadzona operacją | `Undo` z `action: "show"` |
| przywrócenie wybranych pozycji z kosza sesji | `Delete` z `action: "restore"` |
| powrót całej przestrzeni roboczej do stanu z początku tury | `SessionRewind` |
| powrót repozytorium do punktu kontrolnego | `GitCheckpoint` |
| poprawienie zmiany zamiast jej cofania | `Edit` |

## Polecenia i parametry

Polecenie wybiera parametr `action`; domyślne to `last`.

| Polecenie | Skutek | Parametry wymagane |
|---|---|---|
| `last` | cofa ostatnią operację sesji; operacje cofające są pomijane | — |
| `operation` | cofa operację o podanym identyfikatorze, także operację cofającą (ponowienie zmiany) | `operation_id` |
| `file` | cofa wszystkie zmiany jednego pliku od wskazanego momentu do stanu sprzed najstarszej z nich | `file_path` |
| `list` | wykaz operacji od najnowszej; niczego nie zmienia | — |
| `show` | szczegóły operacji z różnicą treści; niczego nie zmienia | `operation_id` |

| Parametr | Typ | Polecenia | Opis i wartość domyślna |
|---|---|---|---|
| `operation_id` | string | `operation`, `show` | Identyfikator `op-N` z wyniku narzędzia zapisu albo z wykazu. Wymagany. |
| `file_path` | string | `file`, `list` | W `file` plik, którego zmiany są cofane (wymagany); w `list` filtr wykazu do operacji tego pliku. |
| `since` | string | `file` | Początek zakresu: `op-N` albo czas ISO 8601. Domyślnie początek sesji. |
| `dry_run` | boolean | `last`, `operation`, `file` | Podgląd z identyfikatorem planu bez zmiany plików. Domyślnie `false`. |
| `plan_id` | string | `last`, `operation`, `file` | Identyfikator `plan-N` z podglądu; wykonuje cofnięcie opisane planem. |
| `force` | boolean | `last`, `operation`, `file` | Cofa mimo konfliktu z późniejszą zmianą pliku; bieżąca treść trafia do migawki i daje się przywrócić. Domyślnie `false`. |
| `limit` | integer | `list` | Najwyższa liczba operacji, 1–500. Domyślnie 20. |
| `deleted` | boolean | `list` | Zawęża wykaz do operacji z usunięciami (zawartość kosza sesji). Domyślnie `false`. |
| `max_chars` | integer | wszystkie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Wiersz wykazu: `op-N godzina narzędzie plik-albo-liczba-plików [stan] — opis`; wykaz dłuższy niż `limit` kończy wiersz `… oraz N starszych (parametr limit)`. Stany: `[cofnięta: op-M]`, `[częściowo cofnięta: op-M]`, `[wycofana samoczynnie]`.

Skutek cofnięcia według rodzaju zmiany pliku: plik zmieniony — `przywrócenie treści`; plik utworzony — `usunięcie do kosza sesji`; plik usunięty — `przywrócenie z kosza sesji`.

## Zabezpieczenia cofania

1. **Dwa kroki.** Cofnięcie obejmujące więcej niż jeden plik albo usuwające plik (cofnięcie utworzenia) zwraca najpierw `PODGLĄD plan-N` z wykazem kroków i niczego nie zmienia; wykonuje je ponowne wywołanie z `plan_id`. Cofnięcie zmiany treści jednego pliku wykonuje się od razu; podgląd na żądanie daje `dry_run: true`. Plan jest jednorazowy, ważny 900 s i traci ważność po zmianie plików.
2. **Ochrona późniejszych zmian.** Gdy plik różni się od stanu pozostawionego przez cofaną operację (zmieniono go po cofanej operacji), cofnięcie zgłasza konflikt: w podglądzie wiersz `KONFLIKT ścieżka — przyczyna` i `Konflikt wstrzymuje cofnięcie; wykonanie wymaga force=true w podglądzie.`, przy wykonaniu `ERR conflict`. Z `force: true` bieżąca treść trafia do migawki, a wynik ma wiersz `nadpisano późniejszą zmianę:`.
3. **Cofnięcie jest operacją.** Każde cofnięcie zapisuje nową operację `op-M` i samo daje się cofnąć poleceniem `operation` (ponowienie zmiany). Operacja pierwotna dostaje stan `[cofnięta: op-M]`.
4. **Kontrola kompletności.** Cofnięcie zmian jednego pliku z operacji wieloplikowej dopisuje `uwaga: op-N obejmuje także pliki pozostawione bez zmian: …`, aby pozostałe pliki tej operacji nie zostały pominięte przez przeoczenie.
5. **Kosz sesji.** Plik usuwany przy cofnięciu utworzenia trafia do kosza sesji, nie jest kasowany.
6. **Zgoda.** Przed zmianą plików narzędzie prosi o zgodę Code CLI; odmowa daje `ERR permission_denied`.

Dziennik i migawki leżą w `$DANACO_SESSION/native/safety/` (`journal.jsonl`, `operations/op-N/before-<i>`, `operations/op-N/change.diff`).

## Przykłady

Wykaz operacji sesji:

```json
{ "action": "list" }
```

```text
op-5 22:42:20 Edit /work/app/x.py — cofnięcie op-4
op-4 22:42:20 Write /work/app/x.py [cofnięta: op-5] — zapis plików: 1
op-3 22:42:19 Write /work/app/x.py [wycofana samoczynnie] — zapis plików: 1
op-2 22:42:19 Write /work/app/conf.yaml — zapis plików: 1
op-1 22:42:19 Write /work/app/NOTES.md — zapis plików: 1
```

Cofnięcie wskazanej operacji (jeden plik, zmiana treści — wykonanie od razu):

```json
{ "action": "operation", "operation_id": "op-6" }
```

```text
op-7: cofnięto op-6, plików 1
  przywrócenie treści /work/app/conf.yaml
```

Cofnięcie ostatniej operacji, która utworzyła dwa pliki — najpierw podgląd:

```json
{}
```

```text
PODGLĄD plan-1: cofnięcie op-4, plików 2
  usunięcie do kosza sesji /work/app/a/two.txt
  usunięcie do kosza sesji /work/app/a/one.txt
Wykonanie: Undo z plan_id=plan-1 (plan traci ważność po zmianie plików).
```

Podgląd na żądanie i wykonanie planu:

```json
{ "dry_run": true }
```

```text
PODGLĄD plan-2: cofnięcie op-2, plików 1
  przywrócenie treści /work/app/app.ts
Wykonanie: Undo z plan_id=plan-2 (plan traci ważność po zmianie plików).
```

```json
{ "plan_id": "plan-2" }
```

```text
op-3: cofnięto op-2, plików 1
  przywrócenie treści /work/app/app.ts
```

Szczegóły operacji z różnicą:

```json
{ "action": "show", "operation_id": "op-1" }
```

```text
op-1 22:38:35 Write /work/app/new.txt — zapis plików: 1
  utworzono /work/app/new.txt +2 −0
--- /work/app/new.txt
+++ /work/app/new.txt
@@ -0,0 +1,2 @@
+pierwszy
+drugi
```

Przywrócenie pliku usuniętego narzędziem `Delete`:

```json
{ "action": "operation", "operation_id": "op-2" }
```

```text
op-5: cofnięto op-2, plików 1
  przywrócenie z kosza sesji /work/app/src/legacy.ts
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Do kontekstu trafia najwyżej 1000 znaków (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Zasięg: operacje tej sesji zapisane przez narzędzia zmieniające pliki oraz migawki poleceń terminala. Zmian wykonanych poza sesją narzędzie nie zna.
- Dwa kroki: cofnięcie wielu plików albo cofnięcie utworzenia pliku zwraca `PODGLĄD plan-N` i nic nie zmienia; wykonaj je wywołaniem z `plan_id`. Cofnięcie zmiany treści jednego pliku następuje od razu.
- Konflikt z późniejszą zmianą pliku wstrzymuje cofnięcie; `force: true` nadpisuje ją, a nadpisana treść zostaje w migawce.
- Cofnięcie jest nową operacją `op-M` i daje się cofnąć poleceniem `operation`.
- Polecenie `last` pomija operacje cofające: dwa kolejne wywołania cofają dwie kolejne zmiany, a nie cofają cofnięcia.
- Plik usuwany przy cofnięciu trafia do kosza sesji.

## Pułapki i typowe błędy

- `ERR nothing_to_undo: Operacja op-2 jest już cofnięta.`; `Brak zmian pliku /work/app/app.ts do cofnięcia we wskazanym zakresie.` — sprawdź stan w `action: "list"`.
- `ERR not_found: Brak operacji op-99. Wykaz operacji zwraca polecenie list.`
- `ERR plan_not_found: Brak planu plan-77.`; `ERR plan_used`, `ERR plan_expired`, `ERR plan_stale` — wykonaj podgląd ponownie.
- `ERR conflict` — plik zmieniono po cofanej operacji; obejrzyj różnicę (`action: "show"`), potem zdecyduj o `force: true`. Wartość `force` zapisuje podgląd: plan utworzony bez `force` nie nadpisze konfliktu.
- `ERR invalid_argument` — brak `operation_id` w `operation` i `show` albo `file_path` w `file`.
- Wynik `PODGLĄD plan-N` nie jest cofnięciem: pliki pozostają bez zmian do wywołania z `plan_id`.
- Operacja ze stanem `[wycofana samoczynnie]` została już przywrócona przez kontrolę po zapisie; nie wymaga cofania.
- `file` cofa cały łańcuch zmian pliku od `since`, także zmiany poprawne; pojedynczą zmianę cofa `operation`.
- Pusty wykaz ma treść zaczynającą się od `Brak operacji`
- Cofnięcie zmienia plik po ostatnim odczycie: kolejna zmiana narzędziem `Edit` albo `Write` bez ponownego odczytu daje `ERR stale: Plik zmienił się po odczycie`; odczytaj plik narzędziem `Read` po cofnięciu.

## Narzędzia powiązane

- `Edit` — jego wynik podaje `op-N`; parametr `undo` tego narzędzia cofa operację tak samo.
- `Write` — zapis całej treści i wsad plików jako jedna operacja do cofnięcia.
- `NotebookEdit` — operacje na komórkach notatnika zapisane w tym samym dzienniku.
- `Delete` — usunięcia do kosza sesji; `restore` przywraca wybrane pozycje operacji.
- `SessionRewind` — cofa całą turę sesji zamiast pojedynczej operacji.
- `GitCheckpoint` — punkty kontrolne repozytorium niezależne od dziennika operacji.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
