---
name: vm-design-studio-start
description: "Start sandboxa projektowego z ekranem dla jednego katalogu projektu i profilu (grafika, strony, 3D, animacja, wideo), z kolejką i samoczynnym zatrzymaniem po bezczynności. Używaj, gdy pada „otwórz studio dla projektu”, „uruchom sandbox graficzny”, „potrzebuję Blendera z ekranem”, „zacznij pracę nad stroną w studiu”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioStart
  plugin: vm
  version: "1.1.0"
---

# VmDesignStudioStart — start sesji sandboxa projektowego

## Do czego służy

`VmDesignStudioStart` uruchamia sandbox projektowy z ekranem i narzędziem głównym profilu dla jednego katalogu projektu i zajmuje gniazdo do zatrzymania. Przy zajętych gniazdach wywołanie stoi w kolejce, a wynik przychodzi dopiero z gotowością: wiersz `gotowa: design-studio/<sesja> po <czas>`, wiersz z gniazdem i katalogiem pracy `/praca` oraz ostrzeżenia klienta. Jedno wywołanie może też wysłać dodatkowy katalog i ustawić samoczynne zatrzymanie po bezczynności.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| uruchomienie nowej sesji | `VmDesignStudioStart` |
| start i wysyłka plików jednym wywołaniem | `VmDesignStudioStart` z `upload_dir` |
| sprawdzenie, czy sesja już działa i czy jest wolne gniazdo | `VmDesignStudioStatus` |
| odczyt skilla maszyny wymagany przed startem | `VmDesignStudioInfo` |
| dosłanie plików do działającej sesji | `VmDesignStudioUpload` |
| zakończenie sesji i zwolnienie gniazda | `VmDesignStudioStop` |
| inne narzędzie główne w tym samym sandboxie | `VmDesignStudioProfile` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | tak | Profil sandboxa: wyznacza narzędzie główne na ekranie i rodzaj sandboxa. Domyślnie brak. |
| `project` | string | tak | Katalog projektu na serwerze udostępniany sandboxowi; ścieżka przechodzi kontrolę odczytu. Domyślnie brak. |
| `upload_dir` | string | nie | Katalog na serwerze wysyłany do `/praca` od razu po starcie, tak jak `VmDesignStudioUpload`; wynik dostaje wiersz wysyłki. Domyślnie brak. |
| `ttl_min` | integer | nie | Minuty bezczynności (bez operacji innych niż `VmDesignStudioInfo` i `VmDesignStudioStatus`), po których sesja zatrzymuje się sama. Schemat przyjmuje od 1 do 1440, limit Operatora to 240 (`DANACO_TOOLS_VM_MAX_TTL_MIN`). Domyślnie brak: bez samoczynnego zatrzymania po stronie narzędzia, a przy sesji, która już działała, obowiązuje limit (z `get_on_stop` i `target_dir`) z poprzedniego startu. |
| `get_on_stop` | array<string> | nie | Ścieżki w maszynie pobierane do `target_dir` przed samoczynnym zatrzymaniem, do 100 pozycji; wymaga `ttl_min` i `target_dir`. Domyślnie brak. |
| `target_dir` | string | nie | Katalog docelowy na serwerze dla `get_on_stop`. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Schemat wymaga `profile` i `project`; wywołanie bez któregokolwiek jest odrzucane `ERR invalid_argument` przed utworzeniem zadania. Rodzaje sandboxa według opisu pul z `VmDesignStudioInfo`: `graphics` i `web`, `3d` i `animation`, `video`.

## Przykłady

Sandbox profilu `web` z samoczynnym zatrzymaniem po 60 minutach i pobraniem wyników (odpowiedź klienta z testów programu):

```json
{"profile": "web", "project": "/srv/projekt/strona", "ttl_min": 60, "get_on_stop": ["wynik"], "target_dir": "/srv/projekt/wyniki"}
```

```text
gotowa: design-studio/abcd1234 po 1.2 s, samoczynne zatrzymanie po 60 min bezczynności
gniazdo 2, katalog pracy /praca
uwaga: wzorzec sprzed 30 dni
```

Ponowny start działającej sesji niczego nie uruchamia od nowa:

```json
{"profile": "web", "project": "/srv/projekt/strona"}
```

```text
gotowa: design-studio/abcd1234 po 1.2 s, samoczynne zatrzymanie po 60 min bezczynności (limit z poprzedniego startu)
gniazdo 2, sesja już działała — bez ponownego startu z wzorca
```

Brak katalogu projektu: wywołanie z samym polem `profile` (wejście `{"profile": "web"}`) jest odrzucane przez schemat, zanim powstanie zadanie w tle:

```text
ERR invalid_argument: project: wymagane
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` w chwili gotowości maszyny. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Oczekiwanie na gniazdo trwa do 21600 s, a rozruch do 300 s (`DANACO_TOOLS_VM_START_QUEUE_S`, `DANACO_TOOLS_VM_START_TIMEOUT_S`); etapy kolejki i rozruchu trafiają do zdarzeń stanu zadania. W tym czasie wykonuj inną pracę.
- Sesja startuje z czystego wzorca; po zatrzymaniu maszyna i jej dane znikają.
- `ttl_min` ustawia na zegarze Code CLI zatrzymanie po bezczynności: każda operacja poza `VmDesignStudioInfo` i `VmDesignStudioStatus` przesuwa termin, a wynik zatrzymania (z pobraniem `get_on_stop`) przychodzi osobnym zdarzeniem.
- Jedna sesja Code CLI może mieć najwyżej 4 sesje maszyn naraz (`DANACO_TOOLS_VM_MAX_SESSIONS`).

## Pułapki i typowe błędy

- `ERR skill_required: Skill maszyny vm-design-studio nie został odczytany w tej sesji.` — najpierw `VmDesignStudioInfo`.
- `ERR invalid_argument: project: wymagane` albo `profile: wymagane` — podaj oba pola.
- `ERR invalid_argument: Pole ttl_min może wynosić najwyżej 240 (limit Operatora).` — schemat dopuszcza 1440, limit Operatora jest niższy.
- `ERR invalid_argument: Pole get_on_stop wymaga pól ttl_min i target_dir.` — podaj wszystkie trzy pola.
- `ERR session_limit: Limit Operatora: najwyżej 4 sesji maszyn naraz; działają: ….` — zatrzymaj zbędną sesję.
- `EXIT 1 …` z komunikatem klienta — start odrzucony przez usługę maszyn; sesja nie powstała.
- Dopisek `sesja już działała — bez ponownego startu z wzorca` oznacza, że pliki i stan z wcześniejszej pracy zostają; zmianę profilu wykonuje `VmDesignStudioProfile`.
- Stan narzędzi (`ttl_min`, `get_on_stop`, znaczniki wysyłek i pobrań, ostatni zrzut) jest prowadzony na parę pula–`vm_session`, bez profilu: drugi sandbox innego rodzaju z tym samym `vm_session` zastępuje ten stan (pierwszy traci samoczynne zatrzymanie), a Stop jednego usuwa stan obu. Drugiemu sandboxowi nadaj inny `vm_session`, na przykład z dopiskiem `-3d`.
- `target_dir` jest sprawdzany dopiero przy samoczynnym zatrzymaniu; gdy pobranie się nie uda (także przez konflikt z istniejącym plikiem o innej treści), maszyna działa dalej i zajmuje gniazdo.
- Błąd wysyłki `upload_dir` oznacza wynik jako błąd, choć sesja już działa; ponów samą wysyłkę przez `VmDesignStudioUpload`.

## Narzędzia powiązane

- `VmDesignStudioInfo` — odczyt skilla maszyny wymagany przed startem.
- `VmDesignStudioStatus` — pokazuje, czy sesja już działa i ile jest wolnych gniazd.
- `VmDesignStudioUpload` — dosyła pliki do działającej sesji; `upload_dir` robi to samo przy starcie.
- `VmDesignStudioStop` — kończy sesję i zwalnia gniazdo.
- `VmDesignStudioExec` — wykonuje polecenia w uruchomionej maszynie.
- `VmDesignStudioProfile` — zmienia narzędzie główne bez nowego startu.
