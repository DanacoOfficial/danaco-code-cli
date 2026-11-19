<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Zgodność modułów work-mode z oryginałem

Testy `compat.test.ts` uruchamiają moduły `evidence`, `reports`, `supervisor`, `debugger` i `team` na przypadkach
z `fixtures/cases-*.json` i porównują wyniki z nagraniami oryginału w Pythonie (`fixtures/expected-*.json`).
Przypadek opisuje funkcję, argumenty, pliki, katalogi, zmienne środowiska i polecenia przygotowania; wynik zawiera
wartość zwróconą, błąd (klasa i treść), argumenty po wywołaniu oraz zawartość wskazanych plików.

Nagranie powstaje poleceniem `generator/genfix.sh <moduł>…` z działającym oryginałem w katalogu `scripts` serwera
(zmienna `SCRIPTS_DIRECTORY`). Generator podmienia katalog kodu na `fixtures/code`, czas i losowość, a moduły
`gateway_runner`, `background_agents` i `commands` zastępuje mockami sterowanymi z przypadku.
Nagrania zawierają ścieżki katalogu roboczego jako `<ROOT>`, a czasy jako znaczniki `<ISO>` i `<TS>`.
