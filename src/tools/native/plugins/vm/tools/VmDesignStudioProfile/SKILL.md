---
name: vm-design-studio-profile
description: "Zmiana profilu działającego sandboxa projektowego, czyli narzędzia głównego na ekranie, w obrębie tego samego rodzaju sandboxa. Używaj, gdy pada „przełącz studio na grafikę”, „zmień profil sandboxa”, „potrzebuję innego narzędzia w tym samym sandboxie”, „przejdź z 3D do animacji”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioProfile
  plugin: vm
  version: "1.1.0"
---

# VmDesignStudioProfile — zmiana narzędzia głównego sandboxa

## Do czego służy

`VmDesignStudioProfile` zmienia profil działającego sandboxa projektowego, czyli narzędzie główne otwarte na ekranie, na inny profil tego samego rodzaju sandboxa. Pliki w `/praca` zostają. Po zmianie narzędzie pyta o stan puli i zwraca jeden wiersz: `profil zmieniony na <profil>; sesja gotowa`, `…; sesja jeszcze się przełącza` albo `…; gotowość niepotwierdzona (brak sesji w stanie puli)`.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| inne narzędzie główne w tym samym sandboxie, bez utraty plików | `VmDesignStudioProfile` |
| profil innego rodzaju sandboxa | `VmDesignStudioStart` z innym `profile` i tym samym `project` (drugi sandbox obok) |
| inny katalog projektu | `VmDesignStudioStop`, potem `VmDesignStudioStart` |
| jaki profil ma działająca sesja i czy jest gotowa | `VmDesignStudioStatus` |
| które profile należą do jednego rodzaju sandboxa | `VmDesignStudioInfo` |

## Polecenia i parametry

Narzędzie nie ma poleceń.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Bieżący profil sandboxa, który ma zostać przełączony; potrzebny przy kilku sandboxach tej samej sesji. Domyślnie brak. |
| `new_profile` | `graphics`, `web`, `3d`, `animation`, `video` | tak | Profil docelowy. Musi należeć do tego samego rodzaju sandboxa co bieżący. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Rodzaje sandboxa według opisu pul z `VmDesignStudioInfo`: `graphics` i `web`, `3d` i `animation`, `video`.

## Przykłady

Zmiana z profilu `web` na `graphics` (odpowiedź klienta z testów programu):

```json
{"new_profile": "graphics", "profile": "web"}
```

```text
profil zmieniony na graphics; sesja gotowa
```

Zmiana przyjęta, sandbox jeszcze się przełącza:

```json
{"new_profile": "graphics"}
```

```text
profil zmieniony na graphics; sesja jeszcze się przełącza
```

Profil innego rodzaju sandboxa (wynik z odpowiedzią zaślepki klienta; brzmienie drugiego wiersza podaje klient maszyn):

```json
{"new_profile": "3d"}
```

```text
EXIT 1 1.2 s
profil 3d należy do innego rodzaju sandboxa
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Zmiana wymienia narzędzie główne na ekranie i arkusz podglądu; pliki w `/praca` zostają (według skilla maszyny). Zmianę odwraca wyłącznie ponowna zmiana profilu; `Undo` jej nie obejmuje.
- Gotowość jest potwierdzana jednym odczytem stanu puli zaraz po zmianie; narzędzie nie czeka na koniec przełączania.
- Limit czasu zmiany to 300 s (`DANACO_TOOLS_VM_RUN_TIMEOUT_S`).

## Pułapki i typowe błędy

- `EXIT 1 …` z komunikatem klienta — profil docelowy należy do innego rodzaju sandboxa albo sandbox nie działa; profil pozostaje bez zmian. Dla innego rodzaju uruchom drugi sandbox przez `VmDesignStudioStart`.
- `…; sesja jeszcze się przełącza` — zmiana przyjęta, narzędzie główne dopiero się otwiera; gotowość sprawdź przez `VmDesignStudioStatus` z `profile` równym nowemu profilowi.
- `…; gotowość niepotwierdzona (brak sesji w stanie puli)` — odczyt stanu nie znalazł sesji albo się nie udał; zmiana mogła się powieść, sprawdź `VmDesignStudioStatus`.
- `ERR invalid_argument: new_profile: dozwolone: graphics, web, 3d, animation, video` — nazwa profilu spoza listy; nazwy są angielskie.
- Potwierdzenie gotowości szuka sesji o tej samej nazwie w stanie puli dla nowego profilu; przy innej nazwie sesji podaj `vm_session`, inaczej wynik kończy się dopiskiem o gotowości niepotwierdzonej.
- Zapisz pracę w narzędziu głównym przed zmianą (na przykład akcją `key_combo` w `VmDesignStudioInput`).
- `ERR pool_not_assigned: Pula design-studio nie należy do przydziału maszyn tego profilu.` — pula poza przydziałem profilu.

## Narzędzia powiązane

- `VmDesignStudioStart` — uruchamia sandbox z profilem i projektem; potrzebny dla profilu innego rodzaju.
- `VmDesignStudioStatus` — pokazuje stan sesji po zmianie profilu.
- `VmDesignStudioInfo` — opisuje pule sandboxa i profile należące do jednego rodzaju.
- `VmDesignStudioInput` — obsługuje okno narzędzia głównego, w tym zapis pracy przed zmianą.
