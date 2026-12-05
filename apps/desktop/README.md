<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           apps/desktop/README.md -->
<!-- Responsibility:   Opisuje szkielet aplikacji desktop (Electron): układ, budowę, uruchomienie, konfigurację i testy połączenia z Code CLI. -->
<!-- Dependencies:     brak -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Danaco Code Desktop (szkielet)

Szkielet aplikacji okienkowej Danaco Code. Łączy się z Code CLI przez kontrakt z `contracts/` (`docs/architecture/desktop-code-cli.md`) i pokazuje stan
połączenia. Pełna budowa aplikacji jest osobnym zadaniem; wybór technologii opisuje `docs/adr/0001-desktop-technology.md`.

## Układ

| Ścieżka | Rola |
|---|---|
| `src/code-cli-client.ts` | klient Code CLI: uruchomienie procesu, uzgodnienie, wysyłka i odbiór komunikatów, zamknięcie |
| `src/config.ts` | grupa zmiennych `DANACO_CODE_CLI_DESKTOP_*` |
| `src/status.ts` | model stanu połączenia dla okna |
| `src/main/main.ts`, `src/main/preload.ts` | proces główny Electrona i skrypt preload |
| `src/renderer/` | strona okna (`index.html`, `renderer.css`, `renderer.ts`) |
| `src/electron-shim.d.ts` | minimalne typy używanej części API Electrona |
| `tests/` | testy klienta (prawdziwy Code CLI i Code CLI próbne), konfiguracji, stanu i budowy |

## Budowa i uruchomienie

```text
bun run build:desktop        # z korzenia: pakuje do apps/desktop/dist
electron apps/desktop        # uruchomienie okna (program electron z katalogu programów serwera)
bun test apps/desktop        # testy: uzgodnienie z prawdziwym Code CLI zgodne z kontraktem, błędy połączenia, budowa
```

Program Code CLI wskazuje `DANACO_CODE_CLI_DESKTOP_ENGINE_COMMAND` (domyślnie `danaco-code` z `PATH`), a argumenty `DANACO_CODE_CLI_DESKTOP_ENGINE_ARGUMENTS`.

## Ograniczenia szkieletu

Okno pokazuje wyłącznie stan połączenia, wersje i model. Brak rozmowy z modelem, wyboru katalogu, zapisu ustawień, pakowania instalatora i automatycznych
aktualizacji; pakiet `electron` nie jest zależnością (typy w `src/electron-shim.d.ts`).

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
