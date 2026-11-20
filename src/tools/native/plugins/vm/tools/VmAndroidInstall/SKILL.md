---
name: vm-android-install
description: "Instalacja pliku APK albo AAB w urządzeniu Android z opcjonalnym uruchomieniem aplikacji i dziennikiem pakietu. Używaj, gdy pada „zainstaluj APK na emulatorze”, „wgraj nową wersję aplikacji”, „zainstaluj i uruchom”, „sprawdź, czy paczka AAB się instaluje”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmAndroidInstall
  plugin: vm
  version: "1.1.0"
---

# VmAndroidInstall — instalacja aplikacji w urządzeniu Android

## Do czego służy

`VmAndroidInstall` instaluje w urządzeniu puli `android` plik `.apk` albo `.aab` z katalogu wysłanego wcześniej przez `VmAndroidUpload`. Wynik to odpowiedź instalacji w zapisie `klucz: wartość` (na przykład `pakiet`, `wersja`, `aktywnosc`) albo `zainstalowano <plik>`, gdy klient nie zwrócił danych. Z `run: true` to samo wywołanie uruchamia aplikację i dopisuje potwierdzenie startu, a z `logcat_lines` także dziennik pakietu.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| instalacja wysłanego pliku APK albo AAB | `VmAndroidInstall` |
| instalacja i start aplikacji jednym wywołaniem | `VmAndroidInstall` z `run` |
| wysłanie pliku do urządzenia przed instalacją | `VmAndroidUpload` albo `VmAndroidStart` z `upload_dir` |
| ponowne uruchomienie zainstalowanej aplikacji | `VmAndroidRun` |
| dziennik po awarii aplikacji | `VmAndroidLogcat` |
| odinstalowanie albo czyszczenie danych pakietu | `VmAndroidExec` (`pm uninstall`, `pm clear`) |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `file` | string | tak | Nazwa pliku `.apk` albo `.aab` z wysłanego katalogu, do 4096 znaków; nie może zaczynać się od `-`. |
| `run` | boolean | nie | Uruchamia aplikację po udanej instalacji. Domyślnie `false`. |
| `package` | string | nie | Nazwa pakietu do uruchomienia z `run`, gdy odpowiedź instalacji jej nie podaje; ma pierwszeństwo przed nazwą z odpowiedzi. Domyślnie nazwa z odpowiedzi instalacji. |
| `activity` | string | nie | Aktywność uruchamiana z `run`. Domyślnie aktywność startowa. |
| `logcat_lines` | integer | nie | Liczba wierszy dziennika pakietu pobieranych po udanym starcie z `run`, od 1 do 100000; wynik dostaje blok `--- dziennik pakietu ---` z wierszami od chwili startu, poziom ostrzeżeń i wyższy. Domyślnie brak: bez dziennika. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

## Przykłady

Sama instalacja (odpowiedź klienta z testów programu):

```json
{"file": "app.apk"}
```

```text
pakiet: pl.example.app
wersja: 1.2
aktywnosc: .Main
```

Instalacja, start i 20 wierszy dziennika pakietu:

```json
{"file": "app.apk", "run": true, "logcat_lines": 20}
```

```text
pakiet: pl.example.app
wersja: 1.2
aktywnosc: .Main
aktywnosc: pl.example.app/.Main
pierwszy_plan: true
--- dziennik pakietu ---
11-19 15:00:02.000 W app: wolny start (1.9 s)
```

Odpowiedź instalacji bez nazwy pakietu przy `run: true`:

```json
{"file": "app.apk", "run": true}
```

```text
ERR invalid_argument: Instalacja zakończona, ale odpowiedź nie podaje nazwy pakietu. Uruchom aplikację narzędziem VmAndroidRun z polem package.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); z dłuższego zachowywany jest początek, a koniec, gdy wynik zawiera blok dziennika pakietu albo jest błędem klienta; pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Instalacja zmienia wyłącznie urządzenie: nie ma podglądu ani cofania, `Undo` jej nie obejmuje. Według skilla maszyny instalacja zastępuje wcześniejszą wersję pakietu, a plik AAB jest instalowany z podpisem testowym.
- Limit czasu instalacji to 900 s (`DANACO_TOOLS_VM_INSTALL_TIMEOUT_S`), uruchomienia 300 s.
- Po nieudanym starcie z `run` wynik jest błędem i zawiera blok `--- dziennik pakietu ---` z ostatnimi 30 wierszami poziomu błędów; aplikacja pozostaje zainstalowana.

## Pułapki i typowe błędy

- `EXIT 1 …` z komunikatem klienta — instalacja nieudana (brak pliku w wysłanym katalogu, uszkodzony pakiet, brak sesji); przy `run: true` aplikacja nie jest uruchamiana.
- `ERR invalid_argument: Instalacja zakończona, ale odpowiedź nie podaje nazwy pakietu.` — aplikacja jest już zainstalowana; uruchom ją przez `VmAndroidRun` albo powtórz z polem `package`.
- `ERR invalid_argument: Pole file: wartość nie może zaczynać się od „-”.` — pole przyjmuje nazwę pliku, nie opcje instalatora.
- Plik musi być wcześniej wysłany: instalator szuka go w katalogu `wejscie` sesji, nie na serwerze. Po wysyłce katalogu `build/` plik `build/app.apk` ma nazwę `app.apk`.
- Wynik `zainstalowano <plik>` bez pól oznacza, że klient nie zwrócił danych pakietu; nazwę pakietu trzeba znać z projektu.
- Dwa wiersze `aktywnosc` w wyniku z `run` pochodzą z dwóch odpowiedzi: instalacji i uruchomienia.
- `ERR pool_not_assigned: Pula android nie należy do przydziału maszyn tego profilu.` — pula poza przydziałem profilu.

## Narzędzia powiązane

- `VmAndroidUpload` — wysyła plik APK albo AAB do urządzenia; instalacja działa na wysłanych plikach.
- `VmAndroidRun` — uruchamia zainstalowaną aplikację bez ponownej instalacji.
- `VmAndroidLogcat` — zwraca pełniejszy dziennik urządzenia po instalacji i starcie.
- `VmAndroidExec` — wykonuje polecenia menedżera pakietów, na przykład odinstalowanie.
