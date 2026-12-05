---
name: code-rename
description: "Zmienia nazwę symbolu (funkcji, klasy, metody, zmiennej) wraz ze wszystkimi odwołaniami w projekcie w dwóch krokach: podgląd z identyfikatorem planu i kontrolą kompletności, potem zapis wszystkich plików jedną operacją z samoczynnym wycofaniem przy nowym błędzie. Używaj, gdy pada „zmień nazwę funkcji”, „przemianuj klasę”, „zmień nazwę we wszystkich plikach”, „rename symbolu”, oraz zamiast ręcznej zamiany tekstu w wielu plikach."
license: "Plik LICENSE pluginu code"
metadata:
  tool: CodeRename
  plugin: code
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/code/tools/CodeRename/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# CodeRename — zmiana nazwy symbolu z odwołaniami

## Do czego służy

`CodeRename` zmienia nazwę symbolu i wszystkich jego odwołań w projekcie. Odwołania wyznacza serwer języka, a gdy nie obsługuje pliku, analiza tekstowa całego identyfikatora w kodzie. Polecenie `plan` zwraca podgląd `PODGLĄD plan-N: stara → nowa, plików X, zmian Y (źródło analizy)` z próbką różnic i kontrolą kompletności. Polecenie `apply` zapisuje wszystkie pliki jedną operacją `op-N` (wszystko albo nic).

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| zmienić nazwę symbolu wraz z importami i wywołaniami w wielu plikach | `CodeRename` |
| wyłącznie ocenić zasięg zmiany nazwy, bez planu do wykonania | `Lsp` z `operation: "rename"` |
| znaleźć odwołania do symbolu bez zmiany | `Lsp` z `operation: "references"` |
| zmienić tekst w jednym pliku albo fragment niebędący identyfikatorem | `Edit` |
| poprawić pozostałe wystąpienia starej nazwy w dokumentacji i napisach | `SearchContent`, potem `Edit` |
| cofnąć wykonaną zmianę nazwy | `Undo` |

## Polecenia i parametry

Polecenie wybiera parametr `action`; domyślnie `plan`.

### `plan`

Podgląd zmiany nazwy z identyfikatorem planu; niczego nie zapisuje. Wymagane są `file` i `new_name` oraz wskazanie symbolu: `symbol` albo `line` z `column`.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `file` | string | tak | Plik kodu z symbolem; ścieżka względna liczona od katalogu roboczego. |
| `new_name` | string, 1–200 znaków | tak | Nowa nazwa symbolu; musi być poprawnym identyfikatorem i różnić się od obecnej. |
| `symbol` | string | nie | Nazwa albo ścieżka kwalifikowana symbolu (`Klasa.metoda`); pozycję wyznacza narzędzie. Domyślnie brak (wtedy wymagane `line` i `column`). |
| `line` | integer ≥ 1 | nie | Wiersz symbolu od 1, gdy nie podano `symbol`. Domyślnie brak. |
| `column` | integer ≥ 1 | nie | Kolumna symbolu od 1, gdy nie podano `symbol`. Domyślnie 1. |
| `root` | string | nie | Korzeń projektu; ścieżka względna liczona od katalogu roboczego. Domyślnie najbliższy katalog z `.git` nad plikiem, a bez niego najbliższy z manifestem projektu. |
| `analysis` | `auto`, `semantic`, `text` | nie | `semantic`: wyłącznie serwer języka; `text`: zamiana całego identyfikatora w kodzie plików tej samej rodziny języka (bez komentarzy i napisów; `total` nie trafia w `totalCount`; dostępy do pól i klucze literałów o tej nazwie nie są zamieniane, o ile symbol nie jest składową); `auto`: serwer języka, a gdy nie obsługuje pliku albo upłynął limit, `text`, o ile Operator nie wyłączył rezerwy (`DANACO_CODE_CLI_TOOLS_LSP_RENAME_TEXT=0`). Domyślnie `auto`. |
| `include_comments` | boolean | nie | Zamienia nazwę także w komentarzach plików tej samej rodziny języka. Domyślnie `false`. |
| `include_strings` | boolean | nie | Zamienia nazwę także w napisach plików tej samej rodziny języka. Domyślnie `false`. |
| `diff_lines` | integer 0–2000 | nie | Liczba wierszy próbki różnic w podglądzie; pełna różnica leży w `$DANACO_SESSION/native/lsp/rename/plan-N.diff`. Domyślnie 30. |
| `timeout_s` | number 1–600 | nie | Limit pracy serwera języka w sekundach; po limicie obowiązuje `analysis`. Domyślnie 20 (`DANACO_CODE_CLI_TOOLS_LSP_RENAME_TIMEOUT_S`). |

### `apply`

Wykonuje plan jedną operacją z kontrolą po zapisie.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `plan_id` | string `plan-N` | tak | Identyfikator planu z podglądu. |

Parametr `max_chars` (integer ≥ 0, domyślnie 1000) zmienia limit znaków wyniku w kontekście w obu poleceniach.

## Przykłady

Podgląd zmiany nazwy funkcji wskazanej nazwą:

```json
{ "file": "src/math.ts", "symbol": "total", "new_name": "sumAll", "diff_lines": 8, "max_chars": 3000 }
```

```text
PODGLĄD plan-1: total → sumAll, plików 3, zmian 5 (serwer języka: typescript-language-server)
  src/app.ts 2
  src/math.ts 1
  tests/math.test.ts 2
--- src/app.ts
+++ src/app.ts
@@ -1,2 +1,2 @@
-import { Square, total } from "./math.ts";
+import { Square, sumAll } from "./math.ts";
 
@@ -4,3 +4,3 @@
   const square = new Square(2);
… pominięto 20 wierszy różnicy; pełna: $DANACO_SESSION/native/lsp/rename/plan-1.diff
Kontrola kompletności: pozostałe odwołania do „total”: 2 (dokumentacja 1, testy 1)
  dokumentacja: /work/app/README.md:3 Funkcja `total` sumuje wartości.
  testy: /work/app/tests/math.test.ts:4 [napis] test("total sumuje", () => {
Wykonanie: CodeRename action=apply plan_id=plan-1 (plan traci ważność po zmianie plików).
```

Wykonanie planu:

```json
{ "action": "apply", "plan_id": "plan-1" }
```

```text
op-1 total → sumAll: plików 3, zmian 5
Kontrola kompletności: pozostałe odwołania do „total”: 2 (dokumentacja 1, testy 1)
  dokumentacja: /work/app/README.md:3 Funkcja `total` sumuje wartości.
  testy: /work/app/tests/math.test.ts:4 [napis] test("total sumuje", () => {
Cofnięcie: Undo action=operation operation_id=op-1
```

Podgląd zmiany nazwy analizą tekstową (bez próbki różnic):

```json
{ "file": "src/math.ts", "symbol": "total", "new_name": "report", "analysis": "text", "diff_lines": 0, "max_chars": 3000 }
```

```text
PODGLĄD plan-2: total → report, plików 3, zmian 5 (analiza tekstowa bez serwera języka: cały identyfikator w kodzie plików tej samej rodziny języka)
  src/math.ts 1
  tests/math.test.ts 2
  src/app.ts 2
… pominięto 28 wierszy różnicy; pełna: $DANACO_SESSION/native/lsp/rename/plan-2.diff
Kontrola kompletności: pozostałe odwołania do „total”: 2 (dokumentacja 1, testy 1)
  dokumentacja: /work/app/README.md:3 Funkcja `total` sumuje wartości.
  testy: /work/app/tests/math.test.ts:4 [napis] test("total sumuje", () => {
Wykonanie: CodeRename action=apply plan_id=plan-2 (plan traci ważność po zmianie plików).
```

Wykonanie planu, zakończone samoczynnym wycofaniem, bo zapis wprowadził błąd:

```json
{ "action": "apply", "plan_id": "plan-2" }
```

```text
WYCOFANO op-2: zapis wprowadził nowy błąd, przywrócono treść sprzed zmiany (plików: 3).
  /work/app/src/app.ts:3:17 "report" has already been declared [bun]
  /work/app/src/app.ts:1:18 Import declaration conflicts with local declaration of 'report'. [lsp]
  /work/app/src/app.ts:5:17 Expected 0 arguments, but got 1. [lsp]
```

W przykładach katalog próby zapisano jako `/work/app`.

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); podgląd zachowuje początek i koniec, więc wiersz `Wykonanie:` jest widoczny po ucięciu. Pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Dwa kroki: `plan` niczego nie zapisuje; `apply` wymaga `plan_id`. Plan jest jednorazowy, ważny 900 s i traci ważność po zmianie któregokolwiek pliku planu.
- Samoczynne wycofanie: po zapisie narzędzie porównuje składnię każdego pliku i diagnostykę serwera języka sprzed zmiany i po zmianie; nowy błąd wycofuje wszystkie pliki (`WYCOFANO op-N`).
- Kontrola kompletności wymienia odwołania do starej nazwy pozostające po zmianie (kod, konfiguracja, dokumentacja, testy, nazwy plików).
- Wykonaną operację cofa `Undo` (`action: "operation"`, `operation_id: "op-N"`). Przed zapisem narzędzie pyta o zgodę; odmowa daje `ERR permission_denied`.
- Limit plików jednej zmiany (500) ustawia `DANACO_CODE_CLI_TOOLS_LSP_RENAME_MAX_FILES`.

## Pułapki i typowe błędy

- `ERR plan_stale: Plan plan-2 jest nieaktualny, pliki zmieniły się po podglądzie: <plik>.` — między `plan` a `apply` nie zmieniaj plików planu; wykonaj podgląd ponownie.
- `ERR plan_used`, `ERR plan_expired`, `ERR plan_not_found` — plan wykonany, przeterminowany albo nieistniejący; wykonaj podgląd ponownie.
- `ERR element_not_found: Brak elementu X. Dostępne: …` albo `ERR no_symbol: Brak identyfikatora w wierszu N, kolumnie K.` — `symbol` nie występuje w `file` albo pozycja nie wskazuje identyfikatora; wybierz nazwę z wykazu albo popraw `line` i `column`.
- `ERR language_server_unavailable` — `analysis: "semantic"` bez serwera dla pliku albo `auto` przy wyłączonej rezerwie tekstowej; użyj `auto` albo `text`.
- Analiza tekstowa (także jako rezerwa w `auto`) zamienia każdy identyfikator o tej nazwie, również w niepowiązanych zakresach; czytaj źródło analizy w podglądzie.
- Dokumentacja, napisy i nazwy plików nie są zmieniane: kontrola kompletności je wymienia, a poprawia się je osobno.
- Kolizja nowej nazwy z istniejącą nazwą powoduje błąd kompilacji: zapis zostanie wycofany samoczynnie.

## Dalsze komunikaty i uwagi

- `ERR invalid_argument: Brak wskazania symbolu.`, `Nowa nazwa „1x” nie jest poprawnym identyfikatorem.`, `Nowa nazwa jest taka sama jak obecna (total).`
- `ERR plan_mismatch: Plan plan-N należy do narzędzia Undo.` — numeracja planów jest wspólna dla narzędzi sesji; użyj identyfikatora z własnego podglądu.
- Brak wystąpień do zmiany daje wynik `Bez zmian: brak wystąpień symbolu X do zmiany.` bez planu.
- `ERR too_many_files` (zawęź `root`), `ERR unsupported_file` (plik binarny albo zbyt duży).

## Narzędzia powiązane

- `Lsp` — polecenie `rename` daje sam podgląd zasięgu, `references` wykaz odwołań; `CodeRename` tworzy plan i wykonuje zapis.
- `Undo` — cofa operację `op-N` zmiany nazwy.
- `Edit` — poprawia pozostałe wystąpienia wymienione przez kontrolę kompletności.
- `SearchContent` — znajduje starą nazwę w dokumentacji, konfiguracji i napisach.
- `CodeAnalyze` — kontrola typów i lintera całego projektu po zmianie.
- `TestRun` — testy po zmianie nazwy.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
