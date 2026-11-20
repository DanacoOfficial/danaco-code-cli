<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->

# Agenci (src/agents, src/tools/agents)

Podsystem subagentów i agentów w tle doprowadzony do parytetu z referencją 2.1.323 i rozbudowany:
jedno narzędzie `Agent` obejmuje wiele osi wywołania, a rodzina `AgentStart/Result/Send/Stop/List`
pozostaje dla zgodności publicznego API. Narzędzia agenta podlegają bramce uprawnień; zawężenia
narzędzi tylko zawężają, a fork nie podnosi uprawnień rodzica.

## Narzędzie `Agent`
Jedno wywołanie wybiera tryb i parametry bez wielu rund (`src/tools/agents/agent-tool.ts`).

- `prompt` — samowystarczalne zadanie (wymagane).
- `subagent_type` — typ albo nazwa definicji agenta (domyślnie `general-purpose`).
- `run_in_background` — `true` uruchamia w tle (wynik przez `AgentResult`), `false` synchronicznie
  (wynik wraca do rozmowy ze statusem `completed`). Domyślnie tło; wartość domyślną zmienia na
  tryb synchroniczny ustawienie `DANACO_AGENT_SYNC_DEFAULT`.
- `fork` — dziecko jako gałąź rozmowy rodzica bez podniesienia uprawnień (domyślnie `false`).
- `isolation` — `stdio`, `worktree` albo `remote`.
- `cwd`, `model`, `effort` (poziom bezwzględny `low..max` albo `lower`/`higher` względem rodzica),
  `max_turns`, `budget` (`tokens`, `costUsd`, `toolCalls`, `wallclockSeconds`), `write_scope`.
- `output_schema` — schemat JSON (albo `{schema, strict}`); wynik synchroniczny jest parsowany i
  sprawdzany. Naruszenie (brak JSON-a albo brak wymaganych kluczy) ustawia `isError` — egzekwowanie
  jest twarde, zgodnie z `workflow/output-schema.ts`.

Przebieg: odczyt wejścia → `requirePermission` → kontrola limitów → rozstrzygnięcie definicji →
budowa specyfikacji → opcjonalna bramka spawnu → launcher (sync albo tło). Tryb synchroniczny śledzi
agenta do stanu końcowego i zwraca `AgentCompletion { status, childKind, text, structured?,
accounting, canContinueAgent, worktreePath?, error? }`.

## Definicje agentów z plików
Loader `src/agents/definition-loader.ts` czyta pliki `.md` z katalogów z `DANACO_AGENT_DEFINITIONS_DIRS`
(domyślnie `.danaco/agents`) z nagłówkiem YAML: `name`, `description`, `tools`, `disallowedTools`,
`model`, `effort`, `permissionMode`, `memory`, `hooks`, `omitDanacoMd` oraz treść jako prompt roli.
`loadDefinitionRegistry(env)` (`src/agents/definitions.ts`) scala je z wbudowanymi i rozstrzyga typ z
normalizacją NFKC oraz wykryciem niejednoznaczności. Narzędzie `Agent` dostaje rejestr jako
zależność: gdy `subagent_type` pasuje do definicji, przenosi na specyfikację model, effort, narzędzia,
zakazy i opis, a prompt definicji poprzedza zadanie. Nieznany typ zachowuje dotychczasowe zachowanie
(rola równa typowi), więc istniejące role `researcher/executor/controller/debugger` działają bez zmian.

## Wbudowane typy Explore i Plan
`src/agents/builtins.ts` + `builtins-wiring.ts` dostarczają wbudowane definicje Explore (tylko odczyt)
i Plan (tryb `plan`) z modelem dziedziczonym z pułapem. Wchodzą do rejestru definicji, więc
`subagent_type: "Explore"` albo `"Plan"` rozstrzyga się do nich (można wyłączyć
`DANACO_AGENT_BUILTINS_DISABLE=true`).

## Izolacja
`stdio` (domyślna), `worktree` (osobne drzewo git; włączane też dla ról executor/debugger) oraz
`remote` (wyłączona domyślnie `DANACO_AGENT_REMOTE_ENABLE=false`, zwraca jasny powód niedostępności).
`write_scope` wymusza rozłączność katalogów zapisu między pracującymi agentami.

## Limity, budżet, księgowanie
- Limity egzekwowane przed startem (`src/tools/agents/limits.ts`): głębokość zagnieżdżenia
  (`DANACO_AGENT_MAX_SPAWN_DEPTH`, agent w tle dostaje `DANACO_SUBAGENT=1` i nie zagnieża dalej),
  współbieżność (`DANACO_AGENT_MAX_CONCURRENT`), liczba na sesję (`DANACO_AGENT_MAX_PER_SESSION`, 0 =
  bez limitu). Przekroczenie zatrzymuje, nie zezwala po cichu.
- Budżet przez `Budget { tokens, costUsd, toolCalls, wallclockSeconds }`; `max_turns`, `budget_usd`.
- Effort `lower`/`higher` liczony względem efortu rodzica (`resolveEffort`).
- Księgowanie `AgentAccounting { spent, usage, toolStats }`; moduł `accounting.ts` ma pełną agregację
  (`addUsage`, `recordToolCall`, `buildAccounting`). Ograniczenie: rekord agenta w tle persystuje dziś
  tylko `totalCostUsd`, więc realny launcher zwraca koszt, a podział usage i `toolStats` pozostają
  zerowe do czasu, aż worker w tle zacznie raportować zużycie do rekordu (pełna agregacja gotowa).

## Zwrot pracy (`SubagentHandback`)
Narzędzie `SubagentHandback` (`src/tools/agents/handback.ts`) waliduje raport
`{ summary, details?, artifacts?, nextSteps? }`. W trybie synchronicznym rodzic dziś odbiera ostatni
tekst agenta; trwały kanał dostarczenia raportu do rodzica jest przewidziany jako kolejny krok.

## Demon i czasowniki
Demon i worker w tle: `src/agents/control-server.ts`, `control-socket.ts`, `daemon-protocol.ts`,
`worker-*.ts`, `roster.ts`, `job-state.ts`. Narzędzie `AgentControl` (`src/tools/agents/control.ts`,
`daemon-verbs.ts`) wystawia czasowniki `logs/attach/stop/kill/respawn/rm` wsadowo przez
`VerbRequest { verb, targets[], tailLines?, signal? }`, ograniczone do magazynu bieżącej sesji
(nieznany numer → „agent not found", bez trafienia w cudzy proces). Na poziomie demona czasownik `rm`
i backend oparty na rosterze to kolejny krok.

## Role
`src/agents/roles.ts` (RoleLibrary) i `coordinator.ts` są zaimplementowane; w ścieżce narzędzia
`Agent`/launcher używane są stałe role `researcher/executor/controller/debugger`. Tryb koordynatora
pełni dziś hook `/team`.

## Rozbudowa ponad parytet
Jedno wywołanie `Agent` wybiera tryb sync/tło, fork, izolację i schemat wyjścia (mniej rund);
`output_schema` daje maszynowo czytelny wynik; czasowniki demona działają wsadowo na liście `targets`.
