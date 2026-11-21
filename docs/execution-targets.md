<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!--
Dokument:         Cele wykonania: lokalny, SSH z kaskadą i chmura Danaco
Odpowiedzialność: Dokument opisuje wybór celu wykonania narzędzi sesji, konfigurację celów SSH i chmury, narzędzie SessionTarget, kaskadę SSH, przygotowanie celu zdalnego oraz kody błędów.
Zależności:       Moduły src/config/targets.ts, src/transport oraz src/tools/native/remote.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Cele wykonania: lokalny, SSH z kaskadą i chmura Danaco

Dokument opisuje wybór miejsca, w którym wykonują się narzędzia sesji: host lokalny, host osiągany
przez SSH (także za hostami pośrednimi) oraz cel chmury Danaco, który ma deskryptor konfiguracji, ale nie ma
transportu wykonania.

## 1. Rodzaje celów

| Cel | Opis |
|---|---|
| `local` | host, na którym działa Code CLI; cel domyślny |
| `ssh` | host osiągany przez klienta SSH jako proces systemowy; wymaga wskazania hosta |
| `cloud` | maszyna puli chmury Danaco wskazana adresem; warstwa wykonania nie ma dla niej transportu, więc wybór tego celu kończy się błędem `ERR_TRANSPORT_TARGET_UNAVAILABLE` |

Po wyborze celu narzędzia `Bash`, `Read`, `Write`, `Edit`, `SearchFile`, `SearchContent` i `Stat`
działają na wybranym celu, a ścieżki odnoszą się do niego. Operacje na celu zdalnym podlegają kontroli
uprawnień jako działania sieciowe z hostem celu.

## 2. Wybór celu zmiennymi konfiguracji

Zmienne są odczytywane w grupie `DANACO_REMOTE_*`. Cel wskazuje `DANACO_REMOTE_TARGET`; wartość
`auto` wybiera `ssh`, gdy ustawiono `DANACO_REMOTE_SSH_HOST`, `cloud`, gdy ustawiono
`DANACO_REMOTE_CLOUD_ADDRESS`, a w przeciwnym razie `local`. Wartość nierozpoznana daje cel
lokalny.

### 2.1. Cel SSH

| Zmienna | Wartość domyślna | Znaczenie |
|---|---|---|
| `DANACO_REMOTE_TARGET` | `local` | rodzaj celu: `local`, `ssh`, `cloud`, `auto` |
| `DANACO_REMOTE_SSH_HOST` | brak (wymagany dla `ssh`) | nazwa albo adres hosta |
| `DANACO_REMOTE_SSH_PORT` | `22` | port usługi SSH |
| `DANACO_REMOTE_SSH_USER` | brak | konto zdalne; bez wartości obowiązuje konfiguracja klienta SSH |
| `DANACO_REMOTE_SSH_KEY_FILE` | brak | plik klucza prywatnego |
| `DANACO_REMOTE_SSH_KNOWN_HOSTS` | brak | plik znanych hostów |
| `DANACO_REMOTE_SSH_AUTH_METHOD` | `key` | `key` (plik klucza) albo `agent` (agent kluczy SSH); wartość nieznana daje `key` |
| `DANACO_REMOTE_SSH_HOST_KEY_CHECK` | `accept-new` | `accept-new`, `yes` albo `no` (opcja `StrictHostKeyChecking`); wartość nieznana daje `accept-new` |
| `DANACO_REMOTE_SSH_REMOTE_CWD` | brak | katalog roboczy narzędzi na hoście |
| `DANACO_REMOTE_SSH_CONNECT_TIMEOUT_S` | `15` | limit nawiązania połączenia w sekundach |
| `DANACO_REMOTE_SSH_ALIVE_INTERVAL_S` | `30` | odstęp pakietów podtrzymania połączenia w sekundach |
| `DANACO_REMOTE_SSH_PROGRAM` | `ssh` | nazwa programu klienta SSH |

Polityka `accept-new` przyjmuje nieznany klucz hosta przy pierwszym połączeniu i odrzuca jego
późniejszą zmianę, `yes` wymaga wcześniejszej obecności klucza w pliku znanych hostów, a `no`
wyłącza weryfikację.

### 2.2. Cel chmury

| Zmienna | Wartość domyślna | Znaczenie |
|---|---|---|
| `DANACO_REMOTE_CLOUD_ADDRESS` | brak | adres sieciowy maszyny puli chmury; bez wartości cel chmury daje błąd `ERR_TARGET_CONFIG` |
| `DANACO_REMOTE_CLOUD_PORT` | `0` | numer portu usługi zdalnej; wartość `0` oznacza port nieskonfigurowany |
| `DANACO_REMOTE_CLOUD_ENVIRONMENT` | `linux` | rodzaj środowiska, na przykład `linux`, `windows`, `android`, `studio` |

Warstwa wykonania nie ma transportu dla celu chmury: narzędzia sesji kończą pracę na tym celu błędem
`ERR_TRANSPORT_TARGET_UNAVAILABLE`, a izolacja zdalna agentów odrzuca ten cel.

Przykład:

```
export DANACO_REMOTE_TARGET=ssh
export DANACO_REMOTE_SSH_HOST=serwer.example.com
export DANACO_REMOTE_SSH_USER=deploy
export DANACO_REMOTE_SSH_KEY_FILE=~/.ssh/id_ed25519
danaco-code
```

## 3. Narzędzie `SessionTarget`

Narzędzie zmienia cel w trakcie sesji bez jej przebudowy: kolejne wywołania narzędzi działają na
nowym celu. Polecenie domyślne to `list`.

| Polecenie | Działanie | Pola |
|---|---|---|
| `list` | wykaz celów z oznaczeniem celu bieżącego | brak |
| `register` | zapisuje albo zastępuje cel SSH; połączenia nie nawiązuje | `name`, `host` (wymagane); `port` (1–65535, domyślnie `22`), `user`, `key_file`, `known_hosts`, `auth_method` (`key`, `agent`; domyślnie `key`), `host_key_check` (domyślnie `accept-new`), `remote_cwd`, `connect_timeout_s` (1–600, domyślnie `15`), `via` (do 8 nazw) |
| `test` | sprawdza połączenie krótkim poleceniem, wypisuje system, użytkownika i czas | `name` (domyślnie cel bieżący) |
| `provision` | zapewnia Code CLI i programy zdalne na celu | `name` (wymagane) |
| `select` | przełącza cel sesji; `local` wraca do hosta lokalnego | `name` (wymagane) |
| `remove` | usuwa zapis celu | `name` (wymagane) |

Nazwa celu zaczyna się od litery, może zawierać litery, cyfry, myślnik i podkreślenie i ma do 32
znaków. Nazwy `local` i `cloud` są zastrzeżone. Cel zdefiniowany zmiennymi SSH jest dostępny pod
nazwą `env`, a cel chmury pod nazwą `cloud`. Rejestr celów SSH i cel bieżący są utrwalane w pliku
JSON z prawami `0600`, o ile wskazano plik rejestru; zapis nie obejmuje celu `env`, a cel `cloud`
jest przy zapisie zastępowany celem `local`.

Usunięcie celu jest odrzucane, gdy jest on celem bieżącym albo hostem pośrednim innego celu.

Przykład wywołań:

```
SessionTarget action=register name=baza host=db.example.com user=admin via=["brama"]
SessionTarget action=test name=baza
SessionTarget action=select name=baza
SessionTarget action=select name=local
```

## 4. Kaskada SSH

Pole `via` wymienia nazwy zarejestrowanych celów pośrednich w kolejności od najbliższego hosta.
Połączenie z celem prowadzi kolejno przez każdy host pośredni. Plik klucza podany dla celu leży na
hoście lokalnym albo na hoście poprzedzającym w kaskadzie. Rejestracja jest odrzucana, gdy cel
pośredni nie jest zarejestrowany albo wskazuje ten sam cel. Zmiana rejestracji celu zwalnia także
transporty celów, które prowadzą przez niego kaskadą.

## 5. Przygotowanie celu zdalnego (provisioning)

Polecenie `provision` zapewnia obecność Code CLI na celu. Wynik ma jeden ze stanów: `present` (program
jest obecny i odpowiada na odczyt wersji) albo `provisioned` (program dostarczono i zweryfikowano).
Raport obejmuje też listę brakujących programów zdalnych.

| Zmienna | Wartość domyślna | Znaczenie |
|---|---|---|
| `DANACO_REMOTE_PROVISION_ENABLE` | `false` | włącza dostarczanie programu na świeży host |
| `DANACO_REMOTE_PROVISION_INSTALL_DIR` | `.danaco-code/bin` | katalog instalacji na hoście docelowym |
| `DANACO_REMOTE_PROVISION_BINARY_NAME` | `danaco-code` | nazwa pliku programu na hoście docelowym |
| `DANACO_REMOTE_PROVISION_DECODE_COMMAND` | `base64 -d` | polecenie dekodujące strumień Base64 po stronie hosta |
| `DANACO_REMOTE_PROVISION_SOURCE_PATH` | brak | lokalny plik programu do dostarczenia |
| `DANACO_REMOTE_PROVISION_PROGRAMS` | pusta lista | nazwy programów zdalnych, których obecność jest sprawdzana |

## 6. Kody błędów

| Kod | Przyczyna |
|---|---|
| `ERR_TARGET_CONFIG` | cel SSH bez hosta w `DANACO_REMOTE_SSH_HOST` albo cel chmury bez adresu w `DANACO_REMOTE_CLOUD_ADDRESS` |
| `ERR_TRANSPORT_TARGET_UNAVAILABLE` | cel wykonania jest niedostępny |
| `ERR_TRANSPORT_EMPTY_ARGV` | polecenie do uruchomienia jest puste |
| `ERR_TRANSPORT_FS_READ`, `_WRITE`, `_STAT`, `_LIST`, `_REMOVE`, `_MKDIR`, `_REALPATH` | operacja plikowa na celu zdalnym nie powiodła się |
| `ERR_PROVISION_DISABLED` | Code CLI nie jest obecny na celu, a `DANACO_REMOTE_PROVISION_ENABLE` ma wartość `false` |
| `ERR_PROVISION_NO_SOURCE` | brak `DANACO_REMOTE_PROVISION_SOURCE_PATH` |
| `ERR_PROVISION_TRANSFER` | przesłanie programu nie powiodło się |
| `ERR_PROVISION_CHMOD` | nadanie praw wykonywania nie powiodło się |
| `ERR_PROVISION_VERIFY` | dostarczony program nie przeszedł weryfikacji wersji |

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->
