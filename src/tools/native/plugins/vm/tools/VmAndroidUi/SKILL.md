---
name: vm-android-ui
description: "Elementy interfejsu na ekranie urządzenia Android z tekstem, identyfikatorem zasobu i współrzędnymi środka. Używaj, gdy pada „gdzie jest przycisk”, „co jest na ekranie aplikacji”, „znajdź pole hasła”, „czy pojawił się komunikat”, oraz przed każdym dotknięciem elementu."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmAndroidUi
  plugin: vm
  version: "1.1.0"
---

# VmAndroidUi — elementy interfejsu urządzenia Android

## Do czego służy

`VmAndroidUi` odczytuje drzewo interfejsu bieżącego ekranu urządzenia puli `android` i zwraca elementy klikalne oraz elementy z tekstem, po jednym w wierszu `tekst|id-zasobu x,y`, gdzie `x,y` to środek elementu gotowy dla akcji `tap`. Pierwszy wiersz podaje `elementy: K z N` i ścieżkę pełnego drzewa w `$DANACO_SESSION/native/vm/ui/work-N.txt`. Narzędzie niczego nie zmienia w urządzeniu.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| współrzędne przycisku albo pola przed dotknięciem | `VmAndroidUi` |
| czy na ekranie jest oczekiwany tekst | `VmAndroidUi` z `find` |
| wygląd ekranu, obraz, układ graficzny | `VmAndroidScreenshot` |
| dotknięcie, tekst, gest | `VmAndroidInput` |
| dziennik aplikacji i wyjątki | `VmAndroidLogcat` |
| pełne drzewo interfejsu ze wszystkimi atrybutami | `Read` na pliku ze ścieżki w wyniku |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `find` | string | nie | Wyrażenie regularne, od 1 do 200 znaków, bez rozróżniania wielkości liter; zawęża wynik do wierszy, w których pasuje tekst albo identyfikator. Domyślnie brak: wszystkie elementy klikalne i z tekstem. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Element bez tekstu, który nie jest klikalny, jest pomijany; element klikalny bez tekstu ma wiersz zaczynający się od `|`. Tekstem elementu jest jego napis, a przy braku napisu opis dostępności.

## Przykłady

Wszystkie elementy klikalne i z tekstem (odpowiedź klienta z testów programu):

```json
{}
```

```text
elementy: 3 z 4; pełne drzewo: $DANACO_SESSION/native/vm/ui/work-42.txt
Zaloguj|pl.example.app:id/login 540,1200
Hasło|pl.example.app:id/pass 540,900
|pl.example.app:id/menu 50,60
```

Zawężenie wyrażeniem regularnym:

```json
{"find": "login|hasło"}
```

```text
elementy: 2 z 4; pełne drzewo: $DANACO_SESSION/native/vm/ui/work-43.txt
Zaloguj|pl.example.app:id/login 540,1200
Hasło|pl.example.app:id/pass 540,900
```

Niepoprawne wyrażenie:

```json
{"find": "("}
```

```text
ERR invalid_argument: Pole find nie jest poprawnym wyrażeniem regularnym.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Narzędzie wyłącznie czyta ekran: nie dotyka interfejsu i nie zmienia stanu aplikacji.
- Pełna odpowiedź klienta trafia do pliku drzewa w katalogu sesji przy każdym wywołaniu; w wyniku są tylko wiersze elementów.
- Liczba `N` w `elementy: K z N` obejmuje wszystkie elementy drzewa, także pominięte.

## Pułapki i typowe błędy

- `ERR invalid_argument: Pole find nie jest poprawnym wyrażeniem regularnym.` — znaki specjalne (`(`, `[`, `+`, `?`) poprzedź ukośnikiem wstecznym.
- `elementy: 0 z N` — nic nie pasuje do `find` albo ekran nie ma elementów z tekstem (widok rysowany w całości, gra, mapa); użyj `VmAndroidScreenshot`.
- `EXIT 1 …` z komunikatem klienta — brak sesji albo interfejs niedostępny; sprawdź `VmAndroidStatus`.
- Współrzędne opisują ekran w chwili odczytu: po przewinięciu, zmianie ekranu albo obrocie odczytaj elementy ponownie przed dotknięciem.
- Elementy poza widocznym obszarem listy nie występują w wyniku; przewiń akcją `scroll` w `VmAndroidInput` i odczytaj ponownie.
- `find` dopasowuje cały wiersz `tekst|id-zasobu x,y`, więc wzorzec liczbowy może trafić we współrzędne.
- Gdy klient zwróci tekst zamiast danych strukturalnych, wynik zawiera jego wiersze bez przekształcenia.
- `ERR pool_not_assigned: Pula android nie należy do przydziału maszyn tego profilu.` — pula poza przydziałem profilu.

## Narzędzia powiązane

- `VmAndroidInput` — wykonuje dotknięcia w punktach podanych przez to narzędzie.
- `VmAndroidScreenshot` — zapisuje obraz ekranu, gdy liczy się wygląd, a nie tekst.
- `VmAndroidLogcat` — zwraca dziennik urządzenia; nie opisuje ekranu.
- `Read` — czyta plik pełnego drzewa interfejsu wskazany w wyniku.
