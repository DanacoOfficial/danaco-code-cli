---
name: programs-describe
description: "Karta programu katalogu i jego skill: kategoria, wersja, ścieżka, etag, wywołanie przykładowe, pułapki, spis sekcji i treść instrukcji; także jedna sekcja albo fragmenty pasujące do zadania. Używaj, gdy pada „jak użyć programu…”, „jakie opcje ma…”, „pokaż kartę programu”, „jakie są pułapki…”, oraz zawsze przed pierwszym użyciem programu oznaczonego w wykazie znacznikiem `[karta]`."
license: "Plik LICENSE pluginu programs"
metadata:
  tool: ProgramsDescribe
  plugin: programs
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/programs/tools/ProgramsDescribe/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# ProgramsDescribe — karta programu katalogu i jego skill

## Do czego służy

`ProgramsDescribe` zwraca kartę programu katalogu i jego skill dla jednej albo kilku nazw. Wynik zaczyna się kartą skróconą: wiersz `nazwa [kategoria] wersja ścieżka etag=…`, wywołanie przykładowe, pułapki i spis sekcji skilla; dalej stoi reszta karty (do czego, kiedy używać, kiedy nie używać, test działania, programy powiązane) i pełna treść skilla. Parametry zawężają wynik do jednej sekcji albo do fragmentów pasujących do zadania. Każdy udany odczyt jest zapisywany w sesji i odblokowuje pierwsze uruchomienie programu.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| pierwsze użycie programu w sesji (znacznik `[karta]` w wykazie) | `ProgramsDescribe` z `name` |
| karty kilku programów przed zbudowaniem potoku | `ProgramsDescribe` z `names` |
| jedna sekcja instrukcji: opcje, przepisy, pułapki | `ProgramsDescribe` z `section` |
| fragment instrukcji dotyczący konkretnego zadania | `ProgramsDescribe` z `query` |
| sprawdzenie, czy karta zmieniła się od poprzedniego odczytu | `ProgramsDescribe` z `unchanged_since` |
| nazwa programu nie jest znana | `SearchPrograms` albo narzędzie kategorii |
| przegląd dziedzin i podkategorii katalogu | `ProgramsCatalog` |
| uruchomienie programu na plikach | `ProgramsRun` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry. Wymagana jest co najmniej jedna nazwa: `name` albo `names`.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `name` | string | nie (tak, gdy brak `names`) | Dokładna nazwa programu, wrappera albo skilla, od 1 do 120 znaków, z wyniku wyszukiwania albo wykazu. Domyślnie brak. |
| `names` | array<string> | nie | Od 1 do 12 nazw; karty skrócone wszystkich pozycji stoją na początku wyniku, a szczegóły każdej dalej pod wierszem `# nazwa`. Łączy się z `name`; powtórzenia są usuwane. Domyślnie brak. |
| `include_skill` | boolean | nie | `true` dołącza spis sekcji i treść skilla; `false` zwraca samą kartę, co wystarcza, gdy wspólny skill kilku programów został już odczytany. Domyślnie `true`. |
| `section` | string | nie | Nagłówek sekcji skilla albo etykieta karty, do 120 znaków; wynik zawiera tylko tę sekcję. Dopasowanie bez rozróżniania wielkości liter: najpierw nagłówek równy, potem nagłówek zawierający podany tekst; sekcje skilla mają pierwszeństwo przed etykietami karty. Domyślnie brak. |
| `query` | string | nie | Słowa zadania, od 2 do 200 znaków; wynik zawiera najwyżej trzy najlepiej pasujące sekcje skilla i karty (słowo w nagłówku liczy się trzykrotnie). Domyślnie brak. |
| `unchanged_since` | string | nie | Etag z poprzedniego odczytu, do 64 znaków; zgodny daje wiersz `= nazwa bez zmian etag=…` bez treści, niezgodny zwykły wynik. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, najmniej 0; pełny wynik zawsze trafia do pliku sesji. Domyślnie 1000. |

Zależności między parametrami:

- Zgodny `unchanged_since` ma pierwszeństwo przed `section` i `query`.
- `section` ma pierwszeństwo przed `query`; przy obu wynik zawiera sekcję wskazaną w `section`.
- `section` i `query` przeszukują skill także przy `include_skill: false`.
- `section`, `query`, `include_skill` i `unchanged_since` dotyczą wszystkich nazw wywołania.

Typowe etykiety karty przyjmowane w `section`: „Do czego”, „Kiedy używać”, „Kiedy nie używać”, „Wejście i wyjście”, „Wywołanie”, „Test działania”, „Pułapki”, „Powiązane programy”; zestaw zależy od programu. Nagłówki sekcji skilla podaje wiersz `Skill … sekcje: …` pełnego wyniku, a komplet nagłówków i etykiet komunikat o braku sekcji.

## Przykłady

Karta programu ze skillem; w limicie mieści się karta skrócona, spis sekcji i początek reszty karty:

```json
{"name": "gifski"}
```

```text
gifski [video] <korzeń programów>/bin/gifski etag=8f3da949
Wywołanie (przykład): ffmpeg -i film.mp4 -vf "fps=15,scale=640:-2:flags=lanczos" -f yuv4mpegpipe - | gifski -q --fps 15 -Q 85 -o animacja.gif -
Pułapki:
- Nie czyta MP4 — tylko PNG albo Y4M, wideo podawaj potokiem z ffmpeg.
- Bez -W i -H zmniejsza duże klatki do ok. 800×600.
- --no-sort z globem powłoki daje kolejność f1, f10, f2.
- GIF ma tylko przezroczystość 0/1 — półprzezroczystość bez --matte daje twarde krawędzie.
- gifsicle -O3 na wyniku gifski powiększa plik.
- Zajmuje wiele rdzeni bez opcji ograniczenia — nice -n 10.
Skill <korzeń programów>/catalog/skills/gifski/SKILL.md (6372 zn.) sekcje: Na tym serwerze | Opcje | Przepisy | Pułapki | Pliki paczki

Do czego: gifski 1.34.0 (grafika/gifski/program/gifski) koduje GIF z PNG albo Y4M (plik lub stdin z ffmpeg -f yuv4mpegpipe): osobna paleta i dithering dla każdej klatki, kodowanie tylko zmienionych fragmentów, -Q, --motion-quality, --lossy-quality, --
[pominięto 7527 zn.; pełny wynik: <katalog sesji>/native/results/work-1.txt]
```

Jedna sekcja skilla:

```json
{"name": "gifski", "section": "Pułapki"}
```

```text
gifski › Pułapki
## Pułapki

| Objaw | Przyczyna | Naprawa |
|---|---|---|
| gifski nie czyta MP4 | wejście to tylko PNG albo Y4M | `ffmpeg … -f yuv4mpegpipe - \| gifski … -` |
| GIF mniejszy niż źródło | limit ok. 800×600 | `-W SZEROKOŚĆ` |
| klatki w złej kolejności | `--no-sort` z globem | bez `--no-sort` albo nazwy z zerami |
| postrzępione krawędzie cieni | półprzezroczystość spłaszczona | `--matte KOLOR_TŁA` |
| po `gifsicle -O3` plik większy | ponowna kwantyzacja | nie optymalizuj ponownie; zmień parametry gifski |
| megabajty na sekundę | ruch całego kadru, wysoki fps | niższy fps, `-W`, `--motion-quality` albo MP4/WebP |
| pasek postępu w logu | domyślny postęp | `-q` |
```

Karty skrócone dwóch programów bez treści skilla, z podniesionym limitem znaków:

```json
{"names": ["gron", "yq"], "include_skill": false, "max_chars": 1500}
```

```text
gron [data] dev (0.7.1) <korzeń programów>/bin/gron etag=b520fd4e
Wywołanie (przykład): gron dane.json | grep cena | gron --ungron
Pułapki:
- Wybrany element tablicy po gron -u ma przed sobą null w miejscu pominiętych indeksów — pojedynczy element bierz z jq.
- --no-sort daje kolejność nieokreśloną — nie używaj przy diff.
- Plik z BOM albo komentarzami (JSONC) kończy się kodem 3 — usuń BOM sed '1s/^\xEF\xBB\xBF//'.
- gron --version wypisuje „dev”; wydanie to 0.7.1.

yq [data] <korzeń programów>/bin/yq etag=6cd55fda
Wywołanie (przykład): yq -i '.services.web.image = "nginx:1.29-alpine"' docker-compose.yml
Pułapki:
- To nie pythonowe yq: yq -y i yq r plik a.b nie działają.
- -i z kilkoma plikami zapisuje wszystko do pierwszego — pętla po plikach.
- Brakujące pole to null, nie błąd — w skryptach -e.
- Wyjście auto ma format wejścia: dla .json, .toml, .xml dopisz -oy.
- YAML 1.2: yes i on to napisy, 010 to 10 — wersje i porty w cudzysłowie; <<: bez --yaml-fix-merge-anchor-to-spec nadpisuje jawne klucze.

# gron
Do czego: gron 0.7.1 zamienia dokument JSON na listę przypisań w składni JavaScriptu, po jednym liściu na wiersz z pełną ścieżką (json.klient.adres.miasto = "Łódź";), i odwrotnie (-u). Liczby przechodzą bez zaokrągleń, klucze są sortowane.
Kiedy używać: nieznana odpowiedź API albo eksport — gdzie jest pole lub wartość; wycięcie fragmentu dokumentu razem ze ścieżkami (grep, potem gron -u); lista pól bez indeksów; diff dwóch wersji JSON; przegląd JSON L
[pominięto 1646 zn.; pełny wynik: <katalog sesji>/native/results/work-7.txt]
```

Etag zgodny z poprzednim odczytem:

```json
{"name": "gifski", "unchanged_since": "8f3da949"}
```

```text
= gifski bez zmian etag=8f3da949
```

Jedna nazwa znana i jedna nieznana w tym samym wywołaniu:

```json
{"names": ["jq", "nieznany-program"], "section": "Wywołanie"}
```

```text
jq › Wywołanie (przykład)
Wywołanie (przykład): jq -r '.zamowienia[] | select(.kwota > 500) | [.id, .klient, .kwota] | @csv' zamowienia.json

Nie znam „nieznany-program”. Podobne: brak.
```

Nazwa z literówką:

```json
{"name": "gifsky"}
```

```text
Nie znam „gifsky”. Podobne: gifski.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` o tym samym identyfikatorze. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana parametrem `max_chars`); wynik ucięty kończy się wierszem `[pominięto N zn.; pełny wynik: …]`, a pełna karta ze skillem leży w `$DANACO_SESSION/native/results/work-N.txt`. Najważniejsze treści (wywołanie, pułapki, spis sekcji) stoją na początku, więc mieszczą się w limicie.
- Narzędzie nie zmienia plików projektu. Zapisuje wyłącznie stan odczytu kart w `$DANACO_SESSION/native/programs/cards.json`: każda nazwa zwrócona bez błędu, także jako fragment albo potwierdzenie `bez zmian`, jest odtąd odczytana.
- Odczyt karty jest warunkiem pierwszego uruchomienia programu przez `ProgramsRun` i usuwa znacznik `[karta]` z wykazów. Karta z dopiskiem `[karta opcjonalna]` nie jest wymagana.
- Nazwa wrappera jest rozwijana do programu docelowego (wiersz `„x” to wrapper programu Y.`); nazwa samego skilla, także skilla maszyny wirtualnej, zwraca ten skill w wierszu `nazwa [skill] etag=…`.
- Etag ma 8 znaków i zmienia się po zmianie wpisu rejestru albo pliku skilla.

## Pułapki i typowe błędy

- `ERR invalid_argument: Brak nazwy programu. Podaj name albo names.` — wywołanie bez nazwy.
- `Nie znam „gifsky”. Podobne: gifski.` — nazwa spoza katalogu albo spoza przydziału profilu; wynik podaje do 8 podobnych nazw. Wynik jest błędem tylko wtedy, gdy nie powiodła się żadna nazwa wywołania.
- `gifski: brak sekcji „…”. Sekcje: A | B | …` oraz `jq: brak fragmentów pasujących do „…”. Sekcje: …` — popraw `section` albo `query` według wymienionych nagłówków.
- Nazwa musi być dokładna; opis zadania zamiast nazwy podaj narzędziu `SearchPrograms`.
- Pełny skill ma zwykle kilka tysięcy znaków. Zamiast podnosić `max_chars`, wskaż sekcję przez `section` albo zadanie przez `query`.
- Etykieta „Pułapki” występuje w karcie i często w skillu: `section` zwraca wtedy sekcję skilla; pułapki karty stoją w karcie skróconej.
- `include_skill: false` nie pokazuje spisu sekcji skilla.

## Narzędzia powiązane

- `SearchPrograms` — znajduje nazwę programu według opisu zadania; `ProgramsDescribe` wymaga już dokładnej nazwy.
- `ProgramsCatalog` — wykaz kategorii, podkategorii i programów; znacznik `[karta]` wskazuje programy, których kartę trzeba odczytać.
- `ProgramsRun` — uruchamia program; bez odczytanej karty wstrzymuje pierwsze wywołanie i sam zwraca kartę skróconą.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
