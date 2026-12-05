---
name: agent-start
description: "Uruchomienie agenta w tle jako osobnego procesu Code CLI z własnym zadaniem, typem, rolą, zakresem zapisu, worktree, limitem tur i budżetem; raport tury przychodzi sam. Używaj, gdy pada „zleć to agentowi”, „puść w tle”, „sprawdź równolegle”, „niech osobny agent to zrobi”, „uruchom wykonawcę w osobnym worktree”, oraz gdy praca jest długa, samodzielna i da się ją opisać bez kontekstu rozmowy."
license: "Plik LICENSE pluginu agent"
metadata:
  tool: AgentStart
  plugin: agent
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/agent/tools/AgentStart/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# AgentStart — uruchomienie agenta w tle

## Do czego służy

`AgentStart` uruchamia agenta w tle: osobny proces Code CLI na koncie tej sesji, który nie widzi rozmowy i zna wyłącznie treść `task`. Zadanie `work-N` wywołania trwa do końca pierwszej tury agenta, a jego wynikiem jest raport tury: nagłówek `#N stan typ czas tury koszt`, podsumowanie, wiersze `zmiany:`, `testy:`, `pytania:` i `worktree:` (każdy tylko wtedy, gdy dotyczy) oraz `pełny wynik:`, gdy pełny tekst agenta jest dłuższy niż podsumowanie. Agent zachowuje kontekst między turami; kolejną turę rozpoczyna `AgentSend`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| samodzielna, dłuższa praca opisana w całości w zadaniu (rozpoznanie, wykonanie części, weryfikacja) | `AgentStart` |
| kilka niezależnych prac równolegle | kilka wywołań `AgentStart` z rozłącznym `write_scope` |
| agenci zależni od siebie (kroki po kolei, wachlarz, panel sędziów), wspólny budżet | `AgentWorkflow` |
| zadania z listy zadań sesji rozdzielane między agentów | `TaskDispatch` |
| odpowiedź na pytanie agenta, korekta, kolejny etap tej samej pracy | `AgentSend` |
| niezależny przegląd zmiany z werdyktem | `AgentReview` |
| pełny odczyt kodu repozytorium w poszukiwaniu przyczyny błędu | `AgentDebug` |
| krótki odczyt pliku albo jedno polecenie | `Read`, `Bash` (bez agenta) |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `task` | string | tak | Pełne zadanie: cel, zakres, zakazy, ścieżki bezwzględne i oczekiwany wynik. Od 20 do 100000 znaków po obcięciu białych znaków (granice ustawia Operator). |
| `description` | string | nie | Krótki opis celu do wykazu agentów, od 1 do 120 znaków. Domyślnie początek `task`. |
| `type` | `ogolny`, `orkiestrator`, `planowanie`, `rozpoznanie`, `weryfikator`, `wykonawca` | nie | Typ agenta; jego zasada jest dopisywana przed zadaniem. Domyślnie typ z `role`, bez roli typ domyślny konta (`ogolny`). |
| `role` | `researcher`, `executor`, `controller`, `debugger` | nie | Rola ustawiająca wartości domyślne pozostałych pól. Domyślnie brak roli. |
| `notify` | `none`, `finish`, `error` | nie | Samoczynne doręczenie wyniku tury: `finish` zawsze, `error` tylko wynik błędny, `none` nigdy. Domyślnie wartość Operatora (`finish`). |
| `model` | string | nie | Model agenta, od 1 do 200 znaków; gdy konto ma listę dozwolonych modeli, wartość musi do niej należeć. Domyślnie model roli, bez roli model konta. |
| `effort` | `low`, `medium`, `high`, `xhigh`, `max` | nie | Wysiłek modelu. Domyślnie wartość roli, bez roli wartość konta. |
| `directory` | string | nie | Katalog roboczy agenta jako ścieżka bezwzględna (do 4096 znaków). Domyślnie katalog roboczy tej sesji. |
| `max_turns` | integer ≥ 0 | nie | Limit tur agenta łącznie ze wznowieniami; górna granica Operatora 1000. Domyślnie 0: wartość roli, bez roli brak limitu. |
| `budget_usd` | number ≥ 0 | nie | Budżet w USD łącznie ze wznowieniami, zaokrąglany do centa; górna granica Operatora 1000. Po przekroczeniu tura jest zatrzymywana, a wynik częściowy doręczany. Domyślnie 0: wartość roli, bez roli brak budżetu własnego. |
| `write_scope` | array<string> | nie | Jedyne katalogi zapisu agenta, najwyżej 10, rozłączne z zakresami pracujących agentów. Domyślnie zakres roli, bez roli brak zakresu. |
| `worktree` | boolean | nie | Przydziela agentowi własne drzewo git w katalogu sesji na gałęzi `agent/<sesja>-N`. Domyślnie wartość roli (`executor` i `debugger`: `true`), bez roli `false`. |
| `result_schema` | object | nie | Schemat JSON wyniku; agent kończy odpowiedź blokiem JSON, a wynik jest sprawdzany przed doręczeniem. Domyślnie brak (wynik tekstowy). |
| `tasks` | array<string> | nie | Numery zadań listy sesji przekazanych agentowi, najwyżej 50; przypisanie i status są ustawiane automatycznie. Domyślnie brak. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Typy agenta i zasada dopisywana do zadania:

| `type` | Zasada |
|---|---|
| `ogolny` | odczyt, zmiany plików i polecenia w zakresie zadania |
| `rozpoznanie` | wyłącznie odczyt, bez zmian plików |
| `wykonawca` | wydzielona część zadania wykonana do końca |
| `weryfikator` | sprawdzenie wyniku bez zmian plików, werdykt i dowody |
| `orkiestrator` | praca etapami we własnej sesji |
| `planowanie` | plan bez zmian plików |

Role i wbudowane wartości domyślne: `researcher` — typ `rozpoznanie`, bez worktree; `executor` — typ `wykonawca`, worktree; `controller` — typ `weryfikator`, bez worktree; `debugger` — typ `wykonawca`, worktree. Pozostałe pola roli (`model`, `effort`, `max_turns`, `budget_usd`, `write_scope`) ustawia Operator. Wartość podana w wywołaniu ma pierwszeństwo przed wartością roli; `max_turns` i `budget_usd` równe 0 oznaczają wartość roli.

Agent dostaje przed zadaniem zasady typu, katalog roboczy, zakres zapisu i wymaganie zakończenia odpowiedzi sekcjami `PODSUMOWANIE:`, `ZMIANY:`, `TESTY:`, `PYTANIA:`. Raport tury powstaje z tych sekcji; wynik bez nagłówków jest w całości podsumowaniem, a sekcje o treści „brak” są pomijane.

## Przykłady

Rozpoznanie bez zmian plików. Wyniki pochodzą z próby w repozytorium próbnym; `/work/projekt` oznacza katalog repozytorium, `$DANACO_SESSION` katalog sesji:

```json
{ "task": "Sprawdź katalog /work/projekt/src: policz pliki źródłowe i pliki testów. Nie zmieniaj plików. Podaj liczby i wykaz plików.", "type": "rozpoznanie", "directory": "/work/projekt", "description": "przegląd katalogu src" }
```

Potwierdzenie przychodzi od razu, raport po zakończeniu tury:

```text
work-1
```

```text
#1 finished rozpoznanie 0s 3 tur 0.25$
Katalog src zawiera 1 plik źródłowy, brak plików testów.
testy: nie uruchamiano (brak plików testów)
pytania: Czy dopisać test dla src/a.ts?
pełny wynik: $DANACO_SESSION/native/agents/agent-1/result.txt
```

Wykonawca w roli `executor` dostaje własny worktree:

```json
{ "task": "W katalogu src dopisz stałą b w nowym pliku b.ts. Nie zmieniaj innych plików. Podaj wykaz zmian.", "role": "executor", "directory": "/work/projekt", "description": "stała b w src" }
```

```text
#2 finished wykonawca 0s 3 tur 0.25$
Dodano plik src/b.ts ze stałą b.
zmiany: src/b.ts (nowy)
testy: brak testów w projekcie
worktree: $DANACO_SESSION/native/agents/agent-2/worktree (gałąź agent/<sesja>-2)
pełny wynik: $DANACO_SESSION/native/agents/agent-2/result.txt
```

Wynik w schemacie; wartość zgodna trafia do danych strukturalnych wyniku (`data.structured`):

```json
{ "task": "Policz pliki i testy w /work/projekt; wynik podaj jako JSON.", "type": "rozpoznanie", "directory": "/work/projekt", "result_schema": { "type": "object", "properties": { "files": { "type": "integer" }, "tests": { "type": "integer" } }, "required": ["files", "tests"] } }
```

Raport ma nagłówek `#4 finished rozpoznanie 0s 3 tur 0.25$`, podsumowanie z blokiem JSON agenta (`{"files": 2, "tests": 0}`) i wiersz `pełny wynik:`. Ten sam wynik sprawdzany schematem, w którym `files` ma typ `string`, kończy się błędem z wierszem:

```text
wynik niezgodny z result_schema: files: oczekiwano string, otrzymano number
```

Kolizja zakresu zapisu z pracującym agentem:

```json
{ "task": "Popraw literówki w dokumentach katalogu docs; nie zmieniaj kodu.", "directory": "/work/projekt", "write_scope": ["/work/projekt/docs"] }
```

```text
ERR scope_conflict: write_scope /work/projekt/docs nakłada się na zakres /work/projekt/docs pracującego agenta #3. Przydziel inny katalog albo uruchom agenta po zakończeniu tamtego.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a raport tury przychodzi zdarzeniem `result` po jej zakończeniu. Narzędzie nie ma parametru oczekiwania; niczego nie trzeba odpytywać.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana przez `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, a pełny tekst agenta w `$DANACO_SESSION/native/agents/agent-N/result.txt`.
- Numer `#N` podaje raport i `AgentList`. Przed końcem tury agenta wskazuje identyfikator `work-N` z potwierdzenia (parametr `work_id` narzędzi `AgentSend`, `AgentStop`, `AgentResult`).
- `notify` ogranicza samo doręczenie; wynik wyciszony pozostaje w plikach i w `AgentResult`. Odmowa uruchomienia jest doręczana zawsze.
- W sesji pracuje najwyżej 5 agentów naraz (limit Operatora); budżet sesji ustala Operator.
- Agent z `worktree` zapisuje we własnym drzewie; do drzewa głównego zmiany przenosi `AgentMerge`. Agent bez `worktree` zapisuje bezpośrednio w `directory`.
- Agent w tle nie uruchamia kolejnych agentów.

## Pułapki i typowe błędy

- `ERR invalid_argument: task: wymagane od 20 do 100000 znaków.` — zadanie zbyt krótkie; opisz cel, zakres, zakazy, ścieżki bezwzględne i oczekiwany wynik.
- `ERR invalid_argument: directory: wymagana ścieżka bezwzględna.` — ścieżka względna nie jest przyjmowana.
- `ERR invalid_argument: worktree: katalog … nie leży w repozytorium git z rewizją.` — jawne `worktree: true` poza repozytorium; pomiń parametr albo wskaż repozytorium. Numer agenta zostaje zużyty: `AgentList` pokazuje go w stanie `failed`.
- `ERR scope_conflict` — zakres nakłada się na zakres pracującego agenta; komunikat podaje jego numer.
- `ERR limit: W sesji pracuje już 5 agentów (limit 5).` — poczekaj na wynik albo zatrzymaj zbędnego przez `AgentStop`; `limit` zwracają też `max_turns` i `budget_usd` ponad granicę Operatora oraz wyczerpanie limitu 1000 agentów sesji.
- `ERR budget` — budżet agentów sesji jest wyczerpany.
- `ERR permission_denied: Agent w tle nie uruchamia kolejnych agentów w tle.`
- Wynik niezgodny z `result_schema` jest błędem z wierszem `wynik niezgodny z result_schema: pole: przyczyna`.
- Zadanie odwołujące się do rozmowy („jak wyżej”) jest dla agenta niezrozumiałe.

## Pozostałe komunikaty błędów

Komunikaty rzadziej spotykane; każdy kończy wywołanie bez uruchomienia agenta.

- `ERR invalid_argument: write_scope: ścieżka … jest zbyt ogólna.` — podaj katalog projektu albo jego część.
- `ERR invalid_argument: model: wartość … jest niedostępna. Dostępne: …` — model spoza listy konta.

## Narzędzia powiązane

- `AgentSend` — kolejna tura tego samego agenta: rozstrzygnięcie, korekta, następny etap; agent zachowuje kontekst.
- `AgentResult` — ponowny odczyt raportu, jednej części, pełnego tekstu albo zestawienia zmian agenta.
- `AgentStop` — zatrzymanie agenta, którego praca jest zbędna albo przekracza zadanie.
- `AgentList` — numery, stany, koszty i zakresy zapisu wszystkich agentów sesji.
- `AgentWorkflow` — drzewo agentów zależnych od siebie ze wspólnym budżetem i jednym rozliczeniem.
- `TaskDispatch` — rozdzielenie gotowych zadań listy sesji między agentów; `AgentStart` z `tasks` przypisuje zadania jednemu agentowi.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
