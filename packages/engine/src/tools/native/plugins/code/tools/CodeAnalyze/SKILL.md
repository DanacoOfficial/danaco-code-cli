---
name: code-analyze
description: "Analiza statyczna projektu narzędziami projektu (biome, eslint, tsc, prettier, ruff, mypy, go vet, gofmt, clippy, rustfmt) oraz wbudowanymi kontrolami złożoności cyklomatycznej i duplikacji, z werdyktem PASS albo FAIL i ustaleniami posortowanymi według wagi; polecenie format formatuje pliki w dwóch krokach. Używaj, gdy pada „uruchom linter”, „sprawdź typy”, „czy kod jest sformatowany”, „sformatuj pliki”, „która funkcja jest zbyt złożona”, „czy są duplikaty kodu”, oraz przed bramką jakości."
license: "Plik LICENSE pluginu code"
metadata:
  tool: CodeAnalyze
  plugin: code
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/code/tools/CodeAnalyze/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# CodeAnalyze — analiza statyczna i formatowanie projektu

## Do czego służy

`CodeAnalyze` uruchamia równolegle narzędzia analizy wykryte w projekcie oraz dwie kontrole wbudowane, łączy ustalenia bez powtórzeń i wydaje werdykt. Pierwszy wiersz ma postać `PASS|FAIL an-N: błędy X, ostrzeżenia Y, informacje Z | pliki N | podsumowanie kontroli | czas | odcisk …`; kolejne to ustalenia `E|W|I plik:wiersz:kolumna [narzędzie reguła] treść` oraz wiersze `uwaga:`. Analiza jest zapisywana jako rekord `an-N`. Polecenie `format` jako jedyne zmienia pliki: najpierw podgląd z planem, potem wykonanie.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| linter, typy, formatowanie, złożoność i duplikacja całego projektu albo zakresu | `CodeAnalyze` (`check`) |
| dalsze ustalenia zapisanej analizy, filtr po pliku albo kontroli | `CodeAnalyze` z `action: "show"` |
| sformatować pliki narzędziem projektu | `CodeAnalyze` z `action: "format"` |
| sprawdzić, jakie narzędzia analizy projekt ma skonfigurowane | `CodeAnalyze` z `action: "tools"` |
| diagnostyka jednego pliku z serwera języka, definicje, odwołania | `Lsp` |
| profil projektu: języki, moduły, punkty wejścia, polecenia budowania i testów | `CodeProfile` |
| zmiana nazwy symbolu w całym projekcie | `CodeRename` |
| testy, pokrycie i werdykt jakości | `TestRun`, `TestGate` |

## Polecenia i parametry

Polecenie wybiera parametr `action`; domyślnie `check`. Każdy parametr jest opcjonalny.

Parametry wspólne (`path` przyjmują polecenia `check`, `format` i `tools`; `show` czyta zapisaną analizę i go odrzuca):

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | `check`, `show`, `format`, `tools` | nie | Polecenie. Domyślnie `check`. |
| `path` | string | nie | Katalog projektu; ścieżka względna liczona od katalogu roboczego. Domyślnie katalog roboczy. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Parametry zakresu (`check`, `format`, `tools`):

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `paths` | array<string>, do 500 | nie | Pliki i katalogi objęte operacją, względem katalogu projektu. Domyślnie cały projekt. |
| `changed_only` | boolean | nie | Ogranicza zakres do plików zmienionych i nowych względem ostatniej rewizji git; poza repozytorium analizowany jest cały zakres z uwagą. Domyślnie `false`. |

### `check`

Uruchamia kontrole i zapisuje analizę `an-N` z werdyktem.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `checks` | array, do 5 | nie | Kontrole: `lint`, `types`, `format`, `complexity`, `duplication`. Domyślnie wszystkie. |
| `include_tests` | boolean | nie | Obejmuje pliki testów kontrolą duplikacji. Domyślnie `false`. |
| `complexity_max` | integer 1–1000 | nie | Próg złożoności cyklomatycznej funkcji, nie wyższy niż w polityce Operatora. Domyślnie próg polityki (15). |
| `fail_on` | `error`, `warning` | nie | Najniższa waga ustalenia dająca werdykt `FAIL`; polityka Operatora może wymusić `warning`. Domyślnie `error`. |
| `min_severity` | `error`, `warning`, `info` | nie | Najniższa waga ustaleń pokazanych w wyniku. Domyślnie `warning`. |
| `max_findings` | integer 0–500 | nie | Liczba ustaleń w wyniku; pełny wykaz zostaje w rekordzie. Domyślnie 15. |

Kontrole:

| Kontrola | Narzędzie i warunek użycia | Waga ustaleń |
|---|---|---|
| `lint` | `biome` (`biome.json`, `biome.jsonc`), `eslint` (plik konfiguracji), `ruff` (pliki `.py` w zakresie), `go vet` (`go.mod`), `clippy` (`Cargo.toml`) | według narzędzia |
| `types` | `tsc` (`tsconfig.json`), `mypy` (`mypy.ini`, `.mypy.ini`, `[tool.mypy]` w `pyproject.toml`, `[mypy]` w `setup.cfg`) | błąd |
| `format` | `prettier` (plik konfiguracji albo pole `prettier` w `package.json`), `biome` (tylko bez konfiguracji prettier), `ruff format`, `gofmt`, `rustfmt` | ostrzeżenie |
| `complexity` | wbudowana: złożoność cyklomatyczna każdej funkcji osobno (1 plus liczba punktów decyzji) | błąd ponad próg 15 |
| `duplication` | wbudowana: powtórzone bloki co najmniej 8 wierszy kodu; pliki testów pomijane bez `include_tests` | ostrzeżenie za blok, błąd przy udziale ponad 5% |

Narzędzie wykryte w projekcie, którego programu nie ma w `PATH` ani w `node_modules/.bin`, daje wiersz `uwaga: <kontrola>: brak programu <program>`; kontrola bez narzędzia daje `uwaga: <kontrola>: projekt nie ma skonfigurowanego narzędzia`. Kontrole wbudowane pomijają pliki powyżej 512 000 bajtów.

### `show`

Pokazuje ustalenia zapisanej analizy z filtrem i przesunięciem. Niczego nie uruchamia.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `analysis_id` | string `an-N` | nie | Identyfikator analizy. Domyślnie ostatnia analiza sesji. |
| `check` | `lint`, `types`, `format`, `complexity`, `duplication` | nie | Rodzaj kontroli pokazywanych ustaleń. Domyślnie wszystkie. |
| `file` | string | nie | Fragment ścieżki pliku ustaleń. Domyślnie wszystkie pliki. |
| `offset` | integer ≥ 0 | nie | Liczba pominiętych ustaleń od początku wykazu. Domyślnie 0. |
| `min_severity`, `max_findings` | jak w `check` | nie | Filtr wagi i liczba ustaleń. Domyślnie `warning`, 15. |

### `format`

Formatuje pliki narzędziem projektu (`prettier`, `biome`, `ruff`, `gofmt`, `rustfmt`). Bez `plan_id` zwraca podgląd: identyfikator planu, wykaz plików z liczbą wierszy dodanych i usuniętych oraz próbkę różnic; żaden plik nie jest zapisywany. Z `plan_id` wykonuje plan.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `plan_id` | string `plan-N` | nie | Identyfikator planu z podglądu. Domyślnie brak (podgląd). |
| `sample_lines` | integer 1–200 | nie | Liczba wierszy próbki różnic w podglądzie. Domyślnie 12. |

### `tools`

Wykaz narzędzi analizy wykrytych w projekcie z wierszami poleceń, bez uruchamiania. Przyjmuje parametry zakresu.

## Przykłady

Pełna analiza projektu:

```json
{}
```

```text
PASS an-1: błędy 0, ostrzeżenia 1, informacje 0 | pliki 3 | lint ruff 0, format ruff 1, złożoność max 1 (próg 15, funkcji 3), duplikacja 0.0% (próg 5) | 0.01s | odcisk <odcisk-1>
W narzedzia.py [ruff] plik wymaga formatowania
uwaga: types: projekt nie ma skonfigurowanego narzędzia
```

Podgląd formatowania:

```json
{ "action": "format" }
```

```text
PODGLĄD plan-1: do sformatowania plików 1 (ruff 1), +2 −2
narzedzia.py +2 −2
próbka różnic:
--- narzedzia.py
+++ narzedzia.py
@@ -1,2 +1,2 @@
-def  pole(a,b):
-    return a*b
+def pole(a, b):
+    return a * b
wykonanie: CodeAnalyze action=format plan_id=plan-1
```

Wykonanie planu:

```json
{ "action": "format", "plan_id": "plan-1" }
```

```text
op-1 sformatowano plików 1 (ruff 1), +2 −2 | cofnięcie: Undo action=operation operation_id=op-1
```

Analiza częściowa wybranych kontroli w katalogu `src`:

```json
{ "paths": ["src"], "checks": ["complexity", "duplication"] }
```

```text
PASS an-7: błędy 0, ostrzeżenia 0, informacje 0 | pliki 1 (zakres częściowy) | złożoność max 1 (próg 15, funkcji 1), duplikacja 0.0% (próg 5) | 0.00s | odcisk <odcisk-1>
```

Wykaz narzędzi projektu:

```json
{ "action": "tools" }
```

```text
pliki 3
lint: ruff | ruff check --output-format=json --no-cache .
format: ruff (formatuje pliki) | ruff format --check --no-cache .
complexity, duplication: kontrole wbudowane
```

Projekt TypeScript z błędem typu i konfiguracją prettier:

```json
{}
```

```text
FAIL an-1: błędy 1, ostrzeżenia 3, informacje 0 | pliki 5 | typy tsc 1, format prettier 3, złożoność max 1 (próg 15, funkcji 1), duplikacja 0.0% (próg 5) | 0.17s | odcisk <odcisk-2>
E src/typy.ts:1:14 [tsc TS2322] Type 'string' is not assignable to type 'number'.
W package.json [prettier] plik wymaga formatowania
W src/brzydki.ts [prettier] plik wymaga formatowania
W tsconfig.json [prettier] plik wymaga formatowania
uwaga: lint: projekt nie ma skonfigurowanego narzędzia
```

Próg ostrzeżeń w projekcie Python (ten sam stan co w pierwszym przykładzie):

```json
{ "fail_on": "warning" }
```

```text
FAIL an-1: błędy 0, ostrzeżenia 1, informacje 0 | pliki 3 | lint ruff 0, format ruff 1, złożoność max 1 (próg 15, funkcji 3), duplikacja 0.0% (próg 5) | 0.02s | odcisk <odcisk-1>
W narzedzia.py [ruff] plik wymaga formatowania
uwaga: types: projekt nie ma skonfigurowanego narzędzia
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, rekord analizy w `$DANACO_SESSION/native/verify/analyses/an-N.json`. Dalsze ustalenia pokazuje `show` z `offset`.
- Werdykt `FAIL` (błędy, a przy `fail_on: "warning"` także ostrzeżenia) jest błędem wywołania.
- `check`, `show` i `tools` niczego nie zmieniają. `format` działa w dwóch krokach: podgląd tworzy jednorazowy plan `plan-N` ważny 900 s (`DANACO_TOOLS_SAFETY_PLAN_TTL_S`); wykonanie sprawdza składnię nowej treści, wykonuje migawkę, zapisuje wyłącznie pliki planu i rejestruje operację `op-N`. Błąd zapisu wycofuje pliki już zmienione; operację cofa `Undo`.
- Przed zapisem plików narzędzie pyta o zgodę; odmowa daje `ERR permission_denied`.
- Analiza z `paths` albo `changed_only` jest oznaczona `(zakres częściowy)` i nie zastępuje analizy pełnej wymaganej przez `TestGate`.
- Progi ustawia Operator: `DANACO_CODE_CLI_TOOLS_VERIFY_COMPLEXITY_MAX` (15), `…_DUPLICATION_MIN_LINES` (8), `…_DUPLICATION_MAX_PERCENT` (5), `…_ANALYZE_FAIL_ON` (`error`).

## Pułapki i typowe błędy

- `ERR policy_violation: Próg złożoności nie może być wyższy niż w polityce Operatora (15).` — `complexity_max` może próg wyłącznie obniżyć.
- `ERR plan_not_found: Brak planu plan-9. Wykonaj podgląd, aby otrzymać identyfikator planu.` — numer planu nie jest numerem zadania; użyj identyfikatora z podglądu.
- `ERR plan_stale` (pliki zmieniły się po podglądzie), `ERR plan_expired` (minął czas ważności), `ERR plan_used` (plan już wykonany) — wykonaj podgląd ponownie.
- `ERR format_rejected` — formatowanie wprowadziłoby błąd składni; żaden plik nie został zmieniony.
- `ERR format_failed` — narzędzie formatujące zakończyło się błędem albo zapis przerwano; zmiany wycofano.
- `uwaga: types: projekt nie ma skonfigurowanego narzędzia` — kontrola nie została wykonana, a nie zaliczona; brak programu albo konfiguracji nie obniża werdyktu.
- `brak narzędzia formatującego w projekcie (prettier, biome, ruff, gofmt, rustfmt)` — `format` nie ma czym formatować; wynik jest błędem.
- Po każdej zmianie kodu odcisk się zmienia i `TestGate` wymaga nowej pełnej analizy.

## Dalsze komunikaty i uwagi

- `ERR not_found: Brak rekordu analizy: an-99.` — `show` z identyfikatorem spoza sesji.
- Wynik pokazuje domyślnie 15 ustaleń o wadze od `warning`; informacje odsłania `min_severity: "info"`.

## Narzędzia powiązane

- `TestGate` — bramka jakości; jej kontrola `analysis` wymaga pełnej analizy o bieżącym odcisku.
- `TestRun` — testy projektu; analiza statyczna ich nie uruchamia.
- `Lsp` — diagnostyka i nawigacja po symbolach z serwera języka dla pojedynczych plików; `CodeAnalyze` ocenia cały projekt kompilatorem i linterem.
- `CodeProfile` — profil projektu (języki, moduły, polecenia) bez oceny jakości.
- `CodeRename` — zmiana nazwy symbolu; po niej warto ponowić `check`.
- `Undo` — cofa operację `op-N` zapisaną przez `format`.
- `EvidenceRecord` — zapisuje analizę `an-N` jako dowód.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
