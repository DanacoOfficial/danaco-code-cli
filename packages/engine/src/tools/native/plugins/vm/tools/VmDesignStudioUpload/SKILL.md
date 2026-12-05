---
name: vm-design-studio-upload
description: "Wysyłka katalogu z serwera do katalogu pracy sandboxa projektowego, przyrostowo, z wzorcami plików. Używaj, gdy pada „wyślij pliki do sandboxa”, „wgraj katalog do maszyny”, „dośl zmienione pliki”, „zsynchronizuj źródła z maszyną”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioUpload
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmDesignStudioUpload/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# VmDesignStudioUpload — wysyłka katalogu do maszyny

## Do czego służy

`VmDesignStudioUpload` wysyła zawartość katalogu serwera `source_dir` do katalogu `/praca` maszyny puli `design-studio`. Narzędzie pamięta skróty treści plików wysłanych w bieżącej sesji maszyny i przy kolejnym wywołaniu wysyła tylko pliki zmienione. Wynik to jeden wiersz: `wysłano N plików (rozmiar) w <czas>`, dopiski o plikach bez zmian i pominiętych oraz ścieżka wykazu wysłanych plików w katalogu sesji.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| wysłanie katalogu do działającej sesji | `VmDesignStudioUpload` |
| dosłanie tylko zmienionych plików po poprawkach | `VmDesignStudioUpload` z tym samym `source_dir` |
| wysyłka razem ze startem sesji | `VmDesignStudioStart` z `upload_dir` |
| pobranie plików z maszyny na serwer | `VmDesignStudioGet` |
| katalog projektu udostępniany przy starcie | `VmDesignStudioStart` z `project` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Profil sandboxa, którego dotyczy wywołanie; przy kilku sandboxach otwartych w tej samej sesji wskazuje właściwy. Domyślnie brak. |
| `source_dir` | string | tak | Katalog na serwerze do wysłania; ścieżka względna liczona od katalogu roboczego wywołania. |
| `replace` | boolean | nie | Kopia lustrzana: zastępuje zawartość katalogu pracy maszyny i wysyła wszystkie wybrane pliki, także niezmienione. Domyślnie `false`. |
| `include` | array<string> | nie | Wzorce glob plików do wysłania względem `source_dir`, do 100 pozycji; `*.apk` obejmuje tylko pliki najwyższego poziomu, `**/*.apk` także zagnieżdżone. Domyślnie wszystkie pliki. |
| `exclude` | array<string> | nie | Wzorce glob plików pomijanych, do 100 pozycji. Domyślnie brak. |
| `gitignore` | boolean | nie | Pomija pliki pasujące do `.gitignore` z katalogu `source_dir` (reguły negacji są ignorowane) oraz katalog `.git`; katalog `.git` jest pomijany także bez pliku `.gitignore`. Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Forma `local`: wybrane pliki przechodzą jako archiwum tar.gz przez katalog wymiany sesji na hoście; sandbox rozpakowuje w `/praca` wyłącznie zwykłe pliki i katalogi (limit `DANACO_CODE_CLI_VM_LOCAL_STUDIO_UPLOAD_MAX_MB`, domyślnie 4096 MB), a `replace=true` czyści `/praca` poza katalogiem `.podglad`. Błąd `archiwum odrzucone: pliki przekraczają limit …` wymaga zawężenia wysyłki polami `include` i `exclude`.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `design-studio`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmDesignStudioInfo` w `$DANACO_SESSION/native/vm/guides/design-studio.md`.

### Forma lokalna (`local`)

- Przesył: archiwum tar.gz zapisane w katalogu wymiany i rozpakowane przez `studio-sesja przeslij` w `/praca` (zwykłe pliki i katalogi; `replace=true` czyści `/praca` poza `.podglad`).
- Limity: 4096 MB (`DANACO_CODE_CLI_VM_LOCAL_STUDIO_UPLOAD_MAX_MB`) i 20000 plików (`DANACO_CODE_CLI_VM_LOCAL_ARCHIVE_MAX_FILES`, `DANACO_CODE_CLI_TOOLS_VM_UPLOAD_MAX_FILES`); dowiązania nie są przesyłane. Limit operacji 1800 s.
- Wymagania hosta Code CLI: `docker` albo `podman` (bez KVM), co najmniej 2 wątki procesora, 4096 MB pamięci i 20 GB wolnego miejsca katalogu stanu; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"przeslij","zastap":<replace>,"rozmiar":N}`, po nim N bajtów archiwum tar.gz wybranych plików; chmura rozpakowuje je w `/praca`.
- Limity: 2048 MB (`DANACO_CODE_CLI_VM_CLOUD_UPLOAD_MAX_MB`) i 200000 plików (`DANACO_CODE_CLI_VM_CLOUD_ARCHIVE_MAX_FILES`); dowiązania i pliki specjalne są pomijane i wymieniane w strumieniu błędów. Żądanie zmienia maszynę, więc nie jest ponawiane; brak połączenia daje kod 69 i treść `chmura <środowisko> nieosiągalna (<adres>): <powód>`.
- Adres chmury `design-studio`: `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Pierwsza wysyłka katalogu (odpowiedź klienta z testów programu):

```json
{"source_dir": "/work/projekt/strona", "profile": "web"}
```

```text
wysłano 2 plików (14 B) w 1.2 s; wykaz: $DANACO_SESSION/native/vm/uploads/work-66.txt
```

Powtórzenie bez zmian w plikach niczego nie wysyła:

```json
{"source_dir": "/work/projekt/strona"}
```

```text
bez zmian: 0 z 2 plików do wysłania
```

Po zmianie jednego pliku, z pominięciem plików HTML:

```json
{"source_dir": "/work/projekt/strona", "exclude": ["*.html"]}
```

```text
wysłano 1 plików (13 B) w 1.2 s; wykaz: $DANACO_SESSION/native/vm/uploads/work-68.txt
```

Kopia lustrzana wysyła wszystkie wybrane pliki:

```json
{"source_dir": "/work/projekt/strona", "replace": true}
```

```text
wysłano 2 plików (23 B) w 1.2 s; wykaz: $DANACO_SESSION/native/vm/uploads/work-69.txt
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "source_dir": "/work/projekt/strona", "profile": "web" }
```

```text
wysłano 2 plików (14 B) w 1.2 s; wykaz: $DANACO_SESSION/native/vm/uploads/work-66.txt
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "source_dir": "/work/projekt/strona", "profile": "web" }
```

```text
forma local niedostępna dla puli design-studio (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
forma cloud dostępna: wywołaj VmDesignStudioUpload ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Narzędzie zapisuje wyłącznie w maszynie: nie zmienia plików serwera, więc nie ma podglądu ani cofania; `Undo` go nie obejmuje.
- Bez `replace` pliki w maszynie o tych samych nazwach są zastępowane, pozostałe zostają. `replace: true` zastępuje całą zawartość katalogu pracy: pliki wytworzone w maszynie, których nie ma w `source_dir`, przestają istnieć.
- Wykaz wysłanych plików (`ścieżka<TAB>rozmiar`) leży w `$DANACO_SESSION/native/vm/uploads/work-N.txt`.
- Limit wysyłki to 20000 plików w `source_dir` (`DANACO_CODE_CLI_TOOLS_VM_UPLOAD_MAX_FILES`) i 1800 s (`DANACO_CODE_CLI_TOOLS_VM_TRANSFER_TIMEOUT_S`); limit rozmiaru podaje `VmDesignStudioInfo`.

## Pułapki i typowe błędy

- `ERR invalid_argument: Katalog do wysłania nie istnieje albo nie jest katalogiem: ….` — `source_dir` musi być katalogiem; pojedynczy plik wskaż przez katalog nadrzędny i `include`.
- `ERR too_many_files: Katalog … ma ponad 20000 plików.` — limit liczy pliki wybrane po `include`, `exclude` i `gitignore`; zawęź wybór tymi polami albo wskaż węższy `source_dir`.
- `bez zmian: 0 z N plików do wysłania` — nic nie wysłano, bo treść jest ta sama co przy poprzedniej wysyłce w bieżącej sesji maszyny; gdy plik w maszynie został usunięty albo zmieniony, wymuś wysyłkę przez `replace: true`.
- `EXIT 1 …` z komunikatem klienta — wysyłka odrzucona (brak sesji, przekroczony limit rozmiaru); znaczniki wysłanych plików nie są zapisywane.
- Wybór i porównanie obejmują pliki zwykłe; gdy wysyłane są wszystkie, klient dostaje `source_dir` w całości, inaczej kopię wybranych plików.
- Znacznik wysyłki zależy od ścieżki względnej w `/praca`, `vm_session` i profilu sandboxa, nie od `source_dir`.
- Katalog `project` startu jest udostępniany osobno; to narzędzie kopiuje pliki do `/praca`.

## Narzędzia powiązane

- `VmDesignStudioStart` — pole `upload_dir` wysyła katalog od razu po starcie.
- `VmDesignStudioGet` — pobiera pliki w przeciwnym kierunku, z maszyny na serwer.
- `VmDesignStudioExec` — wykonuje polecenia na wysłanych plikach.
- `VmDesignStudioSheet` — pokazuje arkusz podglądu po zmianie plików w `/praca`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
