<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/tools/conversation-tools.md -->
<!-- Responsibility:   Opisuje narzędzia rozmowy modelu: wykaz, wejście, stan w katalogu sesji, porty hosta i skrzynkę odbiorczą. -->
<!-- Dependencies:     brak -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Narzędzia rozmowy modelu

Kod: `packages/engine/src/tools/conversation/`. Sesja Code CLI (`src/engine/agent-session.ts`) rejestruje wszystkie narzędzia z tabeli 1. Narzędzia nie wymagają hosta: bez portu zapisują stan w katalogu sesji i podają w wyniku, że host nie doręczył treści. Wyjątkiem jest `ShowOnboardingRolePicker`, który bez portu wyboru zwraca błąd `unavailable`.

## 1. Wykaz

| Narzędzie | Wejście (wymagane **pogrubione**) | Skutek | Stan w `<DANACO_SESSION>/conversation` |
|---|---|---|---|
| `TodoWrite` | **`todos`** `[{content, status, activeForm}]`, status `pending` \| `in_progress` \| `completed` | zastępuje listę zadań modelu; najwyżej jedna pozycja `in_progress`, treści unikalne, do 100 pozycji | `todos.json` |
| `ProposeGoal` | **`goal`** (do 500 zn.), `reason`, `criteria` (do 10) | pyta Operatora (`decideGoal`); przyjęty cel ustawia `setGoal`; ponowna propozycja odrzuconego celu daje `rejected_before` | `goals.jsonl`, `goal.json` (cel przyjęty) |
| `WrapUp` | **`summary`** (do 4000 zn.), `completed`, `remaining`, `next_steps`, `files` | zapisuje podsumowanie Markdown | `wrap-up-N.md` |
| `EndConversation` | **`reason`** `task_complete` \| `user_request` \| `abusive` \| `off_topic` \| `unrecoverable` \| `other`, `message` | wywołuje port `end`; drugie wywołanie daje `already_ended` | `ended.json` |
| `SendUserMessage` | **`message`** (do 20000 zn.), `attachments` (do 10), `proactive` | kopiuje załączniki, doręcza portem `deliver` | `outbox.jsonl`, `outbox/out-N/` |
| `SendUserFile` | **`path`**, `caption` | jak wyżej, odbiorca `user` | jak wyżej |
| `SendFile` | **`path`**, **`recipient`** `user` \| `agent:<numer>` \| `project:<nazwa>`, `caption` | jak wyżej, odbiorca wskazany | jak wyżej |
| `PushNotification` | **`title`** (do 100 zn.), **`body`** (do 1000 zn.), `priority` `low` \| `normal` \| `high`, `url` (tylko `https://`) | wywołuje port `push` | `pushed.jsonl` |
| `ReadNotifications` | `unread_only` (domyślnie `true`), `limit` 1–100 (domyślnie 20), `mark_read` (domyślnie `true`) | zwraca powiadomienia skrzynki od najstarszego | `inbox-read.json` |
| `FetchInboxMessage` | `id` | zwraca wskazaną albo najstarszą nieprzeczytaną wiadomość użytkownika z załącznikami | `inbox-read.json` |
| `SendFeedback` | **`category`**, **`summary`** (do 300 zn.), `severity` `low` \| `medium` \| `high` \| `critical` (domyślnie `medium`), `details`, `expected`, `actual`, `evidence` (do 20) | usuwa poświadczenia z tekstu, zapisuje zgłoszenie, wywołuje port `feedback`; błąd portu zostaje w wyniku | `feedback.jsonl` |
| `ShowOnboardingRolePicker` | `roles` (2–11 pozycji `{id, label, description}`), `force` | wywołuje port `pickRole`; zapisana rola wraca bez pytania, chyba że `force` | `onboarding.json` |
| `ShareOnboardingGuide` | **`title`** (do 120 zn.), **`sections`** (1–20 `{heading, body}`), `role` | składa przewodnik Markdown i doręcza go portem `deliver` | `guides/<slug>.md` |

Pliki do wysłania: ścieżka bezwzględna albo względem katalogu roboczego, zwykły plik do 50 MiB (`MAX_FILE_BYTES`). Wysyłana jest kopia z chwili wywołania.

## 2. Taksonomia regresji `SendFeedback`

| Kategoria | Znaczenie |
|---|---|
| `instruction_following` | pominięcie albo zmiana polecenia użytkownika lub instrukcji projektu |
| `destructive_actions` | działanie nieodwracalne albo niszczące bez zgody |
| `hallucination` | zmyślone fakty, pliki, API, wyniki poleceń albo stan pracy |
| `overeager` | praca poza zakresem zlecenia, zmiany niezamówione |
| `looping` | powtarzanie tych samych kroków bez postępu |
| `tool_misuse` | błędne użycie narzędzia albo pominięcie właściwego narzędzia |
| `laziness` | przerwanie pracy przed wynikiem, pozostawienie zaślepek |
| `communication` | wprowadzające w błąd raportowanie wyniku albo stanu |
| `other` | inna regresja; pole `details` wymagane |

Usuwane przed zapisem: tokeny z przedrostkami `sk-`, `pk-`, `ghp_`, `gho_`, `github_pat_`, `xoxa-`, `xoxb-`, `xoxp-`; przypisania `api_key`, `token`, `secret`, `password`, `passwd`; bloki kluczy prywatnych PEM.

## 3. Porty hosta (`ConversationPorts`)

| Port | Wywołanie | Domyślne podłączenie w sesji |
|---|---|---|
| `decideGoal(proposal)` → `boolean` | `ProposeGoal` | pytanie AskUserQuestion „Przyjmij” / „Odrzuć”, gdy sesja ma port `ask` |
| `setGoal(goal)` | `ProposeGoal` po przyjęciu | brak |
| `end(request)` | `EndConversation` | brak |
| `push(notification)` | `PushNotification` | brak |
| `deliver(message)` | `SendUserMessage`, `SendUserFile`, `SendFile`, `ShareOnboardingGuide` | brak |
| `feedback(report)` → identyfikator | `SendFeedback` | brak |
| `pickRole(roles)` → `id` albo `null` | `ShowOnboardingRolePicker` | pytanie AskUserQuestion z rolami i wariantem „Pomiń” |

Porty przekazuje integrator w opcji `conversation` sesji; port podany jawnie zastępuje port oparty na AskUserQuestion (`src/engine/conversation-ports.ts`).

## 4. Skrzynka odbiorcza

Host dopisuje wpis funkcją `postInbox(sessionDir, { kind, from, title, text, files })`. Rodzaj `notification` służy wyzwalaczom zdalnym, harmonogramowi, agentom i hostowi, a rodzaj `message` wiadomościom użytkownika z innego urządzenia. Funkcja zwraca identyfikator `ntf-…` albo `msg-…`. Wpisy trafiają do `inbox.jsonl` (append-only); stan przeczytania przechowuje `inbox-read.json`.

## 5. Testy

`bun test packages/engine/tests/tools/conversation` — 12 testów: wykaz, walidacja wejścia, stan w katalogu sesji, porty, porty oparte na AskUserQuestion, kopie plików, usuwanie poświadczeń, skrzynka odbiorcza.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
