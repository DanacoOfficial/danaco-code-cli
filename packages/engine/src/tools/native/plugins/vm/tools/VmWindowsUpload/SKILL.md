---
name: vm-windows-upload
description: "Wysyłka katalogu z serwera do katalogu pracy maszyny Windows, przyrostowo: kolejne wysłania obejmują tylko pliki o zmienionej treści. Używaj, gdy pada „wyślij projekt na maszynę Windows”, „skopiuj pliki do maszyny”, „zaktualizuj kod na maszynie”, „prześlij źródła”, przed poleceniem, które ma działać na plikach z serwera."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmWindowsUpload
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmWindowsUpload/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# VmWindowsUpload — wysyłka katalogu z serwera do maszyny Windows

## Do czego służy

`VmWindowsUpload` wysyła zawartość katalogu z serwera do katalogu pracy maszyny `windows` (`C:\praca`). Pierwsze wysłanie obejmuje wszystkie wybrane pliki, kolejne w tej samej sesji maszyny tylko pliki o zmienionej treści. Wynik to jeden wiersz: liczba wysłanych plików, rozmiar, czas, liczba plików bez zmian oraz ścieżka wykazu wysłanych plików w katalogu sesji.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| dostarczenie katalogu projektu do działającej maszyny Windows | `VmWindowsUpload` |
| dosłanie zmienionych plików po poprawce na serwerze | `VmWindowsUpload` (wysyła tylko zmienione) |
| wysyłka od razu przy uruchamianiu maszyny | `VmWindowsStart` z `upload_dir` |
| pobranie wyników z maszyny na serwer | `VmWindowsGet` |
| utworzenie albo zmiana pojedynczego pliku w maszynie | `VmWindowsExec` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: 1–100 znaków spośród liter, cyfr, `.`, `_`, `@`, `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI, więc wywołania bez tego pola trafiają do tej samej maszyny. |
| `source_dir` | string | tak | Katalog na serwerze do wysłania (do 4096 znaków); ścieżka względna jest liczona od katalogu roboczego wywołania. |
| `replace` | boolean | nie | Kopia lustrzana: zastępuje zawartość katalogu pracy maszyny i wysyła wszystkie wybrane pliki, także niezmienione. Domyślnie `false`. |
| `include` | array<string> | nie | Do 100 wzorców glob plików do wysłania, względem `source_dir` (na przykład `src/**`). Domyślnie wszystkie pliki. |
| `exclude` | array<string> | nie | Do 100 wzorców glob plików pomijanych. Domyślnie brak. |
| `gitignore` | boolean | nie | Pomija pliki wskazane w `.gitignore` katalogu `source_dir` (bez negacji `!`) oraz katalog `.git`; katalog `.git` pomija także bez pliku `.gitignore`. Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście (od 0); pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Wykaz wysłanych plików (`ścieżka<TAB>rozmiar` w bajtach) leży w `$DANACO_SESSION/native/vm/uploads/work-N.txt`.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `windows`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmWindowsInfo` w `$DANACO_SESSION/native/vm/guides/windows.md`.

### Forma lokalna (`local`)

- Przesył: pliki przez katalog wymiany `\\host.lan\Data` i `robocopy` do `C:\praca` (`replace=true` jako `/MIR`, bez katalogu `.srodowisko`); katalog wymiany jest czyszczony po przesyle.
- Limity: 2048 MB (`DANACO_CODE_CLI_VM_LOCAL_UPLOAD_MAX_MB`) i 20000 plików (`DANACO_CODE_CLI_VM_LOCAL_ARCHIVE_MAX_FILES`, `DANACO_CODE_CLI_TOOLS_VM_UPLOAD_MAX_FILES`); dowiązania nie są przesyłane. Limit operacji 1800 s.
- Wymagania hosta Code CLI: `docker` albo `podman`, `/dev/kvm` z prawem odczytu i zapisu, co najmniej 2 wątki procesora, 4096 MB pamięci, 64 GB wolnego miejsca katalogu stanu, programy `ssh` i `ssh-keygen`; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"przeslij","zastap":<replace>,"rozmiar":N}`, po nim N bajtów archiwum tar.gz wybranych plików; chmura rozpakowuje je w `C:\praca`.
- Limity: 2048 MB (`DANACO_CODE_CLI_VM_CLOUD_UPLOAD_MAX_MB`) i 200000 plików (`DANACO_CODE_CLI_VM_CLOUD_ARCHIVE_MAX_FILES`); dowiązania i pliki specjalne są pomijane i wymieniane w strumieniu błędów. Żądanie zmienia maszynę, więc nie jest ponawiane; brak połączenia daje kod 69 i treść `chmura <środowisko> nieosiągalna (<adres>): <powód>`.
- Adres chmury `windows`: `DANACO_CODE_CLI_VM_CLOUD_WINDOWS_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_WINDOWS_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Pierwsze wysłanie katalogu:

```json
{ "source_dir": "/projekty/app" }
```

```text
wysłano 3 plików (37 B) w 2.3 s; wykaz: $DANACO_SESSION/native/vm/uploads/work-19.txt
```

Ponowne wysłanie po zmianie jednego pliku:

```json
{ "source_dir": "/projekty/app" }
```

```text
wysłano 1 plików (16 B) w 2.3 s; bez zmian 2; wykaz: $DANACO_SESSION/native/vm/uploads/work-36.txt
```

Ponowne wysłanie bez zmian na serwerze; nic nie jest przesyłane:

```json
{ "source_dir": "/projekty/app" }
```

```text
bez zmian: 0 z 3 plików do wysłania
```

Kopia lustrzana samego katalogu `src`; katalog pracy maszyny zawiera potem wyłącznie pliki `src`:

```json
{ "source_dir": "/projekty/app", "include": ["src/**"], "replace": true }
```

```text
wysłano 1 plików (16 B) w 2.3 s; wykaz: $DANACO_SESSION/native/vm/uploads/work-37.txt
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "source_dir": "/projekty/app" }
```

```text
wysłano 3 plików (37 B) w 2.3 s; wykaz: $DANACO_SESSION/native/vm/uploads/work-19.txt
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "source_dir": "/projekty/app" }
```

```text
forma local niedostępna dla puli windows (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
- wirtualizacja KVM niedostępna: brak urządzenia /dev/kvm
forma cloud dostępna: wywołaj VmWindowsUpload ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca od razu, a wynik przychodzi zdarzeniem `result`; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie zmienia wyłącznie katalog pracy maszyny; plików na serwerze nie dotyka. Nie ma podglądu ani cofania przez `Undo`: maszyna jest odizolowana i znika po `VmWindowsStop`.
- Wysyłka jest przyrostowa w obrębie sesji maszyny: pamiętane są znaczniki treści wysłanych plików, a wysyłane są pliki nowe i zmienione.
- `replace: true` zastępuje zawartość katalogu pracy maszyny: pliki wytworzone tam wcześniej i niepobrane przepadają.
- Wymagana jest działająca sesja (`VmWindowsStart`).
- Forma `local`: pliki przechodzą przez katalog wymiany hosta (`\\host.lan\Data`) i `robocopy` do `C:\praca` (limity `DANACO_CODE_CLI_VM_LOCAL_UPLOAD_MAX_MB` i `DANACO_CODE_CLI_VM_LOCAL_ARCHIVE_MAX_FILES`).

## Pułapki i typowe błędy

- `ERR invalid_argument: source_dir: wymagane` — brak pola `source_dir`.
- `ERR invalid_argument: Katalog do wysłania nie istnieje albo nie jest katalogiem: …` — podano plik albo błędną ścieżkę; pojedynczy plik wyślij wzorcem `include`.
- `EXIT 1 …` z komunikatem klienta maszyn — wysyłka nieudana (na przykład brak sesji); znaczniki wysłanych plików nie zostały zapisane, więc ponowienie wyśle te same pliki.
- `bez zmian: 0 z N plików do wysłania` nie jest błędem. Jeżeli pliki w maszynie zostały usunięte albo zmienione poleceniem, wymuś pełną wysyłkę przez `replace: true`.
- Zwykła wysyłka przekazuje wyłącznie pliki nowe i zmienione: plik usunięty na serwerze zostaje w maszynie do wysyłki z `replace: true`.
- Bez `gitignore: true` wysyłane są także katalogi zależności i wyników budowania oraz `.git`; rozmiar wysyłki ogranicza limit puli podawany przez `VmWindowsInfo`.
- `ERR too_many_files: Katalog … ma ponad 20000 plików.` — limit liczy pliki wybrane po `include`, `exclude` i `gitignore`; zawęź wybór tymi polami albo wskaż węższy katalog.
- `include` i `exclude` są liczone względem `source_dir`, nie od katalogu roboczego.

## Narzędzia powiązane

- `VmWindowsGet` — przesył w drugą stronę: pobiera pliki z maszyny na serwer.
- `VmWindowsStart` — uruchamia sesję; z `upload_dir` wykonuje tę samą wysyłkę od razu po starcie.
- `VmWindowsExec` — wykonuje polecenia na wysłanych plikach w katalogu pracy.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
