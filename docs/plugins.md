<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Pluginy (src/plugins)

Plugin to treść zewnętrzna dostarczająca skille, hooki, komendy, agentów oraz serwery MCP. Wczytanie
pluginu nie nadaje mu zaufania: jego `allowed-tools` i uprawnienia przechodzą przez bramkę uprawnień,
nie omijają jej. Wadliwy plugin jest izolowany (wzór `failures` z łączenia serwerów MCP) i nie
zatrzymuje pozostałych.

Katalog kodu: `src/plugins`.

## Manifest

Kanoniczny katalog manifestu to `.danaco-plugin/`; loader przyjmuje też `.claude-plugin/` oraz samo
`plugin.json` dla zgodności (`manifest.ts`). Pola manifestu:

- `name` — wymagane.
- `version` — semver, wymagane do publikacji.
- `description`, `displayName`, `author { name, email?, url? }`, `keywords[]`.
- `mcpServers { }` — serwery MCP dostarczane przez plugin.
- nadpisania ścieżek `commands` / `agents` / `hooks` / `skills`.

Layout katalogu: `skills/`, `hooks/`, `commands/`, `agents/`, `.mcp.json`.

## Odkrywanie i cykl życia

`discovery.ts` buduje źródła, `loader.ts` i `createPluginHost` prowadzą cykl życia:

1. **Odkrywanie** — `DANACO_PLUGINS_DIRS`, flaga `--plugin-dir` (wstrzykiwana do `DANACO_PLUGINS_DIRS`),
   marketplace oraz lista `DANACO_PLUGINS_ENABLED`. Wyłącznik grupy `DANACO_CODE_CLI_PLUGINS` wyłącza
   całe odkrywanie.
2. **Odczyt i walidacja manifestu** — `manifest.ts`, `validate.ts`.
3. **Ładowanie komponentów** z izolacją wadliwego pluginu.
4. **Rejestracja** — MCP przez interfejs łączenia, hooki przez `HookRegistry`, skille przez podsystem
   skilli, komendy przez rejestr komend.
5. **Przeładowanie** — `reloadPlugins` odświeża rejestr i ponawia rejestrację hooków.

## Włączanie

`enable.ts` czyta `DANACO_PLUGINS_ENABLED` (odpowiednik `enabledPlugins`). Token katalogu pluginu to
`${DANACO_PLUGIN_ROOT}`, a katalogu projektu `${DANACO_PROJECT_DIR}` (podstawiane m.in. w serwerach MCP
pluginu, z aliasami `CLAUDE_*` dla zgodności).

## Marketplace

`marketplace.ts` wczytuje `.danaco-plugin/marketplace.json`:
`{ name, owner?, metadata?, plugins: [{ name, source, version?, description? }] }`. Źródła z
`DANACO_PLUGINS_MARKETPLACES` (odpowiednik `known_marketplaces` / `extraKnownMarketplaces`), z blokadami
`blockedMarketplaces`. Pamięć podręczna: `DANACO_PLUGINS_CACHE_DIR`.

Status `partial`: obsługiwany jest marketplace lokalny (system plików). Pobieranie marketplace z adresu
sieciowego ma przechodzić wyłącznie przez wstrzyknięty `NetworkPort`; nie jest jeszcze wpięte.

## Narzędzia modelu

`model-tools.ts` wystawia (taksonomia Danaco, PascalCase):

- `ListPlugins`, `SearchPlugins` — wykaz i wyszukiwanie.
- `SuggestPluginInstall` — propozycja instalacji.
- `InstallPlugin`, `PublishPlugin` — instalacja i publikacja (nad wstrzykniętymi zależnościami).

## Walidacja i testy

`validate.ts` oraz `plugin validate`. Status `partial`: podkomendy `plugin test` i `plugin eval` nie są
jeszcze obecne.

## MCP dostarczany przez plugin

`plugin-mcp.ts` buduje serwery z `mcpServers` manifestu, podstawia tokeny `${DANACO_PLUGIN_ROOT}` /
`${DANACO_PROJECT_DIR}`, a `registryMcp` przekazuje je do łączenia jako `pluginServers`. Spina się z
`docs/mcp.md`. Zastrzeżenie: `reloadPlugins` nie rejestruje na żywo narzędzi ani serwerów MCP nowo
dodanych pluginów (wymaga pełnej przebudowy rejestru narzędzi).

## Hooki pluginu

`plugin-hooks.ts` rejestruje hooki w istniejącym `HookRegistry`:

- `tool.describe` → site `CORE_SITES` „tool.describe”.
- `tool.call` → `HookEvent` `PreToolUse`.
- `tool.check` → `HookEvent` `PermissionRequest`.

Dedykowanych site `tool.call` / `tool.check` nie ma; luka jest odnotowana, a nowy site nie jest dodawany.

Status `partial`: handlery są rejestrowane w żywym rejestrze hooków, lecz wstrzyknięty runner jest
zachowawczym passthrough — bramkowane wykonanie polecenia należy do sektora hooków/uprawnień, nieobecnego
w tym worktree. Rejestracja wpięta, wykonanie odroczone.

## Przeładowanie

Polecenie `/reload-plugins` działa: `slash.ts` mapuje efekt `reload` na `reloadPlugins`. Narzędzia i
serwery MCP nowo dodanych pluginów nie są rejestrowane na żywo (udokumentowane wyżej).

## Bezpieczeństwo

- Treść pluginu z katalogu nie nadaje zaufania; `allowed-tools` i uprawnienia przechodzą przez bramkę.
- Sieć (marketplace) tylko przez wstrzyknięty `NetworkPort`.
- Wadliwy plugin jest izolowany i nie przerywa startu.
