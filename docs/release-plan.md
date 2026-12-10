<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/release-plan.md -->
<!-- Responsibility:   Określa zakres wydania 1.1.1 Danaco Code, stan wyjściowy, wymagania blokujące publikację, kolejne prace z kryteriami odbioru oraz otwarte decyzje. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Plan wydania 1.1.1
Odpowiedzialność: Dokument określa zakres pierwszego wydania publicznego Danaco Code (Code CLI, aplikacja CLI, aplikacja desktop, elementy chmury Danaco), stan wyjściowy repozytorium, wymagania blokujące publikację, prace w kolejności wykonania wraz z kryteriami odbioru oraz decyzje pozostające do podjęcia.
Zależności:       Moduły packages/engine/src/api/endpoint.ts, packages/engine/src/cloud/endpoint.ts, packages/engine/src/components/distribution.ts, apps/cli/src/terminal/slash.ts, apps/desktop, tools/build oraz test tests/integration/pending/pending.test.ts.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Plan wydania 1.1.1

Dokument określa zakres pierwszego wydania publicznego Danaco Code i wszystkie prace konieczne do jego publikacji.
Każda praca ma kryterium odbioru; wydanie następuje po spełnieniu wszystkich kryteriów z sekcji 4.

## 1. Zakres wydania 1.1.1

| Pozycja | Ustalenie |
|---|---|
| Składniki | Code CLI (`packages/`), aplikacja CLI (`apps/cli`), aplikacja desktop (`apps/desktop`) |
| Systemy | Linux x64 i Windows x64; plik wykonywalny, paczki komponentów i instalator desktop dla obu systemów; pozostałe systemy i architektury poza zakresem 1.1.1, decyzja o nich zapada po wydaniu |
| Chmura Danaco | w zakresie: Danaco Environments (`/v1/code/environments`, `/v1/code/sessions`), program wykonawczy na maszynach Danaco (`/v1/code/runners`), kanały (`/v1/code/channels`), sterowanie zdalne i klient na telefon |
| Brama danaco-code | osobny projekt poza tym repozytorium; to repozytorium obejmuje wyłącznie Code CLI SDK/CLI i aplikacje, korzysta z bramy przez umowę interfejsu z `docs/api-address.md`, a katalog `services/` pozostaje pusty |
| Okna oceniające `subcor` i `subver` | domyślnie włączone; konfigurowalne przez użytkownika: włączenie, sposób uruchamiania i częstotliwość ocen |
| Nazwy modeli | użytkownik widzi wyłącznie oznaczenia modeli Danaco; oznaczenia modeli dostawcy nie występują w wyjściu terminala, protokole usługi, zdarzeniach, plikach sesji ani komunikatach błędów |
| Język komunikatów | angielski domyślnie, polski obsługiwany; komunikaty jako klucze katalogów `packages/i18n/messages/en.json` i `pl.json`; wybór: `DANACO_CODE_CLI_LANGUAGE`, ustawienie `language`, `LC_ALL`, `LC_MESSAGES`, `LANG` |
| Zmienne środowiska | wyłącznie `DANACO_CODE_CLI_*`; warstwa zgodności z nazwami innych produktów (`vendor-variables.ts`, `withLegacyEnv`) usunięta |
| Zgodność funkcji silnika | szablony agentów, tool runner i strumieniowanie w SDK, liczenie tokenów, wtyczki i mody z hookami wywołań narzędzi, testy całościowe w przeglądarce, skille wbudowane, synchronizacja systemu projektowego, zespół kontekstów i rozszerzony tryb planu (sekcja 4.10) |

## 2. Stan wyjściowy

| Kontrola | Wynik |
|---|---|
| `bun run typecheck` | 0 błędów |
| `bun test` | 4093 testy w 439 plikach: 4082 zaliczone, 0 niezaliczonych, 1 pominięty (obraz qemu), 10 pozycji „do dokończenia” |
| Pokrycie testami | 78,51% wierszy, 71,59% funkcji; 342 z 1077 plików poniżej 80% wierszy, najniższe wartości w `packages/engine/src/tools/native` |
| `bun run standard` | 0 naruszeń |
| `bun run contracts:check`, `bun run embed:check` | zgodne |
| Test czystej maszyny (Linux x64, plik 139 MB) | zaliczony; rozpoznawanie tekstu CER 0–2,01%, rozpoznawanie mowy WER 2,0–16,5% |
| `bun audit` | 8 podatności pakietu `adm-zip` (5 o wadze high, 3 o wadze moderate), zależność przechodnia `onnxruntime-node` |
| `bun outdated` | `@types/bun` 1.4.4, dostępna 1.4.5 |
| gitleaks na historii | 31 trafień w 14 rewizjach; stałe testowe oraz identyfikator klienta OAuth w dawnym pliku `src/auth/endpoints.ts` |

Próba całościowa na lokalnej usłudze zgodnej z umową interfejsu (`tests/support/danaco-code-api.ts`) potwierdza działanie
ścieżki: `login`, `status`, tryb wydruku tekstowy i JSON, `setup-token --list`, tryb usługi `stream-json`, `logout`.
Okno aplikacji desktop nawiązuje połączenie z Code CLI i pokazuje wersję Code CLI, wersję kontraktu, model i sesję.

## 3. Wymagania blokujące publikację

| Nr | Wymaganie | Miejsce |
|---|---|---|
| B1 | Adres bazowy istniejącej bramy danaco-code wpisany w stałej `PRODUCT_API_URL` | `packages/engine/src/api/endpoint.ts` |
| B2 | Klucz publiczny podpisu komponentów wpisany w stałej `COMPONENTS_PUBLIC_KEY` i paczki komponentów opublikowane przez bramę | `packages/engine/src/components/distribution.ts` |
| B3 | Klucz publiczny wydawcy aktualizacji wbudowany w plik wykonywalny; dziś zaufane klucze pochodzą wyłącznie ze zmiennych `DANACO_CODE_CLI_CRYPTO_TRUSTED_KEYS` i `DANACO_CODE_CLI_CRYPTO_TRUSTED_KEYS_DIR` | `packages/crypto/src/trust-store.ts`, `packages/engine/src/update` |
| B4 | Plik `NOTICE` z wykazem składników osób trzecich, ich wersji, licencji i źródeł oraz z tekstami licencji | `NOTICE` |
| B5 | Brak podatności o wadze critical i high w zależnościach | `package.json` |
| B6 | Oznaczenia modeli dostawcy usunięte z wyjścia produktu (pole `model_upstream`, pole `model` zdarzeń okien oceniających) | `packages/sdk/src`, `packages/engine/src/tools/native/sub-assist` |
| B7 | Elementy chmury Danaco dostępne: `MACHINE_RUNNER_DEPLOYED` i `PHONE_CLIENT_AVAILABLE` ustawione na prawdę, punkty `/v1/code/*` obsługiwane przez bramę | `packages/engine/src/cloud/endpoint.ts` |
| B8 | Aplikacja desktop w zakresie z sekcji 4.5 | `apps/desktop` |

## 4. Prace i kryteria odbioru

### 4.1. Porządek repozytorium

- Wymuszenie wersji `adm-zip` co najmniej 0.6.1 polem `overrides` w `package.json`.
- Podniesienie `@types/bun` do 1.4.5.
- Przegląd 31 trafień gitleaks; fałszywe trafienia trafiają do `.gitleaksignore` z uzasadnieniem.
- Wartość domyślna adresu wydań (`DANACO_RELEASES_URL`) wskazuje punkt dystrybucji Danaco zamiast adresu innego producenta.
- Komunikat braku adresu interfejsu (`API_URL_MISSING_MESSAGE`) bez dopisku „do dokończenia”.
- Usunięcie warstwy zgodności zmiennych środowiska (`packages/config/src/vendor-variables.ts`, `withLegacyEnv`).
- Wartość domyślna `DANACO_CODE_CLI_RELEASE_REPO` zgodna z organizacją `DanacoOfficial` (`tools/build/release.ts`, `docs/self-update.md`, `tests/integration/scripts/release.test.ts`).
- Opis pola `Version` w `docs/conventions/licensing.md` zgodny z nagłówkami plików (wersja bez daty).

Kryterium odbioru: `bun audit` bez podatności o wadze high i critical, gitleaks na historii bez trafień, `bun run standard` z wynikiem 0 naruszeń.

### 4.2. Aplikacja CLI i interfejs terminalowy

| Usterka | Miejsce | Wymagany stan |
|---|---|---|
| `/cost`, `/recap`, `/usage` pokazują koszt 0 i 0 tur; wykaz modeli jest pusty | `apps/cli/src/terminal/slash.ts` (pola `costUsd`, `turns`, `models`, `protocolVersion`, `hooks`) | wartości z księgi kosztów i stanu sesji |
| Komunikaty jako literały w kodzie | `apps/*/src`, `packages/*/src` | każdy komunikat dla użytkownika jako klucz katalogów `en` i `pl`; reguła standardu repozytorium odrzuca literał komunikatu |
| Baner wskazuje `/login` także zalogowanemu użytkownikowi | `apps/cli/src/cli.ts` | baner zależny od stanu poświadczenia |
| `mcp --help` kończy się błędem, `login --help` zwraca kod 2 | `packages/engine/src/programs/cli.ts`, obsługa poleceń logowania | opis użycia i kod 0 dla `--help` każdej podkomendy |
| Nieznane polecenie, na przykład `danaco-code doctor`, trafia do modelu jako wiadomość | `apps/cli/src/cli.ts` | podpowiedź najbliższej podkomendy przed wysłaniem do modelu |
| `/help` przewija się poza ekran | `apps/cli/src/terminal` | podział na strony albo grupy poleceń |
| Opis „Przeładowuje pluginów.” | `packages/engine/src/commands/builtin/more.ts` | „Przeładowuje pluginy.” |
| Obsługa klawisza Escape poprzedzającego tekst | `apps/cli/src/terminal/terminal-prompt.ts` | pierwszy znak tekstu nie ginie; próba w rzeczywistym terminalu Linux i Windows |
| Każda tura wysyła trzy żądania `/v1/messages` (sesja, `subcor`, `subver`) | konfiguracja okien oceniających | ustawienia włączenia, sposobu uruchamiania i częstotliwości ocen, opisane w wykazie zmiennych i w `/config` |

Kryterium odbioru: test sesji terminalowej w pseudoterminalu dla każdej pozycji tabeli; próba całościowa na lokalnej usłudze zgodnej z umową interfejsu w języku angielskim i polskim bez komunikatów spoza katalogów.

### 4.3. Połączenie z bramą danaco-code

Brama danaco-code powstaje w osobnym projekcie. Zakres tego repozytorium to umowa interfejsu po stronie Code CLI, test zgodności kontraktu i wpisanie adresu bramy po jej udostępnieniu.

- Przekazanie projektowi bramy umowy interfejsu (`docs/api-address.md`, `docs/danaco-code-gateway-contract.md`) obejmującej: logowanie urządzenia, tokeny, Messages ze strumieniowaniem, wykaz modeli, `/v1/code/mcp`, przekazywanie plików, manifest i paczki komponentów, manifest aktualizacji oraz punkty `/v1/code/environments`, `/v1/code/sessions`, `/v1/code/runners`, `/v1/code/channels`.
- Wpisanie adresu bramy w `PRODUCT_API_URL`.
- Test zgodności kontraktu uruchamiany na bramie testowej.

Kryterium odbioru: pozycje „brak adresu interfejsu danaco-code” i „brak elementu: punkt bramy” znikają z wyniku `tests/integration/pending/pending.test.ts`; próba całościowa przechodzi na bramie testowej.

### 4.4. Dystrybucja, podpisy i aktualizacje

- Para kluczy Ed25519 podpisu komponentów i para kluczy wydawcy aktualizacji; klucze prywatne w magazynie poświadczeń wydawcy, klucze publiczne w kodzie.
- Paczki komponentów dla Linux x64 i Windows x64 opublikowane przez bramę.
- Plik `deploy/release.conf` i kroki `deploy/steps/` dla elementów wydawanych na serwerze.
- Podpis kodu pliku wykonywalnego i instalatora dla Windows.
- Punkt dystrybucji pliku Code CLI dla hostów SSH innego systemu niż bieżące urządzenie.

Kryterium odbioru: test czystej maszyny przechodzi na rzeczywistym punkcie dystrybucji dla Linux i Windows; `/update` działa bez zmiennych konfiguracji kluczy; pozycje dystrybucji znikają z wykazu „do dokończenia”.

### 4.5. Aplikacja desktop

- Rozmowa z modelem ze strumieniowaniem odpowiedzi i widokiem wywołań narzędzi.
- Wybór katalogu roboczego, trybu wykonania i hosta SSH (pole `execution` żądania `initialize`, żądanie `list_ssh_hosts`).
- Zatwierdzanie działań według trybu uprawnień, ustawienia, logowanie i stan konta.
- Menu okna w języku komunikatów (angielski, polski) w miejsce domyślnego menu Electrona, ikona i identyfikacja wizualna Danaco.
- Pakiet `electron` jako zależność, instalatory Linux i Windows z podpisem, automatyczne aktualizacje.

Kryterium odbioru: testy całościowe okna w przeglądarce bez interfejsu z porównaniem zrzutów ekranu, kontrola dostępności według WCAG 2.2 AA, pozycja „aplikacja okienkowa nie wysyła jeszcze wyboru trybu i hosta SSH” znika z wykazu „do dokończenia”.

### 4.6. Chmura Danaco i sterowanie zdalne

- Program wykonawczy działający na maszynach Danaco; stała `MACHINE_RUNNER_DEPLOYED` ustawiona na prawdę.
- Klient na telefon obsługujący uruchamianie i przejmowanie sesji, wiadomości, zatwierdzenia i obecność; stała `PHONE_CLIENT_AVAILABLE` ustawiona na prawdę.
- Polecenia `--cloud`, `--teleport`, `/remote-env`, `remote-control` sprawdzone na bramie testowej.

Kryterium odbioru: wykaz „do dokończenia” w `tests/integration/pending/pending.test.ts` jest pusty; próba całościowa sesji w chmurze i przejęcia sesji z telefonu przechodzi.

### 4.7. Jakość

- Pokrycie wierszy co najmniej 80% dla każdego pakietu i co najmniej 90% dla modułów tożsamości, uprawnień, kryptografii i kontraktu desktop z Code CLI.
- Próg pokrycia sprawdzany w haku `pre-push`.

Kryterium odbioru: raport pokrycia `bun test` spełnia progi.

### 4.8. Wymagania prawne i dokumentacja użytkownika

- `NOTICE` z wykazem: pdfium, node-av-lgpl (LGPL), onnxruntime, sherpa-onnx, tesseract.js, ripgrep, modele PP-OCR, Tesseract, Parakeet TDT, Real-ESRGAN, głosy Piper, Electron; teksty licencji przy składnikach.
- Ocena zgodności dystrybucji składnika na licencji LGPL oraz licencji modeli głosów.
- Umowa licencyjna użytkownika, polityka prywatności i opis telemetrii.
- Przewodnik użytkownika w `docs/user/en` i `docs/user/pl`: instalacja, logowanie, pierwsza sesja, aplikacja desktop, chmura Danaco, sterowanie zdalne.

Kryterium odbioru: przegląd prawny zakończony bez zastrzeżeń; przewodnik pozwala nowemu użytkownikowi przejść instalację i pierwszą sesję bez innych materiałów.

### 4.9. Wydanie

- Wydanie kandydujące na kanale `beta`, próby akceptacyjne na Linux x64 i Windows x64.
- Przeniesienie na kanał `stable`: plik `SHA256SUMS`, podpisany manifest, notatki wydania, sekcja `## [1.1.1]` w `CHANGELOG.md`.

Kryterium odbioru: instalacja od zera, logowanie, sesja lokalna, sesja w chmurze, sterowanie zdalne i aktualizacja przechodzą na czystych maszynach Linux x64 i Windows x64.

### 4.10. Zgodność funkcji silnika

| Moduł | Zakres | Pakiet |
|---|---|---|
| Szablony agentów | plik `agent.md` z nagłówkiem (model, wysiłek, przepływy wieloagentowe, zestaw narzędzi), `environment.yaml` (sieć, dozwolone hosty), `session.yaml` (budżet, wiadomości startowe), przebiegi fazowe z limitem czasu | `packages/engine`, `packages/sdk` |
| SDK | tool runner z pętlą do zakończenia i limitem iteracji, strumieniowanie zdarzeń z akumulacją wiadomości, liczenie tokenów wiadomości | `packages/sdk` |
| Wtyczki i mody | rejestracja `register(on)`, hook `tool.call` jako łańcuch pośredników z odmową, panele, pasek, linia stanu, powiadomienia, polecenia ukośnikowe, stan interfejsu oparty na atomach | `packages/engine`, `packages/tui`, `packages/web-ui` |
| Testy całościowe w przeglądarce | specyfikacje Markdown w `.danaco-test/specs/`, runner w tle z raportem `report.html`, logowanie konta testowego z zapisem sesji, kontrola wywołań narzędzi przeglądarki, zatrzymanie procesów po wyjściu rodzica | `packages/engine` |
| Skille wbudowane | `run` i generator `run-<unit>` (tmux, serwer, przeglądarka), `verify`, projektowanie i diagramy artefaktów, wizualizacja danych z walidatorem palet, przewodnik konfiguracji, tworzenie wtyczek | `packages/engine` |
| Synchronizacja systemu projektowego | `/design-sync`: adaptery pakietu i Storybook, rozwiązywanie importów podglądów, wspólne receptury skrótów, różnica z projektem zdalnym, ponowna synchronizacja z werdyktem | `packages/web-ui`, `apps/cli` |
| Zespół kontekstów i tryb planu | `spawnContext`, `releaseContext`, `listContexts` ze stanem i kosztem; plan z równoległymi agentami eksploracji i agentem krytyki | `packages/engine` |

Kryterium odbioru: każdy moduł ma testy jednostkowe i test całościowy, komunikaty z katalogów `en` i `pl`, opis w dokumentacji użytkownika.

## 5. Kolejność prac

Połączenie z bramą (4.3) jest warunkiem prac 4.4, 4.6 i 4.9. Prace 4.1, 4.2, 4.5 i 4.7 nie zależą od bramy i biegną
równolegle. Przegląd prawny (4.8) kończy się przed wydaniem kandydującym.

## 6. Otwarte decyzje

| Decyzja | Wpływ |
|---|---|
| Adres publiczny bramy danaco-code i dostęp do bramy testowej, dostarczane przez projekt bramy | prace 4.3, 4.4, 4.6 |
| Kolejne systemy i architektury po wydaniu 1.1.1 (arm64, macOS); wydanie 1.1.1 obejmuje Linux x64 i Windows x64 | zakres wydań następnych, liczba paczek komponentów |
| Repozytorium i technologia klienta na telefon; decyzja zapada po ukończeniu Code CLI SDK/CLI | praca 4.6 |
| Certyfikat podpisu kodu dla Windows | prace 4.4 i 4.5 |

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
