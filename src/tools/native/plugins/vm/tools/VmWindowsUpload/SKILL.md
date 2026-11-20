---
name: vm-windows-upload
description: "Wysyłka katalogu z serwera do katalogu pracy maszyny Windows, przyrostowo: kolejne wysłania obejmują tylko pliki o zmienionej treści. Używaj, gdy pada „wyślij projekt na maszynę Windows”, „skopiuj pliki do maszyny”, „zaktualizuj kod na maszynie”, „prześlij źródła”, przed poleceniem, które ma działać na plikach z serwera."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmWindowsUpload
  plugin: vm
  version: "1.1.0"
---

# VmWindowsUpload — wysyłka katalogu z serwera do maszyny Windows

## Do czego służy

`VmWindowsUpload` wysyła zawartość katalogu z serwera do katalogu pracy maszyny `windows` (`C:\praca`). Pierwsze wysłanie obejmuje wszystkie wybrane pliki, kolejne w tej samej sesji maszyny tylko pliki o zmienionej treści. Wynik to jeden wiersz: liczba wysłanych plików, rozmiar, czas, liczba plików bez zmian i pominiętych plików chronionych oraz ścieżka wykazu wysłanych plików w katalogu sesji.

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
| `vm_session` | string | nie | Identyfikator sesji maszyny: 1–100 znaków spośród liter, cyfr, `.`, `_`, `@`, `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI, więc wywołania bez tego pola trafiają do tej samej maszyny. |
| `source_dir` | string | tak | Katalog na serwerze do wysłania (do 4096 znaków); ścieżka względna jest liczona od katalogu roboczego wywołania. |
| `replace` | boolean | nie | Kopia lustrzana: zastępuje zawartość katalogu pracy maszyny i wysyła wszystkie wybrane pliki, także niezmienione. Domyślnie `false`. |
| `include` | array<string> | nie | Do 100 wzorców glob plików do wysłania, względem `source_dir` (np. `src/**`). Domyślnie wszystkie pliki. |
| `exclude` | array<string> | nie | Do 100 wzorców glob plików pomijanych. Domyślnie brak. |
| `gitignore` | boolean | nie | Pomija pliki wskazane w `.gitignore` katalogu `source_dir` (bez negacji `!`) oraz katalog `.git`; katalog `.git` pomija także bez pliku `.gitignore`. Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście (od 0); pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Wykaz wysłanych plików (`ścieżka<TAB>rozmiar` w bajtach) leży w `$DANACO_SESSION/native/vm/uploads/work-N.txt`.

## Przykłady

Pierwsze wysłanie katalogu; plik `.env` jest chroniony:

```json
{ "source_dir": "/projekty/app" }
```

```text
wysłano 3 plików (37 B) w 2.3 s; chronione pominięte 1; wykaz: $DANACO_SESSION/native/vm/uploads/work-19.txt
```

Ponowne wysłanie po zmianie jednego pliku:

```json
{ "source_dir": "/projekty/app" }
```

```text
wysłano 1 plików (16 B) w 2.3 s; bez zmian 2, chronione pominięte 1; wykaz: $DANACO_SESSION/native/vm/uploads/work-36.txt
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
wysłano 1 plików (16 B) w 2.3 s; chronione pominięte 1; wykaz: $DANACO_SESSION/native/vm/uploads/work-37.txt
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca od razu, a wynik przychodzi zdarzeniem `result`; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie zmienia wyłącznie katalog pracy maszyny; plików na serwerze nie dotyka. Nie ma podglądu ani cofania przez `Undo`: maszyna jest odizolowana i znika po `VmWindowsStop`.
- Wysyłka jest przyrostowa w obrębie sesji maszyny: pamiętane są znaczniki treści wysłanych plików, a wysyłane są pliki nowe i zmienione.
- Pliki chronione (np. `.env`) nie są wysyłane; wynik podaje ich liczbę.
- `replace: true` zastępuje zawartość katalogu pracy maszyny: pliki wytworzone tam wcześniej i niepobrane przepadają.
- Wymagana jest działająca sesja (`VmWindowsStart`).

## Pułapki i typowe błędy

- `ERR invalid_argument: source_dir: wymagane` — brak pola `source_dir`.
- `ERR invalid_argument: Katalog do wysłania nie istnieje albo nie jest katalogiem: …` — podano plik albo błędną ścieżkę; pojedynczy plik wyślij wzorcem `include`.
- `EXIT 1 …` z komunikatem klienta maszyn — wysyłka nieudana (np. brak sesji); znaczniki wysłanych plików nie zostały zapisane, więc ponowienie wyśle te same pliki.
- `bez zmian: 0 z N plików do wysłania` nie jest błędem. Jeżeli pliki w maszynie zostały usunięte albo zmienione poleceniem, wymuś pełną wysyłkę przez `replace: true`.
- Zwykła wysyłka przekazuje wyłącznie pliki nowe i zmienione: plik usunięty na serwerze zostaje w maszynie do wysyłki z `replace: true`.
- Bez `gitignore: true` wysyłane są także katalogi zależności i wyników budowania oraz `.git`; rozmiar wysyłki ogranicza limit puli podawany przez `VmWindowsInfo`.
- `ERR too_many_files: Katalog … ma ponad 20000 plików.` — limit liczy pliki wybrane po `include`, `exclude` i `gitignore`, bez plików chronionych; zawęź wybór tymi polami albo wskaż węższy katalog.
- `include` i `exclude` są liczone względem `source_dir`, nie od katalogu roboczego.

## Narzędzia powiązane

- `VmWindowsGet` — przesył w drugą stronę: pobiera pliki z maszyny na serwer.
- `VmWindowsStart` — uruchamia sesję; z `upload_dir` wykonuje tę samą wysyłkę od razu po starcie.
- `VmWindowsExec` — wykonuje polecenia na wysłanych plikach w katalogu pracy.
