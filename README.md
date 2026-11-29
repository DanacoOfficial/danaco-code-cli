<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!--
<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.png">
  <img src=".github/assets/banner.png" alt="Danaco Code" width="100%">
</picture>
</p>

> **About.** Danaco Code: terminal application of the Danaco agent — sectors, architecture, build and product tests. Part of [Danaco Official](https://github.com/DanacoOfficial), owned by Danaco Holding Group sp. z o.o. The documentation below is written in Polish.

Dokument:         README — przegląd produktu Danaco Code
Odpowiedzialność: Dokument przedstawia przeznaczenie, zasady, architekturę sektorów, wymagania oraz sposób budowy i testowania produktu Danaco Code.
Zależności:       Dokumentacja sektorów w katalogu docs.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Danaco Code

Danaco Code jest agentowym środowiskiem programistycznym przeznaczonym do pracy inżynierskiej prowadzonej przez model.

- Producent: Danaco Official (Danaco Holding Group Sp. z o.o.)
- Model: Danaco Agent [danaco-agent-5-0]
- Komponenty: Danaco Agent SDK (klient potoku) oraz Danaco Code CLI (powłoka)
- Wydania: Linux oraz Windows x64
- Wersja: 1.1.0
- Licencja: własnościowa (zobacz `LICENSE`)

## Zasady

- Konfiguracja pozostaje wyłącznie w przestrzeni nazw `DANACO_*` i jest odczytywana w grupach (`DANACO_CODE_CLI_<GRUPA>`, `DANACO_<GRUPA>_<KLUCZ>`). Nagłówki `anthropic-*` występują wyłącznie w wywołaniu kierowanym do usługi nadrzędnej.
- Żądania modeli, programy Danaco, przekazywanie plików i komponenty trafiają wyłącznie do jednego interfejsu danaco-code, którego adres jest wartością produktu (`DANACO_CODE_API_URL` nadpisuje ją dla administratora i testów); każde żądanie niesie token użytkownika Danaco. Surowe nazwy modeli nie występują ani w kodzie, ani w interfejsie.
- Potok API oraz uwierzytelnianie auth-tokenem stanowią niezmiennik bajtowy. Jedynym rozszerzeniem potoku jest inteligentny podział prompt-cache na segmenty: stabilny, pośredni i zmienny.
- Kod nie zawiera wartości zakodowanych na stałe; wszystkie wartości pochodzą z konfiguracji i podlegają edycji.

## Architektura

Danaco Code CLI dzieli się na sektory umieszczone w katalogu `src/`.

Rdzeń i potok:

- `sdk/` — klient Danaco Agent SDK: transport z ponowieniami i limitem czasu, dekoder SSE, akumulator wiadomości strumienia, obsługa nagłówków oraz kanoniczna serializacja treści, która zachowuje niezmiennik bajtowy prefiksu pamięci podręcznej.
- `core/` — rdzeń sesji: katalog modeli, wycena i księga kosztów, okno kontekstu wraz z kompaktacją, dziennik żądań, magazyn treściowo-adresowany, szyna zdarzeń oraz graf derywacji sesji.
- `cache/` — inteligentny podział prompt-cache: rozmieszczanie znaczników, polityka czasu życia 5 minut oraz 1 godziny, księga oszczędności, segmenty stabilny, pośredni i zmienny oraz hak żądania.
- `auth/` — logowanie użytkownika Danaco: logowanie urządzenia (`login`, `logout`, `status`), długotrwałe tokeny (`setup-token`), klucz dostępu (`access-key`), magazyn poświadczeń w magazynie kluczy systemu albo w zaszyfrowanym pliku oraz odnawianie tokenu przed wygaśnięciem.
- `config/` — rejestr zmiennych środowiskowych w grupach `DANACO_*` wraz z walidacją i inspekcją.
- `shared/` — elementy wspólne: `Result`, zegar, identyfikatory, zdarzenia, mechanizm backoff, zapis atomowy oraz blokada pliku.

Sterowanie i bezpieczeństwo:

- `permissions/` — bramka uprawnień: tryby (`default`, `plan`, `acceptEdits`, `dontAsk`, `auto`, `bypassPermissions` oraz wewnętrzny `bubble`, z aliasem `manual`), reguły ze specyfikatorem pochodzące z warstw ustawień, zakres katalogów, narzędzia MCP, klasyfikator bezpieczeństwa i tryb auto, a także aktualizacje oraz sugestie. Opis szczegółowy zawiera `docs/permissions.md`.
- `hooks/` — ogólny system hooków: dyspozytor, rejestr oraz hooki użytkownika i projektu z plików ustawień (`danaco.settings.json`, klucz `hooks`).
- `plan/` — tryb planu wymagający akceptacji operatora.
- `memory/` — pamięć oraz instrukcje projektu w plikach `DANACO.md`.

Agenci i przepływ:

- `agents/` — agenci pracujący w tle: cykl życia, menedżer, demon sterujący z gniazdem, budżety, role oraz tory uruchomienia.
- `workflow/` — orkiestracja: drzewo węzłów, pętle, warunki stopu, wznowienie oraz kontrola jakości.
- `view/` — kontrakt widoku oraz model widoku interfejsu.

Powłoka i integracje:

- `engine/` — składanie sektorów w sesję: ustawienia, logowanie, klient API, narzędzia objęte kontrolą uprawnień, plan pamięci podręcznej, historia rozmowy oraz pętla tury.
- `terminal/` — rozruch sesji terminala, host poleceń rozpoczynających się od ukośnika oraz odczyt wiersza z możliwością wybudzenia.
- `api/` — adres interfejsu danaco-code, ścieżki usług z umowy oraz sesja Code CLI wobec interfejsu.
- `service/` — tryb usługi: protokół NDJSON, żądania, wyniki, uprawnienia oraz sterowanie sesją.
- `commands/` — rejestr oraz wbudowane polecenia rozpoczynające się od ukośnika.
- `skills/` — wczytywanie umiejętności z katalogów zawierających plik `SKILL.md` oraz narzędzie `Skill`.
- `programs/` — połączenia z programami Danaco: konfiguracja, klient stdio oraz konektory.

Narzędzia wbudowane znajdują się w katalogu `src/tools/` i obejmują: `files`, `git`, `shell`, `web`, `vm`, `lsp`, `cron`, `tasks`, `session`, `agents` oraz `core`, który stanowi wspólną warstwę narzędzi (maskowanie sekretów, obsługa nadwyżki wyniku oraz środowisko wykonania).

Punktem wejścia jest `src/cli.ts`.

## Stan

Danaco Code CLI jest złożony w uruchamialny interfejs wiersza poleceń. Punkt wejścia `src/cli.ts` startuje bezpośrednio: loguje użytkownika Danaco (`login`, `logout`, `status`, `setup-token`, `access-key`), tworzy sesję, montuje narzędzia w rejestrze, wiąże hooki użytkownika, podłącza widok oraz polecenia rozpoczynające się od ukośnika i ustanawia połączenie MCP z programami Danaco przez interfejs danaco-code. Obsługuje `--version`, tryb wydruku, tryb usługi oraz wznowienie poleceniem `--resume <id>`. Adres interfejsu danaco-code jest dziś pusty, więc Code CLI zgłasza komunikat „brak adresu interfejsu danaco-code (do dokończenia)” (opis w `docs/api-address.md`).

## Wymagania

- Bun w wersji co najmniej 1.4.0 jako środowisko uruchomieniowe oraz menedżer pakietów.
- TypeScript w trybie `strict`, bez emisji (`tsc --noEmit`).

## Budowa i testy

    bun install
    bun src/cli.ts --version   # punkt wejścia
    bun run typecheck          # kontrola typów (tsc -p tsconfig.json)
    bun test                   # testy jednostkowe wraz z pokryciem
    bun run format             # formatowanie (biome)

## Struktura

    src/        kod Code CLI (sektory wymienione powyżej)
    tests/      testy jednostkowe odwzorowujące strukturę katalogu src/
    docs/       dokumentacja sektorów
    package.json · tsconfig.json · bunfig.toml · LICENSE

## Dokumentacja użytkownika

| Dokument | Zakres |
|---|---|
| `docs/installation.md` | instalacja, plik wykonywalny per system i komponenty |
| `docs/login.md` | logowanie użytkownika Danaco: login, logout, status, setup-token, access-key, magazyn poświadczeń |
| `docs/api-address.md` | jeden adres interfejsu danaco-code, ścieżki usług z umowy i stan „do dokończenia” |
| `docs/hooks.md` | hooki użytkownika i projektu z plików ustawień |
| `docs/self-update.md` | samoaktualizacja i kanał wydań |
| `docs/execution-targets.md` | cele wykonania: lokalny, SSH z kaskadą i chmura Danaco |
| `docs/virtual-machines.md` | maszyny wirtualne lokalne i migawki |
| `docs/mcp-serve.md` | serwer MCP (`danaco-code mcp serve`) |
| `docs/telemetry.md` | telemetria i jej wyłączenie |
| `docs/session-portability.md` | przenośność sesji między hostami i systemami |

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->
