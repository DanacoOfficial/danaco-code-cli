<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/browser-test-spec.md -->
<!-- Responsibility:   Documents browser-test-spec.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.0.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Format specyfikacji testu przeglądarki (`browser-test/spec.ts`)

Jedna specyfikacja to jeden plik Markdown w `.danaco-test/specs/`. Nazwa: małe słowa połączone łącznikami i `.md` (np. `search-finds-an-article.md`). Pliki zaczynające się od `_` i `README.md` są pomijane.

```markdown
---
id: dt_k3xq5mwa      # nadaje pomocnik uruchomienia; w pliku pisanym ręcznie pomiń
allow_navigation: true   # domyślnie false: dojście do wszystkiego klikaniem od adresu bazowego
timeout_ms: 180000   # budżet czasu; domyślnie około 3 minut (DEFAULT_TIMEOUT_MS = 180000)
tags: [creates-data] # creates-data oznacza specyfikację, której kroki dodają rekordy
area: search         # jedno słowo małymi literami
---
# Search finds an article

From the landing page, search for "refund".

## Passes when
- Must: the results list shows an entry titled "Refund policy".
- Must not: the text "No articles match your search".
```

## Części

| Część | Wymagania |
|---|---|
| `# tytuł` | jeden wiersz; etykieta w wynikach |
| treść pod tytułem (może zawierać `## Steps`) | cel i dane, nie kliknięcia; strony nazywane ścieżką (`/pricing`), nigdy pełnym adresem |
| `## Passes when` | co najmniej jeden wiersz `- Must: …` albo `- Must not: …` o ekranie końcowym |

Front matter jest opcjonalny. Znane klucze: `id` (`dt_` i 8 znaków `a-z0-9`), `allow_navigation` (`true`/`false`), `timeout_ms` (liczba całkowita dodatnia), `tags` (lista w nawiasach kwadratowych), `area` (jedno słowo `a-z`). Pozostałe klucze są zachowywane w `extra` i ignorowane. Komentarz po ` #` w wartości jest odcinany.

## Błędy i ostrzeżenia (`parseSpec`)

Błędy (specyfikacja nie jest wczytana): zła nazwa pliku, niezamknięty front matter, zła wartość znanego klucza, brak tytułu, kroków albo sekcji `## Passes when` bez kryterium, adres `http(s)://` w treści (adres pochodzi z `baseUrl` w `.danaco-testrc`), `{run}` w tytule, w ścieżce albo bezpośrednio przed cyfrą lub myślnikiem z cyfrą.

Ostrzeżenia: kryterium niesprawdzalne z jednego zrzutu ekranu („the page loads”, „no error”), `{run}` tylko w krokach albo tylko w Must, `{run}` bez znacznika `creates-data`.

## Znacznik `{run}`

Jedyny znacznik formatu. Pisany tak samo w wartości wpisywanej w krokach i w wierszu Must, który ją cytuje; `expandRun(tekst, runStamp(data))` podstawia krótki znacznik uruchomienia `MMDD-GGMMSS` (np. `1017-102442`), więc rekord po wcześniejszym uruchomieniu nie spełni kryterium.

## Funkcje modułu

`parseSpec`, `loadSpecs(katalogProjektu)` (specyfikacje i lista błędnych plików), `isSpecFileName`, `specFileNameFor(tytuł)`, `mintSpecId`, `runStamp`, `expandRun`.

Runner, który wykonuje specyfikacje, nie jest częścią tego modułu.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
