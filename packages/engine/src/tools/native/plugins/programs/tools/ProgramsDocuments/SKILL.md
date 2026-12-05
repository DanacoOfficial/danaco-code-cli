---
name: programs-documents
description: "Wykaz programów katalogu z kategorii documents: obróbka, podpisywanie i walidacja PDF, rozpoznawanie tekstu ze skanów, skład publikacji i prezentacji w Typst i LaTeX, konwersja dokumentów biurowych, e-booki, Markdown i XML, polskie teksty marketingowe, korekta, typografia i tłumaczenie oraz analiza języka polskiego. Używaj, gdy pada „połącz pliki PDF”, „rozpoznaj tekst ze skanu”, „złóż dokument”, „przekonwertuj DOCX”, „sprawdź pisownię” oraz przed wyborem programu z tej dziedziny."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsDocuments
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/ProgramsDocuments/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# ProgramsDocuments — programy do dokumentów i języka polskiego

## Do czego służy

`ProgramsDocuments` jest wykazem programów kategorii `documents` katalogu programów (103 programy w 8 podkategoriach w chwili opisu): obróbka, podpisywanie i walidacja PDF, rozpoznawanie tekstu ze skanów, skład publikacji i prezentacji w Typst i LaTeX, konwersja dokumentów biurowych, e-booki, Markdown i XML, polskie teksty marketingowe, korekta, typografia i tłumaczenie oraz analiza języka polskiego. Bez parametrów zwraca podkategorie w wierszach `klucz (liczba programów) — opis`, z kluczem podkategorii jej programy w wierszach `nazwa [karta] — opis`, a ze słowami kluczowymi programy kategorii uporządkowane według trafności w wierszach `nazwa [kategoria][karta] — opis`. Narzędzie czyta rejestr katalogu i niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| łączenie, dzielenie, podpis i walidacja PDF | `ProgramsDocuments`, podkategoria `documents-pdf` |
| tekst ze skanu, skanowanie, druk | `ProgramsDocuments`, podkategoria `documents-ocr-skanowanie` |
| skład publikacji i prezentacji | `ProgramsDocuments`, podkategoria `documents-sklad-publikacje` |
| konwersja i wydobycie treści z dokumentów biurowych | `ProgramsDocuments`, podkategoria `documents-konwersja-biuro` |
| e-booki, Markdown, wzory, XML | `ProgramsDocuments`, podkategoria `documents-ebooki-xml` |
| teksty marketingowe, korekta, tłumaczenie, odmiana i synonimy | `ProgramsDocuments`, podkategoria `documents-copywriting`, `documents-korekta-tlumaczenie`, `documents-jezyk-polski` |
| ilustracje, diagramy, kroje pisma, profile do druku | `ProgramsGraphics` |
| tekst pisany modelem lokalnym | `ProgramsAi` |
| program do zadania opisanego słowami, gdy dziedzina nie jest znana | `SearchPrograms` |
| przegląd wszystkich kategorii z liczbą programów | `ProgramsCatalog` |
| wersja, wywołanie przykładowe, pułapki i instrukcja wybranego programu | `ProgramsDescribe` |
| uruchomienie wybranego programu na plikach | `ProgramsRun` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry. Wszystkie są opcjonalne.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `query` | string | nie | Słowa kluczowe zadania, od 2 do 200 znaków; wynik to najwyżej 30 programów tej kategorii od najtrafniejszego. Domyślnie brak. |
| `subcategory` | string | nie | Klucz podkategorii z wykazu zwracanego bez parametrów, do 120 znaków; wynik to programy tej podkategorii. Domyślnie brak: wynikiem jest wykaz podkategorii. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, najmniej 0; pełny wynik zawsze trafia do pliku sesji. Domyślnie 1000. |

Zależności: niepuste `query` przeszukuje całą kategorię i pomija `subcategory`; `query` złożone z samych odstępów jest traktowane jak brak zapytania.

Klucze podkategorii: `documents-pdf`, `documents-ocr-skanowanie`, `documents-sklad-publikacje`, `documents-konwersja-biuro`, `documents-ebooki-xml`, `documents-copywriting`, `documents-korekta-tlumaczenie`, `documents-jezyk-polski`.

## Przykłady

Podkategorie kategorii z liczbą programów:

```json
{}
```

```text
documents-pdf (17) — Obróbka, podpisywanie i walidacja plików PDF. Zawiera łączenie, dzielenie i naprawę…
documents-ocr-skanowanie (15) — Rozpoznawanie tekstu, skanowanie i druk. Skupia Tesseract, PaddleOCR, EasyOCR, RapidOCR…
documents-sklad-publikacje (11) — Skład i publikowanie dokumentów oraz prezentacji. Gromadzi Typst, LaTeX przez Tectonic…
documents-konwersja-biuro (13) — Konwersja i wydobywanie treści z dokumentów biurowych. Obejmuje LibreOffice i unoserver…
documents-ebooki-xml (12) — E-booki, Markdown, wzory i XML. Zawiera Calibre ebook-convert, walidację EPUB, zamianę…
documents-copywriting (13) — Tworzenie i ocena polskich tekstów marketingowych. Skupia szkielety AIDA i PAS, ocenę…
documents-korekta-tlumaczenie (13) — Korekta, typografia i tłumaczenie tekstów. Gromadzi LanguageTool, Hunspell, Vale, Harper…
documents-jezyk-polski (9) — Analiza języka polskiego. Obejmuje odmianę fraz, synonimy i tezaurus, kolokacje…
```

Programy podkategorii `documents-jezyk-polski`:

```json
{ "subcategory": "documents-jezyk-polski" }
```

```text
kolokacje [karta] — Pokazuje, z czym łączy się polskie słowo: przymiotniki, czasowniki, dopełnienia i…
num2words [karta] — Zapisuje liczby słownie w 56 językach, po polsku liczebniki główne, porządkowe i lata, a…
odmiana [karta] — Odmienia polskie frazy przez siedem przypadków i obie liczby (Morfeusz 2): zgoda…
python-nlp-pl [karta] — Uruchamia Pythona z gotowym środowiskiem analizy polskiego tekstu: spaCy z modelem…
python-tekst-pl [karta] — Uruchamia Pythona z Morfeuszem 2 (słownik SGJP) i Słowosiecią 4.2: lematy słów…
segments [karta] — Dzieli tekst na grafemy Unicode i według profilu ortograficznego w pliku TSV zamienia je…
spacy [karta] — Obsługuje cykl życia potoków NLP spaCy 3.8 z wiersza poleceń: konfiguracja treningu…
synonimy [karta] — Podaje polskie synonimy z trzech słowników naraz (Słowosieć 4.2 ze znaczeniami…
tezaurus [karta] — Podaje polskie synonimy z tezaurusa OpenOffice.org (mythes-pl 1.5) pogrupowane według…
```

Programy kategorii pasujące do słów „łączenie pdf”, od najtrafniejszego (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{ "query": "łączenie pdf" }
```

```text
pdfcpu [documents][karta] — pdfcpu 0.15 (Go): formularze AcroForm (lista, eksport, wypełnianie z JSON i CSV, seria…
pdfimpose [documents][karta] — Impozycja PDF do druku własnego: broszura zeszytowa, składki, książeczki A6 z A4…
qpdf [documents][karta] — QPDF 12.3: przekształcenia struktury PDF bez zmiany treści — naprawa uszkodzonych…
pdftk [documents][karta] — pdftk-java 3.3.3: składanie stron z wielu PDF (uchwyty A= B=), rozbijanie, obrót…
pdftoppm [documents][karta] — pdftoppm 26.01.0 (Poppler): strony PDF do obrazów PNG, JPEG, TIFF i PGM; zakres stron…
pdftotext [documents][karta] — Poppler 26.01 pdftotext: szybki tekst z PDF z warstwą tekstu (-layout zachowuje kolumny…
pypdfium2 [documents][karta] — pypdfium2 5.13 (PDFium z Chrome): render stron PDF do PNG/JPG, tekst, obrazy…
ps2pdf [documents][karta] — ps2pdf (Ghostscript) — zamienia PostScript (.ps, .eps) na PDF; jakość i rozmiar przez…
mutool [documents][karta] — MuPDF mutool 1.27: szybka rasteryzacja stron PDF, EPUB i XPS do 
[pominięto 2439 zn.; pełny wynik: <katalog sesji>/native/results/work-12.txt]
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` o tym samym identyfikatorze. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); wynik ucięty kończy się wierszem `[pominięto N zn.; pełny wynik: …]`, a pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta: niczego nie uruchamia i nie zmienia, więc nie ma podglądu zmiany ani cofania.
- Znacznik `[karta]` oznacza program, którego kartę trzeba odczytać narzędziem `ProgramsDescribe` przed pierwszym użyciem, a w tej sesji jeszcze jej nie odczytano. Brak znacznika: karta odczytana albo opcjonalna.
- Wykaz obejmuje wyłącznie programy przydziału profilu; opis w wierszu jest skracany do 90 znaków.
- Przy pracy z innego serwera niż serwer programów narzędzie czyta kopię katalogu z katalogu sesji; nieudane odświeżenie kopii poprzedza wynik wierszem `(uwaga: nie udało się odświeżyć katalogu z …)`.

## Pułapki i typowe błędy

- `ERR invalid_argument: query: co najmniej 2 zn.` — zapytanie jednoznakowe; odrzucenie wraca od razu w potwierdzeniu, bez `work-N`.
- `ERR not_found: Podkategoria „…” nie istnieje w kategorii documents. Dostępne: …` — klucz spoza wykazu; komunikat wymienia poprawne klucze.
- `ERR not_found: Kategoria „documents” nie istnieje.` — przydział profilu nie zawiera żadnego programu tej kategorii; dostępne kategorie podaje `ProgramsCatalog`.
- `query` podane razem z `subcategory` przeszukuje całą kategorię; `subcategory` jest pomijane.
- Brak trafień nie jest błędem: wynik to `Brak wyników: „…” w kategorii documents.`; wtedy szukaj w całym katalogu narzędziem `SearchPrograms`.
- `query` zwraca do 30 pozycji, a w 1000 znakach mieści się około dziewięciu; zawęź słowa, podnieś `max_chars` albo odczytaj plik pełnego wyniku.
- Dopisek `(nie do tego; zamiast: X)` przy trafieniu oznacza, że zapytanie opisuje sytuację, do której program się nie nadaje; wybierz program X.
- Wiersz wykazu nie zastępuje karty: opcje i pułapki programu podaje `ProgramsDescribe`.

## Narzędzia powiązane

- `SearchPrograms` — szuka programu według opisu zadania w całym katalogu; `ProgramsDocuments` pokazuje jedną dziedzinę w całości.
- `ProgramsCatalog` — wykaz wszystkich kategorii; otwiera też dowolną kategorię po kluczu, bez wyszukiwania słowami.
- `ProgramsDescribe` — karta i instrukcja programu wybranego z wykazu; jej odczyt usuwa znacznik `[karta]` i odblokowuje uruchomienie.
- `ProgramsRun` — uruchamia wybrany program na plikach i zwraca pliki wynikowe.
- `ProgramsGraphics` — kategoria grafiki: wektory, kroje pisma, kolor, diagramy.
- `ProgramsAi` — kategoria modeli AI działających lokalnie.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
