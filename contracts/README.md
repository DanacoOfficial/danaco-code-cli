<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           contracts/README.md -->
<!-- Responsibility:   Opisuje kontrakt połączenia aplikacji desktop z silnikiem: schemat, przykłady, generowanie typów i wersjonowanie. -->
<!-- Dependencies:     brak -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Kontrakty

Katalog jest jedynym źródłem prawdy komunikacji aplikacji desktop z silnikiem.

| Ścieżka | Zawartość |
|---|---|
| `schemas/desktop-engine.schema.json` | schemat JSON (2020-12): komunikaty `initialize_request`, `engine_ready`, `initialize_response`, `error_response`, `user_message`, pola `contract_version` i `engine_protocol_version` |
| `fixtures/valid/` | po jednym poprawnym przykładzie każdego rodzaju komunikatu |
| `fixtures/invalid/` | przykłady łamiące kontrakt; nazwa pliku zaczyna się od nazwy rodzaju, względem którego komunikat jest niepoprawny |

Typy i walidator powstają ze schematu: `bun run contracts` zapisuje `packages/protocol/src/generated/messages.ts`, a `bun run contracts:check` porównuje plik ze schematem
(test `tests/integration/ci/contracts-fresh.test.ts`). Opis protokołu, uzgodnienia i wersjonowania: `docs/architecture/desktop-engine.md`.

Zmiana kontraktu: nowa wersja w `contract_version` (Semantic Versioning), nowe lub zmienione przykłady, wpis w `CHANGELOG.md`, ponowne generowanie i testy w jednym PR.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
