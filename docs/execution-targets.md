<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!--
Dokument:         Cele wykonania: lokalny, SSH z kaskadą i chmura Danaco
Odpowiedzialność: Dokument opisuje wybór celu wykonania narzędzi sesji, konfigurację celów SSH i chmury, narzędzie SessionTarget, kaskadę SSH, przygotowanie celu zdalnego, kody błędów oraz tryby pracy sesji, w tym pracę przez SSH na hoście użytkownika.
Zależności:       Moduły src/config/targets.ts, src/transport, src/tools/native/remote oraz src/ssh-session.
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

## 7. Tryby pracy sesji

Code CLI ma cztery tryby pracy i połączenia. Tryb określa, gdzie działa cała sesja, czyli rozmowa z modelem, wszystkie
narzędzia, pliki i programy, a gdzie działa wyłącznie klient, który ją prowadzi.

| Tryb | Gdzie działa sesja | Opis |
|---|---|---|
| lokalny | to urządzenie | domyślny sposób pracy; terminal albo aplikacja i sesja działają na jednym urządzeniu |
| przez SSH | host użytkownika | sekcja 8; terminal albo aplikacja tylko prowadzi sesję, która działa na hoście z konfiguracji SSH użytkownika |
| Danaco Environments | maszyna Danaco | wynika z flagi `--environment`; opis zawiera dokumentacja tego trybu |
| sesja sterowana zdalnie | to urządzenie | sesja na urządzeniu użytkownika uruchamiana i sterowana zdalnie, na przykład z telefonu; wynika z flagi `--remote-control` |

Tryby Danaco Environments i sesji sterowanej zdalnie opiera się na bramie Danaco i opisują go osobne dokumenty. Ten
dokument opisuje tryby lokalny i przez SSH oraz wybór celu wykonania narzędzi (sekcje 1–6).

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
`DANACO_REMOTE_SSH_PROGRAM`, która wskazuje program ssh użytkownika. Code CLI na hoście dostaje
`DANACO_REMOTE_TARGET=local`, więc jego narzędzia nigdy nie kierują pracy dalej.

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
być w wersji OpenSSH 7.6 lub nowszej. Zmienna `DANACO_REMOTE_SSH_PROGRAM` wskazuje inny program ssh.

#### Pole `execution` i wykaz hostów w protokole usługi

Aplikacja okienkowa wybiera tryb w żądaniu sterującym `initialize`, dodając pole `execution`:

```json
{"type":"control_request","request_id":"1","request":{"subtype":"initialize","execution":{"mode":"ssh","host":"serwer1","directory":"/home/jan/projekt"}}}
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
| plik jest nieobecny albo podaje inną wersję, a cel hosta jest inny | Code CLI pobiera plik dla celu hosta z punktu dystrybucji przez interfejs `danaco-code`, którego adres wskazuje `DANACO_CODE_API_URL`, i przesyła go na host |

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
`DANACO_ACCESS_KEY`, plik, magazyn kluczy). Trafia na host wyłącznie jako zmienna środowiska procesu Code CLI na hoście:
jest przesyłany jako pierwszy wiersz standardowego wejścia procesu i odczytywany przez powłokę, a nie występuje w
wierszu poleceń, w liście procesów ani w żadnym pliku na hoście. Adres interfejsu `DANACO_CODE_API_URL` jest przekazywany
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
| `ERR_SSH_CLIENT_MISSING` | na tym urządzeniu nie ma programu ssh | zainstalować klienta OpenSSH albo ustawić `DANACO_REMOTE_SSH_PROGRAM` |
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

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->
