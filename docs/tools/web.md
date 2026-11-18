# Podsystem web — narzędzia `Fetch` i `SearchWeb`

Port programu Web serwera MCP Danaco (`/danaco-nexus/danaco-projects/danaco-code-mcp/web/danaco_web/{http,fetch,render,search,program}.py`) do narzędzi wbudowanych Danaco Code. Kod: `src/tools/web/`, testy: `tests/tools/web/`.

## Moduły

| Moduł | Zawartość |
|---|---|
| `config.ts` | grupa zmiennych `TOOLS_WEB` (wszystkie limity, czasy, katalogi, przełączniki), `FetchConfig` |
| `args.ts` | odczyt pól wywołania (tekst, liczba, wybór, wartość logiczna) z błędem `invalid_argument` |
| `url.ts` | kontrola adresu (schemat, host, dane uwierzytelniające), normalizacja, polityka SSRF (adresy prywatne, metadane chmury, `HOSTS_DENIED`), rozwiązywanie nazw, nagłówki żądania z listy dozwolonej |
| `cache.ts` | pamięć podręczna na dysku (pliki 0600 w katalogu 0700), klucz wpisu, `Cache-Control`, przycinanie do limitu |
| `protocol.ts` | stałe protokołu (Accept, statusy przekierowań i powtórzeń, tryby cache) i kształt `WebResponse` |
| `transport.ts` | jedno żądanie: połączenie do zatwierdzonego adresu IP (`lookup`), odczyt treści z dekompresją i limitem, błędy gniazda i TLS, limit czasu kroku |
| `http.ts` | `fetchUrl`: ręczne przekierowania z ponowną kontrolą hosta, powtórzenia w jednym limicie czasu, pamięć podręczna z warunkowym GET |
| `html.ts` | tokenizer HTML i budowa drzewa (`Document`, `Node`), encje, pominięte znaczniki, limity głębokości i liczby węzłów |
| `content.ts` | usuwanie elementów ukrytych i szablonowych (boilerplate), wybór treści głównej |
| `renderer.ts` | drzewo HTML na bloki markdown/tekst: nagłówki, listy, kod, cytaty, tabele, odnośniki, obrazy |
| `tables.ts` | `result_format=tables`: tabele markdown z nagłówkiem sekcji, colspan, przycięcie komórek |
| `select.ts` | sekcja (`section`), fragmenty (`find`), wycinek JSON (`json_path`), stronicowanie (`paginate`) |
| `render.ts` | dekodowanie treści, klasyfikacja typu, `render_response` dla wszystkich postaci wyniku, zarys strony |
| `mask.ts` | maskowanie poświadczeń w tekście (port `mcp_guard.mask`) |
| `preview.ts` | zdarzenia podglądu operatora rodzaju `web` (`events.jsonl`, `web.json`) |
| `runtime.ts` | limity renderowania z ustawień, ustawienia podglądu, etag, plik nadwyżki, mapowanie błędów HTTP, bramka uprawnień |
| `single.ts` | pobranie jednego adresu: postęp przez `ctx.emit`, zdarzenia podglądu, renderowanie, błędy |
| `batch.ts` | pobieranie wsadowe (równoległość, podział limitu, wiersze błędów, tabela) |
| `fetch.ts` | narzędzie `Fetch`: schemat, odczyt pól, stronicowanie, linie sterujące, etag, wynik |
| `search.ts` | narzędzie `SearchWeb`: zapytanie do dostawcy, parser wyników, schemat |
| `index.ts` | `WEB_TOOLS`, `webTools(deps)`, `registerWeb(registry, deps)` |

## Narzędzia

### `Fetch`

| Pole | Typ | Domyślnie | Znaczenie |
|---|---|---|---|
| `url` | string (wymagane, ≤ 8192) | — | adres http/https |
| `method` | `GET`/`HEAD` | `GET` | HEAD dopuszcza tylko `headers` i `meta` |
| `result_format` | `markdown`/`text`/`raw`/`headers`/`links`/`headings`/`meta`/`tables` | `markdown` (`headers` dla HEAD) | postać wyniku |
| `table` | integer ≥ 1 | wszystkie | numer tabeli przy `tables` |
| `main_only` | boolean | `FETCH_MAIN_ONLY` (true) | tylko treść główna |
| `links` | `inline`/`list`/`none` | `FETCH_LINKS` (inline) | odnośniki w treści |
| `images` | `drop`/`alt` | `FETCH_IMAGES` (alt) | obrazy |
| `section` | string ≤ 300 | — | nagłówek sekcji |
| `find` | string ≤ 300 | — | wyrażenie regularne na akapity |
| `find_context` | integer 0–10 | 1 | akapity kontekstu |
| `json_path` | string ≤ 300 | — | wycinek JSON |
| `outline_first` | boolean | false | zarys zamiast treści (gdy `FETCH_OUTLINE_THRESHOLD` > 0) |
| `max_bytes` | integer 200–limit strony | `FETCH_PAGE_BYTES` (9500) | rozmiar fragmentu wyniku w bajtach UTF-8 |
| `offset` | integer ≥ 0 | 0 | początek fragmentu w bajtach |
| `timeout_s` | number 1–300 | `FETCH_TIMEOUT_S` (30) | łączny limit czasu pobrania |
| `follow_redirects` | boolean | true | przekierowania z ponowną kontrolą hosta |
| `cache` | `use`/`revalidate`/`bypass`/`only` | `use` | tryb pamięci podręcznej |
| `retries` | integer 0–5 | `FETCH_RETRIES` (1) | powtórzenia po błędzie sieci, 429 i 5xx |
| `links_filter` | string ≤ 300 | — | regex zawężający `links` |
| `same_host` | boolean | false | tylko odnośniki tego samego hosta |
| `charset` | string ≤ 40 | wykrywane | wymuszone kodowanie |
| `headers` | object string→string | — | nagłówki z listy dozwolonej |
| `urls` | string[] | — | adresy dodatkowe (tylko przy `FETCH_BATCH=1`) |
| `unchanged_since` | string | — | etag poprzedniego wyniku; zgodny daje `= <etag>` bez treści |

Wynik (`data`): `http_status`, `content_type`, `charset`, `title`, `bytes`, `size`, `offset`, `next_offset`, `redirects`, `final_url` (gdy były przekierowania), `cache`, `truncated_download`, `outlined`, `matches`, `etag`; dla pobrania wsadowego `results[]` (`url`, `http_status`, `error?`) i `count`. Tekst: treść wyniku, pierwszy wiersz `@ etag=<skrót>`, linie sterujące `…[+NL, offset=N, file=ścieżka]` i `warn: …` na końcu. Widok: panel z markdown (markdown/text/tables), log (headers/raw/links/headings), keyValue (meta), tabela (batch).

### `SearchWeb`

| Pole | Typ | Domyślnie | Znaczenie |
|---|---|---|---|
| `query` | string (wymagane, ≤ 500, niepuste po przycięciu) | — | zapytanie |
| `limit` | integer 1–10 | 8 | liczba wyników |
| `site` | string ≤ 253 | cała sieć | domena (operator `site:`) |
| `lang` | string ≤ 10, `^[A-Za-z]{2,3}(-[A-Za-z]{2})?$` | ustawienie dostawcy | kod języka → region `kl` i `Accept-Language` |

Wynik (`data`): `query`, `count`, `results[]` (`title`, `url`, `snippet`), `provider`, `etag`. Tekst: `1. tytuł\n   adres\n   fragment` rozdzielane pustym wierszem; `Brak wyników.` bez wyników. Widok: tabela wyników. Narzędzie znika z listy przy `SEARCH_ENABLED=0`.

## Zmienne `DANACO_TOOLS_WEB_*`

| Zmienna | Domyślna | Działanie |
|---|---|---|
| `FETCH_MAX_BYTES` | 2097152 | limit bajtów treści po dekompresji (ochrona przed bombą kompresji) |
| `FETCH_TIMEOUT_S` | 30 | łączny limit czasu: połączenie, nagłówki, treść, powtórzenia |
| `FETCH_CACHE_TTL_S` | 900 | czas ważności wpisu; 0 wyłącza pamięć podręczną |
| `FETCH_REVALIDATE` | true | po wygaśnięciu warunkowy GET (`If-None-Match`, `If-Modified-Since`) |
| `FETCH_RETRIES` | 1 | powtórzenia po błędzie przejściowym i statusach 429, 502, 503, 504 |
| `FETCH_COMPRESSION` | true | `Accept-Encoding: gzip, deflate` (false: `identity`) |
| `FETCH_USER_AGENT` | `Danaco Code CLI` | nagłówek User-Agent |
| `FETCH_MAX_REDIRECTS` | 5 | liczba przekierowań; przekroczenie to błąd `loop` |
| `FETCH_CACHE_MAX_BYTES` | 67108864 | rozmiar katalogu pamięci podręcznej |
| `FETCH_CACHE_PRUNE_SHARE` | 0.8 | udział limitu, do którego katalog jest przycinany |
| `FETCH_CACHE_DIR` | podkatalog `web` katalogu cache rdzenia narzędzi (`$TMPDIR/danaco-tools/cache/web`) | katalog pamięci podręcznej |
| `OVERFLOW_DIR` | `$TMPDIR/danaco-tools-results`, a przy pustej `TMPDIR` `$HOME/.cache/danaco-tools-results` | katalog plików nadwyżki wyniku (0600); nazwa pliku `web-RRRRMMDD-GGMMSS-<6 znaków hex>.txt` w czasie lokalnym |
| `TLS_CA_FILE` | (puste) | dodatkowy certyfikat CA (PEM) ufany przy TLS; pusty: tylko magazyn systemowy |
| `FETCH_MAIN_ONLY` | true | domyślna wartość `main_only` |
| `FETCH_LINKS` | inline | domyślna wartość `links` |
| `FETCH_IMAGES` | alt | domyślna wartość `images` |
| `FETCH_OUTLINE_THRESHOLD` | 0 | próg znaków, od którego `outline_first` daje zarys; 0 wyłącza |
| `FETCH_PAGE_BYTES` | 9500 | domyślny `max_bytes` |
| `FETCH_PAGE_MAX_BYTES` | 9700 | górny limit `max_bytes` |
| `FETCH_PAGE_MARGIN` | 300 | miejsce na linię sterującą w limicie wyniku |
| `FETCH_PAGE_MIN_BYTES` | 200 | dolny limit `max_bytes` i rozmiaru fragmentu w pobraniu wsadowym |
| `RESULT_MAX_CHARS` | 10000 | limit znaków wyniku rdzenia używany w `page_limit` |
| `FETCH_BATCH` | false | włącza pole `urls` |
| `FETCH_BATCH_MAX` | 8 | największa liczba adresów w pobraniu wsadowym |
| `FETCH_BATCH_WORKERS` | 4 | równoległość pobrania wsadowego |
| `PROGRESS_MIN_BYTES` | 262144 | próg bajtów, od którego zgłaszany jest postęp |
| `LOCAL_ALLOWED` | false | zdejmuje kontrolę adresów prywatnych (nie listy odrzuconych) |
| `HOSTS_DENIED` | (puste) | nazwy, domeny (`.evil.example`), adresy i sieci CIDR odrzucane zawsze |
| `SEARCH_ENABLED` | true | `false` usuwa `SearchWeb` |
| `SEARCH_URL` | `https://html.duckduckgo.com/html/` | adres dostawcy wyszukiwania |
| `SEARCH_DEFAULT_LIMIT` | 8 | domyślny `limit` |
| `SEARCH_MAX_LIMIT` | 10 | górny `limit` |
| `SEARCH_MAX_QUERY` | 500 | długość zapytania |
| `SEARCH_MAX_SNIPPET` | 400 | długość fragmentu |
| `SEARCH_FIRST_HITS` | 3 | adresy w zdarzeniu podglądu |
| `URL_MAX_LENGTH` | 8192 | długość adresu |
| `HEADER_VALUE_MAX` | 1024 | długość wartości nagłówka żądania |
| `RETRY_BASE_S` | 0.5 | podstawa odstępu wykładniczego między powtórzeniami |
| `RETRY_MAX_PAUSE_S` | 2 | największy odstęp wykładniczy |
| `RETRY_AFTER_MAX_S` | 5 | największy odstęp z `Retry-After` |
| `READ_CHUNK_BYTES` | 65536 | porcja odczytu treści |
| `TABLE_CELL_MAX` | 200 | znaki komórki w `tables` |
| `TABLE_HEADING_MAX` | 80 | znaki nagłówka sekcji przy tabeli |
| `TABLE_COLSPAN_MAX` | 100 | największe powtórzenie komórki z colspan |
| `HTML_MAX_DEPTH` | 120 | głębokość drzewa HTML |
| `HTML_MAX_NODES` | 150000 | liczba węzłów drzewa |
| `HTML_CLOSE_LOOKBACK` | 30 | poziomy stosu przeszukiwane przy znaczniku zamykającym |
| `MAIN_BOILER_SHARE` | 0.5 | udział tekstu całości, do którego element z tokenem szablonowym jest usuwany |
| `MAIN_DOMINANT_SHARE` | 0.7 | udział wyniku rodzica wymagany do zejścia do dziecka przy bloku dominującym |
| `MAIN_LINK_WEIGHT` | 2 | waga tekstu w odnośnikach odejmowana od wyniku bloku |
| `CHARSET_SNIFF_BYTES` | 4096 | bajty treści przeszukiwane pod kątem `<meta charset>` |
| `CLASSIFY_SNIFF_BYTES` | 2048 | bajty treści badane przy braku Content-Type |
| `OUTLINE_FIRST_MIN_CHARS` | 40 | najkrótszy akapit pokazywany jako `start:` w zarysie |
| `SECTION_HINT_HEADINGS` | 8 | nagłówki wymieniane w podpowiedzi `no_match` |
| `SECTION_HINT_CHARS` | 40 | znaki nagłówka w podpowiedzi `no_match` |
| `MATCH_MAX_CHARS` | 50000 | część bloku przeszukiwana `find` |
| `FIND_MAX_LENGTH` | 300 | długość wzorca `find`/`links_filter` |
| `JSON_PRETTY_MAX` | 1500 | JSON dłuższy niż ten próg jest zwięzły, krótszy z wcięciem |
| `MAIN_MIN_CHARS` | 80 | próg tekstu dla `main`/`[role=main]` |
| `ARTICLE_MIN_CHARS` | 200 | próg tekstu dla `article` i bloku dominującego |
| `META_ALTERNATES_MAX` | 10 | zbierane odnośniki `alternate` (w `meta` pokazywane pierwsze 5: `META_ALTERNATES_SHOWN`) |
| `META_ALTERNATES_SHOWN` | 5 | pokazane odnośniki `alternate` |
| `OUTLINE_HEADINGS_MAX` | 40 | nagłówki w zarysie |
| `OUTLINE_START_CHARS` | 300 | długość fragmentu `start:` w zarysie |
| `ETAG_LENGTH` | 12 | długość skrótu etag |
| `PREVIEW_ENABLED` | true | zapis zdarzeń podglądu |
| `PREVIEW_MAX_BYTES` | 8388608 | rotacja `events.jsonl` |
| `PREVIEW_KEEP` | 20 | zdarzenia zachowane w `web.json` |

## Ponumerowana lista zachowań i przypadków brzegowych

### Adres i polityka sieci (url.ts)

1. Puste albo nienapisowe `url` → `invalid_argument` „Pole url jest wymagane.” z podpowiedzią.
2. Adres dłuższy niż 8192 znaki → `invalid_argument`.
3. Znaki sterujące (`\x00–\x1f`, `\x7f`) w adresie → `invalid_argument`; spacje są zamieniane na `%20` przed rozbiorem.
4. Niepoprawny adres (np. port 99999, port nienumeryczny) → `invalid_argument` „Adres jest niepoprawny.”.
5. Schemat inny niż http/https (ftp, file, javascript) → `invalid_argument`.
6. Brak hosta (`http://`) → `invalid_argument`.
7. Dane uwierzytelniające w adresie (`user:pass@`) → `invalid_argument`.
8. Normalizacja: schemat i host małymi literami, IDNA (`zażółć.pl` → `xn--…`), fragment usunięty, domyślny port pominięty, host IPv6 w nawiasach, ścieżka z `%20`.
9. Adresy zablokowane: pętla zwrotna, link-local, nieokreślony, multicast, prywatne (w tym 100.64/10 — w Node jako „niepubliczny”), zarezerwowane, metadane chmury (169.254.169.254, 169.254.170.2, 169.254.169.123, 100.100.100.200, 192.0.0.192, 168.63.129.16, fd00:ec2::254, fd00:ec2::23), TEST-NET (192.0.2.0/24) i inne niepubliczne; IPv4 ukryte w IPv6 (mapowany, 6to4, Teredo, NAT64 64:ff9b::/96, zgodny z IPv4) są sprawdzane po wydobyciu.
10. Adresy publiczne (93.184.216.34, 8.8.8.8, 2606:4700:4700::1111, ::ffff:8.8.8.8) przechodzą.
11. Numeryczne postacie hosta (`2130706433`, `0x7f.1`, `127.1`, `0177.0.0.1`, `[::1]`) są normalizowane do adresu IP i blokowane; `localhost`, `*.localhost` i nazwy metadanych (`metadata.google.internal`, `metadata`, `instance-data`, …) są blokowane po nazwie bez rozwiązywania.
12. Nazwa publiczna, której jeden z adresów jest prywatny → `ssrf_blocked` (wszystkie adresy muszą być publiczne).
13. `LOCAL_ALLOWED=1` zdejmuje kontrolę adresów i nazw lokalnych; lista `HOSTS_DENIED` działa mimo tego (nazwa, domena z kropką lub gwiazdką, adres, CIDR; sieci dopasowywane do adresów tylko tej samej wersji IP).
14. `HOSTS_DENIED` sprawdzane po nazwie (bez rozwiązywania) i po adresach; komunikaty „Host jest na liście odrzuconych…” / „Adres hosta jest na liście odrzuconych…”, podpowiedź „Nie należy szukać obejścia.”.
15. Konfiguracja nie ma pola omijającego kontrolę adresów (brak `trusted`).
16. Rozwiązywanie nazwy z limitem czasu: przekroczenie → `network` „Przekroczono czas rozwiązywania nazwy hosta.” (retryable), błąd → `network` „Nie rozwiązano nazwy hosta.”; adresy bez powtórzeń.
17. Nagłówki żądania: tylko `accept`, `accept-language`, `cache-control`, `if-none-match`, `if-modified-since`, `range`, `referer`, `user-agent` (bez względu na wielkość liter); inny nagłówek (Authorization, Cookie, X-Api-Token, Host) → `invalid_argument` z listą dozwolonych; wartość ze znakiem sterującym albo dłuższa niż 1024 → `invalid_argument`; `headers` nie będące obiektem → `invalid_argument`; nazwy wysyłane w zapisie Capitalized-Words.

### Transport (http.ts)

18. Połączenie idzie do zatwierdzonego adresu IP; nagłówek `Host` i SNI/weryfikacja certyfikatu dotyczą nazwy hosta; nazwa rozwiązywana raz na krok.
19. Metoda inna niż GET/HEAD → `invalid_argument` „Metoda musi być GET albo HEAD.”; tryb cache spoza `use/revalidate/bypass/only` → `invalid_argument`.
20. Nagłówki domyślne: `User-Agent` (konfigurowalny), `Accept` (`text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.5`), `Connection: close`, `Accept-Encoding: gzip, deflate` albo `identity`.
21. Przekierowania 301/302/303/307/308 z `Location` są podążane ręcznie do `max_redirects`; każdy cel przechodzi pełną kontrolę adresu i hosta (przekierowanie do metadanych albo hosta wewnętrznego → `ssrf_blocked`, bez połączenia z celem); lista `redirects` zawiera pary (status, adres); przy zmianie hosta albo schematu nagłówki `referer` i `range` są usuwane; nagłówki warunkowe tylko w pierwszym kroku.
22. `follow_redirects=false` zwraca odpowiedź 3xx z nagłówkiem `location` bez treści; narzędzie `Fetch` zwraca wtedy tekst `302 /cel` (rodzaj `redirect`).
23. Przekroczenie limitu przekierowań (pętla) → `loop` „Przekroczono limit przekierowań (5).”; wykonywane jest `max_redirects + 1` żądań.
24. Treść jest dekompresowana (gzip, x-gzip, deflate) strumieniowo z limitem po dekompresji; przekroczenie oznacza `truncated=true` i treść uciętą do limitu (bomba kompresji 20 MB przy `max_bytes=10000` daje dokładnie 10000 B); nieznane kodowanie treści → `binary`; uszkodzona kompresja bez odebranej treści → `binary` „Treść ma niepoprawną kompresję.”, po części treści — treść częściowa.
25. Limit `max_bytes` żądania nie przekracza `FETCH_MAX_BYTES` i jest ≥ 1.
26. Łączny limit czasu obejmuje połączenie, nagłówki, treść i wszystkie powtórzenia; powolne źródło (bajt po bajcie) jest przerywane w limicie (błąd `network` ze słowem „czas”, retryable); źródło szybkie w limicie daje pełną treść.
27. Odmowa połączenia → `network` „Brak połączenia z hostem (…)” (retryable); timeout połączenia → „Przekroczono czas nawiązywania połączenia.”; błąd TLS (zły certyfikat/nazwa) → `network` „Błąd TLS (…)”.
28. Powtórzenia: po błędzie retryable i po statusach 429/502/503/504, `attempts = 1 + retries`; odstęp `min(2, 0.5·2^n)` albo `min(5, Retry-After)`; wszystkie próby dzielą jeden limit czasu; hak `on_retry(numer, liczba prób, przyczyna)`.
29. Treści nie ma dla HEAD, 204, 304 i przekierowań podążanych.
30. Nagłówki odpowiedzi łączone małymi literami; powtórzone przecinkiem, `set-cookie` znakiem nowej linii; `raw_headers` zachowuje kolejność.
31. Hak postępu `on_progress(odebrane, Content-Length|null)` po każdym odczycie; błąd haka nie przerywa pobierania.

### Pamięć podręczna (cache.ts, http.ts)

32. Drugie pobranie tego samego adresu w TTL zwraca `cache=hit` bez żądania; treść identyczna.
33. Po wygaśnięciu TTL warunkowy GET z `If-None-Match`/`If-Modified-Since`; odpowiedź 304 → `cache=revalidated` z treścią z pamięci i odświeżonym `fetched_at`.
34. `cache=revalidate` zawsze wysyła warunkowy GET; `cache=bypass` pomija pamięć (stan `bypass`, bez zapisu); `cache=only` bez wpisu → `not_found` „Brak adresu w pamięci podręcznej.”, z wpisem `hit` niezależnie od wieku.
35. Nie są zapisywane: odpowiedzi `Cache-Control: no-store`, żądania z własnymi nagłówkami, metoda HEAD, odpowiedzi ze statusem innym niż 200; `no-cache` daje TTL 0 (zawsze rewalidacja); `max-age` skraca TTL.
36. Wpis ucięty (`truncated`) nie jest używany dla żądania z większym limitem (`cache=miss`, pełna treść).
37. `FETCH_CACHE_TTL_S=0` albo pusty katalog wyłącza pamięć; polityka hosta jest sprawdzana także przed trafieniem z pamięci (`HOSTS_DENIED` dodane później blokuje trafienie).
38. Pliki pamięci 0600, katalog 0700 (istniejący katalog z szerszymi prawami jest zacieśniany; katalog będący dowiązaniem albo innego konta jest nieużywany); zapis atomowy przez plik tymczasowy, który po błędzie jest usuwany; `set-cookie` nie trafia do metadanych; katalog przycinany do limitu rozmiaru (najstarsze pliki, do 80 %); uszkodzony wpis (rozmiar niezgodny, zły JSON) jest ignorowany (`miss`).
39. Klucz wpisu: SHA-256 z `metoda\0adres znormalizowany\0allow_local\0Accept` (40 znaków).

### Dekodowanie i klasyfikacja (render.ts)

40. Kolejność kodowania: pole `charset`, BOM (UTF-8, UTF-16), nagłówek Content-Type, znacznik `<meta charset>`/`<?xml encoding>` w pierwszych 4096 B, UTF-8, cp1250; nieudane kodowanie przechodzi do następnego; ostatecznie UTF-8 z zamiennikami.
41. Klasyfikacja: `text/html`, `application/xhtml+xml` → html; `application/json`, `*+json`, `text/json`, `application/ld+json` → json; `application/xml`, `text/xml`, `*+xml` (poza svg) → xml; `text/*`, javascript, yaml, toml, ndjson → text; brak typu: bajt NUL → binary, początek `<!doctype html`/`<html` → html, inaczej text; pozostałe → binary.
42. Treść binarna: `meta` zwraca metadane (status, content_type, length…), każda inna postać → `binary` „Typ treści image/png nie jest tekstem.” z podpowiedzią.
43. `headers` zwraca `HTTP/1.1 200 OK` i nagłówki małymi literami w kolejności oryginalnej; wartość `set-cookie` to `nazwa=[ZAMASKOWANO]`.

### HTML → markdown/tekst (html.ts, content.ts, renderer.ts)

44. Markdown: `# h1`…`###### h6`, `**b/strong**`, `*i/em*`, `` `code` ``, odnośniki `[etykieta](adres)`, listy `- `/`1. ` z zagnieżdżeniem wcięciem dwóch spacji, kod ```` ```język ```` (klasa `language-x`/`lang-x`; płot ```` ```` ```` gdy treść ma ```` ``` ````), tabele `| a | b |` + `| --- | --- |`, cytaty `> `, obrazy `[obraz: alt]`; pomijane `script`, `style`, `noscript`, `template`, `svg`, `iframe`, `object`, `canvas`, `select`, `datalist`, `math`, `audio`, `video`; `title` i `head` nie trafiają do treści.
45. Tekst (`result_format=text`): bez znaczników; nagłówki bez `#`, odnośniki `etykieta (adres)`, tabele `a | b`, cytaty wcięciem dwóch spacji.
46. `links=none` zostawia etykietę bez adresu; `links=list` daje `etykieta[n]` i na końcu blok `[n] adres` (bez powtórzeń); nagłówki nie zawierają odnośników (`no_links`).
47. `images=drop` pomija obrazy; obraz z pustym `alt` nie daje `[obraz: ]`.
48. Odnośniki: `href` pusty, `#…`, `javascript:`, `data:`, `vbscript:`, `blob:` są odrzucane; adres względny łączony z `base` (uwzględnia `<base href>`); dopuszczone tylko `http(s)`, `mailto`, `tel`; etykieta pusta bierze `title`/`aria-label`.
49. `main_only=true`: usuwa elementy ukryte (`hidden`, `aria-hidden=true`, `display:none`, `visibility:hidden`, `type=hidden`), nawigację, `aside`, `footer`, `dialog`, `menu`, role `navigation/banner/contentinfo/complementary/search/dialog/alertdialog`, formularze z polami, elementy z klasami/id z tokenami szablonowymi (nav, footer, cookie, sidebar, …) o tekście ≤ 50 % całości; wybiera `main`/`[role=main]` (≥ 80 znaków), pojedynczy najwyższy `article` (≥ 200 znaków) albo blok dominujący (gęstość tekstu minus 2× tekst odnośników, zejście gdy dziecko ≥ 70 % wyniku rodzica, ≥ 200 znaków); `h1` spoza wybranego bloku jest dodawany na początek.
50. `main_only=false` zwraca całą stronę (nawigacja, stopka), nadal bez skryptów i elementów ukrytych.
51. HTML uszkodzony (niezamknięte znaczniki, `<li>` i `<td>` bez zamknięcia, 500 zagnieżdżonych `div`) nie przerywa renderowania; głębokość powyżej 120 spłaszczana, powyżej 150000 węzłów dalsze pomijane (`dropped`).
52. Pusta strona → tekst `0`.
53. Tabela w markdown: pierwszy wiersz jako nagłówek, separator `---`; tabela zagnieżdżona albo jednokolumnowa jest spłaszczana do bloków; komórki `|` jako `\|`; `caption` jako akapit przed tabelą.

### Sekcja, fragmenty, JSON, odnośniki, nagłówki, meta (select.ts, render.ts)

54. `section`: nagłówek o tekście dokładnym (bez wielkości liter i białych znaków), potem zawierający; sekcja trwa do następnego nagłówka tego samego lub wyższego poziomu; brak → `no_match` „Nie znaleziono sekcji o podanym nagłówku.” z podpowiedzią „Dostępne nagłówki: "…", …” (do 8, po 40 znaków) albo „Strona nie ma nagłówków.”.
55. `find`: regex bez wielkości liter na blokach (pierwsze 50000 znaków), z kontekstem ±`find_context` bloków, grupy rozdzielone blokiem `…`; brak trafień → tekst `0`, `matches=0`; `matches` zwraca liczbę trafień.
56. Wzorzec dłuższy niż 300 znaków, z zagnieżdżonymi kwantyfikatorami (`(a+)+$`, `(.*)*x`) albo niepoprawny (`(unclosed`, `[`) → `invalid_argument`.
57. `section`/`find` z postacią inną niż markdown/text/tables → `invalid_argument`; `json_path` dla odpowiedzi nie-JSON → `invalid_argument`.
58. `outline_first` z progiem > 0 i treścią dłuższą niż próg (bez `section`/`find`) → zarys: `title:`, `chars:`, `headings:` (wcięcia poziomów, do 40), `start:` (pierwszy akapit > 40 znaków, do 300), `hint: wskaż nagłówek w polu section albo wzorzec w polu find`; `outlined=true`; przy progu niższym od treści `outlined=false`.
59. `headings`: wiersze `poziom\ttekst`; wymaga HTML (dla text/json → `invalid_argument`); brak → `0`.
60. `links` (HTML): wiersze `etykieta\tadres` bez powtórzeń z całej strony; `links_filter` (regex na adresie albo etykiecie), `same_host` (host bazowy); brak → `0`; dla tekstu/XML: lista adresów `https?://…` bez powtórzeń; dla JSON → `invalid_argument`.
61. `meta` (HTML): `status`, `content_type`, `length`, `modified`, `etag`, `charset`, `final` (po przekierowaniach), `title`, `lang`, `canonical` (bezwzględny), `description` (lub og:description), `robots`, `author`, `published`, `site`, `og_type`, `image`, `alternate_1..5` jako `nazwa|typ adres`; puste pola pominięte; klucze po angielsku.
62. JSON: domyślnie wcięcie 1 (zwięźle, gdy > 1500 znaków); `raw` bez `json_path` oddaje treść dosłowną; `json_path` (`items[0].name`, `$.total`, `items[*].id` → lista, `["klucz z kropką"][-1]`, `c.d` → `null`) — brak wartości → `no_match`, zła składnia → `invalid_argument` z pozycją; dosłowna gwiazdka w kluczu nie jest wieloznacznikiem; `links/headings/tables` dla JSON → `invalid_argument`; `find` na JSON działa na akapitach albo wierszach; JSON z błędem składni jest traktowany jak tekst.
63. Tekst/XML: `\r\n` → `\n`, obcięcie pustych wierszy skrajnych; `find` na akapitach; `section` → `invalid_argument` „Pole section działa dla odpowiedzi HTML.”; pusta treść → `0`.

### Tabele (tables.ts)

64. `result_format=tables`: bloki `## Tabela n — nagłówek` (ostatni h1–h6 przed tabelą, przycięty do 80 znaków z `…`, znaki `¶#` na końcu usunięte) i tabela markdown `| a | b |`/`|---|---|`; nagłówek z `thead` albo pierwszego wiersza złożonego z `th`, inaczej `kol. 1 | kol. 2`; `colspan` powtarza komórkę (do 100); komórka > 200 znaków przycięta z `…`; `|` jako `\|`; krótkie wiersze dopełniane pustymi komórkami; tabela zagnieżdżona spłaszczona do tekstu komórki; tabela bez wierszy pomijana.
65. `main_only` dotyczy tabel (tabela w `nav` znika); `main_only=false` pokazuje wszystkie.
66. `table=n` wybiera jedną; `n` większe niż liczba tabel → `not_found` „tabela 9; strona ma 2 tabel”; `table` bez `result_format=tables` → `invalid_argument` „table wymaga result_format=tables”.
67. Brak tabel → `OK 0 tabel`; `section` i `find` działają na blokach tabel; dla odpowiedzi nie-HTML → `invalid_argument`.
68. `result_format=markdown` nie zawiera nagłówków `## Tabela`.

### Stronicowanie i wynik `Fetch` (fetch.ts, select.ts)

69. `paginate(text, offset, max_bytes)`: fragment w granicach bajtów UTF-8, cięcie na granicy znaku i (gdy to możliwe w drugiej połowie) na końcu wiersza; zwraca następny offset (0 gdy koniec), liczbę pominiętych wierszy i rozmiar całości; strony składają się bez utraty tekstu; `offset` wykraczający poza wynik → `invalid_argument` „Pole offset wykracza poza wynik (N B).”; pusty tekst daje pusty fragment.
70. Linia sterująca `…[+NL, offset=N, file=ścieżka]` na końcu strony; przy `offset=0` pełna treść zapisywana do pliku nadwyżki (0600) i ścieżka podana; przy dalszych stronach bez `file=`; `data.next_offset`, `data.offset`, `data.size`.
71. `max_bytes` ponad limit strony (`min(9700, RESULT_MAX_CHARS − 300)`, ≥ 200) → `invalid_argument`; domyślna strona mieści się w 10000 znaków.
72. Pobranie ucięte limitem `FETCH_MAX_BYTES` → linia `warn: pobrano tylko pierwsze N B treści (limit DANACO_TOOLS_WEB_FETCH_MAX_BYTES)`, `truncated_download=true`.
73. Mapowanie statusów HTTP ≥ 400 (poza `headers`/`meta`): 404/410 → `not_found`; 408/504/524 → `timeout`; 429/503 → `limit`; 401/403 → `permission`; inne 5xx → `network`; inne 4xx → `invalid_argument`; komunikat `HTTP 404 Not Found.`; `headers` dla 404 zwraca `HTTP/1.1 404 …` bez błędu.
74. HEAD domyślnie `headers`; HEAD z `markdown` → `invalid_argument` „Metoda HEAD nie ma treści.”.
75. Postacie `headers` i `raw` są maskowane (poświadczenia → `[ZAMASKOWANO]`); `set-cookie` w pamięci podręcznej i w nagłówkach nie ujawnia wartości.
76. `data` zawiera `http_status`, `content_type` (bez parametrów), `charset`, `title`, `bytes`, `size`, `offset`, `next_offset`, `redirects`, `cache`, `truncated_download`, `outlined`, `matches`, `etag`; `final_url` tylko po przekierowaniach; brak pola `url`.
77. Pierwszy wiersz tekstu `@ etag=<skrót>`; `unchanged_since` równy etagowi → tekst `= <etag>`, `data.unchanged=true`.
78. Nieznane pole wywołania → `invalid_argument` (schemat `additionalProperties=false`).
79. Pobieranie wsadowe: pole `urls` istnieje tylko przy `FETCH_BATCH=1`; przy wyłączonym `urls` → `disabled` „Pobieranie wsadowe jest wyłączone (DANACO_TOOLS_WEB_FETCH_BATCH=0).”; `urls` nie będące listą niepustych napisów → `invalid_argument`; łączna liczba adresów > `FETCH_BATCH_MAX` → `limit` „Zbyt wiele adresów (9); dopuszczalnie 8.”; na adres przypada `max(200, max_bytes / liczba)` bajtów z `…[+NL]`; błędy adresów jako `ERR kod: komunikat` z `http_status=0` i `error=kod`; tekst `adres\ntreść` rozdzielony pustym wierszem; `data.results`, `data.count`; równoległość do 4.
80. Zdarzenie podglądu `web`/`Fetch`: po udanym pobraniu `state=ok`, `target=url`, `status`, `bytes`, `summary="HTTP 200 · text/html · N B"`; po błędzie HTTP `state=error` ze statusem; po blokadzie adresu `state=error` bez `status` i `bytes`; trafienie z pamięci też zgłasza; pobranie wsadowe — jedno zdarzenie na adres; `PREVIEW_ENABLED=false` nic nie zapisuje; błąd zapisu podglądu nie zmienia wyniku; wynik modelu nie zależy od podglądu.
81. Postęp: komunikat `pobieram <host> · 1,5 MB` albo `pobieram <host> · 1,0 MB z 2,0 MB` po przekroczeniu `PROGRESS_MIN_BYTES`; wartość `progress` rośnie monotonicznie; `total` pomijany, gdy wartość go przekracza; ponowienie `ponawiam (2/3) po 503`; postęp emitowany przez `ctx.emit` jako węzeł `progress`.
82. Uprawnienia: przed żądaniem sieciowym `ctx.permission({tool, sideEffects: "network", input, target: url})`; `deny` → `permission` z powodem; `ask` traktowane jak odmowa bez zgody operatora.
83. `timeout_s` 1–300, `retries` 0–5 w wywołaniu nadpisują konfigurację; `find_context` 0–10; `table` ≥ 1.

### SearchWeb (search.ts)

84. Parser układu HTML dostawcy: tytuły z klas `result__a`/`result-link`, fragmenty z klas zawierających `snippet`, reklamy (`result--ad`) pomijane wraz z ich fragmentem; przekierowania `duckduckgo.com/l/?uddg=` rozwijane (tylko domena dostawcy i jej poddomeny oraz host adresu bazowego); `/y.js` odrzucane; adresy spoza http/https (ftp, mailto, javascript) i powtórzone odrzucane; fragment do 400 znaków; białe znaki zwinięte; encje HTML rozwinięte.
85. Układ zmieniony: gdy klasy nic nie dają, drugi przebieg `loose` uznaje każdy odnośnik w `h2`/`h3`; odnośnik względny jest łączony z adresem bazowym (zostaje adres dostawcy — a ten jest odrzucany jako brak `uddg`).
86. Układ lite (tabela, klasa `result-link`, `result-snippet`) jest rozpoznawany.
87. Strony bez wyników, pusty HTML, odnośnik bez `href` → pusta lista.
88. `query` wymagane, ≤ 500, po przycięciu niepuste („Pole query nie może być puste.”); `site` jako domena (także z `https://Docs.Python.org/3/` → `docs.python.org`), zła (`a b/c d`, `a..b`) → `invalid_argument` „Pole site musi być nazwą domeny, np. example.org.”; zapytanie wysłane `site:host query`; `lang` zgodny ze wzorcem (`pl_PL!` odrzucone); `limit` 1–10 (0 i 21 odrzucone); błędy argumentów bez żądania.
89. Adres żądania: `SEARCH_URL` + `?q=…` (albo `&q=` gdy adres ma `?`) oraz `kl=region` dla znanego języka (`pl`→`pl-pl`, `en`→`us-en`, `pt-BR`→`br-pt`; `sv` bez `kl`); nagłówek `Accept-Language: lang`; poza tym żadnych nagłówków (cookie, authorization, referer); User-Agent ogólny bez `@`.
90. Dostawca przechodzi te same kontrole SSRF i `HOSTS_DENIED` co Fetch (adres lokalny/metadane → `ssrf_blocked` bez żądania).
91. Statusy dostawcy: 202 → `limit` „Dostawca wyszukiwania odmówił obsługi żądania (HTTP 202).”; 429 → `limit`; 403 → `permission`; 404 → `not_found` (mapowanie jak Fetch).
92. Brak rozpoznanych wyników bez komunikatu `no-results`/`No results` → `network` „Nie rozpoznano wyników w odpowiedzi dostawcy.” z podpowiedzią; strona „brak wyników” → `count=0`, tekst `Brak wyników.` bez błędu.
93. Wynik: `data` = `query` (bez operatora site:), `count`, `results` (tylko `title`, `url`, `snippet`), `provider` (host), `etag`; tekst `1. tytuł\n   adres\n   fragment` (fragment pomijany, gdy pusty), bloki rozdzielone pustym wierszem; `limit` obcina listę.
94. Zdarzenie podglądu `web`/`SearchWeb`: `target=query`, `summary="N wyników"`, `hits={count, first: [do 3 adresów]}`; przy błędzie `state=error`; błąd zapisu podglądu nie psuje narzędzia.
95. `SEARCH_ENABLED` w `0`/`false` usuwa `SearchWeb` z wyniku `webTools({ env })` i `registerWeb(registry, { env })`; `1` przywraca; schemat: `required=["query"]`, `additionalProperties=false`, `readOnlyHint=true`, opis z `# Instrukcje` bez `danaco_`.

### Schemat Fetch

96. `required=["url"]`, `additionalProperties=false`, `readOnlyHint=true`, opis zaczyna się zdaniem ≤ 160 znaków i zawiera `# Instrukcje`, ≤ 2000 znaków; każdy opis pola zaczyna się wielką literą, kończy `.` albo `)` i (poza `url`) zawiera „Domyślnie”; wartości domyślne w opisach (`max_bytes`, `retries`) odzwierciedlają ustawienia; `result_format.enum` w kolejności `markdown, text, raw, headers, links, headings, meta, tables`; `table.minimum=1`.

## Decyzje portu

- Zgodnie ze standardem kodu wszystkie literały wykonywalne (komunikaty błędów, linie sterujące, znaczniki `[image: …]`, `[MASKED]`, `Table n`, `col. n`, `OK 0 tables`, `No results.`, `fetching <host> · 1.5 MB`, `retrying (2/3) after 503`, zdarzenia podglądu `N results`) są po angielsku; struktura i kody błędów są identyczne z pierwowzorem. Polskie teksty pierwowzoru w tej liście zachowań opisują znaczenie, a nie dosłowny napis.
- Zmienne grupy mają postać `DANACO_TOOLS_WEB_<NAZWA>` (grupa `TOOLS_WEB`, zmienna główna `DANACO_CODE_CLI_TOOLS_WEB`).

- Rdzeń Python obsługiwał ogólnie `save_to`, `format`, `fields`, `verbosity`, `cursor`; w Danaco Code to zadanie warstwy wywołującej narzędzie — Fetch implementuje `unchanged_since` i wiersz `@ etag=` lokalnie, bo są częścią kontraktu wyniku, a `save_to` pozostawia rdzeniowi (pytanie do operatora).
- Połączenie do zatwierdzonego adresu IP realizuje opcja `lookup` modułu `node:http`/`node:https` z `servername` równym nazwie hosta (SNI i weryfikacja certyfikatu po nazwie).
- Zamiast `preview.emit` rdzenia podsystem ma własny `preview.ts` zapisujący `events.jsonl` i `web.json` w `<session.dir>/preview` (ten sam format zdarzenia).
- Komunikaty błędów i linie sterujące pozostają po polsku, jak w pierwowzorze (tekst dla modelu odpowiada pierwowzorowi); identyfikatory i opisy testów po angielsku.

## Środowisko

Podsystem nie czyta środowiska procesu. Wywołanie narzędzia bierze zmienne wyłącznie z `context.env` (pole `ToolContext.env`): ustawienia grupy `TOOLS_WEB` przez `readGroup`, a `TMPDIR` i `HOME` dla katalogu pamięci podręcznej i katalogu nadwyżki z tego samego obiektu. Definicja narzędzia powstaje przed wywołaniem, dlatego `fetchTool(deps)`, `searchTool(deps)`, `webTools(deps)` i `registerWeb(registry, deps)` przyjmują środowisko w polu `deps.env`; służy ono tylko do zbudowania schematu wejścia (wartości domyślne w opisach pól, pole `urls`) i do decyzji, czy `SearchWeb` trafia na listę. Bez `deps.env` obowiązują wartości domyślne grupy; tak zbudowana jest stała `WEB_TOOLS`.
