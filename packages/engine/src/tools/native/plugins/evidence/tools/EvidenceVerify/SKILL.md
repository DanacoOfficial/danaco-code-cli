---
name: evidence-verify
description: "Sprawdza, czy dowody zapisane w sesji są aktualne dla bieżącego stanu kodu (odcisk, wykaz plików zmienionych od zapisu, pieczęć rekordu) i czy kryteria done_when zadania są spełnione, a na żądanie ponawia polecenia dowodów nieaktualnych. Używaj, gdy pada „czy dowody są jeszcze aktualne”, „czy zadanie spełnia kryteria”, „sprawdź done_when”, „odśwież dowody”, „co się zmieniło od zapisu dowodu”, oraz przed zamknięciem zadania i po każdej zmianie kodu następującej po zapisie dowodu."
license: "Plik LICENSE pluginu evidence"
metadata:
  tool: EvidenceVerify
  plugin: evidence
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/evidence/tools/EvidenceVerify/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# EvidenceVerify — aktualność dowodów i kryteria done_when

## Do czego służy

`EvidenceVerify` ocenia dowody zapisane przez `EvidenceRecord` względem bieżącego kodu oraz kryteria `done_when`. Pierwszy wiersz wyniku to zestawienie `dowody: aktualne A, nieaktualne B, niepotwierdzone C`, a przy kryteriach werdykt `SPEŁNIONE|NIESPEŁNIONE|NIEPEŁNE x/y`; kolejne wiersze opisują każde kryterium (`OK`, `BRAK`, `NIESPRAWDZALNE`) i każdy dowód ze statusem. Dla dowodu nieaktualnego wynik wymienia zmienione pliki i gotowe wywołanie odświeżenia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| czy zapisane dowody nadal odpowiadają bieżącemu kodowi | `EvidenceVerify` (`check`) |
| czy kryteria `done_when` zadania albo podane w wywołaniu są spełnione | `EvidenceVerify` z `taskId` albo `done_when` |
| ponowić polecenia dowodów nieaktualnych i niepotwierdzonych | `EvidenceVerify` z `action: "refresh"` |
| zapisać nowy dowód, wykaz dowodów, odwołanie dowodu | `EvidenceRecord` |
| ponowić źródło dowodu wskazującego rekord (`run-N`, `gate-N`, `an-N`) | `TestRun`, `TestGate`, `CodeAnalyze`, potem `EvidenceRecord` |
| odczytać kryteria `done_when` zadania | `TaskGet` |

## Polecenia i parametry

Polecenie wybiera parametr `action`; domyślnie `check`. Każdy parametr jest opcjonalny.

Parametry wspólne obu poleceń (wybór dowodów; bez nich oceniany jest najnowszy dowód każdej nazwy w sesji):

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | `check`, `refresh` | nie | Polecenie. Domyślnie `check`. |
| `taskId` | string, do 64 znaków | nie | Tylko dowody tego zadania; w `check` także źródło kryteriów `done_when`. Domyślnie brak. |
| `evidence_id` | string `ev-N` albo `ev-N.M` | nie | Jeden dowód. Domyślnie brak. |
| `name` | string, wzorzec `[A-Za-z0-9][A-Za-z0-9._-]{0,63}` | nie | Zawęża dowody do nazwy nadanej przy zapisie. Domyślnie wszystkie dowody. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

### `check`

Ocenia aktualność dowodów i spełnienie `done_when`.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `done_when` | object, array albo string (tekst JSON) | nie | Kryteria: `{ "command": "…", "expect_exit": 0 }`, `{ "evidence": "nazwa" }` albo ich tablica. Domyślnie `done_when` zadania wskazanego przez `taskId`. |
| `execute` | boolean | nie | Gdy kryterium z poleceniem nie ma aktualnego dowodu, wykonuje polecenie i zapisuje nowy dowód `ev-N.M` z twierdzeniem `done_when: <polecenie>`. Wartość `false` wyłącza wykonanie. Domyślnie `true`. |
| `path` | string | nie | Katalog wykonania poleceń kryteriów. Domyślnie katalog roboczy. |

Kryteria: `{command, expect_exit}` spełnia najnowszy dowód o identycznym poleceniu i kodzie (dowód innego zadania się nie liczy; dowód bez zadania liczy się dla każdego), o ile jest aktualny, a w przeciwnym razie wykonanie polecenia; `{evidence}` spełnia aktualny dowód o tej nazwie albo identyfikatorze; kryterium opisowe (zwykły tekst) jest niesprawdzalne maszynowo. Werdykt: `SPEŁNIONE` (wszystkie kryteria spełnione), `NIESPEŁNIONE` (kryterium sprawdzalne niespełnione), `NIEPEŁNE` (brak kryteriów albo kryteria opisowe).

### `refresh`

Wykonuje ponownie polecenia dowodów o statusie `NIEAKTUALNY` i `NIEPOTWIERDZONY`, zapisując nowe dowody o tej samej nazwie, zadaniu i zakresie. Dowód wskazujący rekord jest pomijany z uwagą.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `timeout_s` | integer 1–86400 | nie | Limit czasu jednego polecenia w sekundach; wartość wyższa od limitu Operatora jest obniżana. Domyślnie limit Operatora (600). |

Statusy dowodu:

| Status | Znaczenie |
|---|---|
| `AKTUALNY` | potwierdzony, odcisk kodu w zakresie dowodu bez zmian |
| `NIEAKTUALNY` | kod zmieniony od zapisu; wynik wymienia do pięciu zmienionych plików |
| `NIEPOTWIERDZONY` | polecenie nie dało oczekiwanego wyniku |
| `ODWOŁANY` | odwołany poleceniem `revoke` narzędzia `EvidenceRecord` |
| `NARUSZONY` | treść rekordu nie zgadza się z pieczęcią |

## Przykłady

Kryteria podane w wywołaniu: polecenie, dowód nazwany i kryterium opisowe:

```json
{ "done_when": [{ "command": "bun test src" }, { "evidence": "migracja" }, "przegląd kodu wykonany"] }
```

```text
done_when: NIEPEŁNE 2/3 | dowody: aktualne 3, nieaktualne 0, niepotwierdzone 1
OK polecenie „bun test src” → kod 0: ev-2 AKTUALNY
OK dowód „migracja”: ev-4 AKTUALNY
NIESPRAWDZALNE opis „przegląd kodu wykonany”: kryterium opisowe: wymaga postaci {command, expect_exit} albo {evidence}
ev-5 NIEPOTWIERDZONY „plik budowy istnieje” | kod 1, oczekiwany 0 | wyjście: $DANACO_SESSION/native/work/work-5.1.stdout
ev-3 AKTUALNY „przebieg testów zaliczony”
```

Wszystkie dowody sesji po zmianie pliku `src/suma.ts`:

```json
{}
```

```text
dowody: aktualne 0, nieaktualne 3, niepotwierdzone 1
ev-5 NIEPOTWIERDZONY „plik budowy istnieje” | kod 1, oczekiwany 0 | wyjście: $DANACO_SESSION/native/work/work-5.1.stdout
ev-4 [migracja] NIEAKTUALNY „kod nie zawiera starej nazwy” | zmieniono plików 1: src/suma.ts | odśwież: EvidenceVerify action=refresh evidence_id=ev-4
ev-3 NIEAKTUALNY „przebieg testów zaliczony” | zmieniono plików 1: src/suma.ts | ponów źródło run-1
ev-2 [testy] NIEAKTUALNY „testy modułu suma przechodzą” | zmieniono plików 1: src/suma.ts | odśwież: EvidenceVerify action=refresh evidence_id=ev-2
```

Odświeżenie dowodu o nazwie `testy`:

```json
{ "action": "refresh", "name": "testy" }
```

```text
odświeżono 1 z 1 nieaktualnych (sprawdzono 1), niepotwierdzone 0
ev-2 → ev-9 POTWIERDZONY „testy modułu suma przechodzą”
```

Odświeżenie wszystkich pozostałych dowodów (dowód niepotwierdzony jest wykonywany ponownie, dowód z `reference` pomijany):

```json
{ "action": "refresh" }
```

```text
odświeżono 2 z 3 nieaktualnych (sprawdzono 4), niepotwierdzone 1
ev-5 → ev-10 NIEPOTWIERDZONY: kod 1 | wyjście: $DANACO_SESSION/native/work/work-10.7.stdout „plik budowy istnieje”
ev-4 → ev-10.1 POTWIERDZONY „kod nie zawiera starej nazwy”
ev-3 pominięty: dowód wskazuje rekord run-1; ponów źródło i zapisz dowód
```

Kryterium bez wykonywania polecenia:

```json
{ "done_when": { "command": "bun test" }, "execute": false }
```

```text
done_when: NIESPEŁNIONE 0/1 | dowody: aktualne 3, nieaktualne 0, niepotwierdzone 1
BRAK polecenie „bun test” → kod 0: brak aktualnego dowodu
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wynik jest błędem wywołania, gdy werdykt kryteriów jest inny niż `SPEŁNIONE`, a bez kryteriów, gdy którykolwiek wybrany dowód nie jest `AKTUALNY` albo filtr nie wybrał żadnego dowodu. `refresh` jest błędem, gdy nowy dowód jest niepotwierdzony albo dowód pominięto.
- `check` z kryterium `{command}` bez aktualnego dowodu uruchamia to polecenie (o ile `execute` nie jest `false`) i zapisuje dowód; polecenie nie może czekać na proces.
- Narzędzie nie zmienia plików projektu ani istniejących dowodów: odświeżenie tworzy nowy rekord, stary pozostaje.
- Aktualność wynika z porównania odcisku (16 znaków skrótu stanu plików w zakresie dowodu) zapisanego w dowodzie z odciskiem bieżącym.
- Przed uruchomieniem polecenia narzędzie pyta o zgodę; odmowa daje `ERR permission_denied`.

## Pułapki i typowe błędy

- `ERR not_found: Brak zadania 7.` — `taskId` nie istnieje na liście zadań sesji; kryteria można podać wprost w `done_when`.
- `ERR not_found: Brak dowodu ev-N.` — `evidence_id` spoza sesji.
- `ERR waiting_command` — polecenie kryterium `done_when` czeka; kryterium musi być kontrolą.
- Bez `taskId` i bez `done_when` narzędzie ocenia wyłącznie aktualność dowodów; werdyktu kryteriów nie ma.
- Uwaga `zadanie nie ma done_when` oznacza zadanie bez kryteriów: werdykt nie powstaje.
- `{ "command": "bun test" }` nie jest spełnione przez dowód polecenia `bun test src`: brzmienie musi być identyczne.
- `ev-3 pominięty: dowód wskazuje rekord run-1; ponów źródło i zapisz dowód` — `refresh` nie odtwarza dowodów z `reference`.
- Każda zmiana pliku w zakresie dowodu czyni go nieaktualnym, także zmiana komentarza; utworzenie rewizji git bez zmiany treści odcisku nie zmienia.
- Kryterium opisowe daje `NIEPEŁNE` (albo `NIESPEŁNIONE`, gdy inne kryterium jest niespełnione); do werdyktu `SPEŁNIONE` kryteria muszą mieć postać `{command}` albo `{evidence}`.
- Filtr bez trafień daje błąd `dowody: aktualne 0, nieaktualne 0, niepotwierdzone 0 (brak dowodów spełniających filtr)`.

## Narzędzia powiązane

- `EvidenceRecord` — zapisuje dowody, które to narzędzie ocenia, oraz podaje ich wykaz i odwołuje je.
- `TestRun` — źródło rekordu `run-N`; ponawiane, gdy dowód wskazujący przebieg jest nieaktualny.
- `TestGate` — źródło rekordu `gate-N`.
- `TaskGet` — pokazuje kryteria `done_when` zadania, które `check` ocenia po `taskId`.
- `TaskUpdate` — zamyka zadanie po werdykcie `SPEŁNIONE`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
