<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/functional-parity.md -->
<!-- Responsibility:   Wykaz funkcji wymaganych dla zgodności Code CLI SDK/CLI z funkcjami agentowego środowiska programistycznego tej klasy, ze stanem każdej funkcji w kodzie i miejscem w kodzie. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Wykaz zgodności funkcji Code CLI
Odpowiedzialność: Dokument wymienia funkcje widoczne dla użytkownika, których wymaga zgodność Code CLI z funkcjami agentowego środowiska programistycznego tej klasy: podkomendy i flagi wiersza poleceń, polecenia ukośnikowe, narzędzia, hooki, interfejs terminalowy, ustawienia i rozszerzenia. Przy każdej funkcji podaje stan w kodzie, miejsce w kodzie i pracę wymaganą do pełnej zgodności.
Zależności:       Moduły apps/cli/src, packages/engine/src/service/cli-args.ts, packages/engine/src/commands, packages/engine/src/hooks, packages/engine/src/tools.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Wykaz zgodności funkcji Code CLI

Wykaz określa funkcje, które Code CLI SDK/CLI ma udostępniać użytkownikowi. Źródłem wykazu jest publicznie opisane
zachowanie agentowych środowisk programistycznych tej klasy oraz dokumentacja w `docs/`. Implementacja każdej funkcji
jest własnym kodem Danaco.

## 1. Oznaczenia stanu

| Stan | Znaczenie |
|---|---|
| jest | funkcja działa i ma testy |
| częściowo | funkcja istnieje, ale nie obejmuje całego zachowania albo nie działa we wszystkich trybach (terminal, wydruk, usługa) |
| brak | funkcji nie ma w kodzie |
| do sprawdzenia | kod istnieje, a działania nie potwierdzono próbą całościową |

## 2. Podkomendy wiersza poleceń

| Funkcja | Stan | Miejsce | Wymagana praca |
|---|---|---|---|
| `login`, `logout`, `status` | jest | `packages/engine/src/auth/login-command.ts` | brak |
| `setup-token` | jest | `packages/engine/src/auth/setup-token-command.ts` | brak |
| `mcp add`, `add-json`, `remove`, `list`, `get`, `reset-project-choices`, `serve`, `login`, `logout` | jest | `packages/engine/src/programs/cli.ts` | komunikaty podkomend po polsku |
| `config get`, `set`, `list`, `add`, `remove` | brak | brak | podkomenda zarządzania ustawieniami użytkownika i projektu |
| `update` | częściowo | polecenie `/update`, `packages/engine/src/update` | podkomenda wiersza poleceń nad tym samym modułem |
| `doctor` | brak | brak | diagnoza instalacji: wersja, komponenty, poświadczenie, adres interfejsu, ustawienia, serwery MCP |
| `install` | brak | brak | instalacja pliku wykonywalnego w katalogu użytkownika i wpis do `PATH` |
| `plugin install`, `uninstall`, `enable`, `disable`, `list`, `marketplace`, `validate` | częściowo | narzędzia `InstallPlugin`, `ListPlugins`, `SearchPlugins`, `PublishPlugin` | podkomenda wiersza poleceń nad modułem `packages/engine/src/plugins` |
| `agents` | częściowo | polecenie `/agents` | podkomenda wiersza poleceń z wykazem i tworzeniem definicji agentów |

## 3. Flagi wiersza poleceń

| Flaga | Stan | Wymagana praca |
|---|---|---|
| `-p`, `--print`, `--output-format`, `--input-format`, `--include-partial-messages`, `--replay-user-messages` | jest | brak |
| `-c`, `--continue`, `-r`, `--resume`, `--fork-session`, `--session-id`, `--no-session-persistence` | jest | brak |
| `--model` | jest | brak |
| `--permission-mode`, `--dangerously-skip-permissions` | jest po scaleniu gałęzi `fix/cli-arguments` | brak |
| `--allowedTools`, `--disallowedTools`, `--add-dir`, `--settings` | jest po scaleniu gałęzi `fix/cli-arguments`; wcześniej flagi trafiały także do treści wiadomości | brak |
| `--system-prompt`, `--max-turns` | jest po scaleniu gałęzi `fix/cli-arguments` | brak |
| `--append-system-prompt` | częściowo | flaga jest odczytywana, a działa wyłącznie żądanie protokołu usługi; wymagane dołączenie tekstu do promptu w trybie terminala i wydruku |
| `--mcp-config`, `--strict-mcp-config` | brak | flagi są odczytywane i pomijane; wymagane wczytanie konfiguracji serwerów z pliku albo JSON i tryb wyłącznie tej konfiguracji |
| `--agents` (definicje agentów w JSON), `--agent` | brak | `--agent` jest pomijana, `--agents` nieobsługiwana |
| `--fallback-model`, `--effort`, `--max-budget-usd`, `--permission-prompt-tool`, `--setting-sources` | brak | flagi są odczytywane i pomijane bez skutku |
| `--debug`, `--ide` | brak | dziennik diagnostyczny sesji; połączenie z rozszerzeniem edytora |

## 4. Polecenia ukośnikowe

| Polecenia | Stan |
|---|---|
| `/add-dir`, `/agents`, `/clear`, `/compact`, `/config`, `/context`, `/cost`, `/exit`, `/export`, `/help`, `/hooks`, `/init`, `/login`, `/mcp`, `/memory`, `/model`, `/output-style`, `/permissions`, `/plan`, `/resume`, `/rewind`, `/status`, `/statusline`, `/theme`, `/usage`, `/keybindings`, `/effort`, `/fast`, `/update`, `/version` | jest albo do sprawdzenia; każde wymaga próby całościowej w terminalu |
| `/logout` | brak w sesji interaktywnej (dostępna podkomenda `logout`) |
| `/doctor`, `/bug`, `/release-notes`, `/privacy-settings`, `/terminal-setup`, `/vim`, `/ide`, `/review`, `/security-review`, `/pr-comments`, `/install-github-app`, `/todos`, `/bashes`, `/sandbox`, `/plugin` | brak |
| polecenia własne z plików Markdown projektu i użytkownika, z argumentami | do sprawdzenia |

## 5. Narzędzia

| Narzędzie | Stan | Odpowiednik w Code CLI |
|---|---|---|
| powłoka bash i PowerShell, praca w tle, odczyt wyjścia i zatrzymanie zadania | jest | `Bash`, `PowerShell`, `Monitor`, `Work` |
| odczyt, zapis i edycja plików, notatniki Jupyter | jest | `Read`, `Write`, `Edit`, `NotebookEdit` |
| wiele zmian w jednym pliku w jednym wywołaniu | do sprawdzenia | `Edit` |
| wyszukiwanie plików i treści | jest | `SearchFile`, `SearchContent`, `SearchCode` |
| pobieranie stron i wyszukiwanie w sieci | jest | `Fetch`, `SearchWeb` |
| podagenci, zespoły agentów | jest | `Agent`, `AgentStart` i pokrewne, `TeamCreate` |
| lista zadań sesji | jest | `TaskCreate`, `TaskGet`, `TaskList`, `TaskUpdate` |
| tryb planu | jest | `EnterPlanMode`, `ExitPlanMode` |
| pytanie użytkownika z wyborem | jest | `AskUserQuestion` |
| umiejętności, zasoby MCP, LSP | jest | `Skill`, `ListMcpResources`, `ReadMcpResource`, `Lsp` |
| izolowane drzewo robocze git dla zadania | brak | narzędzia wejścia do drzewa roboczego i wyjścia z niego |
| wywołanie polecenia ukośnikowego przez model | brak | narzędzie wywołujące polecenie z rejestru poleceń |

## 6. Hooki

`packages/engine/src/hooks/events.ts` definiuje 20 zdarzeń: `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PostToolBatch`,
`UserPromptSubmit`, `SessionStart`, `SessionEnd`, `Stop`, `SubagentStop`, `SubagentStart`, `StopFailure`, `PermissionRequest`,
`PreCompact`, `PostCompact`, `Notification`, `InstructionsLoaded`, `CwdChanged`, `FileChanged`, `DirectoryAdded`, `MessageDisplay`.
Stan: do sprawdzenia. Wymagana praca: dla każdego zdarzenia test całościowy, który potwierdza wywołanie hooka z pliku
ustawień w trybie terminala, wydruku i usługi, przekazanie danych wejściowych w JSON oraz skutek kodu wyjścia i odpowiedzi
hooka (zatrzymanie, odmowa, kontekst dodatkowy).

## 7. Interfejs terminalowy

Interfejs terminalowy opiera się dziś na `node:readline` (`apps/cli/src/cli.ts`, `apps/cli/src/terminal/terminal-prompt.ts`):
jeden wiersz wejścia, tekst odpowiedzi i jednowierszowe opisy wywołań narzędzi.

| Funkcja | Stan |
|---|---|
| pełnoekranowy układ: pole wejścia, historia rozmowy, pasek stanu, wskaźnik pracy | brak |
| okno zatwierdzania działań z wyborem: raz, zawsze w tej sesji, odmowa | częściowo (pytanie tak/nie w wierszu) |
| wyświetlanie zmian w plikach jako różnic z kolorami | brak |
| wejście wielowierszowe | brak |
| wskazywanie plików przez `@` z podpowiedziami | brak |
| tryb poleceń powłoki po `!` | brak |
| zapis do pamięci projektu po `#` | brak |
| zmiana trybu uprawnień skrótem klawiszowym | brak |
| podwójny Escape: cofnięcie do wcześniejszej wiadomości | brak |
| przeszukiwanie historii poleceń | brak |
| tryb vim w polu wejścia | brak |
| wklejanie obrazów | brak |
| podpowiedzi poleceń ukośnikowych | brak |
| pasek stanu z poleceniem użytkownika | częściowo (ustawienie istnieje, rysowania brak) |

## 8. Ustawienia, uprawnienia i pamięć

| Funkcja | Stan |
|---|---|
| hierarchia ustawień: zarządzane, użytkownika, projektu, lokalne projektu | do sprawdzenia |
| reguły uprawnień `allow`, `ask`, `deny` z wzorcami narzędzi i ścieżek | jest |
| pamięć projektu z plików instrukcji, hierarchia katalogów, importy plików | do sprawdzenia |
| style odpowiedzi | jest |
| izolacja wykonania poleceń powłoki (piaskownica systemu) | brak |

## 9. Rozszerzenia i integracje

| Funkcja | Stan |
|---|---|
| serwery MCP: stdio, HTTP, SSE, OAuth | jest |
| wtyczki i katalogi wtyczek | częściowo (narzędzia modelu, brak podkomendy) |
| umiejętności | jest |
| definicje podagentów z plików Markdown | do sprawdzenia |
| rozszerzenia edytorów VS Code i JetBrains | brak |
| SDK programistyczne dla TypeScript i Pythona nad trybem usługi | częściowo (protokół `stream-json`, brak opublikowanych pakietów SDK) |

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
