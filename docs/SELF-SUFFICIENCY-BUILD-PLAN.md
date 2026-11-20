<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!--
Dokument:         Plan budowy samowystarczalnego Code CLI (danaco-code 1.1.0)
Odpowiedzialność: Dokument przedstawia plan budowy samowystarczalnego Code CLI w ośmiu obszarach funkcjonalnych wraz z przeglądem kompletności, mapą plików współdzielonych, blokadami infrastrukturalnymi i podziałem na etapy implementacji.
Zależności:       Moduły src/config, src/sdk, src/tools, src/hooks, src/launcher, src/session oraz planowane sektory src/transport, src/telemetry i src/crypto.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Plan budowy samowystarczalnego Code CLI (danaco-code 1.1.0)

Dokument przedstawia osiem obszarów funkcjonalnych planu budowy wraz z przeglądem kompletności,
uporządkowane w jeden backlog. Plan nie zmienia kodu. Repozytorium: `danaco-code` (katalog `src/`).

Reguły stałe dla całej budowy:
- Cel nadrzędny: jeden przenośny `danaco-code.exe` instalowalny na DOWOLNEJ maszynie
  (Windows/macOS/Linux), niezależny od serwera infrastruktury Danaco, adaptujący się do środowiska
  (lokalny host / chmura Danaco po sieci / zdalny host po SSH / świeży host z auto-provisioningiem).
- Zasada Danaco: zero stałych w kodzie — każda ścieżka, adres, poświadczenie i polecenie przez
  konfigurację `DANACO_*`; domyślne wartości neutralne per-OS (nie serwerowe).
- Zero atrap, zero zaślepek. Poświadczenia wyłącznie z magazynu sekretów wskazanego konfiguracją.

---

## 1. Cel docelowy Code CLI

Jeden plik wykonywalny `danaco-code.exe`, który:
1. Instaluje się na dowolnej maszynie bez żadnej stałej ścieżki serwerowej w kodzie.
2. Liczy wszystkie katalogi domyślne per-OS z katalogów użytkownika (APPDATA/LOCALAPPDATA na
   Windows, `$HOME/Library` i XDG na macOS, XDG na Linux, z fallbackiem `homedir()`).
3. Pracuje w dwóch profilach: `standalone` (domyślny, neutralny) oraz `server` (ścieżki serwerowe),
   z auto-detekcją przez `DANACO_PROFILE`.
4. Łączy się z bramą API jako konfigurowalnym URL zdalnym lub idzie wprost na `DANACO_AUTH_API_URL`.
5. Wykonuje polecenia i operacje plikowe na wybranym celu: lokalnie, w chmurze Danaco po sieci,
   na dowolnym hoście po SSH, z auto-provisioningiem świeżej maszyny.
6. Uruchamia subagentów zdalnie (`isolation=remote`) z realnym transportem i self-bootstrapem Code CLI.
7. Degraduje łagodnie warstwę guardów i katalog programów, gdy infrastruktury Danaco nie ma.
8. Dostarcza opcjonalną telemetrię, kryptografię/podpisy oraz brakujące narzędzia cyklu życia tury
   i kanału do użytkownika.

---

## 2. Tabela obszarów (waga i ryzyko)

| Obszar | Waga | Ryzyko | Zadania |
|--------|------|--------|---------|
| Niezależność od hosta — uniezależnienie od serwera infrastruktury Danaco, profil server/standalone, degradacja guardów | krytyczna | wysokie | 29 |
| Brama jako zdalny mini-serwer — adres bramy jako URL zdalny, praca bez bramy, model-resolving | wysoka | średnie | 9 |
| Zdalne wykonanie agentów + auto-provisioning + self-bootstrap na świeży host | krytyczna | wysokie | 19 |
| Cel wykonania przez SSH — warstwa transportu, rejestracja hosta, wybór celu pracy | krytyczna | wysokie | 25 |
| Maszyny wirtualne — local provisioning + chmura Danaco, neutralne defaulty, OS-aware akceleracja | wysoka | średnie | 15 |
| Obserwowalność i telemetria — nowy sektor `src/telemetry` (logi, metryki, traces, OTLP) | wysoka | średnie | 21 |
| Kryptografia, podpisy, tożsamość — nowy sektor `src/crypto` (weryfikacja, podpisy, keychain per-OS) | wysoka | średnie | 26 |
| Brakujące narzędzia — kanał agent→użytkownik, cykl życia tury, wyzwalacze zdalne | wysoka | średnie | 26 |
| **RAZEM (osiem obszarów)** | — | — | **170** |

Obszary dodatkowe wskazane w przeglądzie kompletności (podsekcja „Obszary pominięte”) nie są jeszcze
rozpisane na zadania per-plik i wymagają decyzji właściciela przed dekompozycją.

---

## 3. Obszary — stan, cel, zadania, sektory, klucze, testy

### Niezależność od hosta (waga: krytyczna, ryzyko: wysokie)

**Stan obecny (dowody plik:linia).** Code CLI jest silnie powiązany z konkretnym serwerem infrastruktury Danaco. Brak
centralnego resolvera katalogów zależnego od OS — jedyny neutralny wzorzec istnieje lokalnie w
`src/tools/native/vm/local/settings.ts:88-92` (storageRoot: XDG_DATA_HOME lub `$HOME/.local/share/danaco-code/vm`).
Mechanizm `DANACO_*` (`src/config/env.ts`, `src/config/registry.ts:124-132`, `defineGroup` w
`src/config/config.ts`) rozwiązuje fallbacki serwerowe. Twarde ścieżki i założenia tożsamości hosta:
- `src/config/registry-data.ts:1579` STANDARD_REPOS (ścieżka repozytorium w katalogu projektów serwera);
  `:4042` top-level `danaco-users/...`; `:4247` SINGLE_TEST_DATA_DIRECTORIES; `:4725`
  `/{host}/danaco-cache/accounts/{user}/agenci-w-tle`; `:7111` POWERSHELL_FALLBACK
  (ścieżka programu `pwsh` w katalogu programów serwera); `:7640` katalog `catalog` programów serwera;
  `:7652` NEXUS_HOST fallback (nazwa hosta serwera).
- `src/launcher/profiles.ts:14` SERVERS; `:30-36` localServer() rzuca ProfileError; `:39-41`
  storeDirectory; `:43-46` isServerStore; `:10` import hostname.
- `src/launcher/session-directory.ts:16-19` SESSION_PROJECTS; `:44` accountTmpdir; `:90` projekt
  domyślny projekt serwerowy.
- Guardy: `disk-guard.ts:47/:107/:113-116/:124-128`; `accounts-guard.ts:15`;
  `password.ts:70-73`; `computer-access-guard.ts:24`; `delete-guard.ts:18`; `config-guard.ts:50-58/:341`.
- Work-mode: `hook-rules-core.ts:88/:100-101/:218-219/:402-406`; `evidence.ts:48/:239/:242/:289`;
  `team.ts:69`; `decisions.ts:29`; `rules-files.ts:88-91`; `event-tool-protection.ts:26`;
  `event-wiring-prompt.ts:52`; `rules-parse.ts:109`; `command-exec.ts:273`.
- Programy/VM/gate/quality: `programs/settings.ts:9/:11/:49-50`; `vm/local/settings.ts:14-15`;
  `gate/required-review.ts:65`; `gate/programs-hook.ts:50`; `quality/single-test.ts:34/:359`;
  `quality/code-defects/keys.ts:37`.
Warstwa guardów i katalog programów nie mają przełącznika opcjonalności — zawsze aktywne.

**Cel.** Zero stałych ścieżek serwerowych. Katalogi domyślne per-OS z katalogów użytkownika. Dwa
profile (`standalone` domyślny, `server`) przez `DANACO_PROFILE` z auto-detekcją. Guardy i katalog
programów opcjonalne, degradują się łagodnie (no-op/allow bez błędu) bez infrastruktury Danaco.

**Zadania (29):**
1. `src/config/platform.ts` (nowy) — resolver katalogów per-OS: `dataHome()/configHome()/cacheHome()/stateHome()` z `process.platform`; win32 → LOCALAPPDATA (cache/state), APPDATA (config/data); darwin → `$HOME/Library/Application Support|Caches|Preferences`; linux → XDG z fallbackiem `$HOME/.local/...`; wszędzie ostatni fallback `homedir()`. Podkatalog `danaco-code`. Wzorzec z `vm/local/settings.ts:88-92`. Eksport `userDataRoot/userConfigRoot/userCacheRoot`.
2. `src/config/profile.ts` (nowy) — `profileMode(env)` server|standalone; auto: server tylko gdy hostname w znanych serwerach ORAZ istnieje katalog danych serwera. `isServerProfile()/isStandalone()`, `hasDanacoInfra(path)`. Lista serwerów z `DANACO_KNOWN_SERVERS` (pusta w standalone).
3. `src/config/registry-data.ts` (modyfikacja) — klucze DANACO_PROFILE, DANACO_DATA_ROOT, _CONFIG_ROOT, _CACHE_ROOT, _PROGRAMS_ROOT (fallbacki z platform.ts); `:1579` STANDARD_REPOS → cwd repo; `:4247` → [cacheHome]; `:4725` → `{cacheRoot}/accounts/{user}/agenci-w-tle`; `:7111` → PATH; `:7640` → `{programsRoot}/catalog`; `:7652` → pusty; aktualizacja opisów (2839-2841, 7512-7656).
4. `src/launcher/profiles.ts` (modyfikacja) — SERVERS z `DANACO_KNOWN_SERVERS`; standalone nie rzuca ProfileError; storeDirectory `userDataRoot()/danaco-code-cli`; isServerStore przez profileMode; usunąć zależność od hostname.
5. `src/launcher/session-directory.ts` (modyfikacja) — gałąź standalone (projekt `local`); accountTmpdir → os.tmpdir; projekt domyślny zależny od profilu; korzenie z `DANACO_SESSIONS_ROOT/cacheHome`.
6. `src/hooks/danaco/guards/disk-guard.ts` (modyfikacja) — DATA_ROOTS z `DANACO_DATA_ROOTS` (pusta w standalone); fallback → pierwszy root albo `/`; rulesFile z configHome; potwierdzić no-op w standalone.
7. `src/hooks/danaco/guards/accounts-guard.ts` (modyfikacja) — DEFAULT_ACCOUNTS_FILE → `configHome()/guards/accounts.conf` (`DANACO_ACCOUNTS_FILE`); brak pliku → degradacja zamiast RuntimeError (`:109`).
8. `src/hooks/danaco/guards/password.ts` (modyfikacja) — POLICY_FILE/HELPER/SERVERS na configHome/stateHome i pustą listę; brak helpera/polityki → brak wymogu hasła.
9. `src/hooks/danaco/guards/computer-access-guard.ts` (modyfikacja) — `DANACO_COMPUTER_NODES_FILE` z fallbackiem configHome; brak pliku → allow.
10. `src/hooks/danaco/guards/delete-guard.ts` (modyfikacja) — trash rm z `DANACO_TRASH_RM_PATHS`; standalone pusta lista.
11. `src/hooks/danaco/guards/config-guard.ts` (modyfikacja) — chronione katalogi i regex SERVER_CONFIGURATION zależne od profilu; standalone chroni configHome produktu.
12. `src/hooks/danaco/work-mode/hook-rules-core.ts` (modyfikacja) — SERVER_RULES_DIR/kill-switch na configHome/stateHome; serverName przez profileMode (bez hostname.includes); standalone bez manifestu.
13. `src/hooks/danaco/work-mode/evidence.ts` (modyfikacja) — polecenie_code_cli z `process.execPath/DANACO_CODE_CLI_BIN`; sessions root/cache → dataHome/cacheHome.
14. `src/hooks/danaco/work-mode/team.ts` (modyfikacja) — DEFAULT_EXPORT_DIRECTORY → `dataHome()/work-orders` (`DANACO_WORK_ORDERS_DIR`).
15. `src/hooks/danaco/work-mode/decisions.ts` (modyfikacja) — DIRECTORY_SYSTEM → `dataHome()/work-decisions` (`DANACO_WORK_DECISIONS_DIR`).
16. `src/hooks/danaco/work-mode/rules-files.ts` (modyfikacja) — wzorce deploy z `DANACO_PRODUCTION_PATHS`; standalone pusta.
17. `src/hooks/danaco/work-mode/event-tool-protection.ts` (modyfikacja) — PROGRAMS_DIRECTORY → `{programsRoot}/bin`; aktywne tylko gdy katalog istnieje.
18. `src/hooks/danaco/work-mode/event-wiring-prompt.ts` (modyfikacja) — REGISTRY_DIRECTORY → `{programsRoot}/catalog/registry`; standalone degraduje.
19. `src/hooks/danaco/work-mode/rules-parse.ts` (modyfikacja) — zaufane bin z `DANACO_TRUSTED_BIN_DIRS`; domyślnie `/usr/local/sbin,/usr/local/bin`.
20. `src/hooks/danaco/work-mode/command-exec.ts` (modyfikacja) — skill → `{programsRoot}/catalog/skills/`; brak katalogu → bez wiersza SKILL.md.
21. `src/tools/native/programs/settings.ts` (modyfikacja) — NEXUS_CATALOG/DEFAULT_EXCHANGE z `DANACO_PROGRAMS_ROOT/cacheHome`; standalone bez hosta serwerowego; katalog programów opcjonalny.
22. `src/tools/native/vm/local/settings.ts` (modyfikacja) — CATALOG_DIR/CATALOG_HOST z `DANACO_PROGRAMS_ROOT/DANACO_CATALOG_HOST`; storageRoot zostaje wzorcem.
23. `src/hooks/danaco/gate/required-review.ts` (modyfikacja) — DEFAULT_PATTERNS_DIRECTORY → `{programsRoot}/assets/wzorce`; brak → degradacja.
24. `src/hooks/danaco/gate/programs-hook.ts` (modyfikacja) — NEXUS_DIRECTORY → `{programsRoot}/catalog`; standalone no-op/allow.
25. `src/hooks/danaco/quality/single-test.ts` (modyfikacja) — DATA_DIRECTORIES → [cacheHome()]; rules path → configHome (`DANACO_WORK_RULES_FILE`).
26. `src/hooks/danaco/quality/code-defects/keys.ts` (modyfikacja) — STANDARD_REPOS → pusta/cwd (`DANACO_CODE_DEFECTS_STANDARD_REPOS`).
27. `src/tools/native/programs/stage.ts` (modyfikacja) — SSH/rsync tylko w trybie zdalnym server/cloud; standalone wyłącza tryb zdalny.
28. `src/tools/native/programs/precheck.ts, run.ts, access.ts` (modyfikacja) — katalog wyników z `DANACO_PROGRAMS_RESULTS_DIR` (neutralny, np. `program-results`); rsync/komunikaty tylko tryb zdalny.
29. `src/hooks/danaco/guards/index.ts + modules.ts + adapter.ts` (modyfikacja) — przełącznik opcjonalności guardów zależny od profileMode/hasDanacoInfra; `adapter.ts:65` nie traktuje hostname jako tożsamości serwera; jeden punkt kompozycji montujący guardy właściwe dla profilu.

**Nowe sektory:** `src/config/platform.ts`, `src/config/profile.ts`.
**Klucze DANACO_*:** DANACO_PROFILE, _KNOWN_SERVERS, _DATA_ROOT, _CONFIG_ROOT, _CACHE_ROOT, _PROGRAMS_ROOT, _DATA_ROOTS, _ACCOUNTS_FILE, _COMPUTER_NODES_FILE, _TRASH_RM_PATHS, _WORK_ORDERS_DIR, _WORK_DECISIONS_DIR, _PRODUCTION_PATHS, _TRUSTED_BIN_DIRS, _WORK_RULES_FILE, _CODE_CLI_BIN, _PROGRAMS_RESULTS_DIR, _CATALOG_HOST, _NEXUS_HOST, _CODE_DEFECTS_STANDARD_REPOS, _SESSIONS_ROOT, _SESSIONS_CACHE.
**Testy:** platform.ts (win32/darwin/linux + fallback homedir); profile.ts (auto-detekcja, hasDanacoInfra); launcher/profiles (standalone nie rzuca, storeDirectory neutralny); guards (degradacja do allow); programs (czytelny brak); regresja server-profile; grep kontrolny braku literałów ścieżek bezwzględnych infrastruktury serwerowej w `src` (bramka CI).

---

### Brama jako zdalny mini-serwer (waga: wysoka, ryzyko: średnie)

**Stan obecny.** Klient wymusza lokalną bramę pętli zwrotnej z twardym portem 18480 i schematem http.
`src/config/config.ts:10-13` grupa API_GATEWAY ADDRESS fallback `127.0.0.1`, PORT 18480; `:38` typ
`Config.gateway`; `:51-59` resolveConfig buduje url jako `http://` + ADDRESS + `:` + PORT (schemat na
stałe, url zawsze niepusty). `src/sdk/keys.ts:95` gatewayUrl typu string; `:175` gatewayUrl =
config.gateway.url; `:231-235` upstreamModel mapuje przedrostek. `src/sdk/gateway.ts:10-12` baseUrlFor
zwraca apiUrl ?? gatewayUrl; `:14-17` wireModel niewywoływany przy budowie ciała. `src/sdk/transport.ts:174`
#baseUrl. `src/sdk/client.ts:142`. `src/engine/keys.ts:11-14` komentarz z lokalną bramą. `registry-data.ts:213-224`
ADDRESS fallback 127.0.0.1 allowed loopback; `:503-512` PORT 18480. REMOTE_* (`:528-601`) to nasłuch
serwera bramy, nie URL klienta. `src/sdk/messages.ts:114,116,139,151` wysyła alias klienta.

**Cel.** Adres bramy po stronie klienta to pełny konfigurowalny URL zdalny bez domyślnej wartości
lokalnej. Bez bramy Code CLI idzie wprost na apiUrl. Model-resolving: przy połączeniu wprost nazwa
modelu mapowana na przedrostek dostawcy po stronie klienta; przez bramę alias bez zmian. Parametry
nasłuchu bramy (serwer) i URL bramy (klient) rozdzielone.

**Zadania (9):**
1. `src/config/config.ts` (modyfikacja) — dodaj URL i SCHEME (optional, bez domyślnej); ADDRESS/PORT bez fallbacku; resolveConfig wylicza url bez stałej; `Config.gateway` → `{address?, port?, url: string|undefined}`; usuń 18480.
2. `src/sdk/keys.ts` (modyfikacja) — gatewayUrl `string|undefined`; readSectorKeys przypisuje config.gateway.url; upstreamModel niezależny od bramy.
3. `src/sdk/gateway.ts` (modyfikacja) — baseUrlFor zwraca `string|undefined` bez fallbacku; nowa `resolveWireModel(model, keys, viaGateway)`; aktualizacja komentarza wireModel.
4. `src/sdk/messages.ts` (modyfikacja) — model przez resolveWireModel (create 110-116, stream 130-139, countTokens 122-124); upstreamModelFor dla pola model_upstream.
5. `src/sdk/transport.ts` (modyfikacja) — baseUrl = baseUrl ?? apiUrl ?? gatewayUrl; brak → DanacoError MISSING_BASE_URL; #baseUrl typu string po walidacji; przekazać informację czy baza to gatewayUrl.
6. `src/sdk/client.ts` (modyfikacja) — obsłuż undefined z baseUrlFor; czytelny błąd (podać DANACO_AUTH_API_URL albo DANACO_API_GATEWAY_URL).
7. `src/engine/keys.ts` (modyfikacja) — aktualizacja komentarza ENGINE; usuń lokalną bramę; MODEL alias klienta niezależny od hosta.
8. `src/config/registry-data.ts` (nowy wpis) — DANACO_API_GATEWAY_URL (string, bez domyślnej) i opcjonalny DANACO_API_GATEWAY_SCHEME.
9. `src/config/registry-data.ts` (modyfikacja) — ADDRESS/PORT bez domyślnych loopback z perspektywy klienta; popraw opisy „jedyne źródło adresu bramy”; zaznacz rozdział nasłuch-serwer vs URL-klient; weryfikuj spójność z DANACO_AUTH_API_URL.

**Klucze:** DANACO_API_GATEWAY_URL (nowa), _SCHEME (nowa), _ADDRESS, _PORT, DANACO_AUTH_API_URL, _MODEL_ALIAS_CLIENT_PREFIX, _MODEL_ALIAS_UPSTREAM_PREFIX, _REMOTE_ADDRESS/_REMOTE_PORT/_REMOTE_TLS_*.
**Testy:** config (url ustawiony/zbudowany/undefined, bez 18480); compat; transport (baseUrl z gateway/api, błąd gdy brak obu); client (bez bramy → apiUrl); sdk (model na drucie: alias vs przedrostek); auth (auth.url nadrzędny); nowy test resolveWireModel.

---

### Zdalne wykonanie agentów, auto-provisioning i self-bootstrap (waga: krytyczna, ryzyko: wysokie)

**Stan obecny.** Tryb `remote` to zaślepka. `agent-tool.ts:46` ISOLATIONS zawiera `remote`; `:277` pole
isolation; `:245-246` bezwarunkowy throw „unavailable” gdy remote i !REMOTE_ENABLE. `limits.ts:22`
REMOTE_ENABLE fallback false — jedyna zmienna remote. `launcher.ts:60` toStartParameters nie mapuje
remote (cicha degradacja do worktree=false). `runner.ts:233` jedyny Bun.spawn (zawsze lokalny);
`:57-69` launchRunner lokalny. `config.ts:54` CLI_COMMAND `danaco-code`; `:13` BASE_DIR_TEMPLATE
serwerowy. `start.ts:158-176/:144-155` tylko lokalnie. `agents/types.ts:14` IsolationMode bez remote.
`launcher/boot.ts:50-77` i `start.ts:86-147` rozruch zawsze lokalny. `registry-data.ts:180-189` tylko
DANACO_AGENT_REMOTE_ENABLE. Brak modułu SSH/scp/provision/bootstrap.

**Cel.** `isolation="remote"` realnie uruchamia subagenta na docelowym hoście przez wymienny transport
(local/cloud/ssh), a przy świeżym hoście Code CLI sam wykrywa środowisko, wysyła binarkę, instaluje i
bootstrapuje, po czym startuje agenta. Zero stałych; defaulty neutralne.

**Zadania (19):**
1. `src/agents/types.ts` (modyfikacja) — IsolationMode o `remote`; AgentSpec `remoteTarget?: RemoteTarget`.
2. `src/agents/shared-types.ts` (modyfikacja) — AgentToolInput pole `remote?`; eksport RemoteTarget.
3. `src/tools/agents/remote/transport.ts` (nowy) — port AgentTransport: probe/spawn/pushFile/exec/close; uchwyt zgodny z Bun.spawn.
4. `src/tools/agents/remote/local-transport.ts` (nowy) — implementacja dla hosta lokalnego (logika z runner.ts:233).
5. `src/tools/agents/remote/ssh-transport.ts` (nowy) — po SSH: spawn/exec przez `ssh`, pushFile przez `scp`/stream, probe przez `uname`; weryfikacja klucza hosta; parametry z DANACO_AGENT_REMOTE_*.
6. `src/tools/agents/remote/cloud-transport.ts` (nowy) — chmura Danaco po sieci; port sieciowy, aktywny po ustaleniu protokołu (blokada infra).
7. `src/tools/agents/remote/resolve.ts` (nowy) — resolveTransport(target, settings, env); auto: brak adresu→local, `user@host`→ssh, adres chmury→cloud.
8. `src/tools/agents/remote/provision.ts` (nowy) — ensureEngine idempotentny; probe, pushFile binarki (process.execPath/DANACO_AGENT_REMOTE_PUSH_BINARY_PATH), prawa, `--version`, lock.
9. `src/tools/agents/remote/config.ts` (nowy) — grupa TOOLS_AGENTS_REMOTE (TRANSPORT, HOST, PORT, USER, IDENTITY_FILE, KNOWN_HOSTS, HOST_KEY_CHECK, ENGINE_INSTALL_DIR, ENGINE_BINARY_NAME, PUSH_BINARY_PATH, BOOTSTRAP, REMOTE_CACHE_DIR, CONNECT_TIMEOUT_S, PROVISION_RUNTIME); eksport readAgentsRemoteSettings i agentsRemoteVariableNames.
10. `src/tools/agents/agent-tool.ts` (modyfikacja) — usuń throw `:245-246`; resolveTransport; „unavailable” tylko gdy nierozwiązywalne i REMOTE_ENABLE=false; buildSpec ustawia remote + RemoteTarget.
11. `src/tools/agents/launcher.ts` (modyfikacja) — toStartParameters mapuje remote (isolation/remoteTarget); createAgentLauncher przekazuje transport/target.
12. `src/tools/agents/start.ts` (modyfikacja) — StartParameters/buildRecord o isolation/remoteTarget; przed launchRunner ensureEngine; idempotencja i sprzątanie.
13. `src/tools/agents/runner.ts` (modyfikacja) — Bun.spawn `:233` → transport.spawn; launchRunner remote steruje transportem; runnerEnvironment o agentsRemoteVariableNames.
14. `src/tools/agents/store.ts` (modyfikacja) — AgentRecord o isolation i remoteTarget + mapowanie polskie + parser.
15. `src/tools/agents/config.ts` (modyfikacja) — BASE_DIR_TEMPLATE neutralny (HOME/data konta); CLI_COMMAND nadpisywany ensureEngine; agentsRemoteVariableNames do zakresu env tła.
16. `src/launcher/bootstrap.ts` (nowy) — ensureSelfInstalled(env): wykrycie katalogu instalacji, kopia binarki, utrwalenie konfiguracji, PATH; idempotentny, neutralny.
17. `src/launcher/boot.ts` (modyfikacja) — przed create() krok bootstrap/ensureEngine dla hosta zdalnego/świeżego; domyślnie bezczynny lokalnie.
18. `src/config/registry-data.ts` (modyfikacja) — wpisy wszystkich DANACO_AGENT_REMOTE_* (tab „Code CLI / Agenci w tle”), neutralne fallbacki, pole execution.
19. `src/tools/agents/index.ts` (modyfikacja) — wpięcie modułów remote/*; przekazanie jako zależności do agentTool/launchera.

**Nowe sektory:** `src/tools/agents/remote/`, `src/launcher/bootstrap.ts`.
**Klucze:** DANACO_AGENT_REMOTE_ENABLE, _TRANSPORT, _HOST, _PORT, _USER, _IDENTITY_FILE, _KNOWN_HOSTS, _HOST_KEY_CHECK, _ENGINE_INSTALL_DIR, _ENGINE_BINARY_NAME, _PUSH_BINARY_PATH, _BOOTSTRAP, _CACHE_DIR, _CONNECT_TIMEOUT_S, _PROVISION_RUNTIME, DANACO_TOOLS_AGENTS_BASE_DIR_TEMPLATE, _CLI_COMMAND.
**Testy:** remote-transport (resolveTransport, LocalTransport.spawn); remote-provision (ensureEngine idempotentny, lock); remote-isolation (remote nie rzuca gdy transport; rzuca bez); bootstrap (ensureSelfInstalled idempotentny); start/launcher (AgentRecord przenosi isolation/remoteTarget); aktualizacja spawn.test.

---

### Cel wykonania przez SSH (waga: krytyczna, ryzyko: wysokie)

**Stan obecny.** Model wykonania jest lokalny, brak warstwy wyboru celu. Jedyny punkt uruchamiania:
`src/tools/native/core/process.ts:351` runProcess (node:child_process). `executor.ts:717` #spawn, `:728`
runProcess z `cwd: this.#cwd`; kontrakt `contract.ts:320-344` SpawnRequest `:83-104` bez hosta.
Terminal `terminal/execute.ts` buildSpawn lokalny; `terminal/settings.ts` bez celu. Pliki na node:fs:
`files/write/common.ts:5`, `files/read.ts`, `write/write.ts:5`, delete. Istnieje pomocnik SSH dla VM:
`vm/local/ssh.ts` (connectionOptions 66-73, sshArguments 76-78, sshRun 87, copyFile scp, ensureSshKey 49)
na `LocalContext`/`SshTarget` — transport do VM, nie do dowolnego hosta. Izolacja remote jako stub:
`shared-types.ts:18`, `agent-tool.ts:245-246`, `limits.ts:22`. `permissions/keys.ts:103` ssh jako nazwa
programu. Nazwy serwerów `profiles.ts:14`.

**Cel.** Code CLI wykonuje polecenia i operacje plikowe na celu wskazanym przez użytkownika: lokalnie
(domyślnie), w chmurze Danaco, na dowolnym hoście po SSH, z auto-provisioningiem. `context.spawn` i
operacje plikowe narzędzi kierują się na wybrany transport bez zmian w logice narzędzi. Cel wybierany i
rejestrowany przez DANACO_* oraz narzędzie przełączania. Izolacja remote przestaje być stubem.

**Zadania (25):**
1. `src/transport/transport.ts` (nowy) — interfejs ExecutionTransport (kind, spawn, fs: readFile/writeFile/stat/list/remove/mkdir/exists/realpath); typ TargetDescriptor; reeksport SpawnRequest/SpawnOutcome.
2. `src/transport/local.ts` (nowy) — LocalTransport: spawn→runProcess, fs→node:fs (bez zmian zachowania).
3. `src/transport/ssh.ts` (nowy) — SshTransport niezależny od LocalContext; uogólnione helpery z vm/local/ssh.ts; spawn owija argv w `ssh -T`, mapuje cwd na remoteCwd, strumieniuje onLine, honoruje timeoutMs/signal; fs przez sftp/scp; uwierzytelnienie kluczem (IdentitiesOnly, BatchMode, StrictHostKeyChecking=accept-new).
4. `src/transport/provision.ts` (nowy) — auto-provisioning: wykrycie systemu, authorized_keys, instalacja programów zdalnych, mapa programs; klucze DANACO_REMOTE_PROVISION_*.
5. `src/transport/index.ts` (nowy) — fabryka transportFor(target, env); reeksport typów.
6. `src/config/targets.ts` (nowy) — resolveTarget(env) z DANACO_REMOTE_* (TARGET default local; dla ssh klucze `DANACO_REMOTE_SSH_*`: host, port, użytkownik, plik klucza, known_hosts, metoda uwierzytelniania, katalog zdalny, limit czasu połączenia oraz `DANACO_REMOTE_PROVISION_*`); poświadczenia wskazują magazyn sekretów określony konfiguracją.
7. `src/config/registry-data.ts` (modyfikacja) — wpisy DANACO_REMOTE_* i _PROVISION_*; klucze poświadczeń jako sensitive.
8. `src/tools/native/core/contract.ts` (modyfikacja) — ToolContext o `transport: ExecutionTransport`; wsteczna zgodność dla local; SpawnRequest bez zmian pól.
9. `src/tools/native/core/executor.ts` (modyfikacja) — #context wstawia transport; #spawn deleguje do transport.spawn; ExecutorOptions dostają fabrykę/cel; izolacja tylko local.
10. `src/tools/native/core/index.ts` (modyfikacja) — reeksport ExecutionTransport/TargetDescriptor.
11. `src/tools/native/terminal/execute.ts` (modyfikacja) — buildSpawn świadomy celu; limity mem/cpu tylko local, dla ssh po stronie zdalnej/adnotacja.
12. `src/tools/native/files/read.ts` (modyfikacja) — odczyt przez context.transport.fs.
13. `src/tools/native/files/write/common.ts` (modyfikacja) — zapis/stat (`:131-172`) przez fs transportu; to samo w write/write.ts i files/delete.
14. `src/tools/native/files/searchcontent.ts` (modyfikacja) — SearchContent/SearchFile zdalnie przez transport.spawn (rg/grep na hoście).
15. `src/tools/native/vm/local/ssh.ts` (modyfikacja) — przebudowa na cienki wrapper nad `src/transport/ssh.ts` (usunięcie duplikatu).
16. `src/tools/native/remote/target-tool.ts` (nowy) — narzędzie DanacoTarget: wykaz, rejestracja SSH, próba połączenia, provisioning, przełączenie celu; operacje za uprawnieniem network.
17. `src/tools/native/remote/index.ts` (nowy) — eksport tools=[targetTool] + serwis wyboru celu.
18. `src/tools/native/index.ts` (modyfikacja) — rejestracja tools z ./remote/index.ts.
19. `src/permissions/keys.ts` (modyfikacja) — klasyfikacja wykonania zdalnego jako działania sieciowego.
20. `src/permissions/classifier-prompt.ts` (modyfikacja) — opis klasyfikatora o wykonanie zdalne (SSH) ze wskazaniem celu-hosta.
21. `src/tools/agents/limits.ts` (modyfikacja) — REMOTE_ENABLE powiązany z celem z targets.ts.
22. `src/tools/agents/agent-tool.ts` (modyfikacja) — izolacja remote startuje subagenta z transportem ssh.
23. `src/tools/agents/launcher.ts` (modyfikacja) — przekazanie transport/cel dla remote.
24. `src/service/serve.ts` (modyfikacja) — resolveTarget(env) i fabryka transportu do ExecutorOptions.
25. `src/service/control.ts` (modyfikacja) — przełączenie celu sesji w trakcie pracy.

**Nowe sektory:** `src/transport/`, `src/config/targets.ts`, `src/tools/native/remote/`.
**Klucze:** DANACO_REMOTE_TARGET, _SSH_HOST, _SSH_PORT, _SSH_USER, _SSH_KEY_FILE, _SSH_KNOWN_HOSTS, _SSH_AUTH_METHOD, _SSH_REMOTE_CWD, _SSH_CONNECT_TIMEOUT_S, _PROVISION_ENABLE, _PROVISION_PROGRAMS, DANACO_AGENT_REMOTE_ENABLE.
**Testy:** transport/local; transport/ssh (argv/scp, cwd/env, IPv6, limity, onLine — bez sieci); config/targets; tools/remote-target; files-remote-routing; agents/remote-isolation.

---

### Maszyny wirtualne: dwie formy (waga: wysoka, ryzyko: średnie)

**Stan obecny.** UWAGA: żądana architektura JUŻ ISTNIEJE i jest kompletna; brak znaczników roboczych, atrap i zaślepek
w katalogu `src/tools/native/vm`. Abstrakcja VmBackend (`backend.ts:43-46`, FORMS `:13-14`,
createBackends `:59-61`, resolveBackends `:64-71`). Backend lokalny (`local/backend.ts:85-108`,
assess `:33-44`, LOCAL_STACKS `local/stacks.ts:12-17` — linux/windows/android/studio). Backend chmury
(`cloud/backend.ts:85-108`, CloudLink `connection.ts`, ENDPOINT per środowisko `cloud/endpoint.ts:92-102`).
Wybór formy per wywołanie (`forms.ts:140-166`). Realne luki: (1) serwerowe CATALOG_DIR/HOST
(`local/settings.ts:14-15`); (2) katalog tylko przez rsync+ssh (`catalog.ts:139-146`); (3) twarde
KVM dla linux/windows/android (`linux-settings.ts:21`, `runtime.ts:136-149`, `host.ts:57-86`); (4)
chooseRuntime tylko docker/podman (`local/settings.ts:26`). Neutralne już: storageRoot, cloud ENDPOINT
bez domyślnej, token/CA puste.

**Cel.** Code CLI buduje maszyny lokalnie z zasobów dowolnego hosta i łączy się z czterema chmurami
Danaco — bez serwerowej stałej, z neutralnymi defaultami i auto-provisioningiem świeżego hosta. Obie
formy per wywołanie dla czterech środowisk plus design-studio.

**Zadania (15):**
1. `src/tools/native/vm/local/settings.ts` (modyfikacja) — CATALOG_DIR/HOST neutralne (puste); resolver katalogu wzorców jak storageRoot (obok exe + XDG_DATA_HOME/danaco-code/catalog).
2. `src/tools/native/vm/catalog.ts` (modyfikacja) — `:51-64` wykrywanie katalogu o katalog obok exe i katalog użytkownika; usunąć zależność od stałej serwerowej.
3. `src/tools/native/vm/catalog.ts` (modyfikacja) — `:128-147` syncCatalog: drugi transport przez HTTPS (`DANACO_VM_LOCAL_CATALOG_URL`) obok rsync+ssh; wybór wg dostępności; oba za zgodą.
4. `src/tools/native/vm/local/provision.ts` (nowy) — auto-provisioning: wykrycie braku docker/podman i akceleracji, plan provisioningu (bez wykonania bez zgody), zasilenie katalogu; wpięcie w assess().
5. `src/tools/native/vm/local/acceleration.ts` (nowy) — OS-aware akceleracja: kvm (Linux), hvf (macOS), whpx/Hyper-V (Windows), tcg (fallback).
6. `src/tools/native/vm/local/host.ts` (modyfikacja) — `:57-86` zastąpić twardą blokadę braku KVM warstwą zdolności; brak akceleracji → ostrzeżenie + tcg.
7. `src/tools/native/vm/local/runtime.ts` (modyfikacja) — `:133-149` uogólnić na wybraną akcelerację.
8. `src/tools/native/vm/local/linux-settings.ts` (modyfikacja) — `:19-21` accel do osobnego pola; domyślnie bez `accel=kvm`.
9. `src/tools/native/vm/local/windows-settings.ts` (modyfikacja) — akceleracja wg OS (stos dockur/windows).
10. `src/tools/native/vm/local/android-settings.ts` (modyfikacja) — parametryzacja akceleracji emulatora wg OS.
11. `src/tools/native/vm/local/stack.ts` (modyfikacja) — `:10-16` pole kvm → wymaganie „akceleracji sprzętowej” per OS z tcg; aktualizacja requirements w linux/windows/android.
12. `src/tools/native/vm/cloud/endpoint.ts` (modyfikacja) — `:92-102` komunikat niedostępności wskazuje klucz DANACO_VM_CLOUD_<ENV>_ENDPOINT.
13. `src/tools/native/vm/guides/linux-local.md` (modyfikacja) — aktualizacja defaultów serwerowych; opis CATALOG_URL i akceleracji.
14. `src/tools/native/vm/guides/design-studio-local.md` (modyfikacja) — aktualizacja CATALOG_DIR/HOST.
15. `tests/` (nowy) — neutralne defaulty katalogu + rozwiązanie względem exe; akceleracja per OS; HTTPS bez SSH; brak twardej blokady; współistnienie obu form.

**Nowe sektory:** `src/tools/native/vm/local/provision.ts`, `src/tools/native/vm/local/acceleration.ts`, katalog wzorców dołączany do exe (poza src).
**Klucze:** DANACO_VM_LOCAL_CATALOG_DIR (neutralny pusty), _CATALOG_HOST (pusty), _CATALOG_URL (nowy), _CATALOG_CACHE_DIR, _STORAGE_DIR, _RUNTIME_ORDER, _LINUX_QEMU_ARGS/accel, DANACO_VM_CLOUD_<ŚRODOWISKO>_ENDPOINT, _TOKEN_FILE, DANACO_VM_CLOUD_TLS_CA_FILE, DANACO_TOOLS_VM_FORM_DEFAULT.
**Testy:** jak w ostatnim zadaniu powyżej.

---

### Obserwowalność i telemetria (waga: wysoka, ryzyko: średnie)

**Stan obecny.** Sektor `src/telemetry` NIE ISTNIEJE. Obserwowalność rozproszona i w dużej części
niewpięta: `src/core/diagnostics.ts` (diagnosticsStore, zamknięta lista METRIC_NAMES `:22-36`, odrzuca
spoza listy `:159-162`, nie rejestrowany w kernelu); `src/session/kernel.ts:26-30` rejestruje tylko
sessionIdentityStore/historyStore; `src/core/cost-ledger.ts` działa punktowo; `src/core/pricing.ts`;
`src/core/flight-recorder.ts` (brak `new` poza definicją); substrat `event.ts`/`event-bus.ts`/`journal.ts`;
`engine.ts:548-567` lokalna record(). Logowanie niespójne: `sdk/log.ts`, `gateway/log.ts`,
`transport.ts:203-292` (durationMs tylko do loggera). Metryki narzędzi: `tools/native/core/metrics.ts`,
`audit.ts`. Brak jednego podsystemu, kontekstu trace, OTLP, DANACO_TELEMETRY_*.

**Cel.** Samowystarczalny, opcjonalny, domyślnie wyłączony sektor `src/telemetry`: jedno API do logów,
metryk i traces w stylu OpenTelemetry, eksport host-neutralny (plik JSONL/sink), spięty z EventBus,
cost-ledger i metrykami narzędzi. Zero stałych; defaulty neutralne. Nie dublować diagnostics/cost-ledger/
flight-recorder — spiąć. Wyłączona telemetria = zerowy narzut.

**Zadania (21):**
1. `src/telemetry/keys.ts` (nowy) — grupa DANACO_TELEMETRY_* przez defineGroup; resolveTelemetryConfig; enabled=false; walidacja enumów.
2. `src/telemetry/resource.ts` (nowy) — zasób OTel: service.name/version/instance.id; atrybuty z RESOURCE_ATTRS; buildResource.
3. `src/telemetry/log.ts` (nowy) — LogRecord (timestamp, severity, body, attributes, traceId?, spanId?); maskowanie sekretów.
4. `src/telemetry/logger.ts` (nowy) — StructuredLogger implementujący Logger z sdk/log.ts; filtr progu; noopLogger gdy LOGS wyłączone.
5. `src/telemetry/trace.ts` (nowy) — SpanContext (traceId 16B, spanId 8B), Span (name/kind/ts/attributes/events/status/parent); serializacja.
6. `src/telemetry/context.ts` (nowy) — TelemetryContext jawny + opcjonalny AsyncLocalStorage; withSpan.
7. `src/telemetry/tracer.ts` (nowy) — startSpan/endSpan; próbkowanie wg SAMPLE_RATIO; kolejka eksportu (MAX_QUEUE).
8. `src/telemetry/metrics.ts` (nowy) — Counter/UpDownCounter/Histogram/Gauge; rejestr, agregacja, zrzut; nazwy spójne z METRIC_NAMES.
9. `src/telemetry/exporter.ts` (nowy) — interfejs Exporter + Sink; NoopExporter; exporterFromConfig.
10. `src/telemetry/otlp.ts` (nowy) — kodowanie OTLP/JSON (resourceLogs/Metrics/Spans); SCHEMA_VERSION.
11. `src/telemetry/jsonl-exporter.ts` (nowy) — eksporter JSONL (wzorzec gateway/log.ts, atomic-write); EXPORT_DIR; brak katalogu → brak zapisu.
12. `src/telemetry/console-exporter.ts` (nowy) — stderr; maskowanie; text/json wg LOG_FORMAT.
13. `src/telemetry/event-bridge.ts` (nowy) — most EventBus→telemetria; mapowanie EnvelopedEvent na LogRecord/spany; tylko konsumuje.
14. `src/telemetry/cost-bridge.ts` (nowy) — most cost-ledger→metryki; cost.usage, token.usage.* jako Counter; tylko odczyt.
15. `src/telemetry/diagnostics-bridge.ts` (nowy) — most diagnostics→telemetria; dziennik błędów/wolne operacje/alert jako LogRecord/Gauge.
16. `src/telemetry/tool-metrics-bridge.ts` (nowy) — most metryk narzędzi; Histogramy queuedMs/runMs/totalMs, Countery błędów.
17. `src/telemetry/provider.ts` (nowy) — fasada TelemetryProvider; noop() gdy ENABLED=false; start/shutdown/forceFlush; flush co METRICS_FLUSH_MS.
18. `src/telemetry/index.ts` (nowy) — barrel sektora.
19. `src/config/registry-data.ts` (modyfikacja) — wpisy wszystkich DANACO_TELEMETRY_* (tab „Code CLI / Telemetria”).
20. `src/engine/engine.ts` (modyfikacja) — opcjonalne podpięcie providera w record() (548-567); domyślnie noop; wstrzyknięcie przez opcje.
21. `src/sdk/transport.ts` (modyfikacja) — opcjonalny hook durationMs do Histogramu http.client.duration; bez sinka bez zmian.

**Nowe sektory:** `src/telemetry`, `tests/telemetry`.
**Klucze:** DANACO_CODE_CLI_TELEMETRY (głowa), DANACO_TELEMETRY_ENABLED (false), _LOG_LEVEL (warn), _LOG_FORMAT (json), _EXPORTERS ([]), _EXPORT_DIR (''), _TRACES_ENABLED (false), _METRICS_ENABLED (false), _LOGS_ENABLED (false), _SAMPLE_RATIO (1), _METRICS_FLUSH_MS (60000), _SERVICE_NAME (danaco-code), _SERVICE_VERSION (''), _RESOURCE_ATTRS ([]), _MASK_SECRETS (true), _MAX_QUEUE (2048), _SCHEMA_VERSION (1).
**Testy:** keys, trace, metrics, otlp, jsonl-exporter, event-bridge, cost-bridge, provider (noop zerowy narzut), config/registry.

---

### Kryptografia, podpisy i tożsamość (waga: wysoka, ryzyko: średnie)

**Stan obecny.** Sektor `src/crypto` NIE ISTNIEJE. Haszowanie rozproszone (`node:crypto` w 79 plikach,
createHash w 48): `content-store.ts:10,35`, `launcher/json.ts:39`, `system-prompt.ts:180`,
`launch-file.ts:112-120`. WERYFIKACJA PODPISÓW — BRAK (`verifySignature/createVerify/createSign/
generateKeyPair` nigdzie). PODPISYWANIE COMMITÓW — tylko signoff (`git/commit.ts:158,266,283`, bez `-S`).
PODPISYWANIE WYDAŃ — tylko sumy sha256 (`launch-schema.json:319-366`). Pluginy bez weryfikacji sygnatury
(`plugins/*` — brak sha256/verify/trust). Poświadczenia tylko plik 0600 (`auth/store.ts:5-16,29-31`,
`~/.danaco/credentials.json`), bez keychain per-OS. Maskowanie działa (`core/mask.ts`, `auth/redact.ts`).
Prymitywy: crypto.subtle, getRandomValues, node:crypto Ed25519. Brak zewnętrznych zależności krypto.

**Cel.** Samowystarczalny `src/crypto`: (1) weryfikacja podpisów Ed25519/OpenPGP/SSH z magazynem
zaufanych kluczy, wpięta w commity/wydania/pluginy; (2) podpisywanie wydań i commitów; (3) keychain per-OS
(macOS security, Windows DPAPI/Credential Manager, Linux libsecret) z degradacją do pliku 0600. Zero
stałych (DANACO_CRYPTO_*), defaulty neutralne.

**Zadania (26):**
1. `src/crypto/index.ts` (nowy) — barrel sektora.
2. `src/crypto/settings.ts` (nowy) — defineGroup("CRYPTO"): VERIFY_ENABLED (false), COMMIT/RELEASE/PLUGIN_VERIFY_POLICY (off), TRUSTED_KEYS_DIR, TRUSTED_KEYS, ALGORITHMS (ed25519), DANACO_CRYPTO_GPG_BIN (gpg), SSH_KEYGEN_BIN (ssh-keygen), KEYCHAIN_BACKEND (auto), KEYCHAIN_SERVICE (danaco-code), KEYCHAIN_FILE_PATH, SIGN_KEY_ID, SIGN_ALGORITHM (ed25519), DIGEST (sha256); resolveCryptoConfig.
3. `src/config/registry-data.ts` (modyfikacja) — wpisy wszystkich DANACO_CRYPTO_*.
4. `src/crypto/errors.ts` (nowy) — CryptoError/UntrustedKeyError/SignatureInvalidError/KeychainUnavailableError.
5. `src/crypto/hash.ts` (nowy) — hash()/hashFile(); wspólny punkt dla nowego kodu.
6. `src/crypto/ed25519.ts` (nowy) — signEd25519/verifyEd25519 na node:crypto.
7. `src/crypto/openpgp.ts` (nowy) — adapter przez systemowe gpg; izolowany GNUPGHOME; brak gpg → degradacja wg polityki.
8. `src/crypto/ssh-signature.ts` (nowy) — `ssh-keygen -Y verify` z allowed_signers z trust-store.
9. `src/crypto/trust-store.ts` (nowy) — magazyn zaufanych kluczy z TRUSTED_KEYS i TRUSTED_KEYS_DIR.
10. `src/crypto/verify.ts` (nowy) — jednolity verifySignature; dyspozytor; sprawdza zaufanie; zwraca {valid, keyId, algorithm, reason}.
11. `src/crypto/commit-verify.ts` (nowy) — verifyCommitSignature; delegacja do verify.ts; git przez runner.
12. `src/crypto/keychain/types.ts` (nowy) — interfejs Keychain.
13. `src/crypto/keychain/detect.ts` (nowy) — wybór backendu wg platform; degradacja do file; default neutralny file.
14. `src/crypto/keychain/file.ts` (nowy) — backend plikowy 0600/0700, zapis atomowy (wzorzec auth/store.ts).
15. `src/crypto/keychain/macos.ts` (nowy) — `security` add/find/delete-generic-password.
16. `src/crypto/keychain/windows.ts` (nowy) — Credential Manager (cmdkey) lub DPAPI via PowerShell.
17. `src/crypto/keychain/libsecret.ts` (nowy) — `secret-tool`; degradacja do file.
18. `src/crypto/keychain/index.ts` (nowy) — createKeychain(config).
19. `src/crypto/release-sign.ts` (nowy) — signRelease (SHA256SUMS + podpis z keychain); verifyReleaseSignature.
20. `src/auth/store.ts` (modyfikacja) — opcjonalny backend keychain; zachować wariant plikowy + migrację (uzgodnić z sektorem `src/auth`).
21. `src/tools/native/git/settings.ts` (modyfikacja) — przełącznik podpisywania commitów (polityka DANACO_CRYPTO_*).
22. `src/tools/native/git/commit.ts` (modyfikacja) — `:158` dołożyć `-S`/ssh-signing z keychain; opcja `sign` obok `signoff`.
23. `src/tools/native/git/policy.ts` (modyfikacja) — kontrola weryfikacji HEAD/zakresu wg COMMIT_VERIFY_POLICY; require blokuje niezaufane.
24. `src/tools/native/git/verify.ts` (nowy) — narzędzie GitVerify (keyId, algorytm, zaufanie, status).
25. `src/plugins/loader.ts` (modyfikacja) — weryfikacja podpisu pluginFilesDigest wg PLUGIN_VERIFY_POLICY; require → odmowa.
26. `src/launcher/boot.ts` (modyfikacja) — opcjonalna weryfikacja integralności/podpisu wydania wg RELEASE_VERIFY_POLICY; domyślnie off.

**Nowe sektory:** `src/crypto`, `src/crypto/keychain`.
**Klucze:** DANACO_CRYPTO_VERIFY_ENABLED, _COMMIT/_RELEASE/_PLUGIN_VERIFY_POLICY, _ALGORITHMS, _TRUSTED_KEYS, _TRUSTED_KEYS_DIR, _GPG_BIN, _SSH_KEYGEN_BIN, _KEYCHAIN_BACKEND, _KEYCHAIN_SERVICE, _KEYCHAIN_FILE_PATH, _SIGN_KEY_ID, _SIGN_ALGORITHM, _DIGEST.
**Testy:** ed25519, verify, trust-store, openpgp (skip bez binarki), ssh-signature (skip), keychain/file, keychain/detect, release-sign, git/commit-sign, git/verify, config/crypto-registry.

---

### Brakujące narzędzia (waga: wysoka, ryzyko: średnie)

**Stan obecny.** Brak trzech grup narzędzi. (1) Kanał do użytkownika NIE istnieje — jest tylko
międzyagentowy SendMessage (`send-message.ts`, inbox `agents/inbox.ts:36-60`, kierunki
`shared-types.ts:213` bez „user”). Jedyny port host→użytkownik to AskHandler
(`ask-user-question.ts:44`, `engine.ts:469`, `service/interaction.ts`, `engine/interaction.ts`).
Brak SendUserMessage/SendFile/SendUserFile. (2) Cykl życia tury — jest komenda /goal
(`more.ts:64-73`, `goal.ts:117`), /recap (`extra.ts:16-26`), handback (`agents/handback.ts`),
end_session (`protocol.ts:341`), ale brak narzędzi ProposeGoal/WrapUp/EndConversation. (3) RemoteTrigger
NIE istnieje — nazwa figuruje w regułach (`rules-shell.ts:134/150/614`), wzorce ScheduleWakeup
(`schedule/schedule-wakeup.ts`, `native-wakeup.ts`) i CronCreate (`native/cron/create.ts`).

**Cel.** Agent może wysłać użytkownikowi wiadomość i plik, zaproponować cel tury, domknąć turę
podsumowaniem, zakończyć rozmowę i zarejestrować wyzwalacz zdalny — przez porty wstrzykiwane (parytet z
AskHandler/WakeupScheduler). Zero stałych; defaulty neutralne.

**Zadania (26):**
1. `src/tools/interaction/config.ts` (nowy) — grupa TOOLS_INTERACTION (MESSAGE_MAX_CHARS, FILE_MAX_BYTES, FILE_NAME_MAX_CHARS, CAPTION_MAX_CHARS, ALLOWED_ROOTS); readInteractionSettings.
2. `src/tools/interaction/user-channel.ts` (nowy) — port UserChannel (deliverMessage/deliverFile); bez portu ToolError braku interakcji.
3. `src/tools/interaction/send-user.ts` (nowy) — createSendUserMessageTool i createSendUserFileTool (SendUserMessage, SendFile + alias SendUserFile); walidacja rozmiaru i ALLOWED_ROOTS.
4. `src/tools/interaction/index.ts` (modyfikacja) — interactionTools o nowe narzędzia gdy deps.channel; eksport typów.
5. `src/engine/interaction.ts` (modyfikacja) — terminalUserChannel i clientUserChannel.
6. `src/service/interaction.ts` (modyfikacja) — clientInteraction buduje UserChannel przez requests.send (podtyp user_delivery).
7. `src/service/protocol.ts` (modyfikacja) — UserDeliveryRequest subtype `user_delivery`; dołączyć do unii.
8. `src/engine/engine.ts` (modyfikacja) — EngineOptions o userChannel?; sessionTools dołącza interactionTools z portem.
9. `src/service/start.ts` (modyfikacja) — shared o userChannel; typ hooks rozszerzony.
10. `src/tools/lifecycle/config.ts` (nowy) — grupa TOOLS_LIFECYCLE (GOAL_MAX_CHARS, SUMMARY_MAX_CHARS, NEXT_STEPS_MAX_ITEMS, REASON_MAX_CHARS, END_ENABLE=true).
11. `src/tools/lifecycle/port.ts` (nowy) — port LifecycleControl (proposeGoal/wrapUp/endConversation).
12. `src/tools/lifecycle/propose-goal.ts` (nowy) — ProposeGoal; route do goal.ts:117 setGoalWithWork.
13. `src/tools/lifecycle/wrap-up.ts` (nowy) — WrapUp (summary, next_steps?, details?).
14. `src/tools/lifecycle/end-conversation.ts` (nowy) — EndConversation; mapowanie na end_session; respekt END_ENABLE.
15. `src/tools/lifecycle/index.ts` (nowy) — lifecycleTools(deps).
16. `src/engine/lifecycle.ts` (nowy) — implementacje LifecycleControl (goal, wrapUp, end_session).
17. `src/tools/trigger/keys.ts` (nowy) — grupa TOOLS_REMOTE_TRIGGER (NAME_MAX, PAYLOAD_MAX, SECRET_MIN, MAX_ACTIVE, ALLOWED_EVENTS).
18. `src/tools/trigger/registrar.ts` (nowy) — port RemoteTriggerRegistrar (register/list/cancelAll); impl pamięciowa.
19. `src/tools/trigger/native-trigger.ts` (nowy) — nativeTriggerResolver spięty z cron/hookami.
20. `src/tools/trigger/remote-trigger.ts` (nowy) — RemoteTrigger (event z ALLOWED_EVENTS, action/message, secret?, max_runs?); sideEffects network.
21. `src/tools/registry.ts` (modyfikacja) — remainingToolDefinitions o lifecycleTools i createRemoteTriggerTool.
22. `src/engine/engine.ts` (modyfikacja) — EngineOptions o lifecycle?; sessionTools dołącza lifecycleTools.
23. `src/tools/tool.ts` (modyfikacja) — opcjonalne aliases? w ToolDefinition (SendUserFile jako alias SendFile) albo osobna lekka definicja.
24. `tests/interaction/send-user.test.ts` (nowy).
25. `tests/lifecycle/lifecycle-tools.test.ts` (nowy).
26. `tests/trigger/remote-trigger.test.ts` (nowy).

**Nowe sektory:** `src/tools/lifecycle/`, `src/tools/trigger/`, `src/tools/interaction/send-user.ts|user-channel.ts|config.ts`, `src/engine/lifecycle.ts`.
**Klucze:** DANACO_TOOLS_INTERACTION_MESSAGE_MAX_CHARS, _FILE_MAX_BYTES, _FILE_NAME_MAX_CHARS, _CAPTION_MAX_CHARS, _ALLOWED_ROOTS, DANACO_TOOLS_LIFECYCLE_GOAL_MAX_CHARS, _SUMMARY_MAX_CHARS, _NEXT_STEPS_MAX_ITEMS, _END_ENABLE, DANACO_TOOLS_REMOTE_TRIGGER_NAME_MAX, _PAYLOAD_MAX, _SECRET_MIN, _MAX_ACTIVE, _ALLOWED_EVENTS.
**Testy:** send-user, lifecycle-tools, remote-trigger, aktualizacja testów rejestru narzędzi.

---

## 4. Krytyka kompletności (obszary pominięte, zadania niekompletne)

### Obszary pominięte (brak w ośmiu obszarach planu, blokują cel)

1. **KRYTYCZNE — brak pipeline'u budowy jednego exe.** `package.json` ma tylko start/test/typecheck,
   `main: src/cli.ts`, bin przez `bun src/cli.ts`; w `scripts/` tylko tools-import.ts i
   build-polish-morphology.ts; brak `bun build --compile --target`. Nie istnieje cel kompilacji do
   pojedynczego pliku cross-OS ani osadzania zasobów. Wszystkie osiem obszarów zakłada istnienie
   `danaco-code.exe`, którego nic nie produkuje. Obszar nadrzędny.
2. **KRYTYCZNE — cztery zależności natywne.** `pdfium`, `sherpa-onnx-node`, `node-av-lgpl`,
   `tesseract.js` to moduły z binariami `.node` per-OS/arch. `bun --compile` nie osadza natywnych
   `.node` w pełni przenośnie. Potrzebna strategia: leniwe ładowanie z degradacją albo dystrybucja per-OS.
3. **Poddrzewo `src/tools/native/plugins/programs/tools/*`** (~40 plików tool.json/schema.json/SKILL.md)
   — twarde ścieżki serwera, nazwa `nexus-results`, ścieżki bin. Niezależność od hosta dotyka tylko
   `programs/*`. Teksty SKILL i `guides/*` (87 trafień) oraz SKILL (14) nie objęte bramką CI.
4. **`src/tools/native/media/assets`** (10 trafień nazwy serwera) oraz **`src/hooks/danaco/program-ports.ts`** —
   nieujęte.
5. **Klient OAuth katalogu programów:** `src/programs/oauth.ts`, `scopes.ts`, DANACO_PROGRAMS_OAUTH_* —
   degradacja w standalone nieplanowana.
6. **System-prompt, skille, cenniki jako zasoby dla świeżego hosta** — brak globalnej strategii bundlingu
   analogicznej do katalogu wzorców VM.
7. **Przenośność sesji:** `src/session/store.ts:102` fallback `~/.danaco/sessions` (nie per-OS);
   `src/session/lock.ts` wiąże rekord z `hostname()`. Niezależność od hosta nie wymienia store.ts/lock.ts.
8. **Brak kanału dystrybucji i self-update exe.** Crypto weryfikuje podpisy, ale nikt nie dostarcza/
   aktualizuje binarki na świeżym hoście.
9. **Brak jednego wykrywacza zdolności hosta.** Każdy obszar osobno zakłada runtime (gpg/ssh-keygen/
   secret-tool, OpenSSH, qemu/docker). Brak wspólnego modułu „probe + raport braków + plan provisioningu”.

### Zadania niekompletne w planach

- **Brama jako zdalny mini-serwer** rozwiązuje `gateway.url=undefined`, ale `DANACO_AUTH_API_URL`
  (registry-data.ts:1008) i `DANACO_OAUTH_BASE_URL` (:2875) mają semantykę „brak = adres bramy”. W
  standalone bez bramy baza API i OAuth stają się undefined → logowanie martwe. Plan nie dotyka
  `src/gateway/oauth-login.ts`, `src/auth/*`. Potrzebna neutralna ścieżka/jasny błąd.
- **Zdalne wykonanie agentów oraz cel wykonania przez SSH** definiują NIEZALEŻNIE dwie warstwy transportu
  SSH, dwa provision/ensureEngine, dwa interfejsy (`AgentTransport` vs `ExecutionTransport`) i obie znoszą
  tę samą zaślepkę `agent-tool.ts:245-246`. Nakładające się projekty — wymagają scalenia w JEDNĄ warstwę.
- **Kanał chmury:** `cloud-transport.ts` (zdalne wykonanie agentów) i `CloudLink` VM (maszyny wirtualne)
  to dwa modele kanału bez wspólnego protokołu.
- **Niezależność od hosta pomija:** `program-ports.ts`, `session/store.ts`, `session/lock.ts`, teksty
  SKILL.md/*.json w `plugins/programs/tools` i `vm/guides` — bramka „zero literałów ścieżek serwerowych”
  musi objąć także te pliki.

---

## 5. Mapa plików współdzielonych i kolejność implementacji

Pliki dotykane przez wiele obszarów (ryzyko konfliktu scalania):

| Plik | Obszary | Uwaga |
|------|---------|-------|
| `src/config/registry-data.ts` | wszystkie osiem obszarów | Największy punkt zderzenia. Najpierw rozbić rejestr na moduły per-sektor, potem każdy obszar dodaje własny moduł. |
| `src/engine/engine.ts` (EngineOptions + sessionTools 462-473) | brakujące narzędzia, obserwowalność i telemetria, zdalne wykonanie agentów | Trzy obszary edytują ten sam interfejs i blok. |
| `src/tools/agents/agent-tool.ts, launcher.ts, limits.ts, store.ts, runner.ts` | zdalne wykonanie agentów, cel wykonania przez SSH | Muszą być scalone w jedną warstwę. |
| `src/tools/native/core/contract.ts, executor.ts, process.ts` | cel wykonania przez SSH | Rdzeń wszystkich narzędzi. |
| `src/tools/native/vm/local/ssh.ts` | cel wykonania przez SSH, maszyny wirtualne | Jedna implementacja SSH. |
| `src/tools/native/vm/local/settings.ts:14-15` | niezależność od hosta, maszyny wirtualne | Te same linie. |
| `src/tools/native/programs/settings.ts, stage.ts` | niezależność od hosta, zdalne wykonanie agentów, cel wykonania przez SSH | — |
| `src/hooks/danaco/adapter.ts, guards/index.ts, modules.ts` | niezależność od hosta | Styk z work-mode. |
| `src/sdk/transport.ts` | brama jako zdalny mini-serwer, obserwowalność i telemetria | baseUrl + hook durationMs. |
| `src/auth/store.ts` | kryptografia i podpisy, brama jako zdalny mini-serwer | keychain + derywacja. |
| `src/tools/registry.ts` | brakujące narzędzia | lifecycle + remote-trigger. |
| `src/service/protocol.ts, start.ts, interaction.ts` | brakujące narzędzia | — |
| `src/permissions/keys.ts, classifier-prompt.ts` | cel wykonania przez SSH | — |

**Zalecana kolejność (zależnościowa):**
1. **FUNDAMENT:** pipeline budowy exe (pierwszy obszar pominięty) + `src/config/platform.ts` +
   `src/config/profile.ts` + modularizacja `registry-data.ts`. Bez platform.ts żaden obszar nie ma
   neutralnych katalogów.
2. **Brama jako zdalny mini-serwer** — auth/OAuth i wszystkie transporty zależą od rozstrzygnięcia baseUrl
   (uwzględnić lukę z podsekcji „Zadania niekompletne w planach”: wyprowadzanie auth/OAuth z bramy).
3. **JEDNA warstwa transportu:** scalić obszary „zdalne wykonanie agentów” i „cel wykonania przez SSH”
   w `src/transport/` (`ExecutionTransport ≡ AgentTransport`), używana i przez narzędzia natywne, i przez
   agentów; dopiero potem provision/bootstrap.
4. **Maszyny wirtualne** — konsumują `src/transport/ssh.ts`, bez duplikatu w `vm/local/ssh.ts`.
5. **Kryptografia i podpisy** — keychain przed zmianą `auth/store.ts`; podpisy przed self-update/release.
6. **Brakujące narzędzia** — po ustabilizowaniu `engine.ts`/`registry.ts`.
7. **Obserwowalność i telemetria** — ostatnia, mosty-only, zależy od `engine.ts` po obszarze brakujących
   narzędzi.

---

## 6. Blokady infrastrukturalne wymagające decyzji właściciela

### Decyzje nadrzędne (konsolidacja) — 8 pozycji

1. Czy exe ma być w pełni statyczny bez Bun na hoście oraz los czterech zależności natywnych
   (pdfium/sherpa/node-av/tesseract) — rozstrzyga, czy „dowolna maszyna” jest osiągalna.
2. Kanoniczny artefakt wydania + podpis + kanał dystrybucji/self-update + custody klucza prywatnego podpisu.
3. Jeden protokół kanału chmury Danaco dla agentów i VM, adresy czterech pul VM
   (`DANACO_VM_CLOUD_*_ENDPOINT`), model mTLS po stronie klienta.
4. Poświadczenia SSH i inwentarz hostów w magazynie sekretów wskazanym konfiguracją, polityka klucza hosta
   (`accept-new` vs known_hosts).
5. Model uprawnień dla zdalnego exec (odrębna zgoda dla `isolation=remote`/targetu, `write_scope` na
   hoście docelowym).
6. Lista znanych serwerów dla auto-detekcji profilu oraz polityka degradacji guardów (hasło, konta) w
   standalone — akceptacja ryzyka.
7. Neutralny domyślny schemat (http vs https) i domyślny podkatalog produktu w katalogach użytkownika.
8. Hosting katalogu wzorców VM/skilli/cenników przez HTTPS wraz z podpisem i polityką aktualizacji.

### Blokady per obszar — 37 pozycji

**Niezależność od hosta (6):** domyślny podkatalog produktu i układ configHome/dataHome/cacheHome;
kanoniczna nazwa katalogu wyników zastępująca `nexus-results`; czy `cloud`/`ssh-remote` to warianty server
czy osobne profile; źródło listy znanych serwerów; polityka degradacji bramki hasła i guardów;
auto-provisioning świeżego hosta jako osobny obszar.

**Brama jako zdalny mini-serwer (3):** czy usunięcie domyślnej lokalnej bramy 127.0.0.1:18480 nie zrywa
instalacji lokalnych; model TLS/mTLS klienta dla bramy zdalnej (brak zmiennych materiału TLS po stronie
klienta); wybór neutralnego schematu (http vs https).

**Zdalne wykonanie agentów (6):** protokół kanału chmury (brama mTLS vs osobny kanał agent-exec); źródło i
polityka poświadczeń SSH; dystrybucja binarki (kanoniczny artefakt, wersjonowanie, podpis);
samowystarczalność binarki (statyczny exe vs runtime); model uprawnień dla zdalnego exec; katalog
instalacji i cache per OS.

**Cel wykonania przez SSH (5):** poświadczenia SSH w magazynie sekretów wskazanym konfiguracją; biblioteka
SSH (programy systemowe vs czysta biblioteka); zakres uprawnień na hoście do auto-provisioningu; polityka
weryfikacji odcisku hosta (`accept-new`); poziom egzekwowania limitów pamięci/CPU zdalnie.

**Maszyny wirtualne (4):** technologia wirtualizacji per OS (KVM/HVF/WHPX/tcg) i instalacja pakietów;
adresy czterech pul chmury + tokeny + CA; dystrybucja katalogu wzorców na świeży host bez SSH (HTTPS +
podpis); instalacja środowiska kontenerów (uprawnienia administracyjne).

**Obserwowalność i telemetria (4):** docelowy format/odbiorca eksportu (plik JSONL vs kolektor sieciowy);
taksonomia nazw metryk i atrybutów (spójność ze starym podsystemem 166 modułów); źródło service.version
(budowa vs konfiguracja); zakres podpięcia providera w engine.ts/transport.ts.

**Kryptografia i podpisy (5):** tryb OpenPGP/SSH (adapter systemowy vs czysto-TS); custody klucza
prywatnego do podpisywania wydań (keychain/HSM/CI); zestaw zaufanych kluczy publicznych governance Danaco;
źródło i treść polityki repo-governance (require vs warn); zmiana składu poświadczeń w `auth/store.ts`
(migracja OAuth).

**Brakujące narzędzia (4):** realny nasłuch webhooków dla RemoteTrigger (cron / chmura / pośrednik SSH);
transport pliku SendUserFile/SendFile w trybie zdalnym/chmurowym + katalogi dozwolone; semantyka
EndConversation/WrapUp (tura vs cała sesja); podtyp protokołu `user_delivery` uzgodniony z klientem
okienkowym.

**Łącznie blokad infrastrukturalnych: 45** (8 decyzji nadrzędnych + 37 per obszar; część pozycji per
obszar pokrywa się tematycznie z decyzjami nadrzędnymi).

---

## 7. Rekomendowany podział na etapy implementacji dla zespołu agentów

Etapy projektowane tak, by pliki o najwyższym konflikcie (`registry-data.ts`, `engine.ts`, warstwa
transportu, warstwa agentów) nie były edytowane równolegle przez wielu agentów.

**Fundament (sekwencyjnie, przed resztą).** Jeden zespół:
- pipeline budowy exe cross-OS + strategia czterech zależności natywnych (dwa pierwsze obszary pominięte);
- `src/config/platform.ts`, `src/config/profile.ts` (niezależność od hosta, zadania 1-2);
- modularizacja `src/config/registry-data.ts` na moduły per-sektor;
- wspólny wykrywacz zdolności hosta (dziewiąty obszar pominięty).
Bramka wyjścia: brak literału ścieżek serwerowych w nowych modułach; grep CI.

**Brama i uwierzytelnianie (brama jako zdalny mini-serwer + luka w zadaniach niekompletnych).** Jeden zespół
na `src/config/config.ts`, `src/sdk/*`, `src/engine/keys.ts` oraz wyprowadzanie auth/OAuth z bramy. Musi
zamknąć baseUrl przed etapem transportu.

**Jedna warstwa transportu (scalone obszary zdalnego wykonania agentów i celu wykonania przez SSH).** Jeden
zespół buduje `src/transport/` (transport.ts/local.ts/ssh.ts/provision.ts/index.ts) +
`src/config/targets.ts`, potem adaptuje rdzeń narzędzi (`core/contract.ts`, `executor.ts`, `process.ts`),
pliki (`files/*`), terminal, agentów (`agents/*`), bootstrap i boot. Zaślepka `agent-tool.ts:245-246`
znoszona raz. Konsumenci VM dopiero po tym etapie.

**Maszyny wirtualne i kryptografia (równolegle po etapie jednej warstwy transportu):**
- Maszyny wirtualne — konsumują `src/transport/ssh.ts`, bez duplikatu.
- Kryptografia — sektor `src/crypto` + keychain; `auth/store.ts` po keychain, uzgodnione z sektorem auth.
Pliki rozłączne (VM vs crypto), bezpieczna równoległość.

**Narzędzia (brakujące narzędzia).** Po ustabilizowaniu `engine.ts`/`registry.ts`. Jeden zespół na
`src/tools/interaction/*`, `src/tools/lifecycle/*`, `src/tools/trigger/*`, `src/service/protocol.ts`,
`src/service/start.ts`, `src/engine/engine.ts` (userChannel + lifecycle).

**Telemetria (obserwowalność i telemetria).** Ostatnia, mosty-only. Sektor `src/telemetry` + podpięcie w
`engine.ts` (po etapie narzędzi) i `transport.ts` (po etapie jednej warstwy transportu). Zerowy narzut
przy ENABLED=false.

**Domknięcie niezależności od hosta (reszta obszaru niezależności od hosta + luki z obszarów pominiętych).**
Pozostałe guardy, work-mode, programy, poddrzewo `plugins/programs/tools`, `media/assets`,
`program-ports.ts`, `session/store.ts`, `session/lock.ts`, teksty SKILL.md/guides; bramka CI „zero
literałów serwerowych” rozszerzona na te pliki.

Każdy etap kończy się: `bun typecheck` + testy sektora + grep kontrolny. Decyzje z sekcji o blokadach
infrastrukturalnych muszą być podjęte przed etapami, których dotyczą: decyzje o exe statycznym i artefakcie
wydania — przed etapem „Fundament”; rozstrzygnięcie o protokole kanału chmury — przed kanałem chmury w etapach
„Jedna warstwa transportu” oraz „Maszyny wirtualne i kryptografia”; decyzje o poświadczeniach SSH i modelu
uprawnień zdalnego exec — przed etapem „Jedna warstwa transportu”; decyzje o liście znanych serwerów i o
domyślnym schemacie — przed etapami „Fundament” oraz „Brama i uwierzytelnianie”; rozstrzygnięcie o hostingu
katalogu wzorców — przed etapem maszyn wirtualnych.

---

Wdrożenie planu wymaga zatwierdzenia decyzji z sekcji o blokadach infrastrukturalnych.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->
