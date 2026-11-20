<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Skille (src/skills)

Skill to plik `SKILL.md` z nagłówkiem frontmatter i treścią instrukcji. Narzędzie `Skill` podstawia
`$ARGUMENTS` oraz token katalogu skilla i udostępnia treść modelowi. Skill z katalogu to treść
zewnętrzna: jego `allowed-tools` przechodzą przez bramkę uprawnień, nie omijają jej.

Katalog kodu: `src/skills`.

## Odkrywanie katalogów

`discovery.ts` (`discoverSkillDirectories`) zbiera katalogi w kolejności pierwszy-wygrywa:

1. Katalog projektu `<cwd>/.danaco/skills` (nazwa z `DANACO_SKILLS_PROJECT_DIR_NAME`).
2. Katalog użytkownika `DANACO_SKILLS_USER_DIR` (domyślnie `~/.danaco/skills`).
3. Lista `DANACO_SKILLS_DIRS`.
4. Katalogi skilli z pluginów (przez interfejs podsystemu pluginów).

Przy powtórzonej nazwie zachowywane jest **pierwsze** wystąpienie (`loader.ts`), więc skill projektu
przesłania skill użytkownika. Zasada jest celowa i udokumentowana tutaj.

## Format i parser frontmatter

`frontmatter.ts` to pełny parser: bloki `>`/`|`, listy `[...]` i wieloliniowe, mapy, cytowania.
`metadata.ts` rozpoznaje pola nagłówka:

- `name`, `description` — nazwa i opis.
- `allowed-tools` — lista narzędzi do nadania uprawnień.
- `model` — preferowany model.
- `when_to_use` — wskazówka doboru (używana przez `SearchSkills` / `SuggestSkills`).
- `user-invocable` — czy użytkownik może wywołać skill.
- `disable-model-invocation` — blokada wywołania przez model.
- `argument-hint` — podpowiedź argumentów.
- `version`, `license`, `compatibility`, `metadata`, `paths`.

Zepsuty frontmatter (blok między `---` nie parsuje się) powoduje odrzucenie wszystkich pól: nazwa
spada do nazwy katalogu, opis do pierwszej linii treści.

## Narzędzie Skill

`tool.ts` buduje `skillText`: podstawia `$ARGUMENTS` oraz `${DANACO_SKILL_DIR}` (katalog skilla) obok
nagłówka „Base directory”. `disable-model-invocation` blokuje wywołanie przez model (czytelny
komunikat). `user-invocable` filtruje listę skilli widoczną dla modelu.

## Nadawanie uprawnień z allowed-tools

`granting.ts` (`grantsForSkill`, `isToolAllowedByGrants`) tłumaczy `allowed-tools` na zakresowe
zezwolenia, które ma nadawać bramka uprawnień przy uruchomieniu skilla (nie omijając bramki).

Status `partial`: dane grantów i pole `allowedTools` narzędzia `Skill` są wyliczane, lecz realne
nadanie przez bramkę nie jest wpięte, bo sektor uprawnień jest poza tym worktree. Luka funkcjonalna,
nie przełamanie bramki.

## Nadpisania w ustawieniach

`overrides.ts` obsługuje mapę `skillOverrides` (name → `on` | `name-only` | `user-invocable-only` |
`off`) oraz skrót `DANACO_SKILLS_DISABLED` dla samego „off”. Wyłączony skill daje czytelny komunikat.

Status `partial`: Code CLI używa obecnie skrótu `DANACO_SKILLS_DISABLED`; pełna mapa name → tryb z
ustawień wymaga akcesora w `settings` i jest odroczona.

## Diagnostyka i przeładowanie

- `doctor.ts` (`runSkillDoctor`, `isFrontmatterBroken`) — `/skill-doctor` wykrywa zepsuty frontmatter.
- `reload-skills` — `slash.ts` mapuje efekt `reload` na `reloadSkills`; przebudowa narzędzi `Skill`,
  `ListSkills`, `SearchSkills`, `SuggestSkills`, `ProposeSkills` (z `ToolRegistry.unregister`).

## Narzędzia modelu

`catalog-tools.ts`:

- `ListSkills` — wykaz z `whenToUse` i `argumentHint`.
- `SearchSkills`, `SuggestSkills` — dopasowanie po opisie i `when_to_use`.
- `ProposeSkills` — propozycja nowych skilli.

## Bezpieczeństwo

- Skill z katalogu nie nadaje zaufania; `allowed-tools` przechodzą przez bramkę uprawnień.
- `disable-model-invocation` odbiera modelowi możliwość wywołania skilla.
- Odkrywanie i nadpisania rozstrzygają widoczność skilla w sesji.
