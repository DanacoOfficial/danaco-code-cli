<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/architecture/monorepo.md -->
<!-- Responsibility:   Opisuje układ monorepo Danaco Code CLI: składniki, pakiety silnika, zależności, mapowanie importów i dawny układ sektorów. -->
<!-- Dependencies:     brak -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Układ monorepo

Repozytorium ma profil `wieloskladnikowy` (standard projektów, rozdział 2.3): `apps/`, `services/`, `packages/`, `contracts/`, `deploy/`, `docs/`, `tests/`.

## Składniki

| Składnik | Rola | Zależy od |
|---|---|---|
| `apps/cli` | punkt wejścia `cli.ts` i interfejs terminalowy `terminal/` | `packages/engine`, `packages/config` |
| `apps/desktop` | szkielet aplikacji desktop (Electron) | `packages/protocol`, `packages/config` |
| `packages/engine` | silnik: sesje, narzędzia, uprawnienia, pamięć, agenci, tryb usługi, polecenia, komponenty | `shared`, `config`, `sdk`, `crypto` |
| `packages/sdk` | klient bramy API | `shared`, `config` |
| `packages/crypto` | podpisy, skróty, pęk kluczy | `config` |
| `packages/config` | moduł środowiska, wykaz zmiennych, ustawienia, cele wykonania, platforma | brak |
| `packages/shared` | wspólne elementy niskiego poziomu | brak |
| `packages/protocol` | typy i walidacja kontraktu desktop–silnik (generowane z `contracts/`) | brak |

`services/` zawiera tylko opis: silnik nie jest usługą serwerową (tryb usługi to tryb procesu potomnego Code CLI).

## Mapowanie dawnego układu

| Dawny katalog | Nowy katalog |
|---|---|
| `src/cli.ts`, `src/terminal/` | `apps/cli/src/` |
| `src/shared/`, `src/config/`, `src/crypto/`, `src/sdk/` | `packages/shared/src/`, `packages/config/src/`, `packages/crypto/src/`, `packages/sdk/src/` |
| `src/cache/usage.ts` | `packages/sdk/src/usage.ts` |
| pozostałe sektory `src/*` | `packages/engine/src/*` |
| `tests/<sektor>/` | `<składnik>/tests/` (testy dotykające `cli.ts` w `apps/cli/tests/`) |
| `tests/build`, `tests/ci`, `tests/pending`, `tests/scripts`, `tests/e2e` | `tests/integration/*`, `tests/e2e` |
| `scripts/` | `tools/build/` |

## Importy

Między pakietami importy mają postać `@danaco-code-cli/<pakiet>/<ścieżka w src>` (na przykład `@danaco-code-cli/config/environment.ts`); mapowanie jest w
`tsconfig.json` (`paths`), a pakiety są obszarami roboczymi Buna (`workspaces`). W obrębie pakietu importy są względne. Pakiety `shared` i `config` nie importują
pozostałych; zależność od aplikacji jest zakazana.

## Znane odstępstwa od docelowego podziału

Pakiet `engine` jest dużym pakietem przejściowym: sektory `tools`, `agents`, `session`, `memory` i inne zależą od siebie wzajemnie (graf zależności ma cykle),
więc podział na mniejsze pakiety wymaga osobnych zmian. Sektor `cache` pozostał w silniku, a z niego wyodrębniono tylko typ zużycia (`usage.ts`) potrzebny pakietowi `sdk`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
