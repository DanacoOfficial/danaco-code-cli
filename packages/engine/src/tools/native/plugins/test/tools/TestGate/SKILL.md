---
name: test-gate
description: "Kontrola jakości: uruchamia testy z pomiarem pokrycia i audyt zależności, porównuje pokrycie ogólne, pokrycie ścieżek krytycznych, regresję pokrycia, podatności, wynik testów i analizy kodu z progami polityki Operatora i wydaje werdykt PASS, FAIL albo INCOMPLETE z wykazem przekroczeń. Używaj, gdy pada „sprawdź pokrycie”, „czy praca przechodzi bramkę”, „jakie są progi jakości”, „czy pokrycie spadło”, „czy zależności mają podatności”, oraz przed zgłoszeniem zadania jako ukończonego."
license: "Plik LICENSE pluginu test"
metadata:
  tool: TestGate
  plugin: test
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/test/tools/TestGate/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# TestGate — kontrola jakości z progami Operatora

## Do czego służy

`TestGate` wydaje werdykt jakości projektu: sam uruchamia testy z pomiarem pokrycia i audyt zależności, a wynik porównuje z progami polityki Operatora. Pierwszy wiersz wyniku ma postać `PASS|FAIL|INCOMPLETE gate-N: przekroczeń K | testy … | pokrycie … | krytyczne … | regresja … | podatności … | analiza … | odcisk …`; po nim stoją wiersze `PRZEKROCZENIE:`, `niesprawdzone:`, `najsłabsze pliki:` i `uwaga:`. Werdykt jest zapisywany jako rekord `gate-N`, który można wskazać jako dowód w `EvidenceRecord`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| werdykt jakości przed zgłoszeniem pracy: testy, pokrycie, regresja, podatności, analiza | `TestGate` (`check`) |
| obowiązujące progi przed rozpoczęciem pracy | `TestGate` z `action: "policy"` |
| pełny wykaz podatności i najsłabszych plików zapisanej bramki | `TestGate` z `action: "show"` |
| szybkie uruchomienie testów w trakcie pracy, ponowienie nieudanych, treść awarii | `TestRun` |
| linter, typy, formatowanie, złożoność, duplikacja (warunek kontroli `analysis`) | `CodeAnalyze` |
| utrwalenie werdyktu jako dowodu zadania | `EvidenceRecord` z `reference: "gate-N"` |

## Polecenia i parametry

Polecenie wybiera parametr `action`; domyślnie `check`. Każdy parametr jest opcjonalny.

Parametry wspólne (`weakest` przyjmują polecenia `check` i `show`; `policy` go odrzuca):

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | `check`, `policy`, `show` | nie | Polecenie. Domyślnie `check`. |
| `weakest` | integer 0–100 | nie | Liczba plików o najniższym pokryciu w wierszu `najsłabsze pliki:` (wiersz pojawia się przy werdykcie innym niż `PASS`). Domyślnie 5, w `show` 10. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

### `check`

Uruchamia testy z pokryciem i audyt zależności, potem wydaje werdykt i zapisuje rekord `gate-N`.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `path` | string | nie | Katalog projektu; ścieżka względna liczona od katalogu roboczego. Domyślnie katalog roboczy. |
| `framework` | `auto`, `bun`, `vitest`, `jest`, `npm`, `pytest`, `go`, `cargo`, `custom` | nie | Framework testów; `auto` wykrywa go po plikach projektu jak `TestRun`. `custom` wymaga parametru `command`. Domyślnie `auto`. |
| `command` | string, do 4000 znaków | nie | Własny wiersz poleceń testów dla frameworka `custom`, wymagany przy nim; liczniki powstają z wyjścia TAP albo z wierszy `(pass)`, `(fail)`, `(skip)`. Domyślnie brak. |
| `targets` | array<string>, do 200 | nie | Pliki, katalogi albo pakiety testów; wartość zaczynająca się od myślnika jest odrzucana. Domyślnie cały projekt. |
| `coverage_file` | string | nie | Gotowy raport pokrycia (LCOV, Cobertura XML, profil Go) zamiast przebiegu testów; ścieżka względna liczona od katalogu projektu. Kontrola `tests` korzysta wtedy z ostatniego przebiegu tego katalogu w sesji, o ile ma on bieżący odcisk. Domyślnie brak (testy są uruchamiane). |
| `baseline_file` | string | nie | Raport pokrycia punktu odniesienia dla kontroli regresji. Domyślnie najwyższe pokrycie wcześniejszych bramek tego projektu w sesji. |
| `critical` | array<string>, do 100 | nie | Wzorce glob ścieżek krytycznych (`src/core/**`, `src/pay.ts`) dodane do ścieżek polityki Operatora. Domyślnie brak. |
| `min_coverage` | number 0–100 | nie | Próg pokrycia ogólnego w procentach, nie niższy niż w polityce. Domyślnie próg polityki (80). |
| `min_critical` | number 0–100 | nie | Próg łącznego pokrycia plików krytycznych, nie niższy niż w polityce. Domyślnie próg polityki (90). |
| `checks` | array, do 6 | nie | Kontrole do wykonania: `tests`, `coverage`, `critical`, `regression`, `vulnerabilities`, `analysis`. Kontrola pominięta trafia do wiersza `niesprawdzone:` i daje werdykt `INCOMPLETE`. Domyślnie wszystkie. |
| `timeout_s` | integer 1–86400 | nie | Limit czasu procesu testów w sekundach; wartość wyższa od limitu Operatora jest obniżana. Domyślnie limit Operatora (1800). |

Kontrole:

| Kontrola | Przekroczenie | Źródło danych |
|---|---|---|
| `tests` | nieudane testy albo błąd przebiegu | przebieg uruchomiony przez bramkę; przy `coverage_file` albo bez kontroli `coverage`, `critical`, `regression` ostatni przebieg katalogu, o ile ma bieżący odcisk |
| `coverage` | pokrycie wierszy poniżej progu (80%) | raport LCOV, Cobertura XML albo profil Go |
| `critical` | łączne pokrycie plików pasujących do wzorców krytycznych poniżej progu (90%) | wzorce polityki i parametru `critical` |
| `regression` | spadek pokrycia ponad 2 punkty procentowe | najwyższe pokrycie wcześniejszych bramek projektu w sesji albo `baseline_file` |
| `vulnerabilities` | podatność zależności o wadze co najmniej `high` albo nieznanej | `bun audit`, `pnpm audit`, `npm audit`, `pip-audit`, `govulncheck`, `cargo audit`, dobrane po plikach blokad |
| `analysis` | werdykt `FAIL` pełnej analizy `CodeAnalyze` o bieżącym odcisku | rekord `an-N` |

Werdykt: `PASS` (wszystkie kontrole wykonane, bez przekroczeń), `FAIL` (co najmniej jedno przekroczenie), `INCOMPLETE` (brak przekroczeń, lecz kontrola nie została wykonana: pominięta w `checks`, brak programu audytu, jego błąd albo limit czasu, brak raportu pokrycia, brak analizy bieżącego kodu). Brak ścieżek krytycznych, brak punktu odniesienia regresji i brak plików blokad zależności dają wyłącznie wiersz `uwaga:` i nie obniżają werdyktu. Spadki pokrycia pojedynczych plików ponad limit regresji podaje wiersz `uwaga: spadki plików:`.

Pomiar pokrycia uruchamiają: `bun test --coverage --coverage-reporter=lcov`, `vitest run --coverage`, `jest --coverage`, `pytest --cov=. --cov-report=lcov:<plik>` (wymaga `pytest-cov`), `go test -coverprofile=<plik>`, `cargo llvm-cov --lcov`. Dla frameworków `npm` i `custom` raport podaje się w `coverage_file`.

### `policy`

Pokazuje obowiązujące progi polityki Operatora. Bez parametrów własnych; niczego nie uruchamia.

### `show`

Pokazuje zapisany werdykt z pełnym wykazem podatności (wiersze `podatność waga pakiet identyfikator tytuł`).

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `gate_id` | string `gate-N` | nie | Identyfikator bramki. Domyślnie ostatnia kontrola sesji. |

## Przykłady

Progi polityki:

```json
{ "action": "policy" }
```

```text
pokrycie ogólne ≥ 80% | krytyczne ≥ 90% | regresja ≤ 2 pkt | podatności < high
ścieżki krytyczne: brak (parametr critical)
kontrola niewykonana jest błędem bramki | złożoność ≤ 15 | duplikacja ≤ 5%
```

Pierwsza kontrola sesji bez wcześniejszej analizy kodu:

```json
{}
```

```text
INCOMPLETE gate-2: przekroczeń 0 | testy 2 ok, 0 fail | pokrycie 100.0% (próg 80) | odcisk <odcisk-1>
niesprawdzone: analysis (brak pełnej analizy dla bieżącego kodu: CodeAnalyze)
najsłabsze pliki: src/suma.ts 100.0% (5/5)
uwaga: krytyczne: brak wskazanych ścieżek (parametr critical albo polityka Operatora)
uwaga: regresja: brak punktu odniesienia (pierwsza kontrola sesji; baseline_file podaje raport gałęzi głównej)
uwaga: podatności: brak plików blokad zależności
```

Kontrola po wykonaniu `CodeAnalyze`, ze ścieżkami krytycznymi (punkt odniesienia regresji to `gate-2`):

```json
{ "critical": ["src/**"] }
```

```text
PASS gate-4: przekroczeń 0 | testy 2 ok, 0 fail | pokrycie 100.0% (próg 80) | krytyczne 100.0% (próg 90) | regresja 0.0 pkt (limit 2) | analiza PASS | odcisk <odcisk-1>
uwaga: podatności: brak plików blokad zależności
```

Ta sama kontrola w innej sesji po dopisaniu nieprzetestowanej funkcji i ponownej `CodeAnalyze` (punkt odniesienia to wcześniejsza kontrola `gate-2`):

```json
{ "critical": ["src/**"] }
```

```text
FAIL gate-4: przekroczeń 3 | testy 2 ok, 0 fail | pokrycie 50.0% (próg 80) | krytyczne 50.0% (próg 90) | regresja −50.0 pkt (limit 2) | analiza PASS | odcisk <odcisk-2>
PRZEKROCZENIE: pokrycie ogólne 50.0% < 80%
PRZEKROCZENIE: pokrycie krytyczne 50.0% < 90%: src/suma.ts 50.0%
PRZEKROCZENIE: regresja pokrycia 50.0 pkt > 2 pkt (100.0% → 50.0%, gate-2)
najsłabsze pliki: src/suma.ts 50.0% (5/10)
uwaga: spadki plików: src/suma.ts 100.0% → 50.0%
uwaga: podatności: brak plików blokad zależności
```

Wybrane kontrole z podwyższonym progiem:

```json
{ "checks": ["coverage", "regression"], "min_coverage": 95, "weakest": 2 }
```

```text
INCOMPLETE gate-9: przekroczeń 0 | pokrycie 100.0% (próg 95) | regresja 0.0 pkt (limit 2) | odcisk <odcisk-1>
niesprawdzone: tests (pominięte w wywołaniu); critical (pominięte w wywołaniu); vulnerabilities (pominięte w wywołaniu); analysis (pominięte w wywołaniu)
najsłabsze pliki: src/suma.ts 100.0% (5/5)
```

Gotowy raport pokrycia z punktem odniesienia (wywołanie poprawne według schematu):

```json
{ "coverage_file": "coverage/lcov.info", "baseline_file": "/abs/main-lcov.info", "checks": ["coverage", "regression"] }
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a werdykt przychodzi zdarzeniem `result` po zakończeniu testów i audytu. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, rekord bramki w `$DANACO_SESSION/native/verify/gates/gate-N.json`.
- `FAIL` jest zawsze błędem wywołania; `INCOMPLETE` jest błędem, o ile Operator nie ustawi `DANACO_CODE_CLI_TOOLS_VERIFY_GATE_STRICT=0`.
- Progi można w wywołaniu wyłącznie podnieść. Progi ustawia Operator zmiennymi `DANACO_CODE_CLI_TOOLS_VERIFY_COVERAGE_MIN` (80), `…_COVERAGE_CRITICAL_MIN` (90), `…_COVERAGE_REGRESSION_MAX` (2), `…_CRITICAL_PATHS` (wzorce rozdzielone dwukropkiem), `…_VULNERABILITY_LEVEL` (`high`).
- Kontrola uruchamia własny przebieg testów (rekord `run-N`) i nie zmienia plików projektu; jeżeli same testy zmieniły pliki, wynik zawiera uwagę z odciskiem przed i po.
- Kontrola `analysis` niczego nie uruchamia: szuka pełnej analizy `CodeAnalyze` o bieżącym odcisku.
- Polecenia `policy` i `show` startują od razu, także gdy pula przebiegów jest zajęta.

## Pułapki i typowe błędy

- `niesprawdzone: analysis (brak pełnej analizy dla bieżącego kodu: CodeAnalyze)` — przed bramką wykonaj `CodeAnalyze` bez `paths` i bez `changed_only`; analiza częściowa oraz analiza sprzed zmiany kodu nie liczą się.
- `ERR policy_violation: Próg pokrycia nie może być niższy niż w polityce Operatora (80% ogólne, 90% krytyczne).` — `min_coverage` albo `min_critical` poniżej polityki; pomiń parametr albo podaj wartość wyższą.
- `ERR not_found: Raport pokrycia nie istnieje: <ścieżka>` — błędny `coverage_file` albo `baseline_file`.
- Zawężenie `checks` nie daje `PASS`: każda pominięta kontrola jest niesprawdzona i werdykt to `INCOMPLETE`.
- `niesprawdzone: coverage (framework … nie zapisał raportu pokrycia: podaj coverage_file)` — framework `npm` albo brak programu pomiaru pokrycia (`pytest-cov`, `cargo-llvm-cov`).
- `niesprawdzone: tests (brak przebiegu testów dla bieżącego kodu: TestRun)` — przy `coverage_file` wymagany jest wcześniejszy `TestRun` na niezmienionym kodzie.
- `ERR invalid_argument: framework=custom wymaga parametru command.` — framework `custom` bez `command`; podaj wiersz poleceń testów. Raport pokrycia takiego przebiegu podaj w `coverage_file`.

## Dalsze komunikaty i uwagi

- `ERR framework_not_found` — `path` nie wskazuje katalogu projektu z testami.
- Uwaga `krytyczne: brak wskazanych ścieżek` nie obniża werdyktu, ale kontrola `critical` niczego wtedy nie zmierzyła.

## Narzędzia powiązane

- `TestRun` — przebieg testów bez progów; służy do pracy nad awariami, a jego rekord jest podstawą kontroli `tests` przy `coverage_file`.
- `CodeAnalyze` — dostarcza rekord analizy wymagany przez kontrolę `analysis`.
- `EvidenceRecord` — zapisuje bramkę `gate-N` jako dowód twierdzenia o jakości.
- `EvidenceVerify` — sprawdza, czy dowód wskazujący bramkę jest nadal aktualny dla bieżącego kodu.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
