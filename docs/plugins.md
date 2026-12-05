<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/plugins.md -->
<!-- Responsibility:   Documents plugins.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Pluginy (src/plugins)
Odpowiedzialność: Dokument opisuje wczytywanie, izolowanie i obsługę pluginów rozszerzających Danaco Code CLI.
Zależności:       Moduł src/plugins.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Pluginy (src/plugins)

Plugin to treść zewnętrzna dostarczająca umiejętności, hooki, komendy, agentów oraz serwery MCP. Wczytanie pluginu nie nadaje mu zaufania: jego pole `allowed-tools` oraz uprawnienia przechodzą przez bramkę uprawnień i jej nie omijają. Wadliwy plugin jest izolowany zgodnie ze wzorcem `failures` znanym z łączenia serwerów MCP i nie zatrzymuje pozostałych pluginów.

Katalog kodu: `src/plugins`.

## Manifest

Kanonicznym katalogiem manifestu jest `.danaco-plugin/`. Loader przyjmuje również katalog `.claude-plugin/` oraz samodzielny plik `plugin.json` dla zachowania zgodności (`manifest.ts`). Manifest obejmuje następujące pola:

- `name` — pole wymagane.
- `version` — wersja w formacie semver, wymagana do publikacji.
- `description`, `displayName`, `author { name, email?, url? }`, `keywords[]`.
- `mcpServers { }` — serwery MCP dostarczane przez plugin.
- nadpisania ścieżek `commands`, `agents`, `hooks` oraz `skills`.

Układ katalogu obejmuje podkatalogi `skills/`, `hooks/`, `commands/`, `agents/` oraz plik `.mcp.json`.

## Odkrywanie i cykl życia

Moduł `discovery.ts` buduje źródła, a moduł `loader.ts` wraz z funkcją `createPluginHost` prowadzą cykl życia:

1. Odkrywanie korzysta ze zmiennej `DANACO_CODE_CLI_PLUGINS_DIRS`, flagi `--plugin-dir` (dołączanej do `DANACO_CODE_CLI_PLUGINS_DIRS`), marketplace oraz listy `DANACO_CODE_CLI_PLUGINS_ENABLED`. Wyłącznik grupy `DANACO_CODE_CLI_PLUGINS` wyłącza całe odkrywanie.
2. Odczyt i walidacja manifestu następują w modułach `manifest.ts` oraz `validate.ts`.
3. Ładowanie komponentów odbywa się z izolacją wadliwego pluginu.
4. Rejestracja obejmuje serwery MCP przez interfejs łączenia, hooki przez `HookRegistry`, umiejętności przez podsystem umiejętności oraz komendy przez rejestr komend.
5. Przeładowanie realizuje `reloadPlugins`, które odświeża rejestr i ponawia rejestrację hooków.

## Włączanie

Moduł `enable.ts` odczytuje zmienną `DANACO_CODE_CLI_PLUGINS_ENABLED` (odpowiednik `enabledPlugins`). Token katalogu pluginu to `${DANACO_PLUGIN_ROOT}`, a token katalogu projektu to `${DANACO_PROJECT_DIR}`; oba są podstawiane między innymi w serwerach MCP pluginu, z aliasami `CLAUDE_*` dla zachowania zgodności.

## Marketplace

Moduł `marketplace.ts` wczytuje plik `.danaco-plugin/marketplace.json` o strukturze `{ name, owner?, metadata?, plugins: [{ name, source, version?, description? }] }`. Źródła pochodzą ze zmiennej `DANACO_CODE_CLI_PLUGINS_MARKETPLACES` (odpowiednik `known_marketplaces` oraz `extraKnownMarketplaces`), z uwzględnieniem blokad `blockedMarketplaces`. Pamięć podręczną wskazuje `DANACO_CODE_CLI_PLUGINS_CACHE_DIR`. <!-- nazwy-ok -->

Status częściowy: obsługiwany jest marketplace lokalny, oparty na systemie plików. Pobieranie marketplace spod adresu sieciowego ma przebiegać wyłącznie przez `NetworkPort` dostarczony jako zależność i nie jest jeszcze wpięte.

## Narzędzia modelu

Moduł `model-tools.ts` udostępnia narzędzia zgodne z taksonomią Danaco, zapisane w notacji PascalCase:

- `ListPlugins`, `SearchPlugins` — wykaz oraz wyszukiwanie.
- `SuggestPluginInstall` — propozycja instalacji.
- `InstallPlugin`, `PublishPlugin` — instalacja oraz publikacja, oparte na zależnościach dostarczonych do modułu.

## Walidacja i testy

Walidację realizują moduł `validate.ts` oraz polecenie `plugin validate`. Status częściowy: podkomendy `plugin test` oraz `plugin eval` nie są jeszcze obecne.

## Serwery MCP dostarczane przez plugin

Moduł `plugin-mcp.ts` buduje serwery z pola `mcpServers` manifestu, podstawia tokeny `${DANACO_PLUGIN_ROOT}` oraz `${DANACO_PROJECT_DIR}`, a `registryMcp` przekazuje je do łączenia jako `pluginServers`. Mechanizm ten łączy się z opisem w `docs/mcp.md`. Zastrzeżenie: `reloadPlugins` nie rejestruje na żywo narzędzi ani serwerów MCP pochodzących z nowo dodanych pluginów, ponieważ wymaga to pełnej przebudowy rejestru narzędzi.

## Hooki pluginu

Moduł `plugin-hooks.ts` rejestruje hooki w istniejącym `HookRegistry`:

- `tool.describe` odwzorowuje się na site `CORE_SITES` „tool.describe”.
- `tool.call` odwzorowuje się na `HookEvent` `PreToolUse`.
- `tool.check` odwzorowuje się na `HookEvent` `PermissionRequest`.

Dedykowane site `tool.call` oraz `tool.check` nie istnieją; luka ta jest odnotowana, a nowy site nie jest dodawany.

Status częściowy: handlery są rejestrowane w żywym rejestrze hooków, lecz dostarczony runner pozostaje zachowawczym mechanizmem przekazującym, ponieważ bramkowane wykonanie polecenia należy do sektora hooków oraz uprawnień, nieobecnego w tym worktree. Rejestracja jest wpięta, a wykonanie odroczone.

## Przeładowanie

Polecenie `/reload-plugins` jest aktywne: moduł `slash.ts` odwzorowuje efekt `reload` na operację `reloadPlugins`. Narzędzia oraz serwery MCP nowo dodanych pluginów nie są rejestrowane na żywo, co opisano powyżej.

## Bezpieczeństwo

- Treść pluginu pochodząca z katalogu nie nadaje zaufania; pole `allowed-tools` oraz uprawnienia przechodzą przez bramkę.
- Dostęp sieciowy dla marketplace przebiega wyłącznie przez `NetworkPort` dostarczony jako zależność.
- Wadliwy plugin jest izolowany i nie przerywa startu.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
