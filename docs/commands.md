<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/commands.md -->
<!-- Responsibility:   Documents commands.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Polecenia rozpoczynające się od ukośnika (src/commands)
Odpowiedzialność: Dokument opisuje rejestr poleceń rozpoczynających się od ukośnika, ich interfejs oraz wbudowaną grupę podstawową.
Zależności:       Moduł src/commands.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Polecenia rozpoczynające się od ukośnika (src/commands)

Sektor prowadzi rejestr poleceń wpisywanych ze znakiem ukośnika. Polecenie otrzymuje migawkę stanu sesji i zwraca tekst oraz opcjonalny efekt, który wykonuje host, czyli tryb interaktywny albo tryb usługi. Dzięki temu rozdzieleniu polecenia nie sięgają bezpośrednio do rdzenia sesji Code CLI i podlegają testowaniu w izolacji.

## Interfejs

- `createBuiltinRegistry()` zwraca rejestr zawierający wbudowane polecenia grupy podstawowej.
- `registry.parse(wiersz)` rozkłada wejście w formacie „/nazwa reszta” na strukturę `{ command, args }` i zwraca `undefined` dla nieznanej nazwy.
- `registry.find(nazwa | alias)` zwraca polecenie albo wartość `undefined`.
- `registry.list()` zwraca polecenia posortowane według nazwy, na potrzeby polecenia `/help` oraz podpowiedzi.
- `isCommandInput(wiersz)` rozstrzyga, czy wiersz rozpoczyna się od ukośnika.

## Kontrakt polecenia

Polecenie ma postać `Command { name, aliases, description, argumentHint, kind, run(args, context) }`. Metoda `run` zwraca `CommandResult { text, view?, effect? }`. Struktura `CommandContext` jest migawką tylko do odczytu i obejmuje: model, tryb uprawnień, katalog, sesję, narzędzia, serwery MCP, pliki pamięci, katalog kodów modeli, koszt, liczbę tur, zajętość kontekstu, hooki oraz wersje.

## Efekty dla hosta

Struktura `CommandEffect` obejmuje między innymi: `clear`, `compact`, `quit`, `setModel`, `setPermissionMode`, `resume`, `openConfig`, `setEffort`, `setAutoCompact`, `rename`, `init`, `addDir`, `setCwd`, `export`, `copy`, `setTheme`, `setOutputStyle`, `openView`, `toggle`, `reload`, `setGoal`, `restart`, `rewind`, `branch`, `fork`, `subtask`, `review`, `setColor`, `setRenderer`, `importFile`, `manageMcp`, `editMemory`, `memory` (działania polecenia `/memory`: `show`, `add`, `forget`, `mode`) oraz `operatorTool`. Host odwzorowuje każdy efekt na metodę sesji Code CLI właściwą dla swojego trybu uruchomienia.

## Polecenie /output-style

`/output-style` bez argumentu przedstawia dostępne style odpowiedzi z opisem, pochodzeniem i oznaczeniem stylu bieżącego; wykaz pochodzi z pola `outputStyles` migawki sesji. `/output-style <nazwa>` zleca hostowi efekt `setOutputStyle`, a komunikat o wyniku, także o nieznanej nazwie, zwraca sesja Code CLI. Style, ich egzekwowanie, style własne i zmienne opisuje dokument `docs/output-styles.md`.

## Polecenie diagnostyczne /host

`/host [raport | plan]` przedstawia zdolności hosta ustalone przez jeden wykrywacz `src/core/host-capabilities.ts`: klienta i generator kluczy OpenSSH (z kontrolą tożsamości implementacji), GnuPG, magazyn sekretów, QEMU, środowiska kontenerowe, menedżer pakietów oraz komponenty natywne. Raport zawiera wersje programów i liczbę braków, a argument `plan` przedstawia plan provisioningu: komponenty dociągane przez `src/provisioning` (`applyProvisioningPlan`), pakiety systemowe do instalacji przez operatora oraz czynności ręczne. Polecenie wyłącznie odczytuje stan hosta i niczego nie instaluje.

## Polecenia Danaco Environments i sterowania zdalnego

Moduły `src/commands/builtin/cloud.ts` i `src/commands/builtin/remote-control.ts` udostępniają trzy polecenia, które
obsługują tryby opisane w dokumencie o celach wykonania. Każde wywołanie sięga do bramy danaco-code przez klienta z
katalogu `src/cloud`. Gdy brakuje adresu interfejsu albo punktu bramy, polecenie zwraca komunikat
`usługa niedostępna (do dokończenia): <nazwa elementu>`.

| Polecenie | Działanie |
|---|---|
| `/remote-env [środowisko]` | bez argumentu wypisuje środowiska konta z oznaczeniem środowiska domyślnego, a z argumentem (identyfikator, nazwa albo numer z listy) ustawia środowisko domyślne dla agentów w chmurze Danaco |
| `/remote-control [nazwa, status albo off]` | włącza, opisuje albo wyłącza sterowanie tym urządzeniem z telefonu; alias `/rc` |
| `/teleport [identyfikator sesji]` | bez argumentu wypisuje sesje konta w chmurze, a z argumentem przenosi sesję na to urządzenie i zwraca efekt `resume`, który otwiera ją lokalnie |

## Wpięcie w hoście

1. Zbuduj rejestr jednokrotnie na sesję.
2. Dla wiersza wejścia sprawdź warunek `isCommandInput`. Jeżeli jest spełniony, wykonaj `parse`, uruchom `run` z aktualną migawką stanu, wyświetl pole `text`, a efekt wykonaj metodą sesji Code CLI.
3. Nieznane polecenie zgłoś i zaproponuj polecenie `/help`.

W trybie usługi to samo wejście trafia jako żądanie sterujące, a efekt wykonuje runner usługi.

## Zakres

Zaimplementowana jest lokalna grupa podstawowa obejmująca: rozmowę i kontekst, model i tryby, zasoby i pamięć, sesję i katalogi oraz agentów i zadania. Polecenia związane z chmurą dostawcy są celowo pominięte, a ich inwentarz znajduje się w katalogu sesji.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
