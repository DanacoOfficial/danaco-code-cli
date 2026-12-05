<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/output-styles.md -->
<!-- Responsibility:   Documents output-styles.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Style odpowiedzi (src/output-styles)
Odpowiedzialność: Dokument opisuje style odpowiedzi modelu w Code CLI: style wbudowane, wybór stylu poleceniem i zmienną, sposób egzekwowania stylu w sesji, style własne z plików oraz zmienne konfiguracji.
Zależności:       Moduły src/output-styles, src/commands oraz sesja Code CLI.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Style odpowiedzi (src/output-styles)

Styl odpowiedzi określa formę, szczegółowość i sposób pracy modelu w rozmowie z użytkownikiem, na przykład zwięzłość wypowiedzi, rejestr formalny, objaśnienia edukacyjne albo samodzielne wykonywanie zadań. Styl nie zmienia uprawnień, zasad bezpieczeństwa ani wymagań poprawności technicznej.

## Style wbudowane

| Nazwa | Przeznaczenie |
|---|---|
| `default` | Domyślne zachowanie Code CLI bez dodatkowych wytycznych stylu. |
| `Proactive` | Model działa od razu, ogranicza pytania i przerwania oraz wybiera działanie zamiast planowania. Usuwanie danych, zmiany w systemach produkcyjnych i ujawnianie sekretów nadal wymagają wyraźnego potwierdzenia użytkownika. |
| `Concise` | Model odpowiada krótko: wynik stoi na początku, a wstępy, narracja i zakończenia streszczające są pomijane. Raporty błędów, ostrzeżenia dotyczące bezpieczeństwa i potwierdzenia działań nieodwracalnych zachowują pełną treść. |
| `Formal` | Model stosuje rejestr formalny: pełne zdania, precyzyjną terminologię i pełną poprawność zapisu, bez kolokwializmów, zwrotów grzecznościowych i komentarzy o sobie. Braki informacji są wskazywane wprost. |
| `Explanatory` | Model dołącza do pracy objaśnienia wyborów implementacyjnych i wzorców bazy kodu w ramkach „Wgląd”, umieszczanych w rozmowie, a nie w kodzie. |
| `Learning` | Model prosi o samodzielne napisanie krótkich fragmentów kodu (od 2 do 10 wierszy) przy decyzjach projektowych, wstawia w tym celu dokładnie jeden znacznik `TODO(human)` i czeka na wkład użytkownika. Obejmuje także ramki „Wgląd”. |

Wszystkie style wbudowane zachowują instrukcje kodu Code CLI i dodają do nich własną sekcję. Instrukcje stylów są napisane po polsku, lecz język odpowiedzi modelu wynika z języka, w którym pisze użytkownik.

## Wybór stylu

### Polecenie /output-style

- `/output-style` bez argumentu przedstawia wszystkie dostępne style z opisem i pochodzeniem (wbudowany, konto, projekt, polityka, plugin). Gwiazdka oznacza styl obowiązujący w sesji.
- `/output-style <nazwa>` ustawia styl. Wielkość liter nie ma znaczenia, a białe znaki na początku i na końcu nazwy są pomijane. Zmiana obowiązuje od następnej wiadomości w sesji.
- Nazwa nieznana nie zmienia stylu obowiązującego. Polecenie zwraca komunikat z podpowiedzią podobnej nazwy (na przykład `Concize` daje podpowiedź `Concise`) oraz listę dostępnych stylów.
- Nazwa stylu już obowiązującego kończy się komunikatem, że styl jest już ustawiony.

Przykład wykazu:

```
Style odpowiedzi (bieżący: Concise):
  default      Domyślne zachowanie Code CLI bez dodatkowych wytycznych stylu. [wbudowany]
  Proactive    Działa od razu, ogranicza pytania i przerwania, woli działanie od planowania. [wbudowany]
* Concise      Odpowiada krótko: wynik na początku, bez wstępów i narracji. [wbudowany]
  Formal       Rejestr formalny: pełne zdania, precyzyjna terminologia, bez kolokwializmów. [wbudowany]
```

### Wybór na starcie sesji

Zmienna `DANACO_CODE_CLI_OUTPUT_STYLE_SELECTED` wskazuje styl obowiązujący od pierwszej wiadomości. Nazwa jest rozpoznawana bez względu na wielkość liter. Nazwa spoza rejestru powoduje ostrzeżenie z listą dostępnych stylów i podpowiedzią, a w sesji obowiązuje wtedy styl domyślny.

Styl wybrany poleceniem nie jest zapisywany w transkrypcie sesji. Wznowiona sesja korzysta ze stylu wskazanego zmienną.

## Egzekwowanie stylu w sesji

Styl obowiązuje przez całą sesję, w każdym miejscu, w którym model odpowiada:

1. **Konfiguracja systemowa.** Styl jest wydzieloną sekcją „Styl odpowiedzi” w części stałej konfiguracji systemowej. Sekcja zawiera zasadę pierwszeństwa: w razie sprzeczności z ogólnymi wytycznymi o formie odpowiedzi pierwszeństwo ma styl, a w razie sprzeczności z wyraźnym poleceniem użytkownika dotyczącym formy bieżącej odpowiedzi pierwszeństwo ma polecenie użytkownika.
2. **Przypomnienie.** Na początku każdej tury do rozmowy trafia krótkie przypomnienie o obowiązującym stylu, ujęte w znaczniki `system-reminder`. Dla stylu `Proactive`, gdy pozostało wyłącznie oczekiwanie na zadanie w tle, przypomnienie poleca zakończyć turę do czasu powiadomienia.
3. **Kompakcja kontekstu.** Sekcja w konfiguracji systemowej pozostaje po kompakcji, a przypomnienie jest ponawiane od najbliższego żądania po kompakcji.
4. **Zmiana stylu.** Po zmianie stylu pierwsze przypomnienie zawiera opis zmiany i odwołuje wytyczne stylu poprzedniego. Powrót do stylu domyślnego jest zgłaszany tak samo, a następnie przypomnienia nie są wysyłane.
5. **Agenci w tle i narzędzia.** Styl obowiązujący w sesji, także wybrany poleceniem, jest przekazywany procesom agentów w tle zmienną `DANACO_CODE_CLI_OUTPUT_STYLE_SELECTED`, razem z zapisanymi w środowisku zmiennymi `DANACO_CODE_CLI_OUTPUT_STYLE_DIRECTORY`, `DANACO_CODE_CLI_OUTPUT_STYLE_MAX_FILE_BYTES` i `DANACO_CODE_CLI_OUTPUT_STYLE_REMINDER`.

Przypomnienie można wyłączyć zmienną `DANACO_CODE_CLI_OUTPUT_STYLE_REMINDER=false`; styl pozostaje wtedy wyłącznie w konfiguracji systemowej.

## Style własne

Styl własny to plik Markdown w katalogu stylów:

- warstwa konta: `~/.danaco/output-styles/`,
- warstwa projektu: `output-styles/` w katalogu roboczym sesji.

Nazwę katalogu określa zmienna `DANACO_CODE_CLI_OUTPUT_STYLE_DIRECTORY`. Style projektu przesłaniają style konta, a style konta przesłaniają style wbudowane o tej samej nazwie.

### Format pliku

```markdown
---
name: Przeglad
description: Odpowiedzi w postaci krótkiej listy kontrolnej
keep-coding-instructions: true
---
Odpowiadaj w postaci listy kontrolnej. Każdą pozycję zapisuj jednym zdaniem.
```

| Pole frontmattera | Znaczenie |
|---|---|
| `name` | Nazwa stylu; domyślnie nazwa pliku bez rozszerzenia `.md`. |
| `description` | Opis na liście stylów; domyślnie pierwszy niepusty wiersz treści. |
| `keep-coding-instructions` | Wartość `true` zachowuje instrukcje kodu Code CLI obok stylu. Domyślnie `false`: instrukcje stylu zastępują instrukcje kodu. Do pracy nad kodem zaleca się wartość `true`. |
| `force-for-plugin` | Dotyczy wyłącznie stylów pochodzących z pluginów; w pliku konta albo projektu jest ignorowane z ostrzeżeniem. |

Treść pliku po frontmatterze jest instrukcją stylu. Styl własny otrzymuje takie same egzekwowanie jak styl wbudowany; przypomnienie wskazuje wówczas sekcję stylu w konfiguracji systemowej.

### Pliki pomijane

Plik jest pomijany z ostrzeżeniem wyświetlanym na starcie sesji, gdy:

- jego rozmiar przekracza `DANACO_CODE_CLI_OUTPUT_STYLE_MAX_FILE_BYTES`,
- po frontmatterze nie zawiera treści instrukcji,
- jego nazwa to `default`, czyli nazwa zastrzeżona dla stylu domyślnego, bez względu na wielkość liter.

Pliki bez rozszerzenia `.md` i pliki, których nie da się odczytać, są pomijane bez ostrzeżenia.

## Zmienne konfiguracji

| Zmienna | Wartość domyślna | Znaczenie |
|---|---|---|
| `DANACO_CODE_CLI_OUTPUT_STYLE_SELECTED` | `default` | Nazwa stylu obowiązującego na starcie sesji. |
| `DANACO_CODE_CLI_OUTPUT_STYLE_DIRECTORY` | `output-styles` | Nazwa katalogu plików stylów w warstwach konta i projektu. |
| `DANACO_CODE_CLI_OUTPUT_STYLE_MAX_FILE_BYTES` | `1048576` | Największy rozmiar pliku stylu w bajtach. |
| `DANACO_CODE_CLI_OUTPUT_STYLE_REMINDER` | `true` | Dołączanie przypomnienia o stylu do tury, po kompakcji i po zmianie stylu. |

<!-- © Danaco Holding Group Sp. z o.o. Oprogramowanie własnościowe produktu Danaco Code. -->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
