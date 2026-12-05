<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/permissions.md -->
<!-- Responsibility:   Documents permissions.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Uprawnienia (src/permissions)
Odpowiedzialność: Dokument opisuje bramkę uprawnień: tryby, reguły, ocenę żądań, klasyfikator bezpieczeństwa, tryb auto oraz interfejsy i testy sektora uprawnień.
Zależności:       Moduł src/permissions oraz rejestr zmiennych src/config.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Uprawnienia (src/permissions)

Sektor rozstrzyga, czy wywołanie narzędzia przechodzi bez pytania, wymaga pytania operatora, czy
jest odrzucane. Decyzję wydaje jedna funkcja `evaluate(request, context)`; stan sesji (tryb, reguły,
katalogi robocze, polityka) buduje `createPermissionRuntime(env, host)`. Przy wątpliwości kontrola
się zamyka: błąd rozbioru polecenia, nieustalona ścieżka, usterka ustawień albo błąd klasyfikatora
kończą się pytaniem albo odmową, nigdy zgodą. Odmowa z reguły ma pierwszeństwo przed każdą zgodą.

Kod: `src/permissions`, testy:
`tests/permissions`.

## Interfejs

- `createPermissionRuntime(env, host)` — stan uprawnień jednej sesji. Zwraca `PermissionRuntime`:
  `evaluate(request)`, `mode()`, `constraints()` (ograniczenia dostępności trybów), `setMode(wartość)`,
  `leavePlan()`, `addDirectory(ścieżka)`, `setMcpOverride(serwer, tryb)`, `parseUpdates(dane)`,
  `applyUpdates(lista, pochodzenie)`, pola `context`, `settings`, `store`, `directories` oraz `notes`
  (komunikaty dla operatora).
- `evaluate(request, context)` — rozstrzygnięcie `PermissionDecision { behavior, reason, ... }`, gdzie
  `behavior` to `allow`, `ask` albo `deny`, a `reason` ma rodzaj (`mode`, `rule`, `hook`,
  `safetyCheck`, `scope`, `policy`, `mcp`, `default`), szczegół i opcjonalnie tryb albo regułę.
- `PermissionRequest { tool, input, command?, content?, sideEffects?, mcpServer? }` — żądanie.
  `sideEffects` równe `read` oznacza brak zmiany stanu; brak pola jest traktowany jak zmiana stanu.
- `GateHost` — dane hosta: `cwd`, `home`, `projectRoot`, `trustedEnv`, `fs` (port systemu plików),
  `settingsFlag`, `managedSettingsFlag`, `cli` (`mode`, `allow`, `deny`), `addDirectories`,
  `forRemoteExecution`, `promptAvailable`, `classifierPort`, `hook`, `classifierContext`.

Pola decyzji poza `behavior` i `reason`: `updatedInput` (wejście zmienione przez hook),
`suggestions` (podpowiedzi tekstowe), `permissionSuggestions` (sugestie do pytania),
`updatedPermissions` (aktualizacje zastosowane przy zgodzie hooka), `blockedPath` (ścieżka, o którą
chodzi), `suppressAlwaysAllowRule` (pytanie twarde, bez propozycji reguły), `checkIncomplete`
(kontrola bezpieczeństwa nie dała wyniku), `forwardToParent` (pytanie dla sesji nadrzędnej).

## Tryby

| tryb | znaczenie |
|---|---|
| `default` | Bez pytania przechodzą reguły zezwolenia, wpisy always-allow i odczyt w katalogach roboczych. Reszta to pytanie operatora. |
| `plan` | Przechodzą żądania niezmieniające stanu: `sideEffects` równe `read`, polecenie powłoki tylko do odczytu, narzędzia z klucza `PLAN_ALLOWED_TOOLS`. Każde inne dostaje pytanie twarde, którego nie znosi reguła zezwolenia, wpis always-allow ani hook. |
| `acceptEdits` | Jak `default`, a dodatkowo: narzędzia edycji ze ścieżką zapisu w katalogach roboczych oraz polecenia powłoki zaliczone przez walidację poleceń. |
| `dontAsk` | Żądanie, które wymagałoby pytania, dostaje odmowę. Tryb niczego nie przyznaje. |
| `auto` | Żądanie wymagające pytania miękkiego trafia do klasyfikatora bezpieczeństwa. Brak werdyktu, błąd i przekroczenie czasu nie dają zgody. |
| `bypassPermissions` | Zgoda dla wszystkiego, czego wcześniej nie zatrzymała odmowa, pytanie twarde albo reguła pytania. |
| `bubble` | Tryb wewnętrzny podagenta: decyzje jak w `default`, pytanie z polem `forwardToParent`. Nie da się go wybrać z zewnątrz. |

- Alias: wartość `manual` na wejściu oznacza `default` (flaga, ustawienia, `setMode`, protokół usługi).
- Ranking (`plan` 0; `bubble`, `default`, `dontAsk` 1; `acceptEdits` 2; `auto` 3; `bypassPermissions` 4)
  służy wyłącznie do zawężania: tryb podagenta albo nadpisanie dla serwera MCP obowiązuje, gdy jego
  ranga nie przekracza rangi trybu sesji. Dwa wyjątki: `acceptEdits` pod `auto` nie obowiązuje, a
  pod `dontAsk` obowiązuje tylko `dontAsk`, bo każdy inny tryb pytałby zamiast odmawiać.
- Dostępność: `bypassPermissions` wymaga klucza `BYPASS_AVAILABLE`, braku ustawienia
  `disableBypassPermissionsMode: "disable"` i wykonania lokalnego; `auto` wymaga włączonego
  klasyfikatora i braku `disableAutoMode: "disable"`. Tryb niedostępny wybrany jako domyślny jest
  zastępowany trybem `default`, a `setMode` na taki tryb zwraca błąd `unavailable`.
- Wejście w `plan` zapamiętuje tryb poprzedni; `leavePlan()` go przywraca, o ile jest dostępny.

## Zapis reguł

Reguła ma postać `Narzędzie` (całe narzędzie) albo `Narzędzie(specyfikator)`. Skutki: `allow`,
`deny`, `ask`. Precedencja: odmowa, potem pytanie, potem zezwolenie. Błędny zapis nigdy nie staje
się regułą szerszą: jest pomijany z diagnostyką.

| rodzaj | przykład | dopasowanie |
|---|---|---|
| polecenie powłoki | `Bash(git *)`, `Bash(npm run build)` | Gwiazdka to dowolny ciąg znaków; wzorzec obejmuje całe polecenie proste. `git *` obejmuje `git` i `git status`, nie obejmuje `gitk`. Zapis `git:*` ma to samo znaczenie. |
| ścieżka | `Edit(docs/**)`, `Read(~/.zshrc)`, `Read(//etc/shadow)` | Składnia w stylu gitignore (`*`, `**`, `?`, klasy znaków) na ścieżce kanonicznej. Kotwice: `//` korzeń systemu plików, `~/` katalog domowy, `/` korzeń źródła reguły, zapis względny od katalogu sesji. |
| domena | `WebFetch(domain:*.google.com)` | Host adresu bez portu, bez rozróżniania wielkości liter. `example.com` to dokładnie ten host, `*.example.com` każda poddomena. Nigdy podciąg. |

- Nazwa narzędzia: równość, sama gwiazdka albo gwiazdka w nazwie. W regule zezwolenia gwiazdka jest
  dozwolona tylko po przedrostku `mcp__serwer__`. Wzorzec `mcp__serwer` obejmuje wszystkie narzędzia
  serwera. Wielkość liter ma znaczenie: `bash(rm *)` nie dotyczy narzędzia `Bash`.
- Rodziny ścieżek: reguła `Read(...)` obejmuje każdą ścieżkę o dostępie do odczytu, a `Edit(...)` każdą
  ścieżkę o dostępie do zapisu, niezależnie od nazwy narzędzia.
- Nazwy zgodności (klucz `TOOL_ALIASES`): reguła zapisana jako `WebFetch`, `WebSearch`, `Glob` albo
  `Grep` obowiązuje także narzędzie `Fetch`, `SearchWeb`, `SearchFile`, `SearchContent`.
- Polecenie złożone jest rozbierane parserem powłoki. Zezwolenie wymaga, by każde polecenie proste
  było objęte regułą zezwolenia, a rozbiór był pełny. Do odmowy i pytania wystarcza jedno polecenie
  proste, także ukryte w podstawieniu `$(...)` albo w odwrotnych apostrofach.
- Polecenia opakowujące (klucz `COMMAND_WRAPPERS`: `env`, `sudo`, `timeout`, `xargs`, `sh -c`,
  `eval` i dalsze): reguły odmowy i pytania widzą także polecenie uruchamiane przez opakowanie, więc
  `deny Bash(curl *)` zatrzymuje `timeout 5 curl x` i `sh -c "curl x"`. Reguły zezwolenia widzą
  wyłącznie polecenie w zapisie podanym.
- Gdy reguły odmowy albo pytania dotyczą poleceń, a rozbiór jest niepełny albo nazwa polecenia
  pochodzi z rozwinięcia (`$C x`), wynikiem jest pytanie twarde.
- Reguły odmowy i pytania `Read(...)` oraz `Edit(...)` obejmują też ścieżki polecenia powłoki: cele
  przekierowań, argumenty, wartości opcji (`--file=x`, `-f/x`) i pola plików żądania. Ścieżka z
  rozwinięciem powłoki (`$HOME/x`) ukrywa cel, więc przy takich regułach odbiera zgody z reguł
  zezwolenia, trybu `acceptEdits` i skrótów trybu `auto`. Wzorzec nazw jest sprawdzany przez katalog
  stojący przed wzorcem.

## Źródła reguł i precedencja

| źródło | pochodzenie | zapis przez aktualizację |
|---|---|---|
| `user` | `<katalog domowy>/.danaco/settings.json` | tak |
| `project` | `<korzeń projektu>/.danaco/settings.json` | tak |
| `local` | `<korzeń projektu>/.danaco/settings.local.json` | tak |
| `flag` | plik z klucza `RULES_PATH` oraz plik albo tekst JSON flagi `--settings` | nie |
| `managed` | plik z klucza `MANAGED_SETTINGS_PATH`, a bez niego ze zmiennej `DANACO_MANAGED_SOURCE`; potem pliki `*.json` katalogu `managed-settings.d` obok tego pliku, w kolejności nazw | nie |
| `cliArg` | flagi `--permission-mode`, `--allowedTools`, `--disallowedTools`, `--add-dir` | nie |
| `session` | aktualizacje w trakcie sesji | tylko w pamięci |

- Reguły wszystkich źródeł są łączone z oznaczeniem źródła. Wartości pojedyncze nadpisują się w
  kolejności `user` < `project` < `local` < `flag` < `managed`. Klucze zacieśniające
  (`disableBypassPermissionsMode`, `disableAutoMode`, blokady zakresu) działają z dowolnej warstwy.
- Tryb domyślny, od najwyższego pierwszeństwa: flaga `--permission-mode`, `managed`, `flag`,
  zmienna `DANACO_CODE_CLI_PERMISSION_MODE_DEFAULT`, `local`, `project`, `user`, wartość `default`.
- Projekt zaufany: pliki `project` i `local` przyznają uprawnienia (reguły `allow`,
  `additionalDirectories`, tryb `acceptEdits`, `allowedMcpServers`) tylko wtedy, gdy korzeń projektu
  leży w katalogu z klucza `TRUSTED_PROJECT_ROOTS`. W pozostałych projektach z obu plików działają
  wyłącznie wpisy zacieśniające, a wpisy pominięte trafiają do `notes`. Tryby `bypassPermissions` i
  `auto` nigdy nie są przyjmowane z plików `project` ani `local`.
- Grupa `PERMISSION` jest czytana ze środowiska operatora (`GateHost.trustedEnv`): zmienne procesu i
  plik `<katalog domowy>/.danaco/danaco.settings.json`. Klucze `DANACO_PERMISSION_*` z pliku
  `danaco.settings.json` w katalogu projektu albo jego przodków nie obowiązują; ich wykaz trafia do
  `notes`. Plik projektu nie wskaże więc innego pliku polityki, nie włączy trybu bypass i nie doda
  wpisu always-allow.
- Usterka zamykająca (`policy.policyFault`): błąd w warstwie `managed`, wskazanie polityki, pod
  którym nie ma pliku ani dokładek, plik warstwy `user` albo `flag`, którego nie da się odczytać w
  całości, utracony wpis zacieśniający tych warstw (reguła `deny` albo `ask`, przełącznik blokady,
  lista zabronionych serwerów), nieczytelne ustawienia z flagi `--settings`, błędna reguła z
  `--disallowedTools`. Błędy plików `project` i `local` są tylko komunikatem w `notes`, bo pliki z
  katalogu projektu nie są ochroną operatora. Skutek: żadnej zgody automatycznej; odmowy i pytania
  działają dalej, a tryby `acceptEdits`, `auto` i `bypassPermissions` zachowują się jak `default`.
- `allowManagedPermissionRulesOnly` (tylko `managed`): aktywne są reguły polityki oraz reguły odmowy
  i pytania z flag i z sesji; reguły pozostałych warstw i wpisy always-allow są pomijane.

## Plik ustawień

```json
{
  "permissions": {
    "allow": ["Bash(git status)", "Edit(docs/**)"],
    "deny": ["Read(~/.ssh/**)", "Bash(curl *)"],
    "ask": ["Bash(git push *)"],
    "defaultMode": "acceptEdits",
    "additionalDirectories": ["/work/shared"],
    "disableBypassPermissionsMode": "disable",
    "blockReadsOutsideWorkingDirectories": true
  },
  "deniedMcpServers": [{ "serverName": "untrusted" }]
}
```

| klucz bloku `permissions` | warstwy | uwagi |
|---|---|---|
| `allow`, `deny`, `ask` | wszystkie | `allow` z `project` i `local` tylko w projekcie zaufanym |
| `defaultMode` | wszystkie | `bypassPermissions` i `auto` nie z `project` ani `local`; `acceptEdits` z tych plików tylko w projekcie zaufanym |
| `additionalDirectories` | wszystkie | z `project` i `local` tylko w projekcie zaufanym |
| `disableBypassPermissionsMode`, `disableAutoMode` | wszystkie | jedyna wartość to `"disable"` |
| `denyInsteadOfPrompting` | `user`, `flag`, `managed` | pytanie staje się odmową |
| `blockReadsOutsideWorkingDirectories`, `blockWritesOutsideWorkingDirectories` | wszystkie | wartość `true` z dowolnej warstwy wygrywa |
| `blockReadsExemptPaths`, `workingDirectoriesAsGiven` | tylko `flag` | listy ścieżek bezwzględnych |
| `mcpPermissionModeOverrides` | wszystkie | nazwa serwera na tryb; tylko zawęża |

Klucze poziomu głównego: `allowManagedPermissionRulesOnly`, `allowManagedMcpServersOnly` (tylko
`managed`), `allowedMcpServers`, `deniedMcpServers` (wpisy `{ "serverName": "..." }`),
`disableAutoMode`, `autoMode` (`allow`, `deny`, `environment`; tylko `user`, `flag`, `managed`).

## Klucze konfiguracji (grupa PERMISSION)

Zmienne mają nazwy `DANACO_PERMISSION_<KLUCZ>`. Opisy i wartości domyślne wszystkich kluczy są w
wykazie zmiennych `src/config/registry-data.ts`.

| obszar | klucze |
|---|---|
| tryb i polityka | `MODE_DEFAULT`, `BYPASS_AVAILABLE`, `DENY_INSTEAD_OF_PROMPTING`, `ALWAYS_ALLOW` |
| pliki ustawień | `SETTINGS_DIR_NAME`, `SETTINGS_FILE`, `LOCAL_SETTINGS_FILE`, `RULES_PATH`, `MANAGED_SETTINGS_PATH`, `MANAGED_DROPIN_DIR_NAME`, `SETTINGS_MAX_BYTES`, `TRUSTED_PROJECT_ROOTS` |
| narzędzia i ścieżki | `EDIT_TOOLS`, `SHELL_TOOLS`, `SHELL_CWD_FIELDS`, `TOOL_PATHS`, `TOOL_ALIASES`, `PLAN_ALLOWED_TOOLS` |
| polecenia powłoki | `ACCEPT_EDITS_COMMANDS`, `ACCEPT_EDITS_WRITE_COMMANDS`, `ACCEPT_EDITS_BLOCKED_OPTIONS`, `SAFE_REDIRECT_TARGETS`, `COMMAND_WRAPPERS`, `COMMAND_MAX_CHARS`, `COMMAND_MAX_DEPTH` |
| klasyfikator i tryb auto | `CLASSIFIER_ENABLED`, `CLASSIFIER_SCOPE`, `CLASSIFIER_MODEL`, `CLASSIFIER_TIMEOUT_MS`, `CLASSIFIER_MAX_TOKENS`, `CLASSIFIER_CONTEXT_ITEMS`, `CLASSIFIER_CONTEXT_CHARS`, `CLASSIFIER_PROMPT_PATH`, `AUTO_SAFE_TOOLS`, `AUTO_MAX_CONSECUTIVE_DENIALS`, `AUTO_MAX_TOTAL_DENIALS` |
| aktualizacje i sugestie | `UPDATE_MAX_ITEMS`, `SUGGESTION_PREFIX_WORDS`, `SUGGESTION_EXACT_COMMANDS` |

Wpis `TOOL_PATHS` ma postać `Narzędzie=dostęp:pole|pole` (`read` albo `write`; znak zapytania po
dostępie oznacza pole opcjonalne). Narzędzie o innej nazwie, na przykład udostępniane przez serwer
MCP odpowiednik `Bash` albo `Write`, wymaga własnych wpisów w `SHELL_TOOLS` i `TOOL_PATHS`; bez nich
reguły ze specyfikatorem i kontrola zakresu go nie obejmują, a narzędzie dostaje pytanie domyślne.

## Kolejność kroków

1. Kontrola żądania. Brak nazwy narzędzia albo wyjątek w dowolnym kroku daje pytanie twarde, a bez
   możliwości pytania odmowę.
2. Serwer MCP z listy zabronionych albo spoza listy dozwolonych: odmowa.
3. Fakty: tryb po zawężeniu dla serwera MCP i po kontroli dostępności, rozbiór polecenia, ścieżki
   kanoniczne z mapy narzędzi, host, werdykt reguł, zakres katalogów.
4. Reguła odmowy: odmowa.
5. Blokada zakresu katalogów: odmowa.
6. Podłoga trybu `plan`: pytanie twarde.
7. Pytanie twarde o ścieżkę, której nie da się ustalić albo którą obejmuje blokada odczytu.
8. Fakty nieustalone przy regułach, które od nich zależą: pytanie twarde.
9. Reguła pytania: pytanie twarde.
10. Wpis always-allow: zgoda. Pomijany przy regułach wyłącznie zarządzanych i przy usterce ustawień.
11. Tryb `bypassPermissions`: zgoda.
12. Ścieżka polecenia ukryta za rozwinięciem powłoki przy regułach odmowy albo pytania o ścieżki:
    pytanie twarde.
13. Kontrola bezpieczeństwa klasyfikatorem (tylko `CLASSIFIER_SCOPE=all`, poza trybem `auto`):
    werdykt niezatwierdzalny to odmowa, brak werdyktu to pytanie twarde.
14. Ścieżka polecenia powłoki poza katalogami roboczymi albo nieustalona: pytanie miękkie.
15. Reguła zezwolenia: zgoda.
16. Tryb `acceptEdits`: zgoda dla narzędzia edycji w zakresie i dla polecenia zaliczonego walidacją.
17. Odczyt w katalogach roboczych: zgoda. Nie dotyczy narzędzi serwerów MCP.
18. Rozstrzygnięcie pytania: `dontAsk` odmawia; `auto` pyta klasyfikator o pytanie miękkie; hook
    `PermissionRequest` może zezwolić albo odmówić; `denyInsteadOfPrompting` i brak operatora dają
    odmowę (tryb `bubble` przekazuje pytanie sesji nadrzędnej także bez operatora, a odmawia tylko przy
    `denyInsteadOfPrompting`); w pozostałych wypadkach wynikiem jest pytanie.

Pytanie twarde nie niesie sugestii, nie trafia do klasyfikatora, a hook przy zgodzie może dołączyć
do niego tylko aktualizacje zacieśniające. Podłogi trybu `plan` i usterki ustawień hook nie znosi.

## Polecenia powłoki

- Rozbiór: `src/permissions/shell-lexer.ts` i
  `shell-parser.ts` w tym samym katalogu. Rozpoznają operatory, potoki, podstawienia, przekierowania,
  heredoc, przypisania i grupy. Rozbiór niepełny nigdy nie daje zgody automatycznej.
- Walidacja trybu `acceptEdits` (`validateForAcceptEdits`): każde polecenie proste jest na liście
  `ACCEPT_EDITS_COMMANDS`, ma stałą nazwę, nie ma przypisań ani podstawień, jego argumenty i cele
  przekierowań leżą w katalogach roboczych, a opcje nie należą do `ACCEPT_EDITS_BLOCKED_OPTIONS`.
- Ścieżki względne polecenia są liczone od katalogu z pola żądania (klucz `SHELL_CWD_FIELDS`), a bez
  niego od katalogu sesji. Żądanie z własnymi polami plików (`cwd`, `stdin_file`, `save_to`) nie
  dostaje zgód automatycznych liczonych dla katalogu sesji.
- Cel przekierowania i argument wyglądający jak ścieżka poza katalogami roboczymi dają pytanie przed
  regułą zezwolenia polecenia. Sugestią do takiego pytania jest dodanie katalogu roboczego.

## Aktualizacje i sugestie

`PermissionUpdate` to `addRules`, `replaceRules`, `removeRules` (z polem `behavior`), `setMode`,
`addDirectories` albo `removeDirectories`, każda z miejscem docelowym `session`, `local`, `project`
albo `user`. W protokole hooka `PermissionRequest` i usługi (`updatedPermissions`,
`permission_suggestions`) reguła ma postać `{ toolName, ruleContent? }`, a miejsca docelowe nazwy
`session`, `localSettings`, `projectSettings`, `userSettings`. Warstwy polityki, flag i argumentów
nie są miejscami docelowymi.

- `applyUpdates` najpierw waliduje całą listę; jeden błąd odrzuca całość bez zmian.
- `setMode` na tryb niedostępny jest odrzucane (`mode-unavailable`).
- Przy `allowManagedPermissionRulesOnly` nie da się dodać reguły zezwolenia (`managed-only`).
- Hook nie usuwa ani nie zastępuje reguł `deny` i `ask` oraz nie dodaje korzenia systemu plików jako
  katalogu roboczego (`not-permitted`). Operator może jedno i drugie.
- Sugestie (`suggestFor`): reguła zezwolenia dla jednego polecenia prostego (przedrostek z
  `SUGGESTION_PREFIX_WORDS` słów albo dokładny tekst dla poleceń z `SUGGESTION_EXACT_COMMANDS`),
  reguła domeny dla znanego hosta, katalog nadrzędny ścieżki spoza zakresu, tryb `acceptEdits` dla
  narzędzia edycji w zakresie. Sugestia nie jest szersza niż żądanie, którego dotyczy.
- Reguła zapisana z sugestii w pliku `local` projektu spoza katalogów zaufanych obowiązuje do końca
  sesji; w następnej sesji jest pomijana z komunikatem.

## Narzędzia MCP

- Nazwa narzędzia to `mcp__serwer__narzędzie`. Pole `mcpServer` żądania ma pierwszeństwo przed
  rozbiorem nazwy. Bez pola nazwa z dalszymi separatorami `__` jest niejednoznaczna, więc listy
  serwerów muszą przepuścić każde możliwe odczytanie; host znający serwer powinien podawać pole.
- `deniedMcpServers` wygrywa z `allowedMcpServers`. Lista dozwolonych obowiązuje, gdy definiuje ją
  którakolwiek warstwa; przy `allowManagedMcpServersOnly` liczy się tylko lista polityki.
- `mcpPermissionModeOverrides` i `setMcpOverride` nadają serwerowi tryb, który tylko zawęża tryb sesji.
- Narzędzie odczytu serwera MCP nie dostaje zgody z kroku odczytu w zakresie; potrzebuje reguły.
  W trybie `plan` deklaracja serwera o braku zmiany stanu jest honorowana.

## Zakres katalogów

- Katalogi robocze: katalog sesji, `additionalDirectories` z ustawień, flaga `--add-dir`, katalogi
  dodane w sesji (`addDirectory`, `addDirectories`). O wyniku decyduje ścieżka kanoniczna, więc
  dowiązanie ani człon `..` nie przenoszą ścieżki do zakresu.
- Ścieżka poza zakresem daje pytanie miękkie. `blockReadsOutsideWorkingDirectories` i
  `blockWritesOutsideWorkingDirectories` zamieniają je dla narzędzi plikowych w odmowę, a dla
  ścieżek polecenia powłoki przy blokadzie odczytu w pytanie twarde. Przy blokadzie odczytu
  sprawdzany jest każdy argument polecenia, a argument z rozwinięciem powłoki jest nieustalony.
- `blockReadsExemptPaths` wyłącza z blokady odczytu wskazane ścieżki (wynikiem jest pytanie miękkie).
- `workingDirectoriesAsGiven` zachowuje zapis katalogu bez rozwiązywania dowiązań. Katalog będący
  dowiązaniem jest wtedy odrzucany, a pliki, do których prowadzi dowiązanie, liczą się jako spoza
  zakresu.

## Klasyfikator bezpieczeństwa i tryb auto

- Klasyfikator włącza klucz `CLASSIFIER_ENABLED`; wymaga portu modelu podanego przez hosta
  (`GateHost.classifierPort`). Bez portu albo bez treści polecenia każdy werdykt jest niedokończony.
- `CLASSIFIER_SCOPE=auto` (domyślnie): klasyfikator pracuje tylko w trybie `auto`. Wartość `all`
  dodaje kontrolę przed regułami zezwolenia w pozostałych trybach; kontrola sama nie zezwala.
- Tryb `auto`: przed klasyfikatorem działają dwa skróty — narzędzie z `AUTO_SAFE_TOOLS` i żądanie,
  które przeszłoby w trybie `acceptEdits`. Po `AUTO_MAX_CONSECUTIVE_DENIALS` kolejnych albo
  `AUTO_MAX_TOTAL_DENIALS` łącznych odmowach rozstrzygnięcie wraca do operatora. Reguły pytania i pytania
  twarde nie trafiają do klasyfikatora.
- Treść polecenia klasyfikatora: wbudowana albo z pliku `CLASSIFIER_PROMPT_PATH`; sekcja `autoMode`
  ustawień dopisuje własne zasady operatora.

## Znane ograniczenia

- Trwała powłoka `Bash` zachowuje katalog między wywołaniami, a narzędzie nie podaje go w prośbie o
  zgodę. Po zatwierdzonym `cd` ścieżki względne są nadal liczone od katalogu sesji.
- Narzędzie `Fetch` podąża za przekierowaniem HTTP bez ponownej oceny reguł domen.
- Reguła odmowy `Read(...)` dla podkatalogu nie wyklucza jego plików z wyszukiwania uruchomionego w
  katalogu nadrzędnym. Reguły ścieżek nie widzą też plików, które polecenie powłoki dobiera samo:
  wzorca nazw w katalogu roboczym (`cat .en*`), argumentu będącego samą zmienną (`cat $F`) i
  przeszukiwania katalogu (`grep -r`).
- Tryb `bubble` nie ma jeszcze hosta: podagenci pracują jako osobne procesy z własnym stanem uprawnień.
- Klasyfikator nie dostaje transkryptu rozmowy, tylko katalog roboczy i zasady z sekcji `autoMode`.
- Sesja terminala pyta operatora odpowiedzią tak albo nie; sugestii uprawnień nie pokazuje.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
