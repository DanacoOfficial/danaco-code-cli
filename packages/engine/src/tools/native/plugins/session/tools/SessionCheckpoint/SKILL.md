---
name: session-checkpoint
description: "Punkty kontrolne plików sesji bez udziału git: zapis stanu wszystkich korzeni przestrzeni roboczej po każdej turze i na żądanie, wykaz i opis punktów, porównanie punktu ze stanem bieżącym albo z innym punktem, przywrócenie całości albo wybranych plików w dwóch krokach. Używaj, gdy pada „zapisz stan przed tą zmianą”, „co zmieniło się od ostatniego punktu”, „przywróć pliki sprzed refaktoryzacji”, „cofnij wszystko do punktu”, „pokaż punkty kontrolne”, „przypnij ten punkt”."
license: "Plik LICENSE pluginu session"
metadata:
  tool: SessionCheckpoint
  plugin: session
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/session/tools/SessionCheckpoint/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# SessionCheckpoint — punkty kontrolne plików sesji

## Do czego służy

`SessionCheckpoint` zapisuje stan plików wszystkich korzeni przestrzeni roboczej do zapisu jako punkt `cp-N`: pliki zmienione, utworzone i usunięte względem stanu początkowego `cp-0`, z prawami dostępu, także pliki nieśledzone przez git. Punkt powstaje samoczynnie po każdej turze oraz poleceniem `create`. Narzędzie porównuje punkty i przywraca pliki do wybranego punktu w dwóch krokach; treść trzyma we własnym magazynie w katalogu sesji. Wynik to wiersz punktu albo zestawienie i wiersze plików `M`, `A`, `D`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| zapis stanu plików przed ryzykowną zmianą | `SessionCheckpoint` (`create`) |
| co zmieniło się od punktu albo między punktami, także poza narzędziami sesji | `SessionCheckpoint` (`diff`, `show`) |
| powrót wielu plików do stanu z punktu | `SessionCheckpoint` (`restore`) |
| cofnięcie jednej operacji `op-N` narzędzia plikowego | `Undo` |
| punkt kontrolny plików roboczych i indeksu repozytorium git | `GitCheckpoint` |
| wspólny punkt wszystkich korzeni przestrzeni roboczej | `SessionWorkspace` (`checkpoint`) |
| cofnięcie tury razem z rozmową i ponowne wykonanie | `SessionRewind` (wyłącznie Operator) |
| różnice wobec ostatniej rewizji git | `GitDiff` |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `list`). Wymagany przez schemat jest tylko `label` w poleceniu `label`.

| Polecenie | Działanie | Parametry |
|---|---|---|
| `create` | zapisuje punkt ręczny | `label`, `pinned`, `automatic`, `turn` |
| `list` | wiersz podsumowania i wiersz na punkt, od najnowszego | `limit` |
| `show` | opis punktu z wykazem plików | `checkpoint_id` |
| `diff` | różnice między punktem a stanem bieżącym albo drugim punktem | `checkpoint_id`, `against`, `paths`, `patch` |
| `restore` | podgląd przywrócenia, a z `plan_id` wykonanie | `checkpoint_id`, `paths`, `plan_id`, `confirm_external` |
| `pin` | przypina punkt albo zdejmuje przypięcie | `checkpoint_id`, `pinned` |
| `label` | zmienia etykietę punktu | `checkpoint_id`, `label` |
| `remove` | podgląd usunięcia punktów, a z `plan_id` wykonanie | `checkpoint_ids`, `plan_id` |
| `settings` | pokazuje ustawienia; zmiana wymaga roli Operatora | `mode`, `max_points`, `max_size_mb` |

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | string | nie | Jedno z poleceń tabeli wyżej. Domyślnie `list`. |
| `label` | string | w `label` | Etykieta punktu, 1–200 znaków. W `create` domyślnie „punkt ręczny”. |
| `pinned` | boolean | nie | Przypięcie: punkt nie podlega usuwaniu ponad limit. Domyślnie `true` w `pin`, `false` w `create`. |
| `automatic` | boolean | nie | Punkt automatyczny końca tury; ustawia go wyłącznie sygnał końca tury Code CLI z rolą Operatora. Domyślnie `false`. |
| `turn` | integer | nie | Numer tury punktu, 0–1000000; `0` z `automatic=true` zapisuje sam stan początkowy. Domyślnie tura w toku. |
| `limit` | integer | nie | Najwyższa liczba punktów w `list`, 1–1000. Domyślnie 20. |
| `checkpoint_id` | string | nie | Punkt `cp-N`; `cp-0` to stan początkowy sesji. Domyślnie najnowszy punkt. |
| `against` | string | nie | Drugi punkt porównania w `diff`. Domyślnie bieżący stan plików. |
| `paths` | array<string> | nie | Pliki i katalogi zawężające `diff` i `restore`: ścieżki bezwzględne albo względem katalogu roboczego; najwyżej 500. Domyślnie wszystkie pliki punktu. |
| `patch` | boolean | nie | Dołącza różnice treści plików tekstowych w zapisie unified. Domyślnie `false`. |
| `plan_id` | string | nie | Identyfikator planu z podglądu; wykonuje zaplanowaną operację. Domyślnie brak (podgląd). |
| `confirm_external` | boolean | nie | Potwierdza nadpisanie plików zmienionych po punkcie poza narzędziami sesji, wymienionych w alarmie podglądu. Domyślnie `false`. |
| `checkpoint_ids` | array<string> | nie | Punkty do usunięcia, 1–200; wymagane w podglądzie `remove`. |
| `mode` | `turn`, `manual`, `off` | nie | Tryb: punkt po każdej turze, tylko ręcznie albo wyłączone. Domyślnie bez zmiany (tryb obowiązujący bez ustawień: `turn`). |
| `max_points` | integer | nie | Limit liczby punktów, 1–100000. Domyślnie bez zmiany (100). |
| `max_size_mb` | integer | nie | Limit rozmiaru magazynu w MiB, 1–1000000. Domyślnie bez zmiany (2048). |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Rodzaje punktów: `auto` (koniec tury), `ręczny` (`create`), `bezpieczeństwa` (stan sprzed przywrócenia), `próba` (stan sprzed cofnięcia tury narzędziem `SessionRewind`). Ponad limit usuwane są najstarsze punkty `auto` i `bezpieczeństwa`; ręczne, przypięte i próby zostają.

Znaki w wykazie plików: `M` zmieniany, `A` tworzony, `D` usuwany, `P` same prawa dostępu, `?` nieodtwarzalny (plik ponad 16 MB śledzony bez treści); `!` przed wierszem oznacza plik zmieniony poza narzędziami sesji (terminal, proces, edytor Operatora).

Punkt obejmuje także puste katalogi i pomija: wnętrze `.git`, nazwy `node_modules`, `.venv`, `venv`, `__pycache__`, `.cache`, `dist`, `build`, `target`, `.next` na dowolnej głębokości oraz katalog sesji. Korzenie to korzenie przestrzeni roboczej w trybie zapisu, a w przestrzeni bez korzeni katalogi ze zmiennej `DANACO_CODE_CLI_TOOLS_SESSION_CHECKPOINT_ROOTS` (rozdzielone dwukropkiem) albo katalog roboczy; przestrzeń z samymi korzeniami tylko do odczytu daje `ERR workspace_missing`.

Ustawienia Operatora: przełącznik `settings` ma pierwszeństwo przed zmiennymi `DANACO_CODE_CLI_TOOLS_SESSION_CHECKPOINT_MODE` (domyślnie `turn`), `_MAX_POINTS` (100), `_MAX_SIZE_MB` (2048), `_FILE_MAX_MB` (16; większy plik jest śledzony bez treści), `_MAX_FILES` (50000) i `_EXCLUDE` (wykaz nazw pomijanych rozdzielony przecinkami).

Polecenia `pin`, `label` i `remove` dotyczą punktów `cp-1` i dalszych; dla `cp-0` zwracają `ERR invalid_argument: Stan początkowy cp-0 nie podlega zmianie ani usunięciu.`

## Przykłady

Punkt ręczny przed zmianą; pierwszy punkt zapisuje też stan początkowy:

```json
{ "action": "create", "label": "przed refaktoryzacją" }
```

```text
cp-1 tura 1 ręczny RRRR-MM-DD 01:24 plików 0 0 B „przed refaktoryzacją”: zmienione 0, utworzone 0, usunięte 0 | od poprzedniego 0 | magazyn +0 B
stan początkowy zapisany: /work/proba/project
```

Różnice od punktu po nowym pliku zapisanym narzędziem `Write` i dopisku z terminala:

```json
{ "action": "diff", "checkpoint_id": "cp-1" }
```

```text
cp-1 → stan bieżący: zmienione 1, utworzone 1, usunięte 0
M +1 −0 /work/proba/project/README.md
A +1 −0 /work/proba/project/src/new.ts
```

Opis punktu utworzonego po tych zmianach:

```json
{ "action": "show", "checkpoint_id": "cp-2" }
```

```text
cp-2 tura 1 ręczny RRRR-MM-DD 01:24 plików 2 38 B „po zmianach”
korzenie: /work/proba/project
od poprzedniego punktu 2 | pominięte: nieczytelne 0, ponad limit rozmiaru 0, wykluczone nazwy 0
zmienione poza narzędziami sesji 1:
! /work/proba/project/README.md
M /work/proba/project/README.md
A /work/proba/project/src/new.ts
```

Podgląd przywrócenia z alarmem o pliku zmienionym poza narzędziami sesji:

```json
{ "action": "restore", "checkpoint_id": "cp-1" }
```

```text
!!! ALARM: plików zmienionych po punkcie poza narzędziami sesji: 1 — cofnięcie nadpisze te zmiany; wykonanie wymaga confirm_external=true !!!
plan-1 przywrócenie cp-1 (tura 1, „przed refaktoryzacją”): zmienione 1, utworzone 0, usunięte 1
wykonanie: SessionCheckpoint action=restore plan_id=plan-1 confirm_external=true
! M /work/proba/project/README.md
D /work/proba/project/src/new.ts
```

Wykonanie planu z potwierdzeniem alarmu:

```json
{ "action": "restore", "plan_id": "plan-1", "confirm_external": true }
```

```text
przywrócono cp-1: zmienione 1, utworzone 0, usunięte 1 | zgodność pełna
cofnięcie: SessionCheckpoint action=restore checkpoint_id=cp-3 (punkt bezpieczeństwa)
operacje: op-2, op-3
```

Wykaz punktów:

```json
{ "action": "list", "limit": 2 }
```

```text
punktów 3: ręczny 2, bezpieczeństwa 1 | przypięte 0 | magazyn 68 B z 2048.0 MB | tryb manual
cp-3 tura 1 bezpieczeństwa RRRR-MM-DD 01:24 plików 2 38 B „przed przywróceniem cp-1”
cp-2 tura 1 ręczny RRRR-MM-DD 01:24 plików 2 38 B „po zmianach”
… starszych 1
```

Usunięcie punktu: podgląd i wykonanie:

```json
{ "action": "remove", "checkpoint_ids": ["cp-2"] }
```

```text
plan-2 usunięcie punktów: 1 (usunięcia nie da się cofnąć narzędziem)
wykonanie: SessionCheckpoint action=remove plan_id=plan-2
cp-2 tura 1 ręczny RRRR-MM-DD 01:24 plików 2 38 B „po zmianach”
```

```json
{ "action": "remove", "plan_id": "plan-2" }
```

```text
usunięto cp-2 | magazyn 68 B
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Polecenia `list`, `show` i `settings` startują poza kolejką zadań.
- Do kontekstu trafia najwyżej 1000 znaków (zmiana parametrem `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- `restore` i `remove` mają dwa kroki: bez `plan_id` powstaje plan i nic się nie zmienia, z `plan_id` plan jest wykonywany. Plan jest jednorazowy i traci ważność po 900 s albo po zmianie plików.
- Alarm `!!! ALARM …` w podglądzie oznacza pliki zmienione po punkcie poza narzędziami sesji; wykonanie wymaga wtedy `confirm_external=true`. Zgodę na przywrócenie zgłasza bramka uprawnień.
- Przed pierwszą zmianą powstaje punkt bezpieczeństwa ze stanem bieżącym. Usunięcia trafiają do kosza sesji, zapisy mają migawki (`op-N`); błąd zapisu wycofuje usunięcia samoczynnie. Po zapisie stan jest porównywany z punktem: `zgodność pełna` albo `niezgodne N`.
- Całość cofa przywrócenie punktu bezpieczeństwa; pojedyncze operacje `op-N` cofa też `Undo`, bez praw dostępu i dowiązań.
- Zmiana ustawień i punkt automatyczny wymagają roli Operatora.

## Pułapki i typowe błędy

- `ERR external_changes: Plan nadpisuje 1 plików zmienionych poza narzędziami sesji.` — powtórz wywołanie z `confirm_external=true` albo zawęź przywrócenie parametrem `paths`.
- `ERR plan_stale`, `plan_used`, `plan_expired` — pliki zmieniły się po podglądzie, plan został wykonany albo minęło 900 s; wykonaj podgląd ponownie.
- `ERR not_found: Brak punktu kontrolnego cp-99.` — identyfikatory podaje `list`.
- `ERR operator_required: Polecenie settings wymaga roli Operatora.` — `settings` z parametrem zmiany, `create` z `automatic=true` albo usunięcie punktu rodzaju `próba`.
- `ERR pinned: Punkt cp-N jest przypięty.` — przed usunięciem zdejmij przypięcie (`pin` z `pinned=false`); `cp-0` nie podlega zmianie ani usunięciu.
- `ERR checkpoint_disabled` — tryb `off`; `ERR too_many_files` — korzenie mają ponad 50000 plików i punkt nie powstał; `ERR content_missing` — treść w magazynie niedostępna albo uszkodzona.
- Stan zgodny z punktem nie tworzy planu: `bez zmian: stan bieżący jest zgodny z cp-1`.
- Usunięcia punktu nie da się cofnąć narzędziem.
- Pliki o nazwach pomijanych i wpisy nieczytelne nie są zapisywane ani przywracane; wynik podaje je w wierszu `poza punktem`.

## Narzędzia powiązane

- `Undo` — cofnięcie jednej operacji `op-N`; `SessionCheckpoint` przywraca stan wielu plików naraz, także po zmianach z terminala.
- `GitCheckpoint` — punkt w repozytorium git; `SessionCheckpoint` działa bez git i obejmuje pliki nieśledzone.
- `GitDiff` — różnice wobec rewizji git; `diff` porównuje z punktem sesji.
- `SessionWorkspace` — korzenie, które obejmuje punkt, oraz wspólny punkt `wcp-N`.
- `SessionRewind` — cofnięcie tury razem z rozmową na tym samym magazynie punktów; wyłącznie Operator.
- `SessionPolicy` — ocena, czy zapis w przywracanych ścieżkach zostanie dopuszczony.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
