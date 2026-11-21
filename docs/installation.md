<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!--
Dokument:         Instalacja, plik wykonywalny i komponenty
Odpowiedzialność: Dokument opisuje budowę pliku wykonywalnego per system, układ katalogów produktu, komponenty osadzone w pliku wykonywalnym wraz z ich sprawdzaniem przy starcie oraz krok dociągania komponentów z sieci wraz ze zmiennymi, formatem manifestu i kodami błędów.
Zależności:       Moduły scripts/build-exe.ts, scripts/build-components.ts, src/components, src/config/platform.ts, src/provisioning oraz src/engine/provisioning-step.ts.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Instalacja, plik wykonywalny i komponenty

Dokument opisuje budowę samodzielnego pliku wykonywalnego Danaco Code CLI dla każdego obsługiwanego
systemu, układ katalogów produktu na dysku, komponenty osadzone w pliku wykonywalnym i ich sprawdzanie
przy każdym starcie oraz krok dociągania komponentów z sieci (provisioning).

## 1. Plik wykonywalny per system

Plik wykonywalny zawiera całą logikę, wszystkie narzędzia natywne i wszystkie komponenty swojego
celu: biblioteki natywne zależne od systemu i architektury (`@hyzyla/pdfium`, `node-av-lgpl`,
`sherpa-onnx-node`, `tesseract.js`) oraz pliki danych narzędzi mediów. Komponenty są osadzone w pliku, a
przy każdym uruchomieniu Code CLI instaluje z niego brakujące albo uszkodzone pliki w katalogu
komponentów produktu (sekcja 3). Plik działa na maszynie bez repozytorium i bez katalogu
`node_modules`.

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
| `bun scripts/build-exe.ts --dry-run` | wypisuje polecenia kompilacji bez ich wykonania (równoważne `--list`) |
| `bun run embed:check` | sprawdza, czy moduł wbudowanych zasobów jest aktualny |

Przykłady:

```
bun run build:exe
DANACO_BUILD_TARGETS=bun-linux-x64,bun-windows-x64 bun scripts/build-exe.ts
DANACO_BUILD_OUTPUT_DIR=out bun run build:exe:all
```

### 1.2. Zmienne budowy

| Zmienna | Wartość domyślna | Znaczenie |
|---|---|---|
| `DANACO_BUILD_ENTRY` | `src/cli.ts` | punkt wejścia kompilacji |
| `DANACO_BUILD_OUTPUT_DIR` | `dist` | katalog wyjściowy |
| `DANACO_BUILD_TARGETS` | brak (cel hosta) | lista celów oddzielonych przecinkami; ma pierwszeństwo przed `--all` |

Przed kompilacją budowa generuje moduł wbudowanych zasobów (prompty, skille, przewodniki, wykazy) oraz
manifest komponentów (sekcja 3.2) i dla każdego celu tworzy punkt wejścia, który osadza pliki komponentów
tego celu. Budowa wymaga plików modeli z katalogu programów wskazanego zmienną `DANACO_PROGRAMS_ROOT`.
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
`DANACO_DATA_ROOT`, `DANACO_CACHE_ROOT` i `DANACO_STATE_ROOT` wskazują katalog dosłownie (bez
dołączania podkatalogu), a `DANACO_PRODUCT_DIRECTORY` zmienia nazwę podkatalogu produktu.

## 3. Komponenty osadzone w pliku wykonywalnym

Komponenty to biblioteki natywne i pliki danych, bez których narzędzia Code CLI nie działają w pełni:
odczyt PDF, rozpoznawanie tekstu na obrazie, dekodowanie multimediów oraz rozpoznawanie i synteza mowy.
Każdy plik wykonywalny zawiera komponenty swojego celu. Instalacja odbywa się z zawartości tego pliku,
bez dostępu do sieci.

### 3.1. Wykaz komponentów

| Komponent | Wersja | Zawartość | Rozmiar dla linux-x64 |
|---|---|---|---|
| `@hyzyla/pdfium` | 3.0.0 | kod WebAssembly biblioteki PDFium | 5 MB |
| `tesseract.js` | 7.0.0 | biblioteka, wątek roboczy, jądra WebAssembly `tesseract.js-core` i zależności | 47 MB |
| `sherpa-onnx-node` | 2.0.2 | biblioteka oraz pakiet binarny celu z modułem natywnym i bibliotekami współdzielonymi ONNX Runtime | 33 MB |
| `node-av-lgpl` | 7.1.0 | biblioteka oraz pakiet binarny celu `@seydx/node-av-lgpl-*` z modułem natywnym FFmpeg | 141 MB |
| `tessdata` | 5 | dane językowe rozpoznawania tekstu: polski, angielski i wykrywanie układu | 19 MB |
| `parakeet-tdt-0.6b-v3-int8` | v3-int8 | model rozpoznawania mowy | 639 MB |
| `piper-pl_PL-gosia-medium` | medium | model głosu syntezy mowy | 60 MB |
| `piper-pl_PL-darkman-medium` | medium | model głosu syntezy mowy | 60 MB |
| `piper-pl_PL-mc_speech-medium` | medium | model głosu syntezy mowy | 60 MB |

Pakiety binarne zależą od celu: `sherpa-onnx-<system>-<architektura>` oraz `@seydx/node-av-lgpl-<system>-<architektura>`
(w Windows `sherpa-onnx-win-x64` i `@seydx/node-av-lgpl-win32-x64-msvc`). Pozostałe pliki są wspólne dla celów.
Pakiet `node-av-lgpl` w wariancie glibc obejmuje systemy Linux z biblioteką glibc; wariant musl nie jest osadzany.

### 3.2. Manifest komponentów

Manifest leży w pliku `src/components/manifest.json` i jest wbudowany w plik wykonywalny. Generuje go
skrypt `scripts/build-components.ts` (polecenie `bun run build:components`), który uruchamia także
`bun run build:exe`. Dla każdego komponentu manifest podaje identyfikator, nazwę, wersję, rodzaj
(`package` albo `data`), listę pakietów źródłowych oraz listę plików dla każdego celu
(`linux-x64`, `linux-arm64`, `darwin-x64`, `darwin-arm64`, `windows-x64`). Każdy plik ma ścieżkę względną
w katalogu komponentów, rozmiar w bajtach i sumę SHA-256.

| Polecenie | Działanie |
|---|---|
| `bun run build:components` | oblicza manifest dla celu hosta i zapisuje go w repozytorium |
| `bun run build:components --all` | oblicza manifest dla wszystkich celów |
| `bun run build:components <cel> --check` | sprawdza, czy zapisany manifest odpowiada plikom celu |

Pakiety binarne celów innych niż cel hosta skrypt pobiera z rejestru pakietów i odrzuca pakiet, którego
suma kontrolna różni się od sumy zapisanej w pliku `bun.lock`. Pliki modeli skrypt przygotowuje ze źródeł
wskazanych w wykazie `src/tools/native/media/assets/manifest.json` i porównuje ich rozmiar oraz sumę
SHA-256 z tym wykazem; katalog programów wskazuje zmienna `DANACO_PROGRAMS_ROOT`.

### 3.3. Katalog komponentów

Katalog komponentów leży w katalogu danych produktu (sekcja 2), w podkatalogu `components`:

| System | Katalog komponentów |
|---|---|
| Linux | `$XDG_DATA_HOME/danaco-code/components` albo `~/.local/share/danaco-code/components` |
| macOS | `~/Library/Application Support/danaco-code/components` |
| Windows | `%APPDATA%\danaco-code\components` |

Zmienna `DANACO_DATA_ROOT` przenosi katalog danych, a razem z nim katalog komponentów. W katalogu leży
drzewo `node_modules` z bibliotekami i podkatalog `media` z plikami danych narzędzi mediów. Biblioteki
ładują swoje pliki natywne, kod WebAssembly, wątki robocze i dane z tego katalogu, a nie z katalogu
`node_modules` repozytorium. Przy uruchomieniu ze źródeł korzeń drzewa bibliotek wyznacza katalog
repozytorium, a pliki danych mediów leżą w katalogu `src/tools/native/media/assets/store`.

### 3.4. Sprawdzanie przy starcie

Przy każdym uruchomieniu pliku wykonywalnego, przed jakąkolwiek pracą sesji, Code CLI wykonuje kroki:

1. Odczytuje manifest i wybiera pliki celu, w którym działa.
2. Sprawdza obecność, rozmiar i sumę SHA-256 każdego pliku w katalogu komponentów.
3. Przywraca brakujące albo uszkodzone pliki z zawartości osadzonej w pliku wykonywalnym. Zawartość trafia
   do pliku tymczasowego w katalogu pliku docelowego, jej suma SHA-256 jest porównywana z manifestem, a
   dopiero potem plik tymczasowy zastępuje plik docelowy przez zmianę nazwy.
4. Uruchamia właściwy punkt wejścia.

Gdy komplet plików jest poprawny, Code CLI niczego nie zapisuje i niczego nie wypisuje. Przy instalacji
wypisuje na wyjściu błędów dwa wiersze: liczbę przywracanych plików wraz z rozmiarem oraz informację o
zakończeniu. Kroku nie wyłącza żadne ustawienie ani zmienna środowiskowa, a obejmuje on także polecenia
`--version` i `--help`.

### 3.5. Zachowanie przy błędzie

Gdy plik nie może zostać zainstalowany, Code CLI nie uruchamia sesji, wypisuje na wyjściu błędów wiersz
`Danaco Code: sesja nie została uruchomiona, komponent „<nazwa>”, plik <ścieżka>: <przyczyna>` i kończy
proces kodem 1. Przyczyną jest jedna z sytuacji:

| Przyczyna | Opis |
|---|---|
| `plik wykonywalny nie zawiera osadzonej zawartości tego pliku` | plik wykonywalny nie zawiera zawartości wskazanej w manifeście |
| `suma SHA-256 osadzonej zawartości różni się od manifestu` | osadzona zawartość jest uszkodzona; plik docelowy nie powstaje |
| `osadzona zawartość ma rozmiar <a> zamiast <b>` | osadzona zawartość ma inny rozmiar niż w manifeście |
| `zapis nie powiódł się: <opis>` | zapis pliku w katalogu komponentów zawiódł, na przykład z powodu braku uprawnień albo miejsca |
| `system <system> i architektura <architektura> nie mają zestawu komponentów` | cel nie należy do obsługiwanych celów |

Pliki tymczasowe o rozszerzeniu `.part` są usuwane po błędzie.

### 3.6. Uruchomienie ze źródeł

Przy uruchomieniu poleceniem `bun src/cli.ts` nie ma osadzonej zawartości, więc Code CLI nie instaluje
komponentów. Biblioteki są wtedy czytane z katalogu `node_modules` repozytorium, a pliki danych mediów z
katalogu wskazanego zmienną `DANACO_TOOLS_MEDIA_ASSETS_DIR` albo z katalogu
`src/tools/native/media/assets/store`, który przygotowuje polecenie `bun src/tools/native/media/assets/prepare.ts`.

### 3.7. Test dymny

Polecenie `bun run test:smoke` buduje plik wykonywalny linux-x64, kopiuje go do pustego katalogu poza
repozytorium i uruchamia z pustym katalogiem domowym. Test sprawdza, że pierwszy start instaluje wszystkie
komponenty, drugi start niczego nie instaluje, usunięty i zmieniony plik jest przywracany, błąd instalacji
kończy proces bez sesji, a serwer MCP pliku wykonywalnego odczytuje PDF, rozpoznaje tekst na obrazie, dekoduje
nagranie i rozpoznaje mowę. Zmienna `DANACO_PROGRAMS_ROOT` musi wskazywać katalog programów z modelami.

## 4. Dociąganie komponentów z sieci

Wiersz poleceń nie udostępnia podpolecenia `install`. Dociąganie komponentów jest krokiem
wykonywanym automatycznie na początku każdej sesji, o ile skonfigurowano źródło manifestu. Gdy
żadne źródło manifestu nie jest skonfigurowane, krok kończy się natychmiast, bez odczytu plików i bez
dostępu do sieci.

### 4.1. Przebieg kroku

1. Odczyt manifestu ze źródła o następującym pierwszeństwie: treść wbudowana
   (`DANACO_PROVISIONING_MANIFEST_INLINE`), plik lokalny (`DANACO_PROVISIONING_MANIFEST_PATH`),
   adres HTTPS (`DANACO_PROVISIONING_MANIFEST_URL`).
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
| `DANACO_PROVISIONING_BASE_URL` | brak | korzeń źródła artefaktów; wymagany do pobierania |
| `DANACO_PROVISIONING_MANIFEST_URL` | brak | adres manifestu |
| `DANACO_PROVISIONING_MANIFEST_PATH` | brak | plik manifestu |
| `DANACO_PROVISIONING_MANIFEST_INLINE` | brak | treść manifestu w postaci JSON |
| `DANACO_PROVISIONING_STORE_DIR` | brak | jawny katalog składu; zastępuje wartość obliczoną |
| `DANACO_PROVISIONING_STORE_SUBDIR` | `components` | podkatalog składu w katalogu danych |
| `DANACO_PROVISIONING_CONCURRENCY` | `4` | liczba równoległych pobrań (minimum 1) |
| `DANACO_PROVISIONING_MAX_RETRIES` | `3` | liczba ponowień pobrania (minimum 0) |
| `DANACO_PROVISIONING_RETRY_BASE_MS` | `500` | opóźnienie przed pierwszym ponowieniem; każde kolejne jest dwukrotnie dłuższe |
| `DANACO_PROVISIONING_TIMEOUT_MS` | `60000` | limit czasu jednego pobrania (minimum 1) |
| `DANACO_PROVISIONING_DIGEST` | `sha256` | algorytm skrótu stosowany przy weryfikacji |
| `DANACO_PROVISIONING_VERIFY_POLICY` | `off` | polityka podpisów: `off`, `warn`, `require` |
| `DANACO_PROVISIONING_ALLOW_INSECURE` | `false` | dopuszcza adresy `http://` |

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
| `signatureAlgorithm` | `ed25519`, `openpgp`, `ssh` | nie | algorytm podpisu; domyślnie `DANACO_CRYPTO_SIGN_ALGORITHM` |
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
export DANACO_PROVISIONING_MANIFEST_PATH=/ścieżka/do/manifest.json
export DANACO_PROVISIONING_BASE_URL=https://komponenty.example.com/danaco
danaco-code
```

### 4.4. Podpisy komponentów

Polityka `DANACO_PROVISIONING_VERIFY_POLICY` określa reakcję na wynik weryfikacji podpisu:
`off` pomija weryfikację, `warn` akceptuje komponent z ostrzeżeniem, `require` odrzuca komponent bez
ważnego podpisu zaufanego klucza. Zaufane klucze pochodzą z magazynu zaufania sektora kryptografii
(`DANACO_CRYPTO_TRUSTED_KEYS`, `DANACO_CRYPTO_TRUSTED_KEYS_DIR`).

### 4.5. Kody błędów

| Kod | Przyczyna |
|---|---|
| `ERR_PROVISIONING_NO_SOURCE` | nie skonfigurowano `DANACO_PROVISIONING_BASE_URL` |
| `ERR_PROVISIONING_INVALID_URL` | adres źródłowy jest składniowo nieprawidłowy |
| `ERR_PROVISIONING_INSECURE_SOURCE` | adres nie używa HTTPS, a `DANACO_PROVISIONING_ALLOW_INSECURE` ma wartość `false` |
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
