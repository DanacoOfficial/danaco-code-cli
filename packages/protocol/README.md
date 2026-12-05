<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/protocol/README.md -->
<!-- Responsibility:   Opisuje składnik packages/protocol: rola, użycie i testy. -->
<!-- Dependencies:     brak -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Pakiet protocol

Typy komunikatów kontraktu desktop–silnik (`src/generated/messages.ts`, generowane z `contracts/schemas/desktop-engine.schema.json`), walidacja i parsowanie wierszy NDJSON (`src/validate.ts`) oraz wersjonowanie kontraktu (`src/version.ts`).

## Użycie

```text
import { parseLine } from "@danaco-code-cli/protocol/index.ts";
```

## Testy

Generowanie: `bun run contracts`; kontrola świeżości: `bun run contracts:check`. Testy: `tests/`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
