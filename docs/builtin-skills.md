<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/builtin-skills.md -->
<!-- Responsibility:   Documents builtin-skills.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.0.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Skille i szablony agentów wbudowane w produkt

## Skille (`packages/engine/src/skills/builtin`)

Katalog jest wczytywany jako ostatni, więc skill projektu albo użytkownika o tej samej nazwie go zastępuje (`bundledSkillsDirectory()`, dołączany w `createEngine`).

| Skill | Treść |
|---|---|
| `artifact-design` | zasady projektowania artefaktów; zasoby: `slides.md`, `slides-two-steps.md`, `slides-how-to.md` (prezentacje w plikach `project/` z indeksem `project/deck.json`) |
| `artifact-diagramming` | diagramy SVG czytelne w motywie jasnym i ciemnym |
| `build-llm-app` | budowa aplikacji na SDK produktu (wybór powierzchni API, język projektu, dokumentacja tool use, streamingu i liczenia tokenów) |
| `configuration-guide` | przewodnik po konfiguracji produktu |
| `Data Visualization` | wykresy i dashboardy; walidacja palet poleceniem `danaco-code palette` |
| `design-sync` | `/design-sync`; zasoby `package-source-shape.md` i `storybook-source-shape.md` |
| `plugin-authoring` | tworzenie i dostosowanie wtyczki z plikiem `.plugin` |
| `plugin-mods` | mody interfejsu i zachowania |
| `run`, `run-skill-generator` | uruchamianie projektu i generator skilla `run-<unit>`; zasoby `unit-skill-template.md`, `tui-tmux-pattern.md` |
| `sign-in` | logowanie dedykowanego konta testowego dla testów E2E |
| `test-chat`, `test-runner`, `test-spec-author` | lokalne testy aplikacji w przeglądarce |
| `verify` | weryfikacja zmiany przez przejście przepływu end-to-end |

Pliki powstały z przesłanego zestawu przez kopię 1:1; zmieniono tylko: nazwy cudzych produktów i dostawców na `Danaco` (reguła ukrywania nazw), nazwę skilla `plugin-mods` (kolidowała z `plugin-authoring`) oraz dopisano frontmatter (`name`, `description`) do `build-llm-app`, `configuration-guide` i `plugin-authoring`, które go nie miały.

## Szablony agentów (`packages/engine/src/agents/builtin-templates`)

`explainer-video`, `sprint-retro-facilitator`, `structured-extractor`, `watchlist-scanner`. Klucz szablonu pochodzi z `console_key`. Katalog wbudowany jest wczytywany przed katalogami z `DANACO_CODE_CLI_AGENT_TEMPLATES_DIRS`, więc szablon użytkownika o tym samym kluczu go zastępuje; `danaco-code templates list` pokazuje je wszystkie.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
