---
name: agent-merge
description: "Przeniesienie zmian z worktree agenta do drzewa głównego w dwóch krokach: podgląd z kontrolą zakresu zapisu, konfliktów i odwołań do usuwanych plików tworzy plan, wykonanie planu zapisuje pliki jedną operacją możliwą do cofnięcia, bez rewizji scalającej. Używaj, gdy pada „scal pracę agenta”, „przenieś zmiany agenta do głównego drzewa”, „weź zmiany z worktree”, „pokaż, co agent zmienił, zanim to scalę”."
license: "Plik LICENSE pluginu agent"
metadata:
  tool: AgentMerge
  plugin: agent
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/agent/tools/AgentMerge/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# AgentMerge — scalenie zmian z worktree agenta

## Do czego służy

`AgentMerge` przenosi zmiany agenta pracującego we własnym worktree do drzewa głównego jako zmianę plików w drzewie roboczym, bez rewizji scalającej. Polecenie `preview` porównuje rewizję wspólną, bieżący plik drzewa głównego i plik worktree, sprawdza zakres zapisu i konflikty, po czym zwraca plan `plan-N` z wykazem plików (`A`, `M`, `D`, `S`, `K`) i próbką różnic. Polecenie `apply` wykonuje plan jedną operacją `op-N`, którą cofa `Undo`; `diff` zwraca pełną różnicę planu.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| sprawdzenie, co agent zmienił i czy zmiany da się przenieść | `AgentMerge` (polecenie domyślne `preview`) |
| zapis zmian agenta w drzewie głównym | `AgentMerge` z `action: "apply"` i `plan_id` |
| pełna różnica planu albo jednego pliku | `AgentMerge` z `action: "diff"` |
| ocena zmian agenta przed scaleniem | `AgentReview` z `number` |
| zestawienie zmian agenta bez planu scalenia | `AgentResult` z `diff: true` |
| cofnięcie wykonanego scalenia | `Undo` z identyfikatorem `op-N` |
| różnica zmian roboczych albo rewizji w repozytorium | `GitDiff` |
| zmiany agenta bez worktree | nic: są już w drzewie głównym |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `preview`).

| Polecenie | Skutek | Parametry |
|---|---|---|
| `preview` | kontrola zakresu i konfliktów, plan scalenia; niczego nie zapisuje | `number` albo `worktree`; `directory`, `write_scope`, `files`, `committed_only`, `on_conflict`, `intended`, `diff_lines` |
| `apply` | wykonuje plan z podglądu | `plan_id` (wymagany) |
| `diff` | pełna różnica planu albo jednego pliku | `plan_id` (wymagany), `file_path` |

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | `preview`, `apply`, `diff` | nie | Polecenie. Domyślnie `preview`. |
| `number` | integer ≥ 1 | nie | Agent w tle; worktree, drzewo główne i zakres zapisu pochodzą z jego rekordu. Dla `preview` wymagane jest `number` albo `worktree`. |
| `worktree` | string | nie | Katalog worktree ze zmianami, gdy nie podano `number`. Domyślnie brak. |
| `directory` | string | nie | Katalog drzewa głównego. Domyślnie katalog agenta albo katalog roboczy sesji. |
| `write_scope` | array<string> | nie | Katalogi i pliki, które wolno zmienić, najwyżej 200; tylko gdy rekord agenta nie ma zakresu. Domyślnie brak (bez kontroli zakresu). |
| `files` | array<string> | nie | Przenosi wyłącznie wskazane pliki i katalogi, najwyżej 200. Domyślnie wszystkie zmienione. |
| `committed_only` | boolean | nie | Przenosi stan zatwierdzony w gałęzi worktree, bez zmian niezatwierdzonych i plików nieśledzonych. Domyślnie `false`. |
| `on_conflict` | `stop`, `skip`, `theirs` | nie | Konflikt: `stop` wstrzymuje podgląd bez planu, `skip` pomija pliki w konflikcie, `theirs` bierze wersję worktree i wymaga wymienienia tych plików w `intended`. Domyślnie `stop`. |
| `intended` | array<string> | nie | Pliki spoza zakresu zapisu i pliki nadpisywane, potwierdzone po alarmie, najwyżej 200. Domyślnie brak. |
| `diff_lines` | integer 0–400 | nie | Liczba wierszy próbki różnic w podglądzie. Domyślnie 20. |
| `plan_id` | string `plan-N` | dla `apply`, `diff` | Identyfikator planu z podglądu. |
| `file_path` | string | nie | Plik planu, którego różnicę zwraca `diff`. Domyślnie wszystkie pliki planu. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Rozstrzygnięcie pliku:

| Stan | Rozstrzygnięcie | Znak |
|---|---|---|
| drzewo główne zgodne z worktree | pominięcie, licznik „już zgodne” | — |
| drzewo główne zgodne z rewizją wspólną | wersja worktree: dodanie, zmiana albo usunięcie do kosza sesji | `A`, `M`, `D` |
| zmiany po obu stronach w różnych miejscach pliku tekstowego | scalenie trójstronne | `M … [scalenie trójstronne]` |
| zmiany po obu stronach w tym samym miejscu, usunięcie kontra zmiana, dodanie po obu stronach, plik binarny | konflikt | `K` |
| plik w konflikcie przy `on_conflict: "skip"`, dowiązanie albo inny plik niezwykły | pominięcie z przyczyną | `S` |

## Przykłady

Wyniki pochodzą z próby w repozytorium próbnym `/work/projekt`; `/work/sesja` oznacza katalog sesji. Podgląd scalenia pracy agenta `#1`:

```json
{ "number": 1 }
```

```text
plan-1 PODGLĄD scalenia agenta #1 → /work/projekt: plików 1 (dodane 1, zmienione 0, usunięte 0); +1 −0; niezatwierdzone w worktree 1
Wykonanie: AgentMerge action=apply plan_id=plan-1 (plan traci ważność po zmianie plików); pełna różnica: action=diff plan_id=plan-1
  A src/b.ts +1 −0
Próbka różnic:
--- src/b.ts
+++ src/b.ts
@@ -0,0 +1 @@
+export const b = 2;
```

Wykonanie planu:

```json
{ "action": "apply", "plan_id": "plan-1" }
```

```text
op-1 scalono agenta #1 → /work/projekt: plików 1 (dodane 1, zmienione 0, usunięte 0); +1 −0; niezatwierdzone w worktree 1
Cofnięcie: Undo action=operation operation_id=op-1
```

Plik poza zakresem zapisu wstrzymuje podgląd alarmem; plan nie powstaje:

```json
{ "worktree": "/work/sesja/native/agents/agent-1/worktree", "directory": "/work/projekt", "write_scope": ["docs"] }
```

```text
!!! ALARM: ZMIANA WYKRACZA POZA WSKAZANY CEL — ZAPIS WSTRZYMANY !!!
Cel: zakres zapisu: docs
Elementy poza celem: 1
/work/projekt
  - plik src/b.ts: poza zakresem
Żaden plik nie został zmieniony. Jeżeli te zmiany są zamierzone, powtórz wywołanie z intended=["src/b.ts"]
!!!
Scalenie worktree agent-1/worktree: plików 1 (dodane 1, zmienione 0, usunięte 0); +1 −0; niezatwierdzone w worktree 1
```

Ten sam podgląd po potwierdzeniu pliku, bez próbki różnic:

```json
{ "worktree": "/work/sesja/native/agents/agent-1/worktree", "directory": "/work/projekt", "write_scope": ["docs"], "intended": ["src/b.ts"], "diff_lines": 0 }
```

```text
plan-1 PODGLĄD scalenia worktree agent-1/worktree → /work/projekt: plików 1 (dodane 1, zmienione 0, usunięte 0); +1 −0; niezatwierdzone w worktree 1
Wykonanie: AgentMerge action=apply plan_id=plan-1 (plan traci ważność po zmianie plików); pełna różnica: action=diff plan_id=plan-1
  A src/b.ts +1 −0 [poza zakresem zapisu]
```

Konflikt: ten sam wiersz zmieniony w worktree i w drzewie głównym:

```json
{ "number": 1 }
```

```text
KONFLIKTY 1 — ZAPIS WSTRZYMANY, plan nie powstał (agenta #1)
  K src/a.ts (kolidujące fragmenty: 1)
Rozwiąż konflikt w worktree albo powtórz podgląd z on_conflict=skip (pominięcie plików) lub on_conflict=theirs (wersja worktree, wymaga intended).
plików 1 (dodane 1, zmienione 0, usunięte 0); +1 −0; konflikty 1; niezatwierdzone w worktree 2
```

```json
{ "number": 1, "on_conflict": "skip" }
```

```text
plan-2 PODGLĄD scalenia agenta #1 → /work/projekt: plików 1 (dodane 1, zmienione 0, usunięte 0); +1 −0; pominięte 1; niezatwierdzone w worktree 2
Wykonanie: AgentMerge action=apply plan_id=plan-2 (plan traci ważność po zmianie plików); pełna różnica: action=diff plan_id=plan-2
  S src/a.ts (pominięty: kolidujące fragmenty: 1)
  A src/b.ts +1 −0
```

## Zasady działania

- Każde polecenie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana przez `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Zapis ma dwa kroki: `preview` niczego nie zmienia i tworzy plan, `apply` wykonuje wyłącznie plan z podglądu. Plan jest jednorazowy i traci ważność po zmianie któregokolwiek pliku źródłowego albo docelowego oraz po 900 s.
- Alarm przed zapisem: plik poza zakresem zapisu i plik, w którym wersja worktree nadpisuje rozbieżną zmianę drzewa głównego, wstrzymują podgląd blokiem `!!! ALARM`; plan powstaje dopiero po wymienieniu tych plików w `intended`.
- `apply` zapisuje wszystkie pliki jedną transakcją z migawkami. Po zapisie sprawdzana jest składnia plików tekstowych; nowy błąd składni wycofuje samoczynnie wszystkie pliki (`WYCOFANO op-N: …`).
- Pliki usuwane trafiają do kosza sesji, a podgląd i wynik podają pozostawione odwołania do nich. Całą operację cofa `Undo`.

## Pułapki i typowe błędy

- `ERR invalid_argument: Brak źródła zmian.` — podaj `number` albo `worktree`.
- `ERR no_worktree: Agent #2 nie ma własnego worktree; jego zmiany są już w drzewie głównym.`
- `ERR agent_running` — scalenie jest możliwe po zakończeniu tury albo po zatrzymaniu agenta.
- `ERR invalid_argument: Zakres zapisu agenta #N pochodzi z jego rekordu.` — pomiń `write_scope`.
- `ERR plan_stale: Stan worktree albo drzewa głównego zmienił się po podglądzie plan-2.` — wykonaj podgląd ponownie; tak samo po `ERR plan_expired`.
- `ERR plan_used: Plan plan-1 został już wykonany.` — plan jest jednorazowy.
- `ERR plan_not_found: Brak planu plan-99.` — identyfikator pochodzi z podglądu tej sesji; polecenie `diff` zgłasza wtedy `Brak różnicy planu plan-99.`, a plik spoza planu: `ERR not_found: Plan plan-1 nie obejmuje pliku zz. Pliki planu: …`.
- Podgląd bez zmian do przeniesienia nie tworzy planu: `Brak zmian do przeniesienia (agenta #1): … już zgodne 1`.
- Scalenie nie tworzy rewizji i nie usuwa worktree ani gałęzi agenta; rewizję w drzewie głównym wykonuje się osobno.
- Licznik `niezatwierdzone w worktree` oznacza pliki, których agent nie objął rewizją; `committed_only: true` je pomija.

## Pozostałe komunikaty błędów

Komunikaty rzadziej spotykane; każdy kończy wywołanie bez zmian w plikach.

- `ERR same_tree` — `worktree` i `directory` wskazują ten sam katalog; `ERR unrelated` — drzewa bez wspólnej rewizji.
- `ERR too_many_files` — zmiana ponad limit plików (500); przenoś częściami przez `files`.
- `ERR scope_required`, `ERR policy_denied` — Operator wymaga zakresu zapisu albo wyłączył `on_conflict: "theirs"`.

## Narzędzia powiązane

- `AgentReview` — ocena zmian agenta przed scaleniem; werdykt `REQUEST_CHANGES` albo `REJECT` oznacza poprawki przed `apply`.
- `AgentStart` — uruchamia agenta z `worktree`, którego zmiany przenosi to narzędzie.
- `AgentResult` — zestawienie zmian agenta bez planu scalenia.
- `Undo` — cofnięcie operacji `op-N` wykonanego scalenia, w tym przywrócenie plików usuniętych z kosza sesji.
- `GitDiff` — różnica zmian w drzewie głównym po scaleniu, przed rewizją.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
