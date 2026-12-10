<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/tools/runner-tools.md -->
<!-- Responsibility:   Documents runner-tools.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.0.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Narzędzia programów wykonawczych i próśb do hosta

## Dziewięć narzędzi `self_hosted_runner_*`

| Narzędzie | Działanie | Parametry |
|---|---|---|
| `self_hosted_runner_get_pool` | opis puli z bramy | `pool_id` |
| `self_hosted_runner_list_runners` | programy wykonawcze puli | `pool_id` |
| `self_hosted_runner_list_secrets` | metadane sekretów puli; pola `value`, `secret`, `token`, `password`, `private_key`, `key_material`, `credential` są zastępowane znakiem `[ukryte]` | `pool_id` |
| `self_hosted_runner_list_sessions` | sesje puli | `pool_id`, `status_filter` |
| `self_hosted_runner_requeue_session` | ponowny przydział sesji (wymaga zgody) | `session_id`, `runner_id` |
| `self_hosted_runner_spawn_local` | uruchamia w tle lokalny `danaco-code runner` (wymaga zgody) | `secret_file_path`, `capacity` (1–64), `base_dir`, `health_port`, `log_path` |
| `self_hosted_runner_read_health` | czyta `http://127.0.0.1:<port>/healthz` | `health_port` |
| `self_hosted_runner_read_metrics` | czyta `http://127.0.0.1:<port>/metrics` | `health_port` |
| `self_hosted_runner_tail_log` | ostatnie bajty dziennika (domyślnie 8192, najwyżej 200000) | `log_path`, `bytes` |

Narzędzia pul korzystają z bramy (`DANACO_CODE_CLI_CODE_API_URL`) i poświadczenia konta. Ścieżki bramy:

- `GET /v1/code/runners/pools/{pool}` oraz `/runners`, `/secrets`, `/sessions?status=`;
- `POST /v1/code/runners/{runner}/sessions/{session}/requeue`.

Brak punktu bramy (404, 405, 501–504) kończy się błędem `unavailable`, a brak poświadczenia błędem uwierzytelnienia.

### Lokalny program wykonawczy

`spawn_local` przekazuje programowi wyłącznie ścieżkę pliku z kluczem (`DANACO_CODE_CLI_ACCESS_KEY_FILE`); zawartość pliku nie jest czytana, a zmienna `DANACO_CODE_CLI_ACCESS_KEY` jest usuwana ze środowiska potomka. Proces jest odłączony od sesji, wyjście trafia do `log_path` (domyślnie `<base_dir>/runner.log`). Stan ostatniego programu (pid, port, dziennik) zapisuje `<DANACO_DATA_HOME>/runner/local-runner.json`; `read_health` i `read_metrics` używają z niego portu, gdy `health_port` nie jest podany. Drugi program na tym samym porcie jest odrzucany.

Polecenie `danaco-code runner` przyjmuje flagę `--health-port <0–65535>`. Serwer stanu nasłuchuje wyłącznie na `127.0.0.1`:

- `/healthz` — JSON: `status` (`registering`, `ok`, `stopping`), `runner_id`, `uptime_s`, `active_sessions`, `capacity`;
- `/metrics` — format tekstowy Prometheus: `danaco_runner_uptime_seconds`, `danaco_runner_capacity`, `danaco_runner_active_sessions`, `danaco_runner_polls_total`, `danaco_runner_poll_errors_total`, `danaco_runner_sessions_completed_total`, `danaco_runner_sessions_failed_total`.

## `Poll`, `OfferChromeSetup`, `request_computer`

- `Poll` (bez parametrów) zwraca natychmiast prace w tle sesji i wpisy skrzynki odbiorczej nowsze niż poprzedni `Poll`; nie czeka.
- `OfferChromeSetup` (`reason`) prosi hosta o pokazanie oferty konfiguracji rozszerzenia przeglądarki. Wynik: `accepted`, `declined`, `shown`; host bez interfejsu zwraca informację, że oferty nie pokazano. Po odmowie kolejna oferta w tej samej sesji kończy się błędem `declined`.
- `request_computer` (`task`) prosi o dostęp do komputera; wynik zawiera `granted` i `note`. Host bez obsługi zwraca `granted=false`.

Prośby zapisują się w `<DANACO_SESSION>/conversation` (`chrome-offers.jsonl`, `computer-requests.jsonl`, `poll.json`).

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
