---
name: fetch
description: "Pobiera strony i dane spod adresów http i https i zwraca treść główną jako markdown albo jej wycinek: sekcję, akapity najtrafniejsze dla zapytania, trafienia wyrażenia regularnego, wycinek JSON, zarys, nagłówki, odnośniki, tabele lub metadane; do 10 adresów naraz, z pamięcią podręczną sesji. Używaj, gdy pada „pobierz tę stronę”, „co jest pod tym adresem”, „przeczytaj dokumentację z adresu”, „wyciągnij tabelę ze strony”, „sprawdź nagłówki odpowiedzi”, oraz gdy znasz adres źródła."
license: "Plik LICENSE pluginu web"
metadata:
  tool: Fetch
  plugin: web
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/web/tools/Fetch/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


# Fetch — pobranie strony albo danych spod adresu

## Do czego służy

`Fetch` pobiera jeden albo wiele adresów http i https i zwraca treść przygotowaną do czytania: stronę HTML jako markdown bez nawigacji, stopek i banerów, JSON w zapisie wielowierszowym, a na żądanie wycinek treści, zarys, nagłówki odpowiedzi, odnośniki, tabele albo metadane. Wynik zaczyna się wierszem `@ etag=<12 znaków>`, po którym stoi treść. Strona dłuższa niż limit znaków wraca jako zarys z rozmiarami sekcji i ścieżką pełnej treści, a kolejne wywołania z `section`, `query` albo `find` czytają ją z pamięci podręcznej sesji bez sieci.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| przeczytać stronę, dokument albo odpowiedź JSON spod znanego adresu | `Fetch` |
| wyciągnąć z długiej strony jedną sekcję albo akapity na temat | `Fetch` z `section`, `query` albo `find` |
| nagłówki odpowiedzi, przekierowanie, metadane bez treści | `Fetch` z `result_format: "headers"` albo `"meta"` |
| znaleźć adresy stron na temat, gdy adres nie jest znany | `SearchWeb` |
| pobrać plik binarny albo wysłać żądanie inną metodą niż GET i HEAD | `Bash` |
| przeczytać plik lokalny | `Read` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry. Wymagany jest `url` albo `urls`.

Adres i pobranie:

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `url` | string | tak, gdy brak `urls` | Adres http albo https; adres bez schematu dostaje `https://`. |
| `urls` | array<string>, do 10 | tak, gdy brak `url` | Adresy pobierane równolegle w jednym wyniku (razem z `url` najwyżej 10); limit znaków dzieli się między adresy. Domyślnie brak. |
| `method` | `GET`, `HEAD` | nie | `HEAD` wymaga `result_format` `headers` albo `meta`. Domyślnie `GET`. |
| `timeout_s` | number 1–300 | nie | Limit czasu pobrania jednego adresu w sekundach. Domyślnie 30. |
| `follow_redirects` | boolean | nie | Podąża za przekierowaniami z ponowną kontrolą hosta. Domyślnie `true`. |
| `retries` | integer 0–5 | nie | Liczba ponowień po błędzie sieci, statusie 429 i 5xx. Domyślnie 1. |
| `cache` | `use`, `revalidate`, `bypass`, `only` | nie | Pamięć podręczna sesji: `use` korzysta z wpisu, `revalidate` zawsze wysyła warunkowe GET, `bypass` pomija wpis, `only` nie łączy się z siecią (bez wpisu `ERR not_found`). Domyślnie `use`. |
| `headers` | object | nie | Dodatkowe nagłówki żądania `{nazwa: wartość}` z listy dozwolonej: `Accept`, `Accept-Language`, `Cache-Control`, `If-None-Match`, `If-Modified-Since`, `Range`, `Referer`, `User-Agent`. Domyślnie brak. |
| `charset` | string | nie | Wymuszone kodowanie znaków treści (np. `iso-8859-2`). Domyślnie wykrywane. |

Postać wyniku:

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `result_format` | `markdown`, `text`, `raw`, `headers`, `links`, `headings`, `meta`, `tables` | nie | `markdown`: treść ze strukturą; `text`: sam tekst; `raw`: treść bez przetwarzania; `headers`: wiersz statusu i nagłówki odpowiedzi; `links`: `tekst<TAB>adres`; `headings`: `poziom<TAB>nagłówek`; `meta`: status, typ, rozmiar, kodowanie, tytuł, język, opis; `tables`: tabele strony jako markdown. `links`, `headings` i `tables` wymagają odpowiedzi HTML. Domyślnie `markdown` (`headers` dla `HEAD`). |
| `table` | integer ≥ 1 | nie | Numer tabeli przy `result_format: "tables"`. Domyślnie wszystkie. |
| `main_only` | boolean | nie | Tylko treść główna: bez nawigacji, stopek, banerów zgody, bloków powiązanych i skryptów. Domyślnie `true`. |
| `links` | `inline`, `list`, `none` | nie | Odnośniki: w tekście (przy `query` jako przypisy numerowane), jako przypisy albo usunięte. Domyślnie `inline`. |
| `images` | `drop`, `alt` | nie | Obrazy pominięte albo zastąpione tekstem alternatywnym. Domyślnie `alt`. |
| `links_filter` | string | nie | Wyrażenie regularne zawężające odnośniki przy `result_format: "links"`. Domyślnie brak. |
| `same_host` | boolean | nie | Przy `result_format: "links"` tylko odnośniki do tego samego hosta. Domyślnie `false`. |
| `verbosity` | `quiet`, `normal`, `verbose` | nie | `quiet`: sama treść bez wiersza etag; `verbose`: dodatkowy wiersz `HTTP 200 · typ · kodowanie · N B · cache stan · N ms`. Domyślnie `normal`. |
| `format` | `text`, `json` | nie | `json` zwraca dane strukturalne z polem `text`. Domyślnie `text`. |
| `fields` | array<string>, do 30 | nie | Pola postaci `json`: `http_status`, `content_type`, `charset`, `title`, `bytes`, `redirects`, `cache`, `truncated_download`, `outlined`, `matches`, `size`, `offset`, `etag`, `text`. Domyślnie wszystkie. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Wybór treści (działa dla `result_format` `markdown`, `text` i `tables`):

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `section` | string | nie | Tekst nagłówka sekcji do zwrócenia (HTML i dokumenty markdown); reszta strony jest pomijana. Domyślnie cała strona. |
| `query` | string | nie | Zapytanie tekstowe; wynik zawiera najtrafniejsze akapity z nagłówkami ich sekcji (dopasowanie odmian słów, bez rozróżniania znaków diakrytycznych). Domyślnie brak. |
| `query_limit` | integer 1–20 | nie | Liczba akapitów wybieranych przez `query`. Domyślnie 5. |
| `find` | string, do 300 znaków | nie | Wyrażenie regularne; wynik zawiera tylko pasujące akapity z kontekstem. Domyślnie brak. |
| `find_context` | integer 0–10 | nie | Liczba akapitów kontekstu wokół trafienia `find`. Domyślnie 1. |
| `json_path` | string | nie | Wycinek odpowiedzi JSON (`items[0].name`, `data[*].id`). Domyślnie cała treść. |
| `outline_first` | boolean | nie | `true` zawsze zwraca zarys strony, `false` zawsze treść. Domyślnie zarys tylko wtedy, gdy treść przekracza limit znaków. |
| `offset` | integer ≥ 0 | nie | Początek fragmentu wyniku w znakach; dalszy ciąg treści uciętej limitem. Domyślnie 0. |
| `unchanged_since` | string | nie | Etag poprzedniego wyniku; zgodny daje wiersz `= <etag>` bez treści. Domyślnie brak. |

## Przykłady

Przykłady pochodzą z próby na lokalnym serwerze próbnym, dopuszczonym na czas próby ustawieniem Operatora; w zwykłej sesji adres lokalny jest blokowany.

Sekcja strony wskazana nagłówkiem:

```json
{ "url": "http://127.0.0.1:48731/artykul.html", "section": "Konfiguracja" }
```

```text
@ etag=3c38801462f2
## Konfiguracja

Plik `miara.toml` ustawia próg ostrzeżenia w milisekundach. Wartość domyślna progu wynosi 250.

| Opcja | Domyślnie |
| --- | --- |
| prog_ms | 250 |
| raport | tekst |
```

Akapit najtrafniejszy dla zapytania:

```json
{ "url": "http://127.0.0.1:48731/artykul.html", "query": "jak zainstalować pakiet", "query_limit": 1 }
```

```text
@ etag=d3962badec4f
## Instalacja

Pakiet instaluje polecenie `bun add miara`. Po instalacji plik blokady zawiera wpis pakietu.
```

Zarys strony:

```json
{ "url": "http://127.0.0.1:48731/artykul.html", "outline_first": true }
```

```text
@ etag=0f419fcb08b9
tytuł: Instalacja pakietu Miara
zn.: 545
sekcje (zn.):
Instalacja pakietu Miara 492
  Instalacja 163
  Konfiguracja 166
  Licencja 41
początek: Pakiet Miara mierzy czas wykonania funkcji. Wymaga środowiska Bun w wersji 1.2 albo nowszej.
pełna treść: $DANACO_SESSION/native/web/pages/work-3.md · dalej: section, query albo find
```

Wycinek odpowiedzi JSON:

```json
{ "url": "http://127.0.0.1:48731/pakiety.json", "json_path": "items[*].name" }
```

```text
@ etag=8ac304edc882
[
 "miara",
 "waga"
]
```

Metadane strony:

```json
{ "url": "http://127.0.0.1:48731/artykul.html", "result_format": "meta" }
```

```text
@ etag=d1c20cff412d
status: 200 OK
content_type: text/html;charset=utf-8
length: 1037
charset: utf-8
title: Instalacja pakietu Miara
lang: pl
description: Instrukcja instalacji i konfiguracji pakietu Miara.
```

Przekierowanie bez podążania:

```json
{ "url": "http://127.0.0.1:48731/stary", "follow_redirects": false, "result_format": "headers" }
```

```text
@ etag=5691f7d2f536
HTTP/1.1 301 Moved Permanently
location: /artykul.html
date: Fri, 20 Nov 2026 01:18:03 GMT
content-length: 0
```

Dwa adresy jednym wywołaniem, z błędem jednego z nich:

```json
{ "urls": ["http://127.0.0.1:48731/pakiety.json", "http://127.0.0.1:48731/brak.html"], "verbosity": "quiet" }
```

```text
=== http://127.0.0.1:48731/pakiety.json
{
 "items": [
  {
   "name": "miara",
   "version": "2.1.0"
  },
  {
   "name": "waga",
   "version": "0.4.2"
  }
 ]
}

=== http://127.0.0.1:48731/brak.html
ERR not_found: HTTP 404 Not Found. Sprawdź adres.
```

Tabele strony:

```json
{ "url": "http://127.0.0.1:48731/artykul.html", "result_format": "tables" }
```

```text
@ etag=afd0a20fe56d
## Tabela 1 — Konfiguracja

| Opcja | Domyślnie |
|---|---|
| prog_ms | 250 |
| raport | tekst |
```

Akapity pasujące do wyrażenia regularnego, bez kontekstu:

```json
{ "url": "http://127.0.0.1:48731/artykul.html", "find": "bun \\w+ miara", "find_context": 0 }
```

```text
@ etag=f157ce4ae914
Pakiet instaluje polecenie `bun add miara`. Po instalacji plik blokady zawiera wpis pakietu.

Aktualizację wykonuje polecenie `bun update miara` w katalogu projektu.
```

Sekcja z wierszem szczegółów odpowiedzi (drugie wywołanie tego adresu, z pamięci podręcznej):

```json
{ "url": "http://127.0.0.1:48731/artykul.html", "section": "Licencja", "verbosity": "verbose" }
```

```text
@ etag=1e17c95df7ae
HTTP 200 · text/html · utf-8 · 1037 B · cache hit · 0 ms
## Licencja

Pakiet jest udostępniany na licencji MIT.
```

Ponowny odczyt sekcji z etagiem poprzedniego wyniku:

```json
{ "url": "http://127.0.0.1:48731/artykul.html", "section": "Konfiguracja", "unchanged_since": "3c38801462f2" }
```

```text
= 3c38801462f2
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania; `timeout_s` ogranicza czas pobrania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`. Strona dłuższa niż limit wraca jako zarys ze ścieżką pełnej treści w `$DANACO_SESSION/native/web/`.
- Narzędzie łączy się z siecią i niczego nie zapisuje poza katalogiem sesji. Nie wysyła poświadczeń ani danych; obsługuje wyłącznie metody GET i HEAD.
- Pamięć podręczna działa w obrębie sesji (termin ważności 900 s): ponowne wywołanie tego samego adresu z innym wycinkiem nie łączy się z siecią.
- Adresy prywatne, lokalne, pętli zwrotnej i metadanych chmury są blokowane, także po rozwiązaniu nazwy i po każdym przekierowaniu. Operator może ograniczyć hosty listą dozwolonych i zablokowanych.
- Dostęp do sieci wymaga zgody; odmowa daje `ERR permission`.
- Treść jest pobierana do limitu 2 MiB; ucięte pobranie zgłasza ostrzeżenie w drugim wierszu.
- We wsadzie `urls` każdy adres ma blok `=== <adres>`; błąd jednego adresu to wiersz `ERR kod: komunikat` w jego bloku, a nie błąd całego wywołania. Treść ponad udział adresu kończy wiersz `[+N zn.; pełna treść: <ścieżka>]` wliczany do tego udziału (najwyżej jego połowa), więc długa ścieżka katalogu sesji skraca treść adresu zamiast ucinać bloki dalszych adresów.

## Pułapki i typowe błędy

- `ERR ssrf_blocked: Adres docelowy jest zablokowany przez politykę sieci (adres pętli zwrotnej). Nie należy szukać obejścia.` — adres lokalny albo prywatny; usług lokalnych nie pobiera się tym narzędziem.
- `ERR invalid_argument` — brak `url` i `urls`, schemat inny niż http i https, `HEAD` bez `result_format` `headers` albo `meta`, `table` bez `result_format: "tables"`.
- `ERR not_found: HTTP 404 Not Found.` (także 410), `ERR permission` (401, 403), `ERR limit` (429, 503), `ERR timeout` (408, 504), `ERR network` (pozostałe 5xx i błędy połączenia).
- `ERR not_found: Adresu nie ma w pamięci podręcznej.` — `cache: "only"` bez wcześniejszego pobrania.
- `ERR binary` — odpowiedź nie jest tekstem; dostępne są `headers` i `meta`, plik pobiera `Bash`.
- Długa strona wraca jako zarys, a nie początek treści: następne wywołanie podaje `section` z nazwą sekcji z zarysu, `query` albo `find`, zamiast podnosić `max_chars`.

## Dalsze komunikaty i uwagi

- `ERR invalid_argument: Pole fields zawiera nieznane nazwy: status. Dostępne: http_status, …` — nazwy pól postaci `json` są stałe.
- `ERR invalid_argument: Pole section działa dla odpowiedzi HTML i markdown; fragment odpowiedzi JSON wybiera pole json_path.` — wycinek JSON wybiera `json_path`.
- `ERR no_match: Nie znaleziono sekcji o podanym nagłówku. Dostępne nagłówki: …` — podaj nagłówek z wykazu albo z zarysu.

## Narzędzia powiązane

- `SearchWeb` — wyszukuje adresy stron na temat; `Fetch` czyta stronę o znanym adresie.
- `Read` — odczytuje plik pełnej treści wskazany w zarysie oraz pliki lokalne.
- `Bash` — pobranie pliku binarnego albo żądanie metodą inną niż GET i HEAD.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
