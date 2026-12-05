---
name: cron-create
description: "Tworzy zadanie terminowe sesji: polecenie bash albo przypomnienie uruchamiane według wyrażenia cron, co stały interwał albo jednorazowo o wskazanej porze; wynik każdego uruchomienia przychodzi zdarzeniem. Uruchamia też istniejące zadanie od razu. Używaj, gdy pada „sprawdzaj co 10 minut”, „przypomnij mi za godzinę”, „uruchamiaj testy co noc”, „zrób to o 8:30 w dni robocze”, „odpal to zadanie teraz”, oraz zamiast `sleep`, pętli odpytującej i `crontab -e`."
license: "Plik LICENSE pluginu cron"
metadata:
  tool: CronCreate
  plugin: cron
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/cron/tools/CronCreate/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# CronCreate — zadanie terminowe: polecenie albo przypomnienie

## Do czego służy

`CronCreate` zapisuje w harmonogramie sesji zadanie z jednym harmonogramem (wyrażenie cron z pięcioma polami w czasie lokalnym serwera, interwał albo jednorazowy termin) i dokładnie jedną akcją: polecenie bash (`command`) albo przypomnienie (`message`). Wynik to wiersz `cron-3 every 10m następne 14:40`. O terminie zadanie wykonuje się samo, a jego wynik przychodzi zdarzeniem: wiersz stanu `cron-3 #12 OK 4 ms` z wyjściem polecenia albo treść przypomnienia `cron-3: treść`. Zadanie nie uruchamia agentów.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| polecenie powtarzane co interwał albo według wyrażenia cron | `CronCreate` z `schedule` i `command` |
| jednorazowa czynność albo przypomnienie o wskazanej porze | `CronCreate` z `at` |
| natychmiastowe uruchomienie istniejącego zadania | `CronCreate` z `action: "run"` |
| wykaz zadań, następne terminy, historia uruchomień | `CronList` |
| wstrzymanie, wznowienie albo usunięcie zadania | `CronDelete` |
| polecenie wykonywane teraz, jeden raz | `Bash` |
| śledzenie wyjścia działającego polecenia | `Monitor` |
| praca agenta w tle | `AgentStart` (zadanie terminowe nie uruchamia agentów) |
| pozycja planu pracy | `TaskCreate` |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `create`).

### `create`

tworzy zadanie i zwraca wiersz: identyfikator, harmonogram, następny termin

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet (identyfikator i stan), normal albo verbose (z akcją i limitami). Domyślnie normal. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia w postaci pole=wartość. Domyślnie wiersz zwięzły. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `schedule` | string | nie | Wyrażenie cron z pięcioma polami (minuta godzina dzień miesiąc dzień_tygodnia) albo interwał (every 10m, 30s, 2h, 1d); wyklucza at. Domyślnie brak. |
| `at` | string | nie | Jednorazowe uruchomienie: czas względny (10m, 2h, 1d) albo data ISO 8601; wyklucza schedule. Domyślnie brak. |
| `command` | string | nie | Polecenie bash uruchamiane w terminie; wyklucza message. Domyślnie brak. |
| `message` | string | nie | Przypomnienie doręczane do kontekstu w terminie i dopisywane do inbox.jsonl sesji; wyklucza command. Domyślnie brak. |
| `confirm_command` | boolean | nie | Jawna zgoda na polecenie wykonywane cyklicznie bez ponownego pytania o zgodę (wymagana z command). Domyślnie false. |
| `timeout_s` | integer | nie | Limit czasu jednego uruchomienia polecenia w sekundach. Domyślnie 900. |
| `cwd` | string | nie | Katalog roboczy polecenia. Domyślnie katalog roboczy sesji. |
| `max_runs` | integer | nie | Liczba uruchomień terminowych, po której zadanie się kończy. Domyślnie bez limitu. |
| `expires` | string | nie | Wygaśnięcie: czas względny (2h, 1d) albo data ISO 8601. Domyślnie bez wygaśnięcia. |
| `name` | string | nie | Krótka nazwa zadania w wykazie. Domyślnie brak. |
| `deliver` | `always`, `error`, `change`, `none` | nie | Które uruchomienia terminowe są doręczane do kontekstu: always (każde), error (tylko nieudane), change (tylko gdy wynik różni się od poprzedniego), none (żadne; stan pokazuje CronList). Przypomnienie wycisza wyłącznie none. Domyślnie always. |
| `run_max_chars` | integer | nie | Limit znaków wyniku każdego uruchomienia terminowego w kontekście. Domyślnie limit wspólny (1000). |
| `overlap` | `skip`, `queue` | nie | Termin w czasie trwania poprzedniego uruchomienia: skip (pominięcie) albo queue (jedno uruchomienie zaraz po zakończeniu). Domyślnie skip. |
| `run_now` | boolean | nie | Zleca dodatkowe uruchomienie zaraz po utworzeniu, poza terminami i limitem max_runs; jego wynik jest doręczany osobno. Domyślnie false. |

### `run`

uruchamia istniejące zadanie od razu, poza terminami i limitem max_runs; wynik jest doręczany zawsze

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet (identyfikator i stan), normal albo verbose (z akcją i limitami). Domyślnie normal. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia w postaci pole=wartość. Domyślnie wiersz zwięzły. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `id` | string | tak | Identyfikator zadania (cron-N). Domyślnie brak (wymagany). |

### `tick`

termin zadania zgłaszany przez zegar harmonogramu; poza terminem niczego nie uruchamia (do uruchomienia ręcznego służy run)

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku: quiet (identyfikator i stan), normal albo verbose (z akcją i limitami). Domyślnie normal. |
| `fields` | array<string> | nie | Nazwy pól wyniku do zwrócenia w postaci pole=wartość. Domyślnie wiersz zwięzły. |
| `format` | `text`, `json` | nie | Postać wyniku: text albo json. Domyślnie text. |
| `id` | string | tak | Identyfikator zadania (cron-N). Domyślnie brak (wymagany). |

Znaczenie wartości i zależności:

- `create` wymaga dokładnie jednego z `schedule` i `at` oraz dokładnie jednego z `command` i `message`.
- `schedule`: wyrażenie cron `minuta godzina dzień miesiąc dzień_tygodnia` (listy, zakresy, kroki, nazwy `jan`–`dec`, `sun`–`sat`) albo interwał `every 10m`, `co 10m`, `30s`, `2h`, `1d` (zapisywany jako `every …`). Najkrótszy interwał to 30 s (`DANACO_CODE_CLI_TOOLS_CRON_MIN_INTERVAL_S`), najdłuższy 366 dni.
- `at`: czas względny (`10m`, `+30m`, `2h`, `1d`) albo data ISO 8601 w przyszłości (sama data `RRRR-MM-DD` oznacza północ czasu lokalnego); zadanie wykonuje się raz.
- `command` wymaga `confirm_command: true`: to jawna zgoda na wykonywanie polecenia w kolejnych terminach bez ponownego pytania (ponowne pytanie przed każdym uruchomieniem terminowym włącza Operator zmienną `DANACO_CODE_CLI_TOOLS_CRON_CONSENT_EACH_RUN=1`). Polecenie przechodzi strażnicę terminala przy tworzeniu i przed każdym uruchomieniem.
- `deliver`: `always` (każde uruchomienie terminowe), `error` (tylko nieudane: `EXIT`, `TIMEOUT`, `STOP`, `odrzucone`), `change` (tylko gdy stan, kod wyjścia albo wyjście różni się od poprzedniego), `none` (żadne). Przypomnienie wycisza wyłącznie `none`; pozostaje wtedy wpis w `inbox.jsonl` sesji.
- `overlap`: termin w czasie trwania poprzedniego uruchomienia jest pomijany (`skip`) albo wykonywany raz zaraz po jego zakończeniu (`queue`).
- `max_runs` liczy uruchomienia terminowe; po ich wyczerpaniu zadanie ma stan `completed`. `expires` daje stan `expired`. Uruchomienia ręczne (`run`, `run_now`) nie zużywają `max_runs`.
- `timeout_s`: domyślnie 900 (`DANACO_CODE_CLI_TOOLS_CRON_TIMEOUT_S`), górna granica Operatora 86400 (`DANACO_CODE_CLI_TOOLS_CRON_MAX_RUNTIME_S`). `cwd` musi istnieć i jest brany pod uwagę tylko z `command`.
- `run` wymaga `id` i uruchamia zadanie od razu; jego wynik jest doręczany zawsze, niezależnie od `deliver`.
- `tick` zgłasza zegar harmonogramu o terminie zadania; poza terminem niczego nie uruchamia i kończy się bez zdarzenia. Agent go nie wywołuje: do uruchomienia ręcznego służy `run`.
- Limity: 50 zadań aktywnych i wstrzymanych (`DANACO_CODE_CLI_TOOLS_CRON_MAX_ACTIVE`); termin spóźniony o ponad 120 s (`DANACO_CODE_CLI_TOOLS_CRON_MISFIRE_S`) nie jest nadrabiany.
- `fields` przyjmuje nazwy pól danych zadania: `id`, `name`, `state`, `schedule`, `at`, `action`, `command`, `message`, `next_run`, `last_run`, `last_exit`, `run_count`, `skipped`, `max_runs`, `expires`, `deliver`, `overlap`, `run_max_chars`, `timeout_s`, `cwd`, `running`.

## Przykłady

Jednorazowe przypomnienie za 45 minut:

```json
{ "at": "45m", "message": "Sprawdzić wynik wdrożenia na środowisku testowym", "name": "wdrożenie" }
```

```text
cron-1 jednorazowo 01:54:13
```

Polecenie co 10 minut, doręczane tylko przy zmianie wyniku:

```json
{ "schedule": "every 10m", "command": "ls /var/log | wc -l", "confirm_command": true, "deliver": "change", "name": "zmiany" }
```

```text
cron-2 every 10m następne 01:19:13
```

Wyrażenie cron z limitem uruchomień, wygaśnięciem i uruchomieniem od razu:

```json
{ "schedule": "30 8 * * mon-fri", "command": "df -h / | tail -1", "confirm_command": true, "max_runs": 5, "expires": "7d", "timeout_s": 60, "run_now": true, "verbosity": "verbose" }
```

```text
cron-3 active 30 8 * * mon-fri następne 08:30
  polecenie: df -h / | tail -1 (max 5×, wygasa RRRR-MM-DD 01:09:15, limit 60 s), uruchomienie ręczne zlecone
```

Wynik uruchomienia ręcznego przychodzi osobnym zdarzeniem:

```text
cron-3 ręcznie OK 3 ms
/dev/md3         30G   15G   14G  53% /
```

Uruchomienie ręczne przypomnienia:

```json
{ "action": "run", "id": "cron-1" }
```

```text
cron-1: Sprawdzić wynik wdrożenia na środowisku testowym
```

Polecenie cykliczne usuwające pliki:

```json
{ "schedule": "every 1h", "command": "rm -rf /work/projekt/build", "confirm_command": true }
```

```text
cron-2 every 1h następne 15:00
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Każde uruchomienie terminowe jest osobnym zadaniem `work-N` z własnym zdarzeniem; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków (`max_chars`; dla uruchomień terminowych `run_max_chars`); pełny wynik każdego uruchomienia, także wyciszonego, leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Polecenie czekające jest odrzucane (`waiting_command`).
- Utworzenie zadania z `command` pyta o zgodę Code CLI. Strażnica sprawdza polecenie ponownie przed każdym uruchomieniem; niezgodne daje uruchomienie `odrzucone` bez wykonania.
- Terminy przeżywają wznowienie sesji. Zadanie zatrzymuje `CronDelete` (wstrzymanie albo usunięcie do kosza sesji, cofane przez `Undo`).

## Pułapki i typowe błędy

- `ERR confirmation_required: Polecenie wykonywane cyklicznie wymaga confirm_command=true.` — dodaj `confirm_command: true`.
- `ERR command_rejected` — strażnica terminala odrzuciła polecenie (na przykład polecenie czekające); zadanie nie powstaje.
- `ERR invalid_argument: fields: nieznane pola …` przy `create` — nazwa pola spoza wykazu; zadanie nie zostało zapisane, więc popraw `fields` i ponów wywołanie.
- `ERR invalid_argument: Wymagane jest dokładnie jedno z pól schedule i at.` — także gdy podano oba; to samo dla `command` i `message`.
- `ERR invalid_schedule: Najkrótszy interwał to 30 s.`; `Wartość 61 poza zakresem 0–59.`; `Parametr at wskazuje chwilę, która już minęła.`; opis słowny (`co godzinę`) nie jest harmonogramem: użyj `0 * * * *` albo `every 1h`.
- `ERR waiting_command` — `sleep` w poleceniu; odstęp wyznacza harmonogram, nie polecenie.
- `ERR not_found: Brak zadania cron-99. Wykaz zadań zwraca CronList.`
- `ERR busy` — `run` w czasie trwania innego uruchomienia tego zadania; wynik przyjdzie sam.
- `ERR limit_reached` — osiągnięto 50 zadań; usuń zbędne przez `CronDelete`.
- Wyrażenie cron jest liczone w czasie lokalnym serwera, nie w UTC.
- Potok zwraca kod ostatniego członu: `git status | wc -l` daje `OK` także przy błędzie `git`.
- Zadanie cykliczne działa do usunięcia: ustaw `max_runs` albo `expires`, gdy potrzeba jest czasowa.

## Narzędzia powiązane

- `CronList` — wykaz zadań, następne terminy i historia uruchomień z identyfikatorami `work-N`.
- `CronDelete` — wstrzymanie, wznowienie i usunięcie zadań.
- `Bash` — polecenie wykonywane od razu; ta sama strażnica ocenia `command` zadania terminowego.
- `Work` — zapisany wynik uruchomienia `work-N`, także wyciszonego przez `deliver`.
- `Undo` — przywraca definicję zadania usuniętego przez `CronDelete`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
