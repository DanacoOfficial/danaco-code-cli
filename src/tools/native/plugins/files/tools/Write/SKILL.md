---
name: write
description: "Zapis całej treści pliku: utworzenie, nadpisanie, dopisanie na początku albo na końcu, zapis strukturalny wartości klucza, sekcji albo symbolu oraz wsad kilku plików jedną transakcją, z alarmem przed utratą elementów, samoczynnym wycofaniem po błędzie składni i cofaniem przez `Undo`. Używaj, gdy pada „utwórz plik”, „zapisz plik”, „nadpisz treść”, „dopisz na końcu pliku”, „wygeneruj kilka plików”."
license: "Plik LICENSE pluginu files"
metadata:
  tool: Write
  plugin: files
  version: "1.1.0"
---

# Write — zapis całej treści pliku

## Do czego służy

`Write` tworzy plik, nadpisuje jego treść, dopisuje tekst na początku albo na końcu, zastępuje jeden element istniejącego pliku (wartość klucza, sekcję, symbol) albo zapisuje wsad plików jedną transakcją. Wynik to jeden wiersz na plik: `OK /ścieżka +dodane -usunięte sha=<12 znaków> op=op-N`. Przed nadpisaniem narzędzie porównuje elementy pliku sprzed zmiany i po zmianie; zapis, po którym zniknęłyby funkcje, klucze albo sekcje, jest wstrzymany alarmem i wymaga potwierdzenia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| nowy plik | `Write` z `mode: "create"` |
| wymiana całej treści istniejącego pliku | `Write` (po odczycie `Read`) |
| dopisanie wierszy na końcu albo na początku | `Write` z `mode: "append"` albo `"prepend"` |
| nowa wartość klucza albo nowa treść sekcji bez podawania reszty pliku | `Write` z `target` |
| kilka nowych plików, które mają powstać razem | `Write` z `files` |
| zmiana fragmentu, wiersza albo funkcji w istniejącym pliku | `Edit` |
| ta sama zamiana w wielu plikach | `Edit` z `action: "plan"` |
| komórki notatnika `.ipynb` | `NotebookEdit` |
| usunięcie pliku | `Delete` |

## Polecenia i parametry

Narzędzie nie ma poleceń. Wywołanie podaje `file_path` z treścią albo listę `files`; schemat nie oznacza żadnego parametru jako wymaganego.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `file_path` | string | nie | Ścieżka pliku; względna jest liczona od katalogu roboczego. Wymagany, gdy brak `files`. |
| `content` | string | nie | Treść do zapisania. Dokładnie jedno z pól `content` i `content_from`. |
| `content_from` | string | nie | Ścieżka pliku tekstowego UTF-8, którego treść zostanie zapisana. |
| `mode` | `create`, `overwrite`, `append`, `prepend` | nie | `create` odmawia, gdy plik istnieje; `overwrite` zastępuje treść albo tworzy plik; `append` i `prepend` dopisują. Domyślnie `overwrite`. |
| `target` | object | nie | Zapis strukturalny w istniejącym pliku: `{key}` (JSON, YAML, TOML, ścieżka `a.b[0].c`) zastępuje wartość klucza, `{section}` (Markdown, `Tytuł > Podtytuł`) całą sekcję z nagłówkiem, `{symbol}` (`Klasa.metoda`) cały element. Reszta pliku zostaje znak w znak. |
| `files` | array<object> | nie | Wsad od 1 do 100 plików jednej transakcji: wszystkie albo żaden. Pozycja ma pola pojedynczego zapisu (`file_path`, `content` albo `content_from`, `mode`, `target`, `mkdir_parents`, `mode_octal`, `eol`, `expect_sha256`). Wyklucza `file_path` i `content` wywołania; plik nie może wystąpić dwa razy. |
| `expect_sha256` | string | nie | Oczekiwany skrót pliku, 8–64 znaki szesnastkowe; zgodny zastępuje wcześniejszy odczyt, niezgodny odrzuca zapis. |
| `mkdir_parents` | boolean | nie | Tworzy brakujące katalogi nadrzędne. Domyślnie `false`. |
| `mode_octal` | string | nie | Prawa pliku ósemkowo (`0644`). Domyślnie prawa istniejącego pliku; nowy plik `0644`. |
| `eol` | `keep`, `lf`, `crlf` | nie | Końce wierszy. Domyślnie `keep`: plik istniejący zachowuje swoje, w tym CRLF. |
| `intended` | array<string> | nie | Najwyżej 200 elementów z alarmu potwierdzone jako zamierzone: ścieżka elementu (`average`, `server.port`, `(struktura pliku)`) albo `plik::ścieżka` we wsadzie. |
| `validate` | `off`, `warn`, `reject` | nie | Kontrola składni po zapisie (JSON, YAML, TOML, XML, kod): `reject` wycofuje zapis z nowym błędem, `warn` zapisuje i dopisuje wiersz `UWAGA składnia: …`, `off` pomija kontrolę. Domyślnie `reject`. |
| `dry_run` | boolean | nie | Podgląd `PODGLĄD … (nic nie zapisano)` z różnicą i wynikiem kontroli składni. Domyślnie `false`. |
| `diff` | `none`, `stat`, `unified` | nie | Różnica w wyniku. Domyślnie `stat`; `unified` przy `dry_run`. |
| `skip_if_identical` | boolean | nie | Treść identyczna z plikiem daje `OK … bez zmian` bez operacji; wartość `false` nie wymusza zapisu. Domyślnie `true`. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku. Domyślnie `normal`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

## Zabezpieczenia zapisu

1. **Odczyt przed zmianą.** Nadpisanie istniejącego pliku wymaga odczytu `Read` w bieżącej sesji (wystarcza `header_only`) albo zgodnego `expect_sha256`. Plik zmieniony po odczycie daje `ERR stale`. Wymóg obejmuje także `dry_run`. Plik utworzony albo zapisany w bieżącej sesji przez `Write` nie wymaga ponownego odczytu.
2. **Adresowanie strukturalne.** `target` ogranicza zapis do jednego elementu: narzędzie samo wyznacza jego granice, więc treść poza elementem nie może zostać naruszona. Komentarz kończący wiersz klucza YAML i TOML zostaje.
3. **Alarm ingerencji.** Nadpisanie porównuje elementy pliku (funkcje, klasy, metody, klucze, sekcje). Elementy zmienione są celem zapisu; każdy element, który znika, wstrzymuje zapis blokiem `!!! ALARM: ZMIANA WYKRACZA POZA WSKAZANY CEL — ZAPIS WSTRZYMANY !!!` z wykazem `- function average (w. 9–12): usunięty`. Plik pozostaje nietknięty. Alarm zgłasza też `(struktura pliku)`, gdy plik po zmianie przestaje się parsować, i `(utrata treści)`, gdy elementy pozostające z nazwy tracą znaczną część wierszy.
4. **Potwierdzanie elementów.** Ostatni wiersz alarmu podaje gotową wartość: `powtórz wywołanie z intended=["average","Report"]`. Powtórz to samo wywołanie z `intended` wyłącznie wtedy, gdy każdy wymieniony element ma rzeczywiście zniknąć. Alarm może wystąpić ponownie z nową pozycją; kolejne wywołanie podaje wszystkie potwierdzone pozycje naraz.
5. **Samoczynne wycofanie.** Po zapisie działa kontrola składni i diagnostyka serwera języka. Nowy błąd, którego nie było przed zmianą, wycofuje zapis: `WYCOFANO op-N: zapis wprowadził nowy błąd, przywrócono treść sprzed zmiany (plików: 1).` z wierszami `plik:wiersz:kolumna komunikat [kontroler]`. Operacja zostaje w wykazie `Undo` ze stanem `[wycofana samoczynnie]`.
6. **Transakcja.** Wsad `files` jest jedną operacją `op-N`: błąd dowolnego pliku przywraca pliki już zapisane. Zapis każdego pliku jest atomowy; zachowane są BOM, końce wierszy, końcowy znak nowego wiersza i prawa pliku.
7. **Cofanie.** Każdy zapis ma migawkę treści sprzed zmiany. `Undo` z `operation_id: "op-N"` przywraca poprzednią treść, a plik utworzony przenosi do kosza sesji. Pełna różnica operacji leży w `$DANACO_SESSION/native/safety/operations/op-N/change.diff`.

## Przykłady

Nowy plik:

```json
{ "file_path": "new.txt", "content": "pierwszy\ndrugi\n", "mode": "create" }
```

```text
OK /srv/app/new.txt +2 -0 sha=db8636f255c1 op=op-1
```

Nadpisanie, które usunęłoby dwa elementy pliku (plik odczytany wcześniej narzędziem `Read`):

```json
{ "file_path": "app.ts", "content": "import { loadConfig } from \"./config\";\n\nexport function total(items: number[]): number {\n  return items.reduce((a, b) => a + b, 0);\n}\n" }
```

```text
!!! ALARM: ZMIANA WYKRACZA POZA WSKAZANY CEL — ZAPIS WSTRZYMANY !!!
Cel: zapis treści; elementy znikające z pliku wymagają potwierdzenia
Elementy poza celem: 2
/srv/app/app.ts
  - function average (w. 9–12): usunięty
  - class Report (w. 14–19): usunięty
Żaden plik nie został zmieniony. Jeżeli te zmiany są zamierzone, powtórz wywołanie z intended=["average","Report"]
!!!
```

Zapis strukturalny wartości klucza ze skrótem zamiast odczytu:

```json
{ "file_path": "settings.json", "target": { "key": "server.port" }, "content": "9090", "expect_sha256": "98e720932ac0" }
```

```text
OK /srv/app/settings.json +1 -1 sha=cdde8ced0e84 op=op-2
```

Wsad dwóch plików jedną operacją:

```json
{ "files": [ { "file_path": "a/one.txt", "content": "1\n", "mkdir_parents": true }, { "file_path": "a/two.txt", "content": "2\n", "mkdir_parents": true } ] }
```

```text
OK /srv/app/a/one.txt +1 -0 sha=4355a46b19d3 op=op-3
OK /srv/app/a/two.txt +1 -0 sha=53c234e5e847 op=op-3
```

Podgląd bez zapisu:

```json
{ "file_path": "settings.json", "content": "{\n  \"name\": \"demo\",\n  \"server\": { \"port\": 9091, \"host\": \"localhost\" },\n  \"debug\": false\n}\n", "dry_run": true }
```

```text
PODGLĄD /srv/app/settings.json +1 -1 90 B, składnia OK (nic nie zapisano)
--- /srv/app/settings.json
+++ /srv/app/settings.json
@@ -1,5 +1,5 @@
 {
   "name": "demo",
-  "server": { "port": 9090, "host": "localhost" },
+  "server": { "port": 9091, "host": "localhost" },
   "debug": false
 }
```

Błąd składni w nowym pliku Pythona — zapis wycofany samoczynnie (początek wyniku):

```json
{ "file_path": "x.py", "content": "def f(:\n  pass\n" }
```

```text
WYCOFANO op-4: zapis wprowadził nowy błąd, przywrócono treść sprzed zmiany (plików: 1).
  /srv/app/x.py:1:7 invalid syntax [python3]
  /srv/app/x.py:1:6 "(" was not closed [pyright-langserver]
  /srv/app/x.py:1:7 Expected parameter name [pyright-langserver]
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Do kontekstu trafia najwyżej 1000 znaków (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Nadpisanie istniejącego pliku wymaga wcześniejszego odczytu `Read` w bieżącej sesji albo zgodnego `expect_sha256`.
- Alarm przed zapisem: gdy z pliku zniknęłyby funkcje, klucze albo sekcje, wynik zaczyna blok `!!! ALARM`, a plik pozostaje nietknięty. Zapis następuje dopiero po powtórzeniu wywołania z `intended` z ostatniego wiersza alarmu. Potwierdzaj wyłącznie elementy, które mają zniknąć; w innym razie popraw treść.
- Samoczynne wycofanie: nowy błąd składni albo diagnostyki po zapisie daje `WYCOFANO op-N` i przywraca treść sprzed zmiany. Popraw treść i zapisz ponownie.
- Podgląd bez zapisu daje `dry_run: true`. Każdą operację `op-N` cofa `Undo`; plik utworzony trafia wtedy do kosza sesji.
- Wynik `OK … bez zmian` oznacza treść identyczną z plikiem: operacja nie powstała.

## Pułapki i typowe błędy

- `ERR not_read: Plik nie został odczytany …: … Odczytaj plik narzędziem Read albo podaj expect_sha256.` — dotyczy także `dry_run`.
- `ERR stale: Plik ma sha256 f01bc111fdce, oczekiwano 00000000` — plik zmienił się; odczytaj aktualną treść.
- `ERR exists: Plik już istnieje` — `mode: "create"` nie nadpisuje; użyj `overwrite` albo `Edit`.
- `ERR not_found: Brak katalogu nadrzędnego: … Podaj mkdir_parents=true.` Ten sam kod zwraca `target` na pliku nieistniejącym: `Zapis strukturalny wymaga istniejącego pliku: …`.
- `ERR invalid_argument: Podaj dokładnie jedno z pól content i content_from.`; `Lista files wyklucza pola file_path i content.`
- `ERR element_not_found: Brak elementu brak. Dostępne: name, server, server.port, server.host, debug.` — `target` nie tworzy nowego klucza; dodaj go narzędziem `Edit`.
- `ERR permission_denied`, `ERR outside_scope`, `ERR read_only`, `ERR protected_path`, `ERR too_large` — odmowa zgody, zapis poza korzeniami Operatora, plik bez prawa zapisu, ścieżka chroniona, plik ponad limit zmiany.
- Nadpisanie krótszą treścią uruchamia alarm; nie dopisuj `intended` odruchowo — do zmiany fragmentu służy `Edit`.
- `content` w zapisie `target` z `section` zawiera wiersz nagłówka sekcji; z `key` samą wartość w zapisie pliku (napis JSON w cudzysłowach).

## Narzędzia powiązane

- `Edit` — zmiana fragmentu istniejącego pliku; `Write` wymienia całą treść albo jeden element.
- `Read` — odczyt wymagany przed nadpisaniem; nagłówek podaje `sha256` dla `expect_sha256`.
- `NotebookEdit` — zmiany notatników `.ipynb` na poziomie komórek.
- `Undo` — cofa operację `op-N` z wyniku, także wsad plików.
- `Delete` — usuwa pliki do kosza sesji; `Write` niczego nie usuwa.
- `Stat` — podaje skrót i istnienie pliku przed zapisem bez czytania treści.
