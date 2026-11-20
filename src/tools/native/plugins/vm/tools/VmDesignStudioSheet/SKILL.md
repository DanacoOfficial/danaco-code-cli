---
name: vm-design-studio-sheet
description: "Arkusz podglądu pracy w sandboxie projektowym: identyfikator, ocena maszynowa i opcjonalnie plik PNG. Używaj, gdy pada „pokaż arkusz podglądu”, „jak wygląda efekt pracy w studiu”, „oceń wynik przed pobraniem”, „pokaż podgląd pliku z sandboxa”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioSheet
  plugin: vm
  version: "1.1.0"
---

# VmDesignStudioSheet — arkusz podglądu pracy w sandboxie

## Do czego służy

`VmDesignStudioSheet` zwraca bieżący arkusz podglądu profilu sandboxa: wiersz `arkusz <identyfikator>: ocena <ocena>` i pozostałe pola odpowiedzi klienta w zapisie `klucz: wartość`. Domyślnie wynik zawiera sam stan; z `target`, `attach` albo `diff_since` narzędzie zapisuje także obraz PNG arkusza i dopisuje wiersz `plik: <ścieżka> <szer>x<wys> <skrót>`. Według skilla maszyny arkusz odświeża się po każdym zapisie w `/praca`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| identyfikator i ocena bieżącego arkusza | `VmDesignStudioSheet` |
| obraz arkusza do obejrzenia | `VmDesignStudioSheet` z `attach` albo `target` |
| arkusz jednego pliku z `/praca` | `VmDesignStudioSheet` z `file` |
| surowy ekran sandboxa z oknami programów | `VmDesignStudioScreenshot` |
| podgląd ekranu na żywo dla człowieka | `VmDesignStudioPreview` |
| wynik końcowy w pełnej jakości | `VmDesignStudioRender` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Profil sandboxa, którego dotyczy wywołanie; przy kilku sandboxach otwartych w tej samej sesji wskazuje właściwy. Domyślnie brak. |
| `target` | string | nie | Katalog albo plik PNG na serwerze do zapisu arkusza; ścieżka przechodzi kontrolę zapisu. Domyślnie brak: sam stan, a z `attach` albo `diff_since` plik `$DANACO_SESSION/native/vm/screens/design-studio-<sesja>-arkusz-N.png`. |
| `state` | boolean | nie | Wymusza sam stan bez pliku; wyklucza `target`, `attach` i `diff_since`. Domyślnie `false`. |
| `file` | string | nie | Ścieżka względna wobec `/praca`: arkusz tego pliku zamiast bieżącego arkusza profilu. Domyślnie bieżący arkusz profilu. |
| `attach` | boolean | nie | Dołącza obraz PNG do danych wyniku (pole `image`), o ile plik ma najwyżej 3 000 000 bajtów (`DANACO_TOOLS_VM_IMAGE_LIMIT_BYTES`); większy daje dopisek `; obraz ponad limit załącznika`. Domyślnie `false`: wynik podaje ścieżkę, wymiary i skrót. |
| `diff_since` | string | nie | Porównanie z obrazem odniesienia: `last` (ostatni pełny zrzut ekranu tej sesji maszyny, wykonany bez `region` i `scale`; arkusze nie są obrazem odniesienia) albo ścieżka pliku PNG na serwerze. Wynik dostaje dopisek `; zmiana N% w x,y SZERxWYS` albo `; zmiana 0%`. Domyślnie brak. |
| `region` | object | nie | Prostokąt obrazu do zachowania w pikselach: `width` i `height` wymagane (od 1), `x` i `y` od 0, domyślnie 0. Domyślnie cały obraz. |
| `scale` | number | nie | Skala zmniejszenia zapisanego obrazu, od 0.05 do 1. Domyślnie 1. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

## Przykłady

Sam stan arkusza (odpowiedź klienta z testów programu):

```json
{"profile": "web"}
```

```text
arkusz 20261119-150000-abcdef: ocena {ostrosc=0.9}
czas: 15:00
profil: strony
```

Arkusz jednego pliku z obrazem w danych wyniku:

```json
{"file": "index.html", "attach": true}
```

```text
arkusz 20261119-150000-abcdef: ocena {ostrosc=0.9}
czas: 15:00
profil: strony
plik: $DANACO_SESSION/native/vm/screens/design-studio-abcd1234-arkusz-5.png 1600x900 83dedc10b8f6
```

Zapis do pliku projektu z porównaniem do ostatniego zrzutu ekranu:

```json
{"target": "/srv/projekt/arkusz.png", "diff_since": "last"}
```

```text
arkusz 20261119-150000-abcdef: ocena {ostrosc=0.9}
czas: 15:00
profil: strony
plik: /srv/projekt/arkusz.png 1600x900 83dedc10b8f6; zmiana 100% w 0,0 1600x900
```

Sprzeczne pola:

```json
{"state": true, "attach": true}
```

```text
ERR invalid_argument: Pole state=true wyklucza pola target, attach i diff_since.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Bez `target`, `attach` i `diff_since` narzędzie niczego nie zapisuje. Plik w katalogu sesji dostaje kolejny numer; wskazany `target` jest zapisywany bez podglądu, alarmu i migawki, więc nie wskazuj pliku, którego treść ma zostać.
- Obraz trafia do danych wyniku tylko z `attach` i tylko do 3 000 000 bajtów; inaczej wynik podaje ścieżkę, wymiary i skrót.
- Limit czasu odpowiedzi klienta to 210 s (`DANACO_TOOLS_VM_SHEET_TIMEOUT_S`).

## Pułapki i typowe błędy

- `ERR invalid_argument: Pole state=true wyklucza pola target, attach i diff_since.` — sam stan jest zachowaniem domyślnym; `state` pomiń.
- `diff_since: "last"` porównuje arkusz z ostatnim zrzutem ekranu z `VmDesignStudioScreenshot`, nie z poprzednim arkuszem; różne obrazy dają `zmiana 100%`. Do porównania arkuszy podaj w `diff_since` ścieżkę poprzedniego pliku arkusza.
- `…; brak poprzedniego zrzutu do porównania` — `last` bez wcześniejszego zrzutu ekranu w tej sesji maszyny.
- `EXIT 1 …` z komunikatem klienta — brak sandboxa albo arkusz jeszcze nie istnieje; sprawdź `VmDesignStudioStatus` i zapisz pracę w `/praca`.
- Gdy klient odpowie tekstem zamiast danych (na przykład `arkusz w budowie`), wynik zawiera ten tekst; arkusz może opisywać stan sprzed ostatniego zapisu, więc ponów wywołanie po kolejnym kroku pracy.
- `plik: klient nie zapisał pliku …` — klient nie utworzył obrazu pod wskazaną ścieżką; wynik jest błędem.
- `ERR protected_path: Ścieżka chroniona: dostęp odrzucony przez politykę.` — `target` w obszarze chronionym.
- Arkusz to zestawienie podglądu z oceną maszynową, nie zrzut ekranu i nie wynik końcowy: okna programów pokazuje `VmDesignStudioScreenshot`, a pełną jakość daje `VmDesignStudioRender`.

## Narzędzia powiązane

- `VmDesignStudioScreenshot` — zapisuje surowy ekran sandboxa; jego ostatni zrzut jest odniesieniem dla `diff_since: "last"`.
- `VmDesignStudioGet` — pobiera wyniki z `/praca`; arkusz ogląda się przed pobraniem.
- `VmDesignStudioRender` — zleca wynik końcowy w pełnej jakości.
- `VmDesignStudioPreview` — podaje adres podglądu ekranu na żywo dla człowieka.
- `Read` — otwiera zapisany plik PNG arkusza.
