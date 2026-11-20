<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Danaco Code

Agentowe środowisko programistyczne nowej generacji.

- Producent: Danaco Official (Danaco Holding Group Sp. z o.o.)
- Model: Danaco Agent [danaco-agent-5-0]
- Komponenty: Danaco Agent SDK (klient potoku) oraz Danaco Code CLI (powłoka)
- Wydania: Linux, Windows x64
- Wersja: 1.1.0
- Licencja: własnościowa (zob. `LICENSE`)

## Zasady
- Konfiguracja wyłącznie w przestrzeni `DANACO_*`, czytana przez grupy (`DANACO_CODE_CLI_<GRUPA>`, `DANACO_<GRUPA>_<KLUCZ>`); nagłówki `anthropic-*` występują wyłącznie w wywołaniu upstreamu.
- Przydział modeli przez krótkie oznaczenia na bramie `127.0.0.1:18480`; surowe nazwy modeli nie występują w kodzie ani w interfejsie.
- Potok API i uwierzytelnianie auth-tokenem: niezmiennik bajtowy. Jedyne ulepszenie potoku to inteligentny podział prompt-cache (segmenty T0/T1/T2).
- Zero stałych zaszytych w kodzie — wartości pochodzą z konfiguracji i są edytowalne.

## Architektura
Silnik dzieli się na sektory w `src/`.

Rdzeń i potok:
- `sdk/` — klient Danaco Agent SDK: transport z ponowieniami i limitem czasu, dekoder SSE, akumulator wiadomości strumienia, nagłówki, kanoniczna serializacja treści (niezmiennik bajtowy prefiksu cache).
- `core/` — rdzeń sesji: katalog modeli, wycena i księga kosztów, okno kontekstu i kompaktacja, dziennik żądań, magazyn treściowo-adresowany, szyna zdarzeń, graf derywacji sesji.
- `cache/` — inteligentny podział prompt-cache: rozmieszczanie znaczników, polityka TTL 5m/1h, księga oszczędności, segmenty T0/T1/T2, hak żądania.
- `auth/` — poświadczenia i auth-token: OAuth PKCE, dostawca tokenu z odświeżaniem, magazyn z prawami 0600, redakcja sekretów, poświadczenie sesji bramy.
- `config/` — rejestr zmiennych środowiska w grupach `DANACO_*` z walidacją i inspekcją.
- `shared/` — elementy wspólne: `Result`, zegar, identyfikatory, zdarzenia, backoff, zapis atomowy, blokada pliku.

Sterowanie i bezpieczeństwo:
- `permissions/` — bramka uprawnień: tryby (`default`, `plan`, `acceptEdits`, `dontAsk`, `auto`, `bypassPermissions` oraz wewnętrzny `bubble`; alias `manual`), reguły ze specyfikatorem z warstw ustawień, zakres katalogów, narzędzia MCP, klasyfikator bezpieczeństwa i tryb auto, aktualizacje i sugestie. Opis: `docs/permissions.md`.
- `hooks/` — framework hooków oraz katalog wbudowanych hooków Danaco (`dcc_*`) i ich handlery.
- `plan/` — tryb planu z akceptacją operatora.
- `memory/` — pamięć i instrukcje projektu (pliki `DANACO.md`).

Agenci i przepływ:
- `agents/` — agenci pracujący w tle: cykl życia, menedżer, demon sterujący z gniazdem, budżety, role, tory uruchomienia.
- `workflow/` — orkiestracja: drzewo węzłów, pętle, warunki stopu, wznowienie, kontrola jakości.
- `view/` — kontrakt widoku i model widoku interfejsu.

Powłoka i integracje:
- `engine/` — składanie sektorów w sesję: ustawienia, logowanie, klient API, narzędzia z kontrolą uprawnień, plan cache, historia rozmowy i pętla tury.
- `gateway/` — brama lokalna wbudowana w CLI: rejestr kont, pula z rotacją, limity, pomiar zużycia i dzienniki.
- `launcher/` — rozruch: plik uruchomienia, profile, argumenty wiersza poleceń, katalog sesji, host poleceń „/” i konfiguracja systemowa sesji.
- `service/` — tryb usługi: protokół NDJSON, żądania, wyniki, uprawnienia i sterowanie sesją.
- `commands/` — rejestr i wbudowane polecenia „/”.
- `skills/` — wczytywanie umiejętności (katalogi z plikiem `SKILL.md`) i narzędzie `Skill`.
- `programs/` — połączenia z programami Danaco: konfiguracja, klient stdio i konektory.

Narzędzia wbudowane (`src/tools/`): `files`, `git`, `shell`, `web`, `vm`, `lsp`, `cron`, `tasks`, `session`, `agents` oraz `core` — wspólna warstwa narzędzi (polityka ścieżek chronionych, maskowanie sekretów, nadwyżka wyniku, środowisko wykonania).

Punkt wejścia: `src/cli.ts`.

## Stan
Silnik jest złożony w uruchamialne CLI. Wszystkie sektory są zaimplementowane jako biblioteki wraz z testami, a launcher składa je w całość: rozruch bramy lokalnej, utworzenie silnika, montaż narzędzi w rejestrze, wiązanie hooków, podłączenie widoku i poleceń „/” oraz most MCP do programów Danaco. Punkt wejścia `src/cli.ts` prowadzi sesję ponad launcherem (`--version`, tryby, polecenia „/”, wznowienie `--resume <id>`). Potok API wstrzykuje sankcjonowaną tożsamość w pierwszy blok `system` na torze subskrypcyjnym (niezmiennik bajtowy) i egzekwuje kontrakt wersji API. Kontrola typów przechodzi bez błędów, a pełny zestaw testów jest zielony z jednym znanym wyjątkiem: scenariusz „session scenario” w `tests/hooks/work-mode/event-wiring.test.ts` zależy od środowiska sesji i może kończyć się niepowodzeniem.

## Wymagania
- Bun ≥ 1.4.0 (środowisko uruchomieniowe i menedżer pakietów)
- TypeScript w trybie `strict`, bez emisji (`tsc --noEmit`)

## Budowa i testy
    bun install
    bun src/cli.ts --version   # punkt wejścia
    bun run typecheck          # kontrola typów (tsc -p tsconfig.json)
    bun test                   # testy jednostkowe z pokryciem
    bun run format             # formatowanie (biome)

## Struktura
    src/        kod silnika (sektory jak wyżej)
    tests/      testy jednostkowe (lustro struktury src/)
    docs/       dokumentacja sektorów
    package.json · tsconfig.json · bunfig.toml · LICENSE
