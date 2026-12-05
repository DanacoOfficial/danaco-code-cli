---
name: vm-catalog
description: "Wykaz pul maszyn wirtualnych z systemem, liczbą gniazd i bieżącą zajętością oraz opis wskazanej puli ze skillem maszyny w pliku sesji. Używaj, gdy pada „jakie mamy maszyny”, „na czym to uruchomić”, „czy jest wolna maszyna”, „która pula ma wolne gniazdo”, „pokaż skill maszyny”, oraz przed pierwszym uruchomieniem maszyny, gdy nie wiadomo jeszcze, której puli użyć."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmCatalog
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmCatalog/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


# VmCatalog — wykaz pul maszyn wirtualnych i opis puli

## Do czego służy

`VmCatalog` czyta wykaz pul maszyn wirtualnych dostępnych dla profilu. Bez wskazania puli zwraca wiersz zasad wspólnych i po jednym wierszu na pulę: nazwa, system, liczba gniazd, nazwa skilla maszyny ze znacznikiem `(odczytany)` i grupa pul. Ze wskazaniem puli zwraca jej skrócony opis (zasoby, limity, role, katalog pracy), a pełny opis ze skillem maszyny zapisuje w pliku sesji. Bez `section` wynik kończą wiersze `formy <środowisko>: local …; cloud …` ze stanem obu form pracy każdego środowiska z wykazu: `dostępna` ze szczegółami hosta albo połączenia albo `niedostępna` z powodami. Z `occupancy: true` liczby gniazd i kolejki są podane osobno dla każdej dostępnej formy, na przykład `gniazda wolne 1/2, kolejka 0 (local); wolne 3/4, kolejka 1 (cloud)`. Narzędzie niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| wykaz wszystkich pul i wybór maszyny do zadania | `VmCatalog` |
| zajętość wszystkich pul jednym wywołaniem | `VmCatalog` z `occupancy: true` |
| opis kilku pul naraz albo wszystkich pul grupy (na przykład `design-studio`) | `VmCatalog` z `pools` albo `pool` |
| opis jednej, już wybranej puli | `VmLinuxInfo`, `VmWindowsInfo`, `VmAndroidInfo`, `VmDesignStudioInfo` |
| stan jednej puli z własną sesją: gotowość, czas pracy, czas do samoczynnego zatrzymania | `VmLinuxStatus` i odpowiedniki pozostałych pul |
| uruchomienie maszyny | `VmLinuxStart` i odpowiedniki pozostałych pul |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `pool` | string | nie | Nazwa puli (na przykład `linux`, `windows`, `android`) albo nazwa grupy pul (na przykład `design-studio`), 1–60 znaków; wynik to opis szczegółowy. Domyślnie brak: wykaz wszystkich pul. |
| `pools` | array<string> | nie | Od 1 do 10 nazw pul albo grup do opisu w jednym wywołaniu; łączy się z `pool`. Domyślnie brak. |
| `include_skill` | boolean | nie | Zapisuje pełny opis i skill maszyny w pliku sesji i oznacza skill jako odczytany; działa z `pool` albo `pools`. Wartość `false` zwraca skrót opisu zakończony wierszem `skill <nazwa>: pominięty (include_skill=false)` i nie zdejmuje wymogu odczytu skilla. Domyślnie `true`. |
| `section` | string | nie | Fragment nagłówka sekcji skilla (bez rozróżniania wielkości liter), 1–120 znaków; wynik to treść tej sekcji zamiast opisu puli. Wymaga `pool` albo `pools`. Domyślnie brak. |
| `occupancy` | boolean | nie | Dołącza do wykazu wolne gniazda i długość kolejki każdej puli; działa bez `pool` i `pools`. Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście (od 0); pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Wiersz opisu `role (gniazda×sesja/bezczynność)` podaje dla każdej roli najwyższą liczbę gniazd, najdłuższy czas sesji i limit bezczynności tej roli. Plik pełnego opisu: `$DANACO_SESSION/native/vm/pools/<pula>.md`. Dla grupy pul o wspólnym skillu parametr `section` zwraca sekcję jeden raz.

## Formy pracy

`VmCatalog` nie ma pola `form` i nie odmawia: wiersz `formy <środowisko>` podaje stan obu form każdego środowiska z wykazu, a dane wyniku `forms` mają wpis `{form, environment, available, reasons, details}` na parę środowisko i forma. Pełną dokumentację obu form środowiska zapisuje `Vm<Pula>Info` w `$DANACO_SESSION/native/vm/guides/<środowisko>.md`.

### Forma lokalna (`local`)

- Zdolność formy lokalnej sprawdza na hoście Code CLI środowisko kontenerów `docker` albo `podman` (próba `<program> info` ważna 300 s), KVM (poza `design-studio`), wątki procesora, pamięć, wolne miejsce katalogu stanu (`DANACO_CODE_CLI_VM_LOCAL_STORAGE_DIR`) i programy hosta; wpis dostępnej formy podaje `host`, `runtime`, `cpus`, `memory_mb`, `disk_free_gb`, `state_dir`.
- `occupancy=true` czyta zajętość formy lokalnej jedną operacją `pools` na środowisko: sesje z etykiet kontenerów tego konta na hoście (`linux`, `windows`), gniazda i kolejkę stosu `android`, sandboxy rodzajów `design-studio`; wpis zajętości kończy się `(local)`.

### Forma chmury (`cloud`)

- Zdolność każdej z czterech chmur jest sprawdzana bez połączenia: adres `DANACO_VM_CLOUD_<ŚRODOWISKO>_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`), gniazdo uniksowe albo plik tokenu i CA dla `tls://` i `tcp://`; wpis dostępnej formy podaje `połączenie`.
- `occupancy=true` wysyła do chmury każdego środowiska z dostępną formą nagłówek `{"op":"strefy"}` (limit 60 s, ponowienie nieudanego połączenia 2 razy co 1000 ms) i dopisuje wolne gniazda i kolejkę stref tego środowiska z dopiskiem `(cloud)`; każde takie wywołanie dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Wykaz pul:

```json
{}
```

```text
Sesja startuje z czystego wzorca i znika po Stop (wyniki pobierz wcześniej). Kolejka: nexus > agent. Przed Start i Exec odczytaj skill puli (Info albo VmCatalog z pool).
linux — Debian 13, gniazda 2, skill maszyna-linux
windows — Windows 11, gniazda 2, skill maszyna-windows
android — Android 15, gniazda 2, skill android-emulator
design-studio-graphics — sandbox, gniazda 2, skill vm-design-studio, grupa design-studio
design-studio-3d — sandbox, gniazda 2, skill vm-design-studio, grupa design-studio
```

Wykaz z zajętością; pula bez danych o zajętości zachowuje zapis `gniazda N`:

```json
{ "occupancy": true }
```

```text
Sesja startuje z czystego wzorca i znika po Stop (wyniki pobierz wcześniej). Kolejka: nexus > agent. Przed Start i Exec odczytaj skill puli (Info albo VmCatalog z pool).
linux — Debian 13, gniazda wolne 1/2, kolejka 0, skill maszyna-linux
windows — Windows 11, gniazda wolne 0/2, kolejka 1, skill maszyna-windows
android — Android 15, gniazda 2, skill android-emulator
design-studio-graphics — sandbox, gniazda 2, skill vm-design-studio, grupa design-studio
design-studio-3d — sandbox, gniazda 2, skill vm-design-studio, grupa design-studio
```

Opis dwóch pul z zapisem skilli:

```json
{ "pools": ["linux", "windows"] }
```

```text
linux — Debian 13: Opis maszyny Debian 13 do budowy i testów.
gniazda 2 (rezerwa 0); CPU 8, RAM 16G
limity: polecenie 2 h, wysyłka 2048 MB, wyniki 2048 MB
role (gniazda×sesja/bezczynność): nexus 2×2 h/15 min; agent 1×1 h/90 s
katalog pracy: /users/danaco/praca
opis pełny i skill maszyna-linux: $DANACO_SESSION/native/vm/pools/linux.md (430 zn.)
sekcje skilla (parametr section): Start i praca; Pułapki

windows — Windows 11: Opis maszyny Windows 11 do budowy i testów.
gniazda 2 (rezerwa 0); CPU 8, RAM 16G
limity: polecenie 2 h, wysyłka 2048 MB, wyniki 2048 MB
role (gniazda×sesja/bezczynność): nexus 2×2 h/15 min; agent 1×1 h/90 s
katalog pracy: C:\praca
opis pełny i skill maszyna-windows: $DANACO_SESSION/native/vm/pools/windows.md (423 zn.)
sekcje skilla (parametr section): Start i praca; Pułapki
```

Jedna sekcja skilla grupy pul:

```json
{ "pool": "design-studio", "section": "Pułapki" }
```

```text
## Pułapki

Uwaga na dane.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca od razu, a wynik przychodzi zdarzeniem `result`; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie czyta wykaz i zapisuje pliki opisu w katalogu sesji; kopię wykazu i skilli w pamięci podręcznej konta odświeża najwyżej co 10 min. Nie uruchamia ani nie zatrzymuje maszyn, więc nie ma podglądu ani cofania.
- Odczyt skilla puli jest warunkiem narzędzi Start i Exec tej puli: wywołanie z `pool` albo `pools` (bez `include_skill: false`) albo z `section` zapisuje odczyt w stanie sesji, a wykaz oznacza skill znacznikiem `(odczytany)`.
- Wykaz obejmuje wyłącznie pule z przydziału maszyn profilu.
- Pełny opis puli i skill maszyny trzeba przeczytać z pliku `$DANACO_SESSION/native/vm/pools/<pula>.md`; wynik podaje jego ścieżkę, rozmiar i nazwy sekcji.

## Pułapki i typowe błędy

- `ERR invalid_argument: Pole section wymaga pola pool albo pools.` — `section` bez wskazania puli; dodaj `pool`.
- `ERR invalid_argument: Nieznana pula „macos”. Pule: linux, windows, …` — nazwa spoza wykazu; komunikat wymienia dozwolone pule i grupy.
- `ERR not_found: Skill … nie ma sekcji „…”. Sekcje: …` — fragment nie pasuje do żadnego nagłówka; komunikat podaje nagłówki.
- `ERR catalog_unavailable: Wykaz maszyn … jest nieczytelny albo przydział profilu nie obejmuje żadnej puli.` — brak dostępu do maszyn w tym profilu; zgłoś to użytkownikowi.
- `occupancy` działa wyłącznie w wykazie; z `pool` albo `pools` jest pomijane. Stan jednej puli podaje jej narzędzie Status.
- `include_skill: false` nie zdejmuje wymogu odczytu skilla: Start i Exec nadal zwrócą `skill_required`.
- Wiersz `skill …: plik nieczytelny (ścieżka)` oznacza brak pliku skilla; odczyt nie został zapisany.
- Liczba `gniazda N` w wykazie bez `occupancy` to pojemność puli, a nie liczba wolnych gniazd.

## Narzędzia powiązane

- `VmLinuxInfo` — opis i skill puli `linux`; ten sam skutek co `VmCatalog` z `pool: "linux"`.
- `VmWindowsInfo` — opis i skill puli `windows`.
- `VmAndroidInfo` — opis i skill puli `android`.
- `VmDesignStudioInfo` — opis i skill pul sandboxa projektowego.
- `VmLinuxStatus` — stan jednej puli z własną sesją; `VmCatalog` podaje zajętość wszystkich pul bez danych o sesji.
- `VmLinuxStart` — uruchomienie maszyny po wyborze puli; odpowiedniki istnieją dla każdej puli.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
