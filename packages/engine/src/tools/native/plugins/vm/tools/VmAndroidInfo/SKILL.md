---
name: vm-android-info
description: "Opis puli emulatora Android 15 i odczyt skilla maszyny: zasoby, limity, role, katalog pracy, sekcje skilla. Zapisuje też dokumentację środowiska w formie lokalnej i chmury. Używaj, gdy pada „przetestuj aplikację na Androidzie”, „jakie limity ma emulator”, „co jest w maszynie Android”, „pokaż pułapki emulatora”, „czy ten host uruchomi maszynę lokalnie”, „jak skonfigurować chmurę maszyn”, oraz zawsze przed pierwszym `VmAndroidStart` i `VmAndroidExec` w sesji."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmAndroidInfo
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmAndroidInfo/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# VmAndroidInfo — opis puli i odczyt skilla maszyny

## Do czego służy

`VmAndroidInfo` zwraca skrócony opis puli `android` (emulator Android 15): system, gniazda, zasoby, limity, role i katalog pracy, a pełny opis razem ze skillem maszyny `android-emulator` zapisuje w pliku `$DANACO_SESSION/native/vm/pools/android.md`. Odczyt oznacza skill jako znany w bieżącej sesji; bez niego `VmAndroidStart` i `VmAndroidExec` są odrzucane. Narzędzie czyta wyłącznie wykaz maszyn na serwerze: nie uruchamia urządzenia i nie zajmuje gniazda. Zapisuje też dokumentację środowiska `android` dla formy z pola `form` (bez pola: obu form) w `$DANACO_SESSION/native/vm/guides/android[-<forma>].md` i podaje stan obu form.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| opis puli, limity, role i skill maszyny przed pierwszym startem | `VmAndroidInfo` |
| jedna sekcja skilla maszyny, na przykład pułapki, wprost w wyniku | `VmAndroidInfo` z `section` |
| bieżąca zajętość gniazd, kolejka i stan własnej sesji | `VmAndroidStatus` |
| porównanie wszystkich pul maszyn albo zajętość wielu pul jednym wywołaniem | `VmCatalog` |
| uruchomienie sesji | `VmAndroidStart` |
| treść pliku z pełnym opisem i skillem | `Read` |

## Polecenia i parametry

Narzędzie nie ma poleceń i nie przyjmuje `vm_session`: opisuje pulę, a nie sesję.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | `local`, `cloud` | nie | Forma pracy: wywołanie zapisuje dokumentację środowiska tej formy w `$DANACO_SESSION/native/vm/guides/android-<forma>.md`, a wiersz `forma wywołania` podaje ją ze źródłem `pole form`. Bez pola: dokumentacja obu form w `$DANACO_SESSION/native/vm/guides/android.md`, a forma wywołania z rejestru sesji albo z `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`). Wynik zawsze podaje stan obu form (wiersz `formy pracy` z powodami niedostępności albo szczegółami hosta lub połączenia) i nie jest błędem przy formie niedostępnej. Domyślnie brak. |
| `include_skill` | boolean | nie | Zapisuje pełny opis i skill maszyny w pliku sesji oraz oznacza skill jako odczytany. Z wartością `false` wynik zawiera sam skrót opisu, a skill nie jest oznaczany. Domyślnie `true`. |
| `section` | string | nie | Fragment nagłówka sekcji drugiego poziomu skilla, od 1 do 120 znaków, bez rozróżniania wielkości liter. Wynikiem jest treść tej sekcji zamiast opisu puli; odczyt także oznacza skill jako odczytany, niezależnie od `include_skill`. Gdy skill nie ma takiej sekcji albo katalog wzorców jest nieczytelny, wynik to rozdział dokumentacji środowiska formy wywołania (bez `form`: obu form) o pasującym nagłówku, na przykład `Kody wyjścia`; brak w obu źródłach daje `not_found` z wykazem nagłówków. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Wiersze wyniku: `pula — system: opis` (opis do 160 znaków), `gniazda N (rezerwa R); CPU …, RAM …`, `limity: polecenie …, wysyłka … MB, wyniki … MB`, `role (gniazda×sesja/bezczynność): …` (dla każdej roli liczba gniazd, najdłuższa sesja i limit bezczynności puli), `katalog pracy: …`, ścieżka pliku z liczbą znaków oraz nazwy sekcji skilla.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `android`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; `VmAndroidInfo` nie odmawia i podaje stan obu form. Pełną dokumentację obu form środowiska zapisuje `VmAndroidInfo` w `$DANACO_SESSION/native/vm/guides/android.md`.

### Forma lokalna (`local`)

- Nie wykonuje operacji maszyny i nie odmawia: wiersz `formy pracy` podaje `local dostępna (host …, runtime docker (/usr/bin/docker), cpus …, memory_mb …, disk_free_gb …, state_dir …)` albo `local niedostępna: <powody>`; zdolność sprawdza środowisko kontenerów (próba `<program> info` ważna 300 s), KVM, wątki, pamięć, wolne miejsce i programy hosta.
- Z `form: "local"` zapisuje dokumentację `$DANACO_SESSION/native/vm/guides/android-local.md`: wybór formy, rejestr sesji, zdolność hosta, stos środowiska (obraz, wzorzec, porty, katalog stanu, zasoby), limity, kody wyjścia i zmienne `DANACO_VM_LOCAL_*` z wartościami domyślnymi.
- Wymagania hosta Code CLI: `docker` albo `podman`, `/dev/kvm` z prawem odczytu i zapisu, co najmniej 4 wątki procesora, 4096 MB pamięci i 24 GB wolnego miejsca katalogu stanu; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Sprawdza chmurę bez połączenia: zapis adresu, gniazdo uniksowe (istnieje, prawo odczytu i zapisu) albo czytelny plik tokenu i CA; wiersz `formy pracy` podaje `cloud dostępna (połączenie unix:///run/danaco-vm-broker/api.sock)` albo `cloud niedostępna: brak gniazda /run/danaco-vm-broker/api.sock (DANACO_CODE_CLI_VM_CLOUD_ANDROID_ENDPOINT)`.
- Z `form: "cloud"` zapisuje dokumentację `$DANACO_SESSION/native/vm/guides/android-cloud.md`: adres i transporty, uwierzytelnienie, ramki protokołu, pole `projekt_archiwum`, rozliczenie, limity, kody wyjścia i zmienne `DANACO_VM_CLOUD_*`.
- Adres chmury `android`: `DANACO_CODE_CLI_VM_CLOUD_ANDROID_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_ANDROID_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Opis puli (wykaz testowy programu):

```json
{}
```

```text
android — Android 15: Opis maszyny Android 15 do budowy i testów.
gniazda 2 (rezerwa 0); CPU 8, RAM 16G
limity: polecenie 2 h, wysyłka 2048 MB, wyniki 2048 MB
role (gniazda×sesja/bezczynność): nexus 2×2 h/15 min; agent 1×1 h/90 s
katalog pracy: wejscie
opis pełny i skill android-emulator: $DANACO_SESSION/native/vm/pools/android.md (422 zn.)
sekcje skilla (parametr section): Start i praca; Pułapki
dokumentacja środowiska android (local, cloud): $DANACO_SESSION/native/vm/guides/android.md (91479 zn.)
formy pracy: local dostępna (host <nazwa hosta>, runtime docker (<ścieżka programu>), cpus <liczba>, memory_mb <liczba>, disk_free_gb <liczba>, state_dir <katalog stanu>/android); cloud dostępna (połączenie unix:///run/danaco-vm-broker/api.sock)
forma wywołania: local (wartość domyślna)
```

Jedna sekcja skilla (wykaz testowy programu):

```json
{"section": "Pułapki"}
```

```text
## Pułapki

Uwaga na dane.
```

Sekcja, której skill nie ma (wykaz maszyn serwera):

```json
{"section": "nie-ma-takiej"}
```

```text
ERR not_found: Skill android-emulator nie ma sekcji „nie-ma-takiej”. Sekcje: Na tym serwerze; Polecenia; Przepisy; Pułapki.
```

Dokumentacja formy chmury bez zapisu skilla; host bez KVM nie zmienia wyniku:

```json
{ "form": "cloud", "include_skill": false }
```

```text
android — Android 15: Opis maszyny Android 15 do budowy i testów.
gniazda 2 (rezerwa 0); CPU 8, RAM 16G
limity: polecenie 2 h, wysyłka 2048 MB, wyniki 2048 MB
role (gniazda×sesja/bezczynność): nexus 2×2 h/15 min; agent 1×1 h/90 s
katalog pracy: wejscie
skill android-emulator: pominięty (include_skill=false)
dokumentacja środowiska android (cloud): $DANACO_SESSION/native/vm/guides/android-cloud.md (39788 zn.)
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

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta: nie uruchamia maszyny, nie zajmuje gniazda i nie przesuwa samoczynnego zatrzymania sesji.
- Odczyt skilla zapisuje w stanie sesji znacznik, który odblokowuje `VmAndroidStart` i `VmAndroidExec` do końca sesji Code CLI; wystarcza jedno wywołanie.
- Pełny opis i skill nie trafiają do kontekstu: wynik podaje ścieżkę pliku, liczbę znaków i nazwy sekcji skilla. Plik czyta `Read`, a pojedynczą sekcję zwraca `section`.
- Forma `local` puli android wymaga na hoście Code CLI środowiska kontenerów, `/dev/kvm`, 4 procesorów, 4096 MB pamięci i 24 GB wolnego dysku (`DANACO_CODE_CLI_VM_LOCAL_ANDROID_CPUS`, `DANACO_CODE_CLI_VM_LOCAL_ANDROID_MEMORY_MB`, `DANACO_CODE_CLI_VM_LOCAL_ANDROID_DISK_GB`); brak któregoś z nich podaje stan formy w wyniku.

## Pułapki i typowe błędy

- `ERR guide_unavailable: Dokumentacja środowiska android w formie … jest nieczytelna` — brak pliku w `DANACO_CODE_CLI_TOOLS_VM_GUIDES_DIR`; zgłoś to Operatorowi.
- `ERR not_found: Skill android-emulator nie ma sekcji „…”. Sekcje: ….` — fragment nie pasuje do żadnego nagłówka; komunikat wymienia nazwy sekcji, podaj fragment jednej z nich.
- `include_skill: false` bez `section` nie oznacza skilla jako odczytanego: wynik kończy wiersz `skill android-emulator: pominięty (include_skill=false)`, a `VmAndroidStart` nadal zwraca `ERR skill_required`.
- Wiersz `skill android-emulator: plik nieczytelny (ścieżka)` oznacza brak pliku skilla na serwerze; skill nie zostaje oznaczony i sprawę trzeba zgłosić Operatorowi.
- `katalog wzorców niedostępny: …` (bez błędu) — host bez katalogu wzorców; dokumentacja środowiska zastępuje skill przed Start i Exec (poza `include_skill: false`).
- `ERR pool_not_assigned: Pula android nie należy do przydziału maszyn tego profilu.` — pula poza przydziałem; dostępne pule wypisuje `VmCatalog`.
- `ERR invalid_argument: vm_session: nieznane pole` — to narzędzie nie przyjmuje identyfikatora sesji.
- Opis puli podaje liczbę gniazd z wykazu, nie bieżącą zajętość; wolne gniazda i kolejkę pokazuje `VmAndroidStatus`.

## Narzędzia powiązane

- `VmAndroidStart` — uruchamia sesję; wymaga wcześniejszego odczytu skilla tym narzędziem.
- `VmAndroidExec` — wykonuje polecenia w maszynie; także wymaga odczytanego skilla.
- `VmAndroidStatus` — podaje bieżącą zajętość gniazd, kolejkę i stan własnej sesji.
- `VmCatalog` — wypisuje wszystkie pule maszyn i pozwala porównać je przed wyborem.
- `Read` — czyta plik pełnego opisu i skilla wskazany w wyniku.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
