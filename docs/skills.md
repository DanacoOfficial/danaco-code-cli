<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/skills.md -->
<!-- Responsibility:   Documents skills.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Umiejętności (src/skills)
Odpowiedzialność: Dokument opisuje wczytywanie umiejętności z katalogów zawierających plik SKILL.md oraz narzędzie Skill.
Zależności:       Moduł src/skills.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Umiejętności (src/skills)

Umiejętność to plik `SKILL.md` złożony z nagłówka frontmatter oraz treści instrukcji. Narzędzie `Skill` podstawia wartość `$ARGUMENTS` oraz token katalogu umiejętności i udostępnia treść modelowi. Umiejętność pochodząca z katalogu stanowi treść zewnętrzną, dlatego jej pole `allowed-tools` przechodzi przez bramkę uprawnień i jej nie omija.

Katalog kodu: `src/skills`.

## Odkrywanie katalogów

Moduł `discovery.ts` (`discoverSkillDirectories`) zbiera katalogi w kolejności, w której pierwsze wystąpienie ma pierwszeństwo:

1. Katalog projektu `<cwd>/.danaco/skills` (nazwa z `DANACO_CODE_CLI_SKILLS_PROJECT_DIR_NAME`).
2. Katalog użytkownika `DANACO_CODE_CLI_SKILLS_USER_DIR` (domyślnie `~/.danaco/skills`).
3. Lista katalogów `DANACO_CODE_CLI_SKILLS_DIRS`.
4. Katalogi umiejętności z pluginów, udostępniane przez interfejs podsystemu pluginów.

Przy powtórzonej nazwie zachowywane jest pierwsze wystąpienie (`loader.ts`), dlatego umiejętność projektu przesłania umiejętność użytkownika. Zasada ta jest celowa.

## Format i parser frontmatter

Moduł `frontmatter.ts` jest pełnym parserem obsługującym bloki `>` oraz `|`, listy `[...]` i listy wieloliniowe, mapy oraz cytowania. Moduł `metadata.ts` rozpoznaje pola nagłówka:

- `name`, `description` — nazwa oraz opis.
- `allowed-tools` — lista narzędzi, dla których nadawane są uprawnienia.
- `model` — preferowany model.
- `when_to_use` — wskazówka doboru wykorzystywana przez `SearchSkills` oraz `SuggestSkills`.
- `user-invocable` — wartość rozstrzygająca, czy użytkownik może wywołać umiejętność.
- `disable-model-invocation` — blokada wywołania przez model.
- `argument-hint` — podpowiedź argumentów.
- `version`, `license`, `compatibility`, `metadata`, `paths`.

Uszkodzony frontmatter, czyli blok między znacznikami `---`, którego nie da się sparsować, powoduje odrzucenie wszystkich pól: nazwa przyjmuje wartość nazwy katalogu, a opis przyjmuje pierwszy wiersz treści.

## Narzędzie Skill

Moduł `tool.ts` buduje `skillText`: podstawia wartość `$ARGUMENTS` oraz `${DANACO_SKILL_DIR}` (katalog umiejętności) obok nagłówka „Base directory”. Pole `disable-model-invocation` blokuje wywołanie przez model i zwraca czytelny komunikat, a pole `user-invocable` filtruje listę umiejętności widoczną dla modelu.

## Nadawanie uprawnień z pola allowed-tools

Moduł `granting.ts` (`grantsForSkill`, `isToolAllowedByGrants`) przekłada pole `allowed-tools` na zakresowe zezwolenia, które bramka uprawnień nadaje przy uruchomieniu umiejętności, nie omijając przy tym bramki.

Status częściowy: dane grantów oraz pole `allowedTools` narzędzia `Skill` są wyliczane, lecz rzeczywiste nadanie przez bramkę nie jest jeszcze wpięte, ponieważ sektor uprawnień znajduje się poza tym worktree. Jest to luka funkcjonalna, a nie przełamanie bramki.

## Nadpisania w ustawieniach

Moduł `overrides.ts` obsługuje mapę `skillOverrides` (nazwa na wartość `on`, `name-only`, `user-invocable-only` albo `off`) oraz skrót `DANACO_CODE_CLI_SKILLS_DISABLED` odpowiadający wartości `off`. Wyłączona umiejętność zwraca czytelny komunikat.

Status częściowy: Code CLI korzysta obecnie ze skrótu `DANACO_CODE_CLI_SKILLS_DISABLED`, a pełna mapa nazwy na tryb z ustawień wymaga akcesora w module `settings` i jest odroczona do kolejnego etapu.

## Diagnostyka i przeładowanie

- `doctor.ts` (`runSkillDoctor`, `isFrontmatterBroken`) obsługuje polecenie `/skill-doctor`, które wykrywa uszkodzony frontmatter.
- `reload-skills` — moduł `slash.ts` odwzorowuje efekt `reload` na operację `reloadSkills`, która przebudowuje narzędzia `Skill`, `ListSkills`, `SearchSkills`, `SuggestSkills` oraz `ProposeSkills` (z użyciem `ToolRegistry.unregister`).

## Narzędzia modelu

Moduł `catalog-tools.ts` udostępnia:

- `ListSkills` — wykaz wraz z polami `whenToUse` oraz `argumentHint`.
- `SearchSkills`, `SuggestSkills` — dopasowanie według opisu oraz pola `when_to_use`.
- `ProposeSkills` — propozycja nowych umiejętności.

## Bezpieczeństwo

- Umiejętność pochodząca z katalogu nie nadaje zaufania; pole `allowed-tools` przechodzi przez bramkę uprawnień.
- Pole `disable-model-invocation` odbiera modelowi możliwość wywołania umiejętności.
- Odkrywanie oraz nadpisania rozstrzygają widoczność umiejętności w sesji.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
