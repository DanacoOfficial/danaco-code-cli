<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/browser-test-auth-state.md -->
<!-- Responsibility:   Documents browser-test-auth-state.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.0.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Zapisany stan logowania (`browser-test/auth-state.ts`)

Plik `storageState.json` (format Playwright: `cookies[]` i `origins[]`) przechowuje sesję zalogowanego konta testowego. Moduł jest biblioteką: skrypt logowania i runner nie są jeszcze częścią tego kodu.

## Zasady

- Plik zapisywany jest prywatnie: katalog 0700, plik 0600, przez plik tymczasowy i zmianę nazwy. Zapis przez dowiązanie symboliczne (plik albo jeden z dwóch katalogów nad nim) kończy się błędem.
- Zapisany plik niesie `project` (bezwzględna ścieżka katalogu projektu). Plik obcego albo bez tego pola nie jest używany ani zmieniany.
- Maksymalny własny plik: 16 MiB (`MAX_OWN_STATE_BYTES`); stan zwrócony przez skrypt logowania: 1 MiB (`MAX_STATE_BYTES`).
- Do przeglądarki trafiają tylko wpisy maszyny lokalnej (`localhost`, `127.0.0.1`, `::1`) i, gdy podano adres bazowy, tylko jego port (`filterStateToLoopback`). Ciasteczka z `url` są zapisywane jako `domain` i `path`.

## Funkcje

| Funkcja | Działanie |
|---|---|
| `storageStateShapeProblem` | pierwszy błąd kształtu albo `null`; ciasteczko wymaga `name`, `value` i albo `url`, albo pary `domain`+`path` (nie obu), `expires` w sekundach, `sameSite` `Strict`/`Lax`/`None`; origin `http(s)` z `localStorage` |
| `filterStateToLoopback` | zawężenie do hosta lokalnego; wynik z `kept`, `dropped` i `otherLoopbackPorts` |
| `writePrivateFile`, `writeAuthState` | prywatny zapis; `writeAuthState` dodaje tożsamość projektu i odrzuca zapis ponad 16 MiB |
| `ensureAuthFile` | tworzy pusty stan, gdy brak pliku; inicjuje pusty plik; odrzuca plik obcego projektu, zbyt duży i nieregularny; zawęża stan; nieczytelny zastępuje pustym. Z `privateFolder: false` plik nigdy nie jest zmieniany |
| `authFileInfo`, `savedSessionCheckable`, `stateHasContent` | opis pliku (liczby, wiek, najwcześniejsze wygaśnięcie, czy wygasł, tryb) bez wartości |
| `projectIdentityPath`, `projectSlug`, `wrongProject` | tożsamość projektu, nazwa katalogu stanu (`<nazwa>-<sha256>`) i opis rozbieżności |

Katalog prywatny stanu (`privateDir` z oryginału, zależny od `XDG_CONFIG_HOME`, `APPDATA` i zaufanego katalogu domowego) nie jest tu zaimplementowany; wywołujący podaje ścieżkę pliku.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
