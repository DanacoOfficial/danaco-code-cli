<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/installation.md -->
<!-- Responsibility:   Documents installation.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Instalacja, plik wykonywalny i komponenty
Odpowiedzialność: Dokument opisuje budowę pliku wykonywalnego per system, układ katalogów produktu, podział komponentów na osadzone w pliku i pobierane w paczkach z punktu dystrybucji, instalację komponentów przy starcie, parametry punktu dystrybucji, skrypt wydawcy oraz krok dociągania komponentów z sieci (provisioning) wraz ze zmiennymi, formatem manifestu i kodami błędów.
Zależności:       Moduły scripts/build-exe.ts, scripts/build-components.ts, scripts/build-distribution.ts, src/components, src/config/platform.ts, src/core/host-capabilities.ts, src/provisioning oraz src/engine/provisioning-step.ts.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Instalacja, plik wykonywalny i komponenty

Dokument opisuje budowę samodzielnego pliku wykonywalnego Danaco Code CLI dla każdego obsługiwanego
systemu, układ katalogów produktu na dysku, podział komponentów na osadzone w pliku i pobierane z punktu
dystrybucji, ich instalację i sprawdzanie przy każdym starcie, skrypt wydawcy oraz krok dociągania
komponentów z sieci (provisioning).

## Instalacja u użytkownika

Code CLI działa na dowolnej maszynie użytkownika w dowolnym kraju; nie wymaga żadnego serwera ani katalogu producenta poza interfejsem danaco-code.

1. Użytkownik pobiera plik wykonywalny dla swojego systemu i architektury (Linux albo Windows, x64) i sprawdza sumę z pliku `SHA256SUMS`.
2. Użytkownik umieszcza plik w katalogu z listy `PATH` i uruchamia `danaco-code --version`.
3. Użytkownik loguje się poleceniem `danaco-code login`: Code CLI wypisuje kod i adres, otwiera przeglądarkę, gdy jest dostępna, i zapisuje tokeny w magazynie kluczy systemu albo w zaszyfrowanym pliku w katalogu konfiguracji użytkownika. Opis zawiera dokument `docs/login.md`.
4. Polecenie `danaco-code status` pokazuje adres interfejsu, użytkownika i źródło poświadczenia.

Interfejs danaco-code jest jedynym adresem zewnętrznym produktu; opisuje go dokument `docs/api-address.md`. Dopóki adres produktu nie jest uzupełniony, Code CLI zgłasza komunikat „brak adresu interfejsu danaco-code (do dokończenia)”. Konfiguracja i stan leżą wyłącznie w katalogach użytkownika opisanych w sekcji „Katalogi produktu”; zmienna `DANACO_CODE_CLI_CODE_CONFIG_DIR` przenosi je do jednego wskazanego katalogu.

## 1. Plik wykonywalny per system

Plik wykonywalny zawiera całą logikę i wszystkie narzędzia natywne oraz te komponenty, które są małe i
wspólne dla wszystkich systemów (odczyt PDF i Tesseract.js). Biblioteki natywne zależne od systemu i
architektury, program ripgrep oraz modele (rozpoznawanie tekstu, poprawa obrazu, rozpoznawanie i synteza
mowy) są duże albo właściwe dla systemu, więc Code CLI dociąga je w paczkach z punktu dystrybucji przy
pierwszym uruchomieniu pliku i wymusza ich instalację: bez kompletu nie uruchamia sesji (sekcja 3). Plik
działa na maszynie bez repozytorium i bez katalogu `node_modules`.

| Cel kompilacji | Plik wynikowy | Format |
|---|---|---|
| `bun-linux-x64` | `danaco-code-linux-x64` | ELF |
| `bun-linux-arm64` | `danaco-code-linux-arm64` | ELF |
| `bun-windows-x64` | `danaco-code-windows-x64.exe` | PE |
| `bun-darwin-x64` | `danaco-code-darwin-x64` | Mach-O |
| `bun-darwin-arm64` | `danaco-code-darwin-arm64` | Mach-O |

### 1.1. Polecenia budowy

| Polecenie | Działanie |
|---|---|
| `bun run build:exe` | buduje plik dla systemu i architektury hosta budowy |
| `bun run build:exe:all` | buduje pliki dla wszystkich celów z tabeli |
| `bun run build:distribution` | buduje pliki, paczki i podpisany wykaz do wysłania na punkt dystrybucji (sekcja 3.9) |
| `bun scripts/build-exe.ts --dry-run` | wypisuje polecenia kompilacji bez ich wykonania (równoważne `--list`) |
| `bun run embed:check` | sprawdza, czy moduł wbudowanych zasobów jest aktualny |

Przykłady:

```
bun run build:exe
DANACO_CODE_CLI_BUILD_TARGETS=bun-linux-x64,bun-windows-x64 bun scripts/build-exe.ts
DANACO_CODE_CLI_BUILD_OUTPUT_DIR=out bun run build:exe:all
```

### 1.2. Zmienne budowy

| Zmienna | Wartość domyślna | Znaczenie |
|---|---|---|
| `DANACO_CODE_CLI_BUILD_ENTRY` | `src/cli.ts` | punkt wejścia kompilacji |
| `DANACO_CODE_CLI_BUILD_OUTPUT_DIR` | `dist` | katalog wyjściowy |
| `DANACO_CODE_CLI_BUILD_TARGETS` | brak (cel hosta) | lista celów oddzielonych przecinkami; ma pierwszeństwo przed `--all` |
| `DANACO_CODE_CLI_BUILD_COMPONENTS_KEY` | brak | klucz publiczny Ed25519 Danaco do sprawdzania podpisu wykazu, który budowa wpisuje do pliku wykonywalnego; bez niej obowiązuje stała `COMPONENTS_PUBLIC_KEY` z `src/components/distribution.ts` |

Przed kompilacją budowa generuje moduł wbudowanych zasobów (prompty, skille, przewodniki, wykazy) oraz
manifest komponentów (sekcja 3.3) i dla każdego celu tworzy punkt wejścia, który osadza pliki komponentów
osadzonych tego celu. Budowa nie zależy od katalogu programów żadnego serwera: pliki modeli i danych pobiera ze
źródeł oficjalnych i sprawdza ich sumy SHA-256 zapisane w wykazie `src/tools/native/media/assets/manifest.json`.
Kompilacja używa opcji `--compile-autoload-package-json`, bez której skompilowany plik wykonywalny nie
czyta plików `package.json` bibliotek z katalogu komponentów i nie rozwiązuje nazw pakietów w ich kodzie.
Po kompilacji każdy artefakt jest sprawdzany: format nagłówka musi odpowiadać celowi, w przeciwnym
razie budowa kończy się błędem `artefakt <plik> ma format <format>, oczekiwano <format>`. W katalogu
wyjściowym powstają pliki `<artefakt>.sha256` oraz zbiorczy plik `SHA256SUMS` zgodny z poleceniem
`sha256sum --check`:

```
cd dist && sha256sum --check SHA256SUMS
```

## 2. Katalogi produktu

Katalogi domyślne są wyznaczane z katalogów użytkownika właściwych dla systemu. Podkatalog produktu
ma domyślną nazwę `danaco-code`.

| Katalog | Linux | macOS | Windows |
|---|---|---|---|
| konfiguracja | `$XDG_CONFIG_HOME` albo `~/.config` | `~/Library/Application Support` | `%APPDATA%` |
| dane | `$XDG_DATA_HOME` albo `~/.local/share` | `~/Library/Application Support` | `%APPDATA%` |
| pamięć podręczna | `$XDG_CACHE_HOME` albo `~/.cache` | `~/Library/Caches` | `%LOCALAPPDATA%` |
| stan | `$XDG_STATE_HOME` albo `~/.local/state` | `~/Library/Application Support` | `%LOCALAPPDATA%` |

Do wartości z tabeli dołączany jest podkatalog produktu. Zmienne `DANACO_CONFIG_ROOT`,
`DANACO_CODE_CLI_DATA_ROOT`, `DANACO_CODE_CLI_CACHE_ROOT` i `DANACO_CODE_CLI_STATE_ROOT` wskazują katalog dosłownie (bez
dołączania podkatalogu), a `DANACO_CODE_CLI_PRODUCT_DIRECTORY` zmienia nazwę podkatalogu produktu. Zmienna
`DANACO_CODE_CLI_CODE_CONFIG_DIR` wskazuje jeden katalog całego produktu: konfiguracja leży w nim bezpośrednio, a
dane, pamięć podręczna i stan w podkatalogach `data`, `cache` i `state`; jawne korzenie mają pierwszeństwo
przed tą zmienną.

## 3. Komponenty

Komponenty to biblioteki, programy i pliki danych, bez których narzędzia Code CLI nie działają w pełni:
odczyt PDF, rozpoznawanie tekstu na obrazie i na skanie, poprawa obrazu, dekodowanie multimediów, rozpoznawanie i
synteza mowy oraz wyszukiwanie w plikach. Podział komponentów wynika z jednej zasady: plik wykonywalny zawiera
wyłącznie to, co jest małe i wspólne dla wszystkich systemów, a elementy duże i właściwe dla systemu Code CLI
dociąga w paczkach z punktu dystrybucji Danaco przy pierwszym uruchomieniu pliku (sekcja 3.5). Bez kompletu
komponentów Code CLI nie uruchamia sesji.

### 3.1. Wykaz komponentów

| Komponent | Sposób dostarczenia | Przeznaczenie | Języki | Zawartość | Rozmiar po rozpakowaniu |
|---|---|---|---|---|---|
| `pdfium` | w pliku wykonywalnym | odczyt dokumentów PDF | nie dotyczy | `@hyzyla/pdfium` 3.0.0, kod WebAssembly | 5 MB |
| `tesseract.js` | w pliku wykonywalnym | uzupełniające rozpoznawanie tekstu | zależnie od danych w `models-vision` | `tesseract.js` 7.0.0, jądra WebAssembly i zależności | 47 MB |
| `natives` | paczka właściwa dla systemu | dekodowanie multimediów, rozpoznawanie mowy, obliczenia ONNX Runtime | nie dotyczy | `node-av-lgpl` 7.1.0, `sherpa-onnx-node` 2.0.2, `onnxruntime-node` 1.23.2 z pakietami binarnymi celu | od 120 MB (macOS arm64) do 206 MB (Linux x64) |
| `ripgrep` | paczka właściwa dla systemu | wyszukiwanie w plikach (program `rg`) | nie dotyczy | ripgrep 15.2.0 w katalogu `bin` | od 4 MB do 5 MB |
| `models-vision` | paczka wspólna | rozpoznawanie tekstu i poprawa obrazu | polski, angielski, niemiecki, francuski, ukraiński, rosyjski | PP-OCRv6 średni (wykrywanie i rozpoznawanie pisma łacińskiego), PP-OCRv5 rozpoznawanie cyrylicy, dane Tesseract (sześć języków i wykrywanie układu), Real-ESRGAN `realesr-general-x4v3` | 173 MB |
| `models-speech` | paczka wspólna | rozpoznawanie mowy | 25 języków europejskich, w tym polski, angielski, niemiecki, francuski, ukraiński, rosyjski | Parakeet TDT 0.6B v3 INT8 | 639 MB |
| `models-voice` | paczka wspólna | synteza mowy | polski | trzy głosy Piper (`gosia`, `darkman`, `mc_speech`) | 181 MB |

Plik wykonywalny zawiera zatem około 52 MB komponentów oprócz własnego kodu, zasobów wbudowanych i środowiska
uruchomieniowego Bun. Dla każdego systemu Code CLI pobiera pięć paczek: dwie właściwe dla systemu (`natives`
i `ripgrep`) oraz trzy wspólne (`models-vision`, `models-speech`, `models-voice`). Paczki innych systemów nie są
pobierane.

Programy systemowe, które normalnie instaluje system, nie są komponentami w paczkach (sekcja 3.8). Serwery
języków (LSP) są instalowane przez ekosystem danego języka na życzenie użytkownika i nie należą do kompletu, a
przeglądarka działa wyłącznie w obrazie środowiska projektowego maszyny wirtualnej, więc Code CLI nie pobiera jej
na hosta.

### 3.2. Dobór rozwiązań mediów

Rozpoznawanie tekstu działa na modelach PP-OCR uruchamianych w ONNX Runtime, a Tesseract jest uzupełnieniem.
Wybór wynika z pomiarów błędu znakowego (CER) z karty `ocrmypdf` w katalogu programów Danaco: na skanie niewyraźnym
Tesseract pominął całą stronę (CER 100 %), a PP-OCRv6 dał CER poniżej 10 %. Pismo łacińskie czyta model PP-OCRv6,
który zawiera polskie, niemieckie i francuskie litery diakrytyczne. Modele PP-OCRv6 nie obejmują cyrylicy, więc
dla języka ukraińskiego i rosyjskiego Code CLI używa modelu PP-OCRv5 dla cyrylicy; w pomiarze na skanach
zdegradowanych dał on CER poniżej 1,5 %. Gdy lista języków zawiera oba pisma, dla każdego wiersza wybierany jest
wynik cyrylicki wyłącznie wtedy, gdy większość jego liter jest cyrylicą. Przed odczytem obraz jest prostowany
(wykrycie pochylenia do 8°), odszumiany siłą zależną od zmierzonego szumu, wyrównywany co do tła i kontrastu, a
obraz o drobnym tekście jest powiększany siecią Real-ESRGAN i odczytywany ponownie.

Rozpoznawanie mowy korzysta z modelu Parakeet TDT 0.6B v3, który obejmuje 25 języków europejskich, w tym wszystkie
sześć wymaganych języków. Model nie zwraca języka, więc Code CLI rozpoznaje język po słowach i literach
transkrypcji. Odczyt krótkiego filmu łączy klatki kluczowe (z tekstem rozpoznanym na klatkach i opisem od modelu
sesji) z transkrypcją ścieżki dźwiękowej.

### 3.3. Manifest komponentów

Manifest leży w pliku `src/components/manifest.json` i jest wbudowany w plik wykonywalny. Generuje go skrypt
`scripts/build-components.ts` (polecenie `bun run build:components`), który uruchamiają także
`bun run build:exe` i `bun run build:distribution`. Dla każdego komponentu manifest podaje identyfikator, nazwę,
wersję, rodzaj (`package` albo `data`), sposób dostarczenia (`embedded` albo `download`), przeznaczenie, pakiety
źródłowe oraz pliki: pliki wspólne w polu `shared` i pliki właściwe dla celu (`linux-x64`, `linux-arm64`,
`darwin-x64`, `darwin-arm64`, `windows-x64`) w polu `targets`. Każdy plik ma ścieżkę względną w katalogu
komponentów, rozmiar w bajtach i sumę SHA-256. Wersja komponentu pobieranego składa się z wersji produktu i skrótu
listy jego plików, więc zmiana zawartości zmienia nazwę paczki.

| Polecenie | Działanie |
|---|---|
| `bun run build:components` | oblicza manifest dla celu hosta i zapisuje go w repozytorium |
| `bun run build:components -- --all` | oblicza manifest dla wszystkich celów |
| `bun run build:components -- <cel> --check` | sprawdza, czy zapisany manifest odpowiada plikom celu |

Pakiety binarne celów innych niż cel hosta skrypt pobiera z rejestru pakietów i odrzuca pakiet, którego suma
kontrolna różni się od sumy zapisanej w pliku `bun.lock`. Archiwa programu ripgrep skrypt pobiera z oficjalnego
wydania i sprawdza ich sumy SHA-256 zapisane w skrypcie. Pliki modeli i danych skrypt pobiera z oficjalnych adresów
wskazanych w wykazie `src/tools/native/media/assets/manifest.json` i odrzuca plik, którego suma SHA-256 różni się
od sumy z wykazu.

### 3.4. Katalog komponentów

Katalog komponentów leży w katalogu danych produktu (sekcja 2), w podkatalogu `components`:

| System | Katalog komponentów |
|---|---|
| Linux | `$XDG_DATA_HOME/danaco-code/components` albo `~/.local/share/danaco-code/components` |
| macOS | `~/Library/Application Support/danaco-code/components` |
| Windows | `%APPDATA%\danaco-code\components` |

Zmienna `DANACO_CODE_CLI_DATA_ROOT` przenosi katalog danych, a razem z nim katalog komponentów. W katalogu leży drzewo
`node_modules` z bibliotekami, podkatalog `media` z modelami i danymi narzędzi mediów oraz podkatalog `bin` z
programem `rg`, który Code CLI dodaje na początek zmiennej `PATH` procesu. Pomocnicze podkatalogi `.downloads`
(pobierane archiwa i pliki częściowe) oraz `.staging` (rozpakowywanie), a także plik `.verified.json` (zapis
sprawdzonych plików) służą wyłącznie instalacji. Biblioteki ładują swoje pliki natywne, kod WebAssembly, wątki
robocze i dane z tego katalogu, a nie z katalogu `node_modules` repozytorium. Przy uruchomieniu ze źródeł korzeń
drzewa bibliotek wyznacza katalog repozytorium, a pliki danych mediów leżą w katalogu
`src/tools/native/media/assets/store`.

### 3.5. Instalacja przy starcie

Przy pierwszym uruchomieniu pliku wykonywalnego i zawsze, gdy komponentu brakuje albo jest uszkodzony, Code CLI
wykonuje przed jakąkolwiek pracą sesji następujące kroki:

1. Odczytuje manifest i wybiera pliki celu, w którym działa.
2. Sprawdza obecność i rozmiar każdego pliku w katalogu komponentów oraz jego sumę SHA-256. Plik, którego rozmiar i
   czas zmiany zgadzają się z zapisem poprzedniego pełnego sprawdzenia, nie jest liczony ponownie; każda zmiana
   pliku wymusza liczenie sumy.
3. Odtwarza brakujące albo uszkodzone pliki komponentów osadzonych z zawartości pliku wykonywalnego, atomowo i z
   kontrolą sumy.
4. Dla brakujących albo uszkodzonych plików komponentów pobieranych odczytuje adres interfejsu produktu i klucz
   dostępu konta (sekcja 3.6), pobiera podpisany wykaz paczek bieżącego systemu żądaniem
   `GET <adres>/v1/code/components/manifest?target=<system>-<architektura>&version=<wersja>` z nagłówkiem
   `Authorization: Bearer <klucz dostępu>` i sprawdza podpis Ed25519 z nagłówka `X-Danaco-Signature` kluczem
   publicznym Danaco. Wykaz z niepoprawnym podpisem albo dla innego celu zostaje odrzucony przed pobraniem
   jakiejkolwiek paczki.
5. Pobiera wyłącznie paczki potrzebne dla bieżącego systemu (żądanie `GET <adres>/v1/code/components/packages/<id>`
   z tym samym nagłówkiem `Authorization`).
   Pobieranie jest strumieniowe i wznawiane od liczby bajtów zapisanych w pliku częściowym (nagłówek `Range`);
   nieudana próba jest ponawiana pięć razy z narastającym odstępem. Na wyjściu błędów pojawia się postęp w
   megabajtach i procentach.
6. Sprawdza rozmiar i sumę SHA-256 archiwum z wykazem, rozpakowuje je do katalogu `.staging`, porównuje rozmiar i
   sumę każdego pliku z manifestem i dopiero wtedy zastępuje pliki docelowe, każdy jedną operacją zmiany nazwy.
   Plik niekompletny nigdy nie trafia do katalogu komponentów; pozostałości po przerwaniu są usuwane przy
   następnym starcie albo wznawiane.
7. Sprawdza komplet jeszcze raz, instaluje programy systemowe (sekcja 3.8) i uruchamia właściwy punkt wejścia.

Gdy komplet plików jest poprawny, Code CLI niczego nie pobiera, nie łączy się z siecią i niczego nie wypisuje.
Kroku nie wyłącza żadne ustawienie ani zmienna środowiskowa, a obejmuje on także polecenia `--version` i `--help`.

### 3.6. Punkt dystrybucji

Punkt dystrybucji komponentów jest częścią interfejsu produktu, więc Code CLI ma jeden adres zewnętrzny:
stałą `PRODUCT_API_URL` w pliku `src/components/distribution.ts`, której wartość jest dziś pusta (do dokończenia).
Zmienna środowiska `DANACO_CODE_CLI_CODE_API_URL` zastępuje ją wyłącznie na potrzeby administratora i testów; osobnej zmiennej
adresu punktu dystrybucji nie ma. Klucz publiczny Ed25519 Danaco do sprawdzania podpisu wykazu jest stałą
`COMPONENTS_PUBLIC_KEY` w tym samym pliku, również pustą (do dokończenia); skrypt wydawcy wpisuje do pliku
wykonywalnego klucz pary, którą podpisuje wykaz. Klucz dostępu konta Code CLI odczytuje z istniejących źródeł
(zmienna `DANACO_CODE_CLI_ACCESS_KEY`, plik wskazany zmienną `DANACO_CODE_CLI_ACCESS_KEY_FILE`, magazyn klucza) i przesyła w nagłówku
`Authorization: Bearer`. Adres z protokołem http jest przyjmowany wyłącznie dla hosta lokalnego.

| Żądanie | Odpowiedź |
|---|---|
| `GET <adres>/v1/code/components/manifest?target=<system>-<architektura>&version=<wersja>` | wykaz paczek w formacie JSON; podpis Ed25519 wykazu w nagłówku `X-Danaco-Signature` |
| `GET <adres>/v1/code/components/packages/<id>` | archiwum `tar.gz` paczki; obsługa zakresów bajtów (`Range`) |

Przy pustym adresie albo pustym kluczu publicznym skompilowany plik wykonywalny, któremu brakuje któregokolwiek
komponentu pobieranego, zgłasza „brak punktu dystrybucji komponentów (do dokończenia)” z nazwami brakujących wartości
oraz listą brakujących komponentów i nie uruchamia sesji. Pozycja do dokończenia jest widoczna w każdym przebiegu
testów jako test oznaczony `todo` w pliku `tests/components/distribution-todo.test.ts`; test nie blokuje
pozostałych i znika, gdy obie stałe dostaną wartości.

### 3.7. Zachowanie przy błędzie

Gdy komplet nie powstanie, Code CLI nie uruchamia sesji, wypisuje na wyjściu błędów wiersz
`Danaco Code: sesja nie została uruchomiona, <przyczyna>; brakujące komponenty: <lista>` i kończy proces kodem 1.
Przyczyną jest jedna z sytuacji:

| Przyczyna | Opis |
|---|---|
| `brak punktu dystrybucji komponentów (do dokończenia): nie ustawiono <wartości>` | adres interfejsu produktu albo klucz publiczny są puste |
| `brak klucza dostępu konta Danaco, którego wymaga punkt dystrybucji komponentów; …` | brak zalogowanego konta i klucza dostępu |
| `punkt dystrybucji komponentów odrzucił klucz dostępu (<kod>)` | odpowiedź 401 albo 403 |
| `punkt dystrybucji komponentów jest niedostępny (<adres>): <opis>` | brak połączenia z punktem dystrybucji |
| `punkt dystrybucji komponentów odpowiedział kodem <kod> dla <plik>` | punkt nie udostępnia wykazu |
| `podpis wykazu paczek komponentów jest niezgodny z kluczem publicznym Danaco; wykaz odrzucono` | wykaz zmieniony albo podpisany innym kluczem |
| `wykaz punktu dystrybucji nie zawiera paczki <nazwa>` | wykaz nie obejmuje potrzebnej paczki |
| `instalacja paczki <nazwa> nie powiodła się: <opis>` | pobieranie wyczerpało próby, suma archiwum jest zła albo zawartość różni się od manifestu |
| `komponent „<nazwa>”, plik <ścieżka>: plik wykonywalny nie zawiera osadzonej zawartości tego pliku` | błąd zawartości osadzonej |
| `system <system> i architektura <architektura> nie mają zestawu komponentów` | cel nie należy do obsługiwanych celów |

Pliki częściowe archiwów w katalogu `.downloads` zostają i są wznawiane przy następnym starcie; pliki
tymczasowe `.part` komponentów osadzonych są usuwane po błędzie.

### 3.8. Programy systemowe

Klienta OpenSSH (`ssh`, `ssh-keygen`), git, GnuPG, rsync i archiwizator 7z instaluje menedżer pakietów systemu.
Po zainstalowaniu komponentów Code CLI wykrywa braki wykrywaczem zdolności hosta (`src/core/host-capabilities.ts`),
buduje plan instalacji i wykonuje go menedżerem pakietów (apt-get, dnf, pacman, zypper, apk, brew), gdy proces ma
uprawnienia administratora albo menedżer ich nie wymaga (Homebrew). Gdy uprawnień brakuje, Code CLI wypisuje
dokładne polecenie, na przykład `sudo apt-get install -y git rsync`, i kontynuuje start; brak programu systemowego
nie blokuje sesji. Program qemu i środowiska kontenerowe są opcjonalne i nie trafiają do planu.

### 3.9. Strona wydawcy

Skrypt `scripts/build-distribution.ts` (polecenie `bun run build:distribution`) kompiluje plik wykonywalny każdego
wskazanego celu, pakuje komponenty pobierane w archiwa `tar.gz` (paczki właściwe dla każdego systemu i paczki
wspólne), buduje wykaz paczek, podpisuje go kluczem prywatnym Ed25519 Danaco i układa wynik w gotowym katalogu do
wysłania na punkt dystrybucji. Skrypt niczego nie wysyła.

| Polecenie | Działanie |
|---|---|
| `bun run build:distribution -- --generate-key <katalog>` | tworzy parę kluczy podpisu i wypisuje klucz publiczny do wpisania w stałą `COMPONENTS_PUBLIC_KEY` |
| `bun run build:distribution -- --all --signing-key <plik.pem>` | buduje wszystkie cele |
| `bun run build:distribution -- linux-x64 windows-x64 --out <katalog> --signing-key <plik.pem>` | buduje wskazane cele do wskazanego katalogu |

Klucz prywatny można podać także zmienną `DANACO_CODE_CLI_COMPONENTS_SIGNING_KEY_FILE`. Katalog wynikowy (domyślnie
`dist/distribution`) ma układ: katalog `manifests` z wykazem każdego celu (`<cel>.json`) i jego podpisem
(`<cel>.sig`), katalog `packages` z archiwami `<id>.tar.gz`, katalog `executables` z plikami wykonywalnymi, plik
`SHA256SUMS` i plik `components-public-key.txt` z kluczem publicznym pary podpisu. Interfejs produktu odpowiada
na żądania z sekcji 3.6 zawartością tego katalogu: wykaz z pliku `manifests/<cel>.json` z podpisem z pliku
`manifests/<cel>.sig` w nagłówku `X-Danaco-Signature` oraz archiwum z pliku `packages/<id>.tar.gz`.

### 3.10. Test na czystej maszynie

Polecenie `bun run test:clean-machine` buduje katalog dystrybucji dla linux-x64 (kluczem utworzonym na czas
testu), udostępnia go lokalnym serwerem odtwarzającym interfejs produktu (adres w `DANACO_CODE_CLI_CODE_API_URL`, klucz
dostępu w `DANACO_CODE_CLI_ACCESS_KEY`), kopiuje plik wykonywalny do pustego katalogu poza repozytorium i uruchamia
go z pustym katalogiem domowym. Test sprawdza, że pierwsza instalacja pobiera komplet paczek tylko dla bieżącego
systemu, drugi start niczego nie pobiera i niczego nie zmienia, uszkodzony i usunięty plik zostają naprawione przez
pobranie tylko ich paczek, niedostępny punkt dystrybucji, brak adresu, brak klucza dostępu, klucz dostępu odrzucony przez punkt i wykaz
podpisany obcym kluczem dają odmowę bez sesji, a
funkcje mediów działają z pliku wykonywalnego: odczyt skanów zdegradowanych w sześciu językach, poprawa obrazu,
transkrypcja rozmów w sześciu językach z rozpoznaniem języka i odczyt krótkiego filmu. Zmienna
`DANACO_CLEAN_MACHINE_DISTRIBUTION` pozwala użyć gotowego katalogu dystrybucji zamiast budowy.

### 3.11. Uruchomienie ze źródeł

Przy uruchomieniu poleceniem `bun src/cli.ts` nie ma osadzonej zawartości ani punktu dystrybucji, więc Code CLI nie
instaluje komponentów. Biblioteki są wtedy czytane z katalogu `node_modules` repozytorium, a pliki danych mediów
z katalogu wskazanego zmienną `DANACO_CODE_CLI_TOOLS_MEDIA_ASSETS_DIR` albo z katalogu
`src/tools/native/media/assets/store`, który przygotowuje polecenie
`bun src/tools/native/media/assets/prepare.ts`.

### 3.12. Android

Dodanie celu kompilacji dla Androida jest opisane w sekcji 5; cel nie został dodany.

## 4. Dociąganie komponentów z sieci

Wiersz poleceń nie udostępnia podpolecenia `install`. Dociąganie komponentów jest krokiem
wykonywanym automatycznie na początku każdej sesji, o ile skonfigurowano źródło manifestu. Gdy
żadne źródło manifestu nie jest skonfigurowane, krok kończy się natychmiast, bez odczytu plików i bez
dostępu do sieci.

### 4.1. Przebieg kroku

1. Odczyt manifestu ze źródła o następującym pierwszeństwie: treść wbudowana
   (`DANACO_CODE_CLI_PROVISIONING_MANIFEST_INLINE`), plik lokalny (`DANACO_CODE_CLI_PROVISIONING_MANIFEST_PATH`),
   adres HTTPS (`DANACO_CODE_CLI_PROVISIONING_MANIFEST_URL`).
2. Dla każdego komponentu sprawdzenie obecności w składzie: plik musi istnieć, mieć rozmiar zgodny z
   `sizeBytes` i sumę kontrolną zgodną z manifestem.
3. Pobranie brakujących komponentów z adresu
   `<BASE_URL>/<id>/<version>/<nazwa pliku>`, równolegle, z ograniczeniem liczby pobrań.
4. Kontrola rozmiaru i sumy kontrolnej oraz, zależnie od polityki, podpisu.
5. Zapis do katalogu składu.

Krok nigdy nie wyłącza komponentu ani narzędzia: brak komponentu skutkuje próbą dociągnięcia, a
niepowodzenie kończy się błędem `ERR_PROVISIONING_INCOMPLETE` z listą komponentów, których nie
dostarczono.

### 4.2. Zmienne konfiguracji

| Zmienna | Wartość domyślna | Znaczenie |
|---|---|---|
| `DANACO_CODE_CLI_PROVISIONING_BASE_URL` | brak | korzeń źródła artefaktów; wymagany do pobierania |
| `DANACO_CODE_CLI_PROVISIONING_MANIFEST_URL` | brak | adres manifestu |
| `DANACO_CODE_CLI_PROVISIONING_MANIFEST_PATH` | brak | plik manifestu |
| `DANACO_CODE_CLI_PROVISIONING_MANIFEST_INLINE` | brak | treść manifestu w postaci JSON |
| `DANACO_CODE_CLI_PROVISIONING_STORE_DIR` | brak | jawny katalog składu; zastępuje wartość obliczoną |
| `DANACO_CODE_CLI_PROVISIONING_STORE_SUBDIR` | `components` | podkatalog składu w katalogu danych |
| `DANACO_CODE_CLI_PROVISIONING_CONCURRENCY` | `4` | liczba równoległych pobrań (minimum 1) |
| `DANACO_CODE_CLI_PROVISIONING_MAX_RETRIES` | `3` | liczba ponowień pobrania (minimum 0) |
| `DANACO_CODE_CLI_PROVISIONING_RETRY_BASE_MS` | `500` | opóźnienie przed pierwszym ponowieniem; każde kolejne jest dwukrotnie dłuższe |
| `DANACO_CODE_CLI_PROVISIONING_TIMEOUT_MS` | `60000` | limit czasu jednego pobrania (minimum 1) |
| `DANACO_CODE_CLI_PROVISIONING_DIGEST` | `sha256` | algorytm skrótu stosowany przy weryfikacji |
| `DANACO_CODE_CLI_PROVISIONING_VERIFY_POLICY` | `off` | polityka podpisów: `off`, `warn`, `require` |
| `DANACO_CODE_CLI_PROVISIONING_ALLOW_INSECURE` | `false` | dopuszcza adresy `http://` |

Wartości liczbowe niespełniające minimum są zastępowane wartością domyślną. Skład domyślny leży w
katalogu danych (sekcja 2), w podkatalogu `components`.

### 4.3. Format manifestu

Manifest jest dokumentem JSON z niepustą listą `components`. Identyfikatory komponentów nie mogą się
powtarzać.

| Pole | Typ | Wymagane | Opis |
|---|---|---|---|
| `id` | napis | tak | identyfikator komponentu |
| `version` | napis | tak | wersja komponentu |
| `purpose` | napis | tak | opis przeznaczenia |
| `sizeBytes` | liczba całkowita ≥ 0 | tak | oczekiwany rozmiar |
| `checksum.algorithm` | napis | tak | algorytm skrótu |
| `checksum.value` | napis szesnastkowy | tak | oczekiwana suma kontrolna |
| `fileName` | napis | nie | nazwa pliku; domyślnie `<id>-<version>.bin` |
| `signature` | napis | nie | podpis artefaktu |
| `signatureAlgorithm` | `ed25519`, `openpgp`, `ssh` | nie | algorytm podpisu; domyślnie `DANACO_CODE_CLI_CRYPTO_SIGN_ALGORITHM` |
| `signatureKeyId` | napis | nie | identyfikator klucza zaufanego |

Przykład:

```
{
  "components": [
    {
      "id": "ocr-model",
      "version": "1.0.0",
      "purpose": "model rozpoznawania tekstu",
      "sizeBytes": 1048576,
      "checksum": { "algorithm": "sha256", "value": "<suma szesnastkowa>" }
    }
  ]
}
```

Uruchomienie z manifestem lokalnym i źródłem HTTPS:

```
export DANACO_CODE_CLI_PROVISIONING_MANIFEST_PATH=/ścieżka/do/manifest.json
export DANACO_CODE_CLI_PROVISIONING_BASE_URL=https://komponenty.example.com/danaco
danaco-code
```

### 4.4. Podpisy komponentów

Polityka `DANACO_CODE_CLI_PROVISIONING_VERIFY_POLICY` określa reakcję na wynik weryfikacji podpisu:
`off` pomija weryfikację, `warn` akceptuje komponent z ostrzeżeniem, `require` odrzuca komponent bez
ważnego podpisu zaufanego klucza. Zaufane klucze pochodzą z magazynu zaufania sektora kryptografii
(`DANACO_CODE_CLI_CRYPTO_TRUSTED_KEYS`, `DANACO_CODE_CLI_CRYPTO_TRUSTED_KEYS_DIR`).

### 4.5. Kody błędów

| Kod | Przyczyna |
|---|---|
| `ERR_PROVISIONING_NO_SOURCE` | nie skonfigurowano `DANACO_CODE_CLI_PROVISIONING_BASE_URL` |
| `ERR_PROVISIONING_INVALID_URL` | adres źródłowy jest składniowo nieprawidłowy |
| `ERR_PROVISIONING_INSECURE_SOURCE` | adres nie używa HTTPS, a `DANACO_CODE_CLI_PROVISIONING_ALLOW_INSECURE` ma wartość `false` |
| `ERR_PROVISIONING_MANIFEST` | manifest nie jest poprawnym JSON albo narusza regułę pola |
| `ERR_PROVISIONING_DOWNLOAD` | źródło odpowiedziało kodem innym niż sukces albo połączenie zawiodło po wszystkich próbach |
| `ERR_PROVISIONING_CHECKSUM` | suma kontrolna komponentu jest niezgodna z manifestem |
| `ERR_PROVISIONING_SIZE` | rozmiar komponentu jest niezgodny z manifestem |
| `ERR_PROVISIONING_SIGNATURE` | podpis został odrzucony przez politykę |
| `ERR_PROVISIONING_INCOMPLETE` | co najmniej jeden komponent nie został dostarczony |

Sesja nie rozpoczyna się, gdy krok kończy się błędem `ERR_PROVISIONING_INCOMPLETE` lub błędem manifestu.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

## 5. Android

Sprawdzono, czy do skryptu budowy można dodać cel kompilacji dla Androida. Cel nie został dodany.

| Sprawdzenie | Wynik |
|---|---|
| kompilacja pliku z celem `bun-android-arm64` (Bun 1.4.2) | działa: Bun pobiera środowisko `bun-linux-aarch64-android` i tworzy plik wykonywalny o rozmiarze około 88 MB |
| `onnxruntime-node` 1.23.2 | pakiet zawiera binaria tylko dla systemów darwin, linux i win32; kompilacja z celem Android kończy się błędem `Could not resolve "../bin/napi-v6/android/arm64/onnxruntime_binding.node"` |
| `sherpa-onnx-node` 2.0.2 | pakiety binarne: darwin, linux i win; brak wariantu Android |
| `node-av-lgpl` 7.1.0 | pakiety binarne: darwin, linux (glibc i musl) i win32; brak wariantu Android |

Plik wykonywalny dla Androida da się więc skompilować, ale biblioteki natywne mediów (ONNX Runtime, rozpoznawanie
mowy, dekodowanie multimediów) nie mają tam wariantu, a komponent `natives` byłby pusty. Dodanie celu wymaga
wcześniej wyboru zamienników działających bez modułów natywnych (ONNX Runtime w WebAssembly) albo własnych
pakietów binarnych dla Androida oraz sprawdzenia ich na urządzeniu; tego nie zweryfikowano.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
