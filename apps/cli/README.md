<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           apps/cli/README.md -->
<!-- Responsibility:   Opisuje składnik apps/cli: rola, użycie i testy. -->
<!-- Dependencies:     brak -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Danaco Code CLI

Punkt wejścia wiersza poleceń `src/cli.ts` (argumenty, tryb wydruku, tryb usługi, sesja interaktywna) i interfejs terminalowy `src/terminal/` (rozruch sesji, polecenia z ukośnikiem, odczyt wiersza). Logikę sesji, narzędzi i uprawnień dostarcza `packages/engine`.

## Użycie

```text
bun apps/cli/src/cli.ts --version  # z korzenia: bun run start -- --version
bun test apps/cli
```

## Testy

Testy: `tests/` (rozruch, polecenia, tryb usługi `mcp serve`, zdalne sterowanie, potok pamięci).

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
