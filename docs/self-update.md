<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/self-update.md -->
<!-- Responsibility:   Documents self-update.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Samoaktualizacja i kanał wydań
Odpowiedzialność: Dokument opisuje polecenie /update, przebieg bezpiecznej podmiany pliku wykonywalnego, konfigurację kanału wydań, format manifestu, kody błędów oraz proces wydawniczy.
Zależności:       Moduły src/update, src/commands/builtin/update.ts oraz scripts/release.ts.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Samoaktualizacja i kanał wydań

Dokument opisuje sprawdzanie dostępności nowszej wersji Code CLI, jej instalację w miejscu pliku
wykonywalnego oraz proces wydawniczy, który publikuje podpisany manifest wydania.

## 1. Polecenie `/update`

Polecenie sesji działa na samodzielnym, zbudowanym pliku wykonywalnym.

| Wywołanie | Działanie |
|---|---|
| `/update check` | sprawdza, czy opublikowano nowszą wersję; niczego nie instaluje |
| `/update` | sprawdza dostępność i instaluje nowszą wersję |

Inny argument zwraca opis użycia `Użycie: /update [check]`. Po instalacji należy uruchomić Code CLI
ponownie. Błąd aktualizacji jest przedstawiany jako komunikat
`Aktualizacja nie powiodła się (<kod>): <opis>`.

Przykłady:

```
/update check
/update
```

## 2. Przebieg aktualizacji

1. Wyznaczenie adresu manifestu (sekcja 3) z wymuszeniem HTTPS.
2. Pobranie manifestu i kontrola jego struktury.
3. Weryfikacja podpisu Ed25519 manifestu względem zaufanych kluczy wydawcy.
4. Porównanie wersji manifestu z wersją bieżącą według Semantic Versioning 2.0.0. Wersja nowsza
   oznacza dostępność aktualizacji.
5. Wybór artefaktu dla bieżącego celu w postaci `system-architektura`, na przykład `linux-x64`,
   `darwin-arm64`, `windows-x64`.
6. Pobranie artefaktu do katalogu tymczasowego obok pliku wykonywalnego, z limitem rozmiaru i czasu,
   oraz kontrola rozmiaru i sumy SHA-256.
7. Atomowa podmiana pliku wykonywalnego (zmiana nazwy w obrębie jednego systemu plików) z kopią
   zapasową poprzedniej wersji w pliku `<plik wykonywalny>.previous`. W systemie Windows działający
   plik nie może zostać nadpisany, więc poprzednia wersja jest najpierw przenoszona pod nazwę kopii.
8. Kontrola działania nowej wersji: uruchomienie z argumentem `--version` z limitem 15 000 ms;
   wymagany jest kod zakończenia zero i obecność oczekiwanej wersji w wyjściu.
9. Niepowodzenie podmiany albo kontroli działania przywraca poprzednią wersję. Katalog tymczasowy
   jest usuwany w każdym przypadku.

Aktualizacja jest dostępna wyłącznie dla zbudowanego pliku wykonywalnego; uruchomienie z
interpretera (`bun`, `node`, `deno`) kończy się błędem `ERR_UPDATE_NOT_STANDALONE`.

## 3. Konfiguracja

| Zmienna | Wartość domyślna | Znaczenie |
|---|---|---|
| `DANACO_CODE_CLI_UPDATE_URL` | brak | pełny adres manifestu; ma pierwszeństwo przed adresem wyprowadzonym z adresu interfejsu danaco-code |
| `DANACO_CODE_CLI_UPDATE_CHANNEL` | `stable` | kanał wydań |
| `DANACO_CODE_CLI_UPDATE_PATH` | `/v1/updates/{channel}/manifest.json` | szablon ścieżki manifestu względem adresu interfejsu danaco-code; `{channel}` jest zastępowany kanałem |
| `DANACO_CODE_CLI_UPDATE_KEY_ID` | brak | wymagany odcisk klucza wydawcy; manifest podpisany innym kluczem jest odrzucany |
| `DANACO_CODE_CLI_UPDATE_TIMEOUT_MS` | `60000` | limit czasu pobrania manifestu i artefaktu |
| `DANACO_CODE_CLI_UPDATE_MAX_BYTES` | `1073741824` | najwyższy dopuszczalny rozmiar artefaktu; gdy manifest podaje `size`, obowiązuje mniejsza z wartości |
| `DANACO_CODE_CLI_UPDATE_ALLOW_INSECURE` | `false` | dopuszcza adresy `http://` |
| `DANACO_CODE_CLI_CODE_API_URL` | brak | adres interfejsu danaco-code, z którego wyprowadzany jest adres manifestu, gdy nie ustawiono `DANACO_CODE_CLI_UPDATE_URL` |
| `DANACO_CODE_CLI_CRYPTO_TRUSTED_KEYS` | pusta lista | zaufane klucze publiczne wydawcy |
| `DANACO_CODE_CLI_CRYPTO_TRUSTED_KEYS_DIR` | brak | katalog zaufanych kluczy publicznych |

Wartości liczbowe mniejsze od 1 są zastępowane wartością domyślną. Bez zaufanego klucza aktualizacja
nie jest możliwa.

Przykład konfiguracji z jawnym adresem manifestu:

```
export DANACO_CODE_CLI_UPDATE_URL=https://wydania.example.com/danaco-code/manifest.json
export DANACO_CODE_CLI_CRYPTO_TRUSTED_KEYS_DIR=/ścieżka/do/zaufanych-kluczy
export DANACO_CODE_CLI_UPDATE_KEY_ID=<odcisk klucza wydawcy>
```

## 4. Manifest wydania

Manifest jest dokumentem JSON ze schematem w wersji `1` i produktem `danaco-code`.

| Pole | Opis |
|---|---|
| `schemaVersion` | wersja schematu; jedyna obsługiwana wartość to `1` |
| `product` | wartość `danaco-code` |
| `channel` | kanał wydania |
| `version` | wersja semantyczna wydania |
| `publishedAt` | opcjonalny czas publikacji |
| `notes` | opcjonalne notatki wydania |
| `artifacts` | niepusty obiekt: klucz celu (`system-architektura`) : obiekt z polami `url`, `sha256` (64 znaki szesnastkowe), opcjonalnie `size` |
| `signature` | `algorithm` (`ed25519`), `keyId`, `value` (Base64) |

Adres artefaktu może być względny wobec adresu manifestu.

## 5. Kody błędów

| Kod | Przyczyna |
|---|---|
| `ERR_UPDATE_NO_SOURCE` | nie ustawiono `DANACO_CODE_CLI_UPDATE_URL`, a adres interfejsu danaco-code nie jest uzupełniony |
| `ERR_UPDATE_INVALID_URL` | adres jest nieprawidłowy |
| `ERR_UPDATE_INSECURE_SOURCE` | adres nie używa HTTPS, a `DANACO_CODE_CLI_UPDATE_ALLOW_INSECURE` ma wartość `false` |
| `ERR_UPDATE_FETCH_FAILED` | pobranie manifestu nie powiodło się |
| `ERR_UPDATE_MANIFEST_INVALID` | manifest nie jest poprawnym dokumentem JSON, ma nieobsługiwany schemat, dotyczy innego produktu albo narusza regułę pola |
| `ERR_UPDATE_NO_TRUSTED_KEY` | brak zaufanych kluczy wydawcy albo klucz podpisu nie należy do zaufanych |
| `ERR_UPDATE_KEY_MISMATCH` | odcisk klucza w manifeście różni się od `DANACO_CODE_CLI_UPDATE_KEY_ID` |
| `ERR_UPDATE_SIGNATURE_INVALID` | podpis manifestu jest nieprawidłowy |
| `ERR_UPDATE_NO_ARTIFACT` | manifest nie zawiera artefaktu dla bieżącego celu |
| `ERR_UPDATE_DOWNLOAD_FAILED` | pobranie artefaktu nie powiodło się |
| `ERR_UPDATE_SIZE_MISMATCH` | rozmiar artefaktu jest niezgodny z manifestem albo przekracza limit |
| `ERR_UPDATE_CHECKSUM_MISMATCH` | suma SHA-256 artefaktu jest niezgodna z manifestem |
| `ERR_UPDATE_NOT_STANDALONE` | bieżący proces jest interpreterem, a nie zbudowanym plikiem wykonywalnym |
| `ERR_UPDATE_REPLACE_FAILED` | podmiana pliku wykonywalnego nie powiodła się; komunikat podaje, czy poprzednią wersję przywrócono |
| `ERR_UPDATE_HEALTH_CHECK_FAILED` | nowa wersja nie przeszła kontroli działania |

## 6. Proces wydawniczy

Skrypt `scripts/release.ts` jest stroną wydawcy kanału. Podnosi wersję, zbiera artefakty z katalogu
budowy (pliki `danaco-code-<system>-<architektura>`), wylicza sumy SHA-256, składa i podpisuje
manifest kluczem Ed25519 ze składu poświadczeń oraz generuje notatki wydania z historii commitów w
konwencji Conventional Commits. Domyślnie działa w trybie próbnym: nie publikuje niczego i wypisuje
polecenie publikacji. Wydanie GitHub powstaje wyłącznie po fladze `--publish`.

Składnia:

```
bun scripts/release.ts bump <major|minor|patch|auto|wersja>
bun scripts/release.ts [--dist <katalog>] [--out <katalog>] [--channel <kanał>] [--base-url <adres>] [--repo <właściciel/repozytorium>] [--dry-run | --publish]
```

Polecenie `bump` zmienia wersję w plikach wersji; wartość `auto` wynika z historii (zmiana niezgodna
wstecz daje `major`, `feat` daje `minor`, pozostałe zmiany dają `patch`), a jawna wersja musi być
nowsza od bieżącej.

| Zmienna | Opcja | Wartość domyślna | Znaczenie |
|---|---|---|---|
| `DANACO_RELEASE_REPO` | `--repo` | `DanacoGroup/danaco-code` | repozytorium wydania |
| `DANACO_RELEASE_CHANNEL` | `--channel` | `stable` | kanał wydania |
| `DANACO_RELEASE_DIST_DIR` | `--dist` | `dist` | katalog z artefaktami budowy |
| `DANACO_RELEASE_OUT_DIR` | `--out` | `dist/release` | katalog wyjściowy (`manifest.json`, `RELEASE_NOTES.md`) |
| `DANACO_RELEASE_BASE_URL` | `--base-url` | brak | bazowy adres artefaktów w manifeście |
| `DANACO_CODE_CLI_CRYPTO_SIGN_KEY_ID` | — | brak (wymagana) | identyfikator klucza podpisu manifestu |

Publikacja wymaga czystego drzewa roboczego, commita obecnego w repozytorium zdalnym oraz braku
wydania o tym znaczniku (`v<wersja>`).

Kody wyjścia skryptu: `0` — powodzenie; `1` — błąd procesu; `2` — błędne użycie (nieznany argument,
brak wartości argumentu, brak klucza podpisu).

Przykłady:

```
bun scripts/release.ts bump minor
bun run build:exe:all
DANACO_CODE_CLI_CRYPTO_SIGN_KEY_ID=<identyfikator> bun scripts/release.ts --base-url https://wydania.example.com/danaco-code
DANACO_CODE_CLI_CRYPTO_SIGN_KEY_ID=<identyfikator> bun scripts/release.ts --publish
```

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
