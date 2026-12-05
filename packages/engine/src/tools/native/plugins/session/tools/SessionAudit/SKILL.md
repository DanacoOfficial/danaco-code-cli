---
name: session-audit
description: "Kontrola dziennika audytu sesji: spójność łańcucha skrótów i kotwicy końca dziennika, wyciąg wpisów według filtru, odmowy pogrupowane według narzędzia i kodu, anomalie z wagą, liczniki zdarzeń oraz zapis wyciągu do pliku JSONL. Używaj, gdy pada „czy dziennik jest nienaruszony”, „co zostało odrzucone i dlaczego”, „pokaż wpisy dziennika dla tego zadania”, „czy w sesji działo się coś nietypowego”, „zapisz kotwicę dziennika”, „wyeksportuj dziennik”."
license: "Plik LICENSE pluginu session"
metadata:
  tool: SessionAudit
  plugin: session
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/session/tools/SessionAudit/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# SessionAudit — integralność dziennika, odmowy i anomalie

## Do czego służy

`SessionAudit` czyta dziennik audytu sesji `$DANACO_SESSION/native/audit.jsonl`, w którym każdy wpis niesie skrót poprzednika. Sprawdza spójność łańcucha i zgodność z kotwicą końca dziennika, zwraca wyciąg wpisów, odmowy, anomalie i liczniki. Wynik kontroli zaczyna się od `OK` albo `ALARM`; pozostałe polecenia zwracają po wierszu na wpis, grupę albo anomalię.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| czy dziennik nie został zmieniony, skrócony ani przepisany | `SessionAudit` (`verify`, `anchor`) |
| które wywołania odrzucono, przez którą warstwę i z jakim kodem | `SessionAudit` (`denials`) |
| luka numeracji, seria odmów, zadanie bez zakończenia, wynik niedoręczony | `SessionAudit` (`anomalies`) |
| surowe wpisy jednego zadania, narzędzia albo rodzaju zdarzenia | `SessionAudit` (`extract`, `export`) |
| zwięzły dziennik wywołań z czasem i liczbą znaków | `Report` (`activity`) |
| czy planowane wywołanie zostanie dopuszczone, zanim zostanie zlecone | `SessionPolicy` |
| wyjście i stan jednego zadania w tle | `Work` |
| stan chwili bieżącej | `Status` |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `verify`). Żaden parametr nie jest wymagany.

| Polecenie | Działanie | Parametry własne |
|---|---|---|
| `verify` | kontrola łańcucha skrótów i kotwicy z liczbą odmów i anomalii | `anchor_hash` |
| `extract` | wyciąg wpisów według filtru | `event`, `seq_from`, `seq_to`, `order`, `limit` |
| `denials` | odmowy pogrupowane według narzędzia, rodzaju i kodu | `limit` |
| `anomalies` | anomalie dziennika od najpoważniejszych | `severity`, `limit` |
| `stats` | liczniki zdarzeń i narzędzi oraz zadania zakończone | `limit` |
| `anchor` | zapis kotwicy końca dziennika po pozytywnej kontroli | — |
| `export` | zapis wyciągu do pliku JSONL w katalogu sesji | `event`, `seq_from`, `seq_to` |

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | string | nie | Jedno z poleceń tabeli wyżej. Domyślnie `verify`. |
| `since` | string | nie | Początek okresu: czas ISO 8601 albo minuty wstecz z przyrostkiem `m` (`60m`); 1–40 znaków. Domyślnie początek sesji. |
| `until` | string | nie | Koniec okresu w tej samej postaci. Domyślnie chwila bieżąca. |
| `tool` | string | nie | Zawęża wpisy do jednego narzędzia; 1–64 znaków. Domyślnie wszystkie. |
| `work_id` | string | nie | Zawęża wpisy do jednego zadania w tle (`work-N`). Domyślnie wszystkie. |
| `format` | `text`, `json` | nie | `json` zwraca dane strukturalne. Domyślnie `text`. |
| `anchor_hash` | string | nie | Dla `verify`: skrót końca dziennika przechowany poza sesją, 16–64 znaków szesnastkowych (z wyniku `anchor`). Brak wpisu o tym skrócie daje `ALARM`. Domyślnie brak. |
| `event` | array<string> | nie | Nazwy zdarzeń do wyciągu, 1–20 pozycji, na przykład `accept`, `finish`, `reject`, `path`, `stop`, `timer`. Domyślnie wszystkie. |
| `seq_from` | integer | nie | Najmniejszy numer wpisu, od 1. Domyślnie pierwszy wpis. |
| `seq_to` | integer | nie | Największy numer wpisu, od 1. Domyślnie ostatni wpis. |
| `order` | `newest`, `oldest` | nie | Kolejność wpisów w `extract`. Domyślnie `newest`. |
| `limit` | integer | nie | Największa liczba wierszy, 1–500. Domyślnie 20, dla `extract` 12. |
| `severity` | `high`, `medium`, `low` | nie | Najniższa waga anomalii w wyniku. Domyślnie `low` (wszystkie). |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Przyczyny zerwania łańcucha podawane przez `verify`: `wiersz nieczytelny`, `skrót poprzednika niezgodny` (wpis usunięty, wstawiony albo przestawiony), `treść wpisu zmieniona po zapisie`. Kontrola nie zatrzymuje się na pierwszym zerwaniu.

Odmową jest: odrzucenie wywołania przez Code CLI (kod błędu), rozstrzygnięcie `deny` strażnicy ścieżek, każde zdarzenie z rozstrzygnięciem `deny` oraz zdarzenie alarmu.

| Anomalia | Waga | Znaczenie |
|---|---|---|
| `chain_break`, `anchor_mismatch` | wysoka | naruszona integralność dziennika |
| `sequence_gap`, `foreign_session`, `orphan_finish` | wysoka | luka numeracji, wpis innej sesji, zakończenie bez przyjęcia |
| `denial_burst` | wysoka | co najmniej 5 odmów jednego narzędzia w 60 s |
| `repeated_rejection` | wysoka | to samo odrzucone wywołanie ponowione 3 razy |
| `time_regression`, `unfinished_work`, `lost_work`, `delivery_failed` | średnia | cofnięcie czasu, zadanie bez zakończenia, zadanie utracone, wynik niedoręczony |
| `limits_changed` | niska | zmiana limitów rdzenia (zdarzenie `configure`) |

Progi serii odmów i powtórzeń ustawia Operator zmiennymi `DANACO_CODE_CLI_TOOLS_SESSION_AUDIT_BURST_COUNT` (domyślnie 5, najmniej 2), `DANACO_CODE_CLI_TOOLS_SESSION_AUDIT_BURST_WINDOW_S` (domyślnie 60) i `DANACO_CODE_CLI_TOOLS_SESSION_AUDIT_REPEAT_COUNT` (domyślnie 3, najmniej 2). Filtry `since`, `until`, `tool` i `work_id` zawężają wpisy wszystkich poleceń; `verify` i `anchor` zawsze kontrolują cały dziennik.

## Przykłady

Wyniki pochodzą z sesji po zapisie pliku (`Write`), jego odczycie, odczycie odrzuconym przez strażnicę ścieżek (`work-3`) i jednym poleceniu `Bash`.

Kontrola dziennika bez kotwicy:

```json
{}
```

```text
OK łańcuch skrótów spójny: 18 wpisów, seq 1–18, 2026-11-20T01:20:24Z – 2026-11-20T01:20:24Z
kotwica: brak (polecenie anchor zapisuje stan końca dziennika i pozwala wykryć jego skrócenie)
odmowy 1, anomalie 0 (wysokie 0); szczegóły: polecenia denials i anomalies
```

Zapis kotwicy:

```json
{ "action": "anchor" }
```

```text
kotwica zapisana: 20 wpisów, seq 20, skrót <skrót-1>
$DANACO_SESSION/native/session/audit-anchor.json
```

Odmowy sesji:

```json
{ "action": "denials" }
```

```text
odmów 1 w 1 grupach
1× Read path denied:read (ostatnia seq 12, 2026-11-20T01:20:24Z)
```

Wyciąg decyzji strażnicy ścieżek od najstarszej:

```json
{ "action": "extract", "event": ["reject", "path"], "order": "oldest" }
```

```text
3 01:20:24 path Write work-1 op=write decision=allow path_hash=75c8a59fb2c6
5 01:20:24 path Write work-1 op=read decision=allow path_hash=75c8a59fb2c6
9 01:20:24 path Read work-2 op=read decision=allow path_hash=75c8a59fb2c6
12 01:20:24 path Read work-3 op=read decision=deny path_hash=7847049557f5
```

Kontrola ze skrótem przechowanym poza sesją, którego dziennik nie zawiera:

```json
{ "anchor_hash": "<skrót-2>" }
```

```text
ALARM dziennik niezgodny ze skrótem zewnętrznym: 27 wpisów, seq 1–27, 2026-11-20T01:20:24Z – 2026-11-20T01:20:24Z
kotwica: zgodna (20 wpisów, 2026-11-20T01:20:24Z)
skrót zewnętrzny: NIEZGODNY — brak wpisu o skrócie <skrót-2> (dziennik przepisany albo skrócony)
odmowy 1, anomalie 0 (wysokie 0); szczegóły: polecenia denials i anomalies
```

Liczniki i zapis wyciągu jednego narzędzia do pliku:

```json
{ "action": "stats" }
```

```text
wpisów 30
zdarzenia: accept 10, finish 9, definition 4, path 4, safety_commit 1, audit_anchor 1, audit_alarm 1
narzędzia: SessionAudit 14, Read 7, Write 6, Bash 3
zakończone 9, w tym nieudane 1; najdłuższe work-4 Bash 12 ms
```

```json
{ "action": "export", "tool": "Bash" }
```

```text
$DANACO_SESSION/native/session/audit-work-11.jsonl
wpisów 3
```

Trzy najnowsze wpisy:

```json
{ "action": "extract", "limit": 3 }
```

```text
37 01:20:24 accept SessionAudit work-13 command=extract input=<skrót-3>
36 01:20:24 finish SessionAudit work-12 state=done ms=1 chars=13
35 01:20:24 accept SessionAudit work-12 command=anomalies input=<skrót-4>
+34 dalszych (parametr limit albo polecenie export)
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`.
- Do kontekstu trafia najwyżej 1000 znaków (zmiana parametrem `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`. Dwanaście domyślnych wierszy `extract` mieści się w limicie; nadmiar podaje wiersz `+N dalszych`.
- Narzędzie nie zmienia dziennika. Zapisuje wyłącznie w `$DANACO_SESSION/native/session/`: plik kotwicy `audit-anchor.json` (`anchor`) i wyciąg `audit-work-N.jsonl` (`export`). Nie ma podglądu ani cofania.
- Kotwica przechowuje liczbę wpisów i skrót ostatniego wpisu; dzięki niej `verify` wykrywa skrócenie i przepisanie końca dziennika, których sam łańcuch nie ujawnia. Kotwica leży w katalogu sesji, więc ochronę trwałą daje dopiero skrót z wyniku `anchor` przechowany poza sesją i podany w `anchor_hash`.
- Wynik niezgodny zaczyna się od `ALARM`, a zdarzenie `audit_alarm` trafia do dziennika. Alarm zgłasza się Operatorowi; agent nie naprawia dziennika.
- Wpis wyciągu zawiera skróty wejścia i ścieżek (`input=…`, `path_hash=…`), nie ich treść.

## Pułapki i typowe błędy

- `ERR audit_broken: Dziennik audytu nie przeszedł kontroli integralności; kotwica nie została zapisana.` — `anchor` na dzienniku z zerwanym łańcuchem; szczegóły zwraca `verify`.
- `ERR audit_empty: Dziennik audytu jest pusty.` — `anchor` przed pierwszym wpisem.
- `ERR invalid_argument: Parametr since nie jest czasem ISO 8601 ani liczbą minut z przyrostkiem m.` — poprawne postaci: `2026-11-19T10:00:00Z`, `60m`.
- `ERR invalid_argument: anchor_hash: niezgodne ze wzorcem ^[0-9a-fA-F]{16,64}$` — wartość krótsza niż 16 znaków albo ze znakami spoza zapisu szesnastkowego; odrzucenie w potwierdzeniu.
- Nagłówek `ALARM dziennik niezgodny ze skrótem zewnętrznym` oznacza, że dziennik nie zawiera wpisu o skrócie z `anchor_hash`, choć kotwica w sesji może być zgodna; `ALARM dziennik niezgodny z kotwicą` dotyczy kotwicy zapisanej w sesji.
- Filtr bez trafień nie jest błędem: `brak wpisów spełniających filtr`, `brak anomalii`. Zakres z `seq_from` większym niż `seq_to` też daje pusty wynik.
- Każde wywołanie narzędzia dopisuje własne wpisy, więc liczba wpisów rośnie między kolejnymi kontrolami; kotwica obejmuje stan z chwili zapisu. Wpis `audit_alarm` po wyniku `ALARM` liczy się w kolejnych wynikach jako odmowa rodzaju `alarm`.
- `ERR invalid_argument: limit: nieznane pole` — parametr spoza polecenia jest odrzucany w potwierdzeniu, na przykład `limit` w `export` albo `severity` w `extract`; plik `export` zawiera wszystkie wpisy spełniające filtr.

## Narzędzia powiązane

- `Report` — polecenie `activity` ze zwięzłym dziennikiem wywołań; `SessionAudit` podaje surowe wpisy, odmowy i kontrolę integralności.
- `SessionPolicy` — przewidzenie decyzji przed wywołaniem; `SessionAudit` pokazuje odmowy, które już zaszły.
- `SessionCost` — koszt sesji z tych samych pomiarów wywołań.
- `Status` — pozycje wymagające uwagi w chwili bieżącej.
- `Work` — wyjście zadania `work-N` wskazanego we wpisie dziennika.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
