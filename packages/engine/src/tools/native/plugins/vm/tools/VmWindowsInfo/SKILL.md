---
name: vm-windows-info
description: "Skrócony opis puli maszyn Windows (Windows 11): zasoby, limity, role i katalog pracy, z zapisem pełnego opisu i skilla maszyny w pliku sesji. Zapisuje też dokumentację środowiska w formie lokalnej i chmury. Używaj, gdy pada „co jest na maszynie Windows”, „jakie limity ma maszyna”, „pokaż skill maszyny Windows”, „gdzie jest katalog pracy”, „czy ten host uruchomi maszynę lokalnie”, „jak skonfigurować chmurę maszyn”, oraz zawsze raz przed pierwszym VmWindowsStart i VmWindowsExec w sesji."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmWindowsInfo
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmWindowsInfo/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# VmWindowsInfo — opis puli windows i skill maszyny

## Do czego służy

`VmWindowsInfo` zwraca skrócony opis puli `windows` (Windows 11): system, liczbę gniazd, zasoby, limity polecenia i przesyłu, limity ról oraz katalog pracy `C:\praca`. Pełny opis puli ze skillem maszyny (programy we wzorcu, braki, zasady pracy) zapisuje w pliku `$DANACO_SESSION/native/vm/pools/windows.md` i oznacza skill jako odczytany. Narzędzie nie dotyka maszyny i nie wymaga działającej sesji. Zapisuje też dokumentację środowiska `windows` dla formy z pola `form` (bez pola: obu form) w `$DANACO_SESSION/native/vm/guides/windows[-<forma>].md` i podaje stan obu form.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| zasoby, limity i katalog pracy maszyny Windows przed pierwszym użyciem | `VmWindowsInfo` |
| jedna sekcja skilla maszyny bez czytania całego pliku | `VmWindowsInfo` z `section` |
| opis kilku pul naraz albo wybór puli | `VmCatalog` |
| wolne gniazda, kolejka i stan własnej sesji | `VmWindowsStatus` |
| uruchomienie maszyny | `VmWindowsStart` |
| polecenie w działającej maszynie | `VmWindowsExec` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | `local`, `cloud` | nie | Forma pracy: wywołanie zapisuje dokumentację środowiska tej formy w `$DANACO_SESSION/native/vm/guides/windows-<forma>.md`, a wiersz `forma wywołania` podaje ją ze źródłem `pole form`. Bez pola: dokumentacja obu form w `$DANACO_SESSION/native/vm/guides/windows.md`, a forma wywołania z rejestru sesji albo z `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`). Wynik zawsze podaje stan obu form (wiersz `formy pracy` z powodami niedostępności albo szczegółami hosta lub połączenia) i nie jest błędem przy formie niedostępnej. Domyślnie brak. |
| `include_skill` | boolean | nie | Zapisuje pełny opis i skill maszyny w pliku sesji i oznacza skill jako odczytany. Wartość `false` zwraca skrót opisu zakończony wierszem `skill maszyna-windows: pominięty (include_skill=false)` i nie zdejmuje wymogu odczytu skilla. Domyślnie `true`. |
| `section` | string | nie | Fragment nagłówka sekcji skilla (bez rozróżniania wielkości liter), 1–120 znaków; wynik to treść tej sekcji zamiast opisu puli, a odczyt skilla zostaje zapisany. Gdy skill nie ma takiej sekcji albo katalog wzorców jest nieczytelny, wynik to rozdział dokumentacji środowiska formy wywołania (bez `form`: obu form) o pasującym nagłówku, na przykład `Kody wyjścia`; brak w obu źródłach daje `not_found` z wykazem nagłówków. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście (od 0); pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Narzędzie nie ma parametru `vm_session`: opis dotyczy puli, a nie sesji maszyny. Wiersz `role (gniazda×sesja/bezczynność)` podaje dla każdej roli najwyższą liczbę gniazd, najdłuższy czas sesji i limit bezczynności tej roli. Wiersz `limity` podaje najdłuższe polecenie oraz największą wysyłkę i największe pobranie.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `windows`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; `VmWindowsInfo` nie odmawia i podaje stan obu form. Pełną dokumentację obu form środowiska zapisuje `VmWindowsInfo` w `$DANACO_SESSION/native/vm/guides/windows.md`.

### Forma lokalna (`local`)

- Nie wykonuje operacji maszyny i nie odmawia: wiersz `formy pracy` podaje `local dostępna (host …, runtime docker (/usr/bin/docker), cpus …, memory_mb …, disk_free_gb …, state_dir …)` albo `local niedostępna: <powody>`; zdolność sprawdza środowisko kontenerów (próba `<program> info` ważna 300 s), KVM, wątki, pamięć, wolne miejsce i programy hosta.
- Z `form: "local"` zapisuje dokumentację `$DANACO_SESSION/native/vm/guides/windows-local.md`: wybór formy, rejestr sesji, zdolność hosta, stos środowiska (obraz, wzorzec, porty, katalog stanu, zasoby), limity, kody wyjścia i zmienne `DANACO_VM_LOCAL_*` z wartościami domyślnymi.
- Wymagania hosta Code CLI: `docker` albo `podman`, `/dev/kvm` z prawem odczytu i zapisu, co najmniej 2 wątki procesora, 4096 MB pamięci, 64 GB wolnego miejsca katalogu stanu, programy `ssh` i `ssh-keygen`; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Sprawdza chmurę bez połączenia: zapis adresu, gniazdo uniksowe (istnieje, prawo odczytu i zapisu) albo czytelny plik tokenu i CA; wiersz `formy pracy` podaje `cloud dostępna (połączenie unix:///run/danaco-vm-broker/api.sock)` albo `cloud niedostępna: brak gniazda /run/danaco-vm-broker/api.sock (DANACO_CODE_CLI_VM_CLOUD_WINDOWS_ENDPOINT)`.
- Z `form: "cloud"` zapisuje dokumentację `$DANACO_SESSION/native/vm/guides/windows-cloud.md`: adres i transporty, uwierzytelnienie, ramki protokołu, pole `projekt_archiwum`, rozliczenie, limity, kody wyjścia i zmienne `DANACO_VM_CLOUD_*`.
- Adres chmury `windows`: `DANACO_CODE_CLI_VM_CLOUD_WINDOWS_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_WINDOWS_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Opis puli z zapisem skilla:

```json
{}
```

```text
windows — Windows 11: Opis maszyny Windows 11 do budowy i testów.
gniazda 2 (rezerwa 0); CPU 8, RAM 16G
limity: polecenie 2 h, wysyłka 2048 MB, wyniki 2048 MB
role (gniazda×sesja/bezczynność): nexus 2×2 h/15 min; agent 1×1 h/90 s
katalog pracy: C:\praca
opis pełny i skill maszyna-windows: $DANACO_SESSION/native/vm/pools/windows.md (423 zn.)
sekcje skilla (parametr section): Start i praca; Pułapki
dokumentacja środowiska windows (local, cloud): $DANACO_SESSION/native/vm/guides/windows.md (83248 zn.)
formy pracy: local dostępna (host <nazwa hosta>, runtime docker (<ścieżka programu>), cpus <liczba>, memory_mb <liczba>, disk_free_gb <liczba>, state_dir <katalog stanu>/windows); cloud dostępna (połączenie unix:///run/danaco-vm-broker/api.sock)
forma wywołania: local (wartość domyślna)
```

Jedna sekcja skilla maszyny:

```json
{ "section": "Pułapki" }
```

```text
## Pułapki

Uwaga na dane.
```

Sekcja, której skill nie ma; komunikat wymienia nagłówki:

```json
{ "section": "Sieć" }
```

```text
ERR not_found: Skill maszyna-windows nie ma sekcji „Sieć”. Sekcje: Start i praca; Pułapki.
```

Dokumentacja formy chmury bez zapisu skilla; host bez KVM nie zmienia wyniku:

```json
{ "form": "cloud", "include_skill": false }
```

```text
windows — Windows 11: Opis maszyny Windows 11 do budowy i testów.
gniazda 2 (rezerwa 0); CPU 8, RAM 16G
limity: polecenie 2 h, wysyłka 2048 MB, wyniki 2048 MB
role (gniazda×sesja/bezczynność): nexus 2×2 h/15 min; agent 1×1 h/90 s
katalog pracy: C:\praca
skill maszyna-windows: pominięty (include_skill=false)
dokumentacja środowiska windows (cloud): $DANACO_SESSION/native/vm/guides/windows-cloud.md (38536 zn.)
formy pracy: local niedostępna: wirtualizacja KVM niedostępna: brak urządzenia /dev/kvm; cloud dostępna (połączenie unix:///run/danaco-vm-broker/api.sock)
forma wywołania: cloud (pole form)
```

Rozdział dokumentacji formy lokalnej, którego skill maszyny nie ma:

```json
{ "form": "local", "section": "Kody wyjścia" }
```

```text
### 3.5 Kody wyjścia

| Kod | Warunek | Skutek | Treść |
|---|---|---|---|
| 0 | operacja udana | wynik narzędzia bez błędu | odpowiedź operacji |
…
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca od razu, a wynik przychodzi zdarzeniem `result`; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie czyta wykaz maszyn i zapisuje plik opisu w katalogu sesji; kopię wykazu i skilli w pamięci podręcznej konta odświeża najwyżej co 10 min. Nie ma podglądu zmiany ani cofania.
- Odczyt skilla jest warunkiem `VmWindowsStart` i `VmWindowsExec`: zapisuje go wywołanie bez `include_skill: false` albo z `section`. Odczyt obowiązuje do końca sesji Code CLI.
- Wynik podaje ścieżkę pliku pełnego opisu, jego rozmiar i nagłówki sekcji skilla; treść trzeba przeczytać z pliku albo pobrać parametrem `section`.
- Wywołanie nie liczy się jako użycie maszyny: nie przesuwa terminu samoczynnego zatrzymania sesji.
- Forma `local`: wiersz `formy pracy` podaje powody niedostępności hosta Code CLI (środowisko kontenerów docker albo podman, `/dev/kvm` z prawem odczytu i zapisu, wątki, pamięć, wolne miejsce katalogu stanu, programy `ssh` i `ssh-keygen`) albo host, środowisko kontenerów i katalog stanu (`DANACO_CODE_CLI_VM_LOCAL_STORAGE_DIR`).

## Pułapki i typowe błędy

- `ERR guide_unavailable: Dokumentacja środowiska windows w formie … jest nieczytelna` — brak pliku w `DANACO_CODE_CLI_TOOLS_VM_GUIDES_DIR`; zgłoś to Operatorowi.
- `ERR not_found: Skill maszyna-windows nie ma sekcji „…”. Sekcje: …` — fragment nie pasuje do żadnego nagłówka; użyj nagłówka z komunikatu.
- `ERR pool_not_assigned: Pula windows nie należy do przydziału maszyn tego profilu.` — profil nie ma dostępu do tej puli; wybierz inną z `VmCatalog`.
- `katalog wzorców niedostępny: …` (bez błędu) — host bez katalogu wzorców; dokumentacja środowiska zastępuje skill przed Start i Exec (poza `include_skill: false`).
- `include_skill: false` nie zdejmuje wymogu odczytu: `VmWindowsStart` nadal zwróci `skill_required`.
- Wiersz `skill maszyna-windows: plik nieczytelny (ścieżka)` oznacza brak pliku skilla; odczyt nie został zapisany.
- Wynik nie mówi, czy gniazdo jest wolne: `gniazda N` to pojemność puli. Zajętość podaje `VmWindowsStatus`.
- Sam wynik to skrót; zasady pracy na maszynie są w pliku pełnego opisu.

## Narzędzia powiązane

- `VmCatalog` — wykaz wszystkich pul i opis kilku pul naraz; z `pool: "windows"` daje ten sam wynik i ten sam zapis odczytu skilla.
- `VmWindowsStatus` — bieżąca zajętość gniazd, kolejka i stan własnej sesji.
- `VmWindowsStart` — uruchamia maszynę; wymaga wcześniejszego odczytu skilla.
- `VmWindowsExec` — wykonuje polecenia w maszynie; wymaga wcześniejszego odczytu skilla.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
