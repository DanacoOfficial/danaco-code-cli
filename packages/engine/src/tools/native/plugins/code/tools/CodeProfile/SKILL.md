---
name: code-profile
description: "Profil projektu przed pierwszą zmianą w nieznanym repozytorium: języki z udziałem, moduły, punkty wejścia, polecenia budowania, testów i kontroli z pochodzeniem, pliki instrukcji projektu oraz ogniska zmian z historii git. Używaj, gdy pada „co to za projekt”, „jak to zbudować”, „jak uruchomić testy”, „gdzie jest punkt wejścia”, „które pliki zmieniają się najczęściej”, oraz na początku pracy w repozytorium, którego struktury jeszcze nie znasz."
license: "Plik LICENSE pluginu code"
metadata:
  tool: CodeProfile
  plugin: code
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/code/tools/CodeProfile/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# CodeProfile — profil projektu z poleceniami i ogniskami zmian

## Do czego służy

`CodeProfile` zwraca zwięzły profil projektu odczytany z manifestów, plików konfiguracji i historii git: języki z udziałem, moduły, punkty wejścia, polecenia budowania, testów i kontroli, pliki instrukcji projektu i ogniska zmian. Każde polecenie i każdy punkt wejścia ma pochodzenie po znaku `←`: plik i klucz albo wiersz, z którego je odczytano. Pierwszy wiersz ma postać `Profil <korzeń> — git <rewizja>, plików N [odczyt bieżący]`, ostatni podaje ścieżkę pełnego profilu w formacie JSON. Narzędzie niczego nie uruchamia i nie zmienia w projekcie.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| rozpoznać nieznany projekt: języki, moduły, polecenia, instrukcje | `CodeProfile` |
| ustalić polecenie testów albo budowania i plik, z którego pochodzi | `CodeProfile` z `sections: ["commands"]` |
| pliki zmieniane najczęściej w ostatnich dniach i zmiany niezatwierdzone | `CodeProfile` z `sections: ["hotspots"]` |
| znaleźć pliki po nazwie albo wzorcu | `SearchFile` |
| znaleźć symbol po nazwie | `SearchCode` |
| historia rewizji i pełny stan repozytorium | `GitLog`, `GitStatus` |
| jakość kodu: linter, typy, złożoność | `CodeAnalyze` |
| uruchomić znalezione polecenie testów | `TestRun` |

## Polecenia i parametry

Polecenie wybiera parametr `action`; domyślnie `show`. Oba polecenia mają te same parametry, wszystkie opcjonalne.

- `show` — zwraca profil z pamięci podręcznej sesji, a gdy jej brak albo jest nieaktualna, odczytuje projekt.
- `refresh` — zawsze odczytuje projekt z pominięciem pamięci podręcznej.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | `show`, `refresh` | nie | Polecenie. Domyślnie `show`. |
| `root` | string | nie | Korzeń projektu; ścieżka względna liczona od katalogu roboczego. Domyślnie najbliższy katalog ze znacznikiem projektu nad katalogiem roboczym. |
| `sections` | array, 1–6 pozycji | nie | Sekcje wyniku: `languages`, `modules`, `entry_points`, `commands`, `instructions`, `hotspots`. Domyślnie wszystkie. |
| `limit` | integer 1–100 | nie | Najwyższa liczba pozycji w każdej sekcji; nadmiar zgłasza wiersz `… oraz N kolejnych (parametr limit)`. Domyślnie 6. |
| `days` | integer 1–3650 | nie | Okres historii git dla ognisk zmian w dniach. Domyślnie 90. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Źródła sekcji:

| Sekcja | Źródło |
|---|---|
| `languages` | rozszerzenia plików; udział liczony wśród plików kodu, formaty danych osobno |
| `modules` | katalogi z manifestem (`package.json`, `pyproject.toml`, `setup.py`, `go.mod`, `Cargo.toml`, `pom.xml`, `build.gradle`, `build.gradle.kts`, `composer.json`, `Gemfile`, `PROGRAM.md`) do głębokości 4, a bez manifestów poniżej korzenia katalogi najwyższego poziomu z kodem |
| `entry_points` | `package.json` (`main`, `module`, `bin`, `exports`), `pyproject.toml` (`project.scripts`), `Cargo.toml` (`bin`), nazwy umowne (`main.py`, `main.go`, `index.ts`, `cli.ts` i podobne) |
| `commands` | `package.json` (`scripts`, menedżer pakietów z pliku blokady), `Makefile`, `justfile`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `tsconfig.json`, `pytest.ini`, `tox.ini`, pliki CI (`.github/workflows/*.yml`, `.gitlab-ci.yml`) |
| `instructions` | `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.cursorrules`, `.github/copilot-instructions.md`, `CONTRIBUTING.md`, `README.md`, `PROGRAM.md`, dokumenty `docs/*.md`; rozmiar i pierwszy nagłówek |
| `hotspots` | `git log` z ostatnich `days` dni (liczba rewizji na plik, bez plików blokad zależności i plików wytwarzanych) oraz `git status` (zmiany niezatwierdzone); poza repozytorium pliki kodu ostatnio modyfikowane |

## Przykłady

Pełny profil projektu:

```json
{}
```

```text
Profil /work/app — git 4c5f055, plików 6 [odczyt bieżący]
Języki: TypeScript 100% (3); dane: JSON 2, Markdown 1
Moduły (3):
  . — TypeScript, plików kodu 3 ← package.json
  src — TypeScript, plików kodu 2
  tests — TypeScript, plików kodu 1
Punkty wejścia (1):
  src/app.ts ← package.json:main
Polecenia (4):
  build: npm run build ← package.json:scripts.build
  test: npm run test ← package.json:scripts.test
  typecheck: tsc --noEmit -p tsconfig.json ← tsconfig.json
  lint: npm run lint ← package.json:scripts.lint
Instrukcje (1):
  README.md (41 B) App
Ogniska zmian (git, 90 dni) (6):
  package.json 1
  README.md 1
  src/app.ts 1
  src/math.ts 1
  tests/math.test.ts 1
  tsconfig.json 1
Pełny profil: $DANACO_SESSION/native/lsp/profile/<skrót-1>.json
```

Wybrane sekcje z limitem pozycji (drugi odczyt w sesji):

```json
{ "sections": ["languages", "commands", "hotspots"], "limit": 3 }
```

```text
Profil /work/app — git 4c5f055, plików 6 [z pamięci podręcznej sesji, wiek 0 s]
Języki: TypeScript 100% (3); dane: JSON 2, Markdown 1
Polecenia (4):
  build: npm run build ← package.json:scripts.build
  test: npm run test ← package.json:scripts.test
  typecheck: tsc --noEmit -p tsconfig.json ← tsconfig.json
  … oraz 1 kolejnych (parametr limit)
Ogniska zmian (git, 90 dni) (6):
  package.json 1
  README.md 1
  src/app.ts 1
  … oraz 3 kolejnych (parametr limit)
Pełny profil: $DANACO_SESSION/native/lsp/profile/<skrót-1>.json
```

Odczyt bieżący wybranych sekcji:

```json
{ "action": "refresh", "sections": ["entry_points", "instructions"] }
```

```text
Profil /work/app — git 4c5f055, plików 6 [odczyt bieżący]
Punkty wejścia (1):
  src/app.ts ← package.json:main
Instrukcje (1):
  README.md (41 B) App
Pełny profil: $DANACO_SESSION/native/lsp/profile/<skrót-1>.json
```

W przykładach katalog próby zapisano jako `/work/app`.

Inne postaci wierszy: nagłówek poza repozytorium ma `bez repozytorium git` zamiast rewizji, a wykaz ograniczony limitem Operatora — `plików N+ (wykaz ucięty limitem Operatora)`; pusta sekcja to `<Sekcja>: brak`; punkt wejścia spoza drzewa plików ma znacznik `[brak w drzewie]`, polecenie podprojektu — `[w <katalog>]`; zmiany niezatwierdzone dopisuje wiersz `niezatwierdzone: N (plik, …)` z pięcioma pierwszymi plikami, na przykład `  niezatwierdzone: 1 (README.md)`.

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, pełny profil JSON w `$DANACO_SESSION/native/lsp/profile/<skrót korzenia>.json`.
- Narzędzie wyłącznie czyta: nie uruchamia poleceń projektu i nie zmienia plików, więc nie ma podglądu ani cofania.
- Profil jest zwracany z pamięci podręcznej sesji, dopóki nie upłynął czas ważności (600 s), rewizja git jest ta sama, okres `days` jest ten sam i żaden odczytany manifest nie zmienił czasu modyfikacji. Nagłówek podaje `[odczyt bieżący]` albo `[z pamięci podręcznej sesji, wiek N s]`.
- `sections` i `limit` zmieniają tylko widok i nie unieważniają pamięci. Wykaz zmian niezatwierdzonych jest odczytywany przy każdym wywołaniu.
- Operator ustawia: `DANACO_CODE_CLI_TOOLS_LSP_PROFILE_TTL_S` (600), `…_PROFILE_MAX_FILES` (50000 plików wykazu), `…_PROFILE_HOTSPOT_DAYS` (90).

## Pułapki i typowe błędy

- `ERR not_found: Korzeń projektu nie jest katalogiem: /nie/ma/takiego.` — `root` musi wskazywać istniejący katalog.
- `ERR invalid_argument` — `sections` z nazwą spoza listy albo pustą tablicą, `limit` poza zakresem 1–100, `days` poza zakresem 1–3650.
- Pełny profil przy sześciu pozycjach w sekcji zwykle przekracza 1000 znaków; zawęź `sections` albo zmniejsz `limit`, zamiast podnosić `max_chars`.
- Polecenia w profilu są odczytane, a nie sprawdzone: narzędzie ich nie uruchamia. Menedżer pakietów wynika z pliku blokady; bez pliku blokady polecenia mają postać `npm run …`.
- Po zmianie manifestu albo nowej rewizji `show` sam odczyta projekt; `refresh` jest potrzebny, gdy zmieniły się pliki bez manifestu i bez rewizji (na przykład nowy katalog kodu).
- Bez `root` profil dotyczy najbliższego katalogu ze znacznikiem projektu nad katalogiem roboczym; w repozytorium z wieloma projektami podaj `root` podprojektu.
- Poza repozytorium git ogniska zmian pochodzą z czasu modyfikacji plików, a nie z historii.

## Narzędzia powiązane

- `CodeAnalyze` — ocenia jakość kodu narzędziami projektu; `CodeProfile` wyłącznie opisuje projekt.
- `SearchFile` — wykaz plików według nazwy albo wzorca, gdy profil wskazał moduł do obejrzenia.
- `SearchCode` — symbole projektu po nazwie.
- `GitLog` — historia rewizji plików wskazanych jako ogniska zmian.
- `TestRun` — uruchamia testy; framework wykrywa sam, a profil pokazuje, z którego pliku pochodzi polecenie testów.
- `Read` — treść plików instrukcji wymienionych w sekcji `instructions`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
