---
name: session-workspace
description: "Przestrzeń robocza sesji złożona z kilku repozytoriów albo katalogów: korzenie z aliasem, trybem zapisu albo tylko odczytu i zakresem zapisu; stan i zmiany wszystkich repozytoriów naraz, rozwiązanie adresu alias:ścieżka, wyszukiwanie we wszystkich korzeniach i wspólny punkt kontrolny. Używaj, gdy pada „jakie repozytoria są podłączone”, „czy mogę tu pisać”, „co zmieniło się we wszystkich repozytoriach”, „znajdź to w obu projektach”, „gdzie wskazuje backend:src”, „zrób punkt kontrolny wszystkich repozytoriów”."
license: "Plik LICENSE pluginu session"
metadata:
  tool: SessionWorkspace
  plugin: session
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/session/tools/SessionWorkspace/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# SessionWorkspace — korzenie przestrzeni roboczej i praca na wielu repozytoriach

## Do czego służy

`SessionWorkspace` prowadzi przestrzeń roboczą sesji: zbiór korzeni, czyli repozytoriów i katalogów, z których każdy ma alias, tryb (`write` — zapis, `read` — tylko odczyt) i opcjonalny zakres zapisu. Agent czyta skład przestrzeni, stan i zmiany wszystkich repozytoriów naraz, rozwiązuje adres `alias:ścieżka`, szuka we wszystkich korzeniach i tworzy wspólny punkt kontrolny. Skład i tryby zmienia wyłącznie Operator. Wynik to wiersz podsumowania i wiersz na korzeń.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| jakie korzenie ma sesja, który jest główny, gdzie wolno pisać | `SessionWorkspace` (`list`) |
| stan gałęzi i liczba zmian we wszystkich repozytoriach | `SessionWorkspace` (`status`, `diff`) |
| ścieżka bezwzględna adresu `alias:ścieżka` i odpowiedź, czy zapis jest dozwolony | `SessionWorkspace` (`resolve`) |
| wyszukiwanie w treści albo po nazwie we wszystkich korzeniach | `SessionWorkspace` (`search`) |
| punkt kontrolny każdego korzenia jednym wywołaniem | `SessionWorkspace` (`checkpoint`) |
| pełny stan, różnice treści i historia jednego repozytorium | `GitStatus`, `GitDiff` |
| wyszukiwanie w jednym drzewie z pełnymi opcjami | `SearchContent`, `SearchFile` |
| punkt i przywrócenie plików sesji | `SessionCheckpoint` |
| ocena planowanego wywołania wobec zakresu zapisu i hooków | `SessionPolicy` |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `list`).

| Polecenie | Rola | Działanie | Parametry |
|---|---|---|---|
| `add` | Operator | dodaje korzeń | `path` (wymagany), `alias`, `mode`, `primary` |
| `remove` | Operator | odłącza korzeń; pliki zostają | `alias` (wymagany) |
| `list` | każdy | wiersz podsumowania i wiersz na korzeń; gwiazdka oznacza korzeń główny | — |
| `status` | każdy | gałąź, wyprzedzenie i liczniki zmian każdego repozytorium | `aliases` |
| `set` | Operator | zmienia tryb, korzeń główny albo zakres zapisu | `alias` (wymagany), `mode`, `primary`, `write_scope` |
| `resolve` | każdy | ścieżka bezwzględna, korzeń i rozstrzygnięcie o zapisie | `address` (wymagany) |
| `search` | każdy | trafienia w treści albo w nazwach, pogrupowane według korzenia | `pattern`, `name`, `limit`, `aliases` |
| `diff` | każdy | liczba zmienionych plików i wierszy na korzeń z trzema największymi plikami | `aliases` |
| `checkpoint` | każdy | punkt kontrolny każdego korzenia i rekord wspólny `wcp-N` | `label`, `aliases` |

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | string | nie | Jedno z poleceń tabeli wyżej. Domyślnie `list`. |
| `path` | string | w `add` | Ścieżka repozytorium albo katalogu. |
| `alias` | string | w `remove`, `set` | Alias korzenia: 1–32 znaków, małe litery, cyfry, podkreślnik i łącznik, pierwszy znak litera albo cyfra. W `add` domyślnie nazwa katalogu. |
| `mode` | `write`, `read` | nie | Tryb korzenia. Domyślnie `read` przy dodaniu, bez zmiany w `set`. |
| `primary` | boolean | nie | Ustawia korzeń jako repozytorium główne. Domyślnie `false`; pierwszy dodany korzeń jest główny. |
| `aliases` | array<string> | nie | Zawężenie do wskazanych aliasów, 1–32 pozycji. Domyślnie wszystkie korzenie. |
| `write_scope` | array<string> | nie | Podkatalogi korzenia dopuszczone do zapisu, najwyżej 64; pusty wykaz przywraca cały korzeń. Domyślnie bez zmiany. |
| `address` | string | w `resolve` | Adres `alias:ścieżka` albo ścieżka. |
| `pattern` | string | nie | Wyrażenie regularne szukane w treści plików. Domyślnie brak (wyszukiwanie po nazwie). |
| `name` | string | nie | Wzorzec nazw plików (`*`, `**`, `?`); razem z `pattern` zawęża pliki. Domyślnie brak. |
| `limit` | integer | nie | Najwyższa liczba trafień na korzeń, 1–200. Domyślnie 5. |
| `label` | string | nie | Etykieta punktu, 1–120 znaków. Domyślnie „punkt wspólny”. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Adres:

| Postać | Znaczenie |
|---|---|
| `alias:ścieżka` | ścieżka względem korzenia o tym aliasie; `alias:` to sam korzeń |
| ścieżka bezwzględna | bez zmian; korzeń wyznacza położenie |
| ścieżka względna | względem repozytorium głównego |

Adres `alias:ścieżka` przyjmują także narzędzia plików, terminal i narzędzia repozytorium. Terminal dostaje zmienne `DANACO_WORKSPACE_<ALIAS>` i `DANACO_WORKSPACE_PRIMARY` ze ścieżkami korzeni.

Reguły zapisu, gdy przestrzeń ma co najmniej jeden korzeń:

| Sytuacja | Wynik |
|---|---|
| ścieżka w korzeniu `write`, w zakresie zapisu | zapis dozwolony |
| ścieżka w korzeniu `read` | `ERR workspace_read_only` |
| ścieżka w korzeniu poza zakresem zapisu | `ERR workspace_scope` |
| ścieżka poza korzeniami: katalog sesji, `$TMPDIR` albo katalog pomocniczy Operatora | zapis dozwolony |
| pozostałe ścieżki poza korzeniami | `ERR workspace_outside` |

Odczyt nie jest ograniczany przez przestrzeń. Przestrzeń bez korzeni niczego nie ogranicza: `list` zwraca `Przestrzeń robocza jest pusta: zapis nie jest ograniczony do korzeni.`, a `resolve` dowolnej ścieżki `zapis dozwolony`. W przestrzeni z korzeniami `resolve` ścieżki poza nimi zwraca `poza korzeniami; zapis niedozwolony (workspace_outside)`. Korzenie mogą być zagnieżdżone; o trybie decyduje korzeń najgłębszy. Napis z dwukropkiem jest adresem tylko wtedy, gdy część przed dwukropkiem jest aliasem istniejącego korzenia.

## Przykłady

Skład przestrzeni:

```json
{}
```

```text
Przestrzeń robocza: korzeni 2, główny backend (*)
backend* [zapis] repozytorium /work/proba/backend
docs [tylko odczyt] katalog /work/proba/docs
```

Stan i zmiany wszystkich korzeni:

```json
{ "action": "status" }
```

```text
backend [zapis] main (bez gałęzi zdalnej): zmienione 1, nieśledzone 1
docs [tylko odczyt] katalog bez repozytorium
```

```json
{ "action": "diff" }
```

```text
Zmiany w 1 z 2 korzeni: plików 1, +1 −1
backend: plików 1, +1 −1, nieśledzone 1
  src/app.ts +1 −1
docs: katalog bez repozytorium
```

Rozwiązanie adresu w korzeniu tylko do odczytu:

```json
{ "action": "resolve", "address": "docs:README.md" }
```

```text
/work/proba/docs/README.md
korzeń docs [tylko odczyt]; zapis niedozwolony (workspace_read_only)
```

Wyszukiwanie w treści jednego korzenia i po nazwie we wszystkich:

```json
{ "action": "search", "pattern": "start", "aliases": ["backend"] }
```

```text
backend: trafień 1
  backend:src/app.ts:1 export function start() {
```

```json
{ "action": "search", "name": "*.md" }
```

```text
backend: brak trafień
docs: trafień 1
  docs:README.md
```

Wspólny punkt kontrolny obu korzeni (repozytorium `backend` w trybie zapisu dostaje punkt repozytorium, katalog `docs` punkt sesji):

```json
{ "action": "checkpoint", "label": "przed zmianą" }
```

```text
wcp-1 „przed zmianą”: punktów 2 z 2
  backend: cp-1
  docs: cp-1
```

Zakres zapisu ustawiony przez Operatora i adres poza nim:

```json
{ "action": "set", "alias": "backend", "write_scope": ["src"] }
```

```text
Zmieniono backend: zakres zapisu src
backend* [zapis] repozytorium /work/proba/backend (zakres zapisu: src)
```

```json
{ "action": "resolve", "address": "backend:nowy.txt" }
```

```text
/work/proba/backend/nowy.txt
korzeń backend [zapis]; zapis niedozwolony (workspace_scope)
```

Dodanie korzenia przez Operatora (wywołanie z rolą Operatora):

```json
{ "action": "add", "path": "/work/proba/backend", "mode": "write" }
```

```text
Dodano korzeń backend* [zapis] repozytorium /work/proba/backend
Adres: backend:ścieżka; zmienna terminala DANACO_WORKSPACE_BACKEND. Korzeni: 1.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`.
- Do kontekstu trafia najwyżej 1000 znaków (zmiana parametrem `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- `add`, `remove` i `set` wymagają roli Operatora; pozostałe polecenia są dostępne dla agenta. Narzędzie nie zmienia plików korzeni: zapisuje wyłącznie stan przestrzeni i rekordy `wcp-N` w katalogu sesji, więc nie ma podglądu ani cofania. Odłączenie korzenia zostawia jego pliki bez zmian.
- Zmiana trybu przez Operatora działa od następnego wywołania dowolnego narzędzia.
- `status` i `diff` czytają repozytoria równolegle; `diff` porównuje drzewo robocze z ostatnią rewizją i liczy pliki nieśledzone.
- `checkpoint` tworzy punkt repozytorium narzędziem repozytorium, a katalogu bez repozytorium punkt sesji `cp-N`. Błąd jednego korzenia nie przerywa pozostałych; wynik jest wtedy błędem i wymienia korzeń z przyczyną.

## Pułapki i typowe błędy

- `ERR operator_required: Polecenie add wymaga roli Operatora.` (tak samo `remove` i `set`) — skład i tryby zmienia Operator; odrzucenie następuje w potwierdzeniu.
- `ERR workspace_read_only`, `workspace_scope`, `workspace_outside` — odmowa zapisu zwracana przez narzędzia plików i terminal; komunikat podaje korzeń i polecenie Operatora, które zmienia tryb. Przed zapisem sprawdź adres poleceniem `resolve`.
- `ERR workspace_outside: Adres backend:../x wychodzi poza korzeń backend.` — ścieżka po dwukropku jest względna wobec korzenia.
- `ERR not_found: Przestrzeń robocza nie ma korzenia nic. Korzenie: backend.` — alias spoza przestrzeni; `ERR workspace_empty` — polecenie wymagające korzeni w pustej przestrzeni.
- `ERR invalid_argument: Polecenie search wymaga parametru pattern albo name.`; `Polecenie set wymaga parametru mode, primary albo write_scope.`
- `ERR exists` — alias zajęty albo katalog jest już korzeniem; `ERR primary_root` — odłączenie korzenia głównego przy innych korzeniach; `ERR too_many` — limit 16 korzeni; `ERR not_directory` — ścieżka nie jest katalogiem.
- `checkpoint` repozytorium tylko do odczytu kończy się błędem tego korzenia (`BŁĄD Korzeń … jest w trybie tylko do odczytu`); korzeń z zakresem zapisu dostaje punkt, bo punkt zapisuje tylko w `.git`. Katalog bez repozytorium dostaje punkt sesji `cp-N` także w trybie tylko do odczytu.
- `limit` liczy się osobno dla każdego korzenia.

## Narzędzia powiązane

- `GitStatus` — pełny stan jednego repozytorium; `status` podaje liczniki wszystkich korzeni.
- `GitDiff` — różnice treści w jednym repozytorium; `diff` podaje same liczby.
- `SearchContent` — wyszukiwanie w treści jednego drzewa z kontekstem i filtrami.
- `SearchFile` — wykaz plików według nazwy w jednym drzewie.
- `SessionCheckpoint` — punkty plików sesji; obejmuje korzenie w trybie zapisu.
- `GitCheckpoint` — punkt kontrolny repozytorium tworzony dla korzeni będących repozytoriami.
- `SessionPolicy` — ocena planowanego wywołania wobec zakresu zapisu i (warstwa `przestrzeń robocza`) trybu oraz zakresu zapisu korzeni.
- `SessionAttach` — kopia załącznika pod adres `alias:ścieżka`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
