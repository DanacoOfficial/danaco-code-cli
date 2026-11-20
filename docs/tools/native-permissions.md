<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!--
Dokument:         Uprawnienia, hooki i strażnice narzędzi natywnych w Danaco Code CLI
Odpowiedzialność: Dokument opisuje połączenie narzędzi natywnych z sektorem uprawnień, hookami i strażnicą ścieżek oraz etapy oceny wywołania.
Zależności:       Moduły src/tools/native, src/permissions oraz src/hooks.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Uprawnienia, hooki i strażnice narzędzi natywnych w Danaco Code CLI

Dokument opisuje połączenie narzędzi natywnych (`src/tools/native`) z sektorem uprawnień (`src/permissions`), hookami (`src/hooks`) i strażnicą ścieżek. Ścieżki bez przedrostka odnoszą się do katalogu głównego repozytorium. Zasady sektora uprawnień (tryby, reguły, zakres katalogów, klasyfikator) pozostają bez zmian; połączenie dostarcza bramce właściwie opisane żądania i odbiera jej decyzje.

## 1. Etapy oceny wywołania

| Etap | Miejsce | Żądanie | Skutek decyzji |
|---|---|---|---|
| Przed przyjęciem przez wykonawcę | `src/tools/registry.ts`, `runBuiltinTool` → `needsGateBeforeRun` (`src/tools/permission-adapter.ts`) → `context.permission` | nazwa narzędzia, wejście modelu, skutek uboczny **polecenia** z definicji natywnej (`nativeCallFacts`) | `deny`: błąd `permission` od razu, zadanie `work-N` nie powstaje; `allow`: `Executor.submit`; `ask`: patrz niżej |
| Prośba zadania w tle | opcja `permission` funkcji `createNative` z `src/tools/bindings/permissions.ts` (`workPermission`) | prośba samego narzędzia (`context.permission` rdzenia) z celem `target` | `deny` albo brak zgody: zdarzenie `result` z błędem; `ask`: pytanie do Operatora, pętla agenta nie czeka |
| Poza etapami | każde inne wywołanie funkcji zgody z nazwą narzędzia natywnego (potwierdzenie żądane przez hook, narzędzie Code CLI o tej samej nazwie) | bez zmian | ocena bramki bez odkładania pytania |

Pytanie (`ask`) przed przyjęciem:

- wywołanie z wykazu `ASKS_IN_WORK` (`src/permissions/native-calls.ts`) o skutku innym niż `read` dostaje `allow` z polem `deferred: true`: narzędzie samo poprosi o zgodę jako zadanie w tle, model ma już potwierdzenie `work-N`, a wynik przychodzi zdarzeniem;
- pozostałe wywołania przekazują pytanie funkcji zgody hosta (pytanie w terminalu, żądanie `can_use_tool` w trybie usługi); host bez możliwości pytania zwraca błąd `operator confirmation required`.

Wykaz `ASKS_IN_WORK`: `Bash`, `PowerShell`, `ProgramsRun`, `Fetch`, `SearchWeb`, `AgentStart`, `AgentSend`, `AgentStop`, `Write` (każde wywołanie), `Edit` (`edit`, `apply`), `NotebookEdit` (`replace`, `insert`, `delete`, `move`, `copy`, `clear_outputs`, `normalize`, `ops`, `apply`), `Delete` (`apply`, `restore`). Wpis wymaga sprawdzenia w kodzie narzędzia, że prośba poprzedza skutek uboczny.

Etap przed przyjęciem rozpoznaje znacznik ustawiany przez `needsGateBeforeRun` i ważny do końca bieżącego kroku pętli zdarzeń; etap zadania w tle rozpoznaje zakres `AsyncLocalStorage` z `src/permissions/consent.ts`. Utrata znacznika daje ocenę bez odkładania pytania.

## 2. Odmowy niezależne od trybu i reguł

Funkcja `nativeRefusal` działa na każdym etapie, także gdy host odpowiada `allow`:

| Warunek | Powód |
|---|---|
| cel prośby zaczyna się od `operator:` | `operator control requires the operator role granted by Code CLI` |
| wejście prośby ma `outside_scope: true` (zapis poza `DANACO_TOOLS_FILES_WRITE_SCOPE`) | `the write lies outside the write roots of the operator` |
| pole `command` wejścia albo cel prośby uruchamia `prompt-query/cli.ts` lub `sub-assist/cli.ts` (`rejectOperatorConsole` rdzenia) | komunikat rdzenia „Polecenie konsolowe Operatora …” |
| zmienna `DANACO_WRITE_SCOPE` (lista JSON albo ścieżki rozdzielone dwukropkiem) i prośba zapisu z polem `paths` poza zakresem i poza katalogiem sesji | `the write lies outside the write scope of the agent` |

## 3. Stan oczekiwania na zgodę

`ConsentLedger` (`src/permissions/consent.ts`) prowadzi prośby zadań w tle jednej sesji. Wpis: `id` (`consent-N`), `tool`, `sideEffects`, `target`, `state` (`evaluating`, `awaiting`, `allowed`, `denied`), `reason`. Gdy bramka zwróci pytanie, wpis przechodzi w `awaiting`, a połączenie wysyła widok o źródle `permissions` z tekstem `consent-N czeka na zgodę Operatora — Narzędzie [skutek]: cel`; po odpowiedzi wysyła `consent-N zgoda — …` albo `consent-N odmowa — …`. `pendingConsents(katalogSesji)` z `src/tools/bindings/permissions.ts` zwraca wpisy w stanie `awaiting`.

## 4. Rola Operatora

Jeden mechanizm atestacji w `src/operator/signals.ts`, używany przez host Operatora (`src/operator/host.ts`) i sesję Operatora (`src/operator/session.ts`):

| Funkcja | Działanie |
|---|---|
| `attestOperatorChannel(kanał)` | wydaje poświadczenie kanału (`terminal`, `service-control`); wywołuje ją wyłącznie host wejścia Operatora, poświadczenie nie opuszcza hosta |
| `isAttested(wartość)` | prawda tylko dla obiektu wydanego przez `attestOperatorChannel`; kopia, obiekt z JSON i obiekt o tych samych polach nie są poświadczeniem |
| `requireAttested(wartość)` | błąd `OPERATOR_REQUIRED` bez ważnego poświadczenia |
| `OperatorSession.call(poświadczenie, narzędzie, wejście)` | `native.operator` (rola Operatora jako trzeci argument `Executor.submit`) wyłącznie dla narzędzi z wykazu `OPERATOR_TOOLS` |

Wywołanie modelu przechodzi przez `native.submit` bez opcji, więc pola wejścia (`role`, `operator`) nie nadają roli: narzędzie Operatora kończy się `ERR operator_required`.

## 5. Ścieżki chronione

`createProtectedPaths({ env, cwd })` (`src/permissions/protected-paths.ts`) składa jedną listę: reguły wbudowane strażnicy rdzenia (`.ssh`, `.gnupg`, `.sekrety`, `.aws`, `.env`, `.env.*` poza szablonami, `*.env`, `.netrc`, `.pgpass`, klucze `id_*`, `/root`, `/etc/danaco/secrets`, `/etc/shadow*`, `/etc/gshadow*`) oraz reguły sekretów hooków Code CLI (`secretPath` z `src/hooks/danaco/guards/secrets-guard.ts`: pliki kluczy `.pem`, `.key`, `.p12`, `.pfx`, `.jks`, `.keystore`, katalogi `sekrety` i `secrets`, pliki o nazwie z członem `haslo`, `token`, `secret`, `credential`, `password`, poświadczenia narzędzi). Lista trafia do rdzenia opcją `secrets` funkcji `createNative`, więc obowiązuje każde narzędzie plików i terminal. Obszary stanu w katalogu sesji (kolejka promptów, stan asystentów i rejestr ustaleń, wyniki wywołań Operatora, magazyn warstwy safety, przestrzeń robocza, punkty kontrolne) dopisuje `createNative` do `DANACO_TOOLS_FILES_PATHS_PROTECTED`; zapis i usuwanie we wnętrzu `.git` odrzuca strażnica rdzenia. Werdykt ścieżki jest zapamiętywany do 4096 wpisów na sesję.

## 6. Podgląd decyzji i dziennik

- Opcja `permissionPreview` (interfejs `permissions` narzędzia `SessionPolicy`): `previewFromGate` ocenia żądanie bramką bez pytania Operatora, bez hooka zgody i ze skutkiem polecenia. Kontekstem jest kontekst bramki z ostatniej prośby zadania w tle, a przed pierwszą prośbą kontekst zbudowany z konfiguracji (`gateContextFromConfig`).
- Rozstrzygnięcie każdej prośby zadania w tle trafia do dziennika audytu narzędzi natywnych `$DANACO_SESSION/native/audit.jsonl` jako zdarzenie `permission` z polami `tool`, `effects`, `decision`, `reason`, `target` (do 200 znaków, po maskowaniu). Code CLI nie prowadzi drugiego dziennika decyzji.

## 7. Hooki

- `PreToolUse`, `PostToolUse` i `PostToolUseFailure` z `wrapExecute` (`src/hooks/engine-hooks.ts`) dostają nazwę natywną narzędzia w polu `tool_name`; `PostToolUse` widzi potwierdzenie `work-N`.
- `delivered({ workId, tool, text, isError, input? }, signal)` uruchamia `PostToolUse` albo `PostToolUseFailure` dla wyniku zadania w tle (`tool_use_id` i `work_id` równe `work-N`) i zwraca teksty do dołączenia do kontekstu.
- Wzorce narzędzi katalogu hooków Danaco (`src/hooks/danaco/catalog.ts`) pozostają przepisane z konfiguracji serwera; `matcherCovers` (`src/hooks/danaco/adapter.ts`) stosuje wzorzec także do nazwy, pod którą narzędzie natywne występuje na serwerze MCP Danaco.

## 8. Tabela zmian nazw

`src/permissions/native-names.ts`; `nativeToolName(nazwa)`, `formerToolNames(nazwaNatywna)`, `nativeProgramName(nazwa)`, `renameInput(narzędzie, wejście)`.

| Element MCP | Postać natywna |
|---|---|
| narzędzie `Jobs`, `mcp__Danaco__Jobs` | `Work` |
| narzędzie `mcp__Danaco__<Nazwa>` | `<Nazwa>` |
| program `shell` | `terminal` |
| parametr `job_id` (`Work`, `Monitor`) | `work_id` |
| parametr `since` (`Work`) | `cursor` |
| parametr `shell` (`Bash`, `PowerShell`) | `session_name` |
| parametr `keep_job` (`ProgramsRun`) | `keep_work` |
| parametr `job` (narzędzia `Vm*`) | `vm_session` |
| polecenie `shells` (`Work`) | `sessions` |
| polecenie `wait_any`; parametry `wait_s`, `wait_for`, `until`, `save_to` (`Work`); `wait_s` (`Monitor`, `AgentResult`, `Vm*`); `background`, `run_in_background`, `save_to` (`Bash`, `PowerShell`); `save_to` (`Read`, `SearchFile`, `SearchContent`) | usunięte |

Reguła uprawnień zapisana pod nazwą `Jobs` obowiązuje narzędzie `Work` (wpis `Jobs=Work` w `DANACO_PERMISSION_TOOL_ALIASES`). Mapa pól ścieżek `DANACO_PERMISSION_TOOL_PATHS` obejmuje dodatkowo pole `paths` narzędzi `Write`, `Edit`, `NotebookEdit` (postać prośby zadania w tle) oraz narzędzia `Delete`, `PowerShell`, `MediaRead`, `GitStage`, `GitCheckpoint`, `GitReview`.

## 9. Ograniczenia

- Pytanie o wywołanie spoza wykazu `ASKS_IN_WORK` wstrzymuje wywołanie do odpowiedzi Operatora; narzędzie, które potem samo prosi o zgodę, pyta drugi raz.
- Decyzje etapu przed przyjęciem nie trafiają do dziennika audytu: żądanie nie niesie katalogu sesji.
- Interfejs `hooks` narzędzia `SessionPolicy` nie jest podłączony: handlery hooków nie mają trybu podglądu bez skutków.
- Programy hooków Danaco przeniesione z serwera rozpoznają wewnątrz nazwy `mcp__Danaco__…` i parametry MCP; ich zachowanie dla nazw natywnych poza dopasowaniem wzorca nie zostało sprawdzone.

## 10. Testy

| Plik | Zakres |
|---|---|
| `tests/permissions/native-gate.test.ts` | decyzje dla skutków `read`, `write`, `exec`, `network`; pytanie w tle i stan oczekiwania; rola Operatora; ścieżki chronione dla `Write`, `Edit`, `NotebookEdit`, `Delete`, `Bash`, `PowerShell`; konsola Operatora; zakres zapisu; dziennik audytu; podgląd `SessionPolicy` |
| `tests/permissions/native-names.test.ts` | tabela zmian nazw, fakty wywołania, rejestr próśb, lista ścieżek chronionych |
| `tests/tools/permission-adapter.test.ts` | etapy oceny, odkładanie pytania, odmowy stałe, podgląd |
| `tests/hooks/adapter.test.ts`, `tests/hooks/engine-hooks.test.ts` | wzorce hooków dla nazw natywnych, zdarzenia hooków dla narzędzi natywnych i wyniku z tła |

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->
