---
name: notebook-edit
description: "Odczyt i zmiana notatnika Jupyter `.ipynb` na poziomie komórek: zarys komórek, pełne źródła i wyjścia, zamiana źródła, zamiana tekstu w wielu komórkach, wstawienie, usunięcie, przeniesienie, kopia, czyszczenie wyjść, uzupełnienie identyfikatorów, eksport do skryptu albo Markdown, seria operacji w jednym zapisie. Używaj, gdy pada „zmień komórkę”, „dodaj komórkę do notatnika”, „usuń komórkę”, „wyczyść wyjścia”, „pokaż komórki notatnika”, „wyeksportuj notatnik do skryptu”."
license: "Plik LICENSE pluginu files"
metadata:
  tool: NotebookEdit
  plugin: files
  version: "1.1.0"
---

# NotebookEdit — komórki notatnika Jupyter

## Do czego służy

`NotebookEdit` czyta i zmienia plik `.ipynb` komórka po komórce. Odczyt zwraca zarys (`1 code id=load 2L out:1 | data = [1, 2, 3]`) albo pełne źródła wskazanych komórek z wyjściami. Zmiana zapisuje wyłącznie komórki objęte operacją: pozostałe wracają do pliku znak w znak, więc różnica w repozytorium obejmuje tylko to, co zmieniono. Wynik zmiany to `OK /ścieżka +dodane -usunięte sha=<12 znaków> op=op-N komórek=N` z wierszem na operację.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| wykaz komórek z typem, identyfikatorem i liczbą wyjść | `NotebookEdit` z `action: "read"` |
| nowa treść jednej komórki | `NotebookEdit` z `action: "replace"` |
| zamiana nazwy we wszystkich komórkach | `NotebookEdit` z `action: "replace"` i `find` |
| wstawienie, usunięcie, przeniesienie, kopia komórki | `NotebookEdit` (`insert`, `delete`, `move`, `copy`) |
| usunięcie wyjść przed rewizją | `NotebookEdit` z `action: "clear_outputs"` |
| tekst notatnika jako ciąg komórek, bez identyfikatorów | `Read` |
| zmiana pliku `.py`, `.md`, `.json` i każdego innego niż `.ipynb` | `Edit` albo `Write` |
| cofnięcie zmiany notatnika | `Undo` |

## Polecenia i parametry

Polecenie wybiera wymagany parametr `action`; polecenia domyślnego nie ma. Komórkę wskazuje `cell_id` (identyfikator z odczytu) albo `index` (numer od 0); `cell_id` jest odporny na przesunięcia po wstawieniu i usunięciu.

| Polecenie | Parametry wymagane | Parametry dodatkowe | Tryb |
|---|---|---|---|
| `read` | `file_path` | `cell_id`, `index`, `find`, `scope`, `index_range`, `cell_ids`, `view`, `outputs`, `source_max_chars`, `unchanged_since`, `format` | odczyt |
| `replace` | `file_path`, `source` | `cell_id` albo `index`; `cell_type`, `reset_outputs`; `find`, `whole_identifier` | zapis od razu; zamiana z `find` w wielu komórkach zwraca `plan_id` |
| `insert` | `file_path` | `cell_id` (nowa komórka po niej) albo `index` (pozycja), `cell_type`, `source` | zapis od razu |
| `delete` | `file_path` | `cell_id`, `index`, `cell_ids`, `index_range` | zawsze zwraca `plan_id` |
| `move` | `file_path`, `new_index` | `cell_id` albo `index` | zapis od razu |
| `copy` | `file_path` | `cell_id` albo `index`, `new_index` (domyślnie po oryginale) | zapis od razu; kopia dostaje nowy identyfikator |
| `clear_outputs` | `file_path` | `cell_id` albo `index` | jedna komórka od razu; bez wskazania wszystkie komórki i `plan_id` |
| `normalize` | `file_path` | — | nadaje brakujące identyfikatory i pola nbformat 4 |
| `export` | `file_path` | `export_format` | zapis pliku w `$DANACO_SESSION/native/files/export/`; notatnik bez zmian |
| `ops` | `file_path`, `ops` | — | lista operacji w jednym zapisie; zawsze zwraca `plan_id` |
| `apply` | `plan_id` | — | wykonuje plan z podglądu |

Polecenia zapisu (`replace`, `insert`, `move`, `copy`, `clear_outputs`, `normalize`) przyjmują także `expect_sha256`, `intended`, `validate` i `dry_run`; `ops` przyjmuje `expect_sha256`, `intended` i `validate`, a `delete` `expect_sha256` i `intended`. Każde polecenie przyjmuje `verbosity` i `max_chars`.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | string | tak | Jedno z poleceń tabeli powyżej. |
| `file_path` | string | tak, poza `apply` | Ścieżka pliku `.ipynb`. |
| `cell_id` | string | nie | Identyfikator komórki: litery, cyfry, `_` i `-`, do 64 znaków. |
| `index` | integer | nie | Numer komórki od 0; w `insert` pozycja nowej komórki. |
| `new_index` | integer | w `move` | Docelowa pozycja komórki dla `move` i `copy`. |
| `cell_type` | `code`, `markdown`, `raw` | nie | Typ komórki. Domyślnie `code` w `insert`. |
| `source` | string | w `replace` | Nowa treść komórki; w zamianie z `find` tekst zastępczy. |
| `find` | string | nie | W `read` filtr komórek zawierających tekst; w `replace` tekst zamieniany w źródłach na `source`. |
| `scope` | `source`, `outputs` | nie | Miejsce wyszukiwania `find` w odczycie. Domyślnie `source`. |
| `whole_identifier` | boolean | nie | Zamiana z `find` obejmuje wyłącznie cały identyfikator. Domyślnie `true`. |
| `reset_outputs` | boolean | nie | Czyści wyjścia i licznik wykonania zmienianej komórki kodu. Domyślnie `false`: wyjścia zostają. |
| `index_range` | array<integer> | nie | Zakres numerów komórek `[od, do]`. Domyślnie wszystkie komórki. |
| `cell_ids` | array<string> | nie | Identyfikatory komórek, najwyżej 500. Domyślnie wszystkie komórki. |
| `view` | `full`, `outline` | nie | Widok odczytu. Domyślnie `outline`; `full`, gdy wskazano komórki albo `find`. |
| `outputs` | `none`, `summary`, `text`, `full` | nie | Wyjścia w odczycie pełnym: `summary` daje `out: stream stdout 1L`, `text` treść tekstową. Domyślnie `summary`. |
| `source_max_chars` | integer | nie | Limit znaków źródła komórki w odczycie; 0 bez limitu. Domyślnie 2000. |
| `unchanged_since` | string | nie | Etag poprzedniego odczytu; zgodny daje odpowiedź bez treści. |
| `format` | `text`, `json` | nie | Postać wyniku odczytu. Domyślnie `text`. |
| `export_format` | `py`, `md` | nie | Format eksportu. Domyślnie `py`. |
| `ops` | array<object> | w `ops` | Operacje wykonywane kolejno, najwyżej 200; pozycja ma `action` (`replace`, `insert`, `delete`, `move`, `copy`, `clear_outputs`) i pola komórki o znaczeniu parametrów narzędzia. |
| `plan_id` | string | w `apply` | Identyfikator `plan-N` z podglądu. |
| `expect_sha256` | string | nie | Oczekiwany skrót pliku, 8–64 znaki szesnastkowe; niezgodny odrzuca zmianę. |
| `intended` | array<string> | nie | Elementy z alarmu potwierdzone jako zamierzone, np. `cells[2]`. |
| `validate` | `off`, `warn`, `reject` | nie | Kontrola składni; `reject` odrzuca błąd składni Pythona przed zapisem. Domyślnie `reject`. |
| `dry_run` | boolean | nie | Różnica bez zapisu. Domyślnie `false`. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku. Domyślnie `normal`. |

## Zabezpieczenia zmiany

1. **Adresowanie strukturalne.** Zmiana dotyczy komórek wskazanych identyfikatorem albo numerem; narzędzie nie przyjmuje fragmentów JSON. Komórki nietknięte zachowują wcięcia, kolejność kluczy i zapis liczb; w komórce zmienianej zachowują je pola nieobjęte zmianą.
2. **Dwa kroki.** `delete`, `ops`, `clear_outputs` bez wskazania komórki oraz `replace` z `find` w wielu komórkach zwracają podgląd `plan-N: komórek N; nic nie zapisano` z wierszem na operację. Zapis wykonuje `action: "apply"` z `plan_id`. Plan jest jednorazowy, ważny 900 s i traci ważność po zmianie pliku (`ERR plan_stale`).
3. **Alarm ingerencji.** Rozbieżność `cell_id` i `index` (identyfikator wskazuje inną komórkę niż numer) wstrzymuje zapis blokiem `!!! ALARM`; po potwierdzeniu `intended=["cells[N]"]` zmieniana jest komórka o podanym `cell_id`. Alarm powstaje też, gdy zapis zmienia pole komórki spoza celu operacji.
4. **Kontrola przed zapisem.** Błąd składni Pythona w zmienionej albo nowej komórce kodu odrzuca zmianę: `ODRZUCONO przed zapisem: błąd składni Pythona w komórce kodu, plik bez zmian.` Wiersze magii `%`, `!`, `?` i komórki `%%` są pomijane.
5. **Kontrola kompletności.** Podgląd i wynik usunięcia oraz zamiany źródła wymieniają nazwy zdefiniowane w usuwanej treści, których używają pozostałe komórki: `POZOSTAŁE UŻYCIA nazw usuniętych definicji: data — komórki 3`.
6. **Samoczynne wycofanie i cofanie.** Zapis jest operacją `op-N` z migawką; nowy błąd składni pliku po zapisie przywraca treść (`WYCOFANO op-N`). Każdą operację cofa `Undo`.

## Przykłady

Zarys notatnika:

```json
{ "action": "read", "file_path": "nb.ipynb" }
```

```text
komórek 3 etag=8a002a1bd569
0 markdown id=intro 2L | # Analiza
1 code id=load 2L out:1 | data = [1, 2, 3]
2 code id=calc 2L | total = sum(data)
```

Pełne źródło jednej komórki z wyjściem tekstowym:

```json
{ "action": "read", "file_path": "nb.ipynb", "cell_id": "load", "outputs": "text" }
```

```text
komórek 3 pokazano 1 etag=8a002a1bd569
1 code id=load 2L out:1
data = [1, 2, 3]
print(len(data))
  out: 3
```

Nowa treść komórki:

```json
{ "action": "replace", "file_path": "nb.ipynb", "cell_id": "calc", "source": "total = sum(data)\nprint(total)" }
```

```text
OK /srv/app/nb.ipynb +1 -1 sha=f02ee342fd29 op=op-1 komórek=1
  replace 2 code id=calc 2L | total = sum(data)
```

Błąd składni w komórce kodu — odrzucenie przed zapisem:

```json
{ "action": "replace", "file_path": "nb.ipynb", "cell_id": "calc", "source": "total = sum(data\n" }
```

```text
ODRZUCONO przed zapisem: błąd składni Pythona w komórce kodu, plik bez zmian.
  komórka 2 wiersz 1: '(' was never closed
```

Rozbieżność identyfikatora i numeru komórki:

```json
{ "action": "replace", "file_path": "nb.ipynb", "cell_id": "calc", "index": 1, "source": "x = 1" }
```

```text
!!! ALARM: ZMIANA WYKRACZA POZA WSKAZANY CEL — ZAPIS WSTRZYMANY !!!
Cel: komórka cell_id=calc ma numer 2, a index=1 wskazuje inną komórkę; zmiana obejmie komórkę o podanym cell_id
Elementy poza celem: 1
/srv/app/nb.ipynb
  - item cells[2]: zmieniony
Żaden plik nie został zmieniony. Jeżeli te zmiany są zamierzone, powtórz wywołanie z intended=["cells[2]"]
!!!
```

Usunięcie komórki w dwóch krokach:

```json
{ "action": "delete", "file_path": "b.ipynb", "cell_id": "load" }
```

```text
plan-3: komórek 1, usuwane wiersze źródła 2; nic nie zapisano — wykonanie: action=apply plan_id=plan-3
POZOSTAŁE UŻYCIA nazw usuniętych definicji: data — komórki 1
  delete 1 code id=load 2L out:1 | data = [1, 2, 3]
```

```json
{ "action": "apply", "plan_id": "plan-3" }
```

```text
OK /srv/app/b.ipynb +0 -19 sha=5a7c75a94f46 op=op-2 komórek=1
POZOSTAŁE UŻYCIA nazw usuniętych definicji: data — komórki 1
  delete 1 code id=load 2L out:1 | data = [1, 2, 3]
```

Zamiana nazwy we wszystkich komórkach — podgląd:

```json
{ "action": "replace", "file_path": "nb.ipynb", "find": "data", "source": "values" }
```

```text
plan-1: komórek 2; nic nie zapisano — wykonanie: action=apply plan_id=plan-1
  substitute 1 code id=load 2L out:1 | data = [1, 2, 3] ×2
  substitute 2 code id=calc 2L | total = sum(data) ×1
```

Seria operacji w jednym zapisie — podgląd:

```json
{ "action": "ops", "file_path": "nb.ipynb", "ops": [ { "action": "insert", "index": 0, "cell_type": "markdown", "source": "Wstęp" }, { "action": "replace", "cell_id": "calc", "source": "total = 0" } ] }
```

```text
plan-2: komórek 2; nic nie zapisano — wykonanie: action=apply plan_id=plan-2
  insert 0 markdown id=96dba6d1 1L | Wstęp
  replace 3 code id=calc 2L | total = sum(data)
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Do kontekstu trafia najwyżej 1000 znaków (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Najpierw `action: "read"`: zarys podaje numery i identyfikatory komórek. Odczyt tym narzędziem albo narzędziem `Read` spełnia wymóg odczytu przed zmianą; zastępuje go zgodny `expect_sha256`.
- Dwa kroki: `delete`, `ops`, `clear_outputs` wszystkich komórek i `replace` z `find` w wielu komórkach zwracają `plan-N` i niczego nie zapisują; zapis wykonuje `action: "apply"` z `plan_id`.
- Alarm przed zapisem: blok `!!! ALARM` oznacza plik nietknięty; zapis następuje po powtórzeniu wywołania z `intended` z ostatniego wiersza alarmu, o ile wymienione komórki mają zostać zmienione.
- Błąd składni Pythona w komórce kodu daje `ODRZUCONO przed zapisem`; popraw `source`.
- Zmiana źródła nie usuwa wyjść komórki; czyści je `reset_outputs: true` albo `clear_outputs`.
- Każdą operację `op-N` cofa `Undo`.

## Pułapki i typowe błędy

- `ERR invalid_argument: action: wymagane` — narzędzie nie ma polecenia domyślnego; wywołanie jest odrzucane już przy przyjęciu.
- `ERR invalid_argument: Wskaż komórkę przez cell_id albo index.`; `Narzędzie obsługuje wyłącznie pliki .ipynb.`
- `ERR cell_not_found: Brak komórki o identyfikatorze nieznana. Odczytaj notebook (action=read), aby poznać identyfikatory.`
- `ERR plan_stale: Plan plan-1 jest nieaktualny, pliki zmieniły się po podglądzie` — każda zmiana notatnika unieważnia wcześniejsze plany; wykonaj podgląd ponownie.
- `ERR not_read`, `ERR stale`, `ERR invalid_notebook`, `ERR not_found` — brak odczytu, plik zmieniony po odczycie, plik niezgodny z formatem notatnika, brak pliku.
- Numery komórek przesuwają się po `insert`, `delete`, `move` i `copy`; w kolejnych wywołaniach wskazuj komórki przez `cell_id`.
- Zmiana typu komórki (`cell_type`) i `normalize` zapisują całą komórkę na nowo; pozostałe polecenia zmieniają w tekście komórki wyłącznie pola objęte zmianą, także gdy komórka jest zapisana w jednym wierszu JSON. Nowa komórka (`insert`) w pliku, w którym każda komórka zajmuje jeden wiersz, też zajmuje jeden wiersz z separatorami pliku, a kopia (`copy`) powtarza zapis oryginału ze zmienionym identyfikatorem.
- Wynik `OK … bez zmian` oznacza, że operacja niczego nie zmieniła (np. `clear_outputs` komórki bez wyjść).

## Narzędzia powiązane

- `Read` — zwraca notatnik jako tekst komórek (`[2] code`) albo jedną komórkę parametrem `cell`; nie podaje identyfikatorów.
- `Edit` — zmienia pliki inne niż `.ipynb`; cel `{cell}` zmienia źródło komórki tekstowo.
- `Write` — zapisuje całą treść pliku; do notatnika nie nadaje się, bo nadpisuje wszystkie komórki.
- `Undo` — cofa operację `op-N` notatnika.
