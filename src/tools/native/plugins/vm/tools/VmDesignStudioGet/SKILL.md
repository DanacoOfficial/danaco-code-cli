---
name: vm-design-studio-get
description: "Pobranie plików z katalogu pracy sandboxa projektowego do katalogu na serwerze, z alarmem przed nadpisaniem pliku o innej treści. Używaj, gdy pada „pobierz wyniki z sandboxa”, „ściągnij pliki z maszyny”, „zapisz efekt pracy w projekcie”, „zabierz raport przed zatrzymaniem”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioGet
  plugin: vm
  version: "1.1.0"
---

# VmDesignStudioGet — pobranie plików z maszyny

## Do czego służy

`VmDesignStudioGet` pobiera wskazane pliki i katalogi z maszyny puli `design-studio` do katalogu serwera `target_dir`. Pliki trafiają najpierw do katalogu sesji i są porównywane z celem: nowe są zapisywane, identyczne pomijane, a istniejący plik o innej treści wstrzymuje cały zapis alarmem. Wynik to wiersz `pobrano N plików (rozmiar) do <katalog>` z dopiskami i po jednym wierszu `ścieżka rozmiar skrót` na zapisany plik.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| pobranie wyników pracy z maszyny na serwer | `VmDesignStudioGet` |
| pobranie tylko plików zmienionych od poprzedniego pobrania | `VmDesignStudioGet` z `newer_only` |
| pobranie i zatrzymanie sesji jednym wywołaniem | `VmDesignStudioStop` z `plan_id`, `get_paths`, `target_dir` |
| wysłanie plików do maszyny | `VmDesignStudioUpload` |
| cofnięcie nadpisania pliku na serwerze | `Undo` |
| odbiór wyniku renderu finalnego | `VmDesignStudioRender` z `fetch_id` |
| obejrzenie arkusza podglądu przed pobraniem | `VmDesignStudioSheet` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Profil sandboxa, którego dotyczy wywołanie; przy kilku sandboxach otwartych w tej samej sesji wskazuje właściwy. Domyślnie brak. |
| `paths` | array<string> | tak | Ścieżki plików i katalogów względem `/praca`, od 1 do 100 pozycji, każda do 300 znaków, gwiazdka dozwolona. |
| `target_dir` | string | tak | Katalog docelowy na serwerze; ścieżka przechodzi kontrolę zapisu. Brakujące katalogi powstają. |
| `replace` | boolean | nie | Pozwala nadpisać pliki o innej treści; poprzednia treść trafia do migawki sesji (`op-N`). Domyślnie `false`. |
| `newer_only` | boolean | nie | Pomija pliki niezmienione od poprzedniego pobrania w bieżącej sesji maszyny. Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Dopiski wiersza wyniku: `nadpisano K (op-N)`, `identyczne K`, `bez zmian od poprzedniego pobrania K`, `chronione pominięte K`, `pominięte przez maszynę: …`.

Forma `local`: sandbox pakuje wskazane ścieżki bez dowiązań, plików specjalnych, `__pycache__` i `*.pyc`; host czyta archiwum z katalogu wymiany bez podążania za dowiązaniem i rozpakowuje je z odrzuceniem ścieżek spoza katalogu. Jedno pobranie przyjmuje od 1 do `DANACO_VM_LOCAL_STUDIO_PATHS_MAX` ścieżek (domyślnie 50) i do `DANACO_VM_LOCAL_STUDIO_RESULTS_MAX_MB` MB. Błąd `plik wymiany niedostępny` albo `plik wymiany nie jest zwykłym plikiem` oznacza, że sandbox podstawił dowiązanie albo plik specjalny w miejsce archiwum; host niczego nie zapisał.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `design-studio`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmDesignStudioInfo` w `$DANACO_SESSION/native/vm/guides/design-studio.md`.

### Forma lokalna (`local`)

- Pobranie: `studio-sesja pobierz` pakuje ścieżki `/praca` bez dowiązań, plików specjalnych, `__pycache__` i `*.pyc`; host czyta archiwum jako zwykły plik (`O_NOFOLLOW`) do 16384 MB.
- Najwyżej 50 ścieżek (`DANACO_VM_LOCAL_DOWNLOAD_MAX_PATHS`, `DANACO_VM_LOCAL_STUDIO_PATHS_MAX`), wyniki do 16384 MB i 20000 plików. Limit operacji 1800 s.
- Wymagania hosta Code CLI: `docker` albo `podman` (bez KVM), co najmniej 2 wątki procesora, 4096 MB pamięci i 20 GB wolnego miejsca katalogu stanu; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"pobierz","sciezki":[…]}`; archiwum przychodzi ramką `dane` i jest rozpakowywane w katalogu sesji przed porównaniem z `target_dir`.
- Limity: 4096 MB (`DANACO_VM_CLOUD_DOWNLOAD_MAX_MB`) i 200000 plików. Nieudane nawiązanie połączenia jest ponawiane najwyżej 2 razy co 1000 ms (`DANACO_VM_CLOUD_CONNECT_RETRIES`, `DANACO_VM_CLOUD_CONNECT_RETRY_DELAY_MS`).
- Adres chmury `design-studio`: `DANACO_VM_CLOUD_DESIGN_STUDIO_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_VM_CLOUD_DESIGN_STUDIO_TOKEN_FILE` albo `DANACO_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Pobranie wyników; jeden plik pominęła maszyna (odpowiedź klienta z testów programu):

```json
{"paths": ["wynik/*"], "target_dir": "/srv/projekt/wyniki", "profile": "web"}
```

```text
pobrano 2 plików (78 B) do /srv/projekt/wyniki; pominięte przez maszynę: wynik/tmp.cache
wynik/baner.png 72 B ea2e756cfae7
wynik/baner.svg 6 B d4dc56669143
```

Ten sam cel po zmianie pliku w sandboxie: alarm i brak zapisu:

```json
{"paths": ["wynik/*"], "target_dir": "/srv/projekt/wyniki", "profile": "web"}
```

```text
!!! ALARM: pobranie nadpisałoby 1 plików o innej treści w /srv/projekt/wyniki; zapis wstrzymany, nic nie zmieniono.
- wynik/baner.svg (15 B)
Kontynuacja: to samo wywołanie z replace=true (poprzednia treść trafi do migawki sesji; cofnięcie narzędziem Undo).
```

Ponowienie z nadpisaniem:

```json
{"paths": ["wynik/*"], "target_dir": "/srv/projekt/wyniki", "profile": "web", "replace": true}
```

```text
pobrano 1 plików (15 B) do /srv/projekt/wyniki; nadpisano 1 (op-1), identyczne 1
wynik/baner.svg 15 B 1ebf5521a6ff
```

Plik, którego nie ma w `/praca`:

```json
{"paths": ["wynik/nie-ma.png"], "target_dir": "/srv/projekt/wyniki"}
```

```text
EXIT 1 1.2 s
brak pliku wynik/nie-ma.png
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "paths": ["wynik/*"], "target_dir": "/srv/projekt/wyniki", "profile": "web" }
```

```text
pobrano 2 plików (78 B) do /srv/projekt/wyniki; pominięte przez maszynę: wynik/tmp.cache
wynik/baner.png 72 B ea2e756cfae7
wynik/baner.svg 6 B d4dc56669143
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "paths": ["wynik/*"], "target_dir": "/srv/projekt/wyniki", "profile": "web" }
```

```text
forma local niedostępna dla puli design-studio (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
forma cloud dostępna: wywołaj VmDesignStudioGet ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Zapis na serwerze jest chroniony: istniejący plik o innej treści wstrzymuje cały zapis alarmem `!!! ALARM` z wykazem plików, a nic nie zostaje zmienione.
- To samo wywołanie z `replace: true` nadpisuje pliki jedną transakcją z migawką `op-N`; poprzednią treść przywraca `Undo`. Pliki nowe są zapisywane bez migawki.
- Pliki chronione w `target_dir` nie są zapisywane (`chronione pominięte K`).
- Limit czasu pobrania to 1800 s (`DANACO_TOOLS_VM_TRANSFER_TIMEOUT_S`); limit rozmiaru wyników podaje `VmDesignStudioInfo`.

## Pułapki i typowe błędy

- `!!! ALARM: pobranie nadpisałoby N plików o innej treści …` — wynik jest błędem i żaden plik, także nowy, nie został zapisany; porównaj treść i ponów z `replace: true` albo podaj inny `target_dir`.
- `EXIT 1 …` z komunikatem klienta — brak sesji albo brak wskazanego pliku w maszynie; nic nie zapisano.
- Wzorzec bez trafień nie jest błędem: gdy klient kończy pobranie bez plików, wynik brzmi `pobrano 0 plików (0 B) do <katalog>`; sprawdź ścieżki przez `VmDesignStudioExec`.
- `ERR protected_path: Ścieżka chroniona: dostęp odrzucony przez politykę.` — `target_dir` w obszarze chronionym.
- `ERR invalid_argument: Pole paths: wartość nie może zaczynać się od „-”.` — ścieżka nie może wyglądać jak opcja.
- Po `VmDesignStudioStop` pobranie jest niemożliwe: dane maszyny już nie istnieją.
- `newer_only` porównuje z poprzednim pobraniem w bieżącej sesji maszyny, nie z zawartością `target_dir`: plik usunięty z serwera po pobraniu nie wróci, dopóki nie zmieni się w maszynie.
- Według skilla maszyny klient sandboxa wymaga obejrzenia arkusza podglądu przed pobraniem; odmowa przychodzi jako `EXIT` z komunikatem klienta. Najpierw `VmDesignStudioSheet`.

## Narzędzia powiązane

- `VmDesignStudioUpload` — wysyła pliki w przeciwnym kierunku, z serwera do maszyny.
- `VmDesignStudioStop` — pole `get_paths` pobiera pliki tuż przed zatrzymaniem; plan wymienia pliki niepobrane.
- `Undo` — przywraca treść plików nadpisanych przez pobranie z `replace: true`.
- `VmDesignStudioExec` — sprawdza w maszynie, jakie pliki istnieją, zanim zostaną pobrane.
- `VmDesignStudioSheet` — zwraca arkusz podglądu do obejrzenia przed pobraniem.
- `VmDesignStudioRender` — odbiera wynik renderu finalnego zleconego poza gniazdem.
