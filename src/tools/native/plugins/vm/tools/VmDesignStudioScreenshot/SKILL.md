---
name: vm-design-studio-screenshot
description: "Zrzut ekranu sandboxa projektowego do pliku PNG ze ścieżką, wymiarami, skrótem i opcjonalną oceną zmiany ekranu. Używaj, gdy pada „zrób zrzut ekranu sandboxa”, „pokaż, co jest na ekranie”, „czy ekran się zmienił”, „wytnij fragment ekranu”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioScreenshot
  plugin: vm
  version: "1.1.0"
---

# VmDesignStudioScreenshot — zrzut ekranu maszyny

## Do czego służy

`VmDesignStudioScreenshot` zapisuje bieżący ekran maszyny puli `design-studio` do pliku PNG w `$DANACO_SESSION/native/vm/screens/` albo pod wskazaną ścieżką i zwraca jeden wiersz: `zrzut: <ścieżka> <szer>x<wys> <skrót>`. Obraz nie trafia do kontekstu, dopóki nie zażąda tego `attach`. Z `diff_since` wiersz dostaje procent zmienionych pikseli i prostokąt zmian, co pozwala ocenić skutek akcji bez oglądania obrazu.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| zapis ekranu do pliku i jego wymiary | `VmDesignStudioScreenshot` |
| czy ekran zmienił się po akcji | `VmDesignStudioScreenshot` z `diff_since` |
| zrzut od razu po serii akcji | `VmDesignStudioInput` z `screenshot_after` |
| arkusz podglądu z oceną wyniku pracy | `VmDesignStudioSheet` |
| podgląd ekranu na żywo dla człowieka | `VmDesignStudioPreview` |
| obejrzenie zapisanego obrazu | `Read` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Profil sandboxa, którego dotyczy wywołanie; przy kilku sandboxach otwartych w tej samej sesji wskazuje właściwy. Domyślnie brak. |
| `path` | string | nie | Plik PNG do zapisu na serwerze; ścieżka przechodzi kontrolę zapisu. Domyślnie `$DANACO_SESSION/native/vm/screens/design-studio-<sesja>-ekran-N.png`. |
| `attach` | boolean | nie | Dołącza obraz PNG do danych wyniku (pole `image`), o ile plik ma najwyżej 3 000 000 bajtów (`DANACO_TOOLS_VM_IMAGE_LIMIT_BYTES`); większy daje dopisek `; obraz ponad limit załącznika`. Domyślnie `false`: wynik podaje ścieżkę, wymiary i skrót. |
| `diff_since` | string | nie | Porównanie z obrazem odniesienia: `last` (ostatni pełny zrzut ekranu tej sesji maszyny, wykonany bez `region` i `scale`) albo ścieżka pliku PNG na serwerze. Wynik dostaje dopisek `; zmiana N% w x,y SZERxWYS` albo `; zmiana 0%`. Domyślnie brak. |
| `region` | object | nie | Prostokąt obrazu do zachowania w pikselach: `width` i `height` wymagane (od 1), `x` i `y` od 0, domyślnie 0. Domyślnie cały obraz. |
| `scale` | number | nie | Skala zmniejszenia zapisanego obrazu, od 0.05 do 1. Domyślnie 1. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Porównanie `diff_since` liczy się na pełnym obrazie, przed zastosowaniem `region` i `scale`; prostokąt zmian jest podany w pikselach ekranu.

## Przykłady

Zrzut do katalogu sesji (obraz zaślepki klienta na rejestrze narzędzi):

```json
{"profile": "web"}
```

```text
zrzut: $DANACO_SESSION/native/vm/screens/design-studio-abcd1234-ekran-1.png 1920x1080 495414efb346
```

Porównanie z poprzednim zrzutem:

```json
{"diff_since": "last"}
```

```text
zrzut: $DANACO_SESSION/native/vm/screens/design-studio-abcd1234-ekran-2.png 1920x1080 5c26261255df; zmiana 0.39% w 0,0 90x90
```

Wycinek w skali 0.5 zapisany w katalogu projektu:

```json
{"path": "/srv/projekt/ekran.png", "region": {"x": 0, "y": 0, "width": 200, "height": 40}, "scale": 0.5}
```

```text
zrzut: /srv/projekt/ekran.png 100x20 732fab2f865e
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Narzędzie zapisuje jeden plik PNG; domyślna ścieżka w katalogu sesji ma kolejny numer i niczego nie nadpisuje. Wskazany `path` jest zapisywany bez podglądu, alarmu i migawki, więc nie wskazuj pliku, którego treść ma zostać.
- Ostatni zrzut sesji maszyny jest zapamiętywany (także zrzut z `VmDesignStudioInput` z `screenshot_after`): ostatni pełny zrzut służy jako odniesienie `diff_since: "last"`, a rozdzielczość pełnego ekranu ostatniego zrzutu jest granicą współrzędnych w `VmDesignStudioInput`. Plik zapisany pod wskazanym `path` nie zmienia numeracji plików w katalogu sesji.

## Pułapki i typowe błędy

- Zrzut z `region` albo `scale` zapisuje plik zmniejszony, ale granicą współrzędnych `VmDesignStudioInput` pozostaje rozdzielczość pełnego ekranu, a `diff_since: "last"` porównuje z ostatnim zrzutem pełnym (bez `region` i `scale`).
- `…; brak poprzedniego zrzutu do porównania` — `diff_since: "last"` przy pierwszym zrzucie sesji; wynik nie jest błędem.
- `…; obraz odniesienia nieczytelny` — ścieżka z `diff_since` nie istnieje; `…; porównanie niedostępne dla tego wariantu PNG` — obraz nie jest 8-bitowym PNG bez przeplotu.
- `ERR unsupported_image: Pola region i scale wymagają obrazu PNG 8-bitowego bez przeplotu.` — plik został zapisany bez zmian; pomiń `region` i `scale`.
- `…; obraz ponad limit załącznika` — `attach` pominięty, bo plik przekracza 3 000 000 bajtów; zmniejsz obraz przez `scale` albo `region`.
- `ERR protected_path: Ścieżka chroniona: dostęp odrzucony przez politykę.` — `path` w obszarze chronionym.
- `zrzut: klient nie zapisał pliku …` albo `EXIT 1 …` — brak sesji albo ekranu; sprawdź `VmDesignStudioStatus`.
- Sam wiersz wyniku nie pokazuje treści ekranu: obraz obejrzyj przez `Read`; wynik pracy oceniaj arkuszem `VmDesignStudioSheet`.

## Narzędzia powiązane

- `VmDesignStudioInput` — wykonuje akcje na ekranie; granicą współrzędnych są wymiary ostatniego zrzutu.
- `VmDesignStudioSheet` — zwraca arkusz podglądu z oceną wyniku pracy.
- `VmDesignStudioPreview` — podaje adres podglądu ekranu na żywo dla człowieka.
- `Read` — otwiera zapisany plik PNG, gdy trzeba zobaczyć obraz.
