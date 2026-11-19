---
name: vm-design-studio-render
description: "Render finalny poza gniazdem sandboxa projektowego: zlecenie, wykaz, anulowanie i odbiór wyniku. Używaj, gdy pada „wyrenderuj scenę”, „zleć render finalny”, „jaki jest stan renderu”, „anuluj render”, „pobierz gotowy render”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioRender
  plugin: vm
  version: "1.1.0"
---

# VmDesignStudioRender — render finalny poza gniazdem

## Do czego służy

`VmDesignStudioRender` obsługuje rendery finalne sandboxa projektowego w czterech trybach, z których każde wywołanie wybiera dokładnie jeden: `path` zleca render pliku albo katalogu z `/praca`, `list` wypisuje rendery konta, `cancel_id` anuluje render, a `fetch_id` z `target_dir` odbiera wynik do katalogu na serwerze. Render działa poza gniazdem sandboxa. Wynik to zwięzła odpowiedź klienta w zapisie `klucz: wartość`, `brak renderów` dla pustego wykazu albo `OK`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| zlecenie renderu finalnego | `VmDesignStudioRender` z `path` |
| stan i postęp zleconych renderów | `VmDesignStudioRender` z `list` |
| przerwanie renderu | `VmDesignStudioRender` z `cancel_id` |
| odbiór gotowego wyniku na serwer | `VmDesignStudioRender` z `fetch_id` i `target_dir` |
| szybki podgląd roboczy efektu | `VmDesignStudioSheet` |
| podgląd ekranu na żywo dla człowieka | `VmDesignStudioPreview` |
| pobranie zwykłych plików z `/praca` | `VmDesignStudioGet` |

## Polecenia i parametry

Narzędzie nie ma parametru wyboru polecenia; tryb wyznacza to z pól `path`, `list`, `cancel_id`, `fetch_id`, które zostało podane. Podanie dwóch albo żadnego jest błędem.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Profil sandboxa, którego dotyczy wywołanie; przy kilku sandboxach otwartych w tej samej sesji wskazuje właściwy. Domyślnie brak. |
| `path` | string | tryb | Plik albo katalog w `/praca` do renderu (według opcji narzędzia: plik `.blend`, kompozycja HyperFrames, plik `.kdenlive`). |
| `list` | boolean | tryb | Wykaz renderów konta. Domyślnie `false`. |
| `all` | boolean | nie | Z `list`: także starsze rendery. Domyślnie `false`. |
| `cancel_id` | string | tryb | Identyfikator renderu do anulowania, do 120 znaków. |
| `fetch_id` | string | tryb | Identyfikator renderu do odbioru, do 120 znaków; wymaga `target_dir`. |
| `target_dir` | string | z `fetch_id` | Katalog docelowy odbioru na serwerze; ścieżka przechodzi kontrolę zapisu. |
| `samples` | integer | nie | Liczba próbek renderu pliku `.blend`, od 1 do 100000. Domyślnie wartość projektu. |
| `resolution` | string | nie | Rozdzielczość w zapisie `SZERxWYS`, na przykład `1920x1080`. Domyślnie wartość projektu. |
| `frames` | string | nie | Klatka `A` albo zakres `A-B`, na przykład `1-10`. Domyślnie wartość projektu. |
| `format` | `png`, `exr`, `mp4`, `webm`, `mov` | nie | Format wyniku. Domyślnie wartość projektu. |
| `quality` | `draft`, `looks`, `delivery` | nie | Jakość renderu HyperFrames. Domyślnie wartość projektu. |
| `fps` | integer | nie | Liczba klatek na sekundę, od 1 do 240. Domyślnie wartość projektu. |
| `crf` | integer | nie | Współczynnik jakości CRF, od 0 do 63; mniejszy daje lepszą jakość. Domyślnie wartość projektu. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Opcje `samples`, `resolution`, `frames`, `format`, `quality`, `fps` i `crf` działają wyłącznie z `path`; w pozostałych trybach są pomijane.

## Przykłady

Zlecenie renderu sceny (odpowiedź klienta z testów programu):

```json
{"path": "scena.blend", "samples": 64, "resolution": "1920x1080", "frames": "1-10", "format": "png", "profile": "3d"}
```

```text
render: 0123456789ab
stan: zlecony
```

Wykaz renderów konta:

```json
{"list": true}
```

```text
pozycje (2):
- render=0123456789ab, stan=trwa, postep=40%
- render=fedcba987654, stan=gotowy
```

Odbiór gotowego renderu; klient nie zwrócił danych:

```json
{"fetch_id": "fedcba987654", "target_dir": "/srv/projekt/render"}
```

```text
OK
```

Dwa tryby naraz:

```json
{"list": true, "path": "x"}
```

```text
ERR invalid_argument: Podaj dokładnie jedno z pól: path (zlecenie renderu), list, cancel_id, fetch_id.
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result` z odpowiedzią na zlecenie, nie z gotowym renderem. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Render trwa poza gniazdem: po zleceniu sandbox można dalej używać albo zatrzymać. Stan sprawdza się trybem `list`, a wynik odbiera trybem `fetch_id`; narzędzie nie czeka na koniec renderu.
- Zlecenia i anulowania nie da się cofnąć; odbiór zapisuje pliki w `target_dir` po stronie klienta, bez alarmu przed nadpisaniem i bez migawki, więc `Undo` go nie obejmuje.
- Limit czasu jednego wywołania to 600 s (`DANACO_TOOLS_VM_RENDER_TIMEOUT_S`).

## Pułapki i typowe błędy

- `ERR invalid_argument: Podaj dokładnie jedno z pól: path (zlecenie renderu), list, cancel_id, fetch_id.` — podano dwa tryby albo żaden; `list: false` nie liczy się jako tryb.
- `ERR invalid_argument: Pole target_dir nie może być puste.` — `fetch_id` bez `target_dir`.
- `ERR invalid_argument: resolution: niezgodne ze wzorcem ^[0-9]+x[0-9]+$` — rozdzielczość to dwie liczby z literą `x`; `frames` to liczba albo zakres z łącznikiem.
- `EXIT 1 …` z komunikatem klienta — brak sandboxa, brak pliku w `/praca` albo nieznany identyfikator renderu.
- Wynik `OK` oznacza tylko przyjęcie polecenia bez danych zwrotnych; czy render się skończył, pokazuje `list`.
- Odbierz wynik do pustego albo nowego katalogu: odbiór nie ostrzega przed zastąpieniem istniejących plików.
- Identyfikator renderu pochodzi z odpowiedzi na zlecenie (`render: …`) albo z wykazu; identyfikator arkusza z `VmDesignStudioSheet` nim nie jest.
- `ERR protected_path: Ścieżka chroniona: dostęp odrzucony przez politykę.` — `target_dir` w obszarze chronionym.

## Narzędzia powiązane

- `VmDesignStudioSheet` — daje szybki podgląd roboczy z oceną przed zleceniem renderu.
- `VmDesignStudioPreview` — podaje adres podglądu ekranu na żywo; nie tworzy wyniku końcowego.
- `VmDesignStudioGet` — pobiera zwykłe pliki z `/praca`; wynik renderu odbiera to narzędzie.
- `VmDesignStudioExec` — wykonuje polecenia w sandboxie, w tym przygotowanie plików do renderu.
- `VmDesignStudioStop` — kończy sandbox; zlecony render trwa dalej poza gniazdem.
