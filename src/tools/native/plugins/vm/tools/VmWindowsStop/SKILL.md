---
name: vm-windows-stop
description: "Zakończenie sesji maszyny Windows w dwóch krokach: plan z wykazem plików niepobranych z maszyny, a potem zatrzymanie z opcjonalnym pobraniem plików. Używaj, gdy pada „zatrzymaj maszynę Windows”, „zwolnij gniazdo”, „skończ sesję maszyny”, „zabierz wyniki i wyłącz maszynę”, oraz zawsze po zakończeniu pracy na maszynie."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmWindowsStop
  plugin: vm
  version: "1.1.0"
---

# VmWindowsStop — zakończenie sesji maszyny Windows w dwóch krokach

## Do czego służy

`VmWindowsStop` kończy sesję maszyny `windows` i zwalnia gniazdo puli. Wywołanie bez `plan_id` niczego nie zatrzymuje: zwraca plan `PLAN plan-N` z liczbą i wykazem plików katalogu pracy `C:\praca` niepobranych od ostatniego `VmWindowsGet`. Wywołanie z `plan_id` sprawdza, czy pliki maszyny nie zmieniły się od podglądu, opcjonalnie pobiera `get_paths` do `target_dir` i zatrzymuje maszynę; wynik to `zatrzymano windows/<sesja> po <czas pracy>`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| podgląd: co zostało na maszynie i nie zostało pobrane | `VmWindowsStop` bez `plan_id` |
| zatrzymanie maszyny i zwolnienie gniazda | `VmWindowsStop` z `plan_id` |
| pobranie ostatnich plików i zatrzymanie jednym wywołaniem | `VmWindowsStop` z `plan_id`, `get_paths` i `target_dir` |
| pobranie plików bez zatrzymania maszyny | `VmWindowsGet` |
| sprawdzenie, czy sesja jeszcze działa | `VmWindowsStatus` |
| cofnięcie nadpisania pliku na serwerze po pobraniu z `replace` | `Undo` |

## Polecenia i parametry

Narzędzie nie ma parametru wyboru polecenia; o kroku decyduje obecność `plan_id`.

| Krok | Wywołanie | Skutek |
|---|---|---|
| podgląd | bez `plan_id` | plan z identyfikatorem i wykazem niepobranych plików; maszyna działa dalej |
| wykonanie | z `plan_id` | kontrola aktualności planu, opcjonalne pobranie, zatrzymanie maszyny |

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: 1–100 znaków spośród liter, cyfr, `.`, `_`, `@`, `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI, więc wywołania bez tego pola trafiają do tej samej maszyny. |
| `plan_id` | string | nie | Identyfikator planu z podglądu w zapisie `plan-N`; jego podanie wykonuje zatrzymanie. Domyślnie brak: podgląd. |
| `get_paths` | array<string> | nie | Do 100 ścieżek względem katalogu pracy maszyny (gwiazdka dozwolona) pobieranych przed zatrzymaniem; wymaga `plan_id` i `target_dir`. Domyślnie brak. |
| `target_dir` | string | nie | Katalog docelowy na serwerze dla `get_paths`. Domyślnie brak. |
| `replace` | boolean | nie | Pozwala nadpisać w `target_dir` pliki o innej treści; poprzednia treść trafia do migawki sesji. Domyślnie `false`. |
| `idle_stop` | boolean | nie | Zatrzymanie po bezczynności zlecane przez zegar sesji uruchomionej z `ttl_min`: zatrzymuje wyłącznie po upływie limitu, wcześniej podaje pozostały czas; wyklucza `plan_id` i `get_paths`. Nie służy do zatrzymania ręcznego. Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście (od 0); pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Plan wymienia najwyżej 12 niepobranych plików z rozmiarem; pełny wykaz ścieżek jest w danych wyniku (`unfetched`). Plik liczy się jako pobrany, gdy został pobrany w tej sesji maszyny, ma ten sam rozmiar i ten sam skrót treści SHA-256 policzony w maszynie; plik, którego skrótu maszyna nie podała, jest wykazywany jako niepobrany.

## Przykłady

Krok 1, podgląd:

```json
{}
```

```text
PLAN plan-2: zatrzymanie windows/abcd1234 po 2 min 5 s — maszyna i wszystkie jej dane znikają
niepobrane pliki: 2 z 4 (20.0 KB): logi/build.log 20.0 KB; nowy.txt 1 B
wykonanie: plan_id=plan-2 z get_paths i target_dir, aby pobrać pliki przed zatrzymaniem
```

Krok 2, pobranie katalogu `logi` i zatrzymanie:

```json
{ "plan_id": "plan-2", "get_paths": ["logi"], "target_dir": "/projekty/app/wyniki" }
```

```text
zatrzymano windows/abcd1234 po 2 min 5 s
pobrano 1 plików (20.0 KB) do /projekty/app/wyniki
```

Plan po zmianie plików maszyny:

```json
{ "plan_id": "plan-1" }
```

```text
ERR plan_stale: Plan plan-1 jest nieaktualny: pliki maszyny zmieniły się po podglądzie. Wykonaj podgląd ponownie.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca od razu, a wynik przychodzi zdarzeniem `result`; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Dwa kroki: podgląd bez `plan_id` niczego nie zmienia; zatrzymanie wymaga `plan_id` z podglądu. Plan jest jednorazowy, dotyczy jednej sesji i traci ważność po 15 min (`ERR plan_expired`).
- Zatrzymanie jest nieodwracalne: maszyna i jej dane znikają, a `Undo` ich nie przywraca. Cofnąć da się wyłącznie nadpisanie plików na serwerze wykonane z `replace: true` (operacja `op-N`).
- Błąd pobrania `get_paths`, w tym alarm `!!! ALARM` o pliku o innej treści w `target_dir`, wstrzymuje zatrzymanie: wynik kończy wiersz `maszyna NIE została zatrzymana`.

## Pułapki i typowe błędy

- `ERR plan_stale: Plan plan-N jest nieaktualny: pliki maszyny zmieniły się po podglądzie.` — wykonaj podgląd ponownie i użyj nowego `plan_id`.
- `ERR plan_used: Plan plan-N został już wykonany.` — plan jest jednorazowy. Błąd pobrania `get_paths` albo brak `target_dir` (`ERR invalid_argument: Pole get_paths wymaga pola target_dir.`) nie zużywa planu: popraw wywołanie i powtórz je z tym samym `plan_id`.
- `ERR plan_mismatch: Plan plan-N dotyczy sesji windows/…` — podaj to samo `vm_session` co w podglądzie.
- `ERR plan_not_found: Brak planu plan-N.` — identyfikator spoza tej sesji.
- `ERR invalid_argument: Pole get_paths działa razem z plan_id.` — najpierw podgląd.
- `ERR invalid_argument: Pole target_dir nie może być puste.` — `target_dir` z samych odstępów.
- `ERR plan_expired: Plan plan-N utracił ważność.` — wykonaj podgląd ponownie; ważność jest sprawdzana po pobraniu `get_paths`, więc pliki mogły już zostać zapisane.
- `ERR invalid_argument: Pole idle_stop dotyczy wyłącznie sesji uruchomionej z ttl_min.` — do zatrzymania ręcznego nie używaj `idle_stop`.
- `EXIT 1 …` z komunikatem klienta maszyn — zatrzymanie nieudane, np. sesja już nie istnieje; plan jest zużyty, a pliki `get_paths` zapisane. Sprawdź `VmWindowsStatus`.
- Wiersz `wykaz plików maszyny niedostępny; pobierz wyniki przed wykonaniem` oznacza, że plan nie chroni przed utratą plików.
- Plik zmieniony po pobraniu wraca do wykazu niepobranych, także bez zmiany rozmiaru. Zmiana czasu modyfikacji pliku po podglądzie unieważnia plan (`ERR plan_stale`).

## Narzędzia powiązane

- `VmWindowsGet` — pobiera pliki bez zatrzymywania maszyny; od jego ostatniego wyniku liczony jest wykaz niepobranych plików w planie.
- `VmWindowsStatus` — pokazuje, czy sesja jeszcze działa i czy gniazdo zostało zwolnione.
- `VmWindowsStart` — uruchamia nową sesję z czystego wzorca; dane zatrzymanej sesji nie wracają.
- `Undo` — cofa nadpisanie plików w `target_dir` wykonane z `replace: true`; nie przywraca maszyny.
