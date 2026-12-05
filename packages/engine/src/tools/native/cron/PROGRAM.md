<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/cron/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->
# Program Cron

| | |
|---|---|
| **Klucz programu** | `cron` |
| **Katalog** | `native/cron` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/cron/LICENSE` |
| **Rola** | harmonogram sesji: zadania powtarzalne (wyrażenie cron, interwał) i jednorazowe (termin), z akcją `command` albo `message` |
| **Obszar sesji** | `$DANACO_SESSION/native/cron/` (`tasks/cron-N.json`, `state/cron-N.json`, `counter`, `inbox.jsonl`) |
| **Mechanizmy rdzenia** | zadania odroczone `context.deferred` (rekord `cron-N` na zadanie aktywne, `cron-N.run` dla `run_now`), wyciszenie doręczenia (`delivery`, `silent`), pula równoległości `cron` |
| **Interfejs wymagany** | brak; program nie pobiera żadnego interfejsu przez `context.service` |
| **Opis** | `native/cron/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `CronCreate` | `CronCreate` | `create`, `run`, `tick` | `LICENSE` | zbudowane |
| `CronList` | `CronList` | — | `LICENSE` | zbudowane |
| `CronDelete` | `CronDelete` | `delete`, `pause`, `resume` | `LICENSE` | zbudowane |

## Polecenia

Parametr wyboru: `action`. Parametry wspólne wszystkich narzędzi: `verbosity`, `fields`, `format`, `max_chars`.

| Narzędzie | Polecenie | Skutek | Parametry |
|---|---|---|---|
| `CronCreate` | `create` (domyślne) | tworzy zadanie; wynik: `cron-3 every 10m następne 14:40` | `schedule` albo `at`, `command` albo `message`, `confirm_command`, `timeout_s`, `cwd`, `max_runs`, `expires`, `name`, `deliver`, `run_max_chars`, `overlap`, `run_now` |
| `CronCreate` | `run` | uruchamia istniejące zadanie od razu, poza terminami i limitem `max_runs`; wynik doręczany zawsze | `id` (wymagany) |
| `CronCreate` | `tick` | termin zadania zgłaszany przez zegar rdzenia; poza terminem niczego nie uruchamia i nie daje zdarzenia | `id` (wymagany) |
| `CronList` | — | wykaz zadań albo szczegóły jednego z ostatnimi 5 uruchomieniami | `state`, `id` |
| `CronDelete` | `delete` (domyślne) | usuwa do kosza sesji; wiele zadań dwukrokowo | `id` albo `ids` albo `all`, `plan_id` |
| `CronDelete` | `pause` | wstrzymuje zadania aktywne | `id` albo `ids` albo `all` |
| `CronDelete` | `resume` | wznawia zadania wstrzymane | `id` albo `ids` albo `all` |

## Zastosowanie wymagań wspólnych

| Wymaganie | Realizacja |
|---|---|
| Zawsze w tle | każde wywołanie i każde uruchomienie terminowe jest zadaniem `work-N` wykonawcy rdzenia; program nie prowadzi własnego odliczania ani procesu |
| Brak oczekiwania | brak parametru czekającego; `command` przechodzi `rejectWaitingCommand` przy tworzeniu i przed każdym uruchomieniem; wyciszenie doręczenia nie tworzy drogi oczekiwania |
| Samoczynne doręczenie | termin uruchamia zegar rdzenia (`context.deferred`) jako wywołanie `CronCreate` z `action=tick`, którego wynik jest zdarzeniem `result` |
| Wyciszenie | `deliver=none` i `deliver=error` to tryby doręczania rdzenia (`none`, `error`) rekordu odroczonego; `deliver=change` bez zmiany wyniku oraz termin pominięty zwracają `silent: true`; plik wyniku i rekord zadania powstają zawsze |
| Timer długich zadań | uruchomienie jest zadaniem rdzenia, więc po progu dostaje zdarzenia `timer` i `status` bez udziału programu |
| Tani wynik | wiersz na zadanie; wyjście polecenia ucinane przez rdzeń z zachowaniem wiersza stanu i końca (`keep: "both"`); `run_max_chars` ustala limit znaków uruchomień jednego zadania |
| Katalog sesji | definicje, stan, skrzynka i pełne wyniki wyłącznie w `$DANACO_SESSION/native/` |
| Zmiany i usunięcia | ponowna kontrola polecenia przed każdym uruchomieniem, usunięcie do kosza sesji transakcją `safety`, plan dwukrokowy dla wielu zadań, `Undo` |
| Sterowanie Operatora | zmienne `DANACO_TOOLS_CRON_*` (README), pula `cron` z limitem `DANACO_CODE_CLI_TOOLS_CORE_WORK_POOL_LIMIT_CRON`, `executor.deferred()` i `executor.cancelDeferred("cron-N")` |
| Nagłówek, licencja | każdy plik `.ts` zaczyna się nagłówkiem; `LICENSE` wymienia trzy narzędzia |

## Zgodność z MCP

Każdy parametr MCP ma odpowiednik o tej samej nazwie i znaczeniu.

| Narzędzie | Parametr MCP | Odpowiednik natywny |
|---|---|---|
| `CronCreate` | `schedule`, `command`, `message`, `confirm_command`, `timeout_s`, `cwd`, `max_runs`, `expires`, `name` | te same nazwy; `schedule` przestaje być wymagany wyłącznie wtedy, gdy podano `at` |
| `CronList` | `state` (`all`, `active`, `completed`, `expired`) | `state` z dodatkową wartością `paused` |
| `CronDelete` | `id` | `id`; dodatkowo `ids`, `all`, `plan_id` |
| wszystkie | `verbosity`, `fields` | te same nazwy i wartości |
| wszystkie | `format` (`text`, `json`, `markdown`, `compact`) | `text` i `json`; `markdown` i `compact` pominięte zgodnie z ustaleniem wspólnym `native/docs/parity.md` (wiersz zwięzły jest postacią domyślną, dane strukturalne są zawsze w `ToolResult.data`) |

| Zachowanie MCP | Stan natywny |
|---|---|
| wyrażenie cron z pięcioma polami w czasie lokalnym albo interwał, najkrótszy 30 s | bez zmian; granicę ustawia `DANACO_CODE_CLI_TOOLS_CRON_MIN_INTERVAL_S` |
| dokładnie jedna akcja: `command` albo `message` | bez zmian |
| wyjście polecenia w pliku `cron/output` do odczytu narzędziem `Read` | zastąpione: wynik doręcza zdarzenie, pełne wyjście leży w `$DANACO_SESSION/native/work/work-N.<k>.stdout`, a ścieżkę podaje `CronList id` |
| `message` dopisywany do `inbox.jsonl` | bez zmian (`native/cron/inbox.jsonl`), dodatkowo treść w kontekście; samo dopisanie bez zdarzenia daje `deliver=none` |
| `max_runs` na stan `completed`, `expires` na stan `expired` | bez zmian |
| `confirm_command=true` wymagane z `command`; brak ponownej zgody w chwili wykonania | bez zmian domyślnie; ponowną zgodę przed każdym uruchomieniem terminowym włącza `DANACO_CODE_CLI_TOOLS_CRON_CONSENT_EACH_RUN=1` |
| limit czasu `timeout_s` (900 s, `DANACO_CODE_CLI_TOOLS_CRON_TIMEOUT_S`), zakończenie grupy procesów | bez zmian; górną granicę ustawia `DANACO_CODE_CLI_TOOLS_CRON_MAX_RUNTIME_S` |
| termin w czasie trwania poprzedniego uruchomienia jest pomijany | bez zmian (`overlap=skip`), dodatkowo `overlap=queue` |
| procesy kończą się razem z serwerem i po `CronDelete` | kończy je `Executor.shutdown()` oraz `CronDelete` (zatrzymanie zadania `work-N`) |
| po `CronDelete` SIGTERM, po 3 s SIGKILL | SIGTERM, a po `DANACO_CODE_CLI_TOOLS_CORE_WORK_STOP_GRACE_MS` (domyślnie 2 s) SIGKILL — karencję ustala rdzeń wspólnie dla wszystkich narzędzi |
| zadania trwałe w magazynie sesji, wykonywane tylko przy działającym serwerze | bez zmian: rekordy odroczone przejmuje rdzeń po wznowieniu sesji |
| terminy spóźnione o ponad 2 minuty nie są nadrabiane | bez zmian (`DANACO_CODE_CLI_TOOLS_CRON_MISFIRE_S`) |
| `next_run`, `last_run` w czasie lokalnym bez strefy; `last_exit` | bez zmian (pola `fields` i `format=json`) |
| limit 50 aktywnych zadań | bez zmian (`DANACO_CODE_CLI_TOOLS_CRON_MAX_ACTIVE`); obowiązuje też limit rdzenia `DANACO_CODE_CLI_TOOLS_CORE_DEFERRED_MAX` (64), który Operator podnosi razem z limitem zadań |
| zadanie nie uruchamia agentów AI | bez zmian |

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
