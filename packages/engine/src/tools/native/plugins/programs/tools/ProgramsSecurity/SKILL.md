---
name: programs-security
description: "Wykaz programów katalogu z kategorii security: analiza bezpieczeństwa kodu, sekretów i zależności, audyt infrastruktury, stron i ruchu sieciowego, szyfrowanie, podpisy i ochrona prywatności oraz analiza złośliwego oprogramowania i plików binarnych bez uruchamiania. Używaj, gdy pada „czy w repozytorium są sekrety”, „przeskanuj zależności”, „sprawdź TLS”, „zaszyfruj plik”, „przeanalizuj plik binarny” oraz przed wyborem programu z tej dziedziny."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsSecurity
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/ProgramsSecurity/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# ProgramsSecurity — programy do bezpieczeństwa

## Do czego służy

`ProgramsSecurity` jest wykazem programów kategorii `security` katalogu programów (46 programów w 4 podkategoriach w chwili opisu): analiza bezpieczeństwa kodu, sekretów i zależności, audyt infrastruktury, stron i ruchu sieciowego, szyfrowanie, podpisy i ochrona prywatności oraz analiza złośliwego oprogramowania i plików binarnych bez uruchamiania. Bez parametrów zwraca podkategorie w wierszach `klucz (liczba programów) — opis`, z kluczem podkategorii jej programy w wierszach `nazwa [karta] — opis`, a ze słowami kluczowymi programy kategorii uporządkowane według trafności w wierszach `nazwa [kategoria][karta] — opis`. Narzędzie czyta rejestr katalogu i niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| podatności w kodzie, sekrety, zależności | `ProgramsSecurity`, podkategoria `security-kod-zaleznosci` |
| audyt kontenerów, serwera, strony i ruchu sieciowego | `ProgramsSecurity`, podkategoria `security-infrastruktura-web` |
| szyfrowanie i podpisywanie plików | `ProgramsSecurity`, podkategoria `security-szyfrowanie` |
| analiza pliku binarnego albo podejrzanego dokumentu | `ProgramsSecurity`, podkategoria `security-analiza-binarek` |
| lint i format kodu bez oceny bezpieczeństwa | `ProgramsCode` |
| testy, fuzzing, testy obciążeniowe | `ProgramsTests` |
| stan i wydajność serwera | `ProgramsDiagnostics` |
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

Klucze podkategorii: `security-kod-zaleznosci`, `security-infrastruktura-web`, `security-szyfrowanie`, `security-analiza-binarek`.

## Przykłady

Podkategorie kategorii z liczbą programów:

```json
{}
```

```text
security-kod-zaleznosci (17) — Analiza bezpieczeństwa kodu, sekretów i zależności. Skupia Semgrep, Opengrep, CodeQL…
security-infrastruktura-web (13) — Audyt infrastruktury, stron i ruchu sieciowego. Gromadzi Trivy, Checkov, Lynis, zaporę…
security-szyfrowanie (6) — Szyfrowanie, podpisy i ochrona prywatności. Obejmuje age, GnuPG i OpenSSL, szyfrowanie…
security-analiza-binarek (10) — Analiza złośliwego oprogramowania i plików binarnych bez uruchamiania. Zawiera Ghidrę…
```

Programy podkategorii `security-szyfrowanie`:

```json
{ "subcategory": "security-szyfrowanie" }
```

```text
age [karta] — Szyfruje i odszyfrowuje całe pliki, archiwa i zrzuty baz kluczem publicznym X25519 albo…
gpg [karta] — Szyfruje pliki hasłem albo kluczem publicznym odbiorcy, podpisuje je i weryfikuje…
keepassxc-cli [karta] — Obsługuje bazy haseł KeePass w formacie KDBX bez interfejsu graficznego: tworzy bazy i…
mat2 [karta] — Usuwa ukryte metadane, takie jak autor, GPS, oprogramowanie, komentarze i znaczniki…
openssl [karta] — Zestaw narzędzi kryptograficznych wiersza poleceń (OpenSSL 3.5.5): tworzy i sprawdza…
sops [karta] — Szyfruje pojedyncze wartości w plikach YAML, JSON, ENV i INI kluczem age, zostawiając…
```

Programy kategorii pasujące do słów „szyfrowanie pliku”, od najtrafniejszego (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{ "query": "szyfrowanie pliku" }
```

```text
oleid [security][karta] — oleid (oletools 0.60.2): tabela wskaźników ryzyka pliku Office lub RTF — format i…
gpg [security][karta] — GnuPG 2.4.8 (OpenPGP): szyfrowanie plików hasłem (-c) albo kluczem publicznym odbiorcy…
capa [security][karta] — capa 9.4.0 (Mandiant): statyczne rozpoznanie możliwości plików wykonywalnych ELF, PE…
ghidra-headless [security][karta] — Ghidra 12.1.4 bez okna (analyzeHeadless, JDK 21): import i analiza binarek bez źródeł…
openssl [security][karta] — Narzędzia kryptograficzne wiersza poleceń (OpenSSL 3.5.5): certyfikaty X.509, klucze… (nie do tego; zamiast: age)
mat2 [security][karta] — Usuwa metadane (autor, GPS, oprogramowanie, komentarze, daty) z ponad 30 formatów…
msodde [security][karta] — Wyszukuje i wyciąga z dokumentów Office łącza DDE/DDEAUTO uruchamiające polecenia bez…
yr [security][karta] — yr (YARA-X 1.21.0): skan plików i katalogów regułami YARA — ciągi, bajty, wyrażenia…
findsecbugs [security][karta] — Podatności OWASP w kodzie bajtowym Java i
[pominięto 1158 zn.; pełny wynik: <katalog sesji>/native/results/work-26.txt]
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
- `ERR not_found: Podkategoria „…” nie istnieje w kategorii security. Dostępne: …` — klucz spoza wykazu; komunikat wymienia poprawne klucze.
- `ERR not_found: Kategoria „security” nie istnieje.` — przydział profilu nie zawiera żadnego programu tej kategorii; dostępne kategorie podaje `ProgramsCatalog`.
- `query` podane razem z `subcategory` przeszukuje całą kategorię; `subcategory` jest pomijane.
- Brak trafień nie jest błędem: wynik to `Brak wyników: „…” w kategorii security.`; wtedy szukaj w całym katalogu narzędziem `SearchPrograms`.
- `query` zwraca do 30 pozycji, a w 1000 znakach mieści się około dziewięciu; zawęź słowa, podnieś `max_chars` albo odczytaj plik pełnego wyniku.
- Dopisek `(nie do tego; zamiast: X)` przy trafieniu oznacza, że zapytanie opisuje sytuację, do której program się nie nadaje; wybierz program X.
- Wiersz wykazu nie zastępuje karty: opcje i pułapki programu podaje `ProgramsDescribe`.

## Narzędzia powiązane

- `SearchPrograms` — szuka programu według opisu zadania w całym katalogu; `ProgramsSecurity` pokazuje jedną dziedzinę w całości.
- `ProgramsCatalog` — wykaz wszystkich kategorii; otwiera też dowolną kategorię po kluczu, bez wyszukiwania słowami.
- `ProgramsDescribe` — karta i instrukcja programu wybranego z wykazu; jej odczyt usuwa znacznik `[karta]` i odblokowuje uruchomienie.
- `ProgramsRun` — uruchamia wybrany program na plikach i zwraca pliki wynikowe.
- `ProgramsCode` — kategoria programowania i budowy aplikacji.
- `ProgramsTests` — kategoria testowania aplikacji i stron.
- `ProgramsDiagnostics` — kategoria diagnozy stanu i wydajności serwerów.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
