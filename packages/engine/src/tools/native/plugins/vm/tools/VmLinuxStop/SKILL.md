---
name: vm-linux-stop
description: "Zakończenie sesji maszyny Linux w dwóch krokach: plan z wykazem plików niepobranych z maszyny, a potem zatrzymanie z opcjonalnym pobraniem plików. Używaj, gdy pada „zatrzymaj maszynę Linux”, „zwolnij gniazdo”, „skończ sesję maszyny”, „zabierz wyniki i wyłącz maszynę”, oraz zawsze po zakończeniu pracy na maszynie."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmLinuxStop
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmLinuxStop/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# VmLinuxStop — zakończenie sesji maszyny Linux w dwóch krokach

## Do czego służy

`VmLinuxStop` kończy sesję maszyny `linux` i zwalnia gniazdo puli. Wywołanie bez `plan_id` niczego nie zatrzymuje: zwraca plan `PLAN plan-N` z liczbą i wykazem plików katalogu pracy `/users/danaco/praca` niepobranych od ostatniego `VmLinuxGet`. Wywołanie z `plan_id` sprawdza, czy pliki maszyny nie zmieniły się od podglądu, opcjonalnie pobiera `get_paths` do `target_dir` i zatrzymuje maszynę; wynik to `zatrzymano linux/<sesja> po <czas pracy>`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| podgląd: co zostało na maszynie i nie zostało pobrane | `VmLinuxStop` bez `plan_id` |
| zatrzymanie maszyny i zwolnienie gniazda | `VmLinuxStop` z `plan_id` |
| pobranie ostatnich plików i zatrzymanie jednym wywołaniem | `VmLinuxStop` z `plan_id`, `get_paths` i `target_dir` |
| pobranie plików bez zatrzymania maszyny | `VmLinuxGet` |
| sprawdzenie, czy sesja jeszcze działa | `VmLinuxStatus` |
| cofnięcie nadpisania pliku na serwerze po pobraniu | `Undo` |

## Polecenia i parametry

Narzędzie nie ma parametru wyboru polecenia; o kroku decyduje obecność `plan_id`.

| Krok | Wywołanie | Skutek |
|---|---|---|
| podgląd | bez `plan_id` | plan z identyfikatorem i wykazem niepobranych plików; maszyna działa dalej |
| wykonanie | z `plan_id` | kontrola aktualności planu, opcjonalne pobranie, zatrzymanie maszyny |

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: 1–100 znaków spośród liter, cyfr, `.`, `_`, `@`, `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI, więc wywołania bez tego pola trafiają do tej samej maszyny. |
| `plan_id` | string | nie | Identyfikator planu z podglądu w zapisie `plan-N`; jego podanie wykonuje zatrzymanie. Domyślnie brak: podgląd. |
| `get_paths` | array<string> | nie | Do 100 ścieżek względem katalogu pracy maszyny (gwiazdka dozwolona) pobieranych przed zatrzymaniem; wymaga `plan_id` i `target_dir`. Domyślnie brak. |
| `target_dir` | string | nie | Katalog docelowy na serwerze dla `get_paths`. Domyślnie brak. |
| `idle_stop` | boolean | nie | Zatrzymanie po bezczynności zlecane przez zegar sesji uruchomionej z `ttl_min`: zatrzymuje wyłącznie po upływie limitu, wcześniej podaje pozostały czas; wyklucza `plan_id` i `get_paths`. Nie służy do zatrzymania ręcznego. Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście (od 0); pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Plan wymienia najwyżej 12 niepobranych plików z rozmiarem; pełny wykaz ścieżek jest w danych wyniku (`unfetched`). Plik liczy się jako pobrany, gdy został pobrany w bieżącej sesji maszyny, ma ten sam rozmiar i ten sam skrót treści SHA-256 policzony w maszynie; plik, którego skrótu maszyna nie podała, jest wykazywany jako niepobrany.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `linux`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmLinuxInfo` w `$DANACO_SESSION/native/vm/guides/linux.md`.

### Forma lokalna (`local`)

- Plan liczy skróty plików katalogu pracy w maszynie (`sha256sum`, 120 s na 100 plików) przez tę samą formę co zatrzymanie.
- Zatrzymanie: `rm -f` kontenera i usunięcie katalogu sesji (warstwa dysku, `known_hosts`, konsola); pliki konta `root` usuwa jednorazowy kontener z `DANACO_CODE_CLI_VM_LOCAL_PURGE_COMMAND`. Wzorzec zostaje.
- Wpis rejestru sesji znika, gdy forma zatrzymania jest formą wpisu; zatrzymanie w drugiej formie nie usuwa stanu sesji tamtej formy. Limit operacji 120 s.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"koniec","wymus":false,"gniazdo":0}`; chmura usuwa maszynę i zwalnia gniazdo. Plan i pobranie `get_paths` przed zatrzymaniem idą tą samą chmurą.
- Żądanie zmienia maszynę, więc nie jest ponawiane; brak połączenia daje kod 69 i treść `chmura <środowisko> nieosiągalna (<adres>): <powód>`. Odmowa chmury (ramka `koniec` z `ok: false`) daje kod 1 (`DANACO_CODE_CLI_VM_CLOUD_FAILURE_CODE`) z treścią pola `blad`.
- Adres chmury `linux`: `DANACO_CODE_CLI_VM_CLOUD_LINUX_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_LINUX_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Pierwszy krok, podgląd:

```json
{}
```

```text
PLAN plan-2: zatrzymanie linux/abcd1234 po 2 min 5 s — maszyna i wszystkie jej dane znikają
niepobrane pliki: 2 z 4 (20.0 KB): logi/build.log 20.0 KB; nowy.txt 1 B
wykonanie: plan_id=plan-2 z get_paths i target_dir, aby pobrać pliki przed zatrzymaniem
```

Drugi krok, pobranie katalogu `logi` i zatrzymanie:

```json
{ "plan_id": "plan-2", "get_paths": ["logi"], "target_dir": "/projekty/app/wyniki" }
```

```text
zatrzymano linux/abcd1234 po 2 min 5 s
pobrano 1 plików (20.0 KB) do /projekty/app/wyniki
```

Plan po zmianie plików maszyny:

```json
{ "plan_id": "plan-1" }
```

```text
ERR plan_stale: Plan plan-1 jest nieaktualny: pliki maszyny zmieniły się po podglądzie. Wykonaj podgląd ponownie.
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud" }
```

```text
PLAN plan-2: zatrzymanie linux/abcd1234 po 2 min 5 s — maszyna i wszystkie jej dane znikają
niepobrane pliki: 2 z 4 (20.0 KB): logi/build.log 20.0 KB; nowy.txt 1 B
wykonanie: plan_id=plan-2 z get_paths i target_dir, aby pobrać pliki przed zatrzymaniem
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local" }
```

```text
forma local niedostępna dla puli linux (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
- wirtualizacja KVM niedostępna: brak urządzenia /dev/kvm
forma cloud dostępna: wywołaj VmLinuxStop ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca od razu, a wynik przychodzi zdarzeniem `result`; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Dwa kroki: podgląd bez `plan_id` niczego nie zmienia; zatrzymanie wymaga `plan_id` z podglądu. Plan jest jednorazowy, dotyczy jednej sesji i traci ważność po 15 min (`ERR plan_expired`).
- Zatrzymanie jest nieodwracalne: maszyna i jej dane znikają, a `Undo` ich nie przywraca. Cofnąć da się wyłącznie nadpisanie plików na serwerze wykonane przy pobraniu `get_paths` (operacja `op-N`).
- Błąd pobrania `get_paths` wstrzymuje zatrzymanie: wynik kończy wiersz `maszyna NIE została zatrzymana`.
- Forma `local`: zatrzymanie usuwa kontener i katalog sesji; wzorzec zostaje na hoście.

## Pułapki i typowe błędy

- `ERR plan_stale: Plan plan-N jest nieaktualny: pliki maszyny zmieniły się po podglądzie.` — wykonaj podgląd ponownie i użyj nowego `plan_id`.
- `ERR plan_used: Plan plan-N został już wykonany.` — plan jest jednorazowy. Błąd pobrania `get_paths` albo brak `target_dir` (`ERR invalid_argument: Pole get_paths wymaga pola target_dir.`) nie zużywa planu: popraw wywołanie i powtórz je z tym samym `plan_id`.
- `ERR plan_mismatch: Plan plan-N dotyczy sesji linux/…` — podaj to samo `vm_session` co w podglądzie.
- `ERR plan_not_found: Brak planu plan-N.` — identyfikator spoza tej sesji.
- `ERR invalid_argument: Pole get_paths działa razem z plan_id.` — najpierw podgląd.
- `ERR invalid_argument: Pole target_dir nie może być puste.` — `target_dir` z samych odstępów.
- `ERR plan_expired: Plan plan-N utracił ważność.` — wykonaj podgląd ponownie; nic nie pobrano.
- `ERR invalid_argument: Pole idle_stop dotyczy wyłącznie sesji uruchomionej z ttl_min.` — do zatrzymania ręcznego nie używaj `idle_stop`.
- `EXIT 1 …` z komunikatem klienta maszyn — zatrzymanie nieudane, na przykład sesja już nie istnieje; wiersz pobrania zostaje, a plan pozostaje ważny. Sprawdź `VmLinuxStatus` i ponów z tym samym `plan_id`.
- Wiersz `wykaz plików maszyny niedostępny; pobierz wyniki przed wykonaniem` oznacza, że plan nie chroni przed utratą plików.
- Plik zmieniony po pobraniu wraca do wykazu niepobranych, także bez zmiany rozmiaru. Zmiana czasu modyfikacji pliku po podglądzie unieważnia plan (`ERR plan_stale`).

## Narzędzia powiązane

- `VmLinuxGet` — pobiera pliki bez zatrzymywania maszyny; od jego ostatniego wyniku liczony jest wykaz niepobranych plików w planie.
- `VmLinuxStatus` — pokazuje, czy sesja jeszcze działa i czy gniazdo zostało zwolnione.
- `VmLinuxStart` — uruchamia nową sesję z czystego wzorca; dane zatrzymanej sesji nie wracają.
- `Undo` — cofa nadpisanie plików w `target_dir` wykonane przy pobraniu `get_paths`; nie przywraca maszyny.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
