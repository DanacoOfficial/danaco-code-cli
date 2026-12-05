---
name: report
description: "Raport sesji składany bez udziału modelu z dziennika aktywności, zadań, operacji na plikach, dowodów i wpisów ręcznych: wykonane, problemy, decyzje, następne kroki, dowody, zmiany; do tego statystyki narzędzi i stronicowany dziennik zdarzeń. Używaj, gdy pada „zrób raport z sesji”, „podsumuj, co zostało zrobione”, „zapisz decyzję do raportu”, „co poszło nie tak”, „które wywołania się nie powiodły”, „wyeksportuj raport do html”, oraz na koniec zadania."
license: "Plik LICENSE pluginu session"
metadata:
  tool: Report
  plugin: session
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/session/tools/Report/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Report — raport sesji, statystyki narzędzi i dziennik zdarzeń

## Do czego służy

`Report` składa raport sesji w sześciu sekcjach (wykonane, problemy, decyzje, następne, dowody, zmiany) z dziennika aktywności, zadań, operacji na plikach, dowodów i wpisów dopisanych ręcznie. Pełna treść trafia do pliku w `$DANACO_SESSION/native/session/report/`, a wynik zawiera liczniki niepustych sekcji, ścieżkę pliku i najwyżej 5 ostatnich pozycji. Pozostałe polecenia dopisują wpisy, pokazują statystyki narzędzi, zdarzenia dziennika i ustawienia Operatora.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| raport z wykonanej pracy zapisany do pliku `md`, `html` albo `json` | `Report` (`render`, `export`) |
| zapis wykonanego kroku, problemu, decyzji albo następnego kroku | `Report` (`add` albo `items` w `render`) |
| czas, liczba wywołań i znaki na narzędzie; zdarzenia dziennika z filtrem stanu | `Report` (`stats`, `activity`) |
| stan chwili bieżącej: co trwa i co wymaga uwagi | `Status` |
| zmiana stanu zadania | `TaskUpdate` |
| zapis dowodu z werdyktem, do którego wpis odsyła polem `ref` | `EvidenceRecord` |
| integralność dziennika, odmowy i anomalie | `SessionAudit` |
| koszt sesji i limity | `SessionCost` |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `render`). Żaden parametr nie jest wymagany przez schemat.

| Polecenie | Działanie | Parametry własne |
|---|---|---|
| `render` | zapisuje `report.md` i zwraca streszczenie | `items`, `title`, `summary`, `unchanged_since` |
| `add` | dopisuje wpisy ręczne, tytuł i streszczenie; wymaga co najmniej jednego z nich | `items`, `title`, `summary` |
| `show` | zwraca wpisy ręczne z numerami | — |
| `stats` | liczniki zdarzeń oraz czas i znaki na narzędzie | — |
| `config` | zmienne Operatora `DANACO_TOOLS_SESSION_*` z wartościami obowiązującymi | — |
| `activity` | zdarzenia dziennika od najnowszego | `statuses`, `tools`, `limit`, `cursor` |
| `export` | zapisuje raport jako `report.md`, `report.html` albo `report.json` | `items`, `title`, `summary`, `export_format` |

Plik raportu nosi nazwę `report.<format>` dla `scope: "session"`, a `report-today.<format>` i `report-all.<format>` dla pozostałych zakresów. `scope: "today"` liczy od północy UTC; `today` i `all` czytają wszystkie katalogi sesji w katalogu nadrzędnym bieżącej sesji albo w katalogu ze zmiennej Operatora `DANACO_CODE_CLI_TOOLS_SESSION_SESSIONS_DIR`.

Parametry wspólne (`scope` i `since` przyjmują polecenia `render`, `show`, `stats`, `activity` i `export`; `add` i `config` je odrzucają):

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | string | nie | Jedno z poleceń tabeli wyżej. Domyślnie `render`. |
| `scope` | `session`, `today`, `all` | nie | Zakres danych: sesja bieżąca, sesje z dnia bieżącego albo wszystkie sesje z katalogu sesji. Domyślnie `session`. |
| `since` | string | nie | Dolna granica czasu UTC: `RRRR-MM-DD` albo `RRRR-MM-DDTGG:MM:SSZ`; do 40 znaków. Domyślnie bez granicy. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | `quiet`: sam wiersz liczników. `verbose`: ścieżka bezwzględna i pełna treść raportu (`render`), wszystkie narzędzia (`stats`), wykaz zmiennych (`config`). Domyślnie `normal`. |
| `format` | `text`, `json` | nie | `json` zwraca obiekt danych polecenia. Domyślnie `text`. |
| `fields` | array<string> | nie | Pola obiektu przy `format=json`, także ścieżki z kropką; najwyżej 20. Domyślnie wszystkie. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Parametry poleceń:

| Parametr | Typ | Polecenia | Opis i wartość domyślna |
|---|---|---|---|
| `items` | array<object> | `render`, `add`, `export` | Wpisy `{kind, text, ref}`: `kind` to `done`, `problem`, `decision` albo `next`; `text` wymagany; `ref` opcjonalny (identyfikator dowodu, zadania, operacji albo ścieżka). Wpis z `ref` równym identyfikatorowi dowodu dostaje w raporcie dopisek z werdyktem. Limity Operatora: 50 wpisów na wywołanie, `text` do 500 znaków, `ref` do 200 (zmienne `DANACO_CODE_CLI_TOOLS_SESSION_ITEMS_PER_CALL`, `ITEM_TEXT_MAX`, `ITEM_REF_MAX`). Wpis powtórzony jest pomijany; treść przypominająca sekret jest maskowana przed zapisem. Domyślnie brak. |
| `title` | string | `render`, `add`, `export` | Tytuł raportu zapisywany przed wykonaniem polecenia; dłuższy od limitu Operatora (domyślnie 120 znaków) jest odrzucany. Domyślnie bez zmiany. |
| `summary` | string | `render`, `add`, `export` | Streszczenie raportu; dłuższe od limitu Operatora (domyślnie 600 znaków) jest odrzucane. Domyślnie bez zmiany. |
| `unchanged_since` | string | `render` | Etag poprzedniego raportu, 6–64 znaków; zgodny daje `bez zmian etag=…` i wiersz pliku. Domyślnie brak. |
| `export_format` | `md`, `html`, `json` | `export` | Postać pliku. Domyślnie wartość Operatora (`md`). |
| `statuses` | array<string> | `activity` | Stany zdarzeń: `ok`, `error`, `denied`, `rejected`, `running`, `stopped`, `lost`, `unchanged`, `limit` (wynik ucięty), `exited` (kod wyjścia różny od zera); najwyżej 10. Domyślnie wszystkie. |
| `tools` | array<string> | `activity` | Nazwy narzędzi (`Read`, `Bash`); najwyżej 30. Domyślnie wszystkie. |
| `limit` | integer | `activity` | Liczba zdarzeń na stronie; schemat przyjmuje 1–5000, a wartość ponad limit Operatora (domyślnie 500) jest obniżana do limitu z dopiskiem `limit N obniżono do limitu Operatora M` w pierwszym wierszu. Domyślnie 50. |
| `cursor` | string | `activity` | Kursor starszej strony z pierwszego wiersza poprzedniego wyniku (`cursor=…`). Domyślnie brak. |

## Przykłady

Wyniki pochodzą z sesji po zapisie pliku narzędziem `Write` (`op-1`) i poleceniu `Bash` zakończonym kodem 3 (`work-2`).

Dopisanie wpisów i tytułu:

```json
{ "action": "add", "title": "Próba raportu", "items": [{ "kind": "done", "text": "Dodano test odczytu" }, { "kind": "problem", "text": "Polecenie kończy się kodem 3", "ref": "work-2" }] }
```

```text
dodano 2 (done 1, problem 1); razem 2
```

Raport z dopisaniem następnego kroku w tym samym wywołaniu:

```json
{ "items": [{ "kind": "next", "text": "Naprawić polecenie" }], "summary": "Sesja próbna." }
```

```text
raport: wykonane 2, problemy 2, następne 1, zmiany 1 | etag=78729cd7928e
plik: $DANACO_SESSION/native/session/report/report.md
[problemy] Bash error ×1
[następne] Naprawić polecenie
[wykonane] Wywołania narzędzi: Write ×1
[zmiany] op-1 Write: plików 1 +1 −0 — zapis plików: 1 [<katalog sesji>/…
[problemy] Polecenie kończy się kodem 3 [work-2]
```

Statystyki narzędzi:

```json
{ "action": "stats" }
```

```text
events=6 errors=1 exited=1 czas=0ms
narzędzia: Report 4× 5ms 625zn; Bash 1× 14ms 63zn błędy 1; Write 1× 8ms 122zn
wpisy: done 1, problem 1, next 1
```

Dziennik: trzy ostatnie zdarzenia oraz zadania zakończone kodem różnym od zera:

```json
{ "action": "activity", "limit": 3 }
```

```text
zdarzenia 3 z 7 | cursor=2026-11-20T01:17:53Z#16
01:17:53 Report.stats ok 1ms 146zn work-7
01:17:53 Report.show ok 0ms 157zn work-6
01:17:53 Report.render ok 3ms 390zn work-5
```

```json
{ "action": "activity", "statuses": ["exited"] }
```

```text
zdarzenia 1 z 1
01:17:53 Bash error 14ms 63zn work-2 exit=3
```

Eksport do pliku JSON:

```json
{ "action": "export", "export_format": "json" }
```

```text
raport: wykonane 2, problemy 2, następne 1, zmiany 1 | etag=78729cd7928e
plik: $DANACO_SESSION/native/session/report/report.json (891 zn.)
```

Wpisy ręczne z numerami:

```json
{ "action": "show" }
```

```text
wpisy 3: done 1, problem 1, next 1 | Próba raportu
1 [done] Dodano test odczytu
2 [problem] Polecenie kończy się kodem 3 [work-2]
3 [next] Naprawić polecenie
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Polecenia `show`, `stats`, `config` i `activity` startują poza kolejką zadań.
- Do kontekstu trafia najwyżej 1000 znaków (zmiana parametrem `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, a pełny raport wyłącznie w pliku raportu. Raportu nie przepisuje się do odpowiedzi.
- Zapis dotyczy tylko katalogu sesji: plików raportu i wpisów ręcznych. Narzędzie nie zmienia plików projektu, więc nie ma podglądu ani cofania. Kopia eksportu poza sesją powstaje wyłącznie w katalogu ustawionym przez Operatora i po zgodzie bramki uprawnień (wiersz `kopia: …`).
- Streszczenie pokazuje najpierw problemy i następne kroki; pozycja ma do 110 znaków. Raport bez pozycji daje `raport: pusty`.
- `stats` i `activity` pomijają własne, trwające wywołanie.
- Ścieżki mają zapis `$DANACO_SESSION/…`; postać bezwzględną dają `verbosity=verbose` oraz pola `report_file` i `export.path` przy `format=json`.

## Pułapki i typowe błędy

- `ERR invalid_argument: Polecenie add wymaga items, title albo summary.` — `add` bez treści; podaj co najmniej jedno z pól.
- `ERR invalid_argument: Pole since musi mieć postać RRRR-MM-DD albo RRRR-MM-DDTGG:MM:SSZ.` — `since` nie przyjmuje minut wstecz ani słów (`30m`, `wczoraj`).
- `ERR invalid_argument: Pole cursor nie pochodzi z wyniku polecenia activity.` — kursor przepisuje się dosłownie z wiersza `zdarzenia N z M | cursor=…`.
- `ERR invalid_argument: Jedno wywołanie przyjmuje najwyżej 50 wpisów.`, `Wpis wymaga kind (…) i text do 500 znaków.`, `Pole ref wpisu przyjmuje najwyżej 200 znaków.`, `Pole title przyjmuje najwyżej 120 znaków.`, `Pole summary przyjmuje najwyżej 600 znaków.` — limity Operatora są niższe niż granice schematu (500 wpisów, tytuł 2000, streszczenie 10000 znaków).
- `ERR disabled: Narzędzie Report jest wyłączone przez Operatora.` i `ERR permission_denied: Brak zgody na zapis raportu poza katalogiem sesji` — decyzje Operatora; agent ich nie znosi.
- Ten sam wpis podany drugi raz nie powstaje ponownie: wynik to `dodano 0, pominięto powtórzone 1; razem 2`.
- `ERR invalid_argument: unchanged_since: nieznane pole` — parametr spoza polecenia jest odrzucany w potwierdzeniu: `unchanged_since` działa tylko w `render`, `export_format` tylko w `export`. Etag raportu jest inny niż etag pulpitu `Status`.
- Do raportu nie wpisuje się treści poufnych: plik zostaje w katalogu sesji i bywa eksportowany.

## Narzędzia powiązane

- `Status` — stan chwili bieżącej z pozycjami wymagającymi uwagi; `Report` podsumowuje całą sesję.
- `TaskUpdate` — zmiana stanu zadania; raport czyta zadania, ale ich nie zmienia.
- `EvidenceRecord` — zapis dowodu, którego identyfikator podaje się w `ref` wpisu.
- `EvidenceVerify` — werdykt dowodu widoczny w sekcji „Dowody” raportu.
- `SessionAudit` — kontrola integralności dziennika i wyciąg wpisów; `activity` pokazuje te same zdarzenia w postaci zwięzłej.
- `SessionCost` — koszt według modelu, agenta i narzędzia; `stats` podaje czas i znaki bez kwot.
- `Undo` — cofnięcie operacji `op-N` wymienionej w sekcji „Zmiany”.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
