<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
# Dyktowanie głosowe w polu wiadomości: Claude Desktop, sesje SSH i Danaco Code CLI

| Pole | Wartość |
|---|---|
| Ścieżka dokumentu | `/danaco-nexus/danaco-projects/danaco-code/docs/voice-dictation.md` |
| Klasa dokumentu | Specyfikacja |
| Wersja | 1.0 |
| Data | 2026-11-20 |
| Status | Projekt |
| Odbiorcy | deweloperzy Danaco Code, administratorzy danaco-nexus |

## Spis treści

1. [Przeznaczenie](#1-przeznaczenie)
2. [Parametry](#2-parametry)
   1. Połączenie mowy okna aplikacji (tryb subskrypcyjny)
   2. Połączenie mowy w trybie bramy inferencji aplikacji
   3. Tryb głosowy Danaco Code CLI
   4. Zmienne środowiska sesji na danaco-nexus
   5. Brama API danaco-api-gateway
3. [Zachowanie](#3-zachowanie)
   1. Przebieg dyktowania w zakładce Code
   2. Droga tekstu po wysłaniu wiadomości
   3. Warianty dyktowania
   4. Objawy awarii i etap przebiegu
   5. Kody odpowiedzi bramy dla ścieżek mowy
   6. Defekty konfiguracji i implementacji
   7. Wymagania dla implementacji w Danaco Code
4. [Pliki i formaty](#4-pliki-i-formaty)
5. [Polecenia](#5-polecenia)
6. [Kryteria odbioru](#6-kryteria-odbioru)

---

## 1. Przeznaczenie

Dokument opisuje funkcję dyktowania głosowego w polu wiadomości aplikacji Claude Desktop
6.6395.0.0 (Windows, pakiet MSIX `Claude_pzs8sxrjxfjjc`) w zakładce Code z sesją lokalną i z sesją
zdalną SSH na serwerze danaco-nexus oraz tryb głosowy `/voice` Danaco Code CLI 2.1.323. Dokument
zawiera przebieg danych, parametry połączeń, znane defekty i wymagania dla implementacji tej funkcji
w Danaco Code.

Zakres: komputer Danaco Official (Windows 11, konto `Użytkownik`), serwer danaco-nexus, brama API
`danaco-api-gateway` na `127.0.0.1:18480`, launcher Danaco Code CLI.

Wyłączenia:

- synteza mowy i odczyt odpowiedzi głosem;
- rozmowa głosowa z agentem (żądanie sterujące `voice_call_talk` Danaco Code CLI);
- aplikacje mobilne;
- kod okna aplikacji pobierany z `https://claude.ai` w chwili uruchomienia; kod ten nie znajduje się
  w pakiecie aplikacji, a jego zachowanie opisują wyłącznie ustalenia oznaczone źródłem „dziennik”
  albo „wniosek”.

Źródła ustaleń w tabelach:

| Źródło | Znaczenie |
|---|---|
| kod aplikacji | treść pliku `C:\Program Files\WindowsApps\Claude_6.6395.0.0_x64__pzs8sxrjxfjjc\app\resources\app.asar` |
| kod CLI | treść pliku `/danaco-nexus/danaco-services/danaco-code-cli/versions/2.1.323/danaco-code-cli` |
| kod bramy | treść katalogu `/danaco-nexus/danaco-services/danaco-api-gateway/lib/danaco_api_gateway` |
| kod launchera | treść pliku `/danaco-nexus/danaco-config/danaco-code-cli-config/code-cli/danaco-code-cli-launcher` |
| dziennik | wpisy dzienników wymienionych w rozdziale 4 |
| wniosek | ustalenie pośrednie, niepotwierdzone odczytem kodu ani dziennika |

Definicje:

| Termin | Definicja |
|---|---|
| **dyktowanie** | zamiana mowy z mikrofonu na tekst wstawiany do pola wiadomości przed wysłaniem |
| **okno aplikacji** | proces renderer Electron wyświetlający stronę `https://claude.ai` wewnątrz Claude Desktop; nagrywa dźwięk i wyświetla pole wiadomości |
| **proces główny** | proces `claude.exe` bez argumentu `--type=`; obsługuje sesje Code, SSH, uprawnienia mikrofonu i modyfikację nagłówków żądań okna |
| **tryb subskrypcyjny** | tryb aplikacji zalogowanej kontem claude.ai; dyktowanie korzysta z ciasteczek sesji claude.ai |
| **tryb bramy inferencji** | tryb aplikacji z `inference.provider = gateway`; dyktowanie korzysta z biletu wydanego przez bramę |
| **transkrypcja wstępna** | wynik rozpoznania wysyłany przez usługę mowy w trakcie mówienia, słowo po słowie |
| **transkrypcja końcowa** | wynik rozpoznania wysyłany przez usługę mowy po zakończeniu frazy albo zamknięciu strumienia |
| **słowa podpowiedzi** | lista słów z kontekstu sesji Code przekazywana usłudze mowy w nagłówku `x-config-keyterms`; zwiększa prawdopodobieństwo rozpoznania tych słów |
| **sesja SSH** | sesja zakładki Code, w której Danaco Code CLI działa na serwerze, a aplikacja łączy się z nim przez SSH |
| **serwer zdalny aplikacji** | proces `/danaco-nexus/danaco-cache/accounts/danaco-official/code-cli/remote/srv/<skrót>/server --serve` na danaco-nexus; uruchamia procesy na żądanie aplikacji i odczytuje pliki |
| **transkrypt sesji** | plik JSON Lines z przebiegiem rozmowy zapisywany przez Danaco Code CLI w podkatalogu `projects` katalogu wskazanego przez zmienną `CLAUDE_CONFIG_DIR`, w katalogu nazwanym od katalogu roboczego sesji, pod nazwą `<id sesji>.jsonl` |
| **synchronizacja transkryptu** | cykliczne wyszukiwanie i pobieranie transkryptu sesji SSH przez proces główny |
| **launcher** | program `/danaco-nexus/danaco-services/danaco-code-cli/bin/danaco-code-cli-launcher-root` uruchamiający każdą sesję Danaco Code CLI z własnym środowiskiem |

---

## 2. Parametry

### 2.1. Połączenie mowy okna aplikacji (tryb subskrypcyjny)

| Nazwa | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany | Źródło |
|---|---|---|---|---|---|
| adres strumienia | URL | `wss://claude.ai/api/ws/speech_to_text/voice_stream` | adres `wss://` | inny adres omija dodawanie nagłówka `x-config-keyterms` przez proces główny | kod aplikacji |
| `organization_uuid` | parametr zapytania, UUID | brak (wymagany) | jedna wartość, równa organizacji zalogowanego konta | wartość różna od organizacji konta wyłącza dodanie słów podpowiedzi | kod aplikacji |
| `encoding` | parametr zapytania | `linear16` | PCM 16 bit ze znakiem | [NIEZNANE] wartość wysyłana przez okno aplikacji; `linear16` stosuje wariant procesu głównego | kod aplikacji |
| `sample_rate` | parametr zapytania, liczba całkowita | `48000` | Hz | [NIEZNANE] wartość wysyłana przez okno aplikacji; `48000` stosuje wariant procesu głównego | kod aplikacji |
| `channels` | parametr zapytania | `1` | `1` | dźwięk mono | kod aplikacji |
| `language` | parametr zapytania | kod języka ustawień aplikacji; nieobsługiwany kod daje `en` | `pl`, `en`, `en-US`, `de`, … | język rozpoznania; `pl-PL` mapowany na `pl` | kod aplikacji |
| `client_platform` | parametr zapytania | `desktop_app` | tekst | identyfikacja klienta po stronie usługi | kod aplikacji |
| `interactive` | parametr zapytania | brak parametru | `true` | tryb interaktywny strumienia | kod aplikacji |
| `forward_interims` | parametr zapytania | brak parametru | `typed` | włącza transkrypcję wstępną z typem komunikatu | kod aplikacji |
| `Cookie` | nagłówek | ciasteczka ścieżki `/` domeny claude.ai | tekst | brak ciasteczek: połączenie bez uwierzytelnienia | kod aplikacji |
| `x-config-keyterms` | nagłówek | brak nagłówka | słowa podpowiedzi oddzielone `,` | dodawany wyłącznie przez proces główny w zakładce Code | kod aplikacji |
| ważność słów podpowiedzi | liczba całkowita | `60000` | ms od przekazania listy przez okno | po upływie czasu połączenie otwierane bez nagłówka | kod aplikacji |
| filtr słów podpowiedzi | wyrażenie regularne | `^[\x20-\x7e]*$` | znaki ASCII 0x20–0x7E | słowo z polskim znakiem diakrytycznym jest pomijane | kod aplikacji |
| limity listy słów | liczby całkowite | [NIEZNANE] | `maxTerms`, `maxTermChars`, `maxTermUtf8Bytes`, `maxWeightedUnits` | przekroczenie limitu obcina listę | kod aplikacji |
| limit czasu nawiązania połączenia | liczba całkowita | `10000` | ms | po przekroczeniu połączenie kończy się błędem | kod aplikacji |
| bufor ramek przed otwarciem | liczba całkowita | `1500` | ramki | ramki ponad limit są odrzucane | kod aplikacji |
| zamknięcie strumienia | komunikat JSON | `{"type":"CloseStream"}` | JSON | po wysłaniu połączenie zamykane po `2000` ms | kod aplikacji |
| interwał podtrzymania | liczba całkowita | `4000` | ms | [NIEZNANE] treść komunikatu podtrzymania wysyłanego przez okno | wniosek |
| typ komunikatu transkrypcji końcowej | tekst | `TranscriptText` | pole `type` komunikatu JSON z polem `data` | komunikat niosący tekst | kod aplikacji |
| typ komunikatu transkrypcji wstępnej | tekst | [NIEZNANE] | pole `type` | brak | wniosek |

### 2.2. Połączenie mowy w trybie bramy inferencji aplikacji

| Nazwa | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany | Źródło |
|---|---|---|---|---|---|
| `dictationEnabled` | logiczny | brak (wymagany `true`) | `true`, `false` | `false` ukrywa mikrofon w trybie bramy inferencji | kod aplikacji |
| `inference.provider` | tekst | brak (wymagany) | `gateway` | inna wartość wyłącza dyktowanie przez bramę | kod aplikacji |
| `inference.baseUrl` | URL | brak (wymagany) | `https://…` albo host pętli zwrotnej | inny schemat albo adres IPv6 w nawiasach wyłącza dyktowanie | kod aplikacji |
| `inference.credential.kind` | tekst | brak (wymagany) | `interactive` bez `oidc.issuer` i `oidc.tokenUrl` | inna wartość wyłącza dyktowanie | kod aplikacji |
| adres biletu | URL | `<baseUrl>/user/dictation/ticket` | żądanie `POST` z nagłówkiem `Authorization: Bearer` | brak biletu kończy dyktowanie | kod aplikacji |
| limit czasu żądania biletu | liczba całkowita | `10000` | ms | po przekroczeniu brak biletu | kod aplikacji |
| odpowiedź biletu | JSON | brak (wymagany) | `{"ticket": tekst niepusty, "max_seconds": liczba całkowita 1–43200}`, najwyżej 4096 bajtów | odpowiedź bez `ticket` kończy dyktowanie | kod aplikacji |
| adres strumienia | URL | `ws://` albo `wss://` `<host>/user/dictation/stream` | schemat zgodny z `baseUrl` | brak | kod aplikacji |

### 2.3. Tryb głosowy Danaco Code CLI

| Nazwa | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany | Źródło |
|---|---|---|---|---|---|
| adres strumienia | URL | `BASE_API_URL` ze schematem `wss://` albo `ws://` i ścieżką `/api/ws/speech_to_text/voice_stream` | URL | brak | kod CLI |
| `BASE_API_URL` | URL | `https://api.anthropic.com` | wartość `CLAUDE_CODE_CUSTOM_OAUTH_URL` z listy dozwolonej | wartość spoza listy zgłasza wyjątek `CLAUDE_CODE_CUSTOM_OAUTH_URL is not an approved endpoint.` | kod CLI |
| lista dozwolona `CLAUDE_CODE_CUSTOM_OAUTH_URL` | lista URL | `https://beacon.claude-ai.staging.ant.dev`, `https://claude.fedstart.com`, `https://claude-staging.fedstart.com` | wpisana w pliku programu | brak mechanizmu zmiany bez przebudowy programu | kod CLI |
| token OAuth | tekst | brak (wymagany) | `CLAUDE_CODE_OAUTH_TOKEN` | brak tokenu kończy tryb komunikatem `[voice_stream] No OAuth token available` | kod CLI |
| `encoding` | parametr zapytania | `linear16` | PCM 16 bit | brak | kod CLI |
| `sample_rate` | parametr zapytania | `16000` | Hz | brak | kod CLI |
| `channels` | parametr zapytania | `1` | `1` | brak | kod CLI |
| `endpointing_ms` | parametr zapytania | `300` | ms ciszy kończącej frazę | brak | kod CLI |
| `utterance_end_ms` | parametr zapytania | `1000` | ms | brak | kod CLI |
| `language` | parametr zapytania | `en` | kod języka | brak | kod CLI |
| `use_conversation_engine` | parametr zapytania | `true` | `true` | brak | kod CLI |
| `forward_interims` | parametr zapytania | brak parametru | `typed`, gdy ustawiono `CLAUDE_CODE_VOICE_FORWARD_INTERIMS_TYPED` | włącza transkrypcję wstępną | kod CLI |
| komunikat podtrzymania | JSON | `{"type":"KeepAlive"}` | JSON | brak | kod CLI |
| komunikat zamknięcia | JSON | `{"type":"CloseStream"}` | JSON | brak | kod CLI |
| limity czasu | liczby całkowite | `safety` 5000, `noData` 1500, `8000` | ms | [NIEZNANE] przeznaczenie wartości `8000` | kod CLI |

### 2.4. Zmienne środowiska sesji na danaco-nexus

| Nazwa | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany | Źródło |
|---|---|---|---|---|---|
| `CLAUDE_CONFIG_DIR` procesu Danaco Code CLI sesji projektu `danaco-code` | ścieżka | `/danaco-nexus/danaco-cache/accounts/danaco-official/code-cli/danaco-code` | ścieżka bezwzględna | katalog zapisu transkryptów sesji (`<wartość>/projects`) | dziennik (`/proc/<PID>/environ`) |
| `CLAUDE_CONFIG_DIR` serwera zdalnego aplikacji | ścieżka | `/danaco-nexus/danaco-cache/accounts/danaco-official/code-cli` | ścieżka bezwzględna | katalog wyszukiwania transkryptów przez aplikację (`<wartość>/projects`) | dziennik (`/proc/<PID>/environ`) |
| `HOME` | ścieżka | `/danaco-nexus/danaco-cache/accounts/danaco-official` | ścieżka bezwzględna | `/danaco-nexus/danaco-cache/accounts/danaco-official/.claude` jest dowiązaniem do `/danaco-nexus/danaco-cache/accounts/danaco-official/code-cli` | dziennik |
| `ANTHROPIC_BASE_URL` | URL | `http://127.0.0.1:18480` | adres bramy | adres żądań `/v1/` modelu | kod launchera |
| `CLAUDE_CODE_CUSTOM_OAUTH_URL` | URL | `http://127.0.0.1:18480` | adres bramy | wartość spoza listy dozwolonej CLI wyłącza tryb głosowy CLI | kod launchera |
| `CLAUDE_CODE_OAUTH_TOKEN` | tekst | poświadczenie sesji bramy | tekst | token przekazywany przez CLI do bramy | kod launchera |

### 2.5. Brama API danaco-api-gateway

| Nazwa | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany | Źródło |
|---|---|---|---|---|---|
| adres nasłuchu | adres:port | `127.0.0.1:18480` | IPv4:port | brak | kod bramy |
| `WEBSOCKET_PATHS` | zbiór ścieżek | `/api/ws/speech_to_text/voice_stream` | ścieżki URL | ścieżka spoza zbioru i spoza `/v1/` otrzymuje kod 404 | kod bramy |
| `WEBSOCKET_IDLE_S` | liczba całkowita | `120` | s bez ramek w obu kierunkach | po przekroczeniu brama zamyka połączenie | kod bramy |
| `WEBSOCKET_REJECTION_BODY_MAX` | liczba całkowita | `65536` | bajty | limit treści odpowiedzi dostawcy innej niż 101 przekazywanej klientowi | kod bramy |

---

## 3. Zachowanie

### 3.1. Przebieg dyktowania w zakładce Code

Przebieg jest jednakowy dla sesji lokalnej i sesji SSH. Dźwięk nie przechodzi przez połączenie SSH,
serwer danaco-nexus, Danaco Code CLI ani bramę API.

| Krok | Komponent | Wejście | Wynik | Źródło |
|---|---|---|---|---|
| 1 | okno aplikacji | kliknięcie przycisku mikrofonu | żądanie dostępu do mikrofonu; proces główny zapisuje `Media permission probe` z `captureKind: 'audio'` i `requestingOrigin: 'https://claude.ai'` | dziennik |
| 2 | okno aplikacji | strumień mikrofonu | nagrywanie przez `ScriptProcessorNode` w wątku interfejsu okna; okno zapisuje ostrzeżenie `The ScriptProcessorNode is deprecated` przy każdym nagraniu | dziennik |
| 3 | okno aplikacji → proces główny | kontekst sesji Code | wywołanie `getStreamCredential` (w trybie subskrypcyjnym wynik pusty) i `setHintWords` z listą słów podpowiedzi | kod aplikacji |
| 4 | okno aplikacji | adres z punktu 2.1 | otwarcie połączenia WebSocket do `wss://claude.ai/api/ws/speech_to_text/voice_stream` | kod aplikacji |
| 5 | proces główny | nagłówki żądania otwarcia połączenia | dodanie nagłówka `x-config-keyterms`, jeżeli lista słów ma mniej niż 60000 ms, identyfikator okna i `organization_uuid` są zgodne | kod aplikacji |
| 6 | okno aplikacji → claude.ai | ramki PCM | transkrypcja wstępna i końcowa w komunikatach JSON | wniosek |
| 7 | okno aplikacji | komunikaty transkrypcji | wstawienie tekstu do pola wiadomości: transkrypcja wstępna na bieżąco, transkrypcja końcowa po frazie albo po zamknięciu | wniosek |

Okno aplikacji nie zapisuje w dziennikach otwarcia ani zamknięcia połączenia mowy, kodu zamknięcia ani
komunikatów transkrypcji.

### 3.2. Droga tekstu po wysłaniu wiadomości

| Krok | Komponent | Wynik | Źródło |
|---|---|---|---|
| 1 | okno aplikacji | Enter: wysłanie tekstu z pola wiadomości | dziennik (`LocalSessions.sendMessage`, pole `messageLength`) |
| 2 | proces główny, `claude-ssh-broker.exe` | przekazanie wiadomości połączeniem SSH | dziennik |
| 3 | serwer zdalny aplikacji | przekazanie do procesu sesji | dziennik |
| 4 | launcher, relay sesji | zapis wiadomości na wejście Danaco Code CLI w formacie stream-json; wpis `odebrano_od_aplikacji` w pliku `relay-zdarzenia.jsonl` katalogu sesji | dziennik |
| 5 | Danaco Code CLI → brama | żądanie `POST /v1/messages` na `http://127.0.0.1:18480` | dziennik |

Tą drogą przechodzi wyłącznie tekst. Dźwięk nie jest przesyłany.

### 3.3. Warianty dyktowania

| Wariant | Droga dźwięku | Udział bramy Danaco | Stan na komputerze Danaco Official | Źródło |
|---|---|---|---|---|
| zwykły czat aplikacji | okno aplikacji → `wss://claude.ai/api/ws/speech_to_text/voice_stream` | brak | działa | dziennik, relacja Danaco Official |
| zakładka Code, sesja lokalna | jak wyżej, z nagłówkiem `x-config-keyterms` | brak | działa | relacja Danaco Official |
| zakładka Code, sesja SSH | jak wyżej, z nagłówkiem `x-config-keyterms` | brak | zawodzi z przerwami | dziennik, relacja Danaco Official |
| tryb bramy inferencji aplikacji | `<baseUrl>/user/dictation/ticket` i `/user/dictation/stream` | brama Danaco nie obsługuje ścieżek `/user/dictation/*` (kod 404) | nieużywany: aplikacja pracuje w trybie subskrypcyjnym | kod aplikacji, kod bramy |
| tryb `/voice` Danaco Code CLI | CLI → `ws://127.0.0.1:18480/api/ws/speech_to_text/voice_stream` → dostawca | brama przekazuje połączenie | nie działa: CLI odrzuca `CLAUDE_CODE_CUSTOM_OAUTH_URL` przed połączeniem | kod CLI, kod bramy |
| Win+H (dyktowanie Windows) | usługa Windows | brak | działa | relacja Danaco Official |

### 3.4. Objawy awarii i etap przebiegu

| Objaw w polu wiadomości | Etap przebiegu z punktu 3.1 | Wniosek |
|---|---|---|
| słowa pojawiają się na bieżąco | wszystkie kroki 1–7 | stan poprawny |
| w trakcie nagrania pole puste, tekst pojawia się po Enterze | kroki 1–6 poprawne, krok 7 bez wyświetlania transkrypcji wstępnej | dźwięk dotarł i został rozpoznany; awaria leży w odświeżaniu pola wiadomości przez okno aplikacji |
| pojawia się pierwsze słowo, dalej nic | krok 6 przerwany albo krok 7 nadpisuje pole | [NIEZNANE] rozstrzygnięcie wymaga podglądu komunikatów połączenia w narzędziach deweloperskich okna |
| nic się nie pojawia | kroki 4–7 | [NIEZNANE] jak wyżej |

Zmienne bez związku z objawem (sprawdzone porównaniem czasu nagrań i stanu systemu): praca agenta w sesji
(nagrania udane w trakcie tury agenta), liczba procesów uruchamianych przez serwer zdalny aplikacji
(awarie przy 0 procesów na minutę, sukces przy 328), rozłączenia urządzeń audio (brak zdarzeń w dzienniku
Windows), sprawność mikrofonu (Win+H działa).

### 3.5. Kody odpowiedzi bramy dla ścieżek mowy

| Kod | Warunek | Skutek | Treść odpowiedzi |
|---|---|---|---|
| 101 | dostawca przyjął uaktualnienie do WebSocket | brama przekazuje ramki w obu kierunkach bez odczytu; wpis w `requests.log` ze statusem dostawcy | odpowiedź 101 dostawcy z nagłówkami `Upgrade`, `Connection`, `Sec-WebSocket-*` |
| 400 | ścieżka `/api/ws/speech_to_text/voice_stream` bez nagłówków `Upgrade: websocket` i `Connection: Upgrade` | odrzucenie | `Ścieżka WebSocket przyjmuje wyłącznie żądanie uaktualnienia do WebSocket (nagłówki Upgrade: websocket i Connection: Upgrade).` |
| 401 | brak albo błędne poświadczenie sesji | odrzucenie, zdarzenie `odmowa uwierzytelnienia` w dzienniku systemowym | komunikat uwierzytelnienia |
| 404 | ścieżka spoza `/v1/` i spoza `WEBSOCKET_PATHS`, w tym `/user/dictation/ticket` | odrzucenie | `Brama przekazuje do dostawcy wyłącznie żądania na ścieżki /v1/.` |
| 405 | metoda inna niż `GET` na ścieżce WebSocket | odrzucenie | `Metoda HTTP jest niedozwolona dla tej ścieżki.` |
| 429 | przekroczony limit żądań klienta | odrzucenie z nagłówkiem `Retry-After` | komunikat limitu |
| 503 | brak dostępnego konta modelu | odrzucenie | `Żadne konto modelu nie jest dostępne dla połączenia WebSocket. Ponów połączenie później.` |
| inny niż 101 od dostawcy | dostawca odrzucił uaktualnienie | brama przekazuje odpowiedź dostawcy w całości, najwyżej 65536 bajtów treści | odpowiedź dostawcy |

### 3.6. Defekty konfiguracji i implementacji

| Defekt | Warunek | Skutek | Źródło |
|---|---|---|---|
| rozbieżny katalog transkryptów sesji SSH | aplikacja wyszukuje transkrypt poleceniem `find -L "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/projects -mindepth 2 -maxdepth 2 -name <id>.jsonl -type f` w środowisku serwera zdalnego aplikacji (`CLAUDE_CONFIG_DIR=/danaco-nexus/danaco-cache/accounts/danaco-official/code-cli`); launcher uruchamia sesję projektu z `CLAUDE_CONFIG_DIR=/danaco-nexus/danaco-cache/accounts/danaco-official/code-cli/danaco-code` | każda synchronizacja transkryptu kończy się wpisem `[SSH] No remote transcript found yet for session <id>` (około 30 s odstępu), a okno zapisuje błąd `RemoteTranscriptSyncError: remote_transcript_sync_failed_not_found`; widok sesji jest odświeżany po każdym błędzie | kod aplikacji, dziennik |
| odrzucany adres bramy w trybie głosowym CLI | `CLAUDE_CODE_CUSTOM_OAUTH_URL=http://127.0.0.1:18480` spoza listy dozwolonej CLI | wyjątek `CLAUDE_CODE_CUSTOM_OAUTH_URL is not an approved endpoint.` przy wyznaczaniu adresu strumienia; `requests.log` bramy nie zawiera żądań `/api/ws/speech_to_text/voice_stream` | kod CLI, dziennik |
| nieistniejący katalog roboczy sesji | sesja Code z katalogiem `/danaco-nexus/danaco-projects/danaco-code/engine-2.1.323`, którego brak na serwerze | błędy `[gitDiff]` i `listSSHDirectory error` w dzienniku aplikacji co 10 s oraz `Failed to start process … chdir … no such file or directory` w dzienniku serwera zdalnego | dziennik |
| nagrywanie w wątku interfejsu okna | `ScriptProcessorNode` przetwarza dźwięk w wątku rysującym okno | blokada wątku przez rysowanie widoku opóźnia albo gubi ramki dźwięku | kod aplikacji (ostrzeżenie Chromium), wniosek |
| brak dziennika połączenia mowy | okno aplikacji nie zapisuje otwarcia, zamknięcia ani kodu zamknięcia połączenia mowy | diagnoza objawów z punktu 3.4 wymaga narzędzi deweloperskich okna | dziennik |
| pomijanie słów podpowiedzi z polskimi znakami | filtr `^[\x20-\x7e]*$` | nazwy z `ą ć ę ł ń ó ś ź ż` nie trafiają do usługi mowy | kod aplikacji |

### 3.7. Wymagania dla implementacji w Danaco Code

| Wymaganie | Warunek spełnienia |
|---|---|
| droga dźwięku niezależna od sesji SSH i od stanu widoku sesji | dźwięk trafia do usługi transkrypcji bez udziału połączenia SSH; odświeżenie widoku sesji nie zamyka strumienia |
| przetwarzanie dźwięku poza wątkiem interfejsu | nagrywanie przez `AudioWorkletNode` albo proces natywny; blokada wątku interfejsu na 500 ms nie powoduje utraty ramek |
| transkrypcja końcowa nie ginie | tekst transkrypcji końcowej jest przechowywany w buforze do chwili potwierdzonego wstawienia do pola wiadomości; ponowne narysowanie pola przywraca tekst z bufora |
| transkrypcja wstępna niezależna od odświeżania widoku | aktualizacja pola wiadomości z transkrypcji wstępnej nie zależy od zdarzeń synchronizacji sesji |
| dziennik połączenia mowy | każde nagranie zapisuje: czas otwarcia, adres bez parametrów poufnych, liczbę wysłanych ramek i bajtów, czas pierwszej i ostatniej transkrypcji wstępnej, długość transkrypcji końcowej, kod i przyczynę zamknięcia |
| jeden katalog transkryptów | klient sesji zdalnej wyszukuje transkrypt w tym samym katalogu `CLAUDE_CONFIG_DIR`, którego używa proces sesji; polecenie z wiersza 2 rozdziału 5 zwraca ścieżkę transkryptu dla każdej aktywnej sesji |
| adres usługi transkrypcji w konfiguracji | adres usługi transkrypcji jest osobną zmienną konfiguracji Danaco Code, niezależną od adresu logowania OAuth i od listy dozwolonej programu |
| obsługa ścieżki mowy przez bramę Danaco | jeżeli transkrypcja przechodzi przez bramę, brama obsługuje uwierzytelnienie, limit czasu bezczynności (120 s) i zapis w `requests.log` dla tej ścieżki |
| język polski | parametr języka `pl` ustawiany jawnie; słowa podpowiedzi przekazywane w UTF-8 bez usuwania polskich znaków |
| limity czasu | czas maksymalny nagrania, limit nawiązania połączenia i limit ciszy zapisane w konfiguracji Danaco Code z wartościami w ms albo s |
| kontrakt usługi transkrypcji obsługiwanej przez osobny model | [DO DECYZJI] format wejścia (PCM 16 bit mono, 16000 albo 48000 Hz), komunikaty wyjścia (transkrypcja wstępna, transkrypcja końcowa, koniec frazy, błąd), komunikaty sterujące (`KeepAlive`, `CloseStream`), kody zamknięcia |

---

## 4. Pliki i formaty

| Ścieżka | Konto:grupa | Tryb | Format | Rola |
|---|---|---|---|---|
| `/var/log/danaco-api-gateway/requests.log` | danaco-api-gateway:danaco-api-gateway | 0640 | JSON Lines, UTF-8 | dziennik żądań bramy, w tym połączeń `/api/ws/speech_to_text/voice_stream` |
| `/danaco-nexus/danaco-services/danaco-api-gateway/lib/danaco_api_gateway/gateway_server.py` | root:root | 0644 | Python | obsługa ścieżek WebSocket bramy (`WEBSOCKET_PATHS`) |
| `/danaco-nexus/danaco-config/danaco-code-cli-config/code-cli/danaco-code-cli-launcher` | [NIEZNANE] | [NIEZNANE] | Python | źródło launchera; zmienne `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_CUSTOM_OAUTH_URL`, `CLAUDE_CODE_OAUTH_TOKEN` |
| `/danaco-nexus/danaco-services/danaco-code-cli/versions/2.1.323/danaco-code-cli` | root:danaco-code-cli-users-access | 0750 | plik wykonywalny | Danaco Code CLI 2.1.323 |
| `/danaco-nexus/danaco-cache/accounts/danaco-official/code-cli/danaco-code/projects/<folder>/<id>.jsonl` | danaco-official:danaco-projects-users | 0660 | JSON Lines, UTF-8 | transkrypty sesji projektu `danaco-code` |
| `/danaco-nexus/danaco-cache/accounts/danaco-official/code-cli/projects/<folder>/<id>.jsonl` | danaco-official:danaco-official | [NIEZNANE] | JSON Lines, UTF-8 | katalog przeszukiwany przez aplikację przy synchronizacji transkryptu |
| `/danaco-nexus/danaco-cache/accounts/danaco-official/code-cli/remote/run/369325eb/remote-server.log` | danaco-official | [NIEZNANE] | tekst, UTF-8 | dziennik serwera zdalnego aplikacji (uruchamiane procesy, błędy) |
| `C:\Users\Użytkownik\AppData\Local\Claude\logs\main.log` | Użytkownik | — | tekst, UTF-8 | dziennik procesu głównego aplikacji |
| `C:\Users\Użytkownik\AppData\Local\Claude\logs\claude.ai-web.log` | Użytkownik | — | tekst, UTF-8 | ostrzeżenia i błędy konsoli okna aplikacji |
| `C:\Users\Użytkownik\AppData\Local\Claude\logs\ssh.log` | Użytkownik | — | tekst, UTF-8 | dziennik połączeń SSH i procesów zdalnych aplikacji |
| `C:\Users\Użytkownik\AppData\Local\Claude-Data\claude_pzs8sxrjxfjjc\developer_settings.json` | Użytkownik | — | JSON | `{"allowDevTools": true}` włącza narzędzia deweloperskie okna po ponownym uruchomieniu aplikacji |
| `C:\Program Files\WindowsApps\Claude_6.6395.0.0_x64__pzs8sxrjxfjjc\app\resources\app.asar` | TrustedInstaller | — | archiwum asar | kod procesu głównego aplikacji |

Format wiersza `requests.log` (jeden obiekt JSON w wierszu):

| Pole | Typ | Przykład |
|---|---|---|
| `time` | tekst ISO 8601 UTC | `2026-11-20T17:15:14Z` |
| `uid` | liczba całkowita | `1001` |
| `profile` | tekst | `danaco-official/danaco-official` |
| `session` | UUID | `5458a167-e070-4107-b151-d0215730a938` |
| `account` | tekst | `account-6` |
| `method` | tekst | `POST` |
| `path` | tekst | `/v1/messages` |
| `status` | liczba całkowita | `200` |
| `duration_ms` | liczba całkowita | `5073` |

Format wiersza `main.log`: data, czas lokalny komputera, poziom w nawiasach kwadratowych, treść.

```text
2026-11-20 18:37:03 [info] Media permission probe {
2026-11-20 18:37:04 [info] [SSH] No remote transcript found yet for session local_0a8cb46f-fe78-48a7-8603-d7ebd406c5ed
```

Format wiersza `remote-server.log`: data, czas UTC, moduł w nawiasach kwadratowych, treść.

```text
2026/11/20 18:08:55 [process.Manager] Process 9e379b94 started, PID=3914345, command=/bin/sh
```

---

## 5. Polecenia

| Polecenie | Opcje | Kody wyjścia | Skutek |
|---|---|---|---|
| `sudo -n /usr/bin/grep -c 'speech_to_text/voice_stream' /var/log/danaco-api-gateway/requests.log` | brak | 0 trafienia, 1 brak trafień, 2 błąd | liczba połączeń mowy obsłużonych przez bramę |
| `CLAUDE_CONFIG_DIR=/danaco-nexus/danaco-cache/accounts/danaco-official/code-cli /bin/sh -c '/usr/bin/find -L "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/projects -mindepth 2 -maxdepth 2 -name <id>.jsonl -type f -print'` | `<id>` = identyfikator sesji Danaco Code CLI | 0 wykonanie, 1 błąd | odtworzenie wyszukiwania transkryptu przez aplikację; pusty wynik = transkrypt niewidoczny dla aplikacji |
| `sudo -n /usr/bin/cat /proc/<PID>/environ \| /usr/bin/tr '\0' '\n' \| /usr/bin/grep -E '^CLAUDE_CONFIG_DIR='` | `<PID>` = proces Danaco Code CLI albo serwera zdalnego aplikacji | 0 trafienie, 1 brak zmiennej | katalog konfiguracji procesu |
| `sudo -n /usr/bin/grep -a -o -E 'var [A-Za-z_$]{1,5}=\["https://beacon[^]]*\]' /danaco-nexus/danaco-services/danaco-code-cli/versions/2.1.323/danaco-code-cli` | brak | 0 trafienie, 1 brak | lista dozwolona `CLAUDE_CODE_CUSTOM_OAUTH_URL` w programie |
| `/usr/bin/ssh -o BatchMode=yes -T danaco-official-pc "powershell -NoProfile -Command (Select-String -Path C:\Users\Użytkownik\AppData\Local\Claude\logs\main.log -Pattern 'No remote transcript found yet').Count"` | brak | 0 wykonanie, 255 błąd SSH | liczba nieudanych synchronizacji transkryptu |
| `/usr/bin/ssh -o BatchMode=yes -T danaco-official-pc "powershell -NoProfile -Command Select-String -Path C:\Users\Użytkownik\AppData\Local\Claude\logs\claude.ai-web.log -Pattern 'ScriptProcessorNode'"` | brak | 0 wykonanie, 255 błąd SSH | czasy rozpoczęcia nagrań w oknie aplikacji |
| narzędzia deweloperskie okna: Ctrl+Alt+I → Network → filtr WS → `voice_stream` → Headers, Messages | wymagany plik `developer_settings.json` z rozdziału 4 i ponowne uruchomienie aplikacji | nie dotyczy | podgląd nagłówków (`x-config-keyterms`), komunikatów transkrypcji i kodu zamknięcia połączenia mowy |

---

## 6. Kryteria odbioru

| Kryterium | Polecenie kontrolne | Wynik oczekiwany |
|---|---|---|
| transkrypt aktywnej sesji SSH widoczny dla aplikacji | polecenie z wiersza 2 rozdziału 5 dla identyfikatora aktywnej sesji | jedna ścieżka zakończona `/<id>.jsonl` |
| brak nieudanych synchronizacji transkryptu | polecenie z wiersza 5 rozdziału 5 po ponownym uruchomieniu aplikacji i 10 minutach pracy w sesji SSH | `0` |
| tryb głosowy CLI łączy się przez bramę | `/voice` w Danaco Code CLI, następnie polecenie z wiersza 1 rozdziału 5 | wartość większa od 0; wpis ze statusem `101` |
| dyktowanie w zakładce Code z sesją SSH | test ręczny: 10 nagrań po 30 s, w tym 5 w trakcie tury agenta | 10 kompletnych transkrypcji w polu wiadomości przed wysłaniem |
| dziennik połączenia mowy w Danaco Code | [NIEZNANE] ścieżka dziennika Danaco Code | wpis otwarcia i zamknięcia z kodem dla każdego nagrania |
| słowa podpowiedzi z polskimi znakami | [DO DECYZJI] sposób przekazania słów podpowiedzi do usługi transkrypcji Danaco Code | słowo `Wąchock` obecne w przekazanej liście |

---

© 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
Kontakt: support@danaco-group.pl
