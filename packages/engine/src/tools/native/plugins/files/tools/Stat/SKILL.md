---
name: stat
description: "Metadane wielu ścieżek jednym wywołaniem: istnienie, typ, rozmiar, czas zmiany, prawa, skrót sha256, liczba wierszy, kodowanie, końce wierszy, ochrona, stan git i liczba symboli. Używaj, gdy pada „czy ten plik istnieje”, „ile waży”, „kiedy był zmieniany”, „podaj sha256”, „czy plik się zmienił od ostatniego odczytu”, oraz przed odczytem dużego pliku i przed zapisem z `expect_sha256`."
license: "Plik LICENSE pluginu files"
metadata:
  tool: Stat
  plugin: files
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/files/tools/Stat/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Stat — metadane ścieżek bez czytania treści

## Do czego służy

`Stat` zwraca metadane od 1 do 200 ścieżek albo wzorców glob w jednym wywołaniu, bez przekazywania treści plików do kontekstu. Dla jednej ścieżki wynik to jeden wiersz `ścieżka<TAB>wartości`; dla wielu pierwszy wiersz podaje wspólny katalog, liczbę ścieżek, sumę rozmiarów, liczbę brakujących oraz nazwy kolumn, a kolejne wiersze mają ścieżki względne. Ścieżka nieistniejąca ma wartość `missing` (z kolumną `exists`: `no`) i nie kończy wywołania błędem.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| czy ścieżka istnieje, jaki ma typ, rozmiar, czas zmiany, prawa | `Stat` |
| skrót sha256 pliku przed zapisem z `expect_sha256` albo do porównania z wcześniejszym odczytem | `Stat` z `hash: true` albo kolumną `sha256` |
| liczba wierszy, kodowanie i końce wierszy przed odczytem dużego pliku | `Stat` z kolumnami `lines`, `encoding`, `eol` |
| treść pliku, zakres wierszy, symbol, sekcja | `Read` |
| wykaz plików według nazwy albo wzorca w drzewie katalogów | `SearchFile` |
| pełny stan repozytorium | `GitStatus` (kolumna `git` w `Stat` podaje wyłącznie stan wskazanych ścieżek) |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `paths` | array<string> | tak | Ścieżki albo wzorce glob, od 1 do 200 pozycji. Ścieżka względna jest liczona od katalogu roboczego wywołania. |
| `columns` | array<string> | nie | Kolumny wyniku w podanej kolejności: `exists`, `type`, `size`, `mtime`, `mode`, `account`, `symlink`, `sha256`, `lines`, `encoding`, `eol`, `protected`, `git`, `symbols`; najwyżej 14. Domyślnie `type`, `size`, `mtime`. |
| `hash` | boolean | nie | Dopisuje kolumnę `sha256`: 12 znaków w tekście, pełny skrót w danych strukturalnych. Domyślnie `false`. |
| `known` | object | nie | Znane skróty `{ścieżka: początek sha256}`; plik o zgodnym skrócie ma w wierszu znak `=`. Domyślnie brak. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | Szczegółowość wyniku. Domyślnie `normal`. |
| `format` | `text`, `json` | nie | Postać wyniku. `json` zwraca obiekt `{"paths": [...], "etag": "…"}`, w którym wartości kolumn są napisami. Domyślnie `text`. |
| `fields` | array<string> | nie | Pola najwyższego poziomu obiektu w postaci `json` (`paths`, `etag`); pozostałe są pomijane; najwyżej 30. Domyślnie wszystkie. |
| `unchanged_since` | string | nie | Etag poprzedniego wyniku, od 6 do 64 znaków; zgodny daje potwierdzenie bez treści, niezgodny wiersz `@ etag=…` i pełny wynik. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Wartości kolumn: `type` to `file`, `dir`, `link` (dowiązanie symboliczne, opisane bez podążania za nim) albo `other`; `symlink` to cel dowiązania albo `-`; `size` w bajtach; `mtime` w zapisie `2026-09-28T03:21:23Z`; `mode` ósemkowo (`644`); `account` w zapisie `konto:grupa`; `git` to `clean`, `modified`, `untracked`, `ignored` albo `-` poza repozytorium.

## Przykłady

Trzy ścieżki, w tym jedna nieistniejąca:

```json
{ "paths": ["/etc/hosts", "/etc/hostname", "/etc/brak.txt"] }
```

```text
/etc/ · 3 ścieżki, 258B, brak: 1 · type size mtime
hosts	file	245	2026-11-05T21:26:40Z
hostname	file	13	2026-09-28T03:21:23Z
brak.txt	missing
```

Jedna ścieżka z wybranymi kolumnami, w tym skrótem treści:

```json
{ "paths": ["/etc/hostname"], "columns": ["type", "size", "lines", "eol", "sha256"] }
```

```text
/etc/hostname	file	13	1	LF	7c0827f2c879
```

Wzorzec glob z jedną kolumną:

```json
{ "paths": ["/etc/host*"], "columns": ["size"] }
```

```text
/etc/ · 6 ścieżek, 1.4K · size
host.conf	92
hostid	4
hostname	13
hosts	245
hosts.allow	411
hosts.deny	711
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` o tym samym identyfikatorze. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); wynik ucięty kończy się wierszem `[pominięto N zn.; pełny wynik: …]`, a pełny wynik zawsze leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta: nie zmienia plików, więc nie ma podglądu zmiany ani cofania.
- Kolumna `git` uruchamia jedno polecenie `git status` na repozytorium; kolumny domyślne korzystają wyłącznie z metadanych systemu plików.

## Pułapki i typowe błędy

- `ERR invalid_argument: paths: co najmniej 1 elem.` — pusta lista `paths`; podaj od 1 do 200 pozycji.
- `ERR invalid_argument: columns[0]: dozwolone: exists, type, …` — nazwa kolumny spoza listy; nazwy są angielskie, małymi literami.
- Wzorzec bez trafień nie jest błędem: wynik to `brak ścieżek pasujących do wzorców`.
- Ścieżka względna jest liczona od katalogu roboczego wywołania, nie od katalogu repozytorium; plik istniejący gdzie indziej wraca jako `missing`. Przy wątpliwości podawaj ścieżkę bezwzględną.
- `fields` wybiera pola najwyższego poziomu (`paths`, `etag`), a nie kolumny; kolumny zawęża `columns`. Wywołanie z `fields: ["path", "size"]` zwraca `{}`.
- Wynik dla katalogu opisuje sam katalog (`dir`), bez jego zawartości; zawartość podaje `SearchFile`.

## Narzędzia powiązane

- `Read` — treść pliku; `Stat` podaje wcześniej rozmiar i liczbę wierszy, co pozwala dobrać zakres odczytu.
- `SearchFile` — wykaz plików według nazwy; `Stat` uzupełnia go metadanymi wybranych ścieżek.
- `GitStatus` — stan całego repozytorium; `Stat` z kolumną `git` odpowiada tylko o wskazanych ścieżkach.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
