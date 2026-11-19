---
name: vm-android-info
description: "Opis puli emulatora Android 15 i odczyt skilla maszyny: zasoby, limity, role, katalog pracy, sekcje skilla. Używaj, gdy pada „przetestuj aplikację na Androidzie”, „jakie limity ma emulator”, „co jest w maszynie Android”, „pokaż pułapki emulatora”, oraz zawsze przed pierwszym `VmAndroidStart` i `VmAndroidExec` w sesji."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmAndroidInfo
  plugin: vm
  version: "1.1.0"
---

# VmAndroidInfo — opis puli i odczyt skilla maszyny

## Do czego służy

`VmAndroidInfo` zwraca skrócony opis puli `android` (emulator Android 15): system, gniazda, zasoby, limity, role i katalog pracy, a pełny opis razem ze skillem maszyny `android-emulator` zapisuje w pliku `$DANACO_SESSION/native/vm/pools/android.md`. Odczyt oznacza skill jako znany w tej sesji; bez niego `VmAndroidStart` i `VmAndroidExec` są odrzucane. Narzędzie czyta wyłącznie wykaz maszyn na serwerze: nie uruchamia urządzenia i nie zajmuje gniazda.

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
| `include_skill` | boolean | nie | Zapisuje pełny opis i skill maszyny w pliku sesji oraz oznacza skill jako odczytany. Z wartością `false` wynik zawiera sam skrót opisu, a skill nie jest oznaczany. Domyślnie `true`. |
| `section` | string | nie | Fragment nagłówka sekcji drugiego poziomu skilla, od 1 do 120 znaków, bez rozróżniania wielkości liter. Wynikiem jest treść tej sekcji zamiast opisu puli; odczyt także oznacza skill jako odczytany, niezależnie od `include_skill`. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Wiersze wyniku: `pula — system: opis` (opis do 160 znaków), `gniazda N (rezerwa R); CPU …, RAM …`, `limity: polecenie …, wysyłka … MB, wyniki … MB`, `role (gniazda×sesja/bezczynność): …` (dla każdej roli liczba gniazd, najdłuższa sesja i limit bezczynności puli), `katalog pracy: …`, ścieżka pliku z liczbą znaków oraz nazwy sekcji skilla.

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

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta: nie uruchamia maszyny, nie zajmuje gniazda i nie przesuwa samoczynnego zatrzymania sesji.
- Odczyt skilla zapisuje w stanie sesji znacznik, który odblokowuje `VmAndroidStart` i `VmAndroidExec` do końca sesji Code CLI; wystarcza jedno wywołanie.
- Pełny opis i skill nie trafiają do kontekstu: wynik podaje ścieżkę pliku, liczbę znaków i nazwy sekcji skilla. Plik czyta `Read`, a pojedynczą sekcję zwraca `section`.

## Pułapki i typowe błędy

- `ERR not_found: Skill android-emulator nie ma sekcji „…”. Sekcje: ….` — fragment nie pasuje do żadnego nagłówka; komunikat wymienia nazwy sekcji, podaj fragment jednej z nich.
- `include_skill: false` bez `section` nie oznacza skilla jako odczytanego: wynik kończy wiersz `skill android-emulator: pominięty (include_skill=false)`, a `VmAndroidStart` nadal zwraca `ERR skill_required`.
- Wiersz `skill android-emulator: plik nieczytelny (ścieżka)` oznacza brak pliku skilla na serwerze; skill nie zostaje oznaczony i sprawę trzeba zgłosić Operatorowi.
- `ERR catalog_unavailable: Wykaz maszyn … jest nieczytelny albo przydział profilu nie obejmuje żadnej puli.` — brak wykazu maszyn albo pusty przydział; narzędzia maszyn nie zadziałają.
- `ERR pool_not_assigned: Pula android nie należy do przydziału maszyn tego profilu.` — pula poza przydziałem; dostępne pule wypisuje `VmCatalog`.
- `ERR invalid_argument: vm_session: nieznane pole` — to narzędzie nie przyjmuje identyfikatora sesji.
- Opis puli podaje liczbę gniazd z wykazu, nie bieżącą zajętość; wolne gniazda i kolejkę pokazuje `VmAndroidStatus`.

## Narzędzia powiązane

- `VmAndroidStart` — uruchamia sesję; wymaga wcześniejszego odczytu skilla tym narzędziem.
- `VmAndroidExec` — wykonuje polecenia w maszynie; także wymaga odczytanego skilla.
- `VmAndroidStatus` — podaje bieżącą zajętość gniazd, kolejkę i stan własnej sesji.
- `VmCatalog` — wypisuje wszystkie pule maszyn i pozwala porównać je przed wyborem.
- `Read` — czyta plik pełnego opisu i skilla wskazany w wyniku.
