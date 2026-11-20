<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!--
Dokument:         Instalacja, plik wykonywalny i komponenty
Odpowiedzialność: Dokument opisuje budowę pliku wykonywalnego per system, układ katalogów produktu oraz obowiązkowy krok dociągania komponentów wraz ze zmiennymi, formatem manifestu i kodami błędów.
Zależności:       Moduły scripts/build-exe.ts, src/config/platform.ts, src/provisioning oraz src/engine/provisioning-step.ts.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Instalacja, plik wykonywalny i komponenty

Dokument opisuje budowę samodzielnego pliku wykonywalnego Danaco Code CLI dla każdego obsługiwanego
systemu, układ katalogów produktu na dysku oraz obowiązkowy krok dociągania komponentów
(provisioning), który uzupełnia brakujące biblioteki i zasoby przy starcie sesji.

## 1. Plik wykonywalny per system

Plik wykonywalny zawiera całą logikę i wszystkie narzędzia natywne. Poza plikiem pozostają wyłącznie
biblioteki natywne zależne od systemu i architektury: `@hyzyla/pdfium`, `node-av-lgpl`,
`sherpa-onnx-node` oraz `tesseract.js`. Moduły mediów ładują je w czasie działania, a ich brak kończy
się kontrolowanym błędem wskazującym sektor dociągania komponentów.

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

Przed kompilacją budowa generuje moduł wbudowanych zasobów (prompty, skille, przewodniki, wykazy).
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

## 3. Komponenty

Wiersz poleceń nie udostępnia podpolecenia `install`. Dociąganie komponentów jest krokiem
wykonywanym automatycznie na początku każdej sesji, o ile skonfigurowano źródło manifestu. Gdy
żadne źródło manifestu nie jest skonfigurowane, krok kończy się natychmiast, bez odczytu plików i bez
dostępu do sieci.

### 3.1. Przebieg kroku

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

### 3.2. Zmienne konfiguracji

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

### 3.3. Format manifestu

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

### 3.4. Podpisy komponentów

Polityka `DANACO_PROVISIONING_VERIFY_POLICY` określa reakcję na wynik weryfikacji podpisu:
`off` pomija weryfikację, `warn` akceptuje komponent z ostrzeżeniem, `require` odrzuca komponent bez
ważnego podpisu zaufanego klucza. Zaufane klucze pochodzą z magazynu zaufania sektora kryptografii
(`DANACO_CRYPTO_TRUSTED_KEYS`, `DANACO_CRYPTO_TRUSTED_KEYS_DIR`).

### 3.5. Kody błędów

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
