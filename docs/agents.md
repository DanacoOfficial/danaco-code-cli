<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/agents.md -->
<!-- Responsibility:   Documents agents.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Agenci (src/agents, src/tools/agents)
Odpowiedzialność: Dokument opisuje podsystem subagentów oraz agentów pracujących w tle, w tym narzędzia sterujące ich cyklem życia.
Zależności:       Moduły src/agents oraz src/tools/agents.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Agenci (src/agents, src/tools/agents)

Podsystem subagentów oraz agentów pracujących w tle osiąga parytet z referencją 2.1.323 i rozszerza ją: jedno narzędzie `Agent` obejmuje wiele osi wywołania, a rodzina `AgentStart`, `AgentResult`, `AgentSend`, `AgentStop` oraz `AgentList` pozostaje dla zgodności publicznego API. Narzędzia agenta podlegają bramce uprawnień; zawężenia narzędzi wyłącznie zawężają, a fork nie podnosi uprawnień rodzica.

## Narzędzie `Agent`

Pojedyncze wywołanie wybiera tryb oraz parametry bez wielu rund (`src/tools/agents/agent-tool.ts`).

- `prompt` — samowystarczalne zadanie (pole wymagane).
- `subagent_type` — typ albo nazwa definicji agenta (domyślnie `general-purpose`).
- `run_in_background` — wartość `true` uruchamia agenta w tle (wynik dostarcza `AgentResult`), a wartość `false` uruchamia go synchronicznie (wynik wraca do rozmowy ze statusem `completed`). Domyślny jest tryb w tle, a wartość domyślną zmienia na tryb synchroniczny ustawienie `DANACO_CODE_CLI_AGENT_SYNC_DEFAULT`.
- `fork` — uruchamia dziecko jako gałąź rozmowy rodzica bez podniesienia uprawnień (domyślnie `false`).
- `isolation` — przyjmuje wartości `stdio`, `worktree` albo `remote`.
- `cwd`, `model`, `effort` (poziom bezwzględny od `low` do `max` albo wartość `lower` lub `higher` względem rodzica), `max_turns`, `budget` (`tokens`, `costUsd`, `toolCalls`, `wallclockSeconds`) oraz `write_scope`.
- `output_schema` — schemat JSON albo struktura `{schema, strict}`; wynik synchroniczny jest parsowany i sprawdzany. Naruszenie, czyli brak JSON-a albo brak wymaganych kluczy, ustawia `isError`; egzekwowanie jest twarde, zgodnie z `workflow/output-schema.ts`.

Przebieg wywołania obejmuje: odczyt wejścia, `requirePermission`, kontrolę limitów, rozstrzygnięcie definicji, budowę specyfikacji, opcjonalną bramkę spawnu oraz launcher (tryb synchroniczny albo tło). Tryb synchroniczny śledzi agenta do stanu końcowego i zwraca `AgentCompletion { status, childKind, text, structured?, accounting, canContinueAgent, worktreePath?, error? }`.

## Definicje agentów z plików

Loader `src/agents/definition-loader.ts` odczytuje pliki `.md` z katalogów wskazanych zmienną `DANACO_CODE_CLI_AGENT_DEFINITIONS_DIRS` (domyślnie `.danaco/agents`), zawierających nagłówek YAML z polami `name`, `description`, `tools`, `disallowedTools`, `model`, `effort`, `permissionMode`, `memory`, `hooks` oraz `omitDanacoMd`, a także treść pełniącą rolę promptu roli. Funkcja `loadDefinitionRegistry(env)` (`src/agents/definitions.ts`) scala definicje z plików z definicjami wbudowanymi i rozstrzyga typ z normalizacją NFKC oraz wykryciem niejednoznaczności. Narzędzie `Agent` otrzymuje rejestr jako zależność: gdy wartość `subagent_type` pasuje do definicji, przenosi na specyfikację model, effort, narzędzia, zakazy oraz opis, a prompt definicji poprzedza zadanie. Nieznany typ zachowuje dotychczasowe zachowanie (rola równa typowi), dlatego istniejące role `researcher`, `executor`, `controller` oraz `debugger` działają bez zmian.

## Wbudowane typy Explore i Plan

Moduły `src/agents/builtins.ts` oraz `builtins-wiring.ts` dostarczają wbudowane definicje Explore (tryb tylko do odczytu) oraz Plan (tryb `plan`) z modelem dziedziczonym z zachowaniem pułapu. Definicje te wchodzą do rejestru, dlatego wartości `subagent_type: "Explore"` oraz `"Plan"` rozstrzygają się do nich; mechanizm można wyłączyć ustawieniem `DANACO_CODE_CLI_AGENT_BUILTINS_DISABLE=true`.

## Izolacja

Dostępne są tryby `stdio` (domyślny), `worktree` (osobne drzewo git, włączane również dla ról executor oraz debugger) oraz `remote` (domyślnie wyłączony ustawieniem `DANACO_CODE_CLI_AGENT_REMOTE_ENABLE=false`, który zwraca jednoznaczny powód niedostępności). Pole `write_scope` wymusza rozłączność katalogów zapisu między pracującymi agentami.

### Izolacja remote: transport, limity, kolejka, wznawianie i stan

Agent z izolacją `remote` pracuje na celu wskazanym zmiennymi `DANACO_REMOTE_*` i korzysta wyłącznie z jednej warstwy wykonania `ExecutionTransport` z `src/transport`; agenci nie mają odrębnej warstwy transportu. Przed pierwszym uruchomieniem sesja zdalna zapewnia obecność Code CLI na hoście docelowym (`ensureEngine`).

- **Limity.** Liczbę jednocześnie pracujących agentów zdalnych w sesji ogranicza `DANACO_CODE_CLI_TOOLS_AGENTS_REMOTE_RUNNING_LIMIT` (domyślnie 2; `0` wyłącza ograniczenie). Agenci lokalni nie zajmują tego limitu.
- **Kolejka.** Agent zgłoszony ponad limit trafia do kolejki w stanie `queued`, bez procesu; jej długość ogranicza `DANACO_CODE_CLI_TOOLS_AGENTS_REMOTE_QUEUE_LIMIT` (domyślnie 16; `0` wyłącza kolejkę, a zgłoszenie ponad limit jest odrzucane). Agenci startują w kolejności zgłoszeń, gdy zwolni się miejsce: po zakończeniu agenta zdalnego, przy uruchomieniu kolejnego agenta oraz podczas oczekiwania na wynik agenta z kolejki. Agenta oczekującego zatrzymuje `AgentStop` bez uruchamiania procesu. Kolejka jest utrwalona w stanie agentów sesji.
- **Wznawianie.** Utrata połączenia z celem, także w trakcie tury, jest ponawiana do `DANACO_CODE_CLI_TOOLS_AGENTS_REMOTE_RESUME_MAX` razy (domyślnie 3) co `DANACO_CODE_CLI_TOOLS_AGENTS_REMOTE_RESUME_DELAY_S` sekund. Wznowienie kontynuuje sesję Code CLI agenta (`--resume`) i ponownie przekazuje wiadomości, na które agent nie zdążył odpowiedzieć. Błędy konfiguracji celu i prowisjonowania nie są ponawiane. Polecenie `respawn` narzędzia `AgentControl` uruchamia agenta zdalnego ponownie z zachowaniem izolacji `remote`.
- **Stan.** Wpis agenta zawiera stan zdalny: etykietę celu bez danych uwierzytelniających, etap połączenia (`queued`, `connecting`, `running`, `reconnecting`, `finished`, `failed`, `stopped`), ścieżkę Code CLI na hoście docelowym, liczbę wznowień połączenia i ostatni błąd połączenia. Opis agenta przedstawia go w wierszu `remote`.

## Limity, budżet oraz księgowanie

- Limity są egzekwowane przed startem (`src/tools/agents/limits.ts`): głębokość zagnieżdżenia (`DANACO_CODE_CLI_AGENT_MAX_SPAWN_DEPTH`, przy czym agent w tle otrzymuje `DANACO_SUBAGENT=1` i nie zagnieżdża dalej), współbieżność (`DANACO_CODE_CLI_AGENT_MAX_CONCURRENT`) oraz liczba agentów na sesję (`DANACO_CODE_CLI_AGENT_MAX_PER_SESSION`, wartość `0` oznacza brak limitu). Przekroczenie zatrzymuje wykonanie, a nie zezwala w sposób cichy.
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

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
