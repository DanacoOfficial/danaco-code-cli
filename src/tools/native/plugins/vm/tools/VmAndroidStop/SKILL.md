---
name: vm-android-stop
description: "Zatrzymanie sesji puli android w dwóch krokach: plan, potem wykonanie z opcjonalnym pobraniem plików. Używaj, gdy pada „zatrzymaj emulator”, „zwolnij gniazdo”, „zakończ sesję maszyny”, „posprzątaj po testach”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmAndroidStop
  plugin: vm
  version: "1.1.0"
---

# VmAndroidStop — zatrzymanie sesji w dwóch krokach

## Do czego służy

`VmAndroidStop` kończy sesję puli `android` w dwóch krokach. Wywołanie bez `plan_id` niczego nie zatrzymuje: zwraca wiersz `PLAN plan-N: zatrzymanie android/<sesja> po <czas>`, wiersz o wykazie plików i wiersz `wykonanie: plan_id=plan-N`. Wywołanie z `plan_id` opcjonalnie pobiera `get_paths` do `target_dir`, zatrzymuje maszynę i zwraca `zatrzymano android/<sesja> po <czas>`. Maszyna i wszystkie jej dane znikają.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| podgląd zatrzymania | `VmAndroidStop` bez `plan_id` |
| zatrzymanie sesji po podglądzie | `VmAndroidStop` z `plan_id` |
| pobranie wyników i zatrzymanie jednym wywołaniem | `VmAndroidStop` z `plan_id`, `get_paths` i `target_dir` |
| pobranie wyników bez zatrzymania | `VmAndroidGet` |
| sprawdzenie, czy sesja jeszcze działa | `VmAndroidStatus` |
| cofnięcie nadpisania pliku przez pobranie z `replace` | `Undo` |

## Polecenia i parametry

Narzędzie nie ma poleceń; krok wyznacza obecność `plan_id`.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `plan_id` | string | nie | Identyfikator planu z podglądu w zapisie `plan-N`; jego podanie wykonuje zatrzymanie. Plan jest jednorazowy i dotyczy sesji, dla której powstał. Domyślnie brak: podgląd. |
| `get_paths` | array<string> | nie | Ścieżki w maszynie pobierane przed zatrzymaniem, do 100 pozycji, każda do 300 znaków, gwiazdka dozwolona; wymaga `plan_id` i `target_dir`. Domyślnie brak. |
| `target_dir` | string | nie | Katalog docelowy na serwerze dla `get_paths`. Domyślnie brak. |
| `replace` | boolean | nie | Pozwala nadpisać w `target_dir` pliki o innej treści; poprzednia treść trafia do migawki sesji. Domyślnie `false`. |
| `idle_stop` | boolean | nie | Zatrzymanie po bezczynności zlecane przez zegar sesji uruchomionej z `ttl_min`: zatrzymuje wyłącznie po upływie limitu, wcześniej podaje pozostały czas; wyklucza `plan_id` i `get_paths`. Agent nie używa go do zwykłego zatrzymania. Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

## Przykłady

Podgląd; pula `android` nie udostępnia wykazu plików (odpowiedź klienta z testów programu):

```json
{}
```

```text
PLAN plan-1: zatrzymanie android/abcd1234 po 2 min 5 s — maszyna i wszystkie jej dane znikają
wykaz plików maszyny niedostępny; pobierz wyniki przed wykonaniem
wykonanie: plan_id=plan-1
```

Wykonanie planu z pobraniem wyników:

```json
{"plan_id": "plan-1", "get_paths": ["/sdcard/Download/wynik"], "target_dir": "/srv/projekt/koniec"}
```

```text
zatrzymano android/abcd1234 po 2 min 5 s
pobrano 2 plików (24 B) do /srv/projekt/koniec
```

Ten sam plan po raz drugi:

```json
{"plan_id": "plan-1"}
```

```text
ERR plan_used: Plan plan-1 został już wykonany. Wykonaj podgląd ponownie.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Dwa kroki: podgląd bez `plan_id` niczego nie zmienia, wykonanie wymaga `plan_id` z podglądu. Zatrzymania nie da się cofnąć: `Undo` i kosz sesji nie obejmują danych maszyny.
- Pula `android` nie udostępnia wykazu plików: plan nie wymienia niepobranych plików i nie wykrywa zmian po podglądzie. Wyniki pobierz przed wykonaniem.
- Pliki z `get_paths` trafiają do `target_dir` tak jak w `VmAndroidGet`: plik o innej treści wstrzymuje zapis alarmem `!!! ALARM`, a `replace: true` nadpisuje z migawką, którą cofa `Undo`.
- Błąd pobrania wstrzymuje zatrzymanie: wynik kończy wiersz `maszyna NIE została zatrzymana`.

## Pułapki i typowe błędy

- `ERR invalid_argument: Pole get_paths działa razem z plan_id.` — najpierw podgląd bez `plan_id`.
- `ERR plan_stale: Plan plan-N jest nieaktualny: pliki maszyny zmieniły się po podglądzie.` — wykonaj podgląd ponownie. W puli `android` ten błąd nie występuje, bo wykazu nie ma.
- `ERR plan_used: Plan plan-N został już wykonany.` — plan jest jednorazowy. Błąd pobrania `get_paths` albo brak `target_dir` (`ERR invalid_argument: Pole get_paths wymaga pola target_dir.`) nie zużywa planu: popraw wywołanie i powtórz je z tym samym `plan_id`.
- `ERR plan_mismatch: Plan plan-N dotyczy sesji android/<sesja>.` — `vm_session` różni się od sesji z podglądu.
- `ERR plan_not_found: Brak planu plan-N. Wykonaj podgląd, aby otrzymać identyfikator planu.` — identyfikator spoza tej sesji Code CLI.
- Podgląd nie sprawdza, czy sesja istnieje: plan powstaje także dla nazwy `vm_session` bez działającej maszyny; nazwę sesji sprawdź wcześniej przez `VmAndroidStatus`.
- `EXIT 1 …` z komunikatem klienta — maszyna nie została zatrzymana, a plan pozostaje ważny; sprawdź `VmAndroidStatus` i ponów z tym samym `plan_id`.
- Ścieżki `get_paths` są ścieżkami urządzenia, jak w `VmAndroidGet`.
- `ERR invalid_argument: Pole idle_stop dotyczy wyłącznie sesji uruchomionej z ttl_min.` — do zwykłego zatrzymania nie podawaj `idle_stop`.

## Narzędzia powiązane

- `VmAndroidGet` — pobiera wyniki bez zatrzymania; `get_paths` robi to samo tuż przed zatrzymaniem.
- `VmAndroidStatus` — pokazuje, czy sesja działa i ile zostało do samoczynnego zatrzymania.
- `VmAndroidStart` — uruchamia nową sesję z czystego wzorca; `ttl_min` ustawia zatrzymanie po bezczynności.
- `Undo` — cofa nadpisanie plików w `target_dir` wykonane z `replace: true`.
