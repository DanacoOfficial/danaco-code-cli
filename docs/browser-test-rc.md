<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/browser-test-rc.md -->
<!-- Responsibility:   Documents browser-test-rc.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.0.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Konfiguracja testów przeglądarki (`.danaco-testrc`)

Plik `.danaco-testrc` w katalogu projektu (`browser-test/rc.ts`). Czytany jest podzbiór YAML.

## Składnia

- Klucz najwyższego poziomu: `klucz: wartość`. Komentarz `# …` po białym znaku poza cudzysłowami jest odcinany. Wiersz `---` jest pomijany.
- Skalary: tekst, `"tekst"`, `'tekst'`, liczba, `true`/`yes`/`on`, `false`/`no`/`off`, `null`/`~`.
- Lista: `[a, b]` albo wiersze `- a` pod kluczem. Mapa: `{k: v}` albo wiersze `klucz: wartość` pod kluczem.
- Klucze `__proto__`, `constructor` i `prototype` są odrzucane. Wiersz zaczynający się tabulatorem, wiersz niezrozumiały, niespodziewane wcięcie i wpis mapy pod kluczem niebędącym mapą są pomijane z ostrzeżeniem (`line N: …`). Klucz bez wartości i bez wpisów jest usuwany.

## Klucze (`readTestConfig`)

| Klucz | Znaczenie |
|---|---|
| `baseUrl` | adres bazowy aplikacji: `http` albo `https`, bez danych logowania; fragment jest odcinany. Domyślnie `http://localhost:3000`; zła wartość daje ostrzeżenie i domyślny adres |
| `allowedOrigins` | lista dozwolonych adresów poza bazowym, w postaci `https://host[:port]` albo `host[:port]`; powtórzenia są usuwane, zły wpis jest pomijany z ostrzeżeniem |
| `browser` | przeglądarka (`chromium`, `chrome`, `msedge`); patrz `docs/browser-test-tools.md` |
| `setupCommand` | polecenie przygotowujące dane przed uruchomieniem; wykonywane dopiero po zgodzie użytkownika, musi być bezpieczne przy powtórzeniu |

Wynik zawiera też `baseUrlIsLocal` (host lokalny wg `isLocalHost`) i `warnings`.

## Reguły adresów

- `isLocalHost`: `localhost`, `*.localhost`, 127.0.0.0/8, `0.0.0.0`, `::1`, `::` i zapisy IPv4-mapped (`::ffff:127.0.0.1`, `::ffff:7f00:1`).
- `normaliseOrigin`: wpis ze ścieżką (także końcowym `/`), zapytaniem, spacją, maską portu `:*`, złym hostem lub portem poza 1–65535 jest odrzucany; schemat i host są zapisywane małymi literami, domyślny port jest pomijany.
- `parseBaseUrl`: adres z danymi logowania jest odrzucany; zapis liczbowy hosta jest normalizowany przez WHATWG URL (`http://1234` to `http://0.0.4.210`).

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
