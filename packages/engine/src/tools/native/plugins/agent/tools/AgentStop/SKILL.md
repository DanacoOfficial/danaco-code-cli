---
name: agent-stop
description: "Zatrzymanie jednego, kilku albo wszystkich pracujących agentów w tle: koniec bieżącej tury, unieważnienie wiadomości w kolejce, wykaz plików zmienionych poza rewizją i punkt kontrolny tych zmian; agent pozostaje do wznowienia. Używaj, gdy pada „zatrzymaj agenta”, „przerwij agentów”, „agent robi nie to, co trzeba”, „zatrzymaj wszystko, co działa w tle”, oraz gdy praca agenta jest zbędna albo przekracza budżet."
license: "Plik LICENSE pluginu agent"
metadata:
  tool: AgentStop
  plugin: agent
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/agent/tools/AgentStop/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# AgentStop — zatrzymanie agenta w tle

## Do czego służy

`AgentStop` kończy bieżącą turę agenta w tle, unieważnia wiadomości czekające w jego kolejce i zachowuje sesję agenta do wznowienia. Wynik ma dla każdego agenta wiersz stanu `#N stopped typ czas tury koszt`, a gdy agent zostawił pliki niezapisane w rewizji, także wiersz `poza rewizją: N plików (…)` i wiersz punktu kontrolnego tych zmian. Agent, który nie pracował, wraca z dopiskiem `bez zmiany stanu`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| zatrzymanie agenta, którego praca jest zbędna, wykracza poza zadanie albo przekracza budżet | `AgentStop` |
| zatrzymanie kilku agentów jednym wywołaniem | `AgentStop` z `numbers` |
| zatrzymanie wszystkich pracujących agentów sesji | `AgentStop` z `all: true` |
| korekta bez porzucania pracy | `AgentSend`, w razie potrzeby z `interrupt: true` |
| wznowienie zatrzymanego agenta | `AgentSend` |
| zatrzymanie całego drzewa agentów | `AgentWorkflow` z `action: "stop"` |
| odczyt wyniku agenta | `AgentResult` (zatrzymanie nie jest potrzebne do odczytu) |
| przywrócenie plików z punktu kontrolnego | `GitCheckpoint` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry. Wymagane jest co najmniej jedno wskazanie: `number`, `numbers`, `work_id` albo `all: true`. Wskazania podane razem sumują się, tak jak w `AgentSend`: zatrzymywany jest każdy wskazany agent.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `number` | integer ≥ 1 | nie | Numer agenta z raportu tury albo z `AgentList`. Domyślnie brak. |
| `numbers` | array<integer> | nie | Numery wielu agentów, od 1 do 50. Domyślnie brak. |
| `work_id` | string `work-N` | nie | Identyfikator zadania z potwierdzenia `AgentStart` albo `AgentSend`; wskazuje agenta, zanim jego numer jest znany. Domyślnie brak. |
| `all` | boolean | nie | Zatrzymuje wszystkich pracujących agentów bieżącej sesji. Domyślnie `false`. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Wiersze wyniku dla agenta zatrzymanego w trakcie pracy:

| Wiersz | Znaczenie |
|---|---|
| `#N stopped typ czas tury koszt` | stan po zatrzymaniu |
| `poza rewizją: N plików (…)` | pliki zmienione albo dodane w katalogu agenta, nieobjęte rewizją; wiersz pojawia się tylko przy takich plikach |
| `punkt kontrolny: cp-N` | migawka tych zmian; `punkt kontrolny pominięty: brak usługi git` albo `punkt kontrolny nieutworzony: przyczyna`, gdy migawka nie powstała |
| `worktree: katalog (gałąź nazwa)` | drzewo agenta, gdy pracował we własnym worktree |

## Przykłady

Wyniki pochodzą z próby w repozytorium próbnym; `$DANACO_SESSION` oznacza katalog sesji. Zatrzymanie agenta pracującego we własnym worktree, który zdążył dodać plik:

```json
{ "number": 2 }
```

```text
#2 stopped wykonawca 0s 0 tur 0.00$
poza rewizją: 1 plików (src/b.ts)
punkt kontrolny: cp-1
worktree: $DANACO_SESSION/native/agents/agent-2/worktree (gałąź agent/<sesja>-2)
```

Zadanie `AgentStart`, które prowadziło zatrzymaną turę, kończy się w tej samej chwili wynikiem częściowym:

```text
#2 stopped wykonawca 0s 0 tur 0.00$
błąd: zatrzymano przez AgentStop
Wynik częściowy, ostatnie kroki:
1 Bash: bun test src; pisze: Uruchamiam testy modułu
worktree: $DANACO_SESSION/native/agents/agent-2/worktree (gałąź agent/<sesja>-2)
```

Zatrzymanie przed poznaniem numeru agenta, identyfikatorem z potwierdzenia `AgentStart`:

```json
{ "work_id": "work-8" }
```

```text
#3 stopped ogolny 0s 0 tur 0.00$
```

Ponowne zatrzymanie tego samego agenta:

```json
{ "number": 3 }
```

```text
#3 stopped ogolny 0s 0 tur 0.00$ | bez zmiany stanu
```

Wszyscy pracujący, gdy nikt nie pracuje:

```json
{ "all": true }
```

```text
Brak pracujących agentów.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` po rozliczeniu zatrzymanej tury. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana przez `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie jest sterujące: startuje od razu, także przy zajętych limitach równoległości.
- Zatrzymanie kończy proces tury, a nie usuwa agenta: jego sesja, pliki i wynik częściowy zostają. Kolejną turę rozpoczyna `AgentSend`.
- Zatrzymanie nie cofa zmian w plikach. Pliki poza rewizją zostają w katalogu agenta, a ich stan utrwala punkt kontrolny.
- Wiadomości `AgentSend` czekające w kolejce agenta są unieważniane; ich wywołania kończą się błędem `stopped`.
- Zadanie `AgentStart` albo `AgentSend`, które prowadziło zatrzymaną turę, kończy się osobnym zdarzeniem z wynikiem częściowym.

## Pułapki i typowe błędy

- `ERR invalid_argument: Brak wskazania agenta.` z podpowiedzią `Podaj number, numbers, work_id albo all.` — puste wywołanie.
- `ERR not_found: Brak agenta #N … Numery podaje AgentList.` — numery podaje `AgentList`.
- `ERR not_found: Zadanie work-N nie prowadzi agenta tej sesji. Numery agentów podaje AgentList.` — `work_id` nie pochodzi z `AgentStart` ani `AgentSend`.
- `ERR permission_denied: Brak zgody na wywołanie AgentStop.` — bramka uprawnień odrzuciła zatrzymanie.
- Zatrzymanie agenta, którego pierwsza tura jeszcze nie wystartowała (trwa przygotowanie worktree), daje sam wiersz stanu bez wiersza `worktree:`, a zadanie `AgentStart` kończy się wierszem `błąd: Zadanie zostało zatrzymane przed uruchomieniem procesu.`
- Zatrzymanie nie jest sposobem na odczyt wyniku: wynik tury przychodzi sam, a ponowny odczyt daje `AgentResult`.
- Agent zakończony nie zmienia stanu na `stopped`; wynik podaje jego stan z dopiskiem `bez zmiany stanu`.
- Agentów drzewa `AgentWorkflow` zatrzymuje się poleceniem `stop` tamtego narzędzia, a nie pojedynczo: zatrzymanie jednego węzła nie kończy drzewa.
- Wiersz `poza rewizją:` pojawia się tylko przy zatrzymaniu agenta pracującego; zmiany agenta zakończonego pokazuje `AgentResult` z `diff: true`.

## Narzędzia powiązane

- `AgentSend` — wznowienie zatrzymanego agenta wiadomością; agent zachowuje kontekst.
- `AgentList` — numery pracujących agentów przed zatrzymaniem i stan po nim.
- `AgentWorkflow` — zatrzymanie całego drzewa agentów poleceniem `stop` zamiast zatrzymywania węzłów pojedynczo.
- `GitCheckpoint` — punkty kontrolne drzewa roboczego; identyfikator `cp-N` z wyniku zatrzymania wskazuje migawkę zmian agenta.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
