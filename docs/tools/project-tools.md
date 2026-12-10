<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/tools/project-tools.md -->
<!-- Responsibility:   Opisuje narzędzia projektów (Projects, SendToProject, SendToProjectContext) i wyzwalaczy zdalnych (RemoteTrigger) wraz z formatem webhooka. -->
<!-- Dependencies:     brak -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Narzędzia projektów i wyzwalaczy zdalnych

Kod: `packages/engine/src/tools/projects/`. Sesja rejestruje narzędzia po otwarciu pamięci automatycznej.

## 1. Katalogi

| Dane | Ścieżka |
|---|---|
| Projekty | `<dataHome>/projects/<identyfikator>/` (`project.json`, `context.md`, `documents/`, `memory/`, `inbox/`) |
| Kosz projektów | `<dataHome>/projects/.trash/<identyfikator>-<czas>` |
| Wyzwalacze | `<dataHome>/triggers/` (`triggers.json`, `runs.jsonl`, `logs/<przebieg>.log`) |

`dataHome` wyznacza `resolvePlatformPaths` (Linux: `$XDG_DATA_HOME` albo `~/.local/share`; Windows: `%LOCALAPPDATA%`). Identyfikator projektu powstaje z nazwy: małe litery ASCII, cyfry i łączniki, do 63 znaków.

## 2. Projects

| `action` | Wymagane pola | Skutek |
|---|---|---|
| `list` | — | wykaz projektów |
| `info` | `project` | metadane, dokumenty, skrzynka, pamięć, rutyny i kontekst |
| `create` | `name` | nowy projekt; opcjonalnie `description`, `icon` (emoji albo nazwa), `color` (`#RRGGBB`) |
| `update` | `project` | zmiana `name`, `description`, `icon`, `color` |
| `delete` | `project`, `confirm: true` | przeniesienie do kosza; wyłącza rutyny w harmonogramie hosta |
| `read` / `write` / `delete_document` | `project`, `path` (+ `content` dla `write`) | dokumenty do 5 MiB; ścieżka musi pozostać w `documents/` |
| `search` | `query`, opcjonalnie `project` | wszystkie słowa, bez rozróżniania wielkości liter; kontekst, dokumenty, skrzynka, pamięć; do 50 trafień |
| `memory_list` / `memory_add` / `memory_delete` | `project` (+ `text` albo `id`) | pamięć projektu (`mem-<czas>-<hex>.json`) |
| `routine_list` / `routine_add` / `routine_remove` | `project` (+ `cron`, `prompt` albo `id`) | rutyny `routine-N`; `cron` ma 5 pól; bieżący zestaw trafia do portu `syncRoutines` hosta |

Akcje zapisu przechodzą przez bramę uprawnień (`write`).

## 3. SendToProject i SendToProjectContext

`SendToProject` zapisuje wpis `inbox/<czas>-<tytuł>.md` z `content` albo kopią pliku tekstowego `path` (do 5 MiB). `SendToProjectContext` zapisuje `context.md`: `mode: append` (domyślnie) dopisuje sekcję `## RRRR-MM-DD`, `mode: replace` zastępuje całość.

## 4. RemoteTrigger

| `action` | Pola | Skutek |
|---|---|---|
| `list`, `get` | `trigger` | wykaz bez sekretów, adres webhooka, gdy host go wystawia |
| `create` | `name` (`[a-z0-9-]`), `prompt` | wyzwalacz i sekret 64 znaki hex pokazany jednorazowo |
| `update` | `trigger`, `prompt`, `enabled` | zmiana polecenia i stanu |
| `rotate_secret`, `delete` | `trigger` | nowy sekret; usunięcie |
| `run` | `trigger`, `payload` | ręczny przebieg; wyłączony wyzwalacz daje błąd |
| `runs`, `logs` | `trigger`, `limit` (1–100); `run_id` | historia (od najnowszego) i log przebiegu |

### Webhook

Serwer włącza `DANACO_CODE_CLI_TRIGGERS_LISTEN` (`host:port`; pusta wartość wyłącza; `127.0.0.1:0` wybiera wolny port). Żądanie: `POST /triggers/<name>`, nagłówki `X-Danaco-Timestamp` (ms, odchyłka do 5 min) oraz `X-Danaco-Signature: sha256=<hex>`, gdzie `<hex>` to HMAC-SHA256 sekretu z napisu `<timestamp>.<treść>`; treść do 256 KiB.

| Kod | Znaczenie |
|---|---|
| 202 | przyjęto; `{"run": "<id>"}` |
| 401 | niepoprawny podpis albo znacznik czasu (przebieg `rejected` w logu) |
| 404 | brak wyzwalacza albo obca ścieżka |
| 405 | metoda inna niż POST |
| 409 | wyzwalacz wyłączony |
| 413 | ładunek ponad 256 KiB |
| 502 | błąd doręczenia do sesji (przebieg `failed`) |

Doręczony przebieg dopisuje wpis `notification` do skrzynki sesji (`ReadNotifications`) i zdarzenie `notice` z poleceniem oraz ładunkiem do kontekstu modelu.

## 5. Ograniczenia

Serwer webhooków działa w procesie sesji i kończy się z nią; nie ma trwałej usługi między sesjami. Port `syncRoutines` nie jest podłączony do harmonogramu `CronCreate`: rutyny są zapisywane w projekcie, a plan wykonuje host, który ten port dostarczy.

## 6. Testy

`bun test packages/engine/tests/tools/projects` — 8 testów: projekty, dokumenty i ochrona ścieżki, wyszukiwanie, rutyny, kosz, wyzwalacze, podpisy i kody odpowiedzi handlera, serwer HTTP.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
