<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/sub-assist/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Program SubAssist

| | |
|---|---|
| **Klucz programu** | `sub-assist` |
| **Katalog** | `native/sub-assist` (eksport `tools` z `index.ts`: trzy narzędzia; rozszerzenia asystentów nadzorujących w podkatalogach `coordinator` i `verifier`) |
| **Licencja** | `native/sub-assist/LICENSE` (narzędzia `SubcorAssist`, `SubpromAssist`, `SubverAssist`); podkatalogi definiujące narzędzie mają własne pliki: `native/sub-assist/coordinator/LICENSE` i `PROGRAM.md` (`SubcorAssist`), `native/sub-assist/verifier/LICENSE` i `PROGRAM.md` (`SubverAssist`) |
| **Rola** | boczne okna asystentów Operatora obok rozmowy z agentem głównym: asystent promptu, asystent koordynator i asystent weryfikator; okna otwiera się osobno albo wszystkie naraz |
| **Modele** | stałe w profilach (`native/sub-assist/shared/profile.ts`): `SubpromAssist` — `claude-haiku-5-5`, `SubcorAssist` — `claude-fable-5-2`, `SubverAssist` — `claude-opus-5-5`; brak parametru, zmiennej i ustawienia wyboru |
| **Limity tokenów odpowiedzi** | stałe w profilach, przekazywane w każdym żądaniu (`max_tokens`): 1500, 600, 800 |
| **Pliki sterujące** | `native/sub-assist/prompts/subprom-assist.md` i `native/sub-assist/skills/subprom-assist/SKILL.md`; `native/sub-assist/coordinator/prompts/subcor-assist.md` i `native/sub-assist/coordinator/skills/subcor-assist/SKILL.md`; `native/sub-assist/verifier/prompts/subver-assist.md` i `native/sub-assist/verifier/skills/subver-assist/SKILL.md` — do wbudowania w Code CLI |
| **Obszar sesji** | `$DANACO_SESSION/native/sub-assist/`: katalogi okien `subprom`, `subcor`, `subver` (`state.json`, `events.jsonl`, `state.lock`; w oknach nadzorujących także `interventions.jsonl` i `backlog.jsonl` — dziennik zdarzeń czekających na ocenę) oraz `ledger/ledger.json` (rejestr ustaleń sesji) |
| **Rola Operatora** | rola rdzenia (`{ role: "operator" }` w `executor.submit`); bez niej każde polecenie kończy się odmową `operator_required`; program nie ma własnej usługi roli. Wywołania narzędzi zgłoszone przez model asystenta mają wyłącznie upoważnienie `{ role: "assistant", actor }`, nigdy rolę Operatora |
| **Integralność stanu** | `state.json` okien i `ledger/ledger.json` pod pieczęcią rdzenia (`native/core/seal.ts`): zmiana poza uprawnionym kodem jest odrzucana, przywracana i zgłaszana Operatorowi; poufność wobec poleceń terminala zapewnia wyłącznie izolacja (`DANACO_CODE_CLI_TOOLS_TERMINAL_ISOLATION`) |
| **Podstawa interwencji** | każde zatrzymanie, cofnięcie i korekta wskazuje obowiązującą pozycję rejestru albo regułę stałą roli (`FIXED_RULES` w `guard/basis.ts`); interwencja bez podstawy staje się eskalacją do Operatora |
| **Interfejsy opcjonalne** | `sub_assist_model`, `sub_assist_main_context`, `sub_assist_window`, `sub_assist_tools_subprom`, `sub_assist_tools_subcor`, `sub_assist_tools_subver`, `sub_assist_queue`, `sub_assist_main_agent`, `sub_assist_main_control`, `sub_assist_guard_subcor`, `sub_assist_guard_subver`, `sub_assist_schedule` (`GuardSchedule`: wpis okresowy harmonogramu native — utworzenie, usunięcie, wykaz; adapter do sygnałów okresowych rdzenia łączy rejestr zbiorczy), `sub_assist_main_stream`; komplet składa `createWiring` |
| **Sposoby uruchamiania ocen** | koordynator: równolegle z turą (domyślnie) albo okresowo co X min; weryfikator: po zakończonej turze (domyślnie) albo okresowo co X min; wybór zmiennymi `DANACO_CODE_CLI_TOOLS_SUB_ASSIST_SUBCOR_TRIGGER`, `…_SUBCOR_EVERY_MIN`, `…_SUBVER_TRIGGER`, `…_SUBVER_EVERY_MIN` albo poleceniem `trigger`; reguły deterministyczne rejestru działają na każdym zdarzeniu niezależnie od sposobu |
| **Polecenie konsolowe** | `bun native/sub-assist/cli.ts --assistant subprom|subcor|subver|all` |
| **Opis** | `native/sub-assist/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `SubpromAssist` | — (nowe) | `status`, `open`, `close`, `compose`, `revise`, `edit`, `approve`, `reject`, `answer`, `list`, `show`, `events` | `LICENSE` | zbudowane |
| `SubcorAssist` | — (nowe) | `status`, `open`, `close`, `mode`, `trigger`, `assess`, `tell`, `approve`, `dismiss`, `interventions`, `ledger`, `ledger_add`, `ledger_edit`, `ledger_confirm`, `ledger_revoke`, `events`, `process`, `review` | `LICENSE` | zbudowane; rozszerzenie asystenta w `coordinator/` |
| `SubverAssist` | — (nowe) | `status`, `open`, `close`, `mode`, `trigger`, `assess`, `tell`, `approve`, `dismiss`, `interventions`, `ledger`, `ledger_add`, `ledger_edit`, `ledger_confirm`, `ledger_revoke`, `events`, `verdicts`, `evidence`, `recheck` | `LICENSE` | zbudowane; rozszerzenie asystenta w `verifier/` |

## Polecenia `SubpromAssist`

Parametr wyboru: `action` (domyślnie `status`). Parametr wspólny: `max_chars`. Każde polecenie wymaga roli Operatora.

| Polecenie | Przycisk okna | Skutek | Parametry |
|---|---|---|---|
| `status` | — | stan okna, liczniki propozycji, pytania bez odpowiedzi; w `data.view` model widoku | — |
| `open`, `close` | otwarcie, zamknięcie okna | zmienia stan okna; stan rozmowy pozostaje | — |
| `compose` | wysłanie treści w oknie | tworzy propozycję i uruchamia redakcję | `content` (wymagany) |
| `revise` | „Popraw” | nowa wersja według uwag; bez uwag ponawia redakcję po błędzie | `proposal_id`, `remarks` |
| `edit` | „Zmień” | brzmienie Operatora jako nowa wersja; `handoff` oddaje je asystentowi | `proposal_id`, `content` (wymagany), `handoff` |
| `approve` | „Zatwierdź → do kolejki”, „Zatwierdź → od razu do agenta głównego” | zatwierdza i wysyła w jednej czynności | `proposal_id`, `target` (`queue`, `main`; wymagany), `position` |
| `reject` | „Odrzuć” | zamyka propozycję bez wysyłki | `proposal_id`, `reason` |
| `answer` | odpowiedź na pytanie | zapisuje odpowiedź; po ostatniej wznawia redakcję | `question_id`, `answer` (wymagany) |
| `list` | — | wykaz propozycji | `scope` (`all`, `open`, `closed`) |
| `show` | — | podgląd propozycji z wersjami | `proposal_id`, `version` |
| `events` | — | zdarzenia okna od wskazanego numeru | `after` |

## Polecenia `SubcorAssist` i `SubverAssist`

Parametr wyboru: `action` (domyślnie `status`). Parametr wspólny: `max_chars`. Każde polecenie wymaga roli Operatora. Polecenia własne asystenta dokłada rozszerzenie w jego podkatalogu.

| Polecenie | Przycisk albo przełącznik okna | Skutek | Parametry |
|---|---|---|---|
| `status` | — | tryb, stan sterownika, interwencje czekające, ostatnia ocena; w `data.view` model widoku | — |
| `open`, `close` | otwarcie, zamknięcie okna | zmienia stan okna; nadzór trwa niezależnie od okna | — |
| `mode` | przełączniki „czuwanie / na żądanie”, „samodzielnie / za zgodą Operatora” | zmienia tryb od razu, bez restartu; stan trwały w katalogu okna | `mode` (`watch`, `on_demand`), `autonomy` (`auto`, `consent`) |
| `trigger` | przełączniki „równolegle z turą / okresowo” (`SubcorAssist`), „po zakończonej turze / okresowo” (`SubverAssist`), pole „co X min” | zmienia sposób uruchamiania ocen i odstęp oceny okresowej od razu, bez restartu; stan trwały w katalogu okna; wpis harmonogramu tworzony, zastępowany albo usuwany | `trigger` (`parallel` albo `turn_end`, `periodic`), `every_min` (1–1440) |
| `assess` | „Oceń” | ocena na żądanie Operatora, opcjonalnie z pytaniem; z biletem — ocena zlecona przez sterownik zdarzeń | `question`, `ticket` |
| `tell` | wysłanie treści w oknie | wiadomość Operatora natychmiast do agenta głównego, opcjonalnie z zatrzymaniem tury | `content` (wymagany), `agreement_id`, `stop` |
| `approve` | „Wykonaj” | wykonuje interwencję czekającą na zgodę | `intervention_id` (wymagany) |
| `dismiss` | „Odrzuć” | zamyka interwencję czekającą bez wykonania | `intervention_id` (wymagany), `reason` |
| `interventions` | — | wykaz interwencji i ścieżka dziennika interwencji | — |
| `ledger` | — | wykaz rejestru ustaleń | `scope` (`open`, `active`, `pending`, `revoked`, `all`) |
| `ledger_add` | „Dodaj ustalenie” | Operator dodaje pozycję | `kind`, `content` (wymagane), `rule`, `reaction`, `rollback` |
| `ledger_edit` | „Popraw ustalenie” | Operator poprawia pozycję | `agreement_id` (wymagany), `kind`, `content`, `rule`, `reaction`, `rollback` |
| `ledger_confirm` | „Potwierdź” | Operator potwierdza pozycję niejednoznaczną | `agreement_id` (wymagany) |
| `ledger_revoke` | „Uchyl” | Operator uchyla pozycję | `agreement_id` (wymagany), `reason` |
| `events` | — | zdarzenia okna od wskazanego numeru | `after` |

## Zastosowanie wymagań wspólnych

| Wymaganie | Realizacja |
|---|---|
| Zawsze w tle | każde wywołanie jest zadaniem `work-N` wykonawcy rdzenia; narzędzia sterujące (`control`), więc nie czekają w kolejce zadań; wywołanie modelu i ocena trwają w tle zadania |
| Brak oczekiwania | brak parametru czekającego; sterowniki zdarzeń przyjmują zdarzenie i wracają od razu; blokada stanu bez oczekiwania synchronicznego (ponawianie na zegarze rdzenia); ocena okresowa z harmonogramu native, ponowienie oceny nieudanej na zegarze rdzenia; nie istnieje ocena przed wykonaniem narzędzia ani wstrzymywanie agenta głównego, kolejki promptów albo innego asystenta |
| Samoczynne doręczenie | wynik polecenia jest zdarzeniem `result`; przebieg ogłaszają zdarzenia okna (`events.jsonl`, interfejs `sub_assist_window`) z identyfikatorem okna |
| Tani wynik | stan, przyciski, werdykt i interwencje; limit 1000 znaków i plik pełnego wyniku zapewnia rdzeń |
| Katalog sesji | cały stan w `$DANACO_SESSION/native/sub-assist/`; zapis atomowy pod blokadą między procesami |
| Uprawnienia | każde polecenie wymaga roli Operatora; odmowa trafia do dziennika audytu (`sub_assist_denied`); agent główny nie steruje asystentami, nie zmienia ich trybu, nie czyta i nie zmienia ich stanu ani rejestru ustaleń |
| Zakaz podagentów i edycji | wykluczenie twarde w `native/sub-assist/shared/profile.ts` (`AGENT_TOOLS`, `EDIT_TOOLS`, każda nazwa z rodziny `Agent`), niezależne od konfiguracji zestawu |
| Dziennik audytu | `sub_assist_tool`, `sub_assist_tool_denied`, `sub_assist_dispatch`, `sub_assist_reject`, `sub_assist_failed`, `sub_assist_denied`, `sub_assist_intervention`, `sub_assist_assessment`, `sub_assist_mode`, `sub_assist_trigger`, `sub_assist_rollback_denied`, `sub_assist_ledger`, `sub_assist_agreement_skipped`, `sub_assist_guard_error`; bez treści Operatora i bez wartości parametrów sprawdzeń |
| Importy | wyłącznie `native/core`; zależności od innych programów przez interfejsy z `context.service` |

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
