---
name: programs-devops
description: "Wykaz programów katalogu z kategorii devops: kontenery, Kubernetes i infrastruktura jako kod, transfer i synchronizacja plików, zdalny dostęp i sieci prywatne, poczta i kalendarze, serwery aplikacji i wdrożenia, kolejki i obserwowalność, operacje na plikach i katalogach, archiwa i sumy kontrolne oraz procesy i stan systemu. Używaj, gdy pada „wdróż na serwer”, „zsynchronizuj katalogi”, „spakuj archiwum”, „postaw kontener”, „wyślij pocztę z wiersza poleceń” oraz przed wyborem programu z tej dziedziny."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsDevops
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/ProgramsDevops/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# ProgramsDevops — programy do pracy na serwerach

## Do czego służy

`ProgramsDevops` jest wykazem programów kategorii `devops` katalogu programów (122 programy w 9 podkategoriach w chwili opisu): kontenery, Kubernetes i infrastruktura jako kod, transfer i synchronizacja plików, zdalny dostęp i sieci prywatne, poczta i kalendarze, serwery aplikacji i wdrożenia, kolejki i obserwowalność, operacje na plikach i katalogach, archiwa i sumy kontrolne oraz procesy i stan systemu. Bez parametrów zwraca podkategorie w wierszach `klucz (liczba programów) — opis`, z kluczem podkategorii jej programy w wierszach `nazwa [karta] — opis`, a ze słowami kluczowymi programy kategorii uporządkowane według trafności w wierszach `nazwa [kategoria][karta] — opis`. Narzędzie czyta rejestr katalogu i niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| kontenery, Kubernetes, infrastruktura jako kod | `ProgramsDevops`, podkategoria `devops-kontenery-iac` |
| pobieranie i synchronizacja plików, żądania HTTP | `ProgramsDevops`, podkategoria `devops-transfer-plikow` |
| SSH, tunele, sieci prywatne | `ProgramsDevops`, podkategoria `devops-zdalny-dostep` |
| poczta, kalendarze, kontakty | `ProgramsDevops`, podkategoria `devops-poczta-kalendarze` |
| serwer aplikacji, wdrożenie, kolejki, obserwowalność | `ProgramsDevops`, podkategoria `devops-serwery-wdrozenia` albo `devops-kolejki-obserwowalnosc` |
| pliki, katalogi, archiwa, sumy kontrolne, procesy | `ProgramsDevops`, podkategoria `devops-pliki-katalogi`, `devops-archiwa-sumy`, `devops-powloka-system` |
| dlaczego serwer działa wolno albo wadliwie | `ProgramsDiagnostics` |
| audyt konfiguracji, zapora, TLS | `ProgramsSecurity` |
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

Klucze podkategorii: `devops-kontenery-iac`, `devops-transfer-plikow`, `devops-zdalny-dostep`, `devops-poczta-kalendarze`, `devops-serwery-wdrozenia`, `devops-kolejki-obserwowalnosc`, `devops-pliki-katalogi`, `devops-archiwa-sumy`, `devops-powloka-system`.

## Przykłady

Podkategorie kategorii z liczbą programów (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{}
```

```text
devops-kontenery-iac (17) — Kontenery, Kubernetes i infrastruktura jako kod. Gromadzi Docker, Podman i Buildah…
devops-transfer-plikow (10) — Pobieranie i synchronizacja plików oraz żądania HTTP. Obejmuje curl, wget, aria2c…
devops-zdalny-dostep (12) — Zdalny dostęp i sieci prywatne. Zawiera SSH i tunele autossh, VPN Tailscale i Headscale…
devops-poczta-kalendarze (14) — Poczta, kalendarze i kontakty z wiersza poleceń. Skupia wysyłkę msmtp, synchronizację…
devops-serwery-wdrozenia (9) — Serwery aplikacji i wdrożenia na platformy. Gromadzi Caddy z automatycznym HTTPS…
devops-kolejki-obserwowalnosc (15) — Kolejki komunikatów i obserwowalność usług. Obejmuje brokery RabbitMQ i NATS, kolejkę…
devops-pliki-katalogi (16) — Podstawowe operacje na plikach i katalogach. Zawierają kopiowanie, przenoszenie…
devops-archiwa-sumy (13) — Archiwa, sumy kontrolne i wyszukiwanie plików. Skupia tar, gzip, zip, 7z i unar, sumy…
devops-powloka-system (16) — Powłoka, procesy i stan systemu. Gromadzi Bash i 
[pominięto 35 zn.; pełny wynik: <katalog sesji>/native/results/work-11.txt]
```

Programy podkategorii `devops-archiwa-sumy` (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{ "subcategory": "devops-archiwa-sumy" }
```

```text
7z [karta] — Pakuje i rozpakowuje archiwa 7z, zip, tar, gzip i xz oraz czyta iso, cab, deb, rpm i…
b3sum — Liczy i sprawdza sumy kontrolne BLAKE3 wielowątkowo, na dużych plikach kilkakrotnie…
czkawka_cli [karta] — Wyszukuje w drzewie katalogów identyczne pliki po skrócie, podobne zdjęcia i filmy…
find [karta] — Przeszukuje drzewo katalogów według nazwy, typu, rozmiaru, czasu zmiany, praw…
gunzip — Rozpakowuje pliki .gz (to samo co gzip -d): -k zostawia plik .gz, -c wypisuje treść na…
gzip — Kompresuje pojedyncze pliki i strumienie do formatu .gz na poziomie 1–9, rozpakowuje…
md5sum — Liczy i sprawdza sumy kontrolne MD5: lista sum z -c, --quiet pokazuje tylko niezgodne…
mount — Wypisuje zamontowane systemy plików z urządzeniem, typem i opcjami, także zawężone typem…
sha256sum — Liczy i sprawdza sumy kontrolne SHA-256: -c sprawdza listę, --ignore-missing obsługuje…
sync — Wymusza zapis na dysk danych czekających w pamięci podręcznej jądra: dla wskazanych…
tar [karta] — Pakuje katalogi do
[pominięto 258 zn.; pełny wynik: <katalog sesji>/native/results/work-11.txt]
```

Programy kategorii pasujące do słów „archiwum tar”, od najtrafniejszego (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{ "query": "archiwum tar" }
```

```text
tar [devops][karta] — Tworzy, listuje i rozpakowuje archiwa tar z kompresją (GNU tar 1.35): -z, --zstd, -J…
unar [devops][karta] — Rozpakowuje archiwa RAR, LZH, ARJ, StuffIt i ZIP o nietypowym kodowaniu nazw (unar…
7z [devops][karta] — Tworzy i rozpakowuje archiwa 7z, zip, tar, xz (7-Zip 26.00): AES-256, -mhe=on ukryte…
buildah [devops][karta] — buildah 1.42.1: budowa obrazów OCI i Docker bez demona i bez roota, z…
ansible-galaxy [devops][karta] — Instaluje role i kolekcje Ansible z Galaxy, requirements.yml albo archiwum .tar.gz do…
readpst [devops][karta] — libpst 0.6.76: rozpakowuje archiwa Outlook PST i OST do mbox, EML, MH lub KMail z…
syft [devops][karta] — syft 1.54.0: SBOM (wykaz składników z wersjami, PURL i CPE) z katalogu, archiwum…
unzip [devops] — Rozpakowuje archiwa ZIP (Info-ZIP UnZip 6.00): -d katalog, -o/-n nadpisywanie, -l lista…
gunzip [devops] — Rozpakowuje pliki .gz (gzip 1.14): -k z zachowaniem .gz, -c na wyjście, -t test…
ansible-inventory [devops][karta] — Pokazu
[pominięto 2350 zn.; pełny wynik: <katalog sesji>/native/results/work-28.txt]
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
- `ERR not_found: Podkategoria „…” nie istnieje w kategorii devops. Dostępne: …` — klucz spoza wykazu; komunikat wymienia poprawne klucze.
- `ERR not_found: Kategoria „devops” nie istnieje.` — przydział profilu nie zawiera żadnego programu tej kategorii; dostępne kategorie podaje `ProgramsCatalog`.
- `query` podane razem z `subcategory` przeszukuje całą kategorię; `subcategory` jest pomijane.
- Brak trafień nie jest błędem: wynik to `Brak wyników: „…” w kategorii devops.`; wtedy szukaj w całym katalogu narzędziem `SearchPrograms`.
- `query` zwraca do 30 pozycji, a w 1000 znakach mieści się około dziewięciu; zawęź słowa, podnieś `max_chars` albo odczytaj plik pełnego wyniku.
- Dopisek `(nie do tego; zamiast: X)` przy trafieniu oznacza, że zapytanie opisuje sytuację, do której program się nie nadaje; wybierz program X.
- Wiersz wykazu nie zastępuje karty: opcje i pułapki programu podaje `ProgramsDescribe`.

## Narzędzia powiązane

- `SearchPrograms` — szuka programu według opisu zadania w całym katalogu; `ProgramsDevops` pokazuje jedną dziedzinę w całości.
- `ProgramsCatalog` — wykaz wszystkich kategorii; otwiera też dowolną kategorię po kluczu, bez wyszukiwania słowami.
- `ProgramsDescribe` — karta i instrukcja programu wybranego z wykazu; jej odczyt usuwa znacznik `[karta]` i odblokowuje uruchomienie.
- `ProgramsRun` — uruchamia wybrany program na plikach i zwraca pliki wynikowe.
- `ProgramsDiagnostics` — kategoria diagnozy stanu i wydajności serwerów.
- `ProgramsSecurity` — kategoria bezpieczeństwa kodu, serwerów i dokumentów.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
