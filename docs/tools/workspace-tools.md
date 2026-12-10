<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/tools/workspace-tools.md -->
<!-- Responsibility:   Opisuje narzędzia obszaru roboczego: TaskStop, EnterWorktree, ExitWorktree oraz narzędzia pamięci. -->
<!-- Dependencies:     brak -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Narzędzia obszaru roboczego

Kod: `packages/engine/src/tools/workspace/`. Sesja Code CLI (`src/engine/agent-session.ts`) rejestruje narzędzia z tabeli 1 po otwarciu pamięci automatycznej i wykonawcy prac w tle.

## 1. Wykaz

| Narzędzie | Wejście (wymagane **pogrubione**) | Skutek |
|---|---|---|
| `TaskStop` | `task_id`, `task_ids` (do 20) w postaci `host-N`, `sub-N`, `work-N` | bez identyfikatora: wykaz prac silnika w toku; z identyfikatorem: zatrzymanie, wynik ze stanem `stopped` albo `not_found`; błąd, gdy żadnej pracy nie znaleziono |
| `EnterWorktree` | `name` (`[A-Za-z0-9][A-Za-z0-9._-]{0,63}`, domyślnie `session-<sesja>`), `base` (domyślnie `HEAD`) | `git worktree add -b worktree/<name> <repozytorium>/.danaco/worktrees/<name> <base>`; katalog roboczy narzędzi silnika przechodzi na drzewo |
| `ExitWorktree` | **`action`** `keep` \| `remove`, `discard_changes` (domyślnie `false`) | `keep`: drzewo i gałąź zostają; `remove`: `git worktree remove --force` i `git branch -D`; odmowa `unsaved_work` przy zmienionych plikach albo rewizjach spoza bazy bez `discard_changes` |
| `MemoryList` | `scope` `all` \| `project` \| `user` \| `session`, `query` | wpisy pamięci z pierwszym wierszem; `query` wymaga wszystkich słów (bez rozróżniania wielkości liter) |
| `MemoryRead` | **`id`** | pełna treść wpisu |
| `MemoryWrite` | **`text`** (do 4000 zn.), `scope` (domyślnie `project`), `type` `user` \| `feedback` \| `project` \| `reference` | nowy wpis; odmowa `memory_off`, gdy pamięć nie ma trybu `on` |
| `MemoryForget` | **`id`** | usunięcie wpisu (dla zakresu projektu i użytkownika także pliku) |

Stan drzewa roboczego: `<DANACO_SESSION>/workspace/worktree.json` (`name`, `path`, `branch`, `repository`, `baseCommit`, `originalCwd`, `createdAt`). Sesja ma najwyżej jedno aktywne drzewo.

## 2. Ograniczenie katalogu roboczego

`EnterWorktree` zmienia katalog roboczy narzędzi silnika (`ToolContext.cwd`). Wykonawca narzędzi natywnych ma katalog stały z chwili startu sesji. Dlatego wynik `EnterWorktree` podaje ścieżkę bezwzględną drzewa, a narzędzia plikowe i powłoka mają otrzymywać ścieżki pod nią.

## 3. Porty (`WorkspacePorts`)

| Port | Podłączenie w sesji |
|---|---|
| `tasks.list()` | `HostWorks.list()` |
| `tasks.stop(id)` | `work-N`: `Executor.stop` wykonawcy natywnego; pozostałe: `HostWorks.stop` (przerwanie sygnałem i natychmiastowe zdarzenie wyniku `stopped`; późniejszy wynik pracy jest pomijany) |
| `setCwd(path)` | zmienna katalogu roboczego narzędzi silnika |
| `memory` | `autoMemoryPort(pamięć automatyczna)`: `view().entries`, `run({kind: "add"})`, `run({kind: "forget"})` |

## 4. Testy

`bun test packages/engine/tests/tools/workspace` — 7 testów: TaskStop, drzewo robocze na tymczasowym repozytorium git (utworzenie, zachowanie, ochrona pracy, usunięcie), narzędzia pamięci, adapter pamięci, `HostWorks.stop`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
