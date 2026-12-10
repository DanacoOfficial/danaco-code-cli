<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           CHANGELOG.md -->
<!-- Responsibility:   Rejestruje istotne zmiany Danaco Code CLI. -->
<!-- Dependencies:     brak -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Historia zmian

Format według [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), wersjonowanie według
[Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html). Wpisy w sekcjach `Added`, `Changed`,
`Deprecated`, `Removed`, `Fixed`, `Security`; wydanie otrzymuje sekcję `## [wersja] - RRRR-MM-DD`.

## [Unreleased]

### Changed

- Nazwy modeli dostawcy nie są widoczne dla użytkownika: domyślne wartości `DANACO_CODE_CLI_MODELS_*`, `DANACO_CODE_CLI_ENGINE_MODEL`,
  `DANACO_CODE_CLI_MODEL_LEGACY_*_OUTPUT_MODELS` i modele okien oceniających to aliasy `danaco-*`; SDK zamienia alias na nazwę dostawcy
  wyłącznie w żądaniu przy połączeniu wprost, a nazwę modelu w odpowiedzi (`message_start`, blok `fallback`, odpowiedź bez strumienia)
  sprowadza do aliasu klienta. `--model` z nazwą dostawcy daje alias klienta.

- Repozytorium ma układ monorepo profilu `wieloskladnikowy`: Code CLI w `packages/` (`engine`, `sdk`, `config`, `crypto`, `shared`), aplikacja CLI w `apps/cli`,
  budowa w `tools/build`, testy przekrojowe w `tests/integration` i `tests/e2e`. Importy między pakietami mają postać `@danaco-code-cli/<pakiet>/<plik>`.
- Zmienne środowiska produktu mają przedrostek `DANACO_CODE_CLI_`; nazwy narzucone przez dostawcę Code CLI zachowały pierwotną postać (`docs/environment.md`).
  Dawne nazwy `DANACO_<GRUPA>_<KLUCZ>`, `DANACO_TOOLS_*` (poza wykazem dostawcy), `DANACO_VM_*` i `DANACO_TELEMETRY_*` nie są już czytane.
- Środowisko procesu czyta wyłącznie `packages/config/src/environment.ts`; wzór `.env.example` powstaje z wykazu zmiennych.
- Nagłówki i stopki plików według `tools/standard`; haki `pre-commit` (`--staged`) i `pre-push` (`--full`) uruchamiają kontrolę standardu i gitleaks.
- `SECURITY.md` opisuje bieżącą konfigurację bezpieczeństwa organizacji GitHub „Danaco — repozytoria publiczne”: Dependabot (alerty i aktualizacje
  zabezpieczeń), skanowanie sekretów z push protection i prywatne zgłaszanie podatności włączone; CodeQL i GitHub Actions wyłączone.

### Removed

- Workflowy GitHub Actions i konfiguracja Dependabot: weryfikacja jest wyłącznie lokalna.
- Literały ścieżek i nazw hosta serwera z kodu, dokumentacji i testów.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
