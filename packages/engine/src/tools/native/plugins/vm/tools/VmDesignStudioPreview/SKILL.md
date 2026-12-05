---
name: vm-design-studio-preview
description: "Polecenie tunelu i adres podglądu ekranu sandboxa projektowego na żywo w przeglądarce. Używaj, gdy pada „daj link do podglądu studia”, „chcę zobaczyć ekran sandboxa”, „jak podejrzeć pracę na żywo”, „podaj adres noVNC”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioPreview
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmDesignStudioPreview/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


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
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Profil sandboxa, którego dotyczy wywołanie; przy kilku sandboxach otwartych w tej samej sesji wskazuje właściwy. Domyślnie brak. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `design-studio`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmDesignStudioInfo` w `$DANACO_SESSION/native/vm/guides/design-studio.md`.

### Forma lokalna (`local`)

- Wynik ma jeden wiersz `adres: http://127.0.0.1:<port>/vnc.html?autoconnect=1&resize=scale&password=<hasło>` (`DANACO_CODE_CLI_VM_LOCAL_STUDIO_PREVIEW_URL`), bez polecenia tunelu: adres prowadzi wprost do noVNC sandboxa na hoście Code CLI.
- Limit operacji 120 s.
- Wymagania hosta Code CLI: `docker` albo `podman` (bez KVM), co najmniej 2 wątki procesora, 4096 MB pamięci i 20 GB wolnego miejsca katalogu stanu; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"podglad"}`; polecenie tunelu SSH i adres noVNC podaje chmura.
- Nieudane nawiązanie połączenia jest ponawiane najwyżej 2 razy co 1000 ms (`DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRIES`, `DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRY_DELAY_MS`).
- Adres chmury `design-studio`: `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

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

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "profile": "web" }
```

```text
tunel: ssh -L 6080:127.0.0.1:6080 serwer
adres: http://127.0.0.1:6080/vnc.html
```

Forma lokalna (`form: "local"`): adres prowadzi wprost do noVNC sandboxa na hoście Code CLI, bez polecenia tunelu:

```json
{ "form": "local", "profile": "web" }
```

```text
adres: http://127.0.0.1:32771/vnc.html?autoconnect=1&resize=scale&password=Xk3v9QpL
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta: nie otwiera tunelu, nie uruchamia sandboxa i niczego nie zapisuje. Tunel zestawia człowiek poleceniem z wyniku na własnym komputerze.
- Wywołanie nie jest zaliczane do odczytów stanu: w sesji uruchomionej z `ttl_min` przesuwa termin samoczynnego zatrzymania.
- Limit czasu odpowiedzi klienta to 120 s (`DANACO_CODE_CLI_TOOLS_VM_SHORT_TIMEOUT_S`).
- Forma `local`: wynik to wiersz `adres: http://127.0.0.1:<port>/vnc.html?autoconnect=1&resize=scale&password=<hasło>` prowadzący wprost do noVNC sandboxa na hoście Code CLI, bez tunelu (wzorzec `DANACO_CODE_CLI_VM_LOCAL_STUDIO_PREVIEW_URL`).

## Pułapki i typowe błędy

- `podgląd wymaga sieci kontenera` (forma `local`) — sandbox uruchomiony z `DANACO_CODE_CLI_VM_LOCAL_STUDIO_NETWORK=none` nie ma opublikowanych portów.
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

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
