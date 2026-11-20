<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->

# Agenci (src/agents, src/tools/agents)

Podsystem subagentów oraz agentów pracujących w tle osiąga parytet z referencją 2.1.323 i rozszerza ją: jedno narzędzie `Agent` obejmuje wiele osi wywołania, a rodzina `AgentStart`, `AgentResult`, `AgentSend`, `AgentStop` oraz `AgentList` pozostaje dla zgodności publicznego API. Narzędzia agenta podlegają bramce uprawnień; zawężenia narzędzi wyłącznie zawężają, a fork nie podnosi uprawnień rodzica.

## Narzędzie `Agent`

Pojedyncze wywołanie wybiera tryb oraz parametry bez wielu rund (`src/tools/agents/agent-tool.ts`).

- `prompt` — samowystarczalne zadanie (pole wymagane).
- `subagent_type` — typ albo nazwa definicji agenta (domyślnie `general-purpose`).
- `run_in_background` — wartość `true` uruchamia agenta w tle (wynik dostarcza `AgentResult`), a wartość `false` uruchamia go synchronicznie (wynik wraca do rozmowy ze statusem `completed`). Domyślny jest tryb w tle, a wartość domyślną zmienia na tryb synchroniczny ustawienie `DANACO_AGENT_SYNC_DEFAULT`.
- `fork` — uruchamia dziecko jako gałąź rozmowy rodzica bez podniesienia uprawnień (domyślnie `false`).
- `isolation` — przyjmuje wartości `stdio`, `worktree` albo `remote`.
- `cwd`, `model`, `effort` (poziom bezwzględny od `low` do `max` albo wartość `lower` lub `higher` względem rodzica), `max_turns`, `budget` (`tokens`, `costUsd`, `toolCalls`, `wallclockSeconds`) oraz `write_scope`.
- `output_schema` — schemat JSON albo struktura `{schema, strict}`; wynik synchroniczny jest parsowany i sprawdzany. Naruszenie, czyli brak JSON-a albo brak wymaganych kluczy, ustawia `isError`; egzekwowanie jest twarde, zgodnie z `workflow/output-schema.ts`.

Przebieg wywołania obejmuje: odczyt wejścia, `requirePermission`, kontrolę limitów, rozstrzygnięcie definicji, budowę specyfikacji, opcjonalną bramkę spawnu oraz launcher (tryb synchroniczny albo tło). Tryb synchroniczny śledzi agenta do stanu końcowego i zwraca `AgentCompletion { status, childKind, text, structured?, accounting, canContinueAgent, worktreePath?, error? }`.

## Definicje agentów z plików

Loader `src/agents/definition-loader.ts` odczytuje pliki `.md` z katalogów wskazanych zmienną `DANACO_AGENT_DEFINITIONS_DIRS` (domyślnie `.danaco/agents`), zawierających nagłówek YAML z polami `name`, `description`, `tools`, `disallowedTools`, `model`, `effort`, `permissionMode`, `memory`, `hooks` oraz `omitDanacoMd`, a także treść pełniącą rolę promptu roli. Funkcja `loadDefinitionRegistry(env)` (`src/agents/definitions.ts`) scala definicje z plików z definicjami wbudowanymi i rozstrzyga typ z normalizacją NFKC oraz wykryciem niejednoznaczności. Narzędzie `Agent` otrzymuje rejestr jako zależność: gdy wartość `subagent_type` pasuje do definicji, przenosi na specyfikację model, effort, narzędzia, zakazy oraz opis, a prompt definicji poprzedza zadanie. Nieznany typ zachowuje dotychczasowe zachowanie (rola równa typowi), dlatego istniejące role `researcher`, `executor`, `controller` oraz `debugger` działają bez zmian.

## Wbudowane typy Explore i Plan

Moduły `src/agents/builtins.ts` oraz `builtins-wiring.ts` dostarczają wbudowane definicje Explore (tryb tylko do odczytu) oraz Plan (tryb `plan`) z modelem dziedziczonym z zachowaniem pułapu. Definicje te wchodzą do rejestru, dlatego wartości `subagent_type: "Explore"` oraz `"Plan"` rozstrzygają się do nich; mechanizm można wyłączyć ustawieniem `DANACO_AGENT_BUILTINS_DISABLE=true`.

## Izolacja

Dostępne są tryby `stdio` (domyślny), `worktree` (osobne drzewo git, włączane również dla ról executor oraz debugger) oraz `remote` (domyślnie wyłączony ustawieniem `DANACO_AGENT_REMOTE_ENABLE=false`, który zwraca jednoznaczny powód niedostępności). Pole `write_scope` wymusza rozłączność katalogów zapisu między pracującymi agentami.

## Limity, budżet oraz księgowanie

- Limity są egzekwowane przed startem (`src/tools/agents/limits.ts`): głębokość zagnieżdżenia (`DANACO_AGENT_MAX_SPAWN_DEPTH`, przy czym agent w tle otrzymuje `DANACO_SUBAGENT=1` i nie zagnieżdża dalej), współbieżność (`DANACO_AGENT_MAX_CONCURRENT`) oraz liczba agentów na sesję (`DANACO_AGENT_MAX_PER_SESSION`, wartość `0` oznacza brak limitu). Przekroczenie zatrzymuje wykonanie, a nie zezwala w sposób cichy.
- Budżet określa struktura `Budget { tokens, costUsd, toolCalls, wallclockSeconds }` wraz z polami `max_turns` oraz `budget_usd`.
- Poziomy effort `lower` oraz `higher` są liczone względem efortu rodzica (`resolveEffort`).
- Księgowanie prowadzi `AgentAccounting { spent, usage, toolStats }`, a moduł `accounting.ts` realizuje pełną agregację (`addUsage`, `recordToolCall`, `buildAccounting`). Obecne ograniczenie polega na tym, że rekord agenta w tle utrwala wyłącznie `totalCostUsd`, dlatego rzeczywisty launcher zwraca koszt, a podział `usage` oraz `toolStats` pozostają zerowe, dopóki worker w tle nie zacznie raportować zużycia do rekordu. Pełna agregacja jest gotowa.

## Zwrot pracy (`SubagentHandback`)

Narzędzie `SubagentHandback` (`src/tools/agents/handback.ts`) waliduje raport `{ summary, details?, artifacts?, nextSteps? }`. W trybie synchronicznym rodzic odbiera obecnie ostatni tekst agenta, a trwały kanał dostarczenia raportu do rodzica stanowi zakres kolejnego etapu.

## Demon i czasowniki

Demon oraz worker w tle obejmują moduły `src/agents/control-server.ts`, `control-socket.ts`, `daemon-protocol.ts`, `worker-*.ts`, `roster.ts` oraz `job-state.ts`. Narzędzie `AgentControl` (`src/tools/agents/control.ts`, `daemon-verbs.ts`) udostępnia czasowniki `logs`, `attach`, `stop`, `kill`, `respawn` oraz `rm` wsadowo przez `VerbRequest { verb, targets[], tailLines?, signal? }`, z ograniczeniem do magazynu bieżącej sesji (nieznany numer zwraca „agent not found” i nie trafia w cudzy proces). Na poziomie demona czasownik `rm` oraz backend oparty na rosterze stanowią zakres kolejnego etapu.

## Role

Moduły `src/agents/roles.ts` (`RoleLibrary`) oraz `coordinator.ts` są zaimplementowane; w ścieżce narzędzia `Agent` oraz launchera stosowane są stałe role `researcher`, `executor`, `controller` oraz `debugger`. Tryb koordynatora pełni obecnie hook `/team`.

## Rozbudowa ponad parytet

Pojedyncze wywołanie `Agent` wybiera tryb synchroniczny albo tło, fork, izolację oraz schemat wyjścia, co ogranicza liczbę rund; pole `output_schema` daje wynik czytelny maszynowo, a czasowniki demona działają wsadowo na liście `targets`.
