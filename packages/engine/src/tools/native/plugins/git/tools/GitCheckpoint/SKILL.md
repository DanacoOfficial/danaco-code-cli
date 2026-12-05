---
name: git-checkpoint
description: "Punkty kontrolne stanu roboczego repozytorium git: zapis plików roboczych i indeksu poza gałęziami i historią, wykaz punktów, różnica względem punktu, przywrócenie plików w dwóch krokach z kopią stanu bieżącego oraz usuwanie punktów. Używaj, gdy pada „zrób punkt kontrolny”, „zapisz stan przed zmianą”, „wróć do stanu sprzed refaktoryzacji”, „co zmieniło się od punktu kontrolnego”, „cofnij wszystkie moje zmiany od”, oraz przed ryzykowną zmianą wielu plików."
license: "Plik LICENSE pluginu git"
metadata:
  tool: GitCheckpoint
  plugin: git
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/git/tools/GitCheckpoint/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# GitCheckpoint — punkty kontrolne stanu roboczego poza historią

## Do czego służy

`GitCheckpoint` zapisuje bieżący stan plików roboczych (zmienionych i nieśledzonych) oraz indeksu jako punkt kontrolny `cp-N`: rewizję poza gałęziami, wskazywaną przez `refs/danaco/checkpoints/cp-N`. Zapis nie zmienia plików, indeksu, gałęzi ani historii. Polecenie wybiera parametr `action`: `create`, `list` (domyślne), `compare`, `restore` i `delete`. Wynik `create` to wiersz `cp-1 10ca2b7 etykieta | względem HEAD: pliki 3 +5 -3`; `compare` i podgląd `restore` zwracają zwięzłą różnicę.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| stan do przywrócenia (rollback) przed ryzykowną zmianą wielu plików | `GitCheckpoint` (`create`) |
| co zmieniło się od punktu kontrolnego | `GitCheckpoint` (`compare`) |
| powrót plików do stanu z punktu | `GitCheckpoint` (`restore`, dwa kroki) |
| cofnięcie jednej operacji zapisu albo usunięcia | `Undo` |
| odłożenie zmian tak, aby zniknęły z plików roboczych | `GitStage` (`stash_push`) |
| odrzucenie zmian roboczych wybranych plików albo fragmentów | `GitStage` (`restore`) |
| trwały zapis pracy w historii gałęzi | `GitCommit` |
| różnica względem rewizji albo indeksu | `GitDiff` |
| punkt kontrolny przy przełączaniu gałęzi | `GitBranch` (`switch` z `checkpoint: true`) |

## Polecenia i parametry

Polecenie wybiera parametr `action`; wartość domyślna to `list`.

| Polecenie | Skutek | Parametry wymagane | Parametry opcjonalne |
|---|---|---|---|
| `create` | tworzy punkt kontrolny stanu roboczego i indeksu | — | `label` |
| `list` | wykaz punktów od najnowszego: `cp-N data skrót etykieta` | — | `limit` |
| `compare` | różnica od punktu do stanu roboczego albo do innego punktu | `checkpoint_id` | `against`, `stat`, `context`, `paths` |
| `restore` | przywraca pliki do stanu punktu: z `checkpoint_id` podgląd, z `plan_id` wykonanie | — | `checkpoint_id`, `index`, `paths`, `plan_id` |
| `delete` | usuwa punkty: z `checkpoint_ids` albo `keep` podgląd, z `plan_id` wykonanie | — | `checkpoint_ids`, `keep`, `plan_id` |

| Parametr | Typ | Polecenia | Opis i wartość domyślna |
|---|---|---|---|
| `action` | string | wszystkie | Nazwa polecenia. Domyślnie `list`. |
| `repo` | string | wszystkie | Katalog w repozytorium (także podkatalog). Domyślnie katalog roboczy wywołania. |
| `label` | string | `create` | Etykieta punktu, do 200 znaków; używany jest pierwszy wiersz. Domyślnie „punkt kontrolny”. |
| `limit` | integer | `list` | Najwyżej tyle punktów w wykazie, od 1 do 500; nadwyżkę podaje wiersz `… +N`. Domyślnie 20. |
| `checkpoint_id` | string | `compare`, `restore` | Identyfikator punktu w postaci `cp-N`. Domyślnie brak. |
| `against` | string | `compare` | Drugi punkt porównania (`cp-N`). Domyślnie bieżący stan roboczy. |
| `stat` | boolean | `compare` | Samo zestawienie plików bez fragmentów. Domyślnie `false`. |
| `context` | integer | `compare` | Liczba wierszy kontekstu, od 0 do 100. Domyślnie 3. |
| `paths` | array<string> | `compare`, `restore` | Pliki i katalogi zawężające porównanie albo przywrócenie, najwyżej 200. Domyślnie całe repozytorium. |
| `index` | boolean | `restore` | Przywraca także stan indeksu zapisany w punkcie. Domyślnie `false` (indeks bez zmian). |
| `plan_id` | string | `restore`, `delete` | Identyfikator `plan-N` z podglądu; wykonuje zaplanowaną operację. Domyślnie brak (podgląd). |
| `checkpoint_ids` | array<string> | `delete` | Identyfikatory punktów do usunięcia, od 1 do 200; wyklucza `keep`. Domyślnie brak. |
| `keep` | integer | `delete` | Zostawia tyle najnowszych punktów, starsze usuwa; od 0 do 10000; wyklucza `checkpoint_ids`. Domyślnie brak. |
| `verbosity` | `quiet`, `normal`, `verbose` | wszystkie | W `compare`: `quiet` zwraca nagłówek i wiersz sumy. Domyślnie `normal`. |
| `format` | `text`, `json` | wszystkie | `json` zwraca dane strukturalne. Domyślnie `text`. |
| `fields` | array<string> | wszystkie | Nazwy pól danych do zwrócenia, najwyżej 30; podanie pól samo wybiera wynik `json`. Domyślnie brak. |
| `max_chars` | integer | wszystkie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Pola danych: `create` — `root`, `id`, `commit`, `label`, `files`, `added`, `removed`; `list` — `root`, `count`, `checkpoints`; `compare` — `root`, `from`, `to`, `files`, `added`, `removed`; podgląd `restore` — `root`, `plan_id`, `id`, `overwrite`, `create`, `remove`, `index`, `files`; wykonanie `restore` — `root`, `id`, `before`, `trash`, `overwritten`, `created`, `removed`, `mismatched`.

## Przykłady

Utworzenie punktu:

```json
{ "repo": "/repo/projekt", "action": "create", "label": "przed refaktoryzacją" }
```

```text
cp-1 10ca2b7 przed refaktoryzacją | względem HEAD: pliki 3 +5 -3
```

Zestawienie zmian od punktu:

```json
{ "repo": "/repo/projekt", "action": "compare", "checkpoint_id": "cp-1", "stat": true }
```

```text
cp-1 → stan roboczy
pliki 3 | +3 -1
M notes/zadania.txt +1 -0
M src/calc.ts +1 -1
A src/extra.ts +1 -0
```

Przywrócenie, krok pierwszy (podgląd): różnica pokazuje, co stanie się z plikami:

```json
{ "repo": "/repo/projekt", "action": "restore", "checkpoint_id": "cp-1", "index": true }
```

```text
plan-2 przywrócenie cp-1: nadpisanie 2, utworzenie 0, usunięcie do kosza 1, indeks: pozycje 0
wykonanie: GitCheckpoint action=restore plan_id=plan-2
pliki 3 | +1 -3
M notes/zadania.txt +0 -1
M src/calc.ts +1 -1
D src/extra.ts +0 -1
--- notes/zadania.txt
@@ -1,2 +1 @@
 sprawdzić dzielenie
-dodać pierwiastek
--- src/calc.ts
@@ -18,3 +18,3 @@ export function mul(a: number, b: number): number {
   const product = a * b;
-  return Math.round(product);
+  return product;
 }
--- src/extra.ts
@@ -1 +0,0 @@
-export const EXTRA = 2;
```

Krok drugi (wykonanie planu):

```json
{ "action": "restore", "plan_id": "plan-2" }
```

```text
przywrócono cp-1: nadpisano 2, utworzono 0, do kosza 1 | indeks przywrócony | stan sprzed: cp-3 | cofnięcie plików: Undo (op-1) | kosz: $DANACO_SESSION/native/git/trash/work-12
```

Usunięcie starszych punktów, podgląd:

```json
{ "repo": "/repo/projekt", "action": "delete", "keep": 1 }
```

```text
plan-3 usunięcie punktów kontrolnych: 2, pozostaje 1 (usunięcia nie da się cofnąć narzędziem)
wykonanie: GitCheckpoint action=delete plan_id=plan-3
  cp-2 2026-11-19T22:40 punkt kontrolny
  cp-1 2026-11-19T22:40 przed refaktoryzacją
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Do kontekstu trafia najwyżej 1000 znaków (zmiana przez `max_chars`); pełny wynik: `$DANACO_SESSION/native/results/work-N.txt`.
- Dwa kroki: `restore` i `delete` najpierw zwracają podgląd z `plan-N` (dla `restore` z różnicą), a wykonują po wywołaniu z `plan_id`. Plan jest jednorazowy, ważny 900 s i traci ważność po zmianie plików.
- Samoczynna kopia: `restore` przed zmianą plików zapisuje bieżący stan jako kolejny punkt (`stan sprzed: cp-N`), a pliki nieobecne w punkcie przenosi do kosza sesji `$DANACO_SESSION/native/git/trash/work-N/`. Przywrócenie cofa `Undo` z identyfikatorem `op-N` z wyniku albo `restore` punktu „stan sprzed”.
- Kontrola kompletności: po przywróceniu stan jest porównywany z punktem; rozbieżność daje wynik `WERYFIKACJA NIEUDANA: …` z wykazem plików.
- `create` działa także przy odłączonym HEAD; punkt nie należy do żadnej gałęzi.
- Usunięcia punktów (`delete`) nie da się cofnąć narzędziem.

## Pułapki i typowe błędy

- `ERR not_found: Nie ma punktu kontrolnego cp-9. Wykaz: GitCheckpoint action=list.` — identyfikatory podaje `list`; w `delete` z `checkpoint_ids`: `ERR not_found: Nie ma punktów kontrolnych: cp-9. Wykaz: GitCheckpoint action=list.`
- `ERR plan_stale: Plan plan-1 jest nieaktualny, pliki zmieniły się po podglądzie: …` — plik objęty planem zmienił się między podglądem a wykonaniem; zmiana innego pliku drzewa roboczego daje `ERR plan_stale: Drzewo robocze zmieniło się po podglądzie; plan utracił ważność.`, a zmiana punktów przed wykonaniem `delete` — `ERR plan_stale: Punkty kontrolne zmieniły się po podglądzie; nic nie usunięto.` W każdym przypadku powtórz podgląd.
- Wynik `bez zmian: stan roboczy jest zgodny z cp-1` oznacza, że nie powstał plan i nie ma czego wykonywać.
- Bez `index: true` przywracane są wyłącznie pliki: indeks zostaje taki, jaki był przed przywróceniem.
- `restore` usuwa (do kosza) pliki utworzone po punkcie; zawężenie przez `paths` ogranicza to do wskazanych ścieżek.
- Punkt nie jest rewizją gałęzi: `GitLog` go nie wykaże, a przełączenie gałęzi go nie usuwa.

## Pozostałe komunikaty błędów

Komunikaty rzadziej spotykane; każdy kończy wywołanie bez zmian w repozytorium.

- `ERR invalid_argument: checkpoint_id: wymagane` — `compare` wymaga `checkpoint_id`; wywołanie jest odrzucane przed uruchomieniem.
- `ERR invalid_argument: Polecenie restore wymaga pola checkpoint_id (podgląd) albo plan_id (wykonanie).`
- `ERR invalid_argument: Polecenie delete wymaga dokładnie jednego z pól: checkpoint_ids albo keep (podgląd), albo pola plan_id (wykonanie).`
- `ERR invalid_argument: Punkt kontrolny cp-N nie zawiera stanu indeksu.` — punkt utworzony przy konfliktach w indeksie; powtórz bez `index`.

## Narzędzia powiązane

- `Undo` — cofa pojedynczą operację, w tym przywrócenie punktu (`op-N` z wyniku); `GitCheckpoint` obejmuje stan całego repozytorium.
- `GitStage` — `stash_push` zdejmuje zmiany z plików roboczych, a `restore` odrzuca zmiany i sam tworzy punkt kontrolny; `GitCheckpoint` zostawia pliki bez zmian.
- `GitDiff` — różnice względem rewizji i indeksu; `compare` porównuje z punktem kontrolnym.
- `GitCommit` — trwały zapis w historii gałęzi; punkt kontrolny jest zapisem pomocniczym poza historią.
- `GitBranch` — `switch` z `checkpoint: true` tworzy punkt kontrolny przed przełączeniem.
- `GitStatus` — stan zmian przed utworzeniem i po przywróceniu punktu.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
