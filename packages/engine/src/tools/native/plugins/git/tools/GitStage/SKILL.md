---
name: git-stage
description: "Indeks i zmiany robocze repozytorium git: wykaz fragmentów zmian z identyfikatorami, dodawanie do indeksu i zdejmowanie z niego ścieżek, fragmentów albo pojedynczych wierszy, schowek (odłożenie, wykaz, zastosowanie, usunięcie wpisu) oraz odrzucenie zmian roboczych w dwóch krokach z punktem kontrolnym. Używaj, gdy pada „dodaj do indeksu”, „zdejmij z indeksu”, „odłóż zmiany do schowka”, „przywróć zmiany ze schowka”, „odrzuć zmiany w pliku”, „cofnij ten fragment”, „zrób stash”."
license: "Plik LICENSE pluginu git"
metadata:
  tool: GitStage
  plugin: git
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/git/tools/GitStage/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# GitStage — indeks selektywny, schowek i odrzucanie zmian roboczych

## Do czego służy

`GitStage` pracuje na indeksie i plikach roboczych repozytorium git. Polecenie wybiera parametr `action`: `list` (domyślne) wypisuje zmiany z identyfikatorami fragmentów `plik#numer:odcisk`; `add` i `unstage` przenoszą do indeksu i z indeksu całe ścieżki, fragmenty albo wybrane wiersze; `stash_push`, `stash_list`, `stash_apply` i `stash_drop` obsługują schowek; `restore` odrzuca zmiany robocze w dwóch krokach. Polecenia zmieniające zwracają jeden wiersz potwierdzenia, na przykład `dodano do indeksu: ścieżki 0, fragmenty 1 | indeks: pliki 1 +2 -1`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| wykaz fragmentów zmian z identyfikatorami | `GitStage` (`list`) |
| dodanie do indeksu albo zdjęcie z niego pliku, fragmentu, wierszy | `GitStage` (`add`, `unstage`) |
| odłożenie zmian do późniejszego użycia i ich przywrócenie | `GitStage` (`stash_push`, `stash_apply`) |
| odrzucenie zmian roboczych pliku albo fragmentu | `GitStage` (`restore`, dwa kroki) |
| oznaczenie konfliktu jako rozwiązanego | `GitStage` (`add` z `paths`) |
| sam wykaz zmienionych plików | `GitStatus` |
| treść zmian bez identyfikatorów | `GitDiff` |
| zapis rewizji | `GitCommit` |
| zapis stanu do przywrócenia (rollback) bez zmiany plików roboczych | `GitCheckpoint` (`create`) |
| cofnięcie pojedynczej operacji zapisu | `Undo` |
| ocena zawartości indeksu przed rewizją | `GitReview` ze `scope: "staged"` |

## Polecenia i parametry

Polecenie wybiera parametr `action`; wartość domyślna to `list`. Żaden parametr nie jest wymagany przez schemat; `add`, `unstage` i podgląd `restore` wymagają `paths` albo `hunks`.

| Polecenie | Skutek | Parametry |
|---|---|---|
| `list` | wykaz zmian roboczych (albo indeksu) z identyfikatorami fragmentów | `paths`, `staged` |
| `add` | dodaje do indeksu ścieżki, fragmenty albo wiersze fragmentu | `paths`, `hunks` |
| `unstage` | zdejmuje z indeksu ścieżki, fragmenty albo wiersze; pliki robocze bez zmian | `paths`, `hunks` |
| `stash_push` | odkłada zmiany do schowka i usuwa je z plików roboczych | `paths`, `message`, `include_untracked` |
| `stash_list` | wykaz wpisów schowka: `stash@{N} skrót data opis` | — |
| `stash_apply` | stosuje wpis schowka; wpis pozostaje, o ile nie podano `drop: true` | `stash`, `drop` |
| `stash_drop` | usuwa wpis schowka: bez `plan_id` podgląd, z `plan_id` wykonanie | `stash`, `plan_id` |
| `restore` | odrzuca zmiany robocze: bez `plan_id` podgląd, z `plan_id` wykonanie | `paths`, `hunks`, `plan_id` |

| Parametr | Typ | Opis i wartość domyślna |
|---|---|---|
| `action` | string | Nazwa polecenia. Domyślnie `list`. |
| `repo` | string | Katalog w repozytorium (także podkatalog). Domyślnie katalog roboczy wywołania. |
| `paths` | array<string> | Pliki i katalogi, najwyżej 200. W `list` i `stash_push` zawężają zakres (domyślnie całe repozytorium); w `add`, `unstage` i `restore` wskazują całe pliki. Pliki nieśledzone dodaje się wyłącznie przez `paths`. |
| `staged` | boolean | W `list`: fragmenty indeksu (identyfikatory dla `unstage`) zamiast zmian roboczych. Domyślnie `false`. |
| `hunks` | array<string> | Fragmenty w postaci `plik#numer` albo `plik#numer:odcisk` z polecenia `list`, najwyżej 200. Dopisek `@3-5,8` zawęża fragment do wierszy zmian o tych pozycjach (numery z `list` z `verbosity: "verbose"`). Odcisk chroni przed użyciem nieaktualnego wykazu. Domyślnie brak. |
| `message` | string | W `stash_push`: opis wpisu schowka, do 200 znaków. Domyślnie „schowek sesji”. |
| `include_untracked` | boolean | W `stash_push`: odkłada także pliki nieśledzone. Domyślnie `true`. |
| `stash` | string | W `stash_apply` i `stash_drop`: wpis w postaci `stash@{N}` albo skrót rewizji wpisu (od 7 znaków; także wpisu z kosza odwołań). Domyślnie `stash@{0}`. |
| `drop` | boolean | W `stash_apply`: po udanym zastosowaniu usuwa wpis ze schowka; kopia zostaje w koszu odwołań. Domyślnie `false`. |
| `plan_id` | string | W `stash_drop` i `restore`: identyfikator `plan-N` z podglądu; wykonuje zaplanowaną operację. Domyślnie brak (podgląd). |
| `verbosity` | `quiet`, `normal`, `verbose` | W `list`: `verbose` dopisuje numerowane wiersze każdego fragmentu. Domyślnie `normal`. |
| `format` | `text`, `json` | `json` zwraca dane strukturalne. Domyślnie `text`. |
| `fields` | array<string> | Nazwy pól danych do zwrócenia, najwyżej 30; podanie pól samo wybiera wynik `json`. Domyślnie brak. |
| `max_chars` | integer | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Numery fragmentów liczone są od 1 osobno w każdym pliku i osobno dla zmian roboczych i indeksu. Wybór wierszy (`@…`) dotyczy plików zmienionych; plik nowy albo usuwany wskazuje się całym fragmentem. Pola danych `list`: `root`, `staged`, `files` (z polem `hunk_ids`), `untracked`; `add` i `unstage`: `root`, `action`, `paths`, `hunks`, `index` (`files`, `added`, `removed`).

## Przykłady

Wykaz zmian roboczych:

```json
{ "repo": "/repo/projekt" }
```

```text
robocze: pliki 1 +3 -2
M src/calc.ts +3 -2
  src/calc.ts#1:370626 @@ -2,7 +2,7 @@ export function add(a: number, b: number): number { +1 -1
  src/calc.ts#2:53a98e @@ -13,5 +13,6 @@ export function clamp(value: number, low: number, high: number): number { +2 -1
nieśledzone (dodanie przez paths): notes/zadania.txt
```

Dodanie drugiego fragmentu do indeksu:

```json
{ "repo": "/repo/projekt", "action": "add", "hunks": ["src/calc.ts#2"] }
```

```text
dodano do indeksu: ścieżki 0, fragmenty 1 | indeks: pliki 1 +2 -1
```

Odłożenie wszystkich zmian do schowka i ich przywrócenie:

```json
{ "repo": "/repo/projekt", "action": "stash_push", "message": "eksperyment z wersją" }
```

```text
stash@{0} 840b5d5 eksperyment z wersją | pliki 3 | powrót: GitStage action=stash_apply
```

```json
{ "repo": "/repo/projekt", "action": "stash_apply" }
```

```text
zastosowano stash@{0}: On work: eksperyment z wersją | wpis schowka pozostaje
```

Odrzucenie jednego fragmentu, krok pierwszy (podgląd):

```json
{ "repo": "/repo/projekt", "action": "restore", "hunks": ["src/calc.ts#1"] }
```

```text
plan-2 odrzucenie zmian roboczych: pliki 1 +1 -1 (zmiany poniżej zostaną utracone z plików; przed wykonaniem powstaje punkt kontrolny)
wykonanie: GitStage action=restore plan_id=plan-2
pliki 1 | +1 -1
M src/calc.ts +1 -1
@@ -2,7 +2,7 @@ export function add(a: number, b: number): number {
   return a + b;
 }
 
-export const VERSION = "1.0.0";
+export const VERSION = "1.1.0";
 
 export function describe(): string {
   return "kalkulator " + VERSION;
```

Krok drugi (wykonanie planu):

```json
{ "action": "restore", "plan_id": "plan-2" }
```

```text
odrzucono zmiany robocze: pliki 1 | punkt kontrolny cp-1 | cofnięcie: Undo (op-1) albo GitCheckpoint action=restore checkpoint_id=cp-1
```

Usunięcie wpisu schowka po podglądzie `plan-1`:

```json
{ "action": "stash_drop", "plan_id": "plan-1" }
```

```text
usunięto wpis schowka: On work: eksperyment z wersją | kopia: refs/danaco/trash/stash-840b5d5a70c3 | powrót: GitStage action=stash_apply stash=840b5d5a70c3
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Do kontekstu trafia najwyżej 1000 znaków (zmiana przez `max_chars`); pełny wynik: `$DANACO_SESSION/native/results/work-N.txt`.
- Dwa kroki: `restore` i `stash_drop` najpierw zwracają podgląd z `plan-N`, a wykonują po wywołaniu z `plan_id`. Plan jest jednorazowy i ważny 900 s.
- Nic nie ginie: `restore` przed odrzuceniem zmian tworzy punkt kontrolny (`cp-N` w wyniku) i daje się cofnąć przez `Undo`; usunięty wpis schowka zostaje w koszu odwołań pod `refs/danaco/trash/stash-<skrót>` i stosuje go `stash_apply` ze skrótem.
- `add` i `unstage` zmieniają wyłącznie indeks; odwraca je polecenie przeciwne.
- Polecenia zmieniające działają na każdej gałęzi, także przy odłączonym HEAD i w trakcie scalania, bo `add` oznacza konflikt jako rozwiązany.

## Pułapki i typowe błędy

- `GitCommit` z `files` zapisuje pełną treść roboczą pliku: fragmenty wybrane w indeksie nie zawężają rewizji. Indeks selektywny służy przeglądowi (`GitDiff` ze `staged`, `GitReview`) i rozwiązywaniu konfliktów.
- `ERR invalid_argument: Wymagane jest pole paths albo hunks.` — `add`, `unstage` i `restore` nie działają na całym repozytorium bez wskazania.
- `ERR not_found: Nie ma fragmentu src/calc.ts#9.` oraz `ERR stale_hunk: Fragment … zmienił się od wykazu.` — odśwież wykaz poleceniem `list`; numery zmieniają się po każdej zmianie pliku albo indeksu.
- `stash_apply` przywraca zmiany do plików roboczych; podziału na indeks i zmiany robocze sprzed odłożenia nie odtwarza.
- `restore` nie obejmuje plików nieśledzonych; usuwa je `Delete`.

## Pozostałe komunikaty błędów

Komunikaty rzadziej spotykane; każdy kończy wywołanie bez zmian w repozytorium.

- `ERR invalid_argument: Niepoprawny identyfikator fragmentu: zle.` — postać `plik#numer`, `plik#numer:odcisk` albo `plik#numer@3-5`.
- `ERR no_match: Brak zmian we wskazanych ścieżkach.` / `Brak zmian do odłożenia.` / `Brak zmian roboczych do odrzucenia we wskazanym zakresie.` — nie ma czego przenieść.
- `ERR not_found: Nie ma wpisu schowka stash@{0}. Wykaz: GitStage action=stash_list.` — schowek pusty; wykaz daje `stash_list`, usunięte wpisy `GitBranch` z `trash_list`.
- `ERR not_found: Rewizja … nie jest wpisem schowka.` — `stash_drop` przyjmuje wyłącznie wpis obecny w schowku (kopię z kosza odwołań przyjmuje tylko `stash_apply`); `ERR plan_stale: Wpisu nie ma już w schowku; plan utracił ważność.` — wpis usunięto między podglądem a wykonaniem.
- `ERR no_match: Zakres wierszy nie obejmuje żadnego wiersza zmiany we fragmencie pliku …` — dopisek `@…` wskazuje wyłącznie wiersze kontekstu; `ERR invalid_argument: Wybór wierszy dotyczy plików zmienionych; plik nowy albo usuwany wskaż całym fragmentem: …` — wybór wierszy w pliku nowym albo usuwanym.

## Narzędzia powiązane

- `GitStatus` — wykaz plików w indeksie i zmienionych; `GitStage` schodzi do fragmentów i wierszy.
- `GitDiff` — treść zmian; z `staged: true` pokazuje zawartość indeksu ułożoną przez `add`.
- `GitCommit` — zapis rewizji z listy plików; nie korzysta z wyboru fragmentów w indeksie.
- `GitCheckpoint` — punkt kontrolny tworzony przez `restore`; pozwala wrócić do odrzuconych zmian.
- `GitBranch` — kosz odwołań (`trash_list`, `trash_purge`) z kopiami usuniętych wpisów schowka.
- `GitReview` — samokontrola zawartości indeksu (`scope: "staged"`).
- `Undo` — cofnięcie odrzucenia zmian roboczych identyfikatorem `op-N` z wyniku.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
