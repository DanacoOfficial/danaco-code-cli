<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/agent-templates.md -->
<!-- Responsibility:   Documents agent-templates.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.0.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Szablony agentów

Szablon to plik `.md` w katalogu z listy `DANACO_CODE_CLI_AGENT_TEMPLATES_DIRS` (domyślnie `.danaco/templates`). Klucz szablonu staje się typem agenta w rejestrze definicji; definicja z pliku w katalogu definicji o tej samej nazwie ma pierwszeństwo. Katalog późniejszy nadpisuje szablon o tym samym kluczu.

## Format

Nagłówek YAML: `title`, `description`, `console_key` (klucz; bez niego nazwa agenta zamieniona na małe litery i łączniki), `order` (kolejność listy). Sekcje z blokami kodu:

- `## agent.md` (wymagana): nagłówek YAML z `name` (wymagane), `description`, `model` (`id` i `effort`: low, medium, high, xhigh, max), `multiagent` (`workflows` i `subagents` z `type: enabled`), `tools`, `metadata`; po nagłówku prompt (niepusty).
- `## environment.yaml`: `type` (`cloud` albo `local`), `networking` (`type`: `limited` albo `unrestricted`, `allowed_hosts`, `allow_mcp_servers`, `allow_package_managers`).
- `## session.yaml`: `budget.max_list_cost` (`currency`, `amount` > 0) oraz `initial_events` (zdarzenia `user.message`).

Model `{{<KLASA>_ID}}` albo nazwa klasy jest zamieniana na kod modelu z katalogu. Zestaw `tools` z `default_config.enabled` i `configs[]` daje listę dozwolonych albo zakazanych narzędzi (bash → Bash, read → Read, write → Write, edit → Edit, glob → Glob, grep → Grep, web_fetch → WebFetch, web_search → WebSearch, notebook_edit → NotebookEdit, todo_write → TodoWrite); bez zestawu agent dziedziczy narzędzia sesji.

## Polecenie

`danaco-code templates [list | show <klucz> | check <plik>]`. Kod wyjścia: 0 powodzenie, 1 brak szablonu albo błędy pliku, 2 błędne użycie.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
