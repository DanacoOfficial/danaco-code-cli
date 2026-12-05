<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/session/operator/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->
# Program Session — narzędzia Operatora

| | |
|---|---|
| **Klucz programu** | `session` |
| **Katalog** | `native/session/operator` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/session/operator/LICENSE` |
| **Rola** | rozliczenie kosztu sesji, kontrola dziennika audytu, podgląd decyzji polityki przed wywołaniem |
| **Obszar sesji** | `$DANACO_SESSION/native/session/` (pliki `cost-work-N.json`, `cost-work-N.csv`, `audit-work-N.jsonl`, `audit-anchor.json`, opcjonalnie `usage.jsonl`) |
| **Opis szczegółowy** | `native/session/operator/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `SessionCost` | — (nowe; rozszerza koszt z `AgentList` na całą sesję) | `summary`, `breakdown`, `budget`, `timeline`, `export` | `LICENSE` | zbudowane |
| `SessionAudit` | — (nowe; rozszerza `stats` i `activity` narzędzia `Report`) | `verify`, `extract`, `denials`, `anomalies`, `stats`, `anchor`, `export` | `LICENSE` | zbudowane |
| `SessionPolicy` | — (nowe) | `check`, `batch`, `paths`, `rules` | `LICENSE` | zbudowane |

Parametr wyboru polecenia we wszystkich trzech narzędziach: `action`. Parametr wspólny `format` (`text`, `json`) oraz `max_chars` rdzenia.

## Polecenia narzędzia `SessionCost`

Polecenie domyślne: `summary`. Parametry wspólne: `since`, `until`, `model`, `agent`, `tool`, `format`.

| Polecenie | Skutek | Parametry własne |
|---|---|---|
| `summary` | koszt, tokeny, oszczędność z pamięci podręcznej, budżet, trzy najdroższe pozycje każdego wymiaru, prognoza, przekroczone limity | — |
| `breakdown` | pełny podział według wymiaru | `by` (`model`, `agent`, `tool`, `command`), `sort` (`cost`, `tokens`, `calls`), `top` |
| `budget` | limity Operatora ze stanem (`ok`, `ostrzeżenie`, `przekroczony`), wydatkiem i prognozą; filtry nie mają zastosowania | — |
| `timeline` | koszt w przedziałach czasu ze wskazaniem szczytu | `bucket_min` |
| `export` | zapis pełnego zestawienia do pliku w katalogu sesji | `file_format` (`json`, `csv`) |

## Polecenia narzędzia `SessionAudit`

Polecenie domyślne: `verify`. Parametry wspólne: `since`, `until`, `tool`, `work_id`, `format`.

| Polecenie | Skutek | Parametry własne |
|---|---|---|
| `verify` | kontrola łańcucha skrótów i kotwicy; wynik zaczyna się od `OK` albo `ALARM` | `anchor_hash` (skrót przechowany poza sesją) |
| `extract` | wyciąg wpisów | `event`, `seq_from`, `seq_to`, `order`, `limit` |
| `denials` | odmowy pogrupowane według narzędzia, rodzaju i kodu | `limit` |
| `anomalies` | anomalie od najpoważniejszych | `severity`, `limit` |
| `stats` | liczniki zdarzeń i narzędzi, zadania zakończone i nieudane | `limit` |
| `anchor` | zapis kotwicy końca dziennika po pozytywnej kontroli | — |
| `export` | zapis wyciągu do pliku JSONL w katalogu sesji | `event`, `seq_from`, `seq_to` |

## Polecenia narzędzia `SessionPolicy`

Polecenie domyślne: `check`. Parametry wspólne: `write_scope`, `cwd`, `format`.

| Polecenie | Skutek | Parametry własne |
|---|---|---|
| `check` | werdykt `allow`, `ask` albo `deny` dla jednego planowanego wywołania z przyczyną każdej warstwy | `tool` (wymagany), `input`, `verbose` |
| `batch` | werdykt dla wielu wywołań, jeden wiersz na wywołanie | `calls` (wymagany) |
| `paths` | ocena samych ścieżek dla odczytu albo zapisu | `paths` (wymagany), `op` |
| `rules` | obowiązujące reguły: zakres zapisu, podłączone usługi podglądu | — |

## Zastosowanie wymagań wspólnych

| Wymaganie | Realizacja |
|---|---|
| zawsze w tle, bez oczekiwania | narzędzia działają wyłącznie przez `Executor.submit`; żaden parametr nie czeka na zadanie |
| samoczynne doręczenie | wynik trafia zdarzeniem `result` rdzenia |
| tani wynik | polecenia przeglądowe (`summary`, `budget`, `verify`, `check`, `rules`) mieszczą się w 1000 znaków; listy ograniczają parametry `top` (domyślnie 8) i `limit` (domyślnie 20, `extract` 12), więc wynik domyślny każdego polecenia mieści się w limicie; ścieżki plików sesji w zapisie `$DANACO_SESSION/…`; pełne dane w polu `data`; polecenia `export` zapisują pliki wyłącznie w `$DANACO_SESSION/native/session/` |
| bezpieczeństwo | narzędzia niczego nie wykonują i nie zmieniają poza własnymi plikami w katalogu sesji; `SessionPolicy` nie pyta Operatora o zgodę i nie zapisuje decyzji strażnicy; limity i cennik ustawia wyłącznie Operator zmiennymi środowiska |
| nagłówek i licencja | każdy plik kodu zaczyna się nagłówkiem Danaco Code; narzędzia obejmuje plik `LICENSE` tego katalogu |

## Usługi innych programów (dla integratora)

| Nazwa w `context.service` | Interfejs | Używa | Bez usługi |
|---|---|---|---|
| `usage` | `UsageSource` | `SessionCost` | odczyt pliku `usage.jsonl` z obszaru sesji, a bez niego komunikat o braku danych zużycia |
| `tools` | `ToolCatalog` | `SessionPolicy` | profil wbudowany nazw narzędzi |
| `hooks` | `HookPreview` | `SessionPolicy` | warstwa oznaczona jako nieoceniona |
| `permissions` | `PermissionPreview` | `SessionPolicy` | warstwa oznaczona jako nieoceniona |

Funkcja `sessionBudget(context)` z `index.ts` zwraca stan budżetu sesji dla sekcji budżetu narzędzia `Status`; łączy ją interfejs `cost` w `native/services.ts`. Usługi `tools` i `permissions` podłącza `native/index.ts`; `usage` i `hooks` dostarcza Code CLI.

## Zależność od rdzenia

Skrót łańcucha audytu liczy funkcja rdzenia `auditDigest` od `AUDIT_GENESIS`; program nie powtarza reguł rdzenia.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
