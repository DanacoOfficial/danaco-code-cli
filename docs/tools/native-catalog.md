<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/tools/native-catalog.md -->
<!-- Responsibility:   Documents native-catalog.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Wykaz startowy narzędzi natywnych i definicje na żądanie w Danaco Code CLI
Odpowiedzialność: Dokument opisuje wykaz startowy narzędzi natywnych, definicje wysyłane w żądaniu, doręczanie schematu i skilla przy pierwszym użyciu oraz widoczność pluginów i skilli narzędzi.
Zależności:       Moduły src/tools/native, src/tools oraz src/engine.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Wykaz startowy narzędzi natywnych i definicje na żądanie w Danaco Code CLI

Dokument opisuje, jak Danaco Code CLI w repozytorium produktu podaje modelowi narzędzia natywne: wykaz startowy z opisami krótkimi, definicje wysyłane w polu `tools` żądania, doręczenie schematu i skilla przy pierwszym użyciu oraz widoczność pluginów i skilli narzędzi w mechanizmie pluginów i skilli Code CLI. Liczby pochodzą z uruchomienia na kopii źródła narzędzi natywnych.

## 1. Podział odpowiedzialności

| Element | Moduł | Działanie |
|---|---|---|
| Opis krótki, schemat i skill narzędzia | `src/tools/native/plugins/<plugin>/tools/<Narzędzie>/{tool.json, schema.json, SKILL.md}` | wpięta kopia źródła; jedyne miejsce treści |
| Katalog rdzenia natywnego | `src/tools/native/core/catalog.ts`, `definitions.ts`, `executor.ts` | `ToolCatalog.short`, `load`, zdarzenie `definition`, stan załadowania, `compacted` |
| Narzędzia oferowane modelowi | `src/tools/native-adapter/tools.ts` | `offeredNativeTools(env)`: rejestr natywny bez narzędzi z `NATIVE_WITHHELD` i bez narzędzi Operatora (`operatorOnly`); `operatorCommands(tool)` |
| Wykaz startowy i definicje dla modelu | `src/tools/native-adapter/catalog.ts` | `startCatalog(env)`, `withStartCatalog(system, catalog)`, `catalogSection(catalog, estimate)`, `catalogWire(tools, catalog)`, `measureStart(env, wire)` |
| Kontener pluginów natywnych | `src/plugins/discovery.ts`, `enable.ts` | stała `BUILTIN_PLUGINS_DIRECTORY`, pochodzenie `builtin`, włączenie bez listy `DANACO_CODE_CLI_PLUGINS_ENABLED` |
| Skille narzędzi w katalogu skilli | `src/skills/loader.ts`, `metadata.ts`, `tool.ts`, `catalog-tools.ts` | katalog pojedynczego skilla, pole `tool` z `metadata.tool`, pominięcie w opisie narzędzia `Skill`, jeden wiersz w `ListSkills` |

Code CLI nie ma własnego odroczonego ładowania schematów narzędzi: typ `ToolDefinition` w `src/sdk/types.ts` ma pola `name`, `description`, `input_schema`, `cache_control`, a pole `defer_loading` występuje wyłącznie w regule znaczników pamięci podręcznej (`src/cache/tool-markers.ts`). Mechanizmem ładowania na żądanie jest więc katalog rdzenia natywnego; Code CLI go nie powiela. Narzędzie `ToolSearch` (`src/tools/meta/tool-search.ts`) korzysta z tego samego katalogu: funkcja `deferredTools(env, loaded)` w `src/tools/native-adapter/catalog.ts` zwraca narzędzia wykazu startowego z opisem pełnym i schematem `ToolCatalog.load`, uzupełnionym o pola pierwowzoru `Fetch` i `SearchWeb`, więc `select:Fetch` daje ten sam schemat co zdarzenie `definition`.

## 2. Sposób wywołania narzędzia przed załadowaniem schematu

Interfejs modelu używany w `src/sdk` pozwala modelowi wywołać wyłącznie narzędzie zadeklarowane w polu `tools` żądania. Rozwiązanie:

1. Każde narzędzie natywne oferowane modelowi jest zadeklarowane w polu `tools` pod własną nazwą, z odesłaniem `Wykaz narzędzi wbudowanych, plugin <plugin>.` w polu `description` i schematem `{"type":"object"}`. Schemat bez pól przyjmuje dowolne argumenty, więc model wywołuje narzędzie po nazwie z wykazu bez wcześniejszego kroku.
2. Wykaz z nazwami i opisami krótkimi leży w konfiguracji systemowej sesji (punkt 3).
3. Argumenty sprawdza rdzeń natywny względem pełnego schematu. Wywołanie poprawne jest przyjmowane od razu (`work-N`), a zdarzenie `definition` z powodem `first_call` niesie schemat i część zasadniczą skilla. Wywołanie błędne jest odrzucane (`ERR invalid_argument`), a zdarzenie `definition` z powodem `invalid_arguments` niesie wiersz `Błędy wywołania: …` i schemat.
4. Zdarzenie `definition` wchodzi do rozmowy tą samą drogą co wynik: kolejka `drain()` sesji narzędzi i wstrzyknięcie przed następnym żądaniem do modelu. Schemat `Fetch` i `SearchWeb` w tym zdarzeniu ma pola pierwowzoru (`prompt`, `allowed_domains`, `blocked_domains`) dopisane przez `adaptDefinition` z `src/tools/native-adapter/prototype-fields.ts`.
5. Definicję bez wykonania zwraca też `ToolSearch` z zapytaniem `select:<nazwy>`; wynik to blok `<functions>` z opisem pełnym i schematem.

Odrzucone warianty:

| Wariant | Powód odrzucenia |
|---|---|
| jedno narzędzie pośredniczące z parametrami `tool` i `input` | model nie wywołuje narzędzia po nazwie; kontrola uprawnień i hooki `PreToolUse` widziałyby jedną nazwę dla 126 narzędzi |
| odroczone ładowanie po stronie interfejsu modelu (`defer_loading` z wyszukiwaniem narzędzi) | wymaga rundy wyszukiwania przed pierwszym wywołaniem i nie doręcza skilla |
| opisy krótkie w polu `tools` bez wykazu w konfiguracji systemowej (stan etapu podstawy) | brak podziału na pluginy, brak oznaczenia poleceń Operatora i reguł wywołania; rozmiar podany w punkcie 6 |

Koszt wybranego rozwiązania: 14 296 znaków deklaracji w polu `tools` na 126 narzędzi (średnio 113 znaków na narzędzie) obok wykazu 46 726 znaków; pierwsze użycie narzędzia dokłada do rozmowy jedno zdarzenie `definition` (schemat w całości, część zasadnicza skilla do 3000 znaków, całość do 24 000 znaków). Model nie zna parametrów przed pierwszym wywołaniem: pierwsze wywołanie z błędnymi argumentami kosztuje jedną rundę, której można uniknąć wywołaniem `{"definition": true}`.

## 3. Wykaz startowy

`startCatalog(env)` zwraca `{ plugins, tools, pluginOf, text, chars }`. Treść `text`:

```
Narzędzia wbudowane: 126 w 18 pluginach. Wykaz podaje nazwę i opis krótki każdego narzędzia; parametrów tu nie ma. …

[agent] Agenci w tle
- AgentDebug: …
- AgentHandback: …

[files] Pliki
- Delete: …
```

| Cecha | Realizacja |
|---|---|
| Kolejność | pluginy według nazwy, narzędzia w pluginie według nazwy; dwa wywołania dają identyczną treść |
| Opis krótki | `ToolCatalog.short(tool)`: pole `short` z `plugin.json`, do 500 znaków |
| Parametry | brak; schemat doręcza zdarzenie `definition` |
| Narzędzie Operatora | pominięte w wykazie i w rejestrze Code CLI (punkt 5) |
| Polecenia Operatora | dopisek `Polecenia wyłącznie dla Operatora: <polecenia>.` przy `MediaVoice`, `SessionAttach`, `SessionWorkspace` |
| Miejsce | `withStartCatalog(keys.systemPrompt, catalog)`: zaraz po stałej treści systemowej, przed katalogiem roboczym i instrukcjami projektu |
| Pamięć podręczna | treść jest stała w sesji; pole `tools` i pole `system` leżą przed wiadomościami, a plan żądania (`applyRequestPlan`) stawia znacznik `cache_control` z zasięgiem `global` na bloku statycznym `system` (z wykazem) i znacznik na ostatniej wiadomości, więc wykaz jest w przedrostku objętym pamięcią podręczną; definicje narzędzi nie niosą znacznika, jak w pierwowzorze |
| Marker granicy | wykaz leży przed markerem `__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__` (`composeSystemPrompt`, `src/cache/system-blocks.ts`); plan żądania zdejmuje marker przed wysłaniem |
| Kompakcja | wykaz jest w polu `system`, więc kompakcja historii go nie usuwa |

## 4. Definicja na żądanie

| Wymaganie | Zachowanie sprawdzone testem |
|---|---|
| schemat i skill dokładnie raz na sesję | pierwsze wywołanie `Stat` daje zdarzenie `definition` (`first_call`) przed zdarzeniem `result`; drugie i trzecie wywołanie nie dają zdarzenia |
| wykonanie bez dodatkowej rundy | pierwsze wywołanie z poprawnymi argumentami zwraca `work-1`; pętla agenta wykonuje trzy wywołania w czterech żądaniach do modelu |
| błędne argumenty | `ERR invalid_argument`, zdarzenie `definition` z wierszem `Błędy wywołania: …` i schematem, brak zdarzenia `result` |
| skill w części zasadniczej z odesłaniem | sekcje „Do czego służy”, „Zasady działania”, „Pułapki i typowe błędy”; ostatni wiersz `Pełna definicja (schemat i cały skill): <katalog sesji>/native/catalog/<Narzędzie>.md` |
| dociągnięcie bez wykonania | wywołanie narzędzia z jedynym polem `{"definition": true}` zwraca `definition-1 (definicja narzędzia Write, bez wykonania)` i zdarzenie `definition` (`explicit`) |
| stan załadowania w katalogu sesji | `<katalog sesji>/native/catalog/loaded-<klucz>.json`; po zamknięciu i ponownym otwarciu sesji narzędzi to samo narzędzie nie dostaje definicji drugi raz |
| ponowne doręczenie po kompakcji | `native.executor.compacted(["Stat"])` zeruje stan i doręcza definicję z powodem `compaction`; `compacted()` bez nazw zeruje stan, a następne wywołanie daje `first_call` |

Wywołanie `compacted` po kompakcji historii należy do pętli agenta (`src/engine/loop.ts`, zdarzenie `compacted`).

## 5. Narzędzia Operatora

| Narzędzie | Podstawa | Rozstrzygnięcie |
|---|---|---|
| `SessionRewind` | `tool.json`: `operator: true` | nie jest w rejestrze Code CLI ani w wykazie |
| `SubpromAssist`, `SubcorAssist`, `SubverAssist` | każde polecenie kończy się `ERR operator_required` (sprawdzone uruchomieniem polecenia `status`); `tool.json` ma `operator: false` | nie są w rejestrze ani w wykazie; stała `OPERATOR_WINDOWS` do usunięcia po uzupełnieniu znacznika w źródle |
| `MediaVoice` (`listen`, `talk`, `stop`), `SessionAttach` (`add`, `remove`), `SessionWorkspace` (`add`, `remove`, `set`) | `tool.json`: znacznik `operator` poleceń | w wykazie z dopiskiem o poleceniach Operatora |
| `PromptQuery` | opis krótki zastrzega wszystko poza odczytem liczby pozycji; `tool.json` nie oznacza poleceń | w wykazie bez dopisku; polecenia poza `count` kończą się `ERR operator_required` |

Operator wywołuje narzędzie pominięte przez `native.operator(narzędzie, wejście)` sesji narzędzi; wywołanie `native.submit` tego samego narzędzia jest odrzucane.

## 6. Pomiar

Pomiar `measureStart(env, registry.wire())` na 126 narzędziach oferowanych modelowi w 18 pluginach:

| Wielkość | Znaki |
|---|---|
| wykaz startowy w konfiguracji systemowej (`catalogChars`) | 46 726 |
| deklaracje narzędzi natywnych w polu `tools` (`wireChars`) | 14 296 |
| razem na starcie sesji (`startChars`) | 61 022 |
| pełne definicje w zapisie pola `tools`: nazwa, opis z kodu, schemat (`fullWireChars`) | 336 546 |
| skille bez nagłówka YAML (`skillChars`) | 1 096 947 |
| pełne definicje razem (`fullChars`) | 1 433 493 |
| stosunek `startChars / fullChars` | 4,26% |
| stosunek `startChars / fullWireChars` | 18,13% |
| wariant odrzucony: opisy krótkie w polu `tools` ze schematem otwartym (`shortWireChars`) | 58 169 |

Rejestr `createBuiltinRegistry` ma 148 narzędzi: 126 natywnych i 22 narzędzia Code CLI. Pierwsze żądanie sesji z ustawieniami domyślnymi (`bun src/cli.ts -p` na zastępczym serwerze modelu, 20 listopada 2026) ma w polu `tools` 162 definicje: 126 natywnych z odesłaniem i schematem `{"type":"object"}` oraz 36 narzędzi Code CLI (22 z rejestru i 14 dokładanych przy starcie: skille, pluginy, łączniki, MCP), razem 42 491 znaków JSON. Wykaz z odesłaniami jest o 2853 znaki większy od wariantu z opisami w polu `tools`; pominięcie pola `description` w deklaracjach zmniejszyłoby go o około 7200 znaków.

## 7. Pluginy i skille w mechanizmie Code CLI

| Element | Zachowanie |
|---|---|
| Wykrywanie | `buildSources` dodaje `builtinDirs: [BUILTIN_PLUGINS_DIRECTORY]`; `discoverCandidates` podaje pluginy tego kontenera jako pierwsze, z pochodzeniem `builtin` |
| Włączenie | `decideEnable`: pochodzenie `builtin` jest włączone bez wpisu na liście `DANACO_CODE_CLI_PLUGINS_ENABLED`, a wpis `-<plugin>` albo `!<plugin>` je wyłącza; wyłącznik grupy `PLUGINS` (`DANACO_CODE_CLI_PLUGINS=false`) wyłącza wykrywanie w całości |
| Zestaw narzędzi sesji | `createEngine` podaje `startCatalog` nazwy załadowanych pluginów `builtin` z rejestru pluginów (`loadedBuiltinPlugins`); narzędzia natywne innych pluginów znikają z rejestru sesji (`withholdUnloaded`), z wykazu startowego i z pola `tools`, więc nie dostają też definicji ani skilla |
| Manifest | `src/tools/native/plugins/<plugin>/.danaco-plugin/plugin.json` generowany przez `bun scripts/tools-import.ts` (`skills: "tools"`); treści nie są kopiowane |
| `ListPlugins` | 19 pluginów z wersją i źródłem `builtin` |
| Skille | `loadSkills` przyjmuje katalog pojedynczego skilla (plik `SKILL.md` w katalogu z listy), więc katalogi `components.skillDirs` pluginów są ładowane; 130 skilli z polem `tool` |
| Narzędzie `Skill` | opis nie wymienia skilli z polem `tool` (dopisek jednym zdaniem); skill pozostaje wywoływalny po nazwie i zwraca pełną treść pliku |
| `ListSkills` | skille narzędzi w jednym wierszu `nazwa (Narzędzie)`; `SearchSkills` i `SuggestSkills` bez zmian |

Poprawka usterki zgłoszonej w etapie podstawy: `loadSkills` traktował każdy katalog jako korzeń i szukał w nim `<nazwa>/SKILL.md`, więc katalogi skilli z pluginów nie były ładowane.

## 8. Połączenie w pętli sesji

Wywołanie w `src/engine/agent-session.ts` jest włączone:

```ts
const toolCatalog = startCatalog(options.env, loadedBuiltinPlugins(pluginHost.registry()));
// w wywołaniu runLoop:
system: systemPrompt({ ...keys, systemPrompt: withStartCatalog(keys.systemPrompt, toolCatalog) }, options.cwd, instructions),
tools: catalogWire(wireTools(registry), toolCatalog),
```

Model dostaje opisy krótkie wyłącznie w wykazie startowym konfiguracji systemowej; pole `tools` niesie dla narzędzia natywnego odesłanie „Wykaz narzędzi wbudowanych, plugin <plugin>.” i schemat `{"type":"object"}`. Wykaz jest ustalany przy otwarciu sesji; przeładowanie pluginów (`reloadPlugins`) go nie zmienia, aby przedrostek objęty pamięcią podręczną był stały.

## 9. Kontrole

| Kontrola | Plik |
|---|---|
| wykaz, pominięcie i oznaczenie narzędzi Operatora, miejsce w konfiguracji systemowej, deklaracje dla modelu, pomiar, definicja na żądanie, stan, kompakcja, pętla agenta, pluginy i skille natywne | `tests/tools/native-adapter/catalog.test.ts` (13 testów) |
| skład rejestru bez narzędzi Operatora | `tests/tools/registry.test.ts` (7 testów) |
| kontener `builtin`, pochodzenie, włączenie | `tests/plugins/discovery.test.ts`, `enable.test.ts` |
| katalog pojedynczego skilla, pole `tool`, opis narzędzia `Skill` | `tests/skills/skills.test.ts` |

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
