<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/execution-targets.md -->
<!-- Responsibility:   Documents execution-targets.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Tryby pracy i połączenia: lokalnie, SSH, Danaco Environments i sterowanie zdalne
Odpowiedzialność: Dokument opisuje wybór celu wykonania narzędzi sesji, konfigurację celów SSH i chmury, narzędzie SessionTarget, kaskadę SSH, przygotowanie celu zdalnego, kody błędów, tryby pracy sesji, w tym pracę przez SSH na hoście użytkownika, sesję na maszynie Danaco (Danaco Environments), sesję sterowaną zdalnie z telefonu, program wykonawczy na maszynach Danaco oraz elementy do dokończenia.
Zależności:       Moduły src/config/targets.ts, src/transport, src/tools/native/remote, src/ssh-session oraz src/cloud.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Tryby pracy i połączenia: lokalnie, SSH, Danaco Environments i sterowanie zdalne

Dokument opisuje wybór miejsca, w którym wykonują się narzędzia sesji: host lokalny, host osiągany
przez SSH (także za hostami pośrednimi) oraz deskryptor celu chmury Danaco, który nie ma transportu wykonania.
Opisuje także cztery tryby pracy sesji (sekcja 7) oraz tryby prowadzone przez bramę danaco-code: Danaco Environments
(sekcja 9), sterowanie zdalne z telefonu (sekcja 10) i program wykonawczy maszyn Danaco (sekcja 11).

## 1. Rodzaje celów

| Cel | Opis |
|---|---|
| `local` | host, na którym działa Code CLI; cel domyślny |
| `ssh` | host osiągany przez klienta SSH jako proces systemowy; wymaga wskazania hosta |
| `cloud` | deskryptor maszyny puli chmury Danaco wskazanej adresem; warstwa wykonania nie ma dla niego transportu, więc wybór tego celu kończy się błędem `ERR_TRANSPORT_TARGET_UNAVAILABLE`; sesje na maszynach Danaco prowadzi tryb Danaco Environments z sekcji 9, w którym użytkownik nie wpisuje adresów |

Po wyborze celu narzędzia `Bash`, `Read`, `Write`, `Edit`, `SearchFile`, `SearchContent` i `Stat`
działają na wybranym celu, a ścieżki odnoszą się do niego. Operacje na celu zdalnym podlegają kontroli
uprawnień jako działania sieciowe z hostem celu.

## 2. Wybór celu zmiennymi konfiguracji

Zmienne są odczytywane w grupie `DANACO_REMOTE_*`. Cel wskazuje `DANACO_CODE_CLI_REMOTE_TARGET`; wartość
`auto` wybiera `ssh`, gdy ustawiono `DANACO_CODE_CLI_REMOTE_SSH_HOST`, `cloud`, gdy ustawiono
`DANACO_CODE_CLI_REMOTE_CLOUD_ADDRESS`, a w przeciwnym razie `local`. Wartość nierozpoznana daje cel
lokalny.

### 2.1. Cel SSH

| Zmienna | Wartość domyślna | Znaczenie |
|---|---|---|
| `DANACO_CODE_CLI_REMOTE_TARGET` | `local` | rodzaj celu: `local`, `ssh`, `cloud`, `auto` |
| `DANACO_CODE_CLI_REMOTE_SSH_HOST` | brak (wymagany dla `ssh`) | nazwa albo adres hosta |
| `DANACO_CODE_CLI_REMOTE_SSH_PORT` | `22` | port usługi SSH |
| `DANACO_CODE_CLI_REMOTE_SSH_USER` | brak | konto zdalne; bez wartości obowiązuje konfiguracja klienta SSH |
| `DANACO_CODE_CLI_REMOTE_SSH_KEY_FILE` | brak | plik klucza prywatnego |
| `DANACO_CODE_CLI_REMOTE_SSH_KNOWN_HOSTS` | brak | plik znanych hostów |
| `DANACO_CODE_CLI_REMOTE_SSH_AUTH_METHOD` | `key` | `key` (plik klucza) albo `agent` (agent kluczy SSH); wartość nieznana daje `key` |
| `DANACO_CODE_CLI_REMOTE_SSH_HOST_KEY_CHECK` | `accept-new` | `accept-new`, `yes` albo `no` (opcja `StrictHostKeyChecking`); wartość nieznana daje `accept-new` |
| `DANACO_CODE_CLI_REMOTE_SSH_REMOTE_CWD` | brak | katalog roboczy narzędzi na hoście |
| `DANACO_CODE_CLI_REMOTE_SSH_CONNECT_TIMEOUT_S` | `15` | limit nawiązania połączenia w sekundach |
| `DANACO_CODE_CLI_REMOTE_SSH_ALIVE_INTERVAL_S` | `30` | odstęp pakietów podtrzymania połączenia w sekundach |
| `DANACO_CODE_CLI_REMOTE_SSH_PROGRAM` | `ssh` | nazwa programu klienta SSH |

Polityka `accept-new` przyjmuje nieznany klucz hosta przy pierwszym połączeniu i odrzuca jego
późniejszą zmianę, `yes` wymaga wcześniejszej obecności klucza w pliku znanych hostów, a `no`
wyłącza weryfikację.

### 2.2. Cel chmury

| Zmienna | Wartość domyślna | Znaczenie |
|---|---|---|
| `DANACO_CODE_CLI_REMOTE_CLOUD_ADDRESS` | brak | adres sieciowy maszyny puli chmury; bez wartości cel chmury daje błąd `ERR_TARGET_CONFIG` |
| `DANACO_CODE_CLI_REMOTE_CLOUD_PORT` | `0` | numer portu usługi zdalnej; wartość `0` oznacza port nieskonfigurowany |
| `DANACO_CODE_CLI_REMOTE_CLOUD_ENVIRONMENT` | `linux` | rodzaj środowiska, na przykład `linux`, `windows`, `android`, `studio` |

Warstwa wykonania nie ma transportu dla celu chmury: narzędzia sesji kończą pracę na tym celu błędem
`ERR_TRANSPORT_TARGET_UNAVAILABLE`, a izolacja zdalna agentów odrzuca ten cel.

Przykład:

```
export DANACO_CODE_CLI_REMOTE_TARGET=ssh
export DANACO_CODE_CLI_REMOTE_SSH_HOST=serwer.example.com
export DANACO_CODE_CLI_REMOTE_SSH_USER=deploy
export DANACO_CODE_CLI_REMOTE_SSH_KEY_FILE=~/.ssh/id_ed25519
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
znaków. Nazwa `local` jest zastrzeżona. Cel zdefiniowany zmiennymi SSH jest dostępny pod nazwą `env`.
Rejestr celów SSH i cel bieżący są utrwalane w pliku JSON z prawami `0600`, o ile wskazano plik
rejestru; zapis nie obejmuje celu `env`.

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
| `DANACO_CODE_CLI_REMOTE_PROVISION_ENABLE` | `false` | włącza dostarczanie programu na świeży host |
| `DANACO_CODE_CLI_REMOTE_PROVISION_INSTALL_DIR` | `.danaco-code/bin` | katalog instalacji na hoście docelowym |
| `DANACO_CODE_CLI_REMOTE_PROVISION_BINARY_NAME` | `danaco-code` | nazwa pliku programu na hoście docelowym |
| `DANACO_CODE_CLI_REMOTE_PROVISION_DECODE_COMMAND` | `base64 -d` | polecenie dekodujące strumień Base64 po stronie hosta |
| `DANACO_CODE_CLI_REMOTE_PROVISION_SOURCE_PATH` | brak | lokalny plik programu do dostarczenia |
| `DANACO_CODE_CLI_REMOTE_PROVISION_PROGRAMS` | pusta lista | nazwy programów zdalnych, których obecność jest sprawdzana |

## 6. Kody błędów

| Kod | Przyczyna |
|---|---|
| `ERR_CLOUD_UNAVAILABLE` | element usługi nie istnieje: pusty adres interfejsu, brak odpowiedzi bramy na ścieżkę umowy albo brak połączenia; komunikat ma postać `usługa niedostępna (do dokończenia): <nazwa elementu>`, a proces kończy się kodem `69` |
| `ERR_CLOUD_AUTH` | brak klucza dostępu konta Danaco albo odpowiedź `401` bramy |
| `ERR_CLOUD_API` | brama odpowiedziała błędem w kopercie `error` z polami `type` i `message` |
| `ERR_CLOUD_PROTOCOL` | odpowiedź bramy nie zgadza się z umową |
| `ERR_API_URL_MISSING` | adres interfejsu danaco-code nie jest uzupełniony albo nie jest adresem `http` ani `https` |
| `ERR_CLOUD_ENVIRONMENT` | nieznane środowisko, brak środowisk w koncie albo brak sposobu wyboru bez terminala |
| `ERR_TARGET_CONFIG` | cel SSH bez hosta w `DANACO_CODE_CLI_REMOTE_SSH_HOST` albo cel chmury bez adresu w `DANACO_CODE_CLI_REMOTE_CLOUD_ADDRESS` |
| `ERR_TRANSPORT_TARGET_UNAVAILABLE` | cel wykonania jest niedostępny |
| `ERR_TRANSPORT_EMPTY_ARGV` | polecenie do uruchomienia jest puste |
| `ERR_TRANSPORT_FS_READ`, `_WRITE`, `_STAT`, `_LIST`, `_REMOVE`, `_MKDIR`, `_REALPATH` | operacja plikowa na celu zdalnym nie powiodła się |
| `ERR_PROVISION_DISABLED` | Code CLI nie jest obecny na celu, a `DANACO_CODE_CLI_REMOTE_PROVISION_ENABLE` ma wartość `false` |
| `ERR_PROVISION_NO_SOURCE` | brak `DANACO_CODE_CLI_REMOTE_PROVISION_SOURCE_PATH` |
| `ERR_PROVISION_TRANSFER` | przesłanie programu nie powiodło się |
| `ERR_PROVISION_CHMOD` | nadanie praw wykonywania nie powiodło się |
| `ERR_PROVISION_VERIFY` | dostarczony program nie przeszedł weryfikacji wersji |

## 7. Tryby pracy sesji

Code CLI ma cztery tryby pracy i połączenia. Tryb określa, gdzie działa cała sesja, czyli rozmowa z modelem, wszystkie
narzędzia, pliki i programy, a gdzie działa wyłącznie klient, który ją prowadzi.

| Tryb | Gdzie działa sesja | Opis |
|---|---|---|
| lokalny | to urządzenie | domyślny sposób pracy; terminal albo aplikacja i sesja działają na jednym urządzeniu |
| przez SSH | host użytkownika | sekcja 8; terminal albo aplikacja tylko prowadzi sesję, która działa na hoście z konfiguracji SSH użytkownika |
| Danaco Environments | maszyna Danaco | sekcja 9; wynika z flagi `--cloud` albo `--environment` |
| sesja sterowana zdalnie | to urządzenie | sekcja 10; sesja na urządzeniu użytkownika uruchamiana i sterowana zdalnie, na przykład z telefonu; wynika z podpolecenia `remote-control` albo flagi `--remote-control` |

Tryby Danaco Environments i sesji sterowanej zdalnie opierają się na bramie danaco-code. Opisują je sekcje 9 i 10, a
kształt ścieżek bramy opisuje dokument umowy bramy (`danaco-code-gateway-contract.md`). Sekcje 1–6 opisują wybór celu
wykonania narzędzi, a sekcja 8 pracę przez SSH.

## 8. Praca przez SSH na hoście użytkownika

### 8.1. Czym różni się od celu `ssh` narzędzi

Code CLI zna dwa sposoby użycia hosta SSH. Są niezależne i można wybrać tylko jeden z nich w danej sesji.

| Cecha | Cel `ssh` narzędzi (sekcje 2–5) | Tryb pracy przez SSH (`--ssh`) |
|---|---|---|
| Wybór | zmienne `DANACO_REMOTE_*` albo narzędzie `SessionTarget` | flaga `--ssh <host>`, wybór z listy albo pole `execution` w protokole usługi |
| Rozmowa z modelem | na tym urządzeniu | na hoście |
| Narzędzia | tylko `Bash`, `Read`, `Write`, `Edit`, `SearchFile`, `SearchContent` i `Stat` działają na hoście | wszystkie narzędzia, pliki, programy, serwery MCP, pamięć i transkrypty sesji są na hoście |
| Program na hoście | niepotrzebny; host dostaje polecenia powłoki | Code CLI w tej samej wersji, instalowany w katalogu użytkownika na hoście |
| Zmiana w trakcie sesji | tak, narzędziem `SessionTarget` | nie; host jest wybrany na całą sesję |
| Dla kogo | lekki dostęp do kilku hostów z sesji lokalnej, bez instalacji | praca nad kodem, który leży na hoście, z pełnym zestawem narzędzi na hoście |

Cel `ssh` narzędzi pozostaje bez zmian. Tryb pracy przez SSH nie czyta zmiennych `DANACO_REMOTE_SSH_*` poza
`DANACO_CODE_CLI_REMOTE_SSH_PROGRAM`, która wskazuje program ssh użytkownika. Code CLI na hoście dostaje
`DANACO_CODE_CLI_REMOTE_TARGET=local`, więc jego narzędzia nigdy nie kierują pracy dalej.

### 8.2. Wybór hosta

| Sposób | Działanie |
|---|---|
| `danaco-code --ssh <host>` | nazwa wpisu z `~/.ssh/config` albo adres w postaci `użytkownik@adres[:port]` |
| `danaco-code --ssh` | przy starcie interaktywnym pokazuje numerowaną listę hostów z `~/.ssh/config` użytkownika (wraz z plikami dołączonymi dyrektywą `Include`) i przyjmuje numer, nazwę albo adres; pusta odpowiedź oznacza rezygnację |
| `--ssh-dir <katalog>` | katalog roboczy sesji na hoście; domyślnie katalog domowy użytkownika na hoście |
| pole `execution` w protokole usługi | wybór trybu i hosta przez aplikację okienkową |

Pozostałe flagi, na przykład `--model`, `--permission-mode`, `--resume` i `--add-dir`, trafiają do Code CLI na hoście
bez zmian. Flaga `--resume` odnosi się do sesji zapisanych na hoście. Wywołanie z flagą `-p` albo z treścią wiadomości
wykonuje jednorazowy wydruk na hoście, a kod wyjścia hosta jest kodem wyjścia polecenia.

Użytkownik może wskazać tylko hosty, do których jego program ssh potrafi się połączyć bez pytań: z kluczem z agenta
kluczy albo z pliku wskazanego w `~/.ssh/config`. Code CLI używa systemowego programu ssh użytkownika, więc działają
jego klucze, agent kluczy, wpisy `ProxyJump`, `ProxyCommand` i `Include` oraz jego plik `known_hosts`. Program ssh musi
być w wersji OpenSSH 7.6 lub nowszej. Zmienna `DANACO_CODE_CLI_REMOTE_SSH_PROGRAM` wskazuje inny program ssh.

#### Pole `execution` i wykaz hostów w protokole usługi

Aplikacja okienkowa wybiera tryb w żądaniu sterującym `initialize`, dodając pole `execution`:

```json
{"type":"control_request","request_id":"1","request":{"subtype":"initialize","execution":{"mode":"ssh","host":"serwer1","directory":"/users/jan/projekt"}}}
```

Pole `mode` ma wartość `local` albo `ssh`. Dla `ssh` pole `host` jest wymagane, a pole `directory` jest opcjonalne.
Tryb `local` zostawia sesję na tym urządzeniu, a pole jest usuwane z żądania. Niepoprawne pole dostaje odpowiedź
sterującą z błędem, a sesja zostaje lokalna. Po wyborze `ssh` lokalna pętla usługi kończy pracę, a wiersze aplikacji
trafiają do Code CLI na hoście. Aplikacja dostaje wiersze `system` z podtypem `ssh_connection` i stanem `preparing`,
`connected`, `lost`, `reconnecting`, `restored` albo `failed` oraz wiersz `system/init` z hosta. Odpowiedź na
`initialize` pochodzi z hosta.

Żądanie `{"subtype":"list_ssh_hosts"}` zwraca w odpowiedzi pole `hosts`: listę wpisów z polami `alias`, `hostName`,
`user` i `port` z `~/.ssh/config` użytkownika. Aplikacja może także od razu uruchomić usługę z flagą `--ssh <host>`, co
nie uruchamia żadnej sesji lokalnej.

### 8.3. Przebieg krok po kroku

1. Code CLI rozpoznaje zapis hosta. Nazwa bez kropki, `@` i portu musi występować w konfiguracji SSH użytkownika albo
   systemu; w przeciwnym razie sesja kończy się komunikatem o braku hosta w konfiguracji.
2. Code CLI sprawdza wersję programu ssh i nawiązuje połączenie z hostem. Połączenie główne obsługuje kolejne polecenia,
   więc uwierzytelnienie odbywa się raz. Pytania o hasło nie są zadawane.
3. Code CLI rozpoznaje system i architekturę hosta poleceniem `uname`. Obsługiwane cele to `linux-x64`, `linux-arm64`,
   `darwin-x64` i `darwin-arm64`.
4. Code CLI sprawdza, czy plik `~/.danaco-code/ssh/<wersja>/danaco-code` na hoście podaje tę samą wersję. Gdy go brak albo
   wersja jest inna, instaluje go (sekcja 8.4). Pierwsze uruchomienie pliku na hoście instaluje komponenty Code CLI
   mechanizmem z dokumentu o instalacji.
5. Code CLI uruchamia na hoście Code CLI w trybie usługi i przenosi wiersze protokołu usługi (JSON w wierszach) przez
   ten sam kanał SSH, strumieniem standardowego wejścia i wyjścia procesu na hoście. Rozmowa z modelem, narzędzia,
   pliki, programy i transkrypt sesji są na hoście. Terminal wyświetla odpowiedź, wywołania narzędzi i wyniki oraz pyta o
   zgodę na użycie narzędzi; aplikacja okienkowa używa wprost protokołu usługi.
6. Zakończenie sesji (`/exit`, koniec wejścia albo zamknięcie aplikacji) przerywa bieżącą turę, kończy sesję i zatrzymuje
   proces na hoście. Gdy proces nie zakończy się w ciągu pięciu sekund, połączenie jest zrywane, co zamyka standardowe wejście procesu na hoście i kończy sesję.

### 8.4. Instalacja Code CLI na hoście

Instalacja odbywa się w katalogu użytkownika na hoście, bez uprawnień administratora, w pliku
`~/.danaco-code/ssh/<wersja>/danaco-code`. Katalog zawiera numer wersji, więc wersje nie zastępują sobie plików, a
sesja w toku na starszej wersji nie jest przerywana.

| Sytuacja | Działanie |
|---|---|
| plik na hoście podaje tę samą wersję | nic nie jest instalowane |
| plik jest nieobecny albo podaje inną wersję, a cel hosta jest taki sam jak cel tego urządzenia | Code CLI kopiuje własny plik wykonywalny przez kanał SSH |
| plik jest nieobecny albo podaje inną wersję, a cel hosta jest inny | Code CLI pobiera plik dla celu hosta z punktu dystrybucji przez interfejs `danaco-code`, którego adres wskazuje `DANACO_CODE_CLI_CODE_API_URL`, i przesyła go na host |

Plik trafia najpierw do pliku tymczasowego obok celu. Code CLI sprawdza jego rozmiar i sumę SHA-256 (dla pliku pobranego
także sumę z podpisanego wykazu), a dopiero potem zastępuje plik docelowy jedną operacją zmiany nazwy i nadaje mu prawa
wykonywania. Plik niezgodny jest usuwany i instalacja kończy się błędem. Wykaz pliku z punktu dystrybucji jest podpisany
kluczem Ed25519 Danaco, tak jak wykaz komponentów; podpis, cel i wersja są sprawdzane przed pobraniem pliku.

Interfejs punktu dystrybucji dla pliku Code CLI jest do dokończenia: adres produktu (`PRODUCT_API_URL`) i klucz publiczny
podpisu (`COMPONENTS_PUBLIC_KEY`) w pliku `src/components/distribution.ts` są puste. Do czasu ich wpisania instalacja dla
hosta o innym celu niż to urządzenie kończy się komunikatem o pozycji do dokończenia z poleceniem ręcznej instalacji:
skopiowania pliku wykonywalnego dla celu hosta do podanej ścieżki poleceniem `scp`, nadania mu praw wykonywania
poleceniem `chmod 755` i ponownego uruchomienia sesji.

### 8.5. Poświadczenie konta Danaco

Klucz dostępu konta Danaco jest rozstrzygany na tym urządzeniu z dowolnego źródła, które Code CLI zna (zmienna
`DANACO_CODE_CLI_ACCESS_KEY`, plik, magazyn kluczy). Trafia na host wyłącznie jako zmienna środowiska procesu Code CLI na hoście:
jest przesyłany jako pierwszy wiersz standardowego wejścia procesu i odczytywany przez powłokę, a nie występuje w
wierszu poleceń, w liście procesów ani w żadnym pliku na hoście. Adres interfejsu `DANACO_CODE_CLI_CODE_API_URL` jest przekazywany
zmienną jawną, gdy jest ustawiony na tym urządzeniu. Gdy klucza nie ma, sesja na hoście startuje bez konta.

### 8.6. Ponowne połączenie

Gdy połączenie z hostem się zerwie (kod 255 programu ssh albo zakończenie procesu sygnałem), Code CLI wysyła wiersz
`ssh_connection` ze stanem `lost`, odrzuca oczekujące żądania sterujące odpowiedzią z kodem błędu `ERR_SSH_LOST` i
anuluje pytania o zgodę, które czekały na odpowiedź. Następnie próbuje połączyć się ponownie do pięciu razy z rosnącym
odstępem od jednej do piętnastu sekund. Po powodzeniu uruchamia na hoście Code CLI z flagami `--resume <identyfikator
sesji>` i `--reply-on-resume`, powtarza żądania `initialize`, `set_permission_mode`, `set_model` i
`set_max_thinking_tokens` oraz dostarcza wiadomości wysłane w trakcie łączenia. Stan `restored` oznacza wznowioną
sesję. Odrzucony klucz i niezaufany klucz hosta przerywają próby od razu. Po wyczerpaniu prób kanał wysyła stan `failed`
z przyczyną i kończy pracę kodem 1.

Wiadomość wysłana w chwili zerwania, zanim program ssh wykryje zerwanie, może zostać utracona; wykrycie następuje
najpóźniej po trzech nieodebranych pakietach podtrzymania połączenia co piętnaście sekund. Wznowienie wymaga, aby sesja
była zapisywana na hoście, czyli aby nie użyto flagi `--no-session-persistence`.

### 8.7. Komunikaty błędów

| Kod | Przyczyna | Czynność użytkownika |
|---|---|---|
| `ERR_SSH_HOST_UNKNOWN` | nazwa hosta nie występuje w konfiguracji SSH ani nie daje się rozwiązać jako adres | dodać wpis `Host` do `~/.ssh/config` albo podać `użytkownik@adres[:port]` |
| `ERR_SSH_HOST_INVALID` | zapis hosta jest pusty, zaczyna się od myślnika albo zawiera niedozwolone znaki | poprawić zapis |
| `ERR_SSH_KEY_REJECTED` | host odrzucił klucz SSH | sprawdzić użytkownika i załadować klucz do agenta kluczy albo wskazać go w `IdentityFile` |
| `ERR_SSH_HOST_KEY_UNTRUSTED` | klucza hosta nie ma w `known_hosts` albo różni się od zapisanego | połączyć się raz poleceniem `ssh <host>` w terminalu, sprawdzić odcisk klucza i go potwierdzić |
| `ERR_SSH_HOST_UNSUPPORTED` | system albo architektura hosta nie są obsługiwane | użyć hosta z systemem Linux albo macOS na architekturze x64 albo arm64 |
| `ERR_SSH_CLIENT_OLD` | program ssh na tym urządzeniu jest starszy niż OpenSSH 7.6 | zaktualizować program ssh |
| `ERR_SSH_CLIENT_MISSING` | na tym urządzeniu nie ma programu ssh | zainstalować klienta OpenSSH albo ustawić `DANACO_CODE_CLI_REMOTE_SSH_PROGRAM` |
| `ERR_SSH_UNREACHABLE` | połączenie nie powiodło się: odmowa połączenia, przekroczenie czasu albo inna przyczyna sieciowa | sprawdzić port i to, że serwer SSH działa |
| `ERR_SSH_INSTALL_PENDING` | pobranie pliku dla celu hosta jest do dokończenia | zainstalować Code CLI ręcznie według komunikatu |
| `ERR_SSH_INSTALL_FAILED` | przesłanie, weryfikacja albo uruchomienie pliku na hoście nie powiodło się | sprawdzić miejsce na dysku hosta i prawa do katalogu domowego |
| `ERR_SSH_REMOTE_START` | Code CLI na hoście zakończył pracę przed rozpoczęciem sesji | sprawdzić wyjście błędów podane w komunikacie |
| `ERR_SSH_LOST` | połączenie zerwano w trakcie sesji | Code CLI łączy się ponownie samoczynnie |

### 8.8. Ograniczenia

- Terminal prowadzący sesję na hoście przekazuje pytania o zgodę na użycie narzędzi jako pytania tak albo nie.
  Pytania modelu z wyborem odpowiedzi i zatwierdzenie planu wymagają aplikacji okienkowej, która obsługuje pełny protokół
  usługi.
- Polecenia ukośnikowe wpisane w terminalu trafiają do Code CLI na hoście jako wiadomości użytkownika.
- Host z systemem Windows jest nieobsługiwany.
- Code CLI nie usuwa starszych wersji z katalogu `~/.danaco-code/ssh` na hoście.

## 9. Danaco Environments: sesja na maszynie Danaco

Danaco Environments to chmura producenta. Sesja działa wtedy na jednej z maszyn Danaco, a Code CLI na urządzeniu
użytkownika jest wyłącznie klientem, który tworzy sesję, odbiera jej zdarzenia, wysyła wiadomości i zatwierdza
działania. Maszyny Danaco mają cztery rodzaje: Linux, Windows, Android i Design Studio. Maszyna po zakończeniu
sesji wraca do stanu początkowego, więc kolejna sesja nie widzi plików ani procesów poprzedniej.

Użytkownik nigdy nie wpisuje adresów. Code CLI zna jeden adres, czyli adres interfejsu danaco-code
(`DANACO_CODE_CLI_CODE_API_URL`, wartość produktu), i wszystko inne pobiera spod niego: listę środowisk konta, sesje,
kanały urządzeń i programy wykonawcze maszyn. Klient nie zna adresu żadnej maszyny. Każde żądanie niesie token
użytkownika w nagłówku `Authorization: Bearer`; tokenem jest klucz dostępu konta Danaco zapisany poleceniem
`danaco-code access-key set` albo token dostępu z logowania urządzenia, który Code CLI odnawia przed wygaśnięciem.

### 9.1. Jak użytkownik wybiera Danaco Environments i prowadzi sesję

1. Użytkownik loguje się na konto Danaco albo zapisuje klucz dostępu konta poleceniem `danaco-code access-key set`.
2. Użytkownik wybiera środowisko domyślne konta poleceniem `/remote-env` w sesji interaktywnej. Samo polecenie
   wypisuje środowiska konta z rodzajem maszyny, stanem i oznaczeniem środowiska domyślnego. Polecenie
   `/remote-env <identyfikator|nazwa|numer>` ustawia środowisko domyślne w koncie.
3. Użytkownik uruchamia `danaco-code --cloud "opis zadania"`. Flaga `--cloud` z opisem tworzy nową sesję, a flaga
   `--cloud <identyfikator sesji>` dołącza do sesji istniejącej.
4. Code CLI wybiera środowisko w tej kolejności: flaga `--environment <identyfikator|nazwa|numer>`, środowisko
   domyślne konta, a gdy go brak i wywołanie ma terminal, pytanie o numer z listy środowisk. Bez terminala i bez
   środowiska domyślnego Code CLI kończy pracę z podpowiedzią, jak wskazać środowisko.
5. Code CLI tworzy sesję w wybranym środowisku i wypisuje jej identyfikator. Odpowiedzi maszyny pojawiają się w
   terminalu, a prośba o zgodę na działanie (na przykład uruchomienie polecenia) wyświetla pytanie `[y/N]`.
   Polecenie `/interrupt` przerywa trwającą turę, a `/exit` kończy klienta.
6. Wyjście z klienta nie kończy sesji w chmurze. Użytkownik wraca do niej poleceniem
   `danaco-code --cloud <identyfikator sesji>`.
7. W trybie wydruku (`-p`) Code CLI wysyła jedną wiadomość z argumentu albo ze standardowego wejścia, czeka na
   wynik tury i kończy pracę kodem zero po powodzeniu.
8. Przeniesienie sesji z chmury na urządzenie: `danaco-code --teleport <identyfikator sesji>` albo polecenie
   `/teleport <identyfikator sesji>`. Code CLI pobiera z bramy migawkę sesji, zapisuje ją jako sesję lokalną i otwiera
   mechanizmem wznowienia. Polecenie `/teleport` bez argumentu wypisuje sesje konta w chmurze.

Środowisko można wskazać także bez pytań: `danaco-code --environment <identyfikator> --cloud "opis zadania" -p`.
Sama flaga `--environment` tworzy nową sesję w podanym środowisku.

### 9.2. Aplikacja desktopowa (protokół usługi)

Aplikacja desktopowa uruchamia `danaco-code --cloud --input-format stream-json --output-format stream-json`
(albo z flagą `--environment <identyfikator>`). Proces czyta wiersze JSON ze standardowego wejścia i zapisuje je na
standardowym wyjściu w formacie protokołu usługi. Wiersze wyjścia sesji z chmury przechodzą do aplikacji bez zmian.

| Wiersz wejścia | Działanie |
|---|---|
| żądanie sterujące `list_environments` | odpowiedź z listą środowisk i polem `default_environment_id` |
| żądanie sterujące `set_default_environment` z polem `environment_id` | ustawia środowisko domyślne konta |
| żądanie sterujące `initialize` z polem `environment` | wybiera środowisko (identyfikator, nazwa albo numer), tworzy sesję i odpowiada polami `session_id` oraz `environment_id` |
| wiersz `user` | wysyła wiadomość do sesji; bez wcześniejszego `initialize` sesja powstaje w środowisku domyślnym |
| wiersz `control_response` na żądanie `can_use_tool` | przekazuje decyzję o zatwierdzeniu działania |
| żądanie sterujące `interrupt` i `end_session` | przerywa turę albo archiwizuje sesję |

Po końcu wejścia proces czeka na wynik trwającej tury, a sesja zostaje w chmurze.

### 9.3. Rodzaje środowisk

| Rodzaj (`kind`) | Maszyna (`machine`) | Opis |
|---|---|---|
| `danaco_cloud` | `linux`, `windows`, `android`, `design_studio` | maszyna chmury Danaco uruchamiana przez producenta |
| `device` | brak | urządzenie użytkownika zarejestrowane trybem sterowania zdalnego (sekcja 10) |

## 10. Sesja sterowana zdalnie z telefonu

Urządzenie użytkownika może przyjmować sesje uruchamiane i sterowane zdalnie, na przykład z telefonu. Sesja działa na
urządzeniu, a telefon wysyła wiadomości, zatwierdza działania i zgłasza obecność przez bramę danaco-code.

### 10.1. Jak użytkownik włącza sterowanie zdalne i steruje sesją z telefonu

1. Na urządzeniu użytkownik włącza sterowanie zdalne jednym z trzech sposobów: poleceniem `danaco-code remote-control [nazwa]`
   (tryb pracy w tle bez sesji interaktywnej), flagą `--remote-control [nazwa]` (alias `--rc`) przy uruchomieniu sesji
   interaktywnej albo poleceniem `/remote-control [nazwa]` w trwającej sesji. Polecenie `/remote-control status`
   opisuje stan, a `/remote-control off` wyłącza sterowanie. Nazwa domyślna to nazwa komputera, a przedrostek nazwy
   ustawia flaga `--remote-control-session-name-prefix <przedrostek>`.
2. Code CLI rejestruje urządzenie pod kontem użytkownika w kanałach bramy (`/v1/code/channels`) i publikuje listę
   sesji lokalnych, które można przejąć. Urządzenie pojawia się na liście środowisk konta jako środowisko rodzaju
   `device`.
3. Na telefonie użytkownik wybiera urządzenie i uruchamia na nim nową sesję (z opcjonalnym katalogiem roboczym,
   modelem i trybem uprawnień) albo przejmuje trwającą sesję lokalną z publikowanej listy.
4. Urządzenie odbiera polecenie z bramy, uruchamia proces sesji w trybie usługi i przekazuje jego zdarzenia do bramy.
   Wiadomości, zatwierdzenia działań i przerwania z telefonu trafiają do procesu sesji. Obecność telefonu przy
   sesji jest zgłaszana osobnym żądaniem.
5. Przejęcie sesji lokalnej wznawia ją w procesie potomnym. Jeśli ta sama sesja lokalna jest już prowadzona dla innego
   klienta, poprzednie powiązanie jest zwalniane, a sesję prowadzi nowy klient. Sesja otwarta w terminalu tego samego
   urządzenia nie jest odwzorowywana na telefonie, więc przed jej przejęciem użytkownik zamyka ją w terminalu.
6. Zatrzymanie: polecenie `/remote-control off`, zamknięcie sesji interaktywnej albo sygnał przerwania trybu w tle
   kończą sesje zdalne i wyrejestrowują urządzenie.

### 10.2. Zachowanie urządzenia

Urządzenie prowadzi równolegle do czterech sesji zdalnych. Polecenie ponad pojemność jest odrzucane z powodem
`refused`, polecenie ze wskazaniem nieistniejącego katalogu roboczego kończy się statusem `failed`, a przyjęcie
polecenia kończy się statusem `accepted`.

## 11. Program wykonawczy na maszynach Danaco

Polecenie `danaco-code runner` uruchamia na maszynie Danaco program wykonawczy. Uruchamia go Danaco na maszynach, a nie
użytkownik. Program rejestruje się sam w bramie (`/v1/code/runners`), odpytuje ją o przydzielone sesje i dla każdej z
nich pobiera konfigurację, tworzy osobny katalog roboczy, uruchamia proces sesji w trybie usługi i przekazuje jego
zdarzenia do bramy. Po zakończeniu sesji program zgłasza zwolnienie (wynik `completed`, `stopped` albo `failed`), a przy
błędzie uruchomienia lub awarii procesu zgłasza błąd z rodzajem `setup`, `crash` albo `timeout`. Gdy odpowiedź na
zwolnienie nakazuje powrót maszyny do stanu początkowego (`reset`), program wyrejestrowuje się i kończy pracę kodem zero, a
maszyna wraca do stanu początkowego poza Code CLI.

| Opcja | Znaczenie |
|---|---|
| `--environment <identyfikator>` | środowisko, dla którego program pobiera sesje; bez opcji brama wybiera środowisko maszyny |
| `--name <nazwa>` | nazwa programu w bramie; domyślnie nazwa komputera |
| `--max-sessions <liczba>` | liczba sesji prowadzonych równolegle; domyślnie jedna |
| `--work-dir <katalog>` | katalog robocznych katalogów sesji; domyślnie `DANACO_CODE_CLI_RUNNER_WORKDIR`, a bez niej podkatalog `runner` katalogu danych produktu |

Kody wyjścia: `0` po zakończeniu pracy, `1` po błędzie uwierzytelnienia albo błędzie bramy, `69`, gdy usługa jest
niedostępna („do dokończenia”).

## 12. Elementy do dokończenia

Gdy adres interfejsu jest pusty albo brama nie odpowiada na ścieżki umowy, wybór Danaco Environments, polecenia
`/remote-env`, `/remote-control` i `/teleport`, flagi `--cloud`, `--environment`, `--teleport` i `--remote-control` oraz
podpolecenia `runner` i `remote-control` kończą się komunikatem `usługa niedostępna (do dokończenia): <nazwa elementu>`
i kodem wyjścia `69`. Sesja lokalna uruchomiona z flagą `--remote-control` działa dalej bez sterowania zdalnego. Test
`tests/pending/pending.test.ts` wypisuje te pozycje w każdym przebiegu:

| Pozycja | Gdzie wpisuje się wartość |
|---|---|
| adres interfejsu danaco-code | stała `PRODUCT_API_URL` w `src/api/endpoint.ts` |
| punkt bramy `/v1/code/environments` | brama danaco-code (adres interfejsu) |
| punkt bramy `/v1/code/sessions` | brama danaco-code (adres interfejsu) |
| punkt bramy `/v1/code/runners` | brama danaco-code (adres interfejsu) |
| punkt bramy `/v1/code/channels` | brama danaco-code (adres interfejsu) |
| program wykonawczy na maszynach Danaco | stała `MACHINE_RUNNER_DEPLOYED` w `src/cloud/endpoint.ts` |
| klient na telefon | stała `PHONE_CLIENT_AVAILABLE` w `src/cloud/endpoint.ts` |

Kształt żądań i odpowiedzi bramy opisuje dokument umowy bramy danaco-code (`danaco-code-gateway-contract.md`).

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
