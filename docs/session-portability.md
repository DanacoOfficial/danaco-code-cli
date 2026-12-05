<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/session-portability.md -->
<!-- Responsibility:   Documents session-portability.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Przenośność sesji między hostami i systemami operacyjnymi
Odpowiedzialność: Dokument opisuje wyznaczanie katalogu sesji per system, stabilny identyfikator komputera, zasady oceny blokady sesji oraz kod błędu otwarcia sesji zajętej.
Zależności:       Moduły src/session/store.ts, src/session/machine-id.ts i src/session/lock.ts.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Przenośność sesji między hostami i systemami operacyjnymi

Dokument opisuje, jak Code CLI wyznacza katalog sesji, identyfikuje komputer i ocenia blokadę sesji,
aby sesje działały jednakowo na różnych hostach i systemach operacyjnych. Pełny opis zapisu sesji,
wznowienia i poleceń sesji zawiera dokument `session/README.md`.

## 1. Katalog sesji

Katalog sesji nie zależy od nazwy hosta ani od stałej ścieżki infrastruktury. Bez jawnej konfiguracji
jest podkatalogiem `sessions` katalogu danych produktu właściwego dla systemu operacyjnego.

| System | Katalog sesji bez jawnej konfiguracji |
|---|---|
| Linux | `$XDG_DATA_HOME/danaco-code/sessions`, a bez `XDG_DATA_HOME` `$HOME/.local/share/danaco-code/sessions` |
| macOS | `~/Library/Application Support/danaco-code/sessions` |
| Windows | `%APPDATA%\danaco-code\sessions` |

Reguły wyboru, od najwyższego pierwszeństwa:

1. `DANACO_CODE_CLI_ENGINE_SESSIONS_ROOT` — jawny katalog sesji.
2. Katalog `$HOME/.danaco/sessions` z wcześniejszego układu, gdy istnieje, a katalog z tabeli nie
   istnieje; takie sesje pozostają używane.
3. Katalog z tabeli.

Zmienne `DANACO_CODE_CLI_DATA_ROOT` i `DANACO_CODE_CLI_PRODUCT_DIRECTORY` zmieniają katalog danych produktu (zob.
`installation.md`).

| Zmienna | Wartość domyślna | Znaczenie |
|---|---|---|
| `DANACO_CODE_CLI_ENGINE_SESSIONS_ROOT` | `<katalog danych produktu>/sessions` | katalog sesji |
| `DANACO_CODE_CLI_ENGINE_SESSION_DIR` | brak | katalog danych nowej sesji; `<katalog sesji>/<id>` jest wtedy dowiązaniem; pomijany przy wznowieniu, rozwidleniu i `/clear` |
| `DANACO_CODE_CLI_ENGINE_TRANSCRIPT_FILE` | `transcript.jsonl` | nazwa pliku transkryptu |

## 2. Identyfikator komputera

Komputer jest rozpoznawany stabilnym identyfikatorem niezależnym od nazwy hosta. Identyfikator ma od 8
do 128 znaków spośród liter, cyfr, kropki, podkreślenia i myślnika. Kolejność ustalania:

1. zmienna `DANACO_CODE_CLI_MACHINE_ID`, jeżeli ma poprawny kształt;
2. plik `machine-id` w katalogu danych produktu; przy pierwszym użyciu jest tworzony z losowej wartości
   (prawa `0600`, katalog `0700`) i od tej chwili pozostaje niezmienny, także po zmianie nazwy hosta,
   w kontenerze i na świeżym komputerze; dwa procesy startujące równocześnie uzgadniają jedną wartość;
   plik uszkodzony lub pusty jest zastępowany nową wartością;
3. gdy katalog danych nie jest zapisywalny: wartość pochodna od nazwy hosta w postaci `host-<nazwa>`,
   nieutrwalana.

Przykłady:

```
export DANACO_CODE_CLI_MACHINE_ID=stanowisko-prace-01
cat "$XDG_DATA_HOME/danaco-code/machine-id"
```

## 3. Blokada sesji

Sesja może być otwarta przez jeden proces naraz. Plik `session.lock` w katalogu sesji (prawa `0600`)
jest zakładany atomowo przez dowiązanie pliku tymczasowego. Rekord blokady ma pola `pid`,
`startedAt`, `hostname` (pole informacyjne), `sessionId` oraz `machineId`. Rekordy zapisane przed
wprowadzeniem identyfikatora komputera, bez pola `machineId`, są nadal odczytywane.

### 3.1. Ocena istniejącej blokady

| Warunek | Rozstrzygnięcie |
|---|---|
| ten sam `machineId` i proces istnieje (brak uprawnień do procesu także oznacza, że istnieje) | blokada aktualna: otwarcie jest odrzucane |
| ten sam `machineId` i proces nie istnieje | blokada martwa: jest usuwana i przejmowana |
| inny `machineId` i wiek blokady do 24 godzin | blokada aktualna: otwarcie jest odrzucane |
| inny `machineId` i wiek blokady powyżej 24 godzin albo nieczytelny znacznik czasu | blokada nieaktualna: jest przejmowana |
| rekord bez `machineId` i ta sama nazwa hosta | ocena według istnienia procesu |
| rekord bez `machineId` i inna nazwa hosta | ocena według wieku (24 godziny) |

Zwolnienie blokady usuwa plik wyłącznie wtedy, gdy nadal odpowiada rekordowi założonemu przez ten
proces, więc nie usuwa blokady przejętej w międzyczasie.

### 3.2. Kod błędu

| Kod | Komunikat | Przyczyna |
|---|---|---|
| `ERR_SESSION_LOCKED` | `Error: Session <id> is open in process <pid>.` | sesja jest otwarta w innym żywym procesie |

## 4. Wznowienie sesji

Przykłady poleceń:

```
danaco-code --continue
danaco-code --resume <identyfikator sesji>
```

Flaga `-c`/`--continue` wybiera najnowszą sesję katalogu roboczego, a `-r`/`--resume` wskazaną sesję.
Komunikaty i zachowanie przy braku sesji albo sesji z innego katalogu opisuje dokument
`session/README.md`.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
