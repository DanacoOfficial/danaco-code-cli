<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/architecture/desktop-code-cli.md -->
<!-- Responsibility:   Opisuje połączenie aplikacji desktop z Code CLI: protokół, komunikaty kontraktu, uzgodnienie, błędy i zasady wersjonowania kontraktu. -->
<!-- Dependencies:     contracts/schemas/desktop-code-cli.schema.json -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Połączenie aplikacji desktop z Code CLI

## Protokół

Aplikacja desktop uruchamia Code CLI jako proces potomny z flagami `--input-format stream-json --output-format stream-json` (tryb usługi Code CLI, moduł
`packages/engine/src/service`). Komunikacja przebiega po standardowym wejściu i wyjściu procesu: jeden komunikat to jeden wiersz JSON zakończony znakiem nowego
wiersza (NDJSON). Wiersze wyjścia spoza kontraktu (strumień zdarzeń tury, wyniki narzędzi) są przekazywane odbiornikom jako zdarzenia `other`.

## Komunikaty kontraktu 1.0.0

| Rodzaj | Kierunek | Treść |
|---|---|---|
| `initialize_request` | z desktopu do Code CLI | `type: "control_request"`, `request_id`, `request.subtype: "initialize"` |
| `session_ready` | z Code CLI do desktopu | `type: "system"`, `subtype: "init"`, `protocol_version`, `danaco_code_version`, `session_id`, `model`, `tools` |
| `initialize_response` | z Code CLI do desktopu | `type: "control_response"`, `response.subtype: "success"`, `request_id`, wykaz poleceń, agentów, styl wyjścia, modele |
| `error_response` | z Code CLI do desktopu | `response.subtype: "error"`, `request_id`, `error`, opcjonalnie `error_code` |
| `user_message` | z desktopu do Code CLI | `type: "user"`, `message.role: "user"`, `message.content`, `parent_tool_use_id: null` |

Schemat i przykłady (poprawne i niepoprawne) leżą w `contracts/`; typy i walidator w `packages/protocol` powstają ze schematu poleceniem
`bun run contracts` (kontrola świeżości: `bun run contracts:check`, test `tests/integration/ci/contracts-fresh.test.ts`).

## Uzgodnienie

1. Aplikacja uruchamia proces i wysyła `initialize_request` z identyfikatorem `handshake-<czas>`.
2. Code CLI wysyła `session_ready`; aplikacja sprawdza zgodność z kontraktem i wersję protokołu (`protocol_version` równe `code_cli_protocol_version` z kontraktu).
3. Code CLI odpowiada `initialize_response` o tym samym `request_id`; aplikacja sprawdza zgodność z kontraktem.
4. Po obu komunikatach połączenie jest uzgodnione; kolejne wiersze trafiają do odbiorników `onEvent`.

Błędy uzgodnienia (`EngineConnectionError.code`): `spawn_failed` (brak programu), `timeout` (brak odpowiedzi w limicie), `exited` (proces zakończył się przed
uzgodnieniem; opis zawiera koniec wyjścia błędów), `invalid_message` (wiersz nie jest JSON albo komunikat łamie kontrakt; opis wskazuje pole), `incompatible_protocol`
(nieobsługiwana wersja protokołu), `rejected` (odpowiedź `error_response`), `not_connected` (wysyłka po zamknięciu połączenia).

## Wersjonowanie kontraktu

- Wersja kontraktu (`contract_version` w schemacie) ma postać Semantic Versioning `MAJOR.MINOR.PATCH`.
- `MAJOR`: zmiana łamiąca (usunięcie lub zmiana znaczenia pola, nowe wymagane pole); `MINOR`: nowy rodzaj komunikatu albo nowe pole opcjonalne; `PATCH`: poprawka
  opisu lub przykładów.
- Wersja protokołu Code CLI (`code_cli_protocol_version`, dziś `"1"`) jest wersją wierszy zgłaszaną przez Code CLI; zmiana jej wartości wymaga nowej wersji głównej kontraktu.
- Zgodność (`isCompatibleContract`): te same wersje główne, a wersja partnera nie ma wyższej wersji podrzędnej niż wersja aplikacji.
- Zmianę kontraktu wprowadza jeden PR: schemat, przykłady, wpis w `CHANGELOG.md`, ponowne wygenerowanie typów i testy.

## Konfiguracja aplikacji desktop

Zmienne `DANACO_CODE_CLI_DESKTOP_ENGINE_COMMAND`, `..._ENGINE_ARGUMENTS`, `..._HANDSHAKE_TIMEOUT_MS`, `..._STOP_TIMEOUT_MS`, `..._WINDOW_WIDTH`, `..._WINDOW_HEIGHT`
(grupa `DESKTOP` w `apps/desktop/src/config.ts`, opis w `.env.example`).

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
