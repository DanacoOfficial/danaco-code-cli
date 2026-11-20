<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->

# Zespół i komunikacja (src/tools/agents, src/tools/tasks)

Warstwa komunikacji agent↔agent, zespołu i kolejki zadań. Wiadomość nie podnosi uprawnień adresata,
a nazwy zarezerwowane `main`, `team-lead`, `user`, `system` są chronione przed podszyciem.

## Narzędzie `SendMessage`
`src/tools/agents/send-message.ts` wysyła wiadomość w każdym kierunku z kontrolą adresu i broadcastem.

- Adres `to`: numer agenta, nazwa agenta, `main` (sesja główna), `team-lead` (lider), albo adres
  sesji zdalnej (`session_...`, `cse_...`). `user` i `system` nie odbierają wiadomości.
- Kierunek (`MessageDirection`) wynika z nadawcy i adresata: `agent-to-main`, `agent-to-lead`,
  `agent-to-agent`, `main-to-agent` itd. Nadawca będący agentem nie może podać nazwy zarezerwowanej
  (`assertNoImpersonation`).
- Broadcast: jedno wywołanie do wielu adresatów (limit `DANACO_TEAM_BROADCAST_MAX`).
- Adres sesji zdalnej wymaga `DANACO_TEAM_REMOTE_SESSION=true` oraz uprawnienia sieciowego.

Dostarczenie: adresat numeryczny trafia do skrzynki agenta (`store.appendMessage`), którą czyta runner
agenta w tle; `main`, nazwa i sesja zapisują kopertę `InboxMessage` do plików `inbox` w katalogu sesji.
Ograniczenie: poller skrzynki dla `main`/nazwanych/sesji (`src/agents/inbox.ts`, `MailboxPort`) oraz
protokół wzajemnego zamknięcia nie są jeszcze wpięte w pętlę odbioru — kierunek główny→agent działa
end-to-end, pozostałe kierunki dziś składują wiadomość bez konsumenta.

## Zespół: `TeamCreate`, `TeamTeardown`, `TeamStatus`
`src/tools/agents/team-tools.ts` działa na jednym pliku `zespol.json` (ten sam, który pisze hook
`/team` w `src/hooks/danaco/work-mode/team.ts`).

- `TeamCreate` — zakłada zespół (`TeamState { version, name, members, budgetUsd, createdAt }`); odmawia,
  gdy zespół jest już aktywny.
- `TeamStatus` — zwraca bieżący stan zespołu.
- `TeamTeardown` — oznacza dokument jako zatrzymany/zaparkowany (`park_until`,
  `DANACO_TEAM_TEARDOWN_PARK_MS`). Ograniczenie: teardown nie zatrzymuje dziś uruchomionych
  agentów-członków (brak powiązania zespół→agent); dopięcie `tasks/agent-link.ts` jest kolejnym krokiem,
  by uniknąć osierocenia procesów.

## Adresacja
`src/agents/addressing.ts` (`resolveAddress`, `resolveSessionAddress`) rozróżnia sesję lokalną i zdalną
(`session_`/`cse_`). `SendMessage` korzysta z rozpoznania sesji i bramkuje adres zdalny uprawnieniem.

## Zadania i powiązanie z agentami
`src/tools/tasks/*` to kolejka zadań z zależnościami: `TaskCreate`, `TaskGet`, `TaskList`,
`TaskUpdate`, `TaskStop` (`src/tools/tasks/stop.ts`, status `cancelled` z powodem, wsadowo przez `ids`),
graf zależności (`graph.ts`, `addBlocks`/`addBlockedBy`). Powiązanie zadań z agentami i zespołem
(`tasks/agent-link.ts`, `schedule-link.ts`) jest zaimplementowane modułowo, lecz nie wpięte w
`mutations.ts`; emisja zdarzeń `TeammateIdle`/`TaskCompleted` (`src/agents/team-events.ts`) jest
przygotowana bez źródła emisji.

## Zdarzenia i protokół
Typy `TeamEvent { kind: TeammateIdle | TaskCompleted }` są zdefiniowane. Pełny protokół skrzynki
(poller, potwierdzenia, zatwierdzanie planu przez lidera) oraz API kontekstów `team.async.d.ts`
(`ContextApi.spawnContext/releaseContext/listContexts`, `src/agents/context-api.ts`) są gotowe jako
moduły, a ich wpięcie w pętlę wykonania to zakres kolejnego etapu.

## Rozbudowa ponad parytet
Broadcast wysyła do wielu adresatów jednym wywołaniem (wzorzec lead/contexts), a `TaskStop` domyka
rodzinę `Task*` zatrzymaniem wsadowym z powodem w historii.
