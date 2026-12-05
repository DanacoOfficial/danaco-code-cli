---
name: vm-design-studio-stop
description: "Zatrzymanie sesji puli design-studio w dwóch krokach: plan z wykazem niepobranych plików, potem wykonanie z opcjonalnym pobraniem plików. Używaj, gdy pada „zatrzymaj sandbox”, „zwolnij gniazdo”, „zakończ sesję maszyny”, „posprzątaj po testach”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioStop
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmDesignStudioStop/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# VmDesignStudioStop — zatrzymanie sesji w dwóch krokach

## Do czego służy

`VmDesignStudioStop` kończy sesję puli `design-studio` w dwóch krokach. Wywołanie bez `plan_id` niczego nie zatrzymuje: zwraca wiersz `PLAN plan-N: zatrzymanie design-studio/<sesja> po <czas>`, wiersz `niepobrane pliki: K z N (rozmiar): …` z plikami `/praca` niepobranymi od ostatniego `VmDesignStudioGet` i wiersz `wykonanie: plan_id=plan-N …`. Wywołanie z `plan_id` opcjonalnie pobiera `get_paths` do `target_dir`, zatrzymuje maszynę i zwraca `zatrzymano design-studio/<sesja> po <czas>`. Maszyna i wszystkie jej dane znikają.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| podgląd zatrzymania z wykazem niepobranych plików | `VmDesignStudioStop` bez `plan_id` |
| zatrzymanie sesji po podglądzie | `VmDesignStudioStop` z `plan_id` |
| pobranie wyników i zatrzymanie jednym wywołaniem | `VmDesignStudioStop` z `plan_id`, `get_paths` i `target_dir` |
| pobranie wyników bez zatrzymania | `VmDesignStudioGet` |
| sprawdzenie, czy sesja jeszcze działa | `VmDesignStudioStatus` |
| cofnięcie nadpisania pliku przez pobranie | `Undo` |

## Polecenia i parametry

Narzędzie nie ma poleceń; krok wyznacza obecność `plan_id`.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Profil sandboxa, którego dotyczy wywołanie; przy kilku sandboxach otwartych w tej samej sesji wskazuje właściwy. Domyślnie brak. |
| `plan_id` | string | nie | Identyfikator planu z podglądu w zapisie `plan-N`; jego podanie wykonuje zatrzymanie. Plan jest jednorazowy i dotyczy sesji, dla której powstał. Domyślnie brak: podgląd. |
| `get_paths` | array<string> | nie | Ścieżki w maszynie pobierane przed zatrzymaniem, do 100 pozycji, każda do 300 znaków, gwiazdka dozwolona; wymaga `plan_id` i `target_dir`. Domyślnie brak. |
| `target_dir` | string | nie | Katalog docelowy na serwerze dla `get_paths`. Domyślnie brak. |
| `idle_stop` | boolean | nie | Zatrzymanie po bezczynności zlecane przez zegar sesji uruchomionej z `ttl_min`: zatrzymuje wyłącznie po upływie limitu, wcześniej podaje pozostały czas; wyklucza `plan_id` i `get_paths`. Agent nie używa go do zwykłego zatrzymania. Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Forma `local`: kontener sesji jest usuwany, a pliki sesji (w tym `/praca`) trafiają do kosza katalogu stanu formy lokalnej, który opróżnia kontener porządkowy obrazu studia. Rendery zlecone z sesji działają dalej.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `design-studio`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmDesignStudioInfo` w `$DANACO_SESSION/native/vm/guides/design-studio.md`.

### Forma lokalna (`local`)

- Plan liczy skróty plików katalogu pracy w maszynie (`sha256sum`, 120 s na 100 plików) przez tę samą formę co zatrzymanie.
- Zatrzymanie: usunięcie kontenera sandboxa i przeniesienie katalogu sesji do kosza stosu, który opróżnia kontener porządkowy obrazu studia; projekt na hoście zostaje bez zmian.
- Wpis rejestru sesji znika, gdy forma zatrzymania jest formą wpisu; zatrzymanie w drugiej formie nie usuwa stanu sesji tamtej formy. Limit operacji 120 s.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"koniec","wymus":false,"gniazdo":0}` w strefie sandboxa; chmura usuwa maszynę i zwalnia gniazdo. Plan i pobranie `get_paths` przed zatrzymaniem idą tą samą chmurą.
- Żądanie zmienia maszynę, więc nie jest ponawiane; brak połączenia daje kod 69 i treść `chmura <środowisko> nieosiągalna (<adres>): <powód>`. Odmowa chmury (ramka `koniec` z `ok: false`) daje kod 1 (`DANACO_CODE_CLI_VM_CLOUD_FAILURE_CODE`) z treścią pola `blad`.
- Adres chmury `design-studio`: `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Podgląd z wykazem plików `/praca`, których jeszcze nie pobrano (odpowiedź klienta z testów programu):

```json
{"profile": "web"}
```

```text
PLAN plan-1: zatrzymanie design-studio/abcd1234 po 59 ms — maszyna i wszystkie jej dane znikają
niepobrane pliki: 2 z 4 (20.0 KB): index.html 10 B; wynik/final.pdf 20.0 KB
wykonanie: plan_id=plan-1 z get_paths i target_dir, aby pobrać pliki przed zatrzymaniem
```

Wykonanie planu z pobraniem brakującego pliku:

```json
{"plan_id": "plan-1", "profile": "web", "get_paths": ["wynik/final.pdf"], "target_dir": "/work/projekt/wyniki"}
```

```text
zatrzymano design-studio/abcd1234 po 60 ms
pobrano 1 plików (20.0 KB) do /work/projekt/wyniki
```

Plan po zmianie plików w `/praca`:

```json
{"plan_id": "plan-2", "profile": "web"}
```

```text
ERR plan_stale: Plan plan-2 jest nieaktualny: pliki maszyny zmieniły się po podglądzie. Wykonaj podgląd ponownie.
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "profile": "web" }
```

```text
PLAN plan-1: zatrzymanie design-studio/abcd1234 po 59 ms — maszyna i wszystkie jej dane znikają
niepobrane pliki: 2 z 4 (20.0 KB): index.html 10 B; wynik/final.pdf 20.0 KB
wykonanie: plan_id=plan-1 z get_paths i target_dir, aby pobrać pliki przed zatrzymaniem
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "profile": "web" }
```

```text
forma local niedostępna dla puli design-studio (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
forma cloud dostępna: wywołaj VmDesignStudioStop ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Dwa kroki: podgląd bez `plan_id` niczego nie zmienia, wykonanie wymaga `plan_id` z podglądu. Zatrzymania nie da się cofnąć: `Undo` i kosz sesji nie obejmują danych maszyny.
- Plan wymienia do 12 niepobranych plików `/praca` (wykaz obejmuje do 5000 plików); przed wykonaniem wykaz jest porównywany z podglądem i zmiana unieważnia plan.
- Pliki z `get_paths` trafiają do `target_dir` tak jak w `VmDesignStudioGet`: plik o innej treści jest nadpisywany z migawką, którą cofa `Undo`.
- Błąd pobrania wstrzymuje zatrzymanie: wynik kończy wiersz `maszyna NIE została zatrzymana`.

## Pułapki i typowe błędy

- `ERR invalid_argument: Pole get_paths działa razem z plan_id.` — najpierw podgląd bez `plan_id`.
- `ERR plan_stale: Plan plan-N jest nieaktualny: pliki maszyny zmieniły się po podglądzie.` — wykonaj podgląd ponownie.
- `ERR plan_used: Plan plan-N został już wykonany.` — plan jest jednorazowy. Błąd pobrania `get_paths` albo brak `target_dir` (`ERR invalid_argument: Pole get_paths wymaga pola target_dir.`) nie zużywa planu: popraw wywołanie i powtórz je z tym samym `plan_id`.
- `ERR plan_mismatch: Plan plan-N dotyczy sesji design-studio/<sesja>.` — `vm_session` różni się od sesji z podglądu.
- `ERR plan_not_found: Brak planu plan-N. Wykonaj podgląd, aby otrzymać identyfikator planu.` — identyfikator spoza tej sesji Code CLI.
- Zgodność wykazu sprawdzana przed wykonaniem obejmuje ścieżkę, rozmiar i czas modyfikacji plików `/praca`: każdy zapis w `/praca` po podglądzie, także przez narzędzie główne na ekranie, daje `plan_stale`.
- `EXIT 1 …` z komunikatem klienta — maszyna nie została zatrzymana, a plan pozostaje ważny; sprawdź `VmDesignStudioStatus` i ponów z tym samym `plan_id`.
- Plik pobrany, a potem zmieniony jest wykazywany jako niepobrany, także bez zmiany rozmiaru (porównanie skrótu treści SHA-256 policzonego w maszynie); po zmianach pobierz go ponownie.
- `ERR invalid_argument: Pole idle_stop dotyczy wyłącznie sesji uruchomionej z ttl_min.` — do zwykłego zatrzymania nie podawaj `idle_stop`.
- Przy kilku sandboxach tej samej sesji podaj `profile` w obu krokach.

## Narzędzia powiązane

- `VmDesignStudioGet` — pobiera wyniki bez zatrzymania; `get_paths` robi to samo tuż przed zatrzymaniem.
- `VmDesignStudioStatus` — pokazuje, czy sesja działa i ile zostało do samoczynnego zatrzymania.
- `VmDesignStudioStart` — uruchamia nową sesję z czystego wzorca; `ttl_min` ustawia zatrzymanie po bezczynności.
- `Undo` — cofa nadpisanie plików w `target_dir` wykonane przy pobraniu `get_paths`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
