---
name: edit
description: "Zmiana fragmentu istniejącego pliku: zamiana tekstu dopasowanego odpornie na różnice wcięć i białych znaków, zamiana zakresu wierszy, wstawienie przy kotwicy, zmiana wskazanej funkcji, klucza albo sekcji, zamiana identyfikatora świadoma składni oraz zmiana wielu plików w dwóch krokach z podglądem, z alarmem przed naruszeniem treści poza celem, samoczynnym wycofaniem i cofaniem. Używaj, gdy pada „popraw ten wiersz”, „zamień X na Y”, „zmień funkcję”, „wstaw import”, „zmień we wszystkich plikach”, „usuń tę metodę”."
license: "Plik LICENSE pluginu files"
metadata:
  tool: Edit
  plugin: files
  version: "1.1.0"
---

# Edit — zmiana fragmentu pliku z kontrolą wpływu

## Do czego służy

`Edit` zmienia część istniejącego pliku: zamienia `old_string` na `new_string`, zastępuje zakres wierszy, wstawia tekst przy kotwicy albo zmienia element wskazany strukturalnie (funkcję, klucz, sekcję, komórkę). Polecenie `plan` przygotowuje podgląd zmiany wielu plików albo usunięcia elementu, a `apply` wykonuje go jedną operacją. Wynik zaczyna wiersz `OK /ścieżka:wiersze +dodane -usunięte sha=<12 znaków> op=op-N`, po nim najwyżej 6 wierszy różnicy (`-12 stara`, `+12 nowa`).

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| poprawka fragmentu, wiersza albo bloku w istniejącym pliku | `Edit` |
| zmiana wewnątrz jednej funkcji, sekcji albo klucza bez ryzyka dla reszty pliku | `Edit` z `target` |
| ta sama zamiana w wielu plikach | `Edit` z `action: "plan"`, potem `action: "apply"` |
| usunięcie całej funkcji, klasy, klucza albo sekcji | `Edit` z `action: "plan"` i `target` z pustym `new_string` |
| nowy plik albo wymiana całej treści | `Write` |
| komórki notatnika `.ipynb` | `NotebookEdit` |
| zmiana nazwy symbolu razem z odwołaniami w projekcie | `CodeRename` |
| usunięcie pliku albo katalogu | `Delete` |
| cofnięcie wykonanej zmiany | `Undo` |

## Polecenia i parametry

Polecenie wybiera parametr `action`; domyślne to `edit`. Schemat nie oznacza parametrów poleceń `edit` i `plan` jako wymaganych; polecenie `apply` wymaga `plan_id`.

### `edit` — zmiana jednego pliku

Wywołanie podaje `file_path` oraz jeden sposób zmiany: `old_string` z `new_string`, `line_range`, `insert_after` albo `insert_before`, `at_line`, `target` bez `old_string`, listę `edits` albo `undo`.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `file_path` | string | nie | Ścieżka pliku; wymagana w `edit`. |
| `old_string` | string | nie | Fragment do zastąpienia. Pusty napis w nieistniejącym pliku tworzy plik z treścią `new_string`. |
| `new_string` | string | nie | Tekst zastępczy albo wstawiany; pusty napis usuwa fragment. Wymagany przy każdej zmianie. |
| `replace_all` | boolean | nie | Zastępuje wszystkie dopasowania; wyklucza `occurrence`. Domyślnie `false`. |
| `occurrence` | integer | nie | Numer dopasowania do zastąpienia, od 1. |
| `expected_count` | integer | nie | Wymagana liczba dopasowań; inna liczba odrzuca zmianę (`ERR count_mismatch` z wykazem wierszy). |
| `in_lines` | array<integer> | nie | Zakres wierszy `[od, do]`, w którym szukany jest `old_string`. Domyślnie cały plik albo granice `target`. |
| `whitespace` | `exact`, `trailing`, `indent`, `normalize` | nie | Tolerancja białych znaków: `exact` znak w znak, `trailing` pomija spacje końcowe, `indent` także wcięcia, `normalize` także białe znaki wewnątrz wiersza. Domyślnie `normalize`. |
| `regex` | boolean | nie | `old_string` jest wyrażeniem regularnym, `new_string` może zawierać grupy `$1` albo `\1`; wyklucza `whitespace`. Domyślnie `false`. |
| `line_range` | array<integer> | nie | Zakres wierszy `[od, do]` zastępowany przez `new_string`. |
| `insert_after`, `insert_before` | string | nie | Wiersz kotwicy, po którym albo przed którym wstawiany jest `new_string`. |
| `at_line` | integer | nie | Numer wiersza: pozycja wstawienia albo zawężenie kotwicy. |
| `target` | object | nie | Cel strukturalny: `{symbol}` (`Klasa.metoda`), `{key}` (`a.b[0].c` w JSON, YAML, TOML), `{section}` (`Tytuł > Podtytuł`) albo `{cell}` (komórka notatnika). Z `old_string` wyszukiwanie odbywa się wyłącznie w granicach celu; bez `old_string` zamieniany jest cały element (dla klucza: wartość); `new_string` dostaje wcięcie elementu i jednostkę wcięcia pliku, a komentarz nad symbolem zostaje, gdy `new_string` nie zaczyna się komentarzem. |
| `scope` | `code`, `comments`, `strings`, `all` | nie | Strefy składni objęte zamianą. Domyślnie `code` przy `replace_all` identyfikatora w pliku kodu, w pozostałych przypadkach `all`. |
| `whole_identifier` | boolean | nie | Dopasowuje wyłącznie cały identyfikator (`user` nie trafia w `userName`). Domyślnie `true` przy `replace_all` identyfikatora. |
| `on_missing` | `error`, `skip` | nie | Zachowanie przy braku dopasowania. Domyślnie `error`. |
| `edits` | array<object> | nie | Seria zmian jednego pliku, najwyżej 200, wszystko albo nic; pozycja ma pola pojedynczej zmiany. Wyklucza pola pojedynczej zmiany w wywołaniu. |
| `intended` | array<string> | nie | Elementy z alarmu potwierdzone jako zamierzone: ścieżka elementu albo `plik::ścieżka`. |
| `validate` | `off`, `warn`, `reject` | nie | Kontrola składni po zapisie; `reject` wycofuje zapis z nowym błędem. Domyślnie `reject`. |
| `dry_run` | boolean | nie | Podgląd `PODGLĄD … (nic nie zapisano)` z różnicą unified. Domyślnie `false`. |
| `expect_sha256` | string | nie | Oczekiwany skrót pliku, 8–64 znaki szesnastkowe; zgodny zastępuje odczyt, niezgodny odrzuca zmianę. |
| `diff` | `none`, `stat`, `unified` | nie | Różnica w wyniku. Domyślnie `stat`; `unified` przy `dry_run`. |
| `context_lines` | integer | nie | Wiersze kontekstu różnicy unified, 0–50. Domyślnie 0; 3 przy `dry_run`. |
| `undo` | string | nie | `op-N` albo `last`: przywraca poprzednią treść tak jak narzędzie `Undo`. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku. Domyślnie `normal`. |

### `plan` — podgląd zmiany wielu plików albo usunięcia elementu

Przyjmuje parametry zmiany polecenia `edit` (bez `dry_run`, `diff`, `context_lines`, `undo`) oraz zakres plików. Niczego nie zapisuje; zwraca `plan-N`, liczbę plików i zmian oraz próbkę różnic.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `file_path` | string | nie | Jeden plik planu. Plan wymaga zakresu: `file_path`, `files` albo `glob`. |
| `files` | array<string> | nie | Pliki objęte zmianą. |
| `glob` | string | nie | Wzorzec nazw plików (`src/**/*.ts`) względem `path`; najwyżej 500 plików. |
| `path` | string | nie | Katalog, względem którego rozwijany jest `glob`. Domyślnie katalog roboczy. |
| `edits` | array<object> | nie | Zmiany planu; pozycja może wskazać własny `file_path`. |
| `expected_count` | integer | nie | W planie oznacza sumę zmian we wszystkich plikach. |
| `known` | object | nie | Skróty zmienianych plików `{ścieżka: początek sha256, 8–64 znaki}`; zgodny skrót zastępuje odczyt `Read`. |
| `expect_sha256` | string | nie | Skrót dla planu jednego pliku. |

### `apply` — wykonanie planu

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `plan_id` | string | tak | Identyfikator `plan-N` z podglądu. Plan jest jednorazowy, ważny 900 s i traci ważność po zmianie któregokolwiek pliku. |

## Zabezpieczenia zmiany

1. **Odczyt przed zmianą.** Każdy zmieniany plik wymaga odczytu `Read` w bieżącej sesji albo zgodnego skrótu (`expect_sha256`, w planie także `known`). Brak odczytu daje `ERR not_read`, plik zmieniony po odczycie `ERR stale`.
2. **Adresowanie strukturalne.** `target` wskazuje element po nazwie zamiast po tekście. Granice elementu wyznacza narzędzie: element kodu obejmuje przylegające powyżej komentarze i dekoratory, klucz JSON, YAML albo TOML samą wartość, sekcja Markdown nagłówek z treścią sekcji. Zmiana z `target` nie może dotknąć niczego poza elementem bez alarmu.
3. **Dopasowanie odporne.** `old_string` nie musi zgadzać się co do wcięć, spacji końcowych, białych znaków wewnątrz wiersza ani końców wierszy. Narzędzie stosuje najściślejszy tryb, który daje trafienie, i dopisuje notę `dopasowanie: pominięto różnice białych znaków`. Tekst zastępczy dostaje wcięcie i końce wierszy pliku, także przy `target` bez `old_string` (symbol i wielowierszowa wartość klucza JSON); plik bez końcowego znaku nowego wiersza pozostaje bez niego. Odmowa następuje wyłącznie przy braku trafienia (`ERR no_match` z najbliższym fragmentem) albo niejednoznaczności (`ERR ambiguous_match` z wierszami i nazwami obejmujących elementów).
4. **Zamiana świadoma składni.** `replace_all` nazwy w pliku kodu zmienia wyłącznie całe identyfikatory w kodzie; wystąpienia w komentarzach i napisach są pomijane i policzone w wyniku (`pominięto wystąpienia: 2 w komentarzach i napisach`). Zamiana jednym krokiem bez `target`, która obejmuje więcej niż 3 elementy, wymaga potwierdzenia elementów w `intended` albo planu.
5. **Alarm ingerencji.** Celem zmiany jest element z `target`, a bez niego element obejmujący dopasowanie (`Cel: nie wskazano (przyjęto: median)`). Zmiana naruszająca inny element albo treść poza elementami (`(poza elementami)`: importy, kod luźny) wstrzymuje zapis blokiem `!!! ALARM: ZMIANA WYKRACZA POZA WSKAZANY CEL — ZAPIS WSTRZYMANY !!!`. Plik pozostaje nietknięty, także przy `dry_run`.
6. **Potwierdzanie elementów.** Alarm kończy wiersz `powtórz wywołanie z intended=["average"]`. Powtórz wywołanie z tą wartością tylko wtedy, gdy każdy wymieniony element ma zostać zmieniony albo usunięty; w innym razie zawęź zmianę (`target`, krótszy `old_string`, dokładniejszy `line_range`).
7. **Dwa kroki.** Usunięcie całego elementu (`target` z pustym `new_string`) oraz zmiana wielu plików wymagają `plan` i `apply`. Alarm i błąd składni są zgłaszane już w podglądzie; plan wtedy nie powstaje (`PLAN ODRZUCONY: …`). `apply` sprawdza skróty plików z chwili podglądu.
8. **Samoczynne wycofanie.** Po zapisie działa kontrola składni i diagnostyka serwera języka; nowy błąd przywraca treść sprzed zmiany: `WYCOFANO op-N: zapis wprowadził nowy błąd…` z wierszami `plik:wiersz:kolumna komunikat [kontroler]`. Błędy istniejące przed zmianą nie wycofują zapisu.
9. **Kontrola kompletności.** Po zamianie nazwy wynik i podgląd wymieniają odwołania pozostawione w innych plikach, z podziałem na kod, importy, konfigurację, dokumentację i testy: `Kontrola kompletności: pozostałe odwołania do „total”: 1 (dokumentacja 1)`.
10. **Cofanie.** Każda zmiana, także wieloplikowa, jest jedną operacją `op-N` z migawką. Cofa ją `Undo` albo `Edit` z `undo`. Pełna różnica: `$DANACO_SESSION/native/safety/operations/op-N/change.diff`.

## Przykłady

Fragment występuje dwa razy — odmowa z kandydatami, potem zmiana w granicach funkcji:

```json
{ "file_path": "app.ts", "old_string": "if (items.length === 0) return 0;", "new_string": "if (items.length === 0) return NaN;" }
```

```text
ERR ambiguous_match: Fragment występuje 2 razy:
  w. 11 [function average]: if (items.length === 0) return 0;
  w. 16 [function median]: if (items.length === 0) return 0; Wskaż occurrence, target albo in_lines, rozszerz fragment albo podaj replace_all=true.
```

```json
{ "file_path": "app.ts", "target": { "symbol": "median" }, "old_string": "if (items.length === 0) return 0;", "new_string": "if (items.length === 0) return NaN;" }
```

```text
OK /srv/app/app.ts:16 +1 -1 sha=4a15c31900d8 op=op-1
-16   if (items.length === 0) return 0;
+16   if (items.length === 0) return NaN;
```

Zmiana wykraczająca poza przyjęty cel:

```json
{ "file_path": "app.ts", "old_string": "  return 1;\n}\n\nexport function median(items: number[]): number {", "new_string": "  return 2;\n}\n\nexport function med(items: number[]): number {" }
```

```text
!!! ALARM: ZMIANA WYKRACZA POZA WSKAZANY CEL — ZAPIS WSTRZYMANY !!!
Cel: nie wskazano (przyjęto: median)
Elementy poza celem: 1
/srv/app/app.ts
  - function average (w. 10–13): zmieniony
Żaden plik nie został zmieniony. Jeżeli te zmiany są zamierzone, powtórz wywołanie z intended=["average"]
!!!
```

Zamiana identyfikatora w całym pliku z kontrolą kompletności:

```json
{ "file_path": "app.ts", "old_string": "total", "new_string": "sumOf", "replace_all": true }
```

```text
OK /srv/app/app.ts:4-18 +2 -2 sha=7adcff229b7e op=op-2 zamian=2
Kontrola kompletności: pozostałe odwołania do „total”: 2 (dokumentacja 2)
  dokumentacja: notes.txt:9 Wywołaj `total([1, 2])`.
  dokumentacja: NOTES.md:9 Wywołaj `total([1, 2])`.
  (ścieżki względem /srv/app)
-4 export function total(items: number[]): number {
+4 export function sumOf(items: number[]): number {
-18   return items[0] ?? total(items);
+18   return items[0] ?? sumOf(items);
pominięto wystąpienia: 2 w komentarzach i napisach
```

Nowa wartość klucza JSON:

```json
{ "file_path": "settings.json", "target": { "key": "server.port" }, "new_string": "9090" }
```

```text
OK /srv/app/settings.json:3 +1 -1 sha=cdde8ced0e84 op=op-3
-3   "server": { "port": 8080, "host": "localhost" },
+3   "server": { "port": 9090, "host": "localhost" },
```

Błąd składni wprowadzony zmianą — samoczynne wycofanie:

```json
{ "file_path": "app.ts", "old_string": "return sum;", "new_string": "return sum +;" }
```

```text
WYCOFANO op-4: zapis wprowadził nowy błąd, przywrócono treść sprzed zmiany (plików: 1).
  /srv/app/app.ts:7:15 Unexpected ; [bun]
  /srv/app/app.ts:7:15 Expression expected. [typescript-language-server]
```

Zamiana w wielu plikach w dwóch krokach:

```json
{ "action": "plan", "glob": "*.ts", "old_string": "loadConfig", "new_string": "readConfig", "replace_all": true }
```

```text
plan-1: plików 3, zmian 4 (+4 -4); nic nie zapisano — wykonanie: action=apply plan_id=plan-1
/srv/app/
  app.ts 1
  config.ts 1
  other.ts 2
@ app.ts
-1 import { loadConfig } from "./config";
+1 import { readConfig } from "./config";
@ config.ts
-1 export function loadConfig() {
+1 export function readConfig() {
@ other.ts
-1 import { loadConfig } from "./config";
-2 export const cfg = loadConfig();
+1 import { readConfig } from "./config";
+2 export const cfg = readConfig();
```

```json
{ "action": "apply", "plan_id": "plan-1" }
```

```text
OK plan-1 plików 3 zmian 4 +4 -4 op=op-5
/srv/app/
  app.ts 1
  config.ts 1
  other.ts 2
```

Usunięcie całej funkcji — podgląd planu:

```json
{ "action": "plan", "file_path": "app.ts", "edits": [ { "target": { "symbol": "median" }, "new_string": "" } ] }
```

```text
plan-2: plików 1, zmian 1 (+0 -5); nic nie zapisano — wykonanie: action=apply plan_id=plan-2
/srv/app/
  app.ts 1
@ app.ts
-15 export function median(items: number[]): number {
-16   if (items.length === 0) return NaN;
-17   const label = "total";
-18   return items[0] ?? sumOf(items);
-19 }
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Do kontekstu trafia najwyżej 1000 znaków (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Zmieniany plik wymaga odczytu `Read` w bieżącej sesji albo zgodnego `expect_sha256`.
- Dopasowanie `old_string` pomija różnice wcięć i białych znaków; styl pliku zostaje zachowany.
- Alarm przed zapisem: zmiana naruszająca element inny niż cel daje blok `!!! ALARM` i nie zmienia pliku. Zapis następuje po powtórzeniu wywołania z `intended` z ostatniego wiersza alarmu; potwierdzaj wyłącznie elementy, które mają być zmienione, w innym razie zawęź zmianę przez `target`.
- Dwa kroki: zmiana wielu plików i usunięcie elementu wymagają `action: "plan"`, a potem `action: "apply"` z `plan_id`.
- Samoczynne wycofanie: nowy błąd składni albo diagnostyki daje `WYCOFANO op-N` i przywraca treść; popraw zmianę i ponów.
- Wiersz `Kontrola kompletności: …` wymienia odwołania pozostawione w innych plikach; trzeba je poprawić osobno.
- Każdą operację `op-N` cofa `Undo`.

## Pułapki i typowe błędy

- `ERR not_read` — najpierw `Read` albo `expect_sha256`.
- `ERR ambiguous_match: Fragment występuje 2 razy` — wskaż `target`, `occurrence` albo `in_lines`, albo rozszerz fragment.
- `ERR no_match: Nie znaleziono fragmentu (tolerancja: normalize). Najbliższy fragment w. 7: return sum;` — odczytaj aktualną treść; w `edits` komunikat ma przedrostek `edits[1]:` i żadna pozycja nie jest zapisana.
- `ERR two_step_required: Usunięcie elementu median wymaga dwóch kroków.` — użyj `plan` ze zmianą w `edits`, potem `apply`.
- `ERR plan_used`, `ERR plan_stale`, `ERR plan_expired`, `ERR plan_not_found` — wykonaj podgląd ponownie.
- `ERR invalid_argument: replace_all i occurrence wykluczają się.`; `pole new_string jest wymagane.`; `Plan wymaga zakresu: file_path, files albo glob.`; `ERR no_match: Wzorzec glob … nie obejmuje żadnego pliku.`.
- `ERR count_mismatch: Dopasowań jest 8, oczekiwano 9.` z wykazem wierszy; `ERR element_not_found`; `ERR unsupported_target` (plik bez elementów strukturalnych: użyj `old_string` albo `line_range`).
- Wiersz wstawiony tuż przed funkcją albo jej komentarzem jest zmianą tej funkcji (bez alarmu).
- `target: {symbol}` bez `old_string` zostawia komentarz nad elementem, gdy `new_string` nie zaczyna się komentarzem.
- `replace_all` nazwy nie zmienia komentarzy i napisów; pełną zamianę daje `scope: "all"`.

## Narzędzia powiązane

- `Read` — odczyt wymagany przed zmianą; `symbol` i `syntax: "outline"` podają nazwy elementów dla `target`.
- `Write` — nowy plik i wymiana całej treści.
- `NotebookEdit` — komórki notatnika z zachowaniem układu pliku.
- `Undo` — cofa operację `op-N`, wykaz operacji i różnice.
- `SearchContent` — znajduje wystąpienia przed zamianą i odwołania wskazane przez kontrolę kompletności.
- `CodeRename` — zmiana nazwy symbolu razem z odwołaniami w projekcie.
