<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           README.md -->
<!-- Responsibility:   Dokumentuje wspólne repozytorium Danaco Code CLI: Code CLI SDK/CLI, aplikację CLI, aplikację desktop i kontrakt połączenia desktopu z Code CLI. -->
<!-- Dependencies:     brak -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.png">
  <img src=".github/assets/banner.png" alt="Danaco Code CLI" width="100%">
</picture>
</p>

> **O projekcie.** Danaco Code CLI: wspólne repozytorium Code CLI SDK/CLI i aplikacji desktop agentowego środowiska programistycznego Danaco Code. Część [Danaco Official](https://github.com/DanacoOfficial), własność Danaco Holding Group Sp. z o.o. Dokumentacja jest po polsku.

# Danaco Code CLI

Danaco Code jest agentowym środowiskiem programistycznym przeznaczonym do pracy inżynierskiej prowadzonej przez model. Repozytorium jest
monorepo z jednym Code CLI i dwiema aplikacjami:

- **Code CLI SDK/CLI** w `packages/`: pętla agenta, narzędzia, sesje, uprawnienia, pamięć, klient bramy API i tryb usługi (protokół `stream-json`);
- **aplikacja CLI** w `apps/cli`: punkt wejścia wiersza poleceń i interfejs terminalowy;
- **aplikacja desktop** w `apps/desktop`: szkielet aplikacji okienkowej łączącej się z Code CLI przez kontrakt z `contracts/`.

## Status

Wersja `1.1.0`, przed pierwszym wydaniem. Profil projektu: `wieloskladnikowy`. Projekt jest prowadzony według standardu projektów Danaco.
Aplikacja desktop jest szkieletem: łączy się z Code CLI, wymienia komunikaty zgodne z kontraktem i ma test połączenia; pełna budowa aplikacji
jest osobnym zadaniem.

## Układ repozytorium

| Ścieżka | Przeznaczenie |
|---|---|
| `apps/cli/` | Danaco Code CLI: `src/cli.ts` (punkt wejścia), `src/terminal/` (interfejs terminalowy), testy w `tests/` |
| `apps/desktop/` | szkielet aplikacji desktop (Electron): klient Code CLI, proces główny, okno, testy połączenia |
| `packages/shared/` | elementy wspólne: wyniki, błędy, kolejki, zapis atomowy, blokady plików |
| `packages/config/` | konfiguracja: moduł środowiska, wykaz zmiennych `DANACO_CODE_CLI_*`, ustawienia, cele wykonania, platforma |
| `packages/crypto/` | podpisy, skróty, magazyn zaufanych kluczy, pęk kluczy systemu |
| `packages/sdk/` | klient bramy API: komunikaty, strumienie, ponawianie, zużycie tokenów |
| `packages/engine/` | Code CLI: sesje, narzędzia, uprawnienia, pamięć, agenci, tryb usługi |
| `packages/protocol/` | typy i walidacja komunikatów kontraktu desktop–Code CLI, generowane z `contracts/` |
| `services/` | usługi serwerowe; obecnie brak (opis w `services/README.md`) |
| `contracts/` | jedno źródło prawdy komunikacji desktop–Code CLI: schematy, przykłady, wersjonowanie |
| `deploy/` | opis budowy i wydania (`deploy/README.md`) |
| `docs/` | dokumentacja: funkcje produktu, architektura, decyzje, zasady pracy w `docs/conventions/` |
| `tests/` | testy przekrojowe: `integration/` (budowa, kontrole repozytorium), `e2e/`, `support/` |
| `tools/` | narzędzia: `build/` (budowa plików wykonywalnych i wydanie), `config/` (wzór `.env.example`), `standard/` i `verify/` (kontrole) |
| `.githooks/` | haki `pre-commit` i `pre-push` |
| `.env.example` | wzór zmiennych środowiska generowany z wykazu |

Zależności między składnikami: `apps/*` zależy od `packages/*`, `contracts/`; `packages/*` zależy od `packages/*`, `contracts/`; `contracts/` bez zależności.
Importy między pakietami mają postać `@danaco-code-cli/<pakiet>/<ścieżka w src>` (mapowanie w `tsconfig.json`).

## Wymagania

- Bun w wersji co najmniej 1.4.0 (środowisko uruchomieniowe, menedżer pakietów i uruchamianie testów).
- Python 3 do kontroli standardu (`tools/standard`), gitleaks do skanu sekretów.
- Electron do uruchomienia aplikacji desktop (opis w `apps/desktop/README.md`).

## Szybki start

```text
bun install                         # zależności całego monorepo (hoisted)
bun run start -- --version          # Code CLI ze źródeł
bun run typecheck                   # kontrola typów (tsc)
bun test                            # wszystkie testy
bun run standard                    # kontrola standardu projektu (naruszeń ma być 0)
bun run build:exe                   # plik wykonywalny Code CLI dla bieżącego systemu
```

## Testy

Testy leżą przy składnikach (`packages/*/tests`, `apps/*/tests`) i w `tests/` (przekrojowe). Obowiązkowe dla każdej zmiany: `bun run typecheck`,
`bun test`, `bun run standard`. Test wymagający sieci: `tests/integration/build/fresh-host.test.ts` (pobiera zasoby mediów do `build/`).
Testy nie zostawiają plików w katalogu tymczasowym: każdy używa `mkdtemp` w `TMPDIR` i usuwa go po sobie.

## Zmienne środowiska

Zmienne produktu mają postać `DANACO_CODE_CLI_<NAZWA>`. Środowisko procesu czyta wyłącznie `packages/config/src/environment.ts`, a opis każdej
zmiennej (rodzaj, wartość domyślna, zakres, status wymaganej) jest w wykazie `packages/config/src/registry-data.ts`. Wzór bez wartości:
`.env.example`. Nazwy narzucone przez dostawcę Code CLI zachowują pierwotną postać; opis w `docs/environment.md`.

## Kontrole

- Hak `pre-commit`: `tools/standard/check-project-standard.py --staged` i gitleaks na indeksie.
- Hak `pre-push`: `tools/standard/check-project-standard.py --full` i gitleaks na wypychanym zakresie.
- Haki włącza polecenie `git config core.hooksPath .githooks`. Weryfikacja jest wyłącznie lokalna (bez GitHub Actions).

## Praca na kodzie

Gałęzie, commity, wydania i nazewnictwo opisują dokumenty w `docs/conventions/`, a zasady wkładu `CONTRIBUTING.md`. Zmiany trafiają do `main`
wyłącznie przez pull request.

## Dokumentacja

| Dokument | Zakres |
|---|---|
| `docs/architecture/monorepo.md` | układ monorepo, zależności i podział Code CLI |
| `docs/architecture/desktop-code-cli.md` | połączenie aplikacji desktop z Code CLI, kontrakt i wersjonowanie |
| `docs/adr/` | decyzje architektoniczne (wybór technologii desktop) |
| `docs/environment.md` | zmienne środowiska i nazwy narzucone przez dostawcę Code CLI |
| `docs/installation.md` | instalacja, plik wykonywalny per system i komponenty |
| `docs/login.md` | logowanie użytkownika Danaco: login, logout, status, setup-token, access-key |
| `docs/api-address.md` | adres interfejsu danaco-code i ścieżki usług z umowy |
| `docs/hooks.md` | hooki użytkownika i projektu z plików ustawień |
| `docs/self-update.md` | samoaktualizacja i kanał wydań |
| `docs/execution-targets.md` | cele wykonania: lokalny, SSH z kaskadą i chmura Danaco |
| `docs/virtual-machines.md` | maszyny wirtualne lokalne i migawki |
| `docs/mcp-serve.md` | serwer MCP (`danaco-code mcp serve`) |
| `docs/telemetry.md` | telemetria i jej wyłączenie |
| `docs/session-portability.md` | przenośność sesji między hostami i systemami |
| `docs/release-plan.md` | zakres wydania 1.0.0, wymagania blokujące publikację, prace i kryteria odbioru |
| `docs/functional-parity.md` | wykaz funkcji wymaganych dla zgodności Code CLI ze stanem w kodzie i wymaganą pracą |

## Bezpieczeństwo

Podatności zgłasza się prywatnie według `SECURITY.md`; nie zakłada się w tym celu publicznego zgłoszenia.

## Licencja

Wszelkie prawa zastrzeżone, Danaco Holding Group Sp. z o.o. Warunki zawiera plik `LICENSE`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
