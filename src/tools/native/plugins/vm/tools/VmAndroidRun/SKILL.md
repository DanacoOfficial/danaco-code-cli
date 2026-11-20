---
name: vm-android-run
description: "Uruchomienie zainstalowanej aplikacji Android po nazwie pakietu, z dziennikiem pakietu po nieudanym starcie. Używaj, gdy pada „uruchom aplikację na emulatorze”, „otwórz ekran ustawień aplikacji”, „zrestartuj aplikację”, „czy aplikacja się uruchamia”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmAndroidRun
  plugin: vm
  version: "1.1.0"
---

# VmAndroidRun — uruchomienie aplikacji po nazwie pakietu

## Do czego służy

`VmAndroidRun` uruchamia w urządzeniu puli `android` aplikację o podanej nazwie pakietu, domyślnie jej aktywność startową. Wynik to odpowiedź klienta w zapisie `klucz: wartość` albo `uruchomiono <pakiet>`; z `logcat_lines` dochodzi blok `--- dziennik pakietu ---`. Gdy start się nie uda, wynik jest błędem i zawiera ostatnie 30 wierszy dziennika pakietu na poziomie błędów.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| uruchomienie zainstalowanej aplikacji | `VmAndroidRun` |
| uruchomienie wskazanej aktywności | `VmAndroidRun` z `activity` |
| instalacja i start jednym wywołaniem | `VmAndroidInstall` z `run` |
| dziennik od ostatniego uruchomienia | `VmAndroidLogcat` z `since_start` |
| sprawdzenie, co aplikacja pokazuje po starcie | `VmAndroidUi`, `VmAndroidScreenshot` |
| zatrzymanie aplikacji albo start z dodatkowymi parametrami | `VmAndroidExec` (`am force-stop`, `am start`) |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `package` | string | tak | Nazwa pakietu aplikacji, do 300 znaków, na przykład `pl.example.app`. |
| `activity` | string | nie | Aktywność do uruchomienia, na przykład `.Ustawienia`. Domyślnie aktywność startowa. |
| `logcat_lines` | integer | nie | Liczba wierszy dziennika pakietu pobieranych po udanym starcie, od 1 do 100000; wynik dostaje blok `--- dziennik pakietu ---` z wierszami od chwili startu, poziom ostrzeżeń i wyższy. Domyślnie brak: bez dziennika. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

## Przykłady

Start aplikacji (odpowiedź klienta z testów programu):

```json
{"package": "pl.example.app"}
```

```text
uruchomiono pl.example.app
```

Start wskazanej aktywności z dziennikiem pakietu:

```json
{"package": "pl.example.app", "activity": ".Ustawienia", "logcat_lines": 50}
```

```text
uruchomiono pl.example.app
--- dziennik pakietu ---
11-19 15:00:02.000 W app: wolny start (1.9 s)
```

Nieudany start; ramki stosu spoza pakietu są zastąpione licznikiem:

```json
{"package": "pl.example.app"}
```

```text
EXIT 1 1.2 s
aplikacja zakończyła pracę przy starcie
--- dziennik pakietu ---
11-19 15:00:03.000 E AndroidRuntime: FATAL EXCEPTION: main
11-19 15:00:03.000 E AndroidRuntime: java.lang.IllegalStateException: brak konfiguracji
11-19 15:00:03.000 E AndroidRuntime: 	at pl.example.app.Main.onCreate(Main.kt:27)
  … 2 ramek pominiętych
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); z dłuższego zachowywany jest koniec, a z samego potwierdzenia startu bez dziennika początek; pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Przed startem narzędzie odczytuje czas urządzenia poleceniem `date` (limit 30 s). Udany start zapisuje chwilę uruchomienia według zegara urządzenia, a gdy urządzenie nie podało czasu, według zegara serwera; od niej `VmAndroidLogcat` z `since_start` liczy wiersze dziennika.
- Uruchomienie zmienia wyłącznie stan urządzenia: nie ma podglądu ani cofania.
- Limit czasu uruchomienia to 300 s (`DANACO_TOOLS_VM_RUN_TIMEOUT_S`).

## Pułapki i typowe błędy

- `EXIT 1 …` z blokiem `--- dziennik pakietu ---` — aplikacja nie wystartowała; przyczyna jest w wierszach dziennika (wyjątek i ramki pakietu), a wiersz `… N ramek pominiętych` zastępuje ramki spoza pakietu.
- `EXIT 1 …` bez wierszy dziennika (`brak wierszy dziennika`) — zwykle zła nazwa pakietu albo aplikacja niezainstalowana; pakiety wypisuje `VmAndroidExec` z poleceniem `pm list packages`.
- Potwierdzenie startu nie oznacza, że ekran jest gotowy: stan interfejsu sprawdź przez `VmAndroidUi` albo `VmAndroidScreenshot`.
- `logcat_lines` po udanym starcie pokazuje tylko wiersze poziomu ostrzeżeń i wyższego od chwili startu; wiersze informacyjne zwraca `VmAndroidLogcat` z `level`.
- `ERR invalid_argument: Pole package: wartość nie może zaczynać się od „-”.` — to samo dotyczy `activity`.
- `ERR invalid_argument: package: wymagane` — narzędzie nie zgaduje pakietu z ostatniej instalacji.
- `ERR pool_not_assigned: Pula android nie należy do przydziału maszyn tego profilu.` — pula poza przydziałem profilu.

## Narzędzia powiązane

- `VmAndroidInstall` — instaluje aplikację i może ją uruchomić w tym samym wywołaniu.
- `VmAndroidLogcat` — zwraca dziennik urządzenia, także tylko od ostatniego uruchomienia.
- `VmAndroidUi` — podaje elementy ekranu po starcie aplikacji.
- `VmAndroidScreenshot` — zapisuje obraz ekranu po starcie.
- `VmAndroidExec` — wykonuje polecenia menedżera aktywności i pakietów.
