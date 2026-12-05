<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/config/README.md -->
<!-- Responsibility:   Opisuje składnik packages/config: rola, użycie i testy. -->
<!-- Dependencies:     brak -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Pakiet config

Konfiguracja produktu. `src/environment.ts` jest jedynym miejscem czytającym środowisko procesu; `src/group.ts` deklaruje grupy zmiennych `DANACO_CODE_CLI_<GRUPA>`; `src/registry-data.ts` opisuje każdą zmienną (rodzaj, wartość domyślna, zakres, status wymaganej); `src/vendor-variables.ts` wymienia nazwy narzucone przez dostawcę Code CLI. Pozostałe moduły: ustawienia, modele, cele wykonania, platforma i katalogi.

## Użycie

```text
import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
```

## Testy

Testy: `tests/`; wzór `.env.example` generuje `bun run env:example`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
