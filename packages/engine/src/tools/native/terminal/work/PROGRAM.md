<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/terminal/work/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Program Terminal — zadania w tle

| | |
|---|---|
| **Klucz programu** | `terminal` |
| **Katalog** | `native/terminal/work` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/terminal/work/LICENSE` |
| **Rola** | zarządzanie zadaniami w tle `work-N` wszystkich narzędzi oraz subskrypcja ich wyjścia |
| **Obszar sesji** | `$DANACO_SESSION/native/terminal/` (`inputs/` — wejścia wywołań do ponowienia, `monitor/` — zapis wierszy subskrypcji) |
| **Usługi** | udostępnia `work` (`createWorkHost`); korzysta opcjonalnie z `terminal` (wykaz sesji terminala) |
| **Opis** | `native/terminal/work/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `Work` | `Jobs` | `list`, `status`, `output`, `result`, `stop`, `rerun`, `purge`, `sessions`, `timers`, `pause`, `resume`, `limits`, `priority` | `LICENSE` | zbudowane |
| `Monitor` | `Monitor` | `subscribe`, `list`, `cancel` | `LICENSE` | zbudowane |

## Nazwa MCP, potem nazwa natywna

| MCP | Natywnie | Uwagi |
|---|---|---|
| narzędzie `Jobs` | `Work` | identyfikator `job-N` odpowiada `work-N` |
| parametr `job_id` | `work_id` | także w `Monitor` |
| polecenie `shells` | `sessions` | dane z usługi `terminal` |
| polecenie `wait_any`, parametry `wait_s`, `wait_for`, `until` | usunięte | zakaz blokującego oczekiwania; wynik zadania przychodzi zdarzeniem |
| parametr `since` | `cursor` | jedno przesunięcie w postaci `stdout.stderr` |
| parametr `save_to` | usunięty | pełny wynik zawsze w `$DANACO_SESSION/native/results/work-N.txt` |
| `Monitor` z `wait_s` i `cursor` | `Monitor` `subscribe` | rejestracja wraca od razu, wiersze przychodzą zdarzeniami |

## Polecenia narzędzia `Work`

Parametr wyboru: `action`; polecenie domyślne: `list`. Parametry wspólne: `verbosity`, `format`, `fields`, `max_output_chars` (albo `max_chars`).

| Polecenie | Skutek | Parametry |
|---|---|---|
| `list` | wykaz, jeden wiersz na zadanie; pięć ostatnio zakończonych, starsze niż 10 minut i nadwyżka zwinięte do licznika | `state`, `tool`, `limit`, `cursor` |
| `status` | wiersz stanu z kodem wyjścia albo sygnałem, postęp, końcowe wiersze wyjścia | `work_id`, `work_ids`, `progress_regex` |
| `output` | nowe wyjście procesów zadania od `cursor`; zadanie bez procesów oddaje zapisany wynik | `work_id`, `cursor`, `output`, `output_filter`, `filter_context`, `dedupe_lines`, `progress_regex` |
| `result` | ponowne doręczenie zapisanego wyniku z innym limitem, trybem albo filtrem | `work_id`, `output`, `output_filter`, `filter_context`, `dedupe_lines` |
| `stop` | zatrzymanie jednego zadania, wielu, zadań narzędzia albo wszystkich | `work_id`, `work_ids`, `tool`, `all`, `signal`, `grace_s` |
| `rerun` | ponowienie wywołania jako nowe zadanie | `work_id` (wymagany) |
| `purge` | usunięcie zakończonych zadań do kosza sesji w dwóch krokach; rekordy znikają także z pamięci rdzenia | `plan_id`, `work_ids`, `tool`, `older_than_s` |
| `sessions` | sesje terminala | — |
| `timers` | timery długich zadań; zmiana progu i okresu za zgodą Operatora | `tool`, `threshold_s`, `interval_s` |
| `pause` | wstrzymanie startu zadań z kolejki, opcjonalnie procesów (Operator) | `work_id`, `all` |
| `resume` | wznowienie kolejki i procesów (Operator) | `work_id` |
| `limits` | odczyt limitów; zmiana za zgodą Operatora | `parallel`, `queue_max`, `tool`, `tool_parallel`, `tool_priority` |
| `priority` | priorytet zadania oczekującego (Operator) | `work_id`, `priority` (wymagane) |

## Polecenia narzędzia `Monitor`

Parametr wyboru: `action`; polecenie domyślne: `subscribe`. Parametry wspólne: `format`, `fields`.

| Polecenie | Skutek | Parametry |
|---|---|---|
| `subscribe` | rejestruje subskrypcję wyjścia i wraca od razu; wiersze przychodzą zdarzeniami `notice` z tematem `subscription` | `work_id`, `pattern`, `pattern_stop`, `ignore_case`, `stream`, `max_lines`, `min_interval_s`, `on_silence_s`, `backlog` |
| `list` | wykaz aktywnych subskrypcji | — |
| `cancel` | anulowanie subskrypcji | `subscription_id`, `all` |

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
