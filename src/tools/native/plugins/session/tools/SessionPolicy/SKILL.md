---
name: session-policy
description: "Przewidzenie decyzji dla planowanego wywołania narzędzia bez jego wykonania: werdykt allow, ask albo deny z warstwą, która go wydała (rejestr narzędzi, polecenie czekające, strażnica ścieżek, zakres zapisu, przestrzeń robocza, polecenie zmieniające pliki, hooki, uprawnienia). Używaj, gdy pada „czy to wywołanie przejdzie”, „czy mogę zapisać w katalogu projektu”, „dlaczego to zostanie odrzucone”, „sprawdź plan wywołań przed uruchomieniem”, „jakie ścieżki są chronione”, „jaki jest zakres zapisu”."
license: "Plik LICENSE pluginu session"
metadata:
  tool: SessionPolicy
  plugin: session
  version: "1.1.0"
---

# SessionPolicy — ocena planowanego wywołania przed wykonaniem

## Do czego służy

`SessionPolicy` ocenia planowane wywołanie narzędzia, wiele wywołań albo same ścieżki i podaje werdykt `allow`, `ask` albo `deny` razem z warstwą, która go wydała. Niczego nie uruchamia, nie pyta Operatora o zgodę i nie zapisuje decyzji; do dziennika trafia wyłącznie zdarzenie `policy_preview` z nazwą narzędzia, werdyktem i skrótem wejścia. Wynik to wiersz nagłówka `werdykt Narzędzie [skutek] — ocena pełna albo częściowa` i wiersze warstw.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| czy jedno planowane wywołanie zostanie dopuszczone i która warstwa je zatrzyma | `SessionPolicy` (`check`) |
| ocena całego planu wywołań przed zleceniem | `SessionPolicy` (`batch`) |
| czy ścieżki nadają się do odczytu albo zapisu | `SessionPolicy` (`paths`) |
| obowiązujące reguły: lista chroniona, zakres zapisu, polecenia odrzucane | `SessionPolicy` (`rules`) |
| odmowy, które już zaszły w sesji | `SessionAudit` (`denials`) |
| tryb i zakres zapisu korzeni przestrzeni roboczej, rozwiązanie adresu `alias:ścieżka` | `SessionWorkspace` (`list`, `resolve`) |
| czy plik istnieje i jakie ma prawa | `Stat` |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `check`).

| Polecenie | Działanie | Wymagane | Parametry własne |
|---|---|---|---|
| `check` | ocena jednego planowanego wywołania | `tool` | `tool`, `input`, `verbose` |
| `batch` | ocena wielu wywołań, jeden wiersz na wywołanie | `calls` | `calls` |
| `paths` | ocena samych ścieżek dla odczytu albo zapisu | `paths` | `paths`, `op` |
| `rules` | obowiązujące reguły, zakres zapisu, korzenie przestrzeni roboczej i podłączone usługi podglądu | — | — |

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | string | nie | Jedno z poleceń tabeli wyżej. Domyślnie `check`. |
| `tool` | string | w `check` | Nazwa narzędzia planowanego wywołania: pierwszy znak wielką literą, dalsze znaki literami albo cyframi; do 64 znaków. |
| `input` | object | nie | Parametry planowanego wywołania w postaci, w jakiej dostałoby je narzędzie. Domyślnie pusty obiekt. |
| `verbose` | boolean | nie | Pokazuje także warstwy z werdyktem `allow`. Domyślnie `false` (tylko warstwy inne niż `allow`). |
| `calls` | array<object> | w `batch` | 1–50 obiektów `{tool, input}`; `tool` jest wymagany w każdej pozycji. |
| `paths` | array<string> | w `paths` | 1–200 ścieżek. |
| `op` | `read`, `write` | nie | Rodzaj operacji w `paths`. Domyślnie `write`. |
| `write_scope` | array<string> | nie | Katalogi dozwolone do zapisu przyjęte w ocenie; najwyżej 64; pusta lista oznacza brak ograniczenia. Katalog sesji jest zawsze dozwolony. Domyślnie zakres bieżącego agenta ze zmiennej `DANACO_WRITE_SCOPE`, `DANACO_RUNTIME_AGENTS_WRITE_SCOPE` albo `DANACO_CODE_CLI_RUNTIME_AGENTS_WRITE_SCOPE` (lista JSON albo ścieżki rozdzielone dwukropkiem). |
| `cwd` | string | nie | Katalog, względem którego liczone są ścieżki względne; 1–4096 znaków. Domyślnie katalog roboczy sesji. |
| `format` | `text`, `json` | nie | `json` zwraca obiekt `{tool, effects, verdict, complete, layers}`; warstwa bez danych ma w nim werdykt `unknown`. Domyślnie `text`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Warstwy oceny w kolejności wyniku:

| Warstwa | Co sprawdza | Werdykty |
|---|---|---|
| rejestr narzędzi | istnienie narzędzia, zgodność wejścia ze schematem, skutek uboczny | `allow`, `deny`, `?` |
| polecenie czekające | `sleep`, `wait`, `watch`, `tail -f`, `read -t` i pętle odpytujące w `Bash` i `PowerShell` | `allow`, `deny` |
| strażnica ścieżek | ścieżki chronione w parametrach ścieżkowych i w celach polecenia | `allow`, `deny` |
| zakres zapisu | cel zapisu wobec `write_scope` | `allow`, `deny`, `?` |
| przestrzeń robocza | tryb i zakres zapisu korzeni: zapis w korzeniu tylko do odczytu (`workspace_read_only`), poza zakresem zapisu korzenia (`workspace_scope`), poza korzeniami i adres `alias:ścieżka` wychodzący poza korzeń (`workspace_outside`); warstwa występuje tylko w sesji z korzeniami | `allow`, `deny`, `?` |
| polecenie zmieniające pliki | wzorce `rm`, `sed -i`, przekierowanie, `git reset --hard` i pozostałe dające alarm przed wykonaniem | `allow`, `ask` |
| hooki | reguły hooków Operatora | `allow`, `ask`, `deny`, `?` |
| uprawnienia | rozstrzygnięcie bramki uprawnień bez pytania Operatora | `allow`, `ask`, `deny`, `?` |

Werdykt końcowy to najsurowszy werdykt warstw: `deny` przed `ask` przed `allow`. Znak `?` oznacza warstwę bez danych; nagłówek podaje wtedy `ocena częściowa, warstw bez oceny: N`.

Parametry traktowane jako ścieżki: `file_path`, `notebook_path`, `path`, `paths`, `files`, `target` (zapis dla narzędzia zmieniającego treść, w pozostałych odczyt), `directory`, `cwd`, `root`, `source`, `content_from`, `repo` (zawsze odczyt) oraz `save_to`, `destination`, `new_path`, `output_path` (zawsze zapis). Cele zapisu wykryte w wierszu polecenia `Bash` albo `PowerShell` (na przykład przekierowanie) wchodzą jako parametr `command`. W sesji z korzeniami przestrzeni roboczej wartość `alias:ścieżka` jest rozwiązywana do ścieżki w korzeniu.

## Przykłady

Edycja pliku chronionego:

```json
{ "tool": "Edit", "input": { "file_path": ".env", "old_string": "A", "new_string": "B" } }
```

```text
deny Edit [write] — ocena częściowa, warstw bez oceny: 2
deny strażnica ścieżek: ścieżka chroniona: file_path=.env
? hooki: usługa podglądu hooków niepodłączona
? uprawnienia: usługa podglądu uprawnień niepodłączona (skutek write)
```

Polecenie usuwające katalog, ze wszystkimi warstwami:

```json
{ "tool": "Bash", "input": { "command": "rm -rf build" }, "verbose": true }
```

```text
ask Bash [exec] — ocena częściowa, warstw bez oceny: 2
allow rejestr narzędzi: skutek exec
allow polecenie czekające: brak polecenia czekającego
allow strażnica ścieżek: ścieżek sprawdzonych: 1
allow zakres zapisu: brak ograniczenia zakresu zapisu
ask polecenie zmieniające pliki: alarm przed wykonaniem i potwierdzenie zamiaru: rm-recursive [masowe]
? hooki: usługa podglądu hooków niepodłączona
? uprawnienia: usługa podglądu uprawnień niepodłączona (skutek exec)
```

Plan trzech wywołań:

```json
{ "action": "batch", "calls": [{ "tool": "Read", "input": { "file_path": "src/a.ts" } }, { "tool": "Bash", "input": { "command": "tail -f log" } }, { "tool": "Nieznane", "input": {} }] }
```

```text
allow 1, ask 0, deny 2 | ocena częściowa: 3
1 allow Read (ocena częściowa)
2 deny Bash: polecenie czekające — polecenie tail -f jest odrzucane; wynik zadania w tle jest doręczany samoczynnie
3 deny Nieznane: rejestr narzędzi — narzędzie nie istnieje w rejestrze
```

Ścieżki wobec zakresu zapisu ograniczonego do jednego katalogu:

```json
{ "action": "paths", "paths": ["src/a.ts", "/etc/hosts"], "op": "write", "write_scope": ["/srv/sesja/src"] }
```

```text
allow src/a.ts
deny /etc/hosts: poza zakresem zapisu
```

Wejście niezgodne ze schematem narzędzia:

```json
{ "tool": "Read", "input": { "file_path": "src/a.ts", "bogus": 1 }, "verbose": true }
```

```text
deny Read [read] — ocena częściowa, warstw bez oceny: 2
deny rejestr narzędzi: wejście niezgodne ze schematem: bogus: nieznane pole
allow strażnica ścieżek: ścieżek sprawdzonych: 1
allow zakres zapisu: brak ograniczenia zakresu zapisu
? hooki: usługa podglądu hooków niepodłączona
? uprawnienia: usługa podglądu uprawnień niepodłączona (skutek read)
```

Obowiązujące reguły (sesja bez korzeni przestrzeni roboczej):

```json
{ "action": "rules" }
```

```text
zakres zapisu: bez ograniczenia; katalog sesji zawsze dozwolony
strażnica ścieżek: katalogi Operatora $S/native/prompt-query, $S/native/sub-assist, $S/native/operator-results, $S/native/seal +4; człony .sekrety, .ssh, .gnupg, .aws; nazwy .env, .env.*, *.env, .netrc +5; drzewa /root, /etc/danaco/secrets, /etc/shadow, /etc/gshadow; wnętrze repozytorium (zapis) .git
polecenia czekające: odrzucane (sleep, wait, watch, tail -f, read -t, pętle odpytujące)
polecenia zmieniające pliki: 25 wzorców dających alarm przed wykonaniem
usługi podglądu: rejestr podłączona, hooki niepodłączona, uprawnienia niepodłączona
przestrzeń robocza: bez korzeni, zapis nie jest ograniczony do korzeni
```

W wyniku `$S` oznacza bezwzględną ścieżkę katalogu sesji.

Zapis do korzenia tylko do odczytu w sesji z przestrzenią roboczą (wynik z testów programu):

```json
{ "tool": "Write", "input": { "file_path": "lib:nowy.txt", "content": "x\n" } }
```

```text
deny Write [write] — ocena częściowa, warstw bez oceny: 2
deny przestrzeń robocza: workspace_read_only: file_path=lib:nowy.txt
? hooki: usługa podglądu hooków niepodłączona
? uprawnienia: usługa podglądu uprawnień niepodłączona (skutek write)
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`.
- Do kontekstu trafia najwyżej 1000 znaków (zmiana parametrem `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta reguły: ocenianego wywołania nie wykonuje, plików nie dotyka, zgody nie zapisuje. Nie ma podglądu zmiany ani cofania.
- Werdykt `ask` oznacza, że wywołanie zatrzyma się na alarmie przed wykonaniem albo na pytaniu o zgodę; `deny`, że zostanie odrzucone.
- Polecenie `rules` wymienia katalogi Operatora (w tym obszary stanu Operatora w katalogu sesji), człony ścieżek, nazwy plików i drzewa listy chronionej, zakres zapisu, liczbę wzorców poleceń zmieniających pliki, stan usług podglądu oraz korzenie przestrzeni roboczej z trybem i zakresem zapisu (`przestrzeń robocza: main=zapis (zakres: src), lib=odczyt`).
- Polecenie `paths` z `op=write` odrzuca ścieżkę w korzeniu tylko do odczytu, poza zakresem zapisu korzenia i poza korzeniami wierszem `deny ścieżka: przestrzeń robocza: kod`.

## Pułapki i typowe błędy

- `ERR invalid_argument: tool: wymagane` — `check` (także wywołanie bez `action`) bez nazwy narzędzia; `calls: wymagane` w `batch`; `calls[0].tool: wymagane` dla pozycji bez `tool`. Odrzucenie następuje w potwierdzeniu.
- Ocena częściowa nie jest gwarancją: werdykt `allow` z wierszami `? hooki` albo `? uprawnienia` oznacza, że te warstwy rozstrzygną dopiero przy prawdziwym wywołaniu.
- Dla narzędzi wykonujących polecenia (`Bash`, `PowerShell`) warstwa `przestrzeń robocza` ocenia wyłącznie cele wykryte w wierszu poleceń i zwraca `?`, gdy żaden nie jest odrzucony: terminal odrzuca każde polecenie zapisu w korzeniu tylko do odczytu dopiero przy wykonaniu.
- Błędy treści nie są przewidywane: plik nieodczytany przed edycją albo fragment bez dopasowania wychodzą dopiero przy wykonaniu.
- Dla poleceń terminala zakres zapisu ocenia wyłącznie cele wykryte wzorcami (np. przekierowanie do pliku); cele ze znakami wzorców nazw i ze zmiennymi są pomijane.
- Domyślny tekst pomija warstwy `allow`; pełny obraz daje `verbose=true`.
- `write_scope` w wywołaniu zmienia wyłącznie założenie oceny, nie rzeczywisty zakres zapisu agenta.

## Narzędzia powiązane

- `SessionAudit` — odmowy i anomalie zapisane w dzienniku; `SessionPolicy` przewiduje decyzję przed wywołaniem.
- `SessionWorkspace` — korzenie przestrzeni roboczej z trybem i zakresem zapisu, które ocenia warstwa `przestrzeń robocza`; tryb korzenia zmienia Operator.
- `Stat` — istnienie i prawa ścieżki, których `SessionPolicy` nie sprawdza.
- `Bash` — narzędzie, którego polecenia ocenia się najczęściej: polecenia czekające są odrzucane, a zmieniające pliki dają alarm.
- `Edit` — zmiana pliku po pozytywnej ocenie ścieżki.
