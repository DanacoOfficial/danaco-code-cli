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

### Added

- Publiczne SDK agenta `@danaco-code-cli/agent-sdk`: `query({ prompt, options })` (generator asynchroniczny z `interrupt`, `setPermissionMode`,
  `setModel`, `close`), `tool()` i `createSdkMcpServer()`; opcje `canUseTool`, `permissionPromptToolName`, `fallbackModel`, `customSystemPrompt`,
  `settingSources`, `extraArgs`, `maxBufferSize`, `executable`, `executableArgs`, `pathToExecutable`, `stderr`; obsługa żądań `can_use_tool`
  i `mcp_message` (`docs/agent-sdk.md`).
- Narzędzia projektów i wyzwalaczy zdalnych (`src/tools/projects`): `Projects` (wykaz, informacje, tworzenie, zmiana, usunięcie do kosza,
  dokumenty, wyszukiwanie, pamięć projektu, rutyny cron, ikona i kolor), `SendToProject`, `SendToProjectContext` oraz `RemoteTrigger`
  (webhooki z podpisem HMAC-SHA256, przebiegi i logi); serwer webhooków włącza `DANACO_CODE_CLI_TRIGGERS_LISTEN` (`docs/tools/project-tools.md`).
- Polecenie `/goal` ma obsługę w usłudze: cel trafia do `conversation/goal.json` sesji (ten sam zapis dla przyjętego `ProposeGoal`), a Operator dostaje turę prowadzącą pracę do osiągnięcia celu.
- `OfferChromeSetup` i `request_computer` pytają użytkownika przez port pytań sesji (`askHostRequestPorts`); bez portu pytań zwracają informację o braku obsługi.
- Polecenie `/ultraplan <zadanie>` (planowanie rozszerzone): usługa przełącza sesję w tryb planu i uruchamia turę z instrukcją trzech równoległych agentów eksploracji (architektura, pliki do zmiany, ryzyka), syntezy planu, agenta krytyki i `ExitPlanMode`; po akceptacji plan jest wykonywany i kończy się PR, po odrzuceniu ze znacznikiem `__ULTRAPLAN_TELEPORT_LOCAL__` odpowiedź jest stała (`docs/extended-plan.md`).
- Polecenie `danaco-code tokens count|diff --model <id>`: liczenie tokenów pliku i różnicy dwóch wersji (ref git albo drugi plik) punktem `count_tokens` (`docs/tokens-command.md`).
- Narzędzia testów przeglądarki (`src/browser-test/tools.ts`): instalacja przypiętego serwera przeglądarki (blokada z sumami, `--ignore-scripts`), prywatne katalogi uruchomień z porządkowaniem, kontrola praw katalogów wykonywanych, katalog podręczny poza projektem i wybór przeglądarki (`docs/browser-test-tools.md`).
- Format specyfikacji testu przeglądarki (`src/browser-test/spec.ts`): front matter, tytuł, kroki, kryteria Must i Must not, znacznik `{run}`, błędy i ostrzeżenia, wczytywanie katalogu `.danaco-test/specs` (`docs/browser-test-spec.md`).
- Konfiguracja testów przeglądarki (`src/browser-test/rc.ts`): odczyt `.danaco-testrc`, adres bazowy, dozwolone adresy i rozpoznanie hosta lokalnego (`docs/browser-test-rc.md`).
- Zapisany stan logowania testów przeglądarki (`src/browser-test/auth-state.ts`): kontrola kształtu, zawężenie do hosta lokalnego, prywatny zapis bez dowiązań, przypisanie do projektu (`docs/browser-test-auth-state.md`).
- Polecenie `danaco-code palette "#hex,..." [--mode] [--surface] [--pairs] [--ordinal]`: walidator palet wykresów (pasmo L i chroma w OKLCH, separacja protan/deutan/tritan i widzenie normalne w OKLab, kontrast WCAG, rampa porządkowa).
- Wbudowane w produkt: 15 skilli (m.in. `verify`, `run`, `design-sync`, `artifact-design`, `test-runner`, `plugin-authoring`, `Data Visualization`) i 4 szablony agentów, wczytywane po katalogach projektu i użytkownika (`docs/builtin-skills.md`).
- Kontrola wywołań narzędzi przeglądarki w testach E2E (`src/browser-test/vet.ts`): sekrety, klawisze, pliki przebiegów i dozwolone adresy (`docs/browser-test-vet.md`).
- SDK: opcja `hooks` (hooki w procesie klienta, żądanie `hook_callback`, rejestracja w `initialize`; `docs/agent-sdk.md`).
- Szablony agentów (`src/agents/templates.ts`): dokument z sekcjami agent.md, environment.yaml i session.yaml, katalogi `DANACO_CODE_CLI_AGENT_TEMPLATES_DIRS`,
  szablon jako typ agenta w rejestrze definicji i polecenie `danaco-code templates` (`docs/agent-templates.md`).
- Narzędzia projektów graficznych `DesignSync` (projekty, pliki, plan zatwierdzany raz, zapisy i usunięcia w granicach planu, zasoby podglądu, raport walidacji)
  i `ClaudeDesign` (`src/tools/design`, `docs/tools/design-tools.md`).
- Narzędzia programów wykonawczych `self_hosted_runner_*` (dziewięć: pula, programy, sekrety bez wartości, sesje, ponowny przydział, uruchomienie lokalne, stan, metryki, dziennik),
  flaga `--health-port` polecenia `runner` z serwerem `/healthz` i `/metrics` na 127.0.0.1 oraz narzędzia `Poll`, `OfferChromeSetup` i `request_computer` (`docs/tools/runner-tools.md`).
- Narzędzia artefaktów (`src/tools/artifacts`): `Artifact` (publikacja, wersje, edycje, odczyt, przypinanie, obserwacja, baza dokumentów), `ArtifactData`,
  `ArtifactComments`, `ArtifactCheck`, `AppifactRepl` (kod w osobnym procesie, protokół ramek NDJSON) i `ReadWidgetContext` (`docs/tools/artifact-tools.md`).
- Tryb autonomiczny `/loop`: znacznik `<<autonomous-loop>>` w `prompt` narzędzia ScheduleWakeup rozwija się przy wybudzeniu w preludium
  systemowe (opiekun rozpoczętej pracy: PR w toku, niedokończona implementacja, zapowiedziane zobowiązania); wariant
  `<<autonomous-loop>> persistent` planuje kolejne wybudzenia (`src/engine/autonomous-loop.ts`).
- Tryb uprawnień `bubble` w definicjach agentów (`permissionMode: bubble`) i w rangach ograniczania trybu dziecka (poniżej `default`).
- Narzędzia obszaru roboczego (`src/tools/workspace`): `TaskStop` (prace `host-N`, `sub-N`, `work-N`), `EnterWorktree` i `ExitWorktree`
  (drzewo `.danaco/worktrees/<name>`, gałąź `worktree/<name>`, ochrona niezapisanych zmian i nowych rewizji), `MemoryList`, `MemoryRead`,
  `MemoryWrite`, `MemoryForget` na pamięci automatycznej; `HostWorks.list` i `HostWorks.stop` (`docs/tools/workspace-tools.md`).
- Narzędzia rozmowy modelu (`src/tools/conversation`): `TodoWrite`, `ProposeGoal`, `WrapUp`, `EndConversation`, `SendUserMessage`,
  `SendUserFile`, `SendFile`, `PushNotification`, `ReadNotifications`, `FetchInboxMessage`, `SendFeedback` (taksonomia regresji,
  usuwanie poświadczeń), `ShowOnboardingRolePicker`, `ShareOnboardingGuide`; stan w `<katalog sesji>/conversation`, porty hosta
  `ConversationPorts`, skrzynka odbiorcza `postInbox` (`docs/tools/conversation-tools.md`).
- SDK: pętla narzędzi `client.messages.toolRunner(...)` z `defineTool`, limitem `max_iterations`, równoległym wykonaniem wywołań
  i wynikami z `is_error` dla błędów narzędzi; `countTokens` zwraca `{ input_tokens }` (`docs/sdk-tools.md`).

- Pakiet `packages/i18n`: katalogi komunikatów `en` (domyślny) i `pl`, wybór języka przez `DANACO_CODE_CLI_LANGUAGE`, ustawienie `language`, `LC_ALL`, `LC_MESSAGES` i `LANG`,
  odmiany liczby mnogiej według `Intl.PluralRules` oraz rozpoznawanie odpowiedzi tak/nie (`docs/i18n.md`).
- Polecenie `danaco-code doctor`: diagnoza instalacji (wersja, system i cel komponentów, adres interfejsu danaco-code, źródło
  poświadczenia, katalogi produktu, komponenty bieżącego systemu, konfiguracja serwerów MCP); kod wyjścia 1 przy co najmniej jednym błędzie.

### Changed

- Nazwy ustawień w `danaco.settings.json` przechodzą na wielkie litery, więc `{ "language": "pl" }` daje `DANACO_CODE_CLI_LANGUAGE=pl`.

- Repozytorium ma układ monorepo profilu `wieloskladnikowy`: Code CLI w `packages/` (`engine`, `sdk`, `config`, `crypto`, `shared`), aplikacja CLI w `apps/cli`,
  budowa w `tools/build`, testy przekrojowe w `tests/integration` i `tests/e2e`. Importy między pakietami mają postać `@danaco-code-cli/<pakiet>/<plik>`.
- Zmienne środowiska produktu mają przedrostek `DANACO_CODE_CLI_`; nazwy narzucone przez dostawcę Code CLI zachowały pierwotną postać (`docs/environment.md`).
  Dawne nazwy `DANACO_<GRUPA>_<KLUCZ>`, `DANACO_TOOLS_*` (poza wykazem dostawcy), `DANACO_VM_*` i `DANACO_TELEMETRY_*` nie są już czytane.
- Środowisko procesu czyta wyłącznie `packages/config/src/environment.ts`; wzór `.env.example` powstaje z wykazu zmiennych.
- Nagłówki i stopki plików według `tools/standard`; haki `pre-commit` (`--staged`) i `pre-push` (`--full`) uruchamiają kontrolę standardu i gitleaks.
- `SECURITY.md` opisuje bieżącą konfigurację bezpieczeństwa organizacji GitHub „Danaco — repozytoria publiczne”: Dependabot (alerty i aktualizacje
  zabezpieczeń), skanowanie sekretów z push protection i prywatne zgłaszanie podatności włączone; CodeQL i GitHub Actions wyłączone.

### Fixed

- Komunikaty sesji (wznowienie, rozwidlenie, gałąź, przewinięcie, kompakcja, błędy flag `--session-id`, `--resume`, `--continue`,
  `--no-session-persistence` i odczytu zapisanej rozmowy) pochodzą z katalogów `packages/i18n`: po angielsku domyślnie, po polsku według
  wybranego języka. Tytuły gałęzi zapisywane w plikach sesji pozostają bez zmian.
- Tryb terminala i wydruku odczytuje flagi parserem wspólnym z trybem usługi: flagi (`--add-dir`, `--allowedTools`, `--settings` i inne) nie trafiają już
  do treści wiadomości, a nieznana opcja kończy program kodem 2 z komunikatem zamiast wysyłki do modelu.
- `--permission-mode`, `--max-turns` i `--verbose` bez `-p` otwierają sesję interaktywną zamiast wysyłać do modelu pustą wiadomość.
- `/cost`, `/recap` i `/usage` w terminalu pokazują rzeczywisty koszt i liczbę tur sesji.
- `danaco-code mcp --help`, `mcp` bez podkomendy oraz `login`, `logout` i `status` z `--help` wypisują opis użycia z kodem 0.
- Komunikaty sesji terminala, opis `--help`, wykaz serwerów MCP, opis i błąd podkomendy `mcp` oraz pytania o zgodę na narzędzie, wyjście
  z trybu planu, przewinięcie i wybór sesji (terminal, sesja SSH, sesja w chmurze) pochodzą z katalogów `packages/i18n`: po angielsku
  domyślnie, po polsku przy `DANACO_CODE_CLI_LANGUAGE=pl`, ustawieniu `language` albo polskim `LANG`; podpowiedź `[y/N]` albo `[t/N]`,
  odpowiedź twierdząca „y”, w języku polskim także „t”. Opis `/reload-plugins` ma poprawną formę.

### Added

- Flagi `--dangerously-skip-permissions` (tryb `bypassPermissions`) i `--system-prompt`; `--append-system-prompt` i `--max-turns` działają także
  w sesji interaktywnej i trybie wydruku.
- Ustawienie `DANACO_CODE_CLI_ENGINE_TOOL_PROMPT`: instrukcja obsługi narzędzi jest osobną funkcją silnika, dokładaną zawsze za
  promptem systemowym; `--system-prompt` zastępuje i `--append-system-prompt` uzupełnia wyłącznie prompt systemowy silnika.
- Flagi `--mcp-config <plik|JSON>` (powtarzalna) i `--strict-mcp-config` w terminalu, trybie wydruku i trybie usługi: serwery z flagi
  mają zakres lokalny (pierwszeństwo, bez zatwierdzenia projektu); tryb ścisły pomija plik połączeń użytkownika, `.mcp.json` i serwery
  pluginów. Zmienne `DANACO_CODE_CLI_PROGRAMS_FLAG_CONFIGS` i `DANACO_CODE_CLI_PROGRAMS_STRICT_CONFIG` przenoszą flagi do sesji.
- `danaco-code --help` wymienia flagi sesji, uprawnień, katalogów, ustawień i trybu wydruku.

### Removed

- Warstwa zgodności zmiennych środowiska (`packages/config/src/compat.ts`, `withLegacyEnv`): Code CLI czyta wyłącznie nazwy
  `DANACO_CODE_CLI_*` i nazwy narzucone przez dostawcę Code CLI z przedrostkiem `DANACO_`; nazwy `ANTHROPIC_*` i `CLAUDE_*` nie są już
  czytane ani wymieniane w wykazie. Pluginy: tokeny `${CLAUDE_PLUGIN_ROOT}` i `${CLAUDE_PROJECT_DIR}` oraz katalog manifestu `.claude-plugin/`
  nie są już obsługiwane; obowiązują `${DANACO_PLUGIN_ROOT}`, `${DANACO_PROJECT_DIR}` i `.danaco-plugin/`.

- Workflowy GitHub Actions i konfiguracja Dependabot: weryfikacja jest wyłącznie lokalna.
- Literały ścieżek i nazw hosta serwera z kodu, dokumentacji i testów.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
