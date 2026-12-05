---
name: agent-send
description: "Wiadomość do agenta w tle z odpowiedzią doręczaną jako wynik: wznowienie agenta zakończonego, zatrzymanego albo po błędzie z zachowaniem kontekstu, korekta dla agenta pracującego po bieżącej turze albo natychmiast z przerwaniem kroku, ta sama wiadomość dla wielu agentów. Używaj, gdy pada „odpowiedz agentowi”, „powiedz agentowi, żeby…”, „popraw zadanie agenta”, „wznów agenta”, „niech agent dokończy”."
license: "Plik LICENSE pluginu agent"
metadata:
  tool: AgentSend
  plugin: agent
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/agent/tools/AgentSend/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# AgentSend — wiadomość do agenta w tle

## Do czego służy

`AgentSend` przekazuje wiadomość agentowi w tle tej sesji i rozpoczyna jego kolejną turę w tej samej sesji Code CLI, więc agent zachowuje kontekst. Zadanie `work-N` wywołania trwa do końca tej tury, a jego wynikiem jest raport tury z notą sposobu doręczenia w nagłówku: `wznowiony wiadomością`, `wiadomość doręczona po turze` albo `krok przerwany, wiadomość doręczona`. Przy wielu agentach wynik zawiera raporty wszystkich, oddzielone pustym wierszem.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| rozstrzygnięcie kwestii, o którą agent pyta w wierszu `pytania:` | `AgentSend` |
| korekta zadania agenta pracującego | `AgentSend` (po bieżącej turze) albo z `interrupt: true` (natychmiast) |
| kolejny etap tej samej pracy u agenta zakończonego | `AgentSend` |
| wznowienie agenta zatrzymanego albo po błędzie | `AgentSend` |
| ta sama wiadomość dla kilku agentów | `AgentSend` z `numbers` |
| nowa, niezależna praca | `AgentStart` |
| zatrzymanie bez dalszej pracy | `AgentStop` |
| ponowny odczyt wyniku bez nowej tury | `AgentResult` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry. Agenta wskazuje `number`, `numbers` albo `work_id`; co najmniej jedno wskazanie jest wymagane.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `text` | string | tak | Treść wiadomości, od 1 do 50000 znaków po obcięciu białych znaków (granicę ustawia Operator). |
| `number` | integer ≥ 1 | nie | Numer agenta z raportu tury albo z `AgentList`. Domyślnie brak. |
| `numbers` | array<integer> | nie | Numery wielu agentów, od 1 do 50; każdy dostaje tę samą wiadomość. Domyślnie brak. |
| `work_id` | string `work-N` | nie | Identyfikator zadania z potwierdzenia `AgentStart` albo `AgentSend`; wskazuje agenta, zanim jego numer jest znany. Domyślnie brak. |
| `interrupt` | boolean | nie | Przerywa bieżący krok agenta pracującego i doręcza wiadomość od razu. Bez znaczenia dla agenta niepracującego. Domyślnie `false`. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Sposób doręczenia zależy od stanu agenta:

| Stan agenta | `interrupt` | Skutek | Nota w nagłówku |
|---|---|---|---|
| `finished`, `stopped`, `failed` | dowolny | nowa tura od razu | `wznowiony wiadomością` |
| `working` | `false` | wiadomość czeka w kolejce i rozpoczyna turę zaraz po bieżącej | `wiadomość doręczona po turze` |
| `working` | `true` | bieżąca tura kończy się stanem `stopped`, wiadomość rozpoczyna nową turę | `krok przerwany, wiadomość doręczona` |

Wskazania `number`, `numbers` i `work_id` podane razem sumują się: wiadomość dostaje każdy wskazany agent. Przy wielu agentach podsumowanie każdego jest krótsze (limit 600 znaków dzielony przez liczbę agentów, nie mniej niż 150).

## Przykłady

Wyniki pochodzą z próby w repozytorium próbnym; `$DANACO_SESSION` oznacza katalog sesji. Wiersz `pełny wynik:` pojawia się wyłącznie wtedy, gdy pełny tekst agenta jest dłuższy niż podsumowanie w raporcie, dlatego krótkie odpowiedzi poniżej go nie mają. Odpowiedź na pytanie agenta zakończonego:

```json
{ "number": 1, "text": "Test nie jest potrzebny. Zakończ pracę bez zmian." }
```

```text
#1 finished rozpoznanie 0s 6 tur 0.50$ | wznowiony wiadomością
Przyjęto decyzję: test nie jest potrzebny; praca zakończona bez zmian.
```

Korekta z przerwaniem kroku agenta pracującego:

```json
{ "number": 1, "text": "Przerwij przegląd. Zakończ pracę i podaj wykaz zmian.", "interrupt": true }
```

```text
#1 finished wykonawca 0s 3 tur 0.25$ | krok przerwany, wiadomość doręczona
Przyjęto decyzję: test nie jest potrzebny; praca zakończona bez zmian.
worktree: $DANACO_SESSION/native/agents/agent-1/worktree (gałąź agent/<sesja>-1)
```

Przerwana tura kończy w tym samym czasie własne zadanie `AgentStart` wynikiem częściowym:

```text
#1 stopped wykonawca 0s 0 tur 0.00$
błąd: przerwano krok korektą z AgentSend
Wynik częściowy, ostatnie kroki:
1 Bash: bun test src; pisze: Uruchamiam testy modułu
```

Ta sama wiadomość dla dwóch agentów:

```json
{ "numbers": [1, 2], "text": "Podaj stan pracy w jednym zdaniu." }
```

```text
#1 finished wykonawca 0s 6 tur 0.50$ | wznowiony wiadomością
Przyjęto decyzję: test nie jest potrzebny; praca zakończona bez zmian.
worktree: $DANACO_SESSION/native/agents/agent-1/worktree (gałąź agent/<sesja>-1)

#2 finished wykonawca 0s 3 tur 0.25$ | wznowiony wiadomością
Przyjęto decyzję: test nie jest potrzebny; praca zakończona bez zmian.
worktree: $DANACO_SESSION/native/agents/agent-2/worktree (gałąź agent/<sesja>-2)
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a odpowiedź agenta przychodzi zdarzeniem `result` po zakończeniu jego tury. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana przez `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, a pełny tekst agenta w `$DANACO_SESSION/native/agents/agent-N/result.txt`.
- Tury jednego agenta wykonują się po kolei. Wiadomość bez `interrupt` nie przerywa pracy: staje w kolejce za bieżącą turą.
- Wznowienie podlega tym samym kontrolom co uruchomienie: limit pracujących agentów, kolizja zakresu zapisu, limit tur i budżet agenta.
- Liczba tur i koszt w nagłówku są sumą wszystkich tur agenta.
- Zatrzymanie agenta przez `AgentStop` unieważnia wiadomości czekające w kolejce.

## Pułapki i typowe błędy

- `ERR invalid_argument: Brak wskazania agenta.` z podpowiedzią `Podaj number, numbers albo work_id.` — wywołanie bez wskazania.
- `ERR invalid_argument: text: wymagane od 1 do 50000 znaków.` — wiadomość pusta po obcięciu białych znaków albo zbyt długa.
- `ERR stopped: Agent #3 został zatrzymany przed doręczeniem wiadomości.` — agent zatrzymany, gdy wiadomość czekała w kolejce; ponowne `AgentSend` wznawia agenta.
- `ERR scope_conflict: Zakres zapisu agenta #N nakłada się na zakres pracującego agenta #M.` — wznów po zakończeniu tamtego.
- `ERR limit` — pracuje już limit agentów albo agent wyczerpał limit tur; nową pracę uruchamia `AgentStart`.
- `ERR budget: Agent #N wyczerpał budżet` — budżet ustala `budget_usd` przy uruchomieniu oraz Operator.
- `ERR busy: Agent #N pracuje pod innym procesem Code CLI.` — wyślij wiadomość po zakończeniu jego tury.
- `ERR not_found: Brak agenta #N … Numery podaje AgentList.` — numery podaje `AgentList`; nieznany `work_id` daje `ERR not_found: Zadanie work-N nie prowadzi agenta tej sesji. Numery agentów podaje AgentList.`
- `interrupt: true` porzuca bieżący krok agenta; praca tego kroku może pozostać niedokończona w plikach.
- Wiadomość musi być zrozumiała bez rozmowy zlecającego: agent zna tylko zadanie, własną pracę i wcześniejsze wiadomości.

## Narzędzia powiązane

- `AgentStart` — nowa, niezależna praca; `AgentSend` kontynuuje pracę istniejącego agenta z jego kontekstem.
- `AgentResult` — ponowny odczyt raportu albo pytań agenta bez rozpoczynania tury.
- `AgentStop` — zatrzymanie agenta i unieważnienie wiadomości w kolejce.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
