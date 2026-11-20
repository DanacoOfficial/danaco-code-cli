---
name: vm-android-upload
description: "Wysyłka katalogu z serwera do katalogu wejściowego sesji emulatora Android, przyrostowo, z wzorcami plików. Używaj, gdy pada „wyślij APK na emulator”, „wgraj katalog do maszyny”, „dośl zmienione pliki”, „zsynchronizuj źródła z maszyną”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmAndroidUpload
  plugin: vm
  version: "1.1.0"
---

# VmAndroidUpload — wysyłka katalogu do maszyny

## Do czego służy

`VmAndroidUpload` wysyła zawartość katalogu serwera `source_dir` do katalogu `wejscie` maszyny puli `android`. Narzędzie pamięta skróty treści plików wysłanych w tej sesji maszyny i przy kolejnym wywołaniu wysyła tylko pliki zmienione; pliki chronione nie są wysyłane. Wynik to jeden wiersz: `wysłano N plików (rozmiar) w <czas>`, dopiski o plikach bez zmian i pominiętych oraz ścieżka wykazu wysłanych plików w katalogu sesji.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| wysłanie katalogu do działającej sesji | `VmAndroidUpload` |
| dosłanie tylko zmienionych plików po poprawkach | `VmAndroidUpload` z tym samym `source_dir` |
| wysyłka razem ze startem sesji | `VmAndroidStart` z `upload_dir` |
| pobranie plików z maszyny na serwer | `VmAndroidGet` |
| instalacja wysłanego pakietu aplikacji | `VmAndroidInstall` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `source_dir` | string | tak | Katalog na serwerze do wysłania; ścieżka względna liczona od katalogu roboczego wywołania. |
| `replace` | boolean | nie | Kopia lustrzana: zastępuje zawartość katalogu pracy maszyny i wysyła wszystkie wybrane pliki, także niezmienione. Domyślnie `false`. |
| `include` | array<string> | nie | Wzorce glob plików do wysłania względem `source_dir`, do 100 pozycji; `*.apk` obejmuje tylko pliki najwyższego poziomu, `**/*.apk` także zagnieżdżone. Domyślnie wszystkie pliki. |
| `exclude` | array<string> | nie | Wzorce glob plików pomijanych, do 100 pozycji. Domyślnie brak. |
| `gitignore` | boolean | nie | Pomija pliki pasujące do `.gitignore` z katalogu `source_dir` (reguły negacji są ignorowane) oraz katalog `.git`; bez pliku `.gitignore` w `source_dir` nic nie jest pomijane, także `.git`. Domyślnie `false`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

## Przykłady

Wysyłka wybranych plików po zmianie treści (odpowiedź klienta z testów programu):

```json
{"source_dir": "/srv/projekt/build", "include": ["*.apk"]}
```

```text
wysłano 1 plików (14 B) w 1.2 s; wykaz: $DANACO_SESSION/native/vm/uploads/work-16.txt
```

Powtórzenie bez zmian w plikach niczego nie wysyła:

```json
{"source_dir": "/srv/projekt/build"}
```

```text
bez zmian: 0 z 1 plików do wysłania
```

Katalog, którego nie ma:

```json
{"source_dir": "/srv/projekt/nie-ma"}
```

```text
ERR invalid_argument: Katalog do wysłania nie istnieje albo nie jest katalogiem: /srv/projekt/nie-ma.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Narzędzie zapisuje wyłącznie w maszynie: nie zmienia plików serwera, więc nie ma podglądu, alarmu ani cofania; `Undo` go nie obejmuje.
- Bez `replace` pliki w maszynie o tych samych nazwach są zastępowane, pozostałe zostają. `replace: true` zastępuje całą zawartość katalogu pracy: pliki wytworzone w maszynie, których nie ma w `source_dir`, przestają istnieć.
- Wykaz wysłanych plików (`ścieżka<TAB>rozmiar`) leży w `$DANACO_SESSION/native/vm/uploads/work-N.txt`.
- Limit wysyłki to 20000 plików w `source_dir` (`DANACO_TOOLS_VM_UPLOAD_MAX_FILES`) i 1800 s (`DANACO_TOOLS_VM_TRANSFER_TIMEOUT_S`); limit rozmiaru podaje `VmAndroidInfo`.

## Pułapki i typowe błędy

- `ERR invalid_argument: Katalog do wysłania nie istnieje albo nie jest katalogiem: ….` — `source_dir` musi być katalogiem; pojedynczy plik wskaż przez katalog nadrzędny i `include`.
- `ERR too_many_files: Katalog … ma ponad 20000 plików.` — limit liczy wszystkie pliki katalogu przed filtrami; wskaż węższy `source_dir` (bez `node_modules`, katalogów budowy).
- `ERR protected_path: Ścieżka chroniona: dostęp odrzucony przez politykę.` — `source_dir` leży w obszarze chronionym.
- `bez zmian: 0 z N plików do wysłania` — nic nie wysłano, bo treść jest ta sama co przy poprzedniej wysyłce w tej sesji maszyny; gdy plik w maszynie został usunięty albo zmieniony, wymuś wysyłkę przez `replace: true`.
- `EXIT 1 …` z komunikatem klienta — wysyłka odrzucona (brak sesji, przekroczony limit rozmiaru); znaczniki wysłanych plików nie są zapisywane.
- Dopisek `chronione pominięte N` oznacza niewysłane pliki chronione (na przykład `.env`).
- Wybór i porównanie obejmują pliki zwykłe; gdy wysyłane są wszystkie, klient dostaje `source_dir` w całości, inaczej kopię wybranych plików.
- Znacznik wysyłki zależy od ścieżki względnej, nie od `source_dir`.
- `gitignore: true` bez pliku `.gitignore` wysyła także `.git`; dodaj `exclude: [".git/**"]`.
- Po wysyłce `build/` plik `build/app.apk` instaluje się jako `app.apk`.

## Narzędzia powiązane

- `VmAndroidStart` — pole `upload_dir` wysyła katalog od razu po starcie.
- `VmAndroidGet` — pobiera pliki w przeciwnym kierunku, z maszyny na serwer.
- `VmAndroidExec` — wykonuje polecenia na wysłanych plikach.
- `VmAndroidInstall` — instaluje wysłany plik APK albo AAB.
