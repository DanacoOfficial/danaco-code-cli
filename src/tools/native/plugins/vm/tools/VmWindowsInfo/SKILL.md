---
name: vm-windows-info
description: "Skrócony opis puli maszyn Windows (Windows 11): zasoby, limity, role i katalog pracy, z zapisem pełnego opisu i skilla maszyny w pliku sesji. Używaj, gdy pada „co jest na maszynie Windows”, „jakie limity ma maszyna”, „pokaż skill maszyny Windows”, „gdzie jest katalog pracy”, oraz zawsze raz przed pierwszym VmWindowsStart i VmWindowsExec w sesji."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmWindowsInfo
  plugin: vm
  version: "1.1.0"
---

# VmWindowsInfo — opis puli windows i skill maszyny

## Do czego służy

`VmWindowsInfo` zwraca skrócony opis puli `windows` (Windows 11): system, liczbę gniazd, zasoby, limity polecenia i przesyłu, limity ról oraz katalog pracy `C:\praca`. Pełny opis puli ze skillem maszyny (programy we wzorcu, braki, zasady pracy) zapisuje w pliku `$DANACO_SESSION/native/vm/pools/windows.md` i oznacza skill jako odczytany. Narzędzie nie dotyka maszyny i nie wymaga działającej sesji.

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
| `include_skill` | boolean | nie | Zapisuje pełny opis i skill maszyny w pliku sesji i oznacza skill jako odczytany. Wartość `false` zwraca skrót opisu zakończony wierszem `skill maszyna-windows: pominięty (include_skill=false)` i nie zdejmuje wymogu odczytu skilla. Domyślnie `true`. |
| `section` | string | nie | Fragment nagłówka sekcji skilla (bez rozróżniania wielkości liter), 1–120 znaków; wynik to treść tej sekcji zamiast opisu puli, a odczyt skilla zostaje zapisany. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście (od 0); pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Narzędzie nie ma parametru `vm_session`: opis dotyczy puli, a nie sesji maszyny. Wiersz `role (gniazda×sesja/bezczynność)` podaje dla każdej roli najwyższą liczbę gniazd, najdłuższy czas sesji i limit bezczynności tej roli. Wiersz `limity` podaje najdłuższe polecenie oraz największą wysyłkę i największe pobranie.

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

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca od razu, a wynik przychodzi zdarzeniem `result`; narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie czyta wykaz maszyn i zapisuje plik opisu w katalogu sesji; kopię wykazu i skilli w pamięci podręcznej konta odświeża najwyżej co 10 min. Nie ma podglądu zmiany ani cofania.
- Odczyt skilla jest warunkiem `VmWindowsStart` i `VmWindowsExec`: zapisuje go wywołanie bez `include_skill: false` albo z `section`. Odczyt obowiązuje do końca sesji Code CLI.
- Wynik podaje ścieżkę pliku pełnego opisu, jego rozmiar i nagłówki sekcji skilla; treść trzeba przeczytać z pliku albo pobrać parametrem `section`.
- Wywołanie nie liczy się jako użycie maszyny: nie przesuwa terminu samoczynnego zatrzymania sesji.

## Pułapki i typowe błędy

- `ERR not_found: Skill maszyna-windows nie ma sekcji „…”. Sekcje: …` — fragment nie pasuje do żadnego nagłówka; użyj nagłówka z komunikatu.
- `ERR pool_not_assigned: Pula windows nie należy do przydziału maszyn tego profilu.` — profil nie ma dostępu do tej puli; wybierz inną z `VmCatalog`.
- `ERR catalog_unavailable: Wykaz maszyn … jest nieczytelny …` — wykaz maszyn jest niedostępny; zgłoś to użytkownikowi.
- `include_skill: false` nie zdejmuje wymogu odczytu: `VmWindowsStart` nadal zwróci `skill_required`.
- Wiersz `skill maszyna-windows: plik nieczytelny (ścieżka)` oznacza brak pliku skilla; odczyt nie został zapisany.
- Wynik nie mówi, czy gniazdo jest wolne: `gniazda N` to pojemność puli. Zajętość podaje `VmWindowsStatus`.
- Sam wynik to skrót; zasady pracy na maszynie są w pliku pełnego opisu.

## Narzędzia powiązane

- `VmCatalog` — wykaz wszystkich pul i opis kilku pul naraz; z `pool: "windows"` daje ten sam wynik i ten sam zapis odczytu skilla.
- `VmWindowsStatus` — bieżąca zajętość gniazd, kolejka i stan własnej sesji.
- `VmWindowsStart` — uruchamia maszynę; wymaga wcześniejszego odczytu skilla.
- `VmWindowsExec` — wykonuje polecenia w maszynie; wymaga wcześniejszego odczytu skilla.
