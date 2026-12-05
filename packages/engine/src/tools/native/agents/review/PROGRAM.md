<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/agents/review/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->
# Program Agents — przegląd i przekazanie pracy agentów (`native/agents/review`)

| | |
|---|---|
| **Klucz programu** | `agents` |
| **Katalog** | `native/agents/review` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/agents/review/LICENSE` |
| **Rola** | zwrot wyniku agenta w schemacie, niezależny przegląd zmiany przez panel agentów, przeniesienie zmian z worktree agenta |
| **Obszar sesji** | `$DANACO_SESSION/native/agents/handback/`, `$DANACO_SESSION/native/agents/review/`, `$DANACO_SESSION/native/agents/merge/`; migawki i plany scalenia w `$DANACO_SESSION/native/safety/` |
| **Zależności** | `native/core`, `native/safety`; interfejs `agents` pobierany przez `context.service` |
| **Opis użycia** | `native/agents/review/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `AgentHandback` | brak odpowiednika (nowe); zastępuje skracany tekst `AgentResult` (`danaco_agent_result`) | `submit`, `expect`, `read`, `schema`, `list` | `LICENSE` | zbudowane |
| `AgentReview` | brak odpowiednika (nowe); uzupełnia `AgentStart` (`danaco_agent_start`) typu `weryfikator` | `start`, `combine`, `show`, `list` | `LICENSE` | zbudowane |
| `AgentMerge` | brak odpowiednika (nowe); uzupełnia `AgentStart` z `worktree` | `preview`, `apply`, `diff` | `LICENSE` | zbudowane |

Parametr wyboru polecenia we wszystkich narzędziach: `action`.

## Polecenia narzędzia `AgentHandback`

Polecenie domyślne: `submit`. Parametr wspólny: `number` (numer agenta; domyślnie `DANACO_CODE_CLI_TOOLS_AGENTS_NUMBER`).

| Polecenie | Skutek | Parametry |
|---|---|---|
| `submit` | agent w tle zwraca wynik; walidacja względem zarejestrowanego schematu, wszystkie naruszenia naraz | `result` (wymagany), `status` (`done`, `partial`, `failed`), `summary`, `artifacts`, `replace` |
| `expect` | zlecający rejestruje schemat wyniku; definicja schematu jest sprawdzana | `schema` (wymagany) |
| `read` | odczyt przyjętego wyniku albo jednego pola | `field` |
| `schema` | schemat wymagany od agenta | — |
| `list` | wykaz zwrotów sesji ze stanem i liczbą prób | — |

## Polecenia narzędzia `AgentReview`

Polecenie domyślne: `start`.

| Polecenie | Skutek | Parametry |
|---|---|---|
| `start` | zbiera materiał, uruchamia panel recenzentów tylko do odczytu, scala ustalenia w werdykt | cel: `revision`, `staged`, `files`, `number` (wykluczają się; brak oznacza drzewo robocze względem `HEAD`), `directory`; panel: `checklist`, `panel_size`, `focus`, `model`, `effort`, `max_turns`, `budget_usd`; werdykt: `weights`, `block_on`, `min_score` |
| `combine` | scala gotowe raporty recenzentów bez uruchamiania agentów | `reports` (wymagany), `weights`, `block_on`, `min_score` |
| `show` | ponowny odczyt werdyktu z filtrem ustaleń | `review_id` (wymagany), `min_severity`, `item`, `file`, `detail` |
| `list` | wykaz przeglądów sesji | — |

## Polecenia narzędzia `AgentMerge`

Polecenie domyślne: `preview`.

| Polecenie | Skutek | Parametry |
|---|---|---|
| `preview` | wyznacza zmiany worktree względem rewizji wspólnej, kontroluje zakres zapisu i konflikty, tworzy plan `plan-N`; niczego nie zapisuje | `number` albo `worktree`, `directory`, `write_scope`, `files`, `committed_only`, `on_conflict` (`stop`, `skip`, `theirs`), `intended`, `diff_lines` |
| `apply` | wykonuje plan jedną operacją `op-N` z migawkami, kontrolą składni i samoczynnym wycofaniem | `plan_id` (wymagany) |
| `diff` | pełna różnica planu albo jednego pliku | `plan_id` (wymagany), `file_path` |

## Zastosowanie wymagań wspólnych

| Wymaganie | Realizacja |
|---|---|
| zawsze w tle, bez oczekiwania | wszystkie narzędzia działają wyłącznie przez `Executor.submit`; brak parametru oczekiwania; panel `AgentReview` trwa w tle, postęp przez `context.emit` |
| samoczynne doręczenie | werdykt, wynik scalenia i potwierdzenie zwrotu są zdarzeniem `result`; długi panel dostaje timer rdzenia |
| kolejka i limity | `AgentReview start` należy do puli równoległości `agent` rdzenia (limit `DANACO_CODE_CLI_TOOLS_CORE_WORK_POOL_LIMIT_AGENT`) i nie zajmuje limitu wspólnego; `AgentReview show` i `list` są sterujące (`control`) i startują od razu; pozostałe polecenia podlegają limitowi wspólnemu |
| zakres dwóch kroków (`AgentMerge`) | celem scalenia jest plik, więc adresowanie strukturalne i analiza wpływu na poziomie elementów nie mają zastosowania; alarm obejmuje pliki poza zakresem i nadpisania, kontrola kompletności pliki usuwane (najwyżej 5 nazw na scalenie); narzędzie nie tworzy rewizji, nie usuwa worktree ani gałęzi agenta, dowiązania symboliczne pomija z przyczyną, a zmianę nazwy przenosi jako usunięcie i dodanie |
| tani wynik | pierwszy wiersz niesie decyzję, liczniki i identyfikator do dalszych kroków; wykaz od pozycji najcięższych; rdzeń ucina po 1000 znakach |
| zapis wyłącznie w katalogu sesji | materiał i raport przeglądu, zwroty wyniku, różnice planów w `$DANACO_SESSION/native/agents/`; poza sesją wyłącznie pliki docelowe scalenia |
| dwa kroki (`AgentMerge`) | `preview` tworzy plan, `apply` wymaga `plan_id`; plan traci ważność po zmianie pliku docelowego, pliku źródłowego albo zbioru zmian worktree |
| alarm przed zapisem (`AgentMerge`) | plik poza zakresem zapisu i nadpisanie rozbieżnej zmiany drzewa głównego wstrzymują podgląd blokiem `!!! ALARM`; kontynuacja wymaga `intended` z wykazem plików |
| weryfikacja po zapisie (`AgentMerge`) | kontrola składni każdego zapisanego pliku przed i po; nowy błąd wycofuje wszystkie pliki z podaniem pliku, wiersza i komunikatu |
| kontrola kompletności (`AgentMerge`) | wykaz pozostawionych odwołań do plików usuwanych przez scalenie w podglądzie i w wyniku |
| wszystko albo nic, migawki, Undo (`AgentMerge`) | transakcja `native/safety`; operację cofa `Undo`; usunięcia trafiają do kosza sesji |
| strażnica ścieżek i zgoda | ścieżki przez `context.guard`; `apply` pobiera zgodę `context.permission` przed zapisem |

## Ulepszenia względem MCP

| Ulepszenie | Narzędzie | Test |
|---|---|---|
| wynik agenta jako obiekt w schemacie zamiast tekstu skracanego do 40 wierszy i 4000 znaków | `AgentHandback` | `handback.test.ts` |
| wszystkie naruszenia schematu w jednym wyniku, limit prób, odmowa zwrotu za innego agenta | `AgentHandback` | `handback.test.ts` |
| odczyt jednego pola wyniku ścieżką `a.b[0].c` | `AgentHandback` | `handback.test.ts` |
| jeden werdykt z oceną 0–100 zamiast pięciu osobnych wyników agentów; łączenie powtórzonych ustaleń i podniesienie wagi ustaleń potwierdzonych | `AgentReview` | `review.test.ts` |
| wykrycie zmiany plików w trakcie panelu (kontrola pracy tylko do odczytu) | `AgentReview` | `review.test.ts` |
| scalenie trójstronne na poziomie pliku w brudnym drzewie głównym, bez rewizji scalającej, cofane przez `Undo` | `AgentMerge` | `merge.test.ts` |
| kontrola zakresu zapisu agenta przy przenoszeniu zmian | `AgentMerge` | `merge.test.ts` |

## Moduły

| Moduł | Rola |
|---|---|
| `handback.ts` | narzędzie `AgentHandback`, funkcje `expectHandback` i `readHandback` dla programu `agents` |
| `schema.ts` | kontrola definicji schematu wyniku, odczyt pola ścieżką |
| `review.ts` | narzędzie `AgentReview`: panel, magazyn przeglądów |
| `checklist.ts` | punkty listy kontrolnej, wagi, schemat ustaleń, treść zadania recenzenta |
| `material.ts` | materiał przeglądu z git albo z plików, odcisk stanu |
| `verdict.ts` | walidacja raportów, łączenie ustaleń, ocena, rozstrzygnięcie, treść werdyktu |
| `merge.ts` | narzędzie `AgentMerge`: źródło, alarm, plan, zapis, wycofanie |
| `changeset.ts` | zbiór zmian worktree, rozstrzygnięcie każdego pliku, scalenie trójstronne |
| `gitops.ts` | wywołania git przez `context.spawn` |
| `services.ts` | interfejs `agents` i ustawienia Operatora |

## Zmienne środowiska

| Zmienna | Znaczenie | Domyślnie |
|---|---|---|
| `DANACO_CODE_CLI_TOOLS_AGENTS_NUMBER` | numer bieżącego agenta w tle; ustawia `AgentStart` w procesie agenta | brak |
| `DANACO_TOOLS_AGENTS_HANDBACK_MAX_ATTEMPTS` | liczba prób zwrotu wyniku niezgodnego ze schematem | 5 |
| `DANACO_TOOLS_AGENTS_HANDBACK_MAX_CHARS` | najwyższy rozmiar wyniku w znakach JSON | 200000 |
| `DANACO_TOOLS_AGENTS_HANDBACK_REQUIRE_SCHEMA` | `1` odrzuca zwrot bez zarejestrowanego schematu | 0 |
| `DANACO_TOOLS_AGENTS_REVIEW_MAX_PANEL` | najwyższa liczba recenzentów jednego przeglądu | 10 |
| `DANACO_TOOLS_AGENTS_REVIEW_BUDGET_USD` | budżet jednego przeglądu dzielony równo między recenzentów | 0 (bez limitu) |
| `DANACO_CODE_CLI_TOOLS_AGENTS_REVIEW_MODEL` | model recenzentów | model konta |
| `DANACO_TOOLS_AGENTS_REVIEW_MAX_DIFF_CHARS` | najwyższy rozmiar materiału przeglądu | 2000000 |
| `DANACO_TOOLS_AGENTS_MERGE_MAX_FILES` | najwyższa liczba plików jednego scalenia | 500 |
| `DANACO_TOOLS_AGENTS_MERGE_REQUIRE_SCOPE` | `1` odrzuca scalenie bez zakresu zapisu | 0 |
| `DANACO_TOOLS_AGENTS_MERGE_ALLOW_THEIRS` | `0` wyłącza `on_conflict=theirs` | 1 |

## Testy

`cd native && bun test agents/review` (katalog sesji i repozytoria próbne w `$TMPDIR`), pokrycie: `bun test agents/review --coverage`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
