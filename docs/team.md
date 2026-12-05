<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/team.md -->
<!-- Responsibility:   Documents team.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Zespół i komunikacja (src/tools/agents, src/tools/tasks)
Odpowiedzialność: Dokument opisuje zespoły agentów, rozgłaszanie wiadomości oraz zadania współdzielone.
Zależności:       Moduły src/tools/agents oraz src/tools/tasks.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Zespół i komunikacja (src/tools/agents, src/tools/tasks)

Sektor obejmuje warstwę komunikacji między agentami, obsługę zespołu oraz kolejkę zadań. Wiadomość nie podnosi uprawnień adresata, a nazwy zarezerwowane `main`, `team-lead`, `user` oraz `system` są chronione przed podszyciem.

## Narzędzie `SendMessage`

Narzędzie `src/tools/agents/send-message.ts` wysyła wiadomość w dowolnym kierunku z kontrolą adresu oraz obsługą rozgłoszenia.

- Adres `to` przyjmuje numer agenta, nazwę agenta, wartość `main` (sesja główna), wartość `team-lead` (lider) albo adres sesji zdalnej (`session_...`, `cse_...`). Adresaci `user` oraz `system` nie odbierają wiadomości.
- Kierunek (`MessageDirection`) wynika z nadawcy i adresata i przyjmuje wartości takie jak `agent-to-main`, `agent-to-lead`, `agent-to-agent` oraz `main-to-agent`. Nadawca będący agentem nie może podać nazwy zarezerwowanej, co egzekwuje funkcja `assertNoImpersonation`.
- Rozgłoszenie umożliwia skierowanie jednego wywołania do wielu adresatów, z limitem określonym przez `DANACO_CODE_CLI_TEAM_BROADCAST_MAX`.
- Adres sesji zdalnej wymaga ustawienia `DANACO_CODE_CLI_TEAM_REMOTE_SESSION=true` oraz uprawnienia sieciowego.

Dostarczenie wiadomości przebiega następująco: adresat numeryczny trafia do skrzynki agenta (`store.appendMessage`), którą odczytuje runner agenta pracujący w tle, natomiast adresaci `main`, nazwa oraz sesja otrzymują kopertę `InboxMessage` zapisywaną do plików `inbox` w katalogu sesji. Obecne ograniczenie polega na tym, że poller skrzynki dla adresatów `main`, nazwanych oraz sesji (`src/agents/inbox.ts`, `MailboxPort`) wraz z protokołem wzajemnego zamknięcia nie są jeszcze wpięte w pętlę odbioru. Kierunek od sesji głównej do agenta działa w pełnym przebiegu, a pozostałe kierunki składują wiadomość bez konsumenta.

## Zespół: `TeamCreate`, `TeamTeardown`, `TeamStatus`

Narzędzie `src/tools/agents/team-tools.ts` operuje na jednym pliku `zespol.json`, który zapisuje również hook `/team` w `src/hooks/danaco/work-mode/team.ts`.

- `TeamCreate` zakłada zespół (`TeamState { version, name, members, budgetUsd, createdAt }`) i odmawia wykonania, gdy zespół jest już aktywny.
- `TeamStatus` zwraca bieżący stan zespołu.
- `TeamTeardown` oznacza dokument jako zatrzymany i zaparkowany (`park_until`, `DANACO_CODE_CLI_TEAM_TEARDOWN_PARK_MS`). Obecne ograniczenie polega na tym, że operacja teardown nie zatrzymuje uruchomionych agentów będących członkami zespołu, ponieważ brakuje powiązania zespołu z agentem; uzupełnienie modułu `tasks/agent-link.ts` stanowi zakres kolejnego etapu i ma zapobiegać osieroceniu procesów.

## Adresacja

Moduł `src/agents/addressing.ts` (`resolveAddress`, `resolveSessionAddress`) rozróżnia sesję lokalną oraz zdalną (`session_`, `cse_`). Narzędzie `SendMessage` korzysta z rozpoznania sesji i bramkuje adres zdalny odpowiednim uprawnieniem.

## Zadania i powiązanie z agentami

Kolejkę zadań z zależnościami prowadzi program natywny `src/tools/native/tasks/`, który udostępnia narzędzia `TaskCreate`, `TaskGet`, `TaskList`, `TaskUpdate` (status `cancelled` zastępuje wcześniejsze narzędzie `TaskStop`) oraz `TaskDispatch`. Port `src/tools/tasks/*` wraz z modułami `agent-link.ts` oraz `schedule-link.ts` nie jest już obecny w kodzie, a emisja zdarzeń `TeammateIdle` oraz `TaskCompleted` (`src/agents/team-events.ts`) jest przygotowana, lecz pozostaje bez źródła emisji.

## Zdarzenia i protokół

Typy `TeamEvent { kind: TeammateIdle | TaskCompleted }` są zdefiniowane. Pełny protokół skrzynki (poller, potwierdzenia, zatwierdzanie planu przez lidera) oraz API kontekstów `team.async.d.ts` (`ContextApi.spawnContext`, `releaseContext`, `listContexts` w `src/agents/context-api.ts`) są gotowe jako moduły, a ich wpięcie w pętlę wykonania stanowi zakres kolejnego etapu.

## Rozbudowa ponad parytet

Rozgłoszenie kieruje jedno wywołanie do wielu adresatów zgodnie ze wzorcem lidera i kontekstów, a narzędzie `TaskStop` domyka rodzinę `Task*` zatrzymaniem wsadowym z zapisem powodu w historii.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
