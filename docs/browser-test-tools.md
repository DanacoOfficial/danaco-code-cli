<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/browser-test-tools.md -->
<!-- Responsibility:   Documents browser-test-tools.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.0.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Narzędzia testów przeglądarki (`browser-test/tools.ts`)

Moduł przygotowuje i pilnuje katalogu narzędzi, z którego testy E2E uruchamiają przeglądarkę. Jest biblioteką: nic w CLI jej jeszcze nie wywołuje.

## Katalogi (pod korzeniem danych `dataRoot`)

| Ścieżka | Zawartość |
|---|---|
| `tools/` | pakiet `danaco-test-tools` z `node_modules`, `package.json`, `package-lock.json` |
| `tools/browsers/` | własne kopie przeglądarek (`chromium*`, `firefox*`, `webkit*`, `ffmpeg*`, `msedge*`, `chrome*`) |
| `launch/<pid>-<16 hex>/` | prywatny katalog jednego uruchomienia (0700, z podkatalogiem `out`) |

## Instalacja (`installTools`)

- Tryb przypięty (domyślny): zapis manifestu (`@playwright/mcp` 0.0.79, nadpisania `playwright` i `playwright-core` na 1.62.1), kopia dołączonego `tools-lock.json` z sumami kontrolnymi i `npm ci --no-audit --no-fund --ignore-scripts`.
- Tryb `noLock`: `npm install ...` bez blokady, wyłącznie z jawnie podanym rejestrem `https` bez danych logowania i znaków specjalnych powłoki; do poleceń dochodzą `--registry`, `--@playwright:registry` i `--workspaces=false`.
- Katalog, który nie jest katalogiem narzędzi (brak `package.json` o nazwie `danaco-test-tools`), nie jest ruszany.
- Po instalacji: puste pakiety zastępcze dla `fsevents`, `bufferutil`, `utf-8-validate`, `kerberos` (ich wczytanie daje `MODULE_NOT_FOUND`) i odebranie grupie oraz innym prawa zapisu (`tightenToolsDir`).
- Wynik: `{ ok, mode, dir, log, remedy? }`.

## Kontrole

- `toolsProblem`: pierwsze miejsce wykonywane (korzeń, `node_modules`, serwer, `playwright*`, przeglądarki), które jest zapisywalne dla grupy lub innych albo ma obcego właściciela.
- `dirNotPrivateProblem`: to samo dla katalogu; na Windows brak kontroli.
- `cacheDir`: katalog podręczny `danaco-test` z `XDG_CACHE_HOME`, `LOCALAPPDATA` albo `~/.cache`; leżący w projekcie jest zastępowany katalogiem w zaufanym katalogu domowym, a `HOME` wskazujący do projektu kończy się odmową (`ToolsRefusal`).
- `makeLaunchDir`: katalog bezczynny ponad 15 minut jest usuwany, gdy jego proces nie żyje; starszy niż 7 dni zawsze. Nazwy niepasujące do wzorca nie są ruszane.
- `browserSelection` i `browserProblem`: plik wykonywalny z `DANACO_TEST_BROWSER_EXECUTABLE` (ignorowany w projekcie), nazwa z `DANACO_TEST_BROWSER` albo konfiguracji; dopuszczalne są tylko `chromium`, `chrome` i `msedge`, bo tylko je można ograniczyć do dozwolonych adresów.

## Nie zrobione w tym module

Runner poleceń testowych, logowanie przez skrypty i format specyfikacji (`spec-format`) nie są częścią tego PR. Wybór wstrzykiwany jest przez `ToolsEnvironment` (korzeń danych, katalog domowy, sprawdzenie „w projekcie”), więc nie zależy od konkretnego układu katalogów.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
