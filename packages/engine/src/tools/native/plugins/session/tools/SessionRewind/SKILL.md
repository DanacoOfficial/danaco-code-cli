---
name: session-rewind
description: "Ponowne wykonanie tury przez Operatora: cofnięcie plików do punktu kontrolnego sprzed tury, obcięcie rozmowy i przekazanie wiadomości do wykonania od nowa ze wskazówką albo z nową treścią; zachowanie poprzedniego stanu jako próby, porównanie prób i przyjęcie wybranej. Używaj, gdy Operator mówi „powtórz to inaczej”, „cofnij ostatnią turę”, „wróć do tury 3 i zmień polecenie”, „porównaj próby”, „przywróć poprzednią próbę”."
license: "Plik LICENSE pluginu session"
metadata:
  tool: SessionRewind
  plugin: session
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/session/tools/SessionRewind/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# SessionRewind — cofnięcie i ponowne wykonanie tury (Operator)

## Do czego służy

`SessionRewind` cofa turę rozmowy: przywraca pliki do punktu kontrolnego sprzed tury, obcina rozmowę i przekazuje wiadomość Operatora do ponownego wykonania, ze wskazówką (`retry`) albo z nową treścią (`change`). Stan sprzed cofnięcia zostaje jako próba `N.k`, którą można porównać i przyjąć z powrotem. Każde polecenie wymaga roli Operatora: agent nie cofa ani nie powtarza własnych tur. Wynik to wiersz zestawienia, wiersze plików `M`, `A`, `D` i wskazanie następnego kroku.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| ponowne wykonanie ostatniej tury z inną wskazówką | `SessionRewind` (`retry`), wyłącznie Operator |
| powrót do wcześniejszej tury z nową treścią polecenia | `SessionRewind` (`change`), wyłącznie Operator |
| porównanie i przyjęcie zachowanej próby | `SessionRewind` (`compare`, `adopt`), wyłącznie Operator |
| przywrócenie samych plików do punktu, bez zmiany rozmowy | `SessionCheckpoint` (`restore`) |
| cofnięcie jednej operacji `op-N` | `Undo` |
| punkt i przywrócenie w repozytorium git | `GitCheckpoint` |
| zatrzymanie jednego zadania w tle | `Work` |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `list`). Każde polecenie wymaga roli Operatora.

| Polecenie | Działanie | Parametry |
|---|---|---|
| `retry` | cofa ostatnią turę (także trwającą turę) i wykonuje ją ponownie ze wskazówką | `hint` (podgląd), `plan_id`, `confirm_external` (wykonanie) |
| `change` | cofa do wskazanej tury i wykonuje ją z nową treścią | `turn`, `message` (podgląd), `plan_id`, `confirm_external` (wykonanie) |
| `list` | tury, ich punkty i zachowane próby | — |
| `compare` | różnice między próbą a stanem bieżącym albo drugą próbą | `attempt` (wymagany), `against`, `patch` |
| `adopt` | przywraca pliki i rozmowę zachowanej próby | `attempt` (podgląd), `plan_id`, `confirm_external` (wykonanie) |
| `preview` | pokazuje skutek cofnięcia tury bez tworzenia planu | `turn` |

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | string | nie | Jedno z poleceń tabeli wyżej. Domyślnie `list`. |
| `hint` | string | nie | Wskazówka albo wariant podejścia dopisywany do pierwotnej wiadomości Operatora, 1–8000 znaków. Wymagany w podglądzie `retry`. |
| `turn` | integer | nie | Numer tury, czyli kolejny numer wiadomości Operatora w rozmowie, 1–1000000. Wymagany w podglądzie `change`; w `preview` domyślnie ostatnia tura. |
| `message` | string | nie | Nowa treść polecenia Operatora dla tury, 1–100000 znaków. Wymagany w podglądzie `change`. |
| `plan_id` | string | nie | Identyfikator planu `plan-N` z podglądu; wykonuje zaplanowane cofnięcie. Domyślnie brak (podgląd). |
| `confirm_external` | boolean | nie | Potwierdza nadpisanie plików zmienionych poza narzędziami sesji, wymienionych w alarmie podglądu. Domyślnie `false`. |
| `attempt` | string | w `compare` | Zachowana próba w zapisie `tura.numer`, na przykład `3.1`. Wymagany także w podglądzie `adopt`. |
| `against` | string | nie | Druga próba porównania w tym samym zapisie. Domyślnie bieżący stan plików. |
| `patch` | boolean | nie | Dołącza różnice treści plików tekstowych. Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Punkt sprzed tury: dla tury 1 stan początkowy `cp-0`, dla tury N najnowszy punkt automatyczny tury N−1. `retry` cofa wyłącznie zmiany ostatniej tury; zmiany tur wcześniejszych zostają. `change` z turą wcześniejszą cofa tę turę i wszystkie późniejsze.

Wykonanie planu przebiega w stałej kolejności: kontrola planu i zgoda bramki uprawnień; zatrzymanie trwającej tury i zadań w tle zleconych od początku cofanej tury; zapis stanu bieżącego jako próby `N.k`; przywrócenie plików z kontrolą zgodności; obcięcie rozmowy od tury N; przekazanie wiadomości. W `retry` wiadomością jest pierwotna treść tury, pusty wiersz i `Wskazówka Operatora do ponownego wykonania: <hint>`; bez znanej treści tury (sterowanie rozmową niepodłączone) sam wiersz wskazówki.

Bez sterowania rozmową (`rozmowa niepodłączona` w `list`) tury wyznaczają punkty automatyczne: cofnięcie przywraca pliki, a wynik kończą wiersze `rozmowa: brak podłączenia sterowania rozmową — pliki cofnięte, wiadomość do ponownego wysłania:` i treść wiadomości; `adopt` zwraca `rozmowa: bez zmian`. Tura cofnięta znika wtedy z `list`, a przy podłączonej rozmowie ma wiersz `tura N bez punktu`.

`adopt` przywraca pliki do punktu próby, zapisuje stan dotychczasowy jako kolejną próbę i przywraca zachowaną część rozmowy.

## Przykłady

Wszystkie wywołania mają rolę Operatora. Przykłady z podłączoną rozmową pochodzą z próby na mocku sterowania rozmową z testów programu: tura 1 „dodaj schemat” zmieniła `form.ts` i utworzyła `schema.ts`, tura 2 „popraw walidację” zmieniła `form.ts` i utworzyła `extra.ts`; ścieżki skrócono do `/repo`.

Wykaz tur:

```json
{}
```

```text
tur 2 | prób zachowanych 0 | rozmowa podłączona
tura 2 cp-2 „popraw walidację”
tura 1 cp-1 „dodaj schemat”
```

Podgląd ponownego wykonania ostatniej tury ze wskazówką:

```json
{ "action": "retry", "hint": "bez zmiany schematu" }
```

```text
!!! ALARM: plików zmienionych po punkcie poza narzędziami sesji: 2 — cofnięcie nadpisze te zmiany; wykonanie wymaga confirm_external=true !!!
plan-2 cofnięcie tury 2 do cp-1: zmienione 1, utworzone 0, usunięte 1 | zadania w tle do zatrzymania 0
wykonanie: SessionRewind action=retry plan_id=plan-2 confirm_external=true
nowa wiadomość: popraw walidację Wskazówka Operatora do ponownego wykonania: bez zmiany schematu
wiadomość tury 2: popraw walidację
! D /repo/src/extra.ts
! M /repo/src/form.ts
```

Wykonanie planu:

```json
{ "action": "retry", "plan_id": "plan-2", "confirm_external": true }
```

```text
cofnięto tury 2 do cp-1: zmienione 1, utworzone 0, usunięte 1 | zgodność pełna
poprzednia próba 2.1 zachowana w cp-3 | porównanie: SessionRewind action=compare attempt=2.1 | przywrócenie: SessionRewind action=adopt attempt=2.1
rozmowa: usunięte tury: 1; wiadomość przekazana do wykonania
```

Wykonanie w sesji bez sterowania rozmową (plik `form.ts` zmieniony z terminala w turze 2; ścieżki pełne):

```json
{ "action": "retry", "plan_id": "plan-1", "confirm_external": true }
```

```text
cofnięto tury 2 do cp-1: zmienione 1, utworzone 0, usunięte 0 | zgodność pełna
poprzednia próba 2.1 zachowana w cp-3 | porównanie: SessionRewind action=compare attempt=2.1 | przywrócenie: SessionRewind action=adopt attempt=2.1
rozmowa: brak podłączenia sterowania rozmową — pliki cofnięte, wiadomość do ponownego wysłania:
Wskazówka Operatora do ponownego wykonania: bez zmiany schematu
```

Porównanie zachowanej próby ze stanem bieżącym (po ponownym wykonaniu tury 2):

```json
{ "action": "compare", "attempt": "2.1" }
```

```text
próba 2.1 → stan bieżący: zmienione 1, utworzone 0, usunięte 1
2.1 (cp-3): retry, tury 2, wskazówka: bez zmiany schematu
D +0 −1 /repo/src/extra.ts
M +1 −1 /repo/src/form.ts
```

Przyjęcie próby: podgląd i wykonanie:

```json
{ "action": "adopt", "attempt": "2.1" }
```

```text
!!! ALARM: plików zmienionych po punkcie poza narzędziami sesji: 1 — cofnięcie nadpisze te zmiany; wykonanie wymaga confirm_external=true !!!
plan-3 przyjęcie próby 2.1 (cp-3): zmienione 1, utworzone 1, usunięte 0
wykonanie: SessionRewind action=adopt plan_id=plan-3 confirm_external=true
rozmowa: część rozmowy próby zostanie przywrócona
A /repo/src/extra.ts
! M /repo/src/form.ts
```

```json
{ "action": "adopt", "plan_id": "plan-3", "confirm_external": true }
```

```text
próba 2.1 przyjęta (cp-3): zmienione 1, utworzone 1, usunięte 0 | zgodność pełna
stan dotychczasowy zachowany jako próba 2.2 w cp-5
rozmowa: część rozmowy próby przywrócona
```

```json
{}
```

```text
tur 2 | prób zachowanych 2 | rozmowa podłączona
tura 2 cp-6 „popraw walidację” | próby: 2.1 cp-3 retry [przyjęta], 2.2 cp-5 adopt
tura 1 cp-1 „dodaj schemat”
```

Powrót do tury 1 z nową treścią polecenia (podgląd przed cofnięciem tury 2):

```json
{ "action": "change", "turn": 1, "message": "dodaj schemat z walidacją pól" }
```

```text
!!! ALARM: plików zmienionych po punkcie poza narzędziami sesji: 3 — cofnięcie nadpisze te zmiany; wykonanie wymaga confirm_external=true !!!
plan-1 cofnięcie tur 1–2 do cp-0: zmienione 1, utworzone 0, usunięte 2 | zadania w tle do zatrzymania 0
wykonanie: SessionRewind action=change plan_id=plan-1 confirm_external=true
nowa wiadomość: dodaj schemat z walidacją pól
wiadomość tury 1: dodaj schemat
! D /repo/src/extra.ts
! M /repo/src/form.ts
! D /repo/src/schema.ts
```
## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`.
- Do kontekstu trafia najwyżej 1000 znaków (zmiana parametrem `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wymagana rola Operatora: wywołanie agenta jest odrzucane w potwierdzeniu i nie tworzy zadania.
- `retry`, `change` i `adopt` mają dwa kroki: podgląd tworzy plan i niczego nie zmienia, wykonanie wymaga `plan_id`. Alarm `!!! ALARM …` wskazuje pliki zmienione poza narzędziami sesji; wykonanie wymaga wtedy `confirm_external=true`.
- Przed zmianą stan bieżący jest zapisywany jako próba, której nie obejmuje usuwanie punktów ponad limit. Usunięcia trafiają do kosza sesji, zapisy mają migawki (`op-N`), a po zapisie stan jest porównywany z punktem (`zgodność pełna`).
- Cofnięcie odwraca `adopt` z identyfikatorem próby; pojedyncze operacje `op-N` cofa `Undo`.
- Wykonanie zatrzymuje trwającą turę i jej zadania w tle; ich lista jest w wierszach `zadania` podglądu i `zatrzymane zadania` wyniku.

## Pułapki i typowe błędy

- `ERR operator_required: Polecenie list wymaga roli Operatora.` — dotyczy każdego polecenia, także `list` i `preview`. Agent proponuje Operatorowi cofnięcie, nie wykonuje go.
- `ERR point_missing: Brak punktu automatycznego sprzed tury N.` — punkty automatyczne wymagają trybu `turn` narzędzia `SessionCheckpoint`; turę bez punktu cofa się razem z wcześniejszą.
- `ERR no_turn: Brak zakończonej tury do cofnięcia.` — rozmowa nie ma jeszcze tury, a bez sterowania rozmową nie ma jeszcze punktu automatycznego tury.
- `ERR invalid_argument: Polecenie retry wymaga pola hint (podgląd) albo plan_id (wykonanie).` — to samo dla `change` (`turn` i `message`) i `adopt` (`attempt`); `Tura … nie istnieje; ostatnia tura to …` dla tury spoza rozmowy.
- `ERR plan_mismatch: Plan plan-1 należy do polecenia retry.` — plan wykonuje to samo polecenie, które go utworzyło.
- `ERR external_changes`, `plan_stale`, `plan_used`, `plan_not_found` — brak potwierdzenia alarmu, zmiana plików po podglądzie, plan wykonany, plan nieistniejący; poza pierwszym wymagają nowego podglądu.
- `ERR not_found: Brak próby 9.1. Wykaz tur i prób zwraca polecenie list.` — identyfikatory prób podaje `list`.
- Po cofnięciu tura N nie ma punktu aż do końca ponownego wykonania (`tura 2 bez punktu` w `list` przy podłączonej rozmowie).

## Narzędzia powiązane

- `SessionCheckpoint` — magazyn punktów, z którego korzysta cofanie; przywraca same pliki bez zmiany rozmowy i jest dostępny dla agenta.
- `Undo` — cofnięcie jednej operacji `op-N` wykonanej podczas cofania.
- `GitCheckpoint` — punkt kontrolny repozytorium git, niezależny od tur rozmowy.
- `Work` — stan i zatrzymanie pojedynczego zadania w tle; cofnięcie tury zatrzymuje zadania tej tury samoczynnie.
- `Status` — zadania w tle i agenci działający przed cofnięciem.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
