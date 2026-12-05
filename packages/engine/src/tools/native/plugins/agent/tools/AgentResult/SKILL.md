---
name: agent-result
description: "Ponowny odczyt stanu i wyniku jednego agenta w tle: raport zwięzły, jedna część (podsumowanie, zmiany, testy, pytania, ostatnie kroki), pełny tekst albo zestawienie zmian w katalogu agenta. Używaj, gdy pada „pokaż wynik agenta”, „o co pytał agent”, „co teraz robi agent”, „jakie pliki zmienił agent”, „pokaż pełną odpowiedź agenta”."
license: "Plik LICENSE pluginu agent"
metadata:
  tool: AgentResult
  plugin: agent
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/agent/tools/AgentResult/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# AgentResult — stan i wynik agenta w tle

## Do czego służy

`AgentResult` zwraca stan i wynik jednego agenta w tle tej sesji. Bez parametrów wyboru podaje ten sam raport, który przyszedł jako wynik tury: nagłówek `#N stan typ czas tury koszt`, podsumowanie oraz wiersze `zmiany:`, `testy:`, `pytania:`, `worktree:` (każdy tylko wtedy, gdy dotyczy) i `pełny wynik:` (gdy pełny tekst agenta jest dłuższy niż podsumowanie); u agenta pracującego nagłówek i wiersz `krok N: opis`. Parametry zawężają odczyt do jednej części, rozszerzają go do pełnego tekstu albo dodają zestawienie zmian w katalogu agenta.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| ponowny odczyt raportu tury, np. po wyciszonym doręczeniu | `AgentResult` |
| sama treść pytań, zmian, testów albo podsumowania agenta | `AgentResult` z `section` |
| ostatnie kroki agenta pracującego albo zatrzymanego | `AgentResult` z `section: "log"` |
| cała odpowiedź agenta | `AgentResult` z `full: true` (albo plik `result.txt` agenta) |
| pliki zmienione przez agenta względem rewizji wyjściowej | `AgentResult` z `diff: true` |
| wykaz wszystkich agentów, ich numery i koszty | `AgentList` |
| odpowiedź na pytanie agenta | `AgentSend` |
| wynik agenta jako obiekt JSON albo jedno jego pole | `AgentHandback` z `action: "read"` |
| przeniesienie zmian agenta z worktree do drzewa głównego | `AgentMerge` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry. Agenta wskazuje `number` albo `work_id`; jedno z nich jest wymagane.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `number` | integer ≥ 1 | nie | Numer agenta z raportu tury albo z `AgentList`. Wymagany, gdy pominięto `work_id`. |
| `work_id` | string `work-N` | nie | Identyfikator zadania z potwierdzenia `AgentStart` albo `AgentSend`; wskazuje agenta, zanim jego numer jest znany. Domyślnie brak. |
| `section` | `summary`, `changes`, `tests`, `questions`, `log` | nie | Jedna część wyniku. `log` zwraca do 30 ostatnich kroków agenta; pusta część ma treść `brak`. Domyślnie brak (raport zwięzły). |
| `full` | boolean | nie | Cały tekst wyniku ostatniej tury zamiast raportu; ma pierwszeństwo przed `section`. Domyślnie `false`. |
| `diff` | boolean | nie | Dopisuje zestawienie zmian w katalogu agenta: `git diff --stat` względem rewizji wyjściowej i wiersz `poza rewizją: N plików (…)`. Domyślnie `false`. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście; przy `full: true` zwykle trzeba go podnieść. Domyślnie 1000. |

Podanie `number` i `work_id` wskazujących różnych agentów jest błędem.

## Przykłady

Wyniki pochodzą z próby w repozytorium próbnym; `$DANACO_SESSION` oznacza katalog sesji. Sama treść pytań agenta:

```json
{ "number": 1, "section": "questions" }
```

```text
#1 finished rozpoznanie 0s 3 tur 0.25$
Czy dopisać test dla src/a.ts?
```

Raport z zestawieniem zmian agenta pracującego we własnym worktree:

```json
{ "number": 2, "diff": true }
```

```text
#2 finished wykonawca 0s 3 tur 0.25$
Dodano plik src/b.ts ze stałą b.
zmiany: src/b.ts (nowy)
testy: brak testów w projekcie
worktree: $DANACO_SESSION/native/agents/agent-2/worktree (gałąź agent/<sesja>-2)
pełny wynik: $DANACO_SESSION/native/agents/agent-2/result.txt
zmiany względem rewizji wyjściowej: brak
poza rewizją: 1 plików (src/b.ts)
```

Stan agenta pracującego, wskazanego identyfikatorem zadania przed poznaniem numeru:

```json
{ "work_id": "work-8" }
```

```text
#3 working ogolny 0s 0 tur 0.00$
krok 1: Bash: bun test src; pisze: Uruchamiam testy modułu
```

Pełny tekst odpowiedzi:

```json
{ "number": 2, "full": true }
```

```text
#2 finished wykonawca 0s 3 tur 0.25$
PODSUMOWANIE: Dodano plik src/b.ts ze stałą b.
ZMIANY: src/b.ts (nowy)
TESTY: brak testów w projekcie
PYTANIA: brak
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a odczyt przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana przez `max_chars`); pełny wynik odczytu leży w `$DANACO_SESSION/native/results/work-N.txt`, a pełny tekst agenta w `$DANACO_SESSION/native/agents/agent-N/result.txt`.
- Narzędzie wyłącznie czyta; jest sterujące, więc startuje od razu także przy zajętych limitach równoległości.
- Wynik tury przychodzi sam jako wynik `AgentStart` albo `AgentSend`. `AgentResult` służy do ponownego odczytu, do stanu agenta pracującego i do wybranej części, nie do odpytywania w pętli.
- Raport dotyczy ostatniej tury agenta; wynik wcześniejszej tury zastępuje kolejna.
- Przy `result_schema` agenta zakończonego raport dopisuje wynik kontroli schematu tak samo jak wynik tury.

## Pułapki i typowe błędy

- `ERR not_found: Brak agenta #99 … Numery podaje AgentList.` — numery podaje `AgentList`.
- `ERR not_found: Zadanie work-N nie prowadzi agenta tej sesji. Numery agentów podaje AgentList.` — `work_id` nie pochodzi z `AgentStart` ani `AgentSend`.
- `ERR invalid_argument: Brak wskazania agenta.` — podaj `number` albo `work_id`.
- `ERR invalid_argument: Wskazania number i work_id dotyczą różnych agentów.` — podaj jedno wskazanie.
- `ERR invalid_argument: wait_s: nieznane pole` — narzędzie nie czeka na agenta; koniec tury jest doręczany sam.
- `diff: true` w katalogu poza repozytorium git daje wiersz `zmiany: katalog agenta poza repozytorium git`.
- Wiersz `zmiany względem rewizji wyjściowej: brak` przy niepustym `poza rewizją:` oznacza, że agent zmienił pliki, ale nie utworzył rewizji.
- Wiersz `zmiany:` raportu to deklaracja agenta; stan faktyczny podaje `diff: true`.

## Narzędzia powiązane

- `AgentList` — numery i stany wszystkich agentów; `AgentResult` czyta jednego z nich.
- `AgentSend` — odpowiedź na pytania odczytane przez `section: "questions"` i wznowienie agenta.
- `AgentHandback` — wynik w ustalonym schemacie jako obiekt JSON, gdy tekst raportu nie wystarcza do dalszego przetwarzania.
- `AgentMerge` — przeniesienie zmian pokazanych przez `diff: true` z worktree agenta do drzewa głównego.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
