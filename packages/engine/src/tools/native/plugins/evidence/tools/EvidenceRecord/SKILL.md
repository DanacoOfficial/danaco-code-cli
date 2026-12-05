---
name: evidence-record
description: "Zapisuje twierdzenie o wykonanej pracy razem z dowodem: narzędzie samo wykonuje polecenie dowodowe i utrwala kod wyjścia, skrót wyjścia i odcisk stanu kodu albo wskazuje zapisany przebieg testów, bramkę jakości lub analizę kodu. Używaj, gdy pada „udowodnij, że działa”, „zapisz dowód”, „potwierdź wykonanie zadania”, „pokaż dowody zadania”, „odwołaj dowód”, oraz przed zamknięciem zadania z kryterium done_when."
license: "Plik LICENSE pluginu evidence"
metadata:
  tool: EvidenceRecord
  plugin: evidence
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/evidence/tools/EvidenceRecord/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# EvidenceRecord — zapis twierdzenia z dowodem

## Do czego służy

`EvidenceRecord` zapisuje twierdzenie o pracy (`claim`) razem z dowodem, którego agent nie może podać sam: narzędzie wykonuje polecenie dowodowe i utrwala rzeczywisty kod wyjścia, skrót SHA-256 wyjścia oraz odcisk stanu kodu, albo wskazuje istniejący rekord `run-N`, `gate-N` lub `an-N`. Wynik to jeden wiersz `ev-N POTWIERDZONY|NIEPOTWIERDZONY [nazwa] „twierdzenie” | kod K (oczekiwany E) | wynik … | odcisk … | zadanie T`. Dowód jest rekordem niezmiennym z pieczęcią; jego aktualność względem późniejszych zmian kodu ocenia `EvidenceVerify`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| utrwalić, że polecenie dało oczekiwany wynik na bieżącym kodzie | `EvidenceRecord` z `command` |
| utrwalić zapisany przebieg testów, bramkę albo analizę jako dowód zadania | `EvidenceRecord` z `reference` |
| wykaz dowodów sesji albo zadania | `EvidenceRecord` z `action: "list"` |
| wycofać dowód błędny albo o zbyt wąskim zakresie | `EvidenceRecord` z `action: "revoke"` |
| sprawdzić, czy dowody są nadal aktualne i czy kryteria `done_when` są spełnione | `EvidenceVerify` |
| uruchomić testy albo bramkę, których wynik ma być dowodem | `TestRun`, `TestGate` |
| polecenie, którego wynik nie ma być dowodem | `Bash` |

## Polecenia i parametry

Polecenie wybiera parametr `action`; domyślnie `record`.

### `record`

Wykonuje polecenie dowodowe albo wskazuje rekord i zapisuje dowód `ev-N`. Wymagany jest `claim` oraz dokładnie jeden z parametrów `command` i `reference`.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `claim` | string, 3–300 znaków | tak | Twierdzenie, które dowód potwierdza. |
| `command` | string, do 4000 znaków | tak, gdy brak `reference` | Wiersz poleceń bash wykonywany jako dowód w katalogu `path`. Nie może czekać na proces. |
| `reference` | string `run-N`, `gate-N`, `an-N` | tak, gdy brak `command` | Zapisany rekord jako dowód: przebieg `TestRun`, bramka `TestGate`, analiza `CodeAnalyze`. Dowód jest potwierdzony, gdy rekord ma wynik `PASS`. |
| `expect_exit` | integer 0–255 | nie | Oczekiwany kod wyjścia polecenia. Domyślnie 0. |
| `expect_output` | string, do 500 znaków | nie | Wyrażenie regularne JavaScript, które musi wystąpić w połączonym wyjściu standardowym i błędów polecenia; `^` i `$` dotyczą pojedynczych wierszy. Domyślnie brak. |
| `taskId` | string, do 64 znaków | nie | Zadanie z listy zadań sesji, którego dowód dotyczy. Domyślnie brak. |
| `name` | string, wzorzec `[A-Za-z0-9][A-Za-z0-9._-]{0,63}` | nie | Nazwa dowodu, do której odwołuje się kryterium `{ "evidence": "nazwa" }`; nowszy dowód tej samej nazwy zastępuje starszy. Domyślnie identyfikator dowodu. |
| `path` | string | nie | Katalog projektu i katalog wykonania polecenia. Domyślnie katalog roboczy. |
| `paths` | array<string>, do 200 | nie | Pliki i katalogi objęte odciskiem dowodu; zmiana poza nimi nie unieważnia dowodu. Domyślnie cały projekt. |
| `timeout_s` | integer 1–86400 | nie | Limit czasu polecenia w sekundach; wartość wyższa od limitu Operatora jest obniżana. Domyślnie limit Operatora (600). |

Dowód z `command` jest potwierdzony, gdy kod wyjścia równa się `expect_exit`, polecenie nie przekroczyło limitu czasu i wyjście pasuje do `expect_output`.

### `list`

Wykaz dowodów sesji od najnowszego, ze znacznikami `NIEPOTWIERDZONY` i `ODWOŁANY: przyczyna`. Niczego nie uruchamia.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `taskId` | string | nie | Tylko dowody tego zadania. Domyślnie wszystkie. |
| `name` | string | nie | Tylko dowody o tej nazwie. Domyślnie wszystkie. |
| `limit` | integer 1–200 | nie | Liczba dowodów. Domyślnie 20. |

### `revoke`

Odwołuje dowód z podaniem przyczyny. Rekord dowodu pozostaje w sesji, a odwołanie jest zapisywane obok niego.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `evidence_id` | string `ev-N` albo `ev-N.M` | tak | Identyfikator dowodu. |
| `reason` | string, 3–300 znaków | tak | Przyczyna odwołania. |

Parametr `max_chars` (integer ≥ 0, domyślnie 1000) zmienia limit znaków wyniku w kontekście we wszystkich poleceniach.

## Przykłady

Dowód z polecenia, nazwany i przypisany do zadania:

```json
{ "claim": "testy modułu suma przechodzą", "command": "bun test src", "name": "testy", "taskId": "7" }
```

```text
ev-2 POTWIERDZONY [testy] „testy modułu suma przechodzą” | kod 0 (oczekiwany 0) | wynik b2e19f1feb97 | odcisk <odcisk-1> | zadanie 7
```

Dowód negatywny: polecenie ma niczego nie znaleźć, a odcisk obejmuje wyłącznie katalog `src`:

```json
{ "claim": "kod nie zawiera starej nazwy", "command": "grep -rn stara_nazwa src", "expect_exit": 1, "paths": ["src"], "name": "migracja" }
```

```text
ev-4 POTWIERDZONY [migracja] „kod nie zawiera starej nazwy” | kod 1 (oczekiwany 1) | wynik 01ba4719c80b | odcisk <odcisk-2>
```

Dowód wskazujący zapisany przebieg testów:

```json
{ "claim": "przebieg testów zaliczony", "reference": "run-1" }
```

```text
ev-3 POTWIERDZONY „przebieg testów zaliczony” | rekord run-1 | wynik accc4d880c57 | odcisk <odcisk-1>
```

Dowód niepotwierdzony (zapisany i zwrócony jako błąd):

```json
{ "claim": "plik budowy istnieje", "command": "test -f dist/app.js" }
```

```text
ev-5 NIEPOTWIERDZONY „plik budowy istnieje” | kod 1 (oczekiwany 0) | wynik 01ba4719c80b | odcisk <odcisk-1>
wyjście: $DANACO_SESSION/native/work/work-5.1.stdout
```

Odwołanie dowodu:

```json
{ "action": "revoke", "evidence_id": "ev-4", "reason": "zakres dowodu za wąski" }
```

```text
ev-4 ODWOŁANY „kod nie zawiera starej nazwy”: zakres dowodu za wąski
```

Wykaz dowodów po odwołaniu:

```json
{ "action": "list" }
```

```text
ev-5 „plik budowy istnieje” | kod 1 (oczekiwany 0) | wynik 01ba4719c80b | odcisk <odcisk-1> | NIEPOTWIERDZONY
ev-4 [migracja] „kod nie zawiera starej nazwy” | kod 1 (oczekiwany 1) | wynik 01ba4719c80b | odcisk <odcisk-2> | ODWOŁANY: zakres dowodu za wąski
ev-3 „przebieg testów zaliczony” | rekord run-1 | wynik accc4d880c57 | odcisk <odcisk-1>
ev-2 [testy] „testy modułu suma przechodzą” | kod 0 (oczekiwany 0) | wynik b2e19f1feb97 | odcisk <odcisk-1> | zadanie 7
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` po zakończeniu polecenia dowodowego. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, rekord dowodu w `$DANACO_SESSION/native/verify/evidence/ev-N.json`, odwołanie w `…/verify/revocations/ev-N.json`. Numer dowodu równa się numerowi zadania w tle (`work-12` na `ev-12`).
- Polecenie dowodowe wykonuje narzędzie, więc kod wyjścia i skrót wyjścia nie pochodzą od agenta. Dowód niepotwierdzony jest zapisywany i doręczany jako błąd z końcem wyjścia i ścieżką pliku wyjścia.
- Narzędzie nie zmienia plików projektu; polecenie dowodowe zmieniające albo usuwające pliki jest odrzucane przed uruchomieniem.
- Odcisk to 16 znaków skrótu stanu plików w zakresie `paths`; późniejsza zmiana tych plików czyni dowód nieaktualnym.
- Przed uruchomieniem polecenia narzędzie pyta o zgodę; odmowa daje `ERR permission_denied`.
- Polecenie `list` startuje od razu, także gdy pula jest zajęta. Limit czasu Operatora ustawia `DANACO_CODE_CLI_TOOLS_VERIFY_COMMAND_TIMEOUT_S` (domyślnie 600).

## Pułapki i typowe błędy

- `ERR invalid_argument: Podaj dokładnie jedno z: command albo reference.` — brak obu parametrów albo oba naraz.
- `ERR not_found: Brak rekordu gate-77 …` — `reference` wskazuje rekord spoza sesji; `Brak dowodu ev-N.` przy `revoke`.
- `ERR invalid_argument: expect_output: niepoprawne wyrażenie regularne.` — wyrażenie jest sprawdzane przed uruchomieniem polecenia.
- Polecenie, które ma zakończyć się kodem różnym od 0 (`grep` bez trafień daje 1), wymaga `expect_exit`; bez niego dowód jest `NIEPOTWIERDZONY`.
- Dowód z `reference` nie jest odświeżany samoczynnie: po zmianie kodu trzeba ponowić źródło (`TestRun`, `TestGate`, `CodeAnalyze`) i zapisać nowy dowód.
- Zbyt wąskie `paths` ukrywa zmiany: dowód pozostaje aktualny mimo zmiany plików spoza zakresu.
- Kryterium `done_when` z poleceniem uznaje dowód tylko przy identycznym brzmieniu `command` i tym samym `expect_exit`.

## Dalsze komunikaty i uwagi

- `ERR waiting_command` — polecenie zawiera oczekiwanie (`sleep`, `wait`).
- `ERR not_found: Katalog projektu nie istnieje: <ścieżka>` — błędny `path`.

## Narzędzia powiązane

- `EvidenceVerify` — ocenia aktualność zapisanych dowodów, ocenia kryteria `done_when` i ponawia polecenia dowodów nieaktualnych.
- `TestRun` — tworzy rekord `run-N`, który `reference` wskazuje jako dowód.
- `TestGate` — tworzy rekord `gate-N` z werdyktem jakości.
- `CodeAnalyze` — tworzy rekord `an-N` z werdyktem analizy.
- `TaskUpdate` — zamyka zadanie, którego dowody zapisano z `taskId`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
