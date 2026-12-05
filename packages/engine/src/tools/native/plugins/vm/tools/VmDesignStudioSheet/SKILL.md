---
name: vm-design-studio-sheet
description: "Arkusz podglądu pracy w sandboxie projektowym: identyfikator, ocena maszynowa i opcjonalnie plik PNG. Używaj, gdy pada „pokaż arkusz podglądu”, „jak wygląda efekt pracy w studiu”, „oceń wynik przed pobraniem”, „pokaż podgląd pliku z sandboxa”."
license: "Plik LICENSE pluginu vm"
metadata:
  tool: VmDesignStudioSheet
  plugin: vm
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/vm/tools/VmDesignStudioSheet/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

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
| `form` | string | nie | Forma pracy: `local` — maszyna budowana z wzorca na hoście Code CLI z jego zasobów (środowisko kontenerów, `/dev/kvm`, CPU, pamięć, dysk), `cloud` — gotowa maszyna w chmurze maszyn wirtualnych. Bez pola: forma, w której wystartowała sesja z tym samym `vm_session` (rejestr sesji), a bez niej wartość `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko, inaczej `cloud`). Forma niedostępna daje wynik błędu z powodami i stanem drugiej formy, bez wykonania operacji (kod `DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`, domyślnie 69). Domyślnie brak. |
| `vm_session` | string | nie | Identyfikator sesji maszyny: od 1 do 100 znaków z zakresu litery, cyfry, `.`, `_`, `@`, `-`; nie może zaczynać się od `-`. Inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI. |
| `profile` | `graphics`, `web`, `3d`, `animation`, `video` | nie | Profil sandboxa, którego dotyczy wywołanie; przy kilku sandboxach otwartych w tej samej sesji wskazuje właściwy. Domyślnie brak. |
| `target` | string | nie | Katalog albo plik PNG na serwerze do zapisu arkusza; ścieżka przechodzi kontrolę zapisu. Domyślnie brak: sam stan, a z `attach` albo `diff_since` plik `$DANACO_SESSION/native/vm/screens/design-studio-<sesja>-arkusz-N.png`. |
| `state` | boolean | nie | Wymusza sam stan bez pliku; wyklucza `target`, `attach` i `diff_since`. Domyślnie `false`. |
| `file` | string | nie | Ścieżka względna wobec `/praca`: arkusz tego pliku zamiast bieżącego arkusza profilu. Domyślnie bieżący arkusz profilu. |
| `attach` | boolean | nie | Dołącza obraz PNG do danych wyniku (pole `image`), o ile plik ma najwyżej 3 000 000 bajtów (`DANACO_CODE_CLI_TOOLS_VM_IMAGE_LIMIT_BYTES`); większy daje dopisek `; obraz ponad limit załącznika`. Domyślnie `false`: wynik podaje ścieżkę, wymiary i skrót. |
| `diff_since` | string | nie | Porównanie z obrazem odniesienia: `last` (ostatni pełny zrzut ekranu tej sesji maszyny, wykonany bez `region` i `scale`; arkusze nie są obrazem odniesienia) albo ścieżka pliku PNG na serwerze. Wynik dostaje dopisek `; zmiana N% w x,y SZERxWYS` albo `; zmiana 0%`. Domyślnie brak. |
| `region` | object | nie | Prostokąt obrazu do zachowania w pikselach: `width` i `height` wymagane (od 1), `x` i `y` od 0, domyślnie 0. Domyślnie cały obraz. |
| `scale` | number | nie | Skala zmniejszenia zapisanego obrazu, od 0.05 do 1. Domyślnie 1. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście, od 0; pełny wynik zawsze w pliku sesji. Domyślnie 1000. |

Forma `local`: arkusz buduje program sesji na żądanie z pliku `file` albo z najnowszego pliku bieżącej pracy w `/praca` właściwego dla profilu, po ustabilizowaniu pliku (`DANACO_CODE_CLI_VM_LOCAL_STUDIO_SHEET_SETTLE_S`). Miniatury według typu: obraz, SVG, PDF, strona w trzech szerokościach okna, klatki wideo, scena `.blend` w Workbench, klatki montażu melt; pole `ocena` podaje typ, rozmiar, wymiary, strony albo czas trwania. Niezmieniony plik daje ten sam `arkusz_id`; pole `uzupelnienie` jest puste. Błąd `w /praca nie ma pliku, z którego powstaje arkusz` znika po zapisaniu pracy w `/praca` albo wskazaniu pliku polem `file`.

## Formy pracy

Wybór formy: pole `form`; bez pola forma sesji maszyny z rejestru `$DANACO_SESSION/native/vm/sessions.json`, a bez wpisu `DANACO_CODE_CLI_TOOLS_VM_FORM_DEFAULT` (`auto`: `local`, gdy host obsłuży środowisko `design-studio`, inaczej `cloud`). Forma niedostępna daje wynik błędu z kodem 69 (`DANACO_CODE_CLI_TOOLS_VM_UNAVAILABLE_CODE`), powodami i stanem drugiej formy; operacja nie jest wtedy wykonywana. Pełną dokumentację obu form środowiska zapisuje `VmDesignStudioInfo` w `$DANACO_SESSION/native/vm/guides/design-studio.md`.

### Forma lokalna (`local`)

- `studio-sesja arkusz` w sandboxie buduje arkusz pliku `file` albo najnowszego pliku pracy profilu (do 8 poziomów katalogów, po ustabilizowaniu pliku 0.7 s, najdłużej 120 s): miniatury obrazu, SVG, PDF (4 strony), strony w szerokościach `1440x900,768x1024,390x844`, klatki wideo (4), scena `.blend` (25 %), klatki montażu; PNG i opis JSON w `/praca/.podglad` (ostatnie 15).
- Niezmieniony plik daje ten sam `arkusz_id`; pole `uzupelnienie` jest puste. Limit operacji 210 s (`DANACO_CODE_CLI_TOOLS_VM_SHEET_TIMEOUT_S`).
- Wymagania hosta Code CLI: `docker` albo `podman` (bez KVM), co najmniej 2 wątki procesora, 4096 MB pamięci i 20 GB wolnego miejsca katalogu stanu; host bez nich zgłasza powody i wskazuje formę `cloud`.

### Forma chmury (`cloud`)

- Nagłówek `{"op":"arkusz","tylko_stan","czekaj_s","profil","plik"}`; `czekaj_s` = 90 s z `file` (`DANACO_CODE_CLI_VM_CLOUD_SHEET_FILE_WAIT_S`), 0 s dla samego stanu (`DANACO_CODE_CLI_VM_CLOUD_SHEET_STATE_WAIT_S`), 30 s w pozostałych wywołaniach (`DANACO_CODE_CLI_VM_CLOUD_SHEET_WAIT_S`); PNG z ramki `dane` (do 64 MB).
- Odpowiedź: `arkusz_id`, `czas`, `profil`, `zrodlo`, `ocena`, `plik`, `uzupelnienie`, `pliki_dodatkowe`. Nieudane nawiązanie połączenia jest ponawiane najwyżej 2 razy co 1000 ms (`DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRIES`, `DANACO_CODE_CLI_VM_CLOUD_CONNECT_RETRY_DELAY_MS`).
- Adres chmury `design-studio`: `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_ENDPOINT` (domyślnie `unix:///run/danaco-vm-broker/api.sock`); `tls://host:port` i `tcp://127.0.0.1:port` wysyłają wiersz uwierzytelnienia z tokenem z pliku `DANACO_CODE_CLI_VM_CLOUD_DESIGN_STUDIO_TOKEN_FILE` albo `DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE`. Każde wywołanie, które nawiązało łącze, dopisuje wiersz rozliczenia do `$DANACO_SESSION/native/vm/cloud-billing.jsonl`.

## Przykłady

Sam stan arkusza (odpowiedź klienta z testów programu):

```json
{"profile": "web"}
```

```text
arkusz RRRRMMDD-150000-abcdef: ocena {ostrosc=0.9}
czas: 15:00
profil: strony
```

Arkusz jednego pliku z obrazem w danych wyniku:

```json
{"file": "index.html", "attach": true}
```

```text
arkusz RRRRMMDD-150000-abcdef: ocena {ostrosc=0.9}
czas: 15:00
profil: strony
plik: $DANACO_SESSION/native/vm/screens/design-studio-abcd1234-arkusz-5.png 1600x900 83dedc10b8f6
```

Zapis do pliku projektu z porównaniem do ostatniego zrzutu ekranu:

```json
{"target": "/work/projekt/arkusz.png", "diff_since": "last"}
```

```text
arkusz RRRRMMDD-150000-abcdef: ocena {ostrosc=0.9}
czas: 15:00
profil: strony
plik: /work/projekt/arkusz.png 1600x900 83dedc10b8f6; zmiana 100% w 0,0 1600x900
```

Sprzeczne pola:

```json
{"state": true, "attach": true}
```

```text
ERR invalid_argument: Pole state=true wyklucza pola target, attach i diff_since.
```

Ta sama operacja w formie chmury (`form: "cloud"`); wynik ma ten sam kształt co w formie lokalnej:

```json
{ "form": "cloud", "profile": "web" }
```

```text
arkusz RRRRMMDD-150000-abcdef: ocena {ostrosc=0.9}
czas: 15:00
profil: strony
```

Forma lokalna na hoście bez środowiska kontenerów (`form: "local"`); wynik błędu z kodem 69, operacja niewykonana:

```json
{ "form": "local", "profile": "web" }
```

```text
forma local niedostępna dla puli design-studio (pole form):
- środowisko kontenerów docker: brak programu na PATH
- środowisko kontenerów podman: brak programu na PATH
forma cloud dostępna: wywołaj VmDesignStudioSheet ponownie z form="cloud"
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana: `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Wywołanie liczy się jako użycie maszyny: w sesji uruchomionej z `ttl_min` odliczanie bezczynności rusza po nim od nowa.
- Bez `target`, `attach` i `diff_since` narzędzie niczego nie zapisuje. Plik w katalogu sesji dostaje kolejny numer; wskazany `target` jest zapisywany bez podglądu i migawki, więc nie wskazuj pliku, którego treść ma zostać.
- Obraz trafia do danych wyniku tylko z `attach` i tylko do 3 000 000 bajtów; inaczej wynik podaje ścieżkę, wymiary i skrót.
- Limit czasu odpowiedzi klienta to 210 s (`DANACO_CODE_CLI_TOOLS_VM_SHEET_TIMEOUT_S`).

## Pułapki i typowe błędy

- `ERR invalid_argument: Pole state=true wyklucza pola target, attach i diff_since.` — sam stan jest zachowaniem domyślnym; `state` pomiń.
- `diff_since: "last"` porównuje arkusz z ostatnim zrzutem ekranu z `VmDesignStudioScreenshot`, nie z poprzednim arkuszem; różne obrazy dają `zmiana 100%`. Do porównania arkuszy podaj w `diff_since` ścieżkę poprzedniego pliku arkusza.
- `…; brak poprzedniego zrzutu do porównania` — `last` bez wcześniejszego zrzutu ekranu w bieżącej sesji maszyny.
- `EXIT 1 …` z komunikatem klienta — brak sandboxa albo arkusz jeszcze nie istnieje; sprawdź `VmDesignStudioStatus` i zapisz pracę w `/praca`.
- Gdy klient odpowie tekstem zamiast danych (na przykład `arkusz w budowie`), wynik zawiera ten tekst; arkusz może opisywać stan sprzed ostatniego zapisu, więc ponów wywołanie po kolejnym kroku pracy.
- `plik: klient nie zapisał pliku …` — klient nie utworzył obrazu pod wskazaną ścieżką; wynik jest błędem.
- Arkusz to zestawienie podglądu z oceną maszynową, nie zrzut ekranu i nie wynik końcowy: okna programów pokazuje `VmDesignStudioScreenshot`, a pełną jakość daje `VmDesignStudioRender`.

## Narzędzia powiązane

- `VmDesignStudioScreenshot` — zapisuje surowy ekran sandboxa; jego ostatni zrzut jest odniesieniem dla `diff_since: "last"`.
- `VmDesignStudioGet` — pobiera wyniki z `/praca`; arkusz ogląda się przed pobraniem.
- `VmDesignStudioRender` — zleca wynik końcowy w pełnej jakości.
- `VmDesignStudioPreview` — podaje adres podglądu ekranu na żywo dla człowieka.
- `Read` — otwiera zapisany plik PNG arkusza.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
