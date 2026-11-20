---
name: vm-windows-start
description: "Uruchomienie sesji maszyny Windows (Windows 11) z czystego wzorca, z opcjonalną wysyłką katalogu i samoczynnym zatrzymaniem po bezczynności. Używaj, gdy pada „uruchom maszynę Windows”, „postaw czysty system Windows”, „sprawdź to na Windows”, „zbuduj to w odizolowanym systemie”, oraz gdy zadanie wymaga systemu Windows 11, którego nie zastąpi polecenie na serwerze."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmWindowsStart
  plugin: vm
  version: "1.1.0"
---

# VmWindowsStart — uruchomienie sesji maszyny Windows

## Do czego służy

`VmWindowsStart` uruchamia sesję maszyny `windows` (Windows 11) z czystego wzorca i zajmuje gniazdo puli do wywołania `VmWindowsStop`. Przy zajętych gniazdach żądanie stoi w kolejce, a wynik przychodzi dopiero po rozruchu. Wynik to wiersz `gotowa: windows/<sesja> po <czas>`, wiersz z gniazdem i katalogiem pracy (`C:\praca`), ostrzeżenia klienta maszyn oraz, przy `upload_dir`, wiersz wysyłki.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| czysty system Windows 11 do budowy, instalacji albo testu | `VmWindowsStart` |
| start i wysyłka katalogu projektu jednym wywołaniem | `VmWindowsStart` z `upload_dir` |
| sprawdzenie, czy sesja już działa albo czy jest wolne gniazdo | `VmWindowsStatus` |
| odczyt skilla maszyny wymagany przed startem | `VmWindowsInfo` |
| dosłanie plików do działającej maszyny | `VmWindowsUpload` |
| polecenie w maszynie | `VmWindowsExec` |
| polecenie na serwerze, bez maszyny | `PowerShell` |
| zakończenie sesji | `VmWindowsStop` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: 1–100 znaków spośród liter, cyfr, `.`, `_`, `@`, `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI, więc wywołania bez tego pola trafiają do tej samej maszyny. |
| `upload_dir` | string | nie | Katalog na serwerze (do 4096 znaków) wysyłany do katalogu pracy maszyny od razu po starcie; wysyłka pomija pliki chronione. Domyślnie brak. |
| `ttl_min` | integer | nie | Minuty bezczynności, po których sesja jest zatrzymywana samoczynnie; schemat przyjmuje 1–1440, limit Operatora wynosi domyślnie 240. Bezczynność przerywa każda operacja na maszynie poza odczytem opisu i stanu. Domyślnie brak: bez samoczynnego zatrzymania. |
| `get_on_stop` | array<string> | nie | Do 100 ścieżek względem katalogu pracy maszyny pobieranych do `target_dir` przed samoczynnym zatrzymaniem; wymaga `ttl_min` i `target_dir`. Domyślnie brak. |
| `target_dir` | string | nie | Katalog docelowy na serwerze dla `get_on_stop`. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście (od 0); pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Zależności: `get_on_stop` bez `ttl_min` albo bez `target_dir` jest odrzucane. Ponowne wywołanie dla sesji już działającej nie uruchamia maszyny od nowa (wiersz `sesja już działała — bez ponownego startu z wzorca`), a bez `ttl_min` zachowuje dotychczasowy limit bezczynności razem z `get_on_stop` i `target_dir` (dopisek `limit z poprzedniego startu`); wywołanie z `ttl_min` zapisuje nowe wartości wszystkich trzech pól.

## Przykłady

Start z samoczynnym zatrzymaniem po 30 minutach bezczynności:

```json
{ "ttl_min": 30 }
```

```text
gotowa: windows/abcd1234 po 41.5 s, samoczynne zatrzymanie po 30 min bezczynności
gniazdo 2, katalog pracy C:\praca
```

Wywołanie dla sesji już działającej, z wysyłką katalogu:

```json
{ "ttl_min": 30, "upload_dir": "/projekty/app" }
```

```text
gotowa: windows/abcd1234 po 800 ms, samoczynne zatrzymanie po 30 min bezczynności
gniazdo 2, katalog pracy C:\praca, sesja już działała — bez ponownego startu z wzorca
wysłano 3 plików (37 B) w 2.3 s; chronione pominięte 1; wykaz: $DANACO_SESSION/native/vm/uploads/work-19.txt
```

Pobranie przed samoczynnym zatrzymaniem bez wymaganych pól:

```json
{ "get_on_stop": ["wynik"] }
```

```text
ERR invalid_argument: Pole get_on_stop wymaga pól ttl_min i target_dir.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca od razu, a wynik przychodzi zdarzeniem `result`; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Gotowość maszyny przychodzi sama, także po godzinach w kolejce; etapy kolejki i rozruchu trafiają do zdarzeń stanu. Nie należy odpytywać `VmWindowsStatus`.
- Wymagany jest wcześniejszy odczyt skilla maszyny: `VmWindowsInfo` albo `VmCatalog` z `pool`.
- Sesja startuje z czystego wzorca i znika po zatrzymaniu wraz z danymi; wyniki trzeba pobrać wcześniej.
- Z `ttl_min` zegar sesji po upływie bezczynności sam zatrzymuje maszynę, pobiera przedtem `get_on_stop` do `target_dir` i doręcza wynik zdarzeniem; nieudane pobranie zostawia maszynę działającą.
- Jedna sesja Code CLI może mieć naraz najwyżej 4 sesje maszyn (limit Operatora).

## Pułapki i typowe błędy

- `ERR skill_required: Skill maszyny maszyna-windows nie został odczytany w tej sesji. Najpierw wywołaj VmWindowsInfo.` — wykonaj `VmWindowsInfo` i ponów.
- `ERR session_limit: Limit Operatora: najwyżej 4 sesji maszyn naraz; działają: …` — zatrzymaj zbędną sesję narzędziem Stop jej puli.
- `ERR invalid_argument: Pole ttl_min może wynosić najwyżej 240 (limit Operatora).` — schemat dopuszcza 1440, limit Operatora jest niższy.
- `ERR invalid_argument: Pole get_on_stop wymaga pól ttl_min i target_dir.` — podaj wszystkie trzy pola.
- `EXIT 1 1.2 s` z komunikatem klienta maszyn — start nieudany; sesja nie powstała.
- Ponowny start działającej sesji bez `ttl_min` nie zmienia jej samoczynnego zatrzymania. Ponowny start z `ttl_min` zastępuje także `get_on_stop` i `target_dir`: podaj je ponownie, gdy pobranie przed zatrzymaniem ma zostać.
- Błąd wysyłki `upload_dir` oznacza wynik jako błędny, lecz maszyna działa: ponów samą wysyłkę przez `VmWindowsUpload`; wynik zawiera wtedy wiersz `gotowa` i wiersz błędu. Katalog nieistniejący daje `ERR invalid_argument: Katalog do wysłania nie istnieje albo nie jest katalogiem: …` przed startem, bez zajęcia gniazda.
- Sesja bez `ttl_min` zajmuje gniazdo do `VmWindowsStop`; nie zostawiaj jej po zakończeniu pracy.

## Narzędzia powiązane

- `VmWindowsInfo` — odczyt skilla maszyny wymagany przed startem; podaje limity i katalog pracy.
- `VmWindowsStatus` — pokazuje, czy sesja już działa, ile gniazd jest wolnych i ile zostało do samoczynnego zatrzymania.
- `VmWindowsUpload` — dosyła pliki do działającej maszyny; `upload_dir` wykonuje tę samą wysyłkę od razu po starcie.
- `VmWindowsExec` — wykonuje polecenia w uruchomionej maszynie.
- `VmWindowsStop` — kończy sesję w dwóch krokach i zwalnia gniazdo.
