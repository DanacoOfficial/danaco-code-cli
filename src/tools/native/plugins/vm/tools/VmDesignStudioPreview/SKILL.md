---
name: vm-design-studio-preview
description: "Polecenie tunelu i adres podglądu ekranu sandboxa projektowego na żywo w przeglądarce. Używaj, gdy pada „daj link do podglądu studia”, „chcę zobaczyć ekran sandboxa”, „jak podejrzeć pracę na żywo”, „podaj adres noVNC”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioPreview
  plugin: vm
  version: "1.1.0"
---

# VmDesignStudioPreview — adres podglądu ekranu sandboxa

## Do czego służy

`VmDesignStudioPreview` pyta klienta maszyn o podgląd ekranu działającego sandboxa projektowego i zwraca w osobnych wierszach `klucz: wartość` te pola odpowiedzi, które są poleceniem tunelu (`ssh …`) albo adresem (`http://…`, `https://…`): zwykle polecenie tunelu i adres podglądu noVNC. Wynik jest przeznaczony do przekazania człowiekowi. Narzędzie niczego nie uruchamia i nie zmienia.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| adres, pod którym człowiek zobaczy ekran sandboxa na żywo | `VmDesignStudioPreview` |
| obraz ekranu dla agenta | `VmDesignStudioScreenshot` |
| arkusz podglądu z oceną efektu pracy | `VmDesignStudioSheet` |
| wynik końcowy w pełnej jakości | `VmDesignStudioRender` |
| czy sandbox w ogóle działa | `VmDesignStudioStatus` |

## Polecenia i parametry

Narzędzie nie ma poleceń ani własnych parametrów poza wspólnymi.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Profil sandboxa, którego dotyczy wywołanie; przy kilku sandboxach otwartych w tej samej sesji wskazuje właściwy. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

## Przykłady

Tunel i adres podglądu (odpowiedź klienta z testów programu; pola `opis` i `port` zostały pominięte):

```json
{"profile": "web"}
```

```text
tunel: ssh -L 6080:127.0.0.1:6080 serwer
adres: http://127.0.0.1:6080/vnc.html
```

Odpowiedź bez polecenia tunelu i bez adresu jest zwracana w całości:

```json
{}
```

```text
port: 6080
```

Brak działającego sandboxa:

```json
{}
```

```text
EXIT 1 1.2 s
brak sesji
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta: nie otwiera tunelu, nie uruchamia sandboxa i niczego nie zapisuje. Tunel zestawia człowiek poleceniem z wyniku na własnym komputerze.
- Wywołanie nie jest zaliczane do odczytów stanu: w sesji uruchomionej z `ttl_min` przesuwa termin samoczynnego zatrzymania.
- Limit czasu odpowiedzi klienta to 120 s (`DANACO_TOOLS_VM_SHORT_TIMEOUT_S`).

## Pułapki i typowe błędy

- `EXIT 1 …` z komunikatem klienta — sandbox nie działa albo podgląd jest niedostępny; sprawdź `VmDesignStudioStatus`.
- Adres `http://127.0.0.1:…` działa dopiero po zestawieniu tunelu na komputerze człowieka; agent nie otworzy go z serwera i nie powinien próbować pobierać go narzędziem sieciowym.
- Podgląd znika razem z sandboxem: po `VmDesignStudioStop` adres przestaje działać.
- Wynik zawiera tylko pola będące poleceniem tunelu albo adresem; pozostałe pola odpowiedzi (opis, port) są w danych wyniku, nie w tekście.
- Przy kilku sandboxach tej samej sesji podaj `profile`, inaczej klient odmawia wyboru (według skilla maszyny).
- Do oceny efektu przez agenta podgląd się nie nadaje: obraz daje `VmDesignStudioScreenshot`, a ocenę `VmDesignStudioSheet`.
- `ERR pool_not_assigned: Pula design-studio nie należy do przydziału maszyn tego profilu.` — pula poza przydziałem profilu.
- `ERR invalid_argument: Pole vm_session: wartość nie może zaczynać się od „-”.` — popraw identyfikator sesji.

## Narzędzia powiązane

- `VmDesignStudioScreenshot` — zapisuje obraz ekranu sandboxa dla agenta.
- `VmDesignStudioSheet` — zwraca arkusz podglądu z oceną efektu pracy.
- `VmDesignStudioRender` — zleca wynik końcowy; podgląd służy tylko do oglądania.
- `VmDesignStudioStatus` — pokazuje, czy sandbox działa.
