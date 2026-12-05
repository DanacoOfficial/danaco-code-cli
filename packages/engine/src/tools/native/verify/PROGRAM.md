<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/verify/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Program Verify

| | |
|---|---|
| **Klucz programu** | `verify` |
| **Nazwa** | Danaco Verify |
| **Katalog** | `native/verify` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/verify/LICENSE` |
| **Rola** | weryfikacja pracy: testy, kontrola jakości, dowody wykonania, analiza kodu |
| **Obszar sesji** | `$DANACO_SESSION/native/verify/` (przebiegi, bramki, analizy, dowody, odciski kodu, raporty) |
| **Usługa udostępniana** | `verify` (obiekt `verifyService` z `native/verify/index.ts`) |
| **Usługi używane** | `tasks` (odczyt `done_when` zadania; opcjonalna) |
| **Pula równoległości** | `verify` (wszystkie narzędzia; limit `DANACO_CODE_CLI_TOOLS_CORE_WORK_POOL_LIMIT_VERIFY`) |
| **Opis** | `native/verify/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `TestRun` | — (nowe; zastępuje uruchamianie testów w `Bash`) | `run`, `failed`, `show`, `list` | `LICENSE` | zbudowane |
| `TestGate` | — (nowe) | `check`, `policy`, `show` | `LICENSE` | zbudowane |
| `EvidenceRecord` | — (nowe) | `record`, `list`, `revoke` | `LICENSE` | zbudowane |
| `EvidenceVerify` | — (nowe; ocenia `done_when` z `TaskCreate`) | `check`, `refresh` | `LICENSE` | zbudowane |
| `CodeAnalyze` | — (nowe; zastępuje uruchamianie linterów w `Bash`) | `check`, `show`, `format`, `tools` | `LICENSE` | zbudowane |

Parametr wyboru polecenia we wszystkich narzędziach: `action`. Polecenia domyślne: `TestRun` odpowiada `run`, `TestGate` odpowiada `check`, `EvidenceRecord` odpowiada `record`, `EvidenceVerify` odpowiada `check`, `CodeAnalyze` odpowiada `check`.

## Polecenia

| Narzędzie | Polecenie | Skutek | Parametry |
|---|---|---|---|
| `TestRun` | `run` | uruchamia testy i zapisuje przebieg `run-N` | `path`, `framework`, `targets`, `filter`, `bail`, `command`, `timeout_s`, `slowest`, `failures`, `message_lines` |
| `TestRun` | `failed` | ponawia wyłącznie nieudane testy przebiegu | `run_id`, `path`, `timeout_s`, `failures`, `message_lines` |
| `TestRun` | `show` | pokazuje zapisany przebieg i treść przypadków | `run_id`, `test`, `status`, `failures`, `message_lines` |
| `TestRun` | `list` | wykaz przebiegów sesji | `limit` |
| `TestGate` | `check` | testy z pokryciem, audyt zależności, werdykt `gate-N` | `path`, `framework`, `targets`, `coverage_file`, `baseline_file`, `critical`, `min_coverage`, `min_critical`, `checks`, `timeout_s`, `weakest` |
| `TestGate` | `policy` | obowiązujące progi polityki Operatora | — |
| `TestGate` | `show` | zapisany werdykt z pełnym wykazem podatności | `gate_id`, `weakest` |
| `EvidenceRecord` | `record` | wykonuje polecenie dowodowe albo wskazuje rekord i zapisuje dowód `ev-N` | `claim` (wymagany), `command` albo `reference`, `expect_exit`, `expect_output`, `taskId`, `name`, `path`, `paths`, `timeout_s` |
| `EvidenceRecord` | `list` | wykaz dowodów sesji | `taskId`, `name`, `limit` |
| `EvidenceRecord` | `revoke` | odwołuje dowód; rekord pozostaje | `evidence_id` (wymagany), `reason` (wymagany) |
| `EvidenceVerify` | `check` | aktualność dowodów i spełnienie `done_when` | `taskId`, `evidence_id`, `name`, `done_when`, `execute`, `path` |
| `EvidenceVerify` | `refresh` | ponawia polecenia dowodów nieaktualnych i niepotwierdzonych | `taskId`, `evidence_id`, `name`, `timeout_s` |
| `CodeAnalyze` | `check` | kontrole i werdykt `an-N` | `path`, `paths`, `changed_only`, `checks`, `include_tests`, `complexity_max`, `fail_on`, `min_severity`, `max_findings` |
| `CodeAnalyze` | `show` | ustalenia zapisanej analizy z filtrem | `analysis_id`, `check`, `file`, `offset`, `min_severity`, `max_findings` |
| `CodeAnalyze` | `format` | formatowanie plików: podgląd z planem, potem wykonanie | `path`, `paths`, `changed_only`, `plan_id`, `sample_lines` |
| `CodeAnalyze` | `tools` | wykaz narzędzi analizy wykrytych w projekcie | `path`, `paths`, `changed_only` |

Każde narzędzie przyjmuje ponadto parametr wspólny rdzenia `max_chars` (limit znaków wyniku w kontekście, domyślnie 1000).

Polecenia sterujące (znacznik `control`, start poza kolejką i limitami): `TestRun show`, `TestRun list`, `TestGate policy`, `TestGate show`, `EvidenceRecord list`, `CodeAnalyze show`.

## Zgodność z MCP

Serwer MCP nie ma odpowiednika żadnego z pięciu narzędzi, więc nie istnieją parametry ani zachowania MCP do odwzorowania. Pracę, którą w MCP wykonuje się poleceniem w `Bash` (uruchomienie testów, lintera, formatera, audytu zależności), narzędzia przejmują w całości: wynik strukturalny zamiast surowego wyjścia, rekord w katalogu sesji, odcisk stanu kodu, regresje między przebiegami, ponowienie samych nieudanych testów, werdykt bramki według polityki Operatora. Pomiar względem surowego wyjścia poleceń: `native/verify/README.md`, sekcja 10.

## Frameworki i narzędzia sprawdzone na rzeczywistym wyjściu

| Zakres | Programy i wersje |
|---|---|
| testy (`TestRun`, `TestGate`) | `bun` 1.4.2, `vitest` 5.0.3, `jest` 30.5.2, `pytest` 9.1.1, `go` 1.26.0, `cargo` 1.98.1 |
| pokrycie (`TestGate`) | `bun`, `jest`, `vitest`, `pytest-cov`, `go test -coverprofile`, `cargo-llvm-cov` 0.9.1 |
| analiza (`CodeAnalyze`) | `tsc`, `eslint` 10.12.0, `biome` 2.5.15, `prettier` 3.9.9, `ruff` 0.16.7, `mypy` 2.3.1, `go vet`, `gofmt`, `clippy`, `rustfmt` |
| audyt zależności (`TestGate`) | `bun audit`, `cargo audit`, `govulncheck`; `npm audit`, `pnpm audit` i `pip-audit` wyłącznie na próbkach formatu |

## Ustawienia Operatora

Zmienne `DANACO_TOOLS_VERIFY_<NAZWA>`; agent nie ma parametru, który je luzuje.

| Zmienna | Znaczenie | Domyślnie |
|---|---|---|
| `COVERAGE_MIN` | próg pokrycia ogólnego w procentach | 80 |
| `COVERAGE_CRITICAL_MIN` | próg pokrycia ścieżek krytycznych w procentach | 90 |
| `COVERAGE_REGRESSION_MAX` | dopuszczalny spadek pokrycia w punktach procentowych | 2 |
| `CRITICAL_PATHS` | wzorce glob ścieżek krytycznych rozdzielone dwukropkiem | brak |
| `VULNERABILITY_LEVEL` | najniższa waga podatności będąca przekroczeniem (`info`, `low`, `moderate`, `high`, `critical`) | `high` |
| `GATE_STRICT` | `0` sprawia, że werdykt `INCOMPLETE` nie jest błędem | 1 |
| `COMPLEXITY_MAX` | próg złożoności cyklomatycznej funkcji | 15 |
| `DUPLICATION_MIN_LINES` | najkrótszy zgłaszany blok powtórzony w wierszach kodu | 8 |
| `DUPLICATION_MAX_PERCENT` | dopuszczalny udział kodu powtórzonego | 5 |
| `ANALYZE_FAIL_ON` | najniższa waga ustalenia dająca `FAIL` (`error`, `warning`) | `error` |
| `TEST_TIMEOUT_S` | górny limit czasu procesu testów | 1800 |
| `COMMAND_TIMEOUT_S` | górny limit czasu polecenia dowodowego i narzędzia analizy | 600 |
| `MANIFEST_MAX_FILES` | największa liczba plików w zapisanym wykazie odcisku | 20000 |

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
