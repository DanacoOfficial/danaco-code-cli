---
name: test-run
description: "Uruchamia testy projektu z wykryciem frameworka (bun, vitest, jest, npm, pytest, go, cargo albo własny wiersz poleceń) i zwraca wynik strukturalny: werdykt, liczniki, treść awarii, regresje i naprawy względem wcześniejszych przebiegów sesji, odcisk stanu kodu. Używaj, gdy pada „uruchom testy”, „czy testy przechodzą”, „ponów nieudane testy”, „pokaż treść awarii”, „co się zepsuło po zmianie”, oraz po każdej zmianie kodu przed zgłoszeniem pracy jako gotowej."
license: "Plik LICENSE pluginu test"
metadata:
  tool: TestRun
  plugin: test
  version: "1.1.0"
---

# TestRun — przebieg testów z wynikiem strukturalnym

## Do czego służy

`TestRun` uruchamia testy projektu, sam wykrywa framework po plikach katalogu i zamiast surowego wyjścia zwraca wynik strukturalny. Pierwszy wiersz ma postać `PASS|FAIL|ERROR run-N framework: X ok, Y fail, Z skip w czas | kod K | odcisk …`; kolejne podają regresje i naprawy względem poprzedniego przebiegu tego projektu w sesji, treść pierwszych awarii oraz gotowe wywołanie ponowienia nieudanych testów. Każdy przebieg jest zapisywany jako rekord `run-N`, do którego wracają polecenia `failed`, `show` i `list` oraz narzędzia `TestGate` i `EvidenceRecord`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| uruchomić testy projektu, pliku, katalogu albo jednego testu po nazwie | `TestRun` (`run`) |
| ponowić wyłącznie testy nieudane po poprawce | `TestRun` z `action: "failed"` |
| przeczytać pełną treść jednej awarii albo wykaz przypadków zapisanego przebiegu | `TestRun` z `action: "show"` |
| ocenić pokrycie, regresję pokrycia, podatności zależności i wydać werdykt jakości | `TestGate` |
| linter, kontrola typów, formatowanie, złożoność, duplikacja | `CodeAnalyze` |
| utrwalić wynik testów jako dowód wykonania zadania | `EvidenceRecord` z `reference: "run-N"` |
| polecenie budowania albo skrypt, który nie jest przebiegiem testów | `Bash` |

## Polecenia i parametry

Polecenie wybiera parametr `action`; domyślnie `run`. Każdy parametr jest opcjonalny.

Parametry wspólne (`failures` i `message_lines` przyjmują polecenia pokazujące treść awarii; `list` je odrzuca):

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | `run`, `failed`, `show`, `list` | nie | Polecenie. Domyślnie `run`. |
| `failures` | integer 0–200 | nie | Polecenia `run`, `failed` i `show`. Liczba awarii pokazanych z treścią; nadmiar zgłasza wiersz `+N dalszych awarii: TestRun action=show run_id=run-N`. W `show` wyznacza liczbę pokazanych przypadków (czterokrotność wartości, co najmniej 4). Domyślnie 5. |
| `message_lines` | integer 1–200 | nie | Polecenia `run`, `failed` i `show`. Liczba wierszy treści jednej awarii; nadmiar kończy znacznik `…(+N w.)`. Domyślnie 6. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

### `run`

Uruchamia testy i zapisuje przebieg `run-N`.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `path` | string | nie | Katalog projektu; ścieżka względna jest liczona od katalogu roboczego. Domyślnie katalog roboczy. |
| `framework` | `auto`, `bun`, `vitest`, `jest`, `npm`, `pytest`, `go`, `cargo`, `custom` | nie | Framework testów. `auto` wykrywa go po plikach projektu w kolejności: `bun` (`bunfig.toml`, `bun.lock`, skrypt `bun test`), `vitest`, `jest`, `npm` (skrypt `test`), `pytest` (`pytest.ini`, `conftest.py`, `tox.ini`, sekcja pytest w `pyproject.toml`, pliki `test_*.py`), `go` (`go.mod`), `cargo` (`Cargo.toml`). Katalog bez konfiguracji, w którym leżą pliki `*.test.*` albo `*.spec.*`, uruchamia `bun`. Domyślnie `auto`. |
| `targets` | array<string>, do 200 | nie | Pliki, katalogi albo pakiety testów przekazane frameworkowi. Wartość zaczynająca się od myślnika jest odrzucana. Domyślnie cały projekt. |
| `filter` | string | nie | Wzorzec nazwy testu w składni frameworka (`-t` w bun, vitest i jest, `-k` w pytest, `-run` w go). Domyślnie brak. |
| `bail` | boolean | nie | Przerywa przebieg po pierwszej awarii. Domyślnie `false`. |
| `command` | string, do 4000 znaków | nie | Własny wiersz poleceń bash zamiast frameworka (framework `custom`); liczniki powstają z wyjścia TAP albo z wierszy `(pass)`, `(fail)`, `(skip)`. Domyślnie brak. |
| `timeout_s` | integer 1–86400 | nie | Limit czasu procesu testów w sekundach; wartość wyższa od limitu Operatora jest obniżana do tego limitu. Po limicie proces jest kończony, a status to `ERROR`. Domyślnie limit Operatora (1800). |
| `slowest` | integer 0–50 | nie | Liczba najwolniejszych testów w wierszu `najwolniejsze:`. Domyślnie 0. |

### `failed`

Ponawia wyłącznie nieudane testy wskazanego przebiegu i zapisuje nowy przebieg. Dla `bun`, `vitest` i `jest` wywołanie obejmuje pliki i wzorzec nazw, dla `pytest` identyfikatory węzłów, dla `go` pakiety i `-run`, dla `cargo` nazwy z `--exact`; dla `npm` i `custom` ponawiany jest cały zakres z uwagą w wyniku.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `run_id` | string `run-N` | nie | Przebieg źródłowy. Domyślnie ostatni przebieg z awariami dla katalogu `path`. |
| `path` | string | nie | Katalog projektu, w którym szukany jest ostatni przebieg z awariami, gdy brak `run_id`. Domyślnie katalog roboczy. |
| `timeout_s` | integer 1–86400 | nie | Jak w `run`. |

### `show`

Pokazuje zapisany przebieg: wiersz zbiorczy, wykonane polecenie, przypadki o wybranym statusie z treścią oraz ścieżkę pliku pełnego wyjścia procesu. Niczego nie uruchamia.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `run_id` | string `run-N` | nie | Przebieg. Domyślnie ostatni przebieg sesji. |
| `test` | string | nie | Fragment nazwy albo pliku przypadku, bez rozróżniania wielkości liter. Domyślnie wszystkie przypadki. |
| `status` | `fail`, `pass`, `skip`, `all` | nie | Status pokazywanych przypadków. Domyślnie `fail`. |

### `list`

Wykaz przebiegów sesji od najnowszego: wiersz zbiorczy, znacznik ponowienia i katalog projektu.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `limit` | integer 1–100 | nie | Liczba przebiegów. Domyślnie 10. |

Statusy przebiegu: `PASS` (kod 0, bez awarii), `FAIL` (awarie albo kod różny od 0 przy rozpoznanych przypadkach), `ERROR` (limit czasu, zatrzymanie albo kod różny od 0 bez rozpoznanych przypadków; wynik zawiera koniec wyjścia i ścieżki plików wyjścia). Regresja to przypadek nieudany, który w poprzednim przebiegu tego projektu w sesji przeszedł; „naprawione” to kierunek odwrotny. Czas przypadku jest dopisywany do wiersza awarii od 10 ms.

## Przykłady

Cały projekt z wykryciem frameworka i dwoma najwolniejszymi testami:

```json
{ "slowest": 2 }
```

```text
FAIL run-1 bun: 1 ok, 1 fail, 0 skip w 0.01s | kod 1 | odcisk 26543211db953a58
FAIL src/suma.test.ts > iloraz dzieli liczby
  AssertionError: expect(received).toBe(expected)
  Expected: 3
  Received: 2
        at src/suma.test.ts:9:24
ponowienie nieudanych: TestRun action=failed run_id=run-1
najwolniejsze: src/suma.test.ts > iloraz dzieli liczby 0.00s; src/suma.test.ts > suma dodaje dwie liczby 0.00s
```

Ponowienie nieudanych testów po poprawce:

```json
{ "action": "failed" }
```

```text
ponowiono 1 z run-1: nadal nieudane 0
PASS run-2 bun: 1 ok, 0 fail, 0 skip w 0.01s | kod 0 | odcisk 648951de13e662cb
naprawione (1): src/suma.test.ts > iloraz dzieli liczby
```

Odczyt zapisanego przebiegu ze wszystkimi przypadkami:

```json
{ "action": "show", "status": "all" }
```

```text
PASS run-3 bun: 2 ok, 0 fail, 0 skip w 0.01s | kod 0 | odcisk 648951de13e662cb
polecenie: bun test src --reporter=junit --reporter-outfile=$DANACO_SESSION/native/verify/reports/run-3.xml
PASS src/suma.test.ts > suma dodaje dwie liczby
PASS src/suma.test.ts > iloraz dzieli liczby
wyjście: $DANACO_SESSION/native/work/work-3.1.stdout
```

Inne poprawne wywołania:

```json
{ "path": "native", "targets": ["verify"], "filter": "liczy sumę", "bail": true }
```

```json
{ "command": "make test", "timeout_s": 600 }
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` po zakończeniu procesu testów. Narzędzie nie ma parametru oczekiwania; `timeout_s` ogranicza czas procesu, nie czas oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, rekord przebiegu w `$DANACO_SESSION/native/verify/runs/run-N.json`. Numer rekordu równa się numerowi zadania (`work-12` → `run-12`).
- Status `FAIL` i `ERROR` jest doręczany jako błąd wywołania.
- Odcisk to 16 znaków skrótu stanu plików projektu; ten sam odcisk oznacza ten sam kod. `TestGate` i `EvidenceVerify` uznają przebieg tylko dla bieżącego odcisku.
- Narzędzie nie zmienia plików projektu. Własny wiersz `command` nie może zmieniać ani usuwać plików, ani czekać na proces.
- Przed uruchomieniem procesu narzędzie pyta o zgodę; odmowa daje `ERR permission_denied`.
- Polecenia `show` i `list` startują od razu, także gdy pula przebiegów jest zajęta. Limit czasu Operatora ustawia `DANACO_TOOLS_VERIFY_TEST_TIMEOUT_S` (domyślnie 1800).

## Pułapki i typowe błędy

- `ERR framework_not_found: Nie wykryto frameworka testów w <katalog>.` — `path` nie wskazuje katalogu projektu; podaj właściwy `path`, `framework` albo `command`.
- `ERR invalid_argument: targets: wartość „-x” zaczyna się od myślnika…` — opcji programu nie przekazuje się w `targets`; wzorzec nazwy podaje `filter`.
- `ERR invalid_argument: framework=custom wymaga parametru command.`
- `ERR waiting_command` — `command` zawiera oczekiwanie (`sleep`, `wait`); usuń je, wynik przyjdzie sam.
- `ERR destructive_command` — `command` zmienia albo usuwa pliki; sprzątanie wykonaj osobno.
- `ERR not_found: Brak rekordu przebiegu: run-99.` albo `Brak przebiegu z awariami dla <katalog>.` — identyfikator spoza sesji albo `failed` bez wcześniejszej awarii w tym katalogu.
- `ERROR` zamiast `FAIL` oznacza, że proces nie dał rozpoznanych przypadków (błąd składni, brak zależności, limit czasu); przyczynę pokazuje koniec wyjścia w wyniku.
- Pełną treść jednej awarii daje `show` z `test` i większym `message_lines`, a nie ponowny przebieg.
- Regresje liczone są względem poprzedniego przebiegu tego samego katalogu `path`.

## Narzędzia powiązane

- `TestGate` — bramka jakości: sama uruchamia testy z pomiarem pokrycia i porównuje wynik z progami; `TestRun` służy do pracy nad testami, `TestGate` do werdyktu.
- `CodeAnalyze` — kontrole statyczne kodu; pełna analiza o bieżącym odcisku jest jedną z kontroli `TestGate`.
- `EvidenceRecord` — utrwala przebieg `run-N` jako dowód twierdzenia o pracy.
- `Bash` — polecenia, które nie są przebiegiem testów; testów nie uruchamia się w `Bash`, bo wynik nie ma wtedy liczników, regresji ani rekordu.
