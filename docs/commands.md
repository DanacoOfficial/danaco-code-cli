<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Polecenia „/” (src/commands)

Rejestr poleceń wpisywanych ze znakiem ukośnika. Polecenie dostaje migawkę stanu sesji i zwraca
tekst oraz opcjonalny efekt; host (tryb interaktywny albo tryb usługi) wykonuje efekt. Dzięki temu
polecenia nie sięgają do rdzenia sesji Code CLI i dają się testować osobno.

## Interfejs
- `createBuiltinRegistry()` — zwraca rejestr z wbudowanymi poleceniami grupy podstawowej.
- `registry.parse(wiersz)` — rozkłada „/nazwa reszta” na `{ command, args }`; `undefined` dla
  nieznanej nazwy.
- `registry.find(nazwa|alias)` — zwraca polecenie albo `undefined`.
- `registry.list()` — polecenia posortowane nazwą (do `/help` i podpowiedzi).
- `isCommandInput(wiersz)` — czy wiersz zaczyna się od ukośnika.

## Kontrakt polecenia
`Command { name, aliases, description, argumentHint, kind, run(args, context) }`.
`run` zwraca `CommandResult { text, view?, effect? }`. `CommandContext` to migawka tylko do
odczytu: model, tryb uprawnień, katalog, sesja, narzędzia, serwery MCP, pliki pamięci, katalog
kodów modeli, koszt, tury, zajętość kontekstu, hooki, wersje.

## Efekty dla hosta
`CommandEffect` obejmuje m.in.: `clear`, `compact`, `quit`, `setModel`, `setPermissionMode`,
`resume`, `openConfig`, `setEffort`, `setAutoCompact`, `rename`, `init`, `addDir`, `setCwd`,
`export`, `copy`, `setTheme`, `setOutputStyle`, `openView`, `toggle`, `reload`, `setGoal`,
`restart`, `rewind`, `branch`, `fork`, `subtask`, `review`, `setColor`, `setRenderer`, `importFile`,
`manageMcp`, `editMemory`, `memory` (działania `/memory`: `show`, `add`, `forget`, `mode`) i `operatorTool`.
Host mapuje każdy efekt na metodę sesji Code CLI właściwą dla swojego trybu uruchomienia.

## Wpięcie w hoście
1. Zbuduj rejestr raz na sesję.
2. Dla wiersza wejścia sprawdź `isCommandInput`; jeśli tak, `parse`, uruchom `run` z aktualną
   migawką stanu, pokaż `text`, a `effect` wykonaj metodą sesji Code CLI.
3. Nieznane polecenie zgłoś i zaproponuj `/help`.
W trybie usługi to samo wejście trafia jako żądanie sterujące; efekt wykonuje runner usługi.

## Zakres
Zaimplementowana grupa podstawowa (lokalna): rozmowa i kontekst, model i tryby, zasoby i pamięć,
sesja i katalogi, agenci i zadania. Polecenia związane z chmurą dostawcy są pominięte (inwentarz w
katalogu sesji).
