---
name: programs-diagnostics
description: "Wykaz programów katalogu z kategorii diagnostics: obciążenie procesora, pamięci i procesów, śledzenie jądra i procesów w czasie działania, dyski, systemy plików i sprzęt, diagnostyka sieci oraz dzienniki, usługi i stan serwerów. Używaj, gdy pada „dlaczego serwer zwalnia”, „co zajmuje pamięć”, „sprawdź dysk”, „co jest w dziennikach”, „zmierz opóźnienia sieci” oraz przed wyborem programu z tej dziedziny."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsDiagnostics
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/ProgramsDiagnostics/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# ProgramsDiagnostics — programy do diagnozy stanu i wydajności serwerów

## Do czego służy

`ProgramsDiagnostics` jest wykazem programów kategorii `diagnostics` katalogu programów (56 programów w 5 podkategoriach w chwili opisu): obciążenie procesora, pamięci i procesów, śledzenie jądra i procesów w czasie działania, dyski, systemy plików i sprzęt, diagnostyka sieci oraz dzienniki, usługi i stan serwerów. Bez parametrów zwraca podkategorie w wierszach `klucz (liczba programów) — opis`, z kluczem podkategorii jej programy w wierszach `nazwa [karta] — opis`, a ze słowami kluczowymi programy kategorii uporządkowane według trafności w wierszach `nazwa [kategoria][karta] — opis`. Narzędzie czyta rejestr katalogu i niczego nie uruchamia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| obciążenie procesora, pamięć, procesy | `ProgramsDiagnostics`, podkategoria `diagnostics-procesor-pamiec` |
| śledzenie wywołań systemowych i jądra | `ProgramsDiagnostics`, podkategoria `diagnostics-jadro-sledzenie` |
| zajętość i wydajność dysków, sprzęt | `ProgramsDiagnostics`, podkategoria `diagnostics-dyski-sprzet` |
| łączność, opóźnienia, ruch sieciowy | `ProgramsDiagnostics`, podkategoria `diagnostics-siec` |
| dzienniki, stan usług | `ProgramsDiagnostics`, podkategoria `diagnostics-dzienniki-stan` |
| naprawa: zmiana konfiguracji, wdrożenie, operacje na plikach | `ProgramsDevops` |
| audyt bezpieczeństwa serwera | `ProgramsSecurity` |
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

Klucze podkategorii: `diagnostics-procesor-pamiec`, `diagnostics-jadro-sledzenie`, `diagnostics-dyski-sprzet`, `diagnostics-siec`, `diagnostics-dzienniki-stan`.

## Przykłady

Podkategorie kategorii z liczbą programów z limitem znaków obniżonym do 420 (wynik ucięty):

```json
{ "max_chars": 420 }
```

```text
diagnostics-procesor-pamiec (12) — Obciążenie procesora, pamięci i procesów. Obejmuje top, ps, free, atop, sar, uptime…
diagnostics-jadro-sledzenie (8) — Śledzenie jądra i procesów w czasie działania. Zawiera perf, bpftrace, strace, ltrace…
diagnostics-dyski-sprzet (14) — Dyski, systemy plików i sprzęt serwera. Skupia df, du i dust, pomiary fio, opóźnienia…
diagnostics-siec (13) — Diagnostyka sieci serwera. Gromadzi 
[pominięto 171 zn.; pełny wynik: <katalog sesji>/native/results/work-24.txt]
```

Programy podkategorii `diagnostics-siec` (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{ "subcategory": "diagnostics-siec" }
```

```text
chronyc [karta] — Odczytuje z demona chronyd stan synchronizacji czasu serwera: odchylenie zegara od NTP…
dig [karta] — Odpytuje DNS o rekordy A, AAAA, MX, TXT, NS, CAA, SOA i odwrotne PTR na wybranym…
ethtool [karta] — Odczytuje ze sterownika karty sieciowej prędkość, dupleks i obecność łącza, sterownik i…
ip [karta] — Odczytuje stan sieci serwera z pakietu iproute2: adresy i MTU interfejsów, łącza i ich…
iperf3 [karta] — Mierzy przepustowość sieci TCP i UDP między dwoma końcami: jednorazowy serwer i klient…
mtr [karta] — Śledzi trasę do hosta i mierzy straty oraz opóźnienia na każdym przeskoku, sondami ICMP…
nethogs [karta] — Pokazuje na żywo ruch sieciowy na proces: ile każdy program, z PID i kontem, wysyła i…
nstat [karta] — Pokazuje liczniki sieciowe jądra: wysłane segmenty i retransmisje TCP, przepełnienia i…
ping [karta] — Sprawdza osiągalność hosta pakietami ICMP echo i mierzy stratę oraz opóźnienia (rtt min…
ss [karta] — Pokazuje gniazda sieciowe serwera: porty nasłuchujące TC
[pominięto 350 zn.; pełny wynik: <katalog sesji>/native/results/work-13.txt]
```

Programy kategorii pasujące do słów „zajętość dysku”, od najtrafniejszego (wynik ucięty do 1000 znaków, reszta w pliku pełnego wyniku):

```json
{ "query": "zajętość dysku" }
```

```text
dust [diagnostics][karta] — dust 1.2.6: drzewo największych katalogów i plików z udziałem procentowym, wielowątkowo…
du [diagnostics] — Zajętość katalogów i plików (uutils coreutils 0.10.0): -sh suma, -d N głębokość, -x…
nvme [diagnostics][karta] — nvme (nvme-cli 2.16): dyski NVMe - lista z modelem i firmware (nvme list bez roota), log…
free [diagnostics] — free (procps-ng 4.0.4): pamięć RAM i swap - razem, zajęta, bufory i cache, a przede…
bpftrace [diagnostics][karta] — bpftrace 0.25: sondy eBPF do śledzenia jądra i procesów na żywo (pliki, procesy…
iotop-c [diagnostics][karta] — iotop-c 1.31: odczyt i zapis dysku na proces na żywo; -b tryb wsadowy, -n iteracje, -d…
numastat [diagnostics] — numastat 2.0.19 (numactl): liczniki numa_hit, numa_miss, local_node, other_node; -m…
df [diagnostics] — Wolne i zajęte miejsce oraz i-węzły na systemach plików (GNU coreutils 9.7): -h, -i…
fio [diagnostics][karta] — fio 3.43: pomiar wydajności dysków i systemów plików — przepustowość, IOPS i opóźn
[pominięto 1168 zn.; pełny wynik: <katalog sesji>/native/results/work-14.txt]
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
- `ERR not_found: Podkategoria „…” nie istnieje w kategorii diagnostics. Dostępne: …` — klucz spoza wykazu; komunikat wymienia poprawne klucze.
- `ERR not_found: Kategoria „diagnostics” nie istnieje.` — przydział profilu nie zawiera żadnego programu tej kategorii; dostępne kategorie podaje `ProgramsCatalog`.
- `query` podane razem z `subcategory` przeszukuje całą kategorię; `subcategory` jest pomijane.
- Brak trafień nie jest błędem: wynik to `Brak wyników: „…” w kategorii diagnostics.`; wtedy szukaj w całym katalogu narzędziem `SearchPrograms`.
- `query` zwraca do 30 pozycji, a w 1000 znakach mieści się około dziewięciu; zawęź słowa, podnieś `max_chars` albo odczytaj plik pełnego wyniku.
- Dopisek `(nie do tego; zamiast: X)` przy trafieniu oznacza, że zapytanie opisuje sytuację, do której program się nie nadaje; wybierz program X.
- Wiersz wykazu nie zastępuje karty: opcje i pułapki programu podaje `ProgramsDescribe`.

## Narzędzia powiązane

- `SearchPrograms` — szuka programu według opisu zadania w całym katalogu; `ProgramsDiagnostics` pokazuje jedną dziedzinę w całości.
- `ProgramsCatalog` — wykaz wszystkich kategorii; otwiera też dowolną kategorię po kluczu, bez wyszukiwania słowami.
- `ProgramsDescribe` — karta i instrukcja programu wybranego z wykazu; jej odczyt usuwa znacznik `[karta]` i odblokowuje uruchomienie.
- `ProgramsRun` — uruchamia wybrany program na plikach i zwraca pliki wynikowe.
- `ProgramsDevops` — kategoria pracy na serwerach: pliki, usługi, wdrożenia.
- `ProgramsSecurity` — kategoria bezpieczeństwa kodu, serwerów i dokumentów.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
