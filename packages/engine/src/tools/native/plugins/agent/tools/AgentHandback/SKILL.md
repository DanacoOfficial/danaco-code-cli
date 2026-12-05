---
name: agent-handback
description: "Zwrot wyniku agenta w tle jako obiektu JSON w schemacie ustalonym przez zlecającego: rejestracja schematu, zwrot z kontrolą zgodności i wykazem wszystkich naruszeń, odczyt całego wyniku albo jednego pola, wykaz zwrotów sesji. Używaj, gdy pada „wynik agenta ma być w JSON”, „ustal schemat wyniku agenta”, „zwróć wynik w ustalonych polach”, „odczytaj pole z wyniku agenta”, „jakiego schematu wymaga zlecający”."
license: "Plik LICENSE pluginu agent"
metadata:
  tool: AgentHandback
  plugin: agent
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/agent/tools/AgentHandback/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# AgentHandback — zwrot wyniku agenta w schemacie

## Do czego służy

`AgentHandback` zastępuje tekstowy wynik agenta w tle obiektem JSON o znanych polach. Zlecający rejestruje schemat wyniku poleceniem `expect`, agent zwraca wynik poleceniem `submit`, a narzędzie sprawdza zgodność i przy niezgodności podaje wszystkie naruszenia naraz. Przyjęty wynik zlecający odczytuje poleceniem `read` w całości albo jako wartość jednego pola. Wyniki poleceń są jednowierszowymi potwierdzeniami (`#N wynik przyjęty: status done, pól 2, 36 zn.`) albo treścią JSON.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| ustalenie schematu wyniku przed pracą agenta albo w jej trakcie | `AgentHandback` z `action: "expect"` |
| zwrot wyniku przez agenta w tle | `AgentHandback` (polecenie domyślne `submit`) |
| odczyt przyjętego wyniku albo jednego pola | `AgentHandback` z `action: "read"` |
| sprawdzenie przez agenta, jakiego schematu wymaga zlecający | `AgentHandback` z `action: "schema"` |
| schemat wyniku ustalany już przy uruchomieniu agenta | `AgentStart` z `result_schema` |
| wynik tekstowy: podsumowanie, zmiany, testy, pytania | `AgentResult` |
| werdykt przeglądu zmiany | `AgentReview` |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `submit`). Parametr `number` przyjmują polecenia `submit`, `expect`, `read` i `schema`; `list` go nie przyjmuje.

| Polecenie | Kto wywołuje | Skutek | Parametry |
|---|---|---|---|
| `submit` | agent w tle | zwraca wynik; kontrola względem schematu | `result` (wymagany), `status`, `summary`, `artifacts`, `replace`, `number` |
| `expect` | zlecający | rejestruje schemat wyniku agenta | `schema` (wymagany), `number` |
| `read` | zlecający | przyjęty wynik albo jedno pole | `field`, `number` |
| `schema` | agent albo zlecający | schemat wymagany od agenta | `number` |
| `list` | zlecający | wykaz zwrotów sesji | — |

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | `submit`, `expect`, `read`, `schema`, `list` | nie | Polecenie. Domyślnie `submit`. |
| `number` | integer ≥ 1 | nie | Numer agenta w tle. Domyślnie numer bieżącego agenta ze zmiennej `DANACO_CODE_CLI_TOOLS_AGENTS_NUMBER`, ustawianej w procesie agenta; poza agentem numer trzeba podać. |
| `result` | object | dla `submit` | Wynik agenta jako obiekt JSON zgodny z zarejestrowanym schematem. |
| `status` | `done`, `partial`, `failed` | nie | Stan pracy: komplet, część albo niepowodzenie. Domyślnie `done`. |
| `summary` | string | nie | Jednozdaniowe podsumowanie do wykazu, do 500 znaków. Domyślnie puste. |
| `artifacts` | array<string> | nie | Ścieżki plików będących częścią wyniku, najwyżej 50; każdy plik musi istnieć. Domyślnie brak. |
| `replace` | boolean | nie | Zastępuje wynik już przyjęty. Domyślnie `false`. |
| `schema` | object | dla `expect` | Schemat JSON wyniku z `type: "object"` i `properties`. |
| `field` | string | nie | Ścieżka pola wyniku, np. `files[0].path`; zwracana jest tylko jego wartość. Domyślnie cały wynik. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Słowa schematu obsługiwane w `expect`: `type`, `enum`, `minimum`, `maximum`, `minLength`, `maxLength`, `minItems`, `maxItems`, `pattern`, `items`, `properties`, `required`, `additionalProperties`, `description`, `title`, `default`, `examples`. Słowo spoza listy (`oneOf`, `$ref`) odrzuca rejestrację, aby kontrola nie była słabsza od zadeklarowanej.

Wynik niezgodny ze schematem można poprawiać do 5 prób (limit Operatora); po ich wyczerpaniu zwrot jest zamknięty. Wynik może mieć najwyżej 200000 znaków JSON; dane obszerne zapisuje się w pliku i wskazuje w `artifacts`. Bez zarejestrowanego schematu przyjmowany jest dowolny obiekt, o ile Operator nie wymaga schematu.

## Przykłady

Wyniki pochodzą z próby z agentem `#1`. Zlecający rejestruje schemat:

```json
{ "action": "expect", "number": 1, "schema": { "type": "object", "properties": { "status": { "type": "string", "enum": ["ok", "failed"] }, "files": { "type": "array", "items": { "type": "string" } } }, "required": ["status", "files"], "additionalProperties": false } }
```

```text
#1 oczekiwany wynik: pól 2 (wymagane 2)
```

Zwrot niezgodny; wszystkie naruszenia w jednym komunikacie:

```json
{ "number": 1, "result": { "status": "gotowe", "files": "src/b.ts", "extra": 1 } }
```

```text
ERR schema_mismatch: Wynik agenta #1 niezgodny ze schematem (próba 1/5): extra: nieznane pole; status: dozwolone: ok, failed; files: oczekiwano array, otrzymano string. Popraw wymienione pola i powtórz zwrot.
```

Zwrot zgodny:

```json
{ "number": 1, "result": { "status": "ok", "files": ["src/b.ts"] }, "summary": "jeden plik" }
```

```text
#1 wynik przyjęty: status done, pól 2, 36 zn.
```

Zastąpienie przyjętego wyniku i odczyt jednego pola:

```json
{ "number": 1, "result": { "status": "failed", "files": [] }, "status": "partial", "replace": true }
```

```text
#1 wynik przyjęty: status partial, pól 2, 30 zn.
```

```json
{ "action": "read", "number": 1, "field": "status" }
```

```text
failed
```

Odczyt całego wyniku i wykaz zwrotów sesji:

```json
{ "action": "read", "number": 1 }
```

```text
#1 partial
{"status":"failed","files":[]}
```

```json
{ "action": "list" }
```

```text
#1 przyjęty partial 30 zn.
```

## Zasady działania

- Każde polecenie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana przez `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, a stan zwrotu w `$DANACO_SESSION/native/agents/handback/agent-N.json`.
- Agent w tle wywołuje `submit` bez `number`: numer pochodzi ze zmiennej procesu. Agent nie zwróci wyniku za innego agenta.
- `AgentStart` z `result_schema` rejestruje ten sam schemat; wynik przyjęty przez `submit` trafia wtedy do danych strukturalnych raportu tury.
- Ponowna rejestracja schematu sprawdza wynik już przyjęty; niezgodny przestaje być przyjęty.
- Wartości wyglądające na sekrety są w wyniku maskowane przed zapisem.

## Pułapki i typowe błędy

- `ERR number_required: Brak numeru agenta.` — wywołanie poza agentem w tle bez `number`.
- `ERR schema_mismatch` — popraw wymienione pola i powtórz `submit`; licznik prób jest w komunikacie.
- `ERR attempts_exhausted` — próby wyczerpane, zwrot zamknięty; agent kończy turę opisem przyczyny.
- `ERR already_accepted: Wynik agenta #1 został już przyjęty.` — zastąpienie wymaga `replace: true`.
- `ERR invalid_schema: Schemat wyniku jest niepoprawny: a.oneOf: słowo nieobsługiwane.` — użyj słów z listy obsługiwanych.
- `ERR field_not_found: Wynik agenta #1 nie ma pola brak. Dostępne: status, files.`
- `ERR not_found: Brak pliku artefaktu: …` — plik z `artifacts` musi istnieć przed zwrotem.
- `ERR foreign_agent` — agent podał `number` innego agenta.
- `ERR schema_missing` — Operator wymaga schematu, a zlecający go nie zarejestrował; `ERR too_large` — wynik ponad limit znaków.
- `ERR agent_not_found: Brak agenta #N …` — `expect` dla numeru, którego nie ma w sesji; schemat nie jest zapisywany. Numery podaje `AgentList`.
- `read` agenta bez zwrotu nie jest błędem: `#2 brak wyniku i brak zarejestrowanego schematu`.
- Parametr `status` opisuje stan pracy agenta, a nie wartość pola o tej samej nazwie wewnątrz `result`.

## Narzędzia powiązane

- `AgentStart` — uruchamia agenta; `result_schema` rejestruje schemat od razu, a treść zadania powinna wymagać zwrotu przez `AgentHandback`.
- `AgentResult` — tekstowy raport tury; `AgentHandback` daje te same ustalenia jako dane.
- `AgentReview` — przegląd zmiany, w którym raporty recenzentów mają własny, stały schemat ustaleń.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
