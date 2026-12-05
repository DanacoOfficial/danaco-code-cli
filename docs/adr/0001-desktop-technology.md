<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/adr/0001-desktop-technology.md -->
<!-- Responsibility:   Zapisuje decyzję o technologii aplikacji desktop (Electron) z uzasadnieniem, rozważonymi wariantami i konsekwencjami. -->
<!-- Dependencies:     brak -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# ADR 0001 — technologia aplikacji desktop

## Status

Przyjęta na etapie szkieletu; pełna budowa aplikacji jest osobnym zadaniem.

## Kontekst

Aplikacja desktop ma łączyć się z Code CLI Danaco Code (TypeScript uruchamiany przez Bun) przez kontrakt z `contracts/`. Dotychczasowa aplikacja desktop
(materiał porównawczy poza repozytorium, wersja 4.23118.0) jest aplikacją Electron: proces główny w JavaScript (`.vite/build/index.js`, osobne okna
`mainWindow`, `quickWindow`, `aboutWindow`, procesy robocze `pty-host`, `heavy-work-worker`, `file-index-worker`), strona okna zbudowana Vite, pakiet
`app.asar`, zależności `ws` i `https-proxy-agent`.

## Decyzja

Aplikacja desktop używa Electrona: proces główny (ESM) w TypeScript, skrypt preload (CJS) z jednym interfejsem `window.danacoDesktop.engineStatus`, strona okna
w TypeScript bez frameworka. Code CLI jest procesem potomnym uruchamianym przez proces główny w trybie usługi (`--input-format stream-json --output-format stream-json`);
komunikaty to wiersze JSON zgodne z `contracts/schemas/desktop-code-cli.schema.json`.

## Uzasadnienie

- Ciągłość: dotychczasowy desktop jest aplikacją Electron; zachowanie technologii zachowuje model okien, procesów roboczych i pakowania, a przeniesienie
  dalszych funkcji z wersji porównawczej nie wymaga zmiany platformy.
- Jeden język: proces główny, strona i Code CLI są w TypeScript; klient Code CLI (`apps/desktop/src/code-cli-client.ts`) używa `node:child_process`, więc działa w
  Electronie i w Bunie, a test połączenia uruchamia prawdziwy Code CLI bez okna.
- Kontrakt zamiast osadzenia: Code CLI jest osobnym procesem, a aplikacja zna go tylko z kontraktu (typy w `packages/protocol`), co spełnia regułę zależności
  `apps/* → packages/*, contracts/` i pozwala wymieniać Code CLI niezależnie.
- Dostępność narzędzi: program `electron` jest w katalogu programów serwera; budowa strony i procesu głównego korzysta z `Bun.build`.

## Rozważone warianty

| Wariant | Powód odrzucenia |
|---|---|
| Tauri | wymaga łańcucha Rust i drugiego języka dla warstwy natywnej; Code CLI i klient musiałyby być uruchamiane jako program towarzyszący, a kontrakt implementowany po obu stronach |
| Aplikacja przeglądarkowa z lokalnym serwerem | nie daje okna i procesów roboczych porównywalnych z dotychczasowym desktopem |
| Własna powłoka z Bun i webview | brak dojrzałego pakowania i aktualizacji; zakres większy niż szkielet |

## Konsekwencje

- Pakiet `electron` nie jest zależnością szkieletu: typy użytych interfejsów są w `apps/desktop/src/electron-shim.d.ts`, a program uruchamiający
  dostarcza środowisko. Przy pełnej budowie aplikacji dodaje się zależność z przypiętą wersją i plikiem blokady.
- Wersja kontraktu i wersja protokołu Code CLI są sprawdzane przy uzgadnianiu połączenia; niezgodność kończy połączenie błędem `incompatible_protocol`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
