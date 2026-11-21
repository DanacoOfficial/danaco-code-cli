<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!--
Dokument:         Uwierzytelnianie kluczem dostępu konta Danaco
Odpowiedzialność: Dokument opisuje klucz dostępu konta Danaco: źródła klucza, magazyn kluczy, polecenie access-key, adres bramy, odmowy 401, 402 i 403 oraz kody błędów.
Zależności:       Moduły src/auth, src/sdk oraz src/crypto/keychain.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Uwierzytelnianie kluczem dostępu konta Danaco

Dokument opisuje poświadczenie, którym Code CLI uwierzytelnia się wobec zdalnej bramy API: klucz
dostępu konta Danaco. Klucz identyfikuje konto, nie ma daty ważności, nie wymaga logowania
interaktywnego ani odświeżania i jest odrębny od kluczy i tokenów dostawcy modelu.

## 1. Zasady działania

- Klucz jest wysyłany do bramy wyłącznie w nagłówku `Authorization` w postaci `Bearer`.
- Klucz nie jest zapisywany w wierszu poleceń, w dziennikach ani w rejestrze kont.
- Odpowiedź bramy 401 nie powoduje odświeżenia ani ponowienia żądania.
- Zmiana klucza obowiązuje od następnej sesji.
- Ten sam klucz uwierzytelnia wbudowane połączenie z programami Danaco przez serwer MCP (opis w
  dokumencie `docs/mcp.md`), więc użytkownik nie loguje się osobno do tych programów.
- Poprawny klucz jest jednym napisem z 1 do 512 drukowalnych znaków ASCII, bez spacji i bez
  podziałów wiersza.

## 2. Źródła klucza

Źródła są rozpatrywane w następującej kolejności; pierwsze niepuste wygrywa.

| Kolejność | Źródło | Wartość `source` w poleceniu `status` |
|---|---|---|
| 1 | zmienna `DANACO_ACCESS_KEY` (alias dawnej nazwy: `DANACO_USER_TOKEN`) | `access-key-env` |
| 2 | plik wskazany zmienną `DANACO_ACCESS_KEY_FILE` (jeden wiersz) | `access-key-file` |
| 3 | magazyn kluczy wypełniany poleceniem `danaco-code access-key set` | `access-key-store` |

Nieczytelny albo pusty plik z `DANACO_ACCESS_KEY_FILE` kończy start jawnym błędem; w takim
przypadku magazyn kluczy nie jest rozpatrywany.

## 3. Magazyn kluczy

Klucz zapisany poleceniem `access-key set` trafia do pliku `access-key.json` w katalogu konfiguracji
konta (`accountConfigDir`) albo, gdy go nie ustalono, w katalogu `.danaco` w katalogu domowym. Zapis
zastępuje poprzedni klucz konta. Backend magazynu wybiera zmienna `DANACO_CRYPTO_KEYCHAIN_BACKEND`.

| Wartość | Znaczenie |
|---|---|
| `auto` (domyślna) | `macos` w systemie macOS, `windows` w systemie Windows, `libsecret` w systemie Linux, w pozostałych systemach `file` |
| `file` | plik z prawami `0600` zapisywany atomowo (ścieżkę może zmienić `DANACO_CRYPTO_KEYCHAIN_FILE_PATH`) |
| `macos`, `windows`, `libsecret` | skład poświadczeń systemu |

Gdy skład systemowy jest niedostępny, magazyn przechodzi jawnie i z powiadomieniem na plik
zaszyfrowany. Nazwę usługi w składzie określa `DANACO_CRYPTO_KEYCHAIN_SERVICE` (domyślnie
`danaco-code`).

## 4. Polecenie `danaco-code access-key`

Składnia: `danaco-code access-key <set|status|clear> [--file <ścieżka>]`

| Podpolecenie | Działanie |
|---|---|
| `set` | zapisuje klucz w magazynie; klucz jest czytany ze standardowego wejścia albo z pliku wskazanego opcją `--file`, nigdy z argumentu |
| `status` | wypisuje źródło, z którego pochodzi klucz, bez wypisywania klucza |
| `clear` | usuwa klucz z magazynu |

Polecenie nie zadaje pytań i nie otwiera przeglądarki. Terminal na standardowym wejściu bez opcji
`--file` kończy się błędem. Komunikaty polecenia są wypisywane w języku angielskim.

Kody wyjścia: `0` — powodzenie; `1` — błąd albo brak skonfigurowanego klucza (`status`); `2` —
błędne użycie (nieznane podpolecenie, nadmiarowy argument, `--file` bez ścieżki).

Przykłady:

```
danaco-code access-key set < klucz.txt
printf '%s' "$KLUCZ" | danaco-code access-key set
danaco-code access-key set --file /ścieżka/do/klucza.txt
danaco-code access-key status
danaco-code access-key clear
```

Użycie bez magazynu, wyłącznie ze zmiennych:

```
export DANACO_ACCESS_KEY="$KLUCZ"
danaco-code
export DANACO_ACCESS_KEY_FILE=/ścieżka/do/klucza.txt
danaco-code
```

## 5. Adres bramy

| Zmienna | Wartość domyślna | Znaczenie |
|---|---|---|
| `DANACO_API_GATEWAY_URL` | brak | pełny adres bramy po stronie klienta w postaci `schemat://host[:port][/ścieżka]`; wartość pusta albo niepoprawna kończy odczyt konfiguracji błędem `GATEWAY_URL_EMPTY` albo `GATEWAY_URL_INVALID` |
| `DANACO_API_GATEWAY_SCHEME` | `https` | schemat adresu bramy |
| `DANACO_API_GATEWAY_ADDRESS` | `127.0.0.1` | adres hosta bramy |
| `DANACO_API_GATEWAY_PORT` | `18480` | port bramy |
| `DANACO_AUTH_API_URL` | brak | adres bazowy API, do którego Code CLI wysyła żądania; brak wartości oznacza adres bramy z konfiguracji |

Adres `DANACO_API_GATEWAY_URL` odnosi się do połączenia klienta z bramą i nie ma związku z
nasłuchem serwera bramy.

## 6. Odmowy dostępu konta

Brama odpowiada kodem HTTP 401, 402 albo 403. Code CLI zamienia je na jawne błędy, które nie są
ponawiane. Powód odmowy jest odczytywany z treści odpowiedzi (pola `error.message`, `reason` albo
`message`), skracany do 300 znaków, a wartość klucza jest w nim zastępowana napisem `[redacted]`.

| Kod HTTP | Kod błędu Code CLI | Znaczenie | Postępowanie |
|---|---|---|---|
| 401 | `GATEWAY_ACCESS_KEY_REJECTED` | klucz jest nieznany albo został unieważniony | wydać nowy klucz dla konta i zapisać go poleceniem `access-key set` albo zmienną `DANACO_ACCESS_KEY` |
| 402 | `GATEWAY_QUOTA_EXHAUSTED` | wyczerpany wykupiony limit konta | doładować limit; dostęp wraca bez wydawania nowego klucza |
| 403 | `GATEWAY_ACCOUNT_BLOCKED` | konto jest zablokowane | skontaktować się z administratorem konta |

## 7. Kody błędów polecenia i odczytu klucza

| Kod | Przyczyna |
|---|---|
| `ACCESS_KEY_INVALID` | klucz jest pusty, dłuższy niż 512 znaków albo zawiera znaki spoza zakresu drukowalnych znaków ASCII lub spacje |
| `ACCESS_KEY_FILE_UNREADABLE` | plik z kluczem nie może zostać odczytany |
| `ACCESS_KEY_FILE_EMPTY` | plik wskazany zmienną `DANACO_ACCESS_KEY_FILE` nie zawiera klucza |
| `ACCESS_KEY_INPUT_MISSING` | nie podano klucza: terminal na wejściu i brak opcji `--file` |
| `ACCESS_KEY_USAGE` | błędne użycie polecenia |

## 8. Instancje zdalne

Instancje Code CLI uruchamiane zdalnie przez SSH, także przez agentów zdalnych, otrzymują klucz dostępu
wyłącznie w środowisku procesu zdalnego, niezależnie od tego, czy lokalnie pochodzi ze zmiennej, z
pliku czy z magazynu. Klucz nie trafia do wiersza poleceń ani do dzienników. Zmienne
`DANACO_ACCESS_KEY` i `DANACO_USER_TOKEN` są traktowane jako sekret.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->
