---
name: delete
description: "Usuwanie plików i katalogów do kosza sesji w dwóch krokach: podgląd z wykazem pozycji i kontrolą odwołań pozostających w innych plikach, wykonanie planu jedną operacją, wykaz kosza i przywracanie pozycji. Używaj, gdy pada „usuń plik”, „skasuj katalog”, „posprzątaj pliki tymczasowe”, „co jest w koszu”, „przywróć usunięty plik”, oraz zawsze zamiast polecenia `rm` w terminalu."
license: "Plik LICENSE pluginu files"
metadata:
  tool: Delete
  plugin: files
  version: "1.1.0"
---

# Delete — usuwanie do kosza sesji z podglądem

## Do czego służy

`Delete` usuwa pliki i katalogi w dwóch krokach. Polecenie `plan` zwraca podgląd: identyfikator `plan-N`, liczbę pozycji, plików i rozmiar oraz odwołania do usuwanych pozycji pozostające w innych plikach. Polecenie `apply` wykonuje plan jedną operacją `op-N`: wszystko albo nic. Pozycje nie są kasowane trwale: trafiają do kosza sesji `$DANACO_SESSION/native/safety/operations/op-N/trash-<i>/`, skąd przywraca je polecenie `restore` albo narzędzie `Undo`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| usunięcie pliku, katalogu albo plików według wzorca nazw | `Delete` (`plan`, potem `apply`) |
| sprawdzenie, co jeszcze odwołuje się do pliku przed usunięciem | `Delete` z `action: "plan"` (niczego nie usuwa) |
| wykaz usuniętych pozycji sesji | `Delete` z `action: "list"` |
| przywrócenie usuniętej pozycji | `Delete` z `action: "restore"` albo `Undo` |
| usunięcie fragmentu treści, funkcji albo klucza w pliku | `Edit` |
| usunięcie komórki notatnika | `NotebookEdit` |
| cofnięcie zmiany treści pliku | `Undo` |
| wyszukanie plików do usunięcia | `SearchFile` |

## Polecenia i parametry

Polecenie wybiera parametr `action`; domyślne to `plan`.

### `plan` — podgląd usunięcia

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `paths` | array<string> | tak | Od 1 do 200 ścieżek plików i katalogów albo wzorców nazw (`*`, `**`, `?`, `{a,b}`) względem katalogu roboczego. Pozycja leżąca wewnątrz innej wskazanej pozycji jest pomijana. |
| `recursive` | boolean | nie | Zgoda na usunięcie katalogu niepustego razem z zawartością. Domyślnie `false`. |
| `on_missing` | `error`, `skip` | nie | Zachowanie przy nieistniejącej ścieżce: `error` odrzuca wywołanie, `skip` pomija pozycję. Domyślnie `error`. |
| `check_references` | boolean | nie | Wyszukuje odwołania do usuwanych pozycji w innych plikach. Domyślnie `true`. |
| `root` | string | nie | Katalog przeszukiwany w kontroli odwołań. Domyślnie korzeń repozytorium git pierwszej ścieżki albo katalog roboczy. |

Podgląd wymienia najwyżej 8 pozycji; dowiązanie jest usuwane jako dowiązanie, jego cel pozostaje.

### `apply` — wykonanie planu

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `plan_id` | string | tak | Identyfikator `plan-N` z podglądu. |
| `intended` | array<string> | nie | Pliki z pozostawionymi odwołaniami potwierdzone jako zamierzone: ścieżki względem `root` wymienione w alarmie; przy wielu pozycjach w zapisie `pozycja::plik`. |

### `restore` — przywrócenie z kosza

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `operation_id` | string | tak | Operacja usunięcia `op-N` z wyniku `apply` albo z wykazu kosza. |
| `paths` | array<string> | nie | Pozycje do przywrócenia, w zapisie z wykazu kosza. Domyślnie wszystkie pozycje operacji. |
| `force` | boolean | nie | Przywraca mimo pozycji utworzonej po usunięciu pod tą samą ścieżką; pozycja bieżąca trafia do migawki. Domyślnie `false`. |

### `list` — wykaz kosza

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `limit` | integer | nie | Najwyższa liczba pozycji, 1–500. Domyślnie 20. |
| `restored` | boolean | nie | Dołącza pozycje już przywrócone, oznaczone `[przywrócono: op-N]`. Domyślnie `false`. |

Każde polecenie przyjmuje `max_chars` (limit znaków wyniku w kontekście, domyślnie 1000).

## Zabezpieczenia usuwania

1. **Dwa kroki.** `plan` niczego nie usuwa. Plan jest jednorazowy, ważny 900 s i traci ważność po zmianie którejkolwiek pozycji (`ERR plan_stale` z nazwą pliku); `apply` wykonuje dokładnie to, co pokazał podgląd.
2. **Kontrola kompletności.** Podgląd wyszukuje w `root` odwołania do każdej usuwanej pozycji: nazwę pliku, nazwę modułu bez rozszerzenia w wierszach importu i w zapisie ścieżki oraz nazwę katalogu w zapisie ścieżki. Wynik dzieli je na kod, importy, konfigurację, dokumentację, testy i nazwy plików. Słowo o tej samej nazwie użyte poza importem i ścieżką nie jest odwołaniem.
3. **Alarm ingerencji.** Gdy odwołania istnieją, podgląd i wynik `apply` zaczyna blok `!!! ALARM: ZMIANA WYKRACZA POZA WSKAZANY CEL — ZAPIS WSTRZYMANY !!!` z wierszami `- odwołanie w src/app.ts (w. 1): miejsce użycia`, a usunięcie jest wstrzymane.
4. **Potwierdzanie elementów.** Kontynuacja wymaga `apply` z `intended` wymieniającym pliki z alarmu. Plan po alarmie pozostaje ważny. Potwierdzaj wyłącznie wtedy, gdy odwołania zostaną poprawione albo są zamierzone; w innym razie najpierw usuń odwołania narzędziem `Edit` i wykonaj podgląd ponownie.
5. **Odmowy bezwarunkowe.** Narzędzie nie usuwa: korzenia systemu plików, katalogu domowego, katalogu roboczego i jego katalogów nadrzędnych, katalogu sesji ani niczego wewnątrz niego (także projektu leżącego w katalogu sesji: `Odmowa usunięcia …: katalog sesji.`), punktu montowania, ścieżek poza katalogami dozwolonymi przez Operatora (`ERR refused_path`) ani ścieżek chronionych, łącznie z katalogiem `.git`, oraz katalogu zawierającego ścieżki chronione (`ERR protected_path`).
6. **Limity.** Plan obejmuje najwyżej 5000 plików i 1 GiB (`ERR too_large`); katalog niepusty wymaga `recursive: true`.
7. **Kosz sesji i cofanie.** Usunięcie jest przeniesieniem do kosza sesji i operacją dziennika. `restore` przywraca wszystkie albo wskazane pozycje; przywrócenie jest nową operacją i samo daje się cofnąć. To samo robi `Undo` z `operation_id`.

## Przykłady

Podgląd i wykonanie usunięcia pliku bez odwołań:

```json
{ "paths": ["scratch.txt"] }
```

```text
PODGLĄD plan-1: usunięcie do kosza sesji — pozycji 1, plików 1, 4 B
  plik /srv/app/scratch.txt
Kontrola kompletności: brak pozostałych odwołań do usuwanych pozycji.
Wykonanie: Delete action=apply plan_id=plan-1 (plan traci ważność po zmianie plików).
```

```json
{ "action": "apply", "plan_id": "plan-1" }
```

```text
op-1 usunięto do kosza sesji: pozycji 1, plików 1, 4 B
  plik /srv/app/scratch.txt
Kontrola kompletności: brak pozostałych odwołań do usuwanych pozycji.
Przywrócenie: Delete action=restore operation_id=op-1
```

Plik, do którego odwołuje się inny plik — alarm w podglądzie:

```json
{ "paths": ["src/legacy.ts"] }
```

```text
!!! ALARM: ZMIANA WYKRACZA POZA WSKAZANY CEL — ZAPIS WSTRZYMANY !!!
Cel: usunięcie /srv/app/src/legacy.ts
Elementy poza celem: 1
/srv/app/src/legacy.ts
  - odwołanie w src/app.ts (w. 1): miejsce użycia
Żaden plik nie został zmieniony. Jeżeli te zmiany są zamierzone, powtórz wywołanie z intended=["src/app.ts"]
!!!
PODGLĄD plan-2: usunięcie do kosza sesji — pozycji 1, plików 1, 36 B
  plik /srv/app/src/legacy.ts
Kontrola kompletności: pozostałe odwołania do „legacy.ts”: 1 (importy 1)
  importy: /srv/app/src/app.ts:1 [napis] import { old } from "./legacy";
Wykonanie: Delete action=apply plan_id=plan-2 z parametrem intended z alarmu (plan traci ważność po zmianie plików).
```

Wykonanie z potwierdzeniem pliku z alarmu:

```json
{ "action": "apply", "plan_id": "plan-2", "intended": ["src/app.ts"] }
```

```text
op-2 usunięto do kosza sesji: pozycji 1, plików 1, 36 B
  plik /srv/app/src/legacy.ts
Kontrola kompletności: pozostałe odwołania do „legacy.ts”: 1 (importy 1)
  importy: /srv/app/src/app.ts:1 [napis] import { old } from "./legacy";
Przywrócenie: Delete action=restore operation_id=op-2
```

Katalog niepusty:

```json
{ "paths": ["old"], "recursive": true }
```

```text
PODGLĄD plan-3: usunięcie do kosza sesji — pozycji 1, plików 2, 4 B
  katalog /srv/app/old (plików 2, 4 B)
Kontrola kompletności: brak pozostałych odwołań do usuwanych pozycji.
Wykonanie: Delete action=apply plan_id=plan-3 (plan traci ważność po zmianie plików).
```

Wykaz kosza i przywrócenie:

```json
{ "action": "list" }
```

```text
Kosz sesji: pozycji 3
op-3 22:40:09 Delete katalog /srv/app/old
op-2 22:40:09 Delete plik /srv/app/src/legacy.ts
op-1 22:40:09 Delete plik /srv/app/scratch.txt
```

```json
{ "action": "restore", "operation_id": "op-1" }
```

```text
op-4 przywrócono z kosza sesji: pozycji 1 (op-1)
  /srv/app/scratch.txt
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Do kontekstu trafia najwyżej 1000 znaków (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`. Ucięty podgląd zachowuje początek i koniec, więc alarm i wiersz `Wykonanie:` z identyfikatorem planu pozostają widoczne.
- Dwa kroki: pierwsze wywołanie (`plan`) tylko pokazuje, co zostanie usunięte; usuwa dopiero `action: "apply"` z `plan_id`.
- Alarm przed usunięciem: gdy inne pliki odwołują się do usuwanej pozycji, wynik zaczyna blok `!!! ALARM` i nic nie jest usuwane. `apply` wymaga wtedy `intended` z plikami z alarmu; plan pozostaje ważny.
- Usunięcie jest przeniesieniem do kosza sesji: przywraca je `action: "restore"` z `operation_id` albo `Undo`. Narzędzie niczego nie kasuje trwale.
- Przed usunięciem narzędzie prosi o zgodę Code CLI; odmowa daje `ERR permission_denied`.
- Zmienne Operatora ograniczają liczbę plików, rozmiar i katalogi dozwolone; żaden parametr ich nie znosi.

## Pułapki i typowe błędy

- `ERR recursive_required: Katalog niepusty wymaga recursive=true: /srv/app/old (plików 2).`
- `ERR not_found: Brak ścieżek: brak.txt. Popraw ścieżki albo użyj on_missing=skip.` Z `on_missing: "skip"` i bez żadnej istniejącej ścieżki wynik to `Bez zmian: żadna ze wskazanych ścieżek nie istnieje.`
- `ERR refused_path: Odmowa usunięcia /srv/app: katalog roboczy albo jego katalog nadrzędny.`; `ERR protected_path` dla `.git` i ścieżek chronionych.
- `apply` bez `intended` po alarmie powtarza alarm z wierszem `Plan plan-2 pozostaje ważny: powtórz action=apply z plan_id i intended.`
- `ERR plan_not_found`, `ERR plan_used`, `ERR plan_expired`, `ERR plan_stale`, `ERR plan_mismatch` (plan innego narzędzia) — wykonaj podgląd ponownie.
- `ERR not_in_trash: Operacja op-3 nie ma w koszu pozycji: /srv/app/old/a.txt. Dostępne: /srv/app/old.` — przywraca się pozycję planu (cały katalog), nie plik z jej wnętrza.
- `ERR conflict` — pod ścieżką istnieje nowsza pozycja; `force: true` przywraca mimo to. `ERR not_deletion` — operacja nie jest usunięciem.
- Ponowne `restore` tej samej operacji daje `Bez zmian: pozycje operacji op-1 zostały już przywrócone.`
- Pusty kosz daje wynik `Kosz sesji jest pusty.`; wykaz dłuższy niż `limit` kończy wiersz `… oraz N starszych (parametr limit)`.
- Kosz leży w katalogu sesji `$DANACO_SESSION`; wykaz i przywracanie obejmują wyłącznie operacje tej sesji.

## Narzędzia powiązane

- `Undo` — cofa operację usunięcia tak jak `restore` oraz każdą inną operację zmieniającą pliki.
- `Edit` — usuwa fragment treści i poprawia odwołania wskazane przez alarm.
- `SearchFile` — wyszukuje pliki i katalogi przed usunięciem.
- `SearchContent` — pokazuje pełny wykaz wystąpień nazwy, gdy kontrola odwołań wymaga oceny.
- `Bash` — polecenia terminala; usuwanie plików poleceniem `rm` zastępuje `Delete`, bo daje podgląd i kosz.
