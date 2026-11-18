// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wykaz zmiennych Danaco Code CLI przeniesiony z rejestru konfiguracji serwera. Plik zawiera
// wyłącznie dane; odczyt i walidację realizuje registry.ts.

import type { RegistryEntry } from "./registry.ts";

const REGISTRY_ENTRIES: readonly RegistryEntry[] = [
  {
    name: "DANACO_ACCOUNT_CONFIG_DIR",
    kind: "string",
    fallback: "memory",
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli-launcher, danaco-accounts",
    description:
      "Nazwa katalogu konfiguracji Code CLI w katalogu konta tożsamości, w postaci <katalog konta>/<nazwa>. Katalog jest katalogiem konfiguracji sesji poza projektem i celem ścieżki ~/.danaco. Nazwą docelową jest `config`. Zmianę wartości należy wykonać dopiero po przeniesieniu katalogu z dowiązaniem zgodności, ponieważ konto z katalogiem pod inną nazwą nadal z niego korzysta.",
    effect:
      "Zmiana obowiązuje od następnej sesji i następnego wywołania danaco-accounts create, które zapisuje wiersz DANACO_ACCOUNT_CONFIG_DIR w plikach powłoki konta.",
    execution: "brak",
    allowed: ["memory", "config"],
  },
  {
    name: "DANACO_API_GATEWAY_ADDRESS",
    kind: "string",
    fallback: "127.0.0.1",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Adres nasłuchu bramy API. Dopuszczalny jest wyłącznie adres pętli zwrotnej 127.0.0.1 albo ::1. Zmienna jest jedynym źródłem adresu bramy: launcher, program uruchamiający agentów w tle i przełącznik obejścia wyznaczają na jej podstawie wartość DANACO_AUTH_API_URL w postaci http://<adres>:<port>.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Brak wartości uniemożliwia start bramy.",
    execution: "restart:danaco-api-gateway.service",
    allowed: ["127.0.0.1", "::1"],
  },
  {
    name: "DANACO_API_GATEWAY_ALLOWED_GROUP",
    kind: "string",
    fallback: "danaco-auth-users-access",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Grupa dostępu do bramy API o GID 1105. Brama przyjmuje wyłącznie procesy kont należących do tej grupy, a UID połączenia odczytuje z tablicy gniazd jądra. Konto spoza grupy otrzymuje odpowiedź 403. Członków grupy określa plik danaco-users-config/accounts.tsv.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Zmiany członkostwa grupy brama wykrywa samodzielnie w ciągu 30 sekund.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_BALANCE_INFLIGHT_WEIGHT",
    kind: "number",
    fallback: 0.01,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Waga jednego trwającego żądania w wyniku konta. Wartość 0,01 odpowiada jednemu punktowi procentowemu wykorzystania.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    range: [0, 1],
  },
  {
    name: "DANACO_API_GATEWAY_BALANCE_POLICY",
    kind: "string",
    fallback: "even-utilization",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Zasada wyboru konta modelu. Przy wartości even-utilization wynik konta jest równy największemu wykorzystaniu przedziałów limitu, to jest 5 godzin, 7 dni i innych odczytanych przedziałów przed odnowieniem, powiększonemu o iloczyn BALANCE_INFLIGHT_WEIGHT i liczby trwających żądań. Brama wybiera konto o najmniejszym wyniku.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    allowed: ["even-utilization"],
  },
  {
    name: "DANACO_API_GATEWAY_BODY_LIMIT_MB",
    kind: "number",
    fallback: 64,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Największy rozmiar treści żądania przyjmowanej przez bramę API w megabajtach.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Większa treść powoduje odpowiedź 413.",
    execution: "restart:danaco-api-gateway.service",
    range: [1, 1024],
  },
  {
    name: "DANACO_API_GATEWAY_CLIENT_CONCURRENT_REQUESTS",
    kind: "number",
    fallback: 1000,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Limit równoległych żądań klienta bramy API dla jednego UID i zakresu albo jednego poświadczenia. Żądania ponad limit oczekują w kolejce określonej zmiennymi CLIENT_QUEUE_MAX i CLIENT_QUEUE_TIMEOUT_SECONDS.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Pełna kolejka albo przekroczenie czasu oczekiwania powoduje odpowiedź 429 bramy.",
    execution: "restart:danaco-api-gateway.service",
    range: [1, 1000],
  },
  {
    name: "DANACO_API_GATEWAY_CLIENT_QUEUE_MAX",
    kind: "number",
    fallback: 1000,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Największa liczba żądań oczekujących w kolejce bramy API na zwolnienie limitu żądań równoległych.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    range: [0, 100000],
  },
  {
    name: "DANACO_API_GATEWAY_CLIENT_QUEUE_TIMEOUT_SECONDS",
    kind: "number",
    fallback: 30.0,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Najdłuższy czas oczekiwania żądania w kolejce bramy API w sekundach. Wartość 0 wyłącza kolejkę.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    range: [0, 600],
  },
  {
    name: "DANACO_API_GATEWAY_CLIENT_REQUESTS_PER_MINUTE",
    kind: "number",
    fallback: 60,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Limit liczby żądań klienta bramy API na minutę dla jednego UID i zakresu albo jednego poświadczenia. Limit chroni przed zapętloną sesją i nie służy do obsługi limitów dostawcy.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Po przekroczeniu limitu brama odpowiada kodem 429 z nagłówkiem Retry-After.",
    execution: "restart:danaco-api-gateway.service",
    range: [1, 100000],
  },
  {
    name: "DANACO_API_GATEWAY_CONFIG_DIR",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Katalog konfiguracji bramy API. Brak wartości oznacza katalog /<serwer>/danaco-services/danaco-api-gateway/config wyznaczony z nazwy serwera. Katalog zawiera plik assignments.json z zatwierdzonymi wyjątkami przypisania profilu do konta. Katalog ma konto i grupę root:danaco-api-gateway oraz prawa 0750, a pliki prawa 0640.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Zmiana wymaga także aktualizacji wierszy w pliku deploy/manifest.tsv.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_EGRESS_PROXY_URL",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Brama API",
    program: "danaco-code-cli",
    description:
      "Adres pośrednika HTTP CONNECT, przez który silnik wysyła żądania do dostawcy modeli. Brak wartości oznacza połączenie bezpośrednie z uwzględnieniem zmiennych HTTPS_PROXY i NO_PROXY środowiska.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_API_GATEWAY_EXCLUDING_STATUS_CODES",
    kind: "list",
    fallback: [401, 403, 429],
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Kody odpowiedzi dostawcy, po których brama API wyklucza konto modelu do odczytanego terminu odnowienia limitu i przechodzi do następnego konta.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_EXCLUSION_MAX_SECONDS",
    kind: "number",
    fallback: 3024000,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Górna granica czasu wykluczenia konta w sekundach według odczytanego terminu odnowienia. Granica chroni przed błędną datą odnowienia.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    range: [60, 5356800],
  },
  {
    name: "DANACO_API_GATEWAY_GATEWAY_CONCURRENT_REQUESTS",
    kind: "number",
    fallback: 4000,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Łączny limit równoległych żądań bramy API dla wszystkich kont systemowych. Żądania ponad limit oczekują w kolejce.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Wartość musi być zgodna z ustawieniami LimitNOFILE i MemoryMax jednostki.",
    execution: "restart:danaco-api-gateway.service",
    range: [1, 20000],
  },
  {
    name: "DANACO_API_GATEWAY_ISSUE_SELF_ENABLED",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Włącza gniazdo issue-self z prawami 0660 i grupą określoną zmienną ALLOWED_GROUP, które ustala UID procesu przez SO_PEERCRED. Gniazdo wydaje każdemu procesowi roli background osobne poświadczenie, którego ważność jest przedłużana przy użyciu. Włączenie wymaga potwierdzenia Danaco Official.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_ISSUE_SELF_TTL_SECONDS",
    kind: "number",
    fallback: 3600,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Okres ważności poświadczenia issue-self w sekundach. Użycie poświadczenia w drugiej połowie okresu ważności przedłuża go o tę samą wartość, najdłużej do czasu określonego zmienną SESSION_CREDENTIAL_TTL_HOURS od chwili wydania.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    range: [60, 604800],
  },
  {
    name: "DANACO_API_GATEWAY_LOG_DIR",
    kind: "string",
    fallback: "/var/log/danaco-api-gateway",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Katalog dzienników bramy API z prawami 0640. Plik requests.log rejestruje żądania z przypisaniem do sesji i zużyciem, a plik limits.log wykluczenia i powroty kont. Dzienniki nie zawierają tokenów ani treści żądań.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Inny katalog wymaga zmiany ustawienia LogsDirectory= jednostki i pliku logrotate.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_MAIN_SESSION_IDLE_SECONDS",
    kind: "number",
    fallback: 3600,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Liczba sekund bez żądania, po której sesja główna traci przydzielone konto.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    range: [60, 86400],
  },
  {
    name: "DANACO_API_GATEWAY_MAIN_SESSION_RESERVE_MAX_SHARE",
    kind: "number",
    fallback: 0.5,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Największy udział kont, które brama może przydzielić sesjom głównym, obliczany jako część całkowita iloczynu liczby kont i udziału. Pozostałe konta zawsze obsługują pracę w tle.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    range: [0, 1],
  },
  {
    name: "DANACO_API_GATEWAY_MAIN_SESSION_RESERVE_THRESHOLD",
    kind: "number",
    fallback: 0.8,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Próg wyniku kont nieprzydzielonych sesjom głównym, w zakresie od 0 do 1. Konto przydzielone sesji głównej obsługuje żądania background wyłącznie wtedy, gdy każde inne konto jest wykluczone albo ma wynik co najmniej równy progowi.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    range: [0, 1],
  },
  {
    name: "DANACO_API_GATEWAY_MODEL_ALIAS_CLIENT_PREFIX",
    kind: "string",
    fallback: "danaco-",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Przedrostek identyfikatorów modeli po stronie klienta używany przez aliasy.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_MODEL_ALIAS_ENABLED",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Włącza aliasy identyfikatorów modeli. Model klienta z przedrostkiem MODEL_ALIAS_CLIENT_PREFIX trafia do dostawcy z przedrostkiem MODEL_ALIAS_UPSTREAM_PREFIX, a pola model i id odpowiedzi wracają do klienta z przedrostkiem klienta. Funkcja jest domyślnie wyłączona, a jej włączenie wymaga zaliczonego testu system/init.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_MODEL_ALIAS_UPSTREAM_PREFIX",
    kind: "string",
    fallback: "claude-",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Przedrostek identyfikatorów modeli po stronie dostawcy używany przez aliasy.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_PORT",
    kind: "number",
    fallback: 18480,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Port nasłuchu bramy API zarejestrowany w pliku services/ports.tsv. Zmienna jest jedynym miejscem wartości portu bramy w konfiguracji, a klienci wyznaczają adres na podstawie zmiennych ADDRESS i PORT.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Brak wartości uniemożliwia start bramy.",
    execution: "restart:danaco-api-gateway.service",
    range: [1024, 65535],
  },
  {
    name: "DANACO_API_GATEWAY_PUBLISHED_FILES_GROUP",
    kind: "string",
    fallback: "danaco-agents-users-access",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Grupa plików publikowanych przez bramę API: timeout-accounts.json i sessions.json z prawami 0640. Pliki odczytują serwer danaco-agents-mcp i panel za pośrednictwem grupy danaco-agents-users-access o GID 1111. Tożsamość modelu nie należy do tej grupy.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Grupa musi występować w ustawieniu SupplementaryGroups= jednostki.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_REMOTE_ADDRESS",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Adres nasłuchu bramy API dla klientów zdalnych (instancje i serwery floty) z obowiązkowym certyfikatem klienta (mTLS). Dopuszczalny jest wyłącznie konkretny adres prywatny (adres kontenera, vRack albo tunelu danaco-vrack), nigdy 0.0.0.0, :: ani adres publiczny. Brak wartości wyłącza nasłuch zdalny: brama przyjmuje wtedy wyłącznie klientów lokalnych na adresie ADDRESS.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_REMOTE_CLIENT_CA_FILE",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Ścieżka bezwzględna urzędu certyfikacji (PEM), którym brama weryfikuje certyfikaty klientów zdalnych. Do czasu uruchomienia FreeIPA jest to tymczasowy urząd bramy, docelowo łańcuch CA FreeIPA (/etc/ipa/ca.crt). Brama dopuszcza wyłącznie klientów wpisanych do pliku remote-clients.json w katalogu konfiguracji.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_REMOTE_CRL_FILE",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Ścieżka bezwzględna listy unieważnień certyfikatów (CRL, PEM) wystawcy z CLIENT_CA_FILE albo pusta. Przy ustawionej liście brama odrzuca połączenia z unieważnionym certyfikatem, a także wszystkie połączenia, gdy lista wygasła, więc listę odnawia się przed terminem nextUpdate. Natychmiastowe odcięcie klienta bez restartu zapewnia wpis enabled równy false w remote-clients.json.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_REMOTE_PORT",
    kind: "number",
    fallback: null,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Port nasłuchu zdalnego bramy API (mTLS). Wymagany, gdy ustawiono REMOTE_ADDRESS; musi różnić się od PORT.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    range: [1024, 65535],
  },
  {
    name: "DANACO_API_GATEWAY_REMOTE_TLS_CERT_FILE",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Ścieżka bezwzględna certyfikatu serwera bramy (PEM, łańcuch) dla nasłuchu zdalnego. Certyfikat zawiera adresy, pod którymi klienci łączą się z bramą (SAN typu IP).",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_REMOTE_TLS_KEY_FILE",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Ścieżka bezwzględna klucza prywatnego serwera bramy (PEM) dla nasłuchu zdalnego. Plik czyta konto procesu bramy; prawa 0640, grupa konta bramy.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_REPLACE_STATUS_CODES",
    kind: "list",
    fallback: [401, 403],
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Kody odpowiedzi dostawcy, po których brama przenosi konto w stan replace. Stan nie ma terminu zakończenia, a konto wraca do użycia po udanym zapytaniu kontrolnym.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_REQUEST_HEADERS_REMOVED",
    kind: "list",
    fallback: ["x-service-name"],
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Nagłówki żądania usuwane przed przekazaniem do dostawcy w ramach normalizacji nagłówków.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_REQUEST_LOG_RETENTION_DAYS",
    kind: "number",
    fallback: 30,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Liczba dni przechowywania plików dziennika żądań requests.log po rotacji. Rotację dzienną określa plik /etc/logrotate.d/danaco-api-gateway.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Brama usuwa starsze pliki najwyżej raz na godzinę.",
    execution: "restart:danaco-api-gateway.service",
    range: [1, 3650],
  },
  {
    name: "DANACO_API_GATEWAY_REQUEST_USER_AGENT",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Stała wartość nagłówka User-Agent w żądaniach do dostawcy. Pusta wartość pozostawia nagłówek User-Agent klienta bez zmian. Wartość oczekuje na decyzję Danaco Official.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_RESPONSE_HEADERS_ALLOWED",
    kind: "list",
    fallback: ["content-type", "content-encoding", "cache-control", "date", "retry-after", "request-id", "x-request-id", "x-should-retry", "anthropic-ratelimit-unified-*"],
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Lista dozwolonych nagłówków odpowiedzi dostawcy przekazywanych klientowi. Wpis zakończony znakiem * oznacza przedrostek. Brama zawsze usuwa nagłówki organizacji dostawcy i nagłówki połączenia.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_ROTATION_ENABLED",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Brama API",
    program: "danaco-code-cli",
    description:
      "Włącza przechodzenie silnika na inne konto po odrzuceniu żądania z powodu konta (kody z DANACO_API_GATEWAY_EXCLUDING_STATUS_CODES). Po wyłączeniu żądanie idzie zawsze na aktywne konto grupy sesji, a odpowiedź odmowna trafia do klienta bez zmiany konta.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_API_GATEWAY_ROTATION_MAX_SECONDS",
    kind: "number",
    fallback: 120,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Najdłuższy czas wyboru konta dla jednego żądania w sekundach. Gdy wszystkie konta są wykluczone, brama oczekuje na najbliższy powrót konta wyłącznie przez ten czas. Po jego upływie odpowiada kodem 429 z nagłówkiem Retry-After wskazującym najbliższe odnowienie i nie wysyła zapytań do kont wykluczonych.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    range: [1, 3600],
  },
  {
    name: "DANACO_API_GATEWAY_RUNTIME_DIR",
    kind: "string",
    fallback: "/run/danaco-api-gateway",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Katalog uruchomieniowy bramy API. Zawiera gniazdo control z prawami 0600, gniazdo issue-self z prawami 0660, katalog clients/<jednostka> oraz pliki timeout-accounts.json i sessions.json z prawami 0640 i grupą określoną zmienną PUBLISHED_FILES_GROUP.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Inny katalog wymaga zmiany ustawienia RuntimeDirectory= jednostki.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_SESSION_CREDENTIAL_PREFIX",
    kind: "string",
    fallback: "",
    sensitive: true,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Przedrostek poświadczeń sesji wydawanych przez bramę API. Przedrostek zapewnia postać tokenu OAuth wymaganą przez Code CLI w wersji 2.1.301.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Brama przestaje przyjmować poświadczenia z innym przedrostkiem, dlatego wymagane jest wydanie nowych poświadczeń.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_SESSION_CREDENTIAL_TTL_HOURS",
    kind: "number",
    fallback: 168,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Najdłuższy okres ważności poświadczenia sesji w godzinach. Opcja --ttl-hours polecenia issue może ten okres wyłącznie skrócić.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API dla poświadczeń wydanych po tej chwili.",
    execution: "restart:danaco-api-gateway.service",
    range: [1, 8760],
  },
  {
    name: "DANACO_API_GATEWAY_SESSION_VIEW_RETENTION_HOURS",
    kind: "number",
    fallback: 24,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Liczba godzin bezczynności, po której sesja znika z pliku sessions.json służącego do podglądu pracy agentów.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    range: [1, 720],
  },
  {
    name: "DANACO_API_GATEWAY_STATE_DIR",
    kind: "string",
    fallback: "/var/lib/danaco-api-gateway",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Katalog stanu bramy API. Zawiera plik credentials.json z prawami 0600, w którym brama przechowuje skróty poświadczeń sesji, a nigdy ich wartości.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Inny katalog wymaga zmiany ustawienia StateDirectory= jednostki.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_STATIC_PLACEHOLDER_ACCEPTED",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Określa, czy brama API przyjmuje token zastępczy z przedrostkiem określonym zmienną DANACO_API_GATEWAY_STATIC_PLACEHOLDER_PREFIX zamiast poświadczenia sesji. Żądanie z takim tokenem otrzymuje profil <konto>/static-placeholder i korzysta ze wspólnego zbioru kont bramy. Wyłączenie jest przewidziane po wdrożeniu poświadczeń wydawanych każdemu procesowi, określonych zmienną DANACO_API_GATEWAY_ISSUE_SELF_ENABLED.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Przy wyłączonym przyjmowaniu żądanie bez poświadczenia sesji otrzymuje odpowiedź 401.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_STATIC_PLACEHOLDER_PREFIX",
    kind: "string",
    fallback: "",
    sensitive: true,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Przedrostek tokenu zastępczego, po którym brama API rozpoznaje żądania sesji bez poświadczenia sesji. Token sesji głównej wskazanej przez launcher ma postać `<przedrostek>main-<sesja>`, a token procesu w tle postać `<przedrostek>background-<sesja nadrzędna>`. Token o innej postaci otrzymuje rolę background.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Wartość musi być zgodna ze zmienną DANACO_SESSION_API_GATEWAY_PLACEHOLDER_TOKEN.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_STORE_ACCOUNTS_DIR",
    kind: "string",
    fallback: "/etc/danaco/secrets/api-gateway/accounts",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Katalog plików kont modelu account-N odczytywanych przez bramę API. Dostęp do katalogu ma wyłącznie konto bramy z prawami 0700, bez wpisów ACL i bez dostępu grupy.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Polecenie danaco-api-gateway check rozpoznaje stan przejściowy i stan docelowy.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_STORE_UPSTREAM_URL_FILE",
    kind: "string",
    fallback: "/etc/danaco/secrets/api-gateway/upstream-url",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Plik z adresem API dostawcy w postaci host[:port] albo http(s)://host[:port]. Dostęp do pliku ma wyłącznie konto bramy z prawami 0600.",
    effect:
      "Brama odczytuje plik przy każdym żądaniu. Zmiana ścieżki obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_STRIP_REQUEST_HEADER_PREFIXES",
    kind: "list",
    fallback: ["x-danaco-"],
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Przedrostki wewnętrznych nagłówków żądania. Brama odczytuje te nagłówki i usuwa je przed przekazaniem żądania do dostawcy. Lista musi zawierać przedrostek x-danaco-.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_TIMEOUT_ACCOUNTS_ENABLED",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Określa, czy brama API zbiera stan limitów kont na podstawie ruchu i wysyła zapytania kontrolne do kont bez aktualnej obserwacji. Przy wyłączonym zbieraniu brama nie tworzy pliku stanu kont.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_TIMEOUT_ACCOUNTS_MAX_AGE_SECONDS",
    kind: "number",
    fallback: 900,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Liczba sekund, po której obserwacja konta z ruchu albo z zapytania kontrolnego traci aktualność, a brama wysyła do konta nowe zapytanie kontrolne.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    range: [60, 86400],
  },
  {
    name: "DANACO_API_GATEWAY_TIMEOUT_ACCOUNTS_PROBE_INTERVAL_SECONDS",
    kind: "number",
    fallback: 300,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Odstęp w sekundach, z jakim brama API sprawdza, które konta wymagają zapytania kontrolnego. Pętla bramy wznawia działanie co najmniej co 60 sekund.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    range: [30, 86400],
  },
  {
    name: "DANACO_API_GATEWAY_TIMEOUT_ACCOUNTS_PROBE_MODEL",
    kind: "string",
    fallback: "claude-haiku-4-5",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Model używany w minimalnym zapytaniu kontrolnym z parametrem max_tokens 1, które odczytuje limity konta.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
  },
  {
    name: "DANACO_API_GATEWAY_TIMEOUT_ACCOUNTS_PROBE_TIMEOUT_SECONDS",
    kind: "number",
    fallback: 30,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Limit czasu jednego zapytania kontrolnego konta u dostawcy w sekundach.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    range: [5, 300],
  },
  {
    name: "DANACO_API_GATEWAY_TIMEOUT_ACCOUNTS_REPLACE_PROBE_SECONDS",
    kind: "number",
    fallback: 3600,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Odstęp w sekundach między zapytaniami kontrolnymi do konta w stanie replace po odpowiedzi 401 albo 403. Konto wraca do użycia po udanym zapytaniu kontrolnym, także bezpośrednio po zmianie pliku konta.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    range: [60, 604800],
  },
  {
    name: "DANACO_API_GATEWAY_UNKNOWN_RESET_INITIAL_SECONDS",
    kind: "number",
    fallback: 60,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Czas pierwszego wykluczenia konta w sekundach po odmowie bez odczytywalnego terminu odnowienia. Każde kolejne wykluczenie z rzędu trwa dwa razy dłużej, najwyżej do wartości UNKNOWN_RESET_MAX_SECONDS. Przyjęcie żądania przez konto zeruje licznik.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    range: [1, 86400],
  },
  {
    name: "DANACO_API_GATEWAY_UNKNOWN_RESET_MAX_SECONDS",
    kind: "number",
    fallback: 3600,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Najdłuższy czas wykluczenia konta w sekundach po odmowie bez odczytywalnego terminu odnowienia.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API.",
    execution: "restart:danaco-api-gateway.service",
    range: [1, 604800],
  },
  {
    name: "DANACO_API_GATEWAY_UPSTREAM_TIMEOUT_SECONDS",
    kind: "number",
    fallback: 600,
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Limit czasu oczekiwania bramy API na dane od dostawcy w sekundach, liczony dla każdego odczytu strumienia.",
    effect:
      "Zmiana obowiązuje po ponownym uruchomieniu bramy API. Przekroczenie limitu przed odpowiedzią powoduje odpowiedź 504.",
    execution: "restart:danaco-api-gateway.service",
    range: [10, 7200],
  },
  {
    name: "DANACO_APP_COPY_PASSES",
    kind: "number",
    fallback: 5,
    tab: "Code CLI / Wersje",
    program: "danaco-code-cli",
    description:
      "Liczba przeglądów katalogu ccd-cli wykonywanych przy przejęciu, które obejmują pliki zapisane w trakcie przejęcia.",
    effect:
      "Zmiana obowiązuje od następnego przejęcia kopii aplikacji.",
    execution: "brak",
    range: [1, 50],
  },
  {
    name: "DANACO_APP_COPY_SETTLE_SECONDS",
    kind: "number",
    fallback: 20,
    tab: "Code CLI / Wersje",
    program: "danaco-code-cli",
    description:
      "Liczba sekund, przez które plik zapisywany przez aplikację desktop musi pozostać niezmieniony, zanim skrypt go przejmie.",
    effect:
      "Zmiana obowiązuje od następnego przejęcia kopii aplikacji.",
    execution: "brak",
    range: [1, 600],
  },
  {
    name: "DANACO_APP_COPY_TAKEOVER_ENABLED",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Wersje",
    program: "danaco-code-cli-admin apply-variables (danaco-code-cli-takeover@<konto>.path)",
    description:
      "Włącza przejmowanie egzemplarzy Code CLI zapisywanych przez aplikację desktop w katalogu ~/.danaco/remote/ccd-cli kont. Przejęcie obejmuje kontrolę sumy, przeniesienie pliku do katalogu wersji i zastąpienie go dowiązaniem do launchera sesji.",
    effect:
      "Zmiana obowiązuje bezpośrednio po zapisie. Polecenie apply-variables włącza albo wyłącza instancje danaco-code-cli-takeover@<konto>.path kont tego serwera poleceniem enable albo disable z opcją --now. Przy wyłączonym przejmowaniu pliki zapisane przez aplikację pozostają w katalogu ccd-cli bez zmian.",
    execution: "apply",
  },
  {
    name: "DANACO_APP_COPY_WAIT_SECONDS",
    kind: "number",
    fallback: 600,
    tab: "Code CLI / Wersje",
    program: "danaco-code-cli",
    description:
      "Najdłuższy czas oczekiwania na zakończenie zapisu pliku przez aplikację desktop.",
    effect:
      "Zmiana obowiązuje od następnego przejęcia kopii aplikacji.",
    execution: "brak",
    range: [10, 7200],
  },
  {
    name: "DANACO_AUTH_ACCOUNTS_DIR",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Katalog rejestru wielu kont użytkownika. Zawiera plik stanu accounts.json z opisami kont i aktywnym kontem każdej grupy sesji, poświadczenia każdego konta w podkatalogu <nazwa>/credentials.json, licznik zużycia usage-ledger.json oraz dzienniki w podkatalogu logs. Brak wartości oznacza katalog .danaco/accounts w katalogu domowym.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Konta zapisane w poprzednim katalogu nie są przenoszone.",
    execution: "brak",
  },
  {
    name: "DANACO_AUTH_API_KEY",
    kind: "string",
    fallback: "",
    sensitive: true,
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Klucz API wysyłany w nagłówku x-api-key. Klucz ma pierwszeństwo przed wszystkimi innymi źródłami uwierzytelnienia ze środowiska, z wyjątkiem polecenia apiKeyHelper z ustawień. Wartość nie jest zapisywana w repozytorium ani w dziennikach.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_AUTH_API_URL",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Adres bazowy API, do którego silnik wysyła żądania z kluczem albo tokenem. Brak wartości oznacza adres bramy z konfiguracji silnika. Adres jest jednym z dwóch dopuszczalnych sposobów połączenia: klucz API albo adres z tokenem.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_AUTH_CREDENTIALS_PATH",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Ścieżka pliku magazynu poświadczeń OAuth. Brak wartości oznacza plik credentials.json w katalogu wskazanym przez DANACO_ACCOUNT_CONFIG_DIR, a gdy i jego brak, w katalogu .danaco w katalogu domowym. Plik ma prawa 0600 i jest zapisywany przez podmianę pliku tymczasowego.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_AUTH_REDACT_LOGS",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Włącza zastępowanie tokenów, kluczy i nagłówków uwierzytelnienia znacznikiem zamaskowania we wpisach dzienników silnika. Wyłączenie jest przeznaczone wyłącznie do diagnostyki w środowisku testowym, ponieważ token nigdy nie powinien trafić do dziennika.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_AUTH_REFRESH_MARGIN_SECONDS",
    kind: "number",
    fallback: 300,
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Margines w sekundach przed wygaśnięciem tokenu OAuth, od którego silnik odświeża token przed wysłaniem żądania. Większy margines zmniejsza ryzyko odrzucenia żądania wygasłym tokenem kosztem częstszego odświeżania.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_AUTH_TOKEN",
    kind: "string",
    fallback: "",
    sensitive: true,
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Token wysyłany w nagłówku Authorization w postaci Bearer. Token ze środowiska nie jest odświeżany, dlatego po jego wygaśnięciu sesja wymaga nowej wartości. Zmienna jest sprawdzana po kluczu API, a przed tokenem z deskryptora pliku i magazynem OAuth.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_AUTH_TOKEN_FD",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Numer deskryptora pliku, z którego silnik odczytuje token przy starcie. Deskryptor pozwala przekazać token bez umieszczania go w środowisku procesu. Wartość musi być nieujemną liczbą całkowitą.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość, która nie jest nieujemną liczbą całkowitą, kończy start błędem AUTH_TOKEN_FD_INVALID.",
    execution: "brak",
  },
  {
    name: "DANACO_AUTO_RENDER",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli-admin render --auto (jednostka danaco-code-cli-render.service)",
    description:
      "Włącza render po zmianie konfiguracji. Po każdej zmianie w repozytorium danaco-config polecenie `render --auto` renderuje te profile serwera, których plik uruchomienia różni się od źródeł, oraz odnawia kopie launchera w katalogu bin/ katalogu wersji, gdy zmieniły się ich źródła.",
    effect:
      "Zmiana obowiązuje od następnej zmiany gałęzi danaco-config wykrytej przez jednostkę danaco-code-cli-render.path. Profil, którego render się nie powiedzie, zachowuje poprzedni plik uruchomienia.",
    execution: "apply",
  },
  {
    name: "DANACO_AUTO_UPDATE_ENABLED",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Wersje",
    program: "danaco-code-cli-admin apply-variables (danaco-code-cli-auto-update.timer)",
    description:
      "Włącza automatyczną aktualizację Code CLI: codzienne pobranie najnowszej wersji, test na etapie staging i przypisanie do etapu production po zaliczonym teście.",
    effect:
      "Zmiana obowiązuje bezpośrednio po zapisie. Polecenie apply-variables na każdym serwerze włącza albo wyłącza timer danaco-code-cli-auto-update.timer poleceniem enable albo disable z opcją --now. Wyłączona automatyczna aktualizacja niczego nie pobiera ani nie testuje, a polecenia download, pin i rollback działają bez zmian.",
    execution: "apply",
  },
  {
    name: "DANACO_AUTO_UPDATE_SCHEDULE",
    kind: "string",
    fallback: "*-*-* 03:30:00 UTC",
    tab: "Code CLI / Wersje",
    program: "danaco-code-cli-admin apply-variables (danaco-code-cli-auto-update.timer)",
    description:
      "Harmonogram automatycznej aktualizacji w postaci wyrażenia kalendarza systemd, na przykład *-*-* 03:30:00 UTC. Timer dodaje losowe opóźnienie do 20 minut.",
    effect:
      "Zmiana obowiązuje bezpośrednio po zapisie. Polecenie apply-variables zapisuje plik uzupełniający timera z ustawieniem OnCalendar= albo usuwa go przy wartości domyślnej, a następnie przeładowuje systemd. Wartość sprawdza polecenie systemd-analyze calendar: panel przed zapisem, a apply-variables przed użyciem.",
    execution: "apply",
    validation: "systemd-analyze calendar",
  },
  {
    name: "DANACO_CANDIDATE_REPORT_INTERVAL_SECONDS",
    kind: "number",
    fallback: 1800,
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli-launcher",
    description:
      "Najmniejszy odstęp czasu między zgłoszeniami tej samej wersji kandydującej żądanej przez aplikację desktop.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
    range: [60, 86400],
  },
  {
    name: "DANACO_CODE_DEFECTS_ALLOW_LABELS",
    kind: "list",
    fallback: ["T0", "T1", "T2", "BM25", "S256", "UTF-8", "UTF-16", "UTF-32", "SHA-1", "SHA-224", "SHA-256", "SHA-384", "SHA-512", "AES-128", "AES-192", "AES-256"],
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Lista oznaczeń, które kontrola uznaje za dozwolone w tekście, mimo że ich postać wygląda na wymyśloną etykietę. Domyślnie są to nazwy standardów technicznych oraz warstwy pamięci podręcznej. Porównanie nie rozróżnia wielkości liter.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Oznaczenie spoza listy jest zgłaszane jako wada zgodnie z pozostałymi regułami.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_CLI_OUTPUT_FILES",
    kind: "list",
    fallback: ["cli.ts"],
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Lista nazw plików, którym wolno zapisywać na standardowe wyjście terminala. Dla pozostałych plików kontrola zgłasza wywołania służące do wypisywania komunikatów diagnostycznych. Porównywana jest sama nazwa pliku, bez katalogu.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Plik spoza listy podlega kontroli wywołań diagnostycznych.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_COMMENT_LIMIT",
    kind: "number",
    fallback: 350,
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków komentarza blokowego oraz pojedynczego wiersza komentarza liniowego. Komentarz dłuższy jest zgłaszany jako wada. Dokumentacja języka Python (docstring) nie podlega temu limitowi.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_COMMENT_SHARE_EXISTING",
    kind: "string",
    fallback: "strict",
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Sposób oceny udziału komentarzy przy edycji istniejącego pliku. Wartość `no-increase` przepuszcza edycję, która nie zwiększa udziału komentarzy względem treści sprzed zmiany. Każda inna wartość, w tym domyślna `strict`, stosuje limit z DANACO_CODE_DEFECTS_COMMENT_SHARE_MAX także do plików istniejących.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_COMMENT_SHARE_MAX",
    kind: "number",
    fallback: 0.2,
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Największy dopuszczalny udział komentarzy w liczbie znaków pliku, wyrażony ułamkiem od 0 do 1. Wartość domyślna 0,2 odpowiada dwudziestu procentom. Plik o większym udziale komentarzy jest zgłaszany jako wada, o ile spełnia warunek długości z DANACO_CODE_DEFECTS_COMMENT_SHARE_MIN_CHARS.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_COMMENT_SHARE_MIN_CHARS",
    kind: "number",
    fallback: 600,
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Najmniejsza długość pliku w znakach, od której kontrola liczy udział komentarzy. Krótsze pliki nie podlegają regule udziału komentarzy, określonej przez DANACO_CODE_DEFECTS_COMMENT_SHARE_MAX.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_COMMIT_TOOLS",
    kind: "list",
    fallback: ["mcp__Danaco__GitCommit"],
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Lista nazw narzędzi tworzących commit, w których pole `message` podlega kontroli wad. Wywołanie narzędzia spoza listy nie ma sprawdzanego komunikatu.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_DISABLED_RULES",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Lista nazw reguł wyłączonych z kontroli. Trafienia reguł z tej listy są pomijane, a pozostałe reguły działają bez zmian. Pusta lista oznacza, że wszystkie reguły są włączone.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Nazwa, której żadna reguła nie nosi, nie ma żadnego skutku.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_EXEMPT_PATHS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Lista przedrostków bezwzględnych ścieżek plików wyłączonych z kontroli treści. Plik, którego ścieżka zaczyna się od któregokolwiek niepustego przedrostka, nie jest sprawdzany. Pusta lista oznacza, że kontrola obejmuje wszystkie pliki rozpoznawanych rodzajów.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Pusty element listy jest pomijany.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_GENERIC_NAMES",
    kind: "list",
    fallback: ["foo", "bar", "baz", "stuff", "things", "doStuff", "myFunc", "handleIt"],
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Lista nazw ogólnych, których kontrola nie dopuszcza w deklaracjach. Dopasowanie jest dokładne, z uwzględnieniem wielkości liter. Zgłoszenie takiej nazwy powoduje odrzucenie zapisu w trybie `enforce`.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Nazwa spoza listy nie jest zgłaszana przez tę regułę.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_IDENTIFIER_NOUNS",
    kind: "list",
    fallback: ["step", "phase", "stage", "part", "task", "item", "variant", "krok", "etap", "faza", "zadanie", "wariant"],
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Lista rzeczowników, po których liczba w nazwie identyfikatora albo pliku jest wadą, na przykład `step2` albo `phase3`. Reguła obejmuje liczby jedno-, dwu- i trzycyfrowe. Rzeczownik jest porównywany w formie zapisanej na liście.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Rzeczownik spoza listy nie powoduje zgłoszenia.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_IMAGE_WORDS",
    kind: "list",
    fallback: ["odbicie", "most", "koperta", "lustro", "przepływ pionowy", "zabicie", "nasłuch", "worker", "teammate", "uchwyt kolegi", "start powłoki"],
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Lista słów i wyrażeń obrazowych oraz hybryd językowych, których kontrola nie dopuszcza w komentarzach. Wyrażenia podaje się w formie podstawowej. Wystąpienie którejkolwiek odmiany wyrażenia jest zgłaszane jako wada.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_LABEL_NOUNS",
    kind: "list",
    fallback: ["decyzja", "decyzji", "decyzję", "krok", "kroku", "kroków", "etap", "etapu", "etapie", "faza", "fazy", "fazie", "punkt", "punktu", "pkt", "zadanie", "zadania", "wymaganie", "wymagania", "ustalenie", "ustalenia", "wątek", "wątku", "sprawa", "sprawy", "uwaga", "uwagi", "reguła", "reguły", "zasada", "zasady", "step", "phase", "stage", "part", "task", "item", "decision", "rule", "point", "issue", "finding", "requirement"],
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Lista rzeczowników, po których numer albo oznaczenie tworzy wymyśloną etykietę, na przykład „krok 3” albo „phase B”. Kontrola zgłasza takie zestawienia w komentarzach i tekstach. Lista zawiera formy polskie i angielskie.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Rzeczownik spoza listy nie powoduje zgłoszenia.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_LINE_LIMIT",
    kind: "number",
    fallback: 100,
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Największa długość wiersza komentarza w znakach. Limit obowiązuje wyłącznie w plikach z repozytoriów wymienionych w DANACO_CODE_DEFECTS_STANDARD_REPOS. Wiersz dłuższy jest zgłaszany jako wada.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_MAX_REPORTED",
    kind: "number",
    fallback: 10,
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Największa liczba wykrytych wad wymienianych w komunikacie odmowy. Pozostałe wady są w komunikacie jedynie zliczane. Zmienna nie wpływa na to, czy zapis zostanie odrzucony.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_MODE",
    kind: "string",
    fallback: "enforce",
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Tryb pracy kontroli wad w treści zapisywanych plików i komunikatów commitu. Wartość `off` wyłącza kontrolę. Wartość `observe` wykrywa wady, ale nie odrzuca zapisu. Każda inna wartość, w tym domyślna `enforce`, powoduje odrzucenie zapisu, w którym wykryto wadę o wadze odmowy.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość spoza trzech wymienionych jest traktowana jak `enforce`.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_NUMBERED_LIST_MIN",
    kind: "number",
    fallback: 2,
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Najmniejsza liczba kolejnych pozycji, od której lista numerowana w komentarzu jest zgłaszana jako wada. Domyślna wartość 2 oznacza, że wada występuje już przy dwóch kolejnych pozycjach.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_OBSERVATIONS_FILE",
    kind: "string",
    fallback: "code-defects-observations.jsonl",
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Nazwa pliku dziennika obserwacji w katalogu stanu hooków, zgodnie z opisem przy definicji zmiennej. W bieżącym kodzie żaden moduł nie odczytuje tej wartości, więc zmiana nie wpływa na działanie kontroli.",
    effect:
      "Zmiana nie ma obecnie skutku w działaniu kodu.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_SHELL_TOOLS",
    kind: "list",
    fallback: ["Bash", "mcp__Danaco__Bash"],
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Lista nazw narzędzi powłoki, w których kontroli podlegają polecenia `git commit` oraz zapisy plików dokumentem wbudowanym (heredoc). Wywołanie narzędzia spoza listy nie jest sprawdzane.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_STANDARD_REPOS",
    kind: "list",
    fallback: ["/danaco-nexus/danaco-projects/danaco-code/"],
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Lista przedrostków ścieżek repozytoriów objętych standardem Danaco Code. W plikach z takich ścieżek kontrola zgłasza dodatkowo komentarz umieszczony w logice kodu oraz wiersz komentarza dłuższy niż wartość DANACO_CODE_DEFECTS_LINE_LIMIT.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Plik spoza wymienionych przedrostków nie podlega tym dwóm regułom.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_TELEGRAPHIC_DENY_WORDS",
    kind: "number",
    fallback: 2,
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Największa liczba słów komentarza dokumentującego deklarację, przy której zapis jest odrzucany jako komentarz telegraficzny. Liczone są ciągi liter. Komentarz o liczbie słów nie większej niż ta wartość otrzymuje wagę odmowy.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość powinna być nie większa niż DANACO_CODE_DEFECTS_TELEGRAPHIC_WARN_WORDS, ponieważ próg odmowy jest sprawdzany przed progiem ostrzeżenia.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_TELEGRAPHIC_WARN_WORDS",
    kind: "number",
    fallback: 4,
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Największa liczba słów komentarza dokumentującego deklarację, przy której kontrola wydaje ostrzeżenie o komentarzu telegraficznym. Komentarz o liczbie słów większej niż DANACO_CODE_DEFECTS_TELEGRAPHIC_DENY_WORDS i nie większej niż ta wartość otrzymuje wagę ostrzeżenia, która nie powoduje odrzucenia zapisu.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_VERBLESS_MIN_WORDS",
    kind: "number",
    fallback: 3,
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Najmniejsza liczba słów zdania w komentarzu, od której brak orzeczenia jest wadą. Zdania krótsze ocenia reguła komentarza telegraficznego, określona przez DANACO_CODE_DEFECTS_TELEGRAPHIC_DENY_WORDS i DANACO_CODE_DEFECTS_TELEGRAPHIC_WARN_WORDS.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_VERB_WORDS",
    kind: "list",
    fallback: ["jest", "są", "był", "była", "było", "byli", "były", "będzie", "będą", "ma", "mają", "może", "mogą", "trzeba", "należy", "można", "wolno", "warto", "to"],
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Lista form osobowych czasowników zapisanych w słowniku bez odmiany oraz łącznika „to”. Słowa z listy są liczone jako orzeczenie zdania przy ocenie, czy komentarz zawiera zdanie z orzeczeniem. Porównanie nie rozróżnia wielkości liter.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Słowo spoza listy jest oceniane na podstawie słownika morfologicznego.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_DEFECTS_WRITE_TOOLS",
    kind: "list",
    fallback: ["Write", "Edit", "MultiEdit", "mcp__Danaco__Write", "mcp__Danaco__Edit", "mcp__danaco-files-mcp__danaco_write", "mcp__danaco-files-mcp__danaco_edit"],
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Lista nazw narzędzi zapisu plików, których treść podlega kontroli wad. Wywołanie narzędzia spoza listy nie jest sprawdzane pod kątem treści zapisywanego pliku.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_SESSIONS_CONFIG_ACCOUNTS",
    kind: "string",
    fallback: "danaco-diagnostic-agent",
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli-launcher",
    description:
      "Lista kont rozdzielonych przecinkami, których sesje mają dostęp do zapisu w repozytorium danaco-config. Sesje pozostałych kont mają dostęp wyłącznie do odczytu, a konfigurację kont, konfigurację systemową i historię git chronią prawa katalogów.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Konto wymaga także wpisu ACL dla katalogu /<serwer>/danaco-config w pliku tmpfiles.d/danaco-config.conf.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_SESSIONS_ENV_FILE_MAX_BYTES",
    kind: "number",
    fallback: 1048576,
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli-launcher",
    description:
      "Największy dopuszczalny rozmiar pliku środowiska sesji w bajtach.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
    range: [4096, 67108864],
  },
  {
    name: "DANACO_CODE_SESSIONS_UNLOCK_VALIDITY_DAYS",
    kind: "number",
    fallback: 7,
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli-launcher",
    description:
      "Liczba dni ważności odblokowania poleceniem /haslo, które przechodzi do wznowionej sesji.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
    range: [1, 90],
  },
  {
    name: "DANACO_DOWNLOAD_TIMEOUT_SECONDS",
    kind: "number",
    fallback: 120,
    tab: null,
    program: "danaco-code-cli",
    description:
      "Limit czasu pobierania pliku Code CLI z serwera wydań.",
    effect:
      "Zmiana obowiązuje od następnego pobrania. Zbyt mała wartość przerywa pobieranie przy wolnym połączeniu.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_AUTO_COMPACT_TOKENS",
    kind: "number",
    fallback: 750000,
    tab: "Code CLI / Silnik",
    program: "danaco-code-cli",
    description:
      "Próg zajętości kontekstu w tokenach, po którego osiągnięciu silnik automatycznie kompaktuje historię rozmowy. Zajętość jest sumą tokenów wejścia, tokenów z pamięci podręcznej i tokenów wyjścia ostatniej odpowiedzi modelu. Kompaktacja zastępuje historię jednym streszczeniem utworzonym przez model. Wartość zero albo ujemna wyłącza kompaktację automatyczną.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną albo pusta jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_COMPACT_MAX_TOKENS",
    kind: "number",
    fallback: 16000,
    tab: "Code CLI / Silnik",
    program: "danaco-code-cli",
    description:
      "Największa liczba tokenów wyjściowych streszczenia tworzonego podczas kompaktacji historii. Wartość jest przekazywana do interfejsu API w polu max_tokens żądania kompaktacji i nie wpływa na zwykłe tury rozmowy.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną albo pusta jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_COMPACT_PROMPT",
    kind: "string",
    fallback: "Summarize the conversation so far for continuing the work in a fresh context. Keep the operator's goals and instructions, decisions made, files read or changed with their paths, commands run and their results, open problems and the exact next step. Write it as plain prose and lists, without inventing anything.",
    tab: "Code CLI / Silnik",
    program: "danaco-code-cli",
    description:
      "Treść polecenia, które silnik dołącza jako ostatnią wiadomość operatora do żądania kompaktacji historii. Odpowiedź modelu staje się jedyną wiadomością nowej historii rozmowy. Pusta wartość oznacza użycie wartości domyślnej.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_MAX_TOKENS",
    kind: "number",
    fallback: 8192,
    tab: "Code CLI / Silnik",
    program: "danaco-code-cli",
    description:
      "Największa liczba tokenów wyjściowych, którą model może wytworzyć w jednej odpowiedzi na żądanie pętli rozmowy. Wartość jest przekazywana do interfejsu API w polu max_tokens każdego żądania tury.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną albo pusta jest zastępowana wartością domyślną; wartość niedopuszczalna dla modelu powoduje błąd odpowiedzi interfejsu API.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_MAX_TURNS",
    kind: "number",
    fallback: 50,
    tab: "Code CLI / Silnik",
    program: "danaco-code-cli",
    description:
      "Największa liczba tur, czyli żądań do modelu, którą silnik wykonuje w odpowiedzi na jedną wiadomość operatora. Po wyczerpaniu limitu pętla kończy się z powodem osiągnięcia maksymalnej liczby tur. Wartość zero albo ujemna powoduje zakończenie przed pierwszym żądaniem. Limit z argumentu wywołania usługi ma pierwszeństwo przed tą zmienną.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną albo pusta jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_MODEL",
    kind: "string",
    fallback: "claude-haiku-4-5",
    tab: "Code CLI / Silnik",
    program: "danaco-code-cli",
    description:
      "Nazwa modelu po stronie dostawcy, której silnik używa w nowej sesji, gdy nie wskazano modelu argumentem --model ani modelu zapisanego w historii wznawianej sesji. Pusta wartość oznacza użycie wartości domyślnej.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Silnik nie sprawdza poprawności nazwy, a nazwa nieznana dostawcy powoduje błąd odpowiedzi interfejsu API przy pierwszym żądaniu.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_SESSIONS_ROOT",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli",
    description:
      "Katalog nadrzędny katalogów sesji. Silnik tworzy w nim podkatalog o nazwie równej identyfikatorowi sesji, a przy wznawianiu sesji szuka w nim podkatalogu wznawianej sesji. Zmienna nie ma wartości domyślnej; gdy jest pusta, używany jest katalog .danaco/sessions w katalogu domowym użytkownika.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Sesje zapisane w poprzednim katalogu nie są przenoszone i nie można ich wznowić po zmianie katalogu.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_SESSION_DIR",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli",
    description:
      "Katalog, w którym silnik zapisuje dane nowej sesji, w tym historię rozmowy. Silnik tworzy go wraz z katalogami nadrzędnymi z prawami 0700. Zmienna nie ma wartości domyślnej; gdy jest pusta, katalog sesji powstaje w katalogu określonym zmienną DANACO_ENGINE_SESSIONS_ROOT pod nazwą będącą identyfikatorem sesji. Przy wznawianiu sesji zmienna jest pomijana, a katalog wynika z identyfikatora wznawianej sesji. Katalog wskazany przez hooki sesji (zmienna DANACO_SESSION) zastępuje katalog sesji po przyjęciu pierwszej wiadomości.",
    effect:
      "Zmiana obowiązuje od następnej nowej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_SYSTEM_PROMPT",
    kind: "string",
    fallback: "You are Danaco Agent, the coding agent of Danaco Code. Use the available tools to inspect and change files and run commands. Answer concisely and report what you did.",
    tab: "Code CLI / Silnik",
    program: "danaco-code-cli",
    description:
      "Treść bazowego polecenia systemowego wysyłanego do modelu w każdym żądaniu. Silnik dołącza do niej po pustym wierszu katalog roboczy i nazwę platformy. To samo polecenie jest używane w żądaniu kompaktacji historii. Pusta wartość oznacza użycie wartości domyślnej.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_TOOL_RESULT_MAX_CHARS",
    kind: "number",
    fallback: 100000,
    tab: "Code CLI / Silnik",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków wyniku narzędzia, która wraca do modelu. Dłuższy wynik, także komunikat o błędzie narzędzia, jest obcinany do tej liczby znaków i uzupełniany wierszem z liczbą pominiętych znaków. Wartość zero powoduje pozostawienie wyłącznie tego wiersza.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną albo pusta jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_TRANSCRIPT_FILE",
    kind: "string",
    fallback: "history.json",
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli",
    description:
      "Nazwa pliku w katalogu sesji, w którym silnik zapisuje historię rozmowy. Plik jest zastępowany w całości po każdej wiadomości operatora, ma prawa 0600 i służy do wznowienia sesji. Pusta wartość oznacza użycie wartości domyślnej.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wznowienie sesji z plikiem o innej nazwie niż zapisana kończy się błędem ERR_ENGINE_RESUME, ponieważ silnik nie odnajduje historii.",
    execution: "brak",
  },
  {
    name: "DANACO_HISTORY_LIMIT",
    kind: "number",
    fallback: 200,
    tab: "Code CLI / Wersje",
    program: "danaco-code-cli",
    description:
      "Największa liczba wpisów historii przypisań wersji w pliku `pins.json`.",
    effect:
      "Zmiana obowiązuje od następnego zapisu pliku `pins.json`.",
    execution: "brak",
    range: [10, 10000],
  },
  {
    name: "DANACO_MODELS_FABLE",
    kind: "string",
    fallback: "claude-fable-5-2",
    tab: "Code CLI / Modele",
    program: "danaco-code-cli",
    description:
      "Nazwa modelu po stronie dostawcy przypisana w katalogu modeli do kodu f1 i etykiety Fable. Interfejs i dziennik posługują się kodem, a pełna nazwa trafia wyłącznie do żądania interfejsu API. Pusta wartość oznacza użycie wartości domyślnej.",
    effect:
      "Katalog modeli jest składany z środowiska przy każdym wywołaniu, więc zmiana obowiązuje od następnego wywołania funkcji katalogu. W obecnym kodzie żaden moduł poza definicją katalogu nie wywołuje tych funkcji.",
    execution: "brak",
  },
  {
    name: "DANACO_MODELS_HAIKU",
    kind: "string",
    fallback: "claude-haiku-4-5",
    tab: "Code CLI / Modele",
    program: "danaco-code-cli",
    description:
      "Nazwa modelu po stronie dostawcy przypisana w katalogu modeli do kodu h1 i etykiety Haiku. Interfejs i dziennik posługują się kodem, a pełna nazwa trafia wyłącznie do żądania interfejsu API. Pusta wartość oznacza użycie wartości domyślnej.",
    effect:
      "Katalog modeli jest składany z środowiska przy każdym wywołaniu, więc zmiana obowiązuje od następnego wywołania funkcji katalogu. W obecnym kodzie żaden moduł poza definicją katalogu nie wywołuje tych funkcji.",
    execution: "brak",
  },
  {
    name: "DANACO_MODELS_OPUS",
    kind: "string",
    fallback: "claude-opus-4-8",
    tab: "Code CLI / Modele",
    program: "danaco-code-cli",
    description:
      "Nazwa modelu po stronie dostawcy przypisana w katalogu modeli do kodu o1 i etykiety Opus. Interfejs i dziennik posługują się kodem, a pełna nazwa trafia wyłącznie do żądania interfejsu API. Pusta wartość oznacza użycie wartości domyślnej.",
    effect:
      "Katalog modeli jest składany z środowiska przy każdym wywołaniu, więc zmiana obowiązuje od następnego wywołania funkcji katalogu. W obecnym kodzie żaden moduł poza definicją katalogu nie wywołuje tych funkcji.",
    execution: "brak",
  },
  {
    name: "DANACO_MODELS_SONNET",
    kind: "string",
    fallback: "claude-sonnet-4-5",
    tab: "Code CLI / Modele",
    program: "danaco-code-cli",
    description:
      "Nazwa modelu po stronie dostawcy przypisana w katalogu modeli do kodu s1 i etykiety Sonnet. Interfejs i dziennik posługują się kodem, a pełna nazwa trafia wyłącznie do żądania interfejsu API. Pusta wartość oznacza użycie wartości domyślnej.",
    effect:
      "Katalog modeli jest składany z środowiska przy każdym wywołaniu, więc zmiana obowiązuje od następnego wywołania funkcji katalogu. W obecnym kodzie żaden moduł poza definicją katalogu nie wywołuje tych funkcji.",
    execution: "brak",
  },
  {
    name: "DANACO_NEXUS_DOCTOR_TIMEOUT_SECONDS",
    kind: "number",
    fallback: 1800,
    tab: null,
    program: "danaco-code-cli",
    description:
      "Limit czasu kontroli stanu Nexusa poleceniem nexus.cli doctor podczas testu wersji.",
    effect:
      "Zmiana obowiązuje od następnego testu wersji na serwerze danaco-nexus.",
    execution: "brak",
  },
  {
    name: "DANACO_OAUTH_ALLOWED_HOSTS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Lista adresów bazowych serwera logowania dopuszczonych w DANACO_OAUTH_BASE_URL, rozdzielonych przecinkami. Pusta lista oznacza brak ograniczenia. Lista chroni przed skierowaniem logowania na nieznany serwer przez zmianę zmiennej środowiska.",
    effect:
      "Zmiana obowiązuje od następnego logowania i odświeżenia tokenu.",
    execution: "brak",
  },
  {
    name: "DANACO_OAUTH_AUTHORIZE_URL",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Adres strony autoryzacji OAuth otwieranej w przeglądarce. Wartość zastępuje adres wyprowadzony z DANACO_OAUTH_BASE_URL; pusta wartość oznacza adres wyprowadzony.",
    effect:
      "Zmiana obowiązuje od następnego logowania.",
    execution: "brak",
  },
  {
    name: "DANACO_OAUTH_BASE_URL",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Adres bazowy serwera logowania OAuth, z którego silnik wyprowadza adresy autoryzacji, wymiany tokenów, unieważnienia i przekierowania ręcznego. Brak wartości oznacza adres bramy. Gdy DANACO_OAUTH_ALLOWED_HOSTS nie jest pusta, adres musi się na niej znajdować.",
    effect:
      "Zmiana obowiązuje od następnego logowania i odświeżenia tokenu. Adres spoza listy dozwolonej kończy odczyt błędem OAUTH_BASE_URL_NOT_APPROVED.",
    execution: "brak",
  },
  {
    name: "DANACO_OAUTH_CLIENT_ID",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Identyfikator klienta OAuth. Bez identyfikatora silnik nie korzysta z magazynu OAuth, a logowanie kolejnych kont w kliencie zwraca błąd ACCOUNT_LOGIN_UNAVAILABLE. Jawny identyfikator wyłącza zakresy domyślne, więc zakresy trzeba wtedy podać w DANACO_OAUTH_SCOPES.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_OAUTH_REDIRECT_URL",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Adres przekierowania ręcznego, na którym serwer logowania pokazuje kod w postaci kod#stan do wklejenia w kliencie. Wartość zastępuje adres wyprowadzony z DANACO_OAUTH_BASE_URL.",
    effect:
      "Zmiana obowiązuje od następnego logowania.",
    execution: "brak",
  },
  {
    name: "DANACO_OAUTH_REVOKE_TIMEOUT_SECONDS",
    kind: "number",
    fallback: 5,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Limit czasu w sekundach żądania unieważnienia tokenu przy wylogowaniu.",
    effect:
      "Zmiana obowiązuje od następnego wylogowania.",
    execution: "brak",
  },
  {
    name: "DANACO_OAUTH_REVOKE_URL",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Adres unieważnienia tokenu przy wylogowaniu. Wartość zastępuje adres wyprowadzony z adresu wymiany tokenów albo z DANACO_OAUTH_BASE_URL.",
    effect:
      "Zmiana obowiązuje od następnego wylogowania.",
    execution: "brak",
  },
  {
    name: "DANACO_OAUTH_SCOPES",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Zakresy uprawnień OAuth żądane przy logowaniu i odświeżaniu, rozdzielone przecinkami; w żądaniu są łączone spacją.",
    effect:
      "Zmiana obowiązuje od następnego logowania i odświeżenia tokenu.",
    execution: "brak",
  },
  {
    name: "DANACO_OAUTH_TIMEOUT_SECONDS",
    kind: "number",
    fallback: 30,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Limit czasu w sekundach żądania wymiany kodu autoryzacji i odświeżenia tokenu OAuth.",
    effect:
      "Zmiana obowiązuje od następnego logowania i odświeżenia tokenu.",
    execution: "brak",
  },
  {
    name: "DANACO_OAUTH_TOKEN_URL",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Adres wymiany kodu autoryzacji i odświeżania tokenów. Wartość zastępuje adres wyprowadzony z DANACO_OAUTH_BASE_URL, a adres unieważnienia jest wtedy wyprowadzany z niej przez dopisanie /revoke.",
    effect:
      "Zmiana obowiązuje od następnego logowania i odświeżenia tokenu.",
    execution: "brak",
  },
  {
    name: "DANACO_PLATFORM",
    kind: "string",
    fallback: "linux-x64",
    tab: "Code CLI / Wersje",
    program: "danaco-code-cli",
    description:
      "Platforma pobieranego pliku wersji Code CLI.",
    effect:
      "Zmiana obowiązuje od następnego pobrania wersji.",
    execution: "brak",
  },
  {
    name: "DANACO_PROCESS_NAME",
    kind: "string",
    fallback: "danaco-code-cli",
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli-launcher",
    description:
      "Nazwa procesu Code CLI widoczna w poleceniu `ps` jako argv[0].",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PRODUCT_CONTACT",
    kind: "string",
    fallback: "support@danaco-group.pl",
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli-launcher",
    description:
      "Adres kontaktowy wyświetlany przez opcję `--version` w terminalu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania.",
    execution: "brak",
  },
  {
    name: "DANACO_PRODUCT_NAME",
    kind: "string",
    fallback: "Danaco Code CLI",
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli-launcher",
    description:
      "Nazwa produktu wyświetlana przez opcję `--version` w terminalu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_CALL_TIMEOUT_MS",
    kind: "number",
    fallback: 0,
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Najdłuższy czas oczekiwania w milisekundach na odpowiedź serwera programu na żądania wysyłane po nawiązaniu połączenia, w tym na pobranie wykazu narzędzi i wywołanie narzędzia. Wartość 0 oznacza brak ograniczenia czasu.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Po przekroczeniu czasu żądanie kończy się błędem z informacją o braku odpowiedzi w podanym czasie. Wartość niebędąca liczbą skończoną zostaje zastąpiona wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_CLIENT_NAME",
    kind: "string",
    fallback: "danaco-code",
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Nazwa klienta przekazywana serwerom programów w polu clientInfo żądania inicjalizacji. Serwery mogą jej używać do rozpoznania klienta i do zapisów diagnostycznych.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Kod nie sprawdza poprawności wartości.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_CLIENT_VERSION",
    kind: "string",
    fallback: "1.1.0",
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Wersja klienta przekazywana serwerom programów w polu clientInfo żądania inicjalizacji, razem z nazwą z DANACO_PROGRAMS_CLIENT_NAME.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Kod nie sprawdza poprawności wartości.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_CONFIG",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Ścieżka do pliku JSON z opisem zewnętrznych serwerów programów, z którymi silnik łączy się przez standardowe wejście i wyjście. Plik zawiera sekcję mcpServers, a w niej wpisy z polami command, args, env i cwd; wpisy innego typu niż stdio albo bez pola command są pomijane. Brak wartości oznacza, że żaden serwer nie jest podłączany, a narzędzia programów nie są rejestrowane.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ plik jest odczytywany jednorazowo podczas łączenia silnika z programami. Błąd odczytu albo niepoprawny zapis JSON w podanym pliku przerywa łączenie programów.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_CONNECT_TIMEOUT_MS",
    kind: "number",
    fallback: 30000,
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Najdłuższy czas oczekiwania w milisekundach na odpowiedź serwera programu na żądanie inicjalizacji podczas nawiązywania połączenia. Wartość 0 lub mniejsza wyłącza ograniczenie czasu, a silnik czeka na odpowiedź bez limitu.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Po przekroczeniu czasu połączenie z danym serwerem zostaje zamknięte, a przyczyna jest zapisywana jako niepowodzenie tego serwera; pozostałe serwery są podłączane niezależnie. Wartość niebędąca liczbą skończoną zostaje zastąpiona wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_PROTOCOL_VERSION",
    kind: "string",
    fallback: "2025-06-18",
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Wersja protokołu przekazywana serwerom programów w żądaniu inicjalizacji jako wersja obsługiwana przez klienta. Wartość ma postać daty w formacie RRRR-MM-DD.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Kod nie sprawdza poprawności zapisu; serwer, który nie obsługuje podanej wersji, może odrzucić inicjalizację, co kończy się niepowodzeniem połączenia z tym serwerem.",
    execution: "brak",
  },
  {
    name: "DANACO_PROJECT_RELEASES_GITHUB_ORGANIZATION",
    kind: "string",
    fallback: "DanacoGroup",
    tab: "Code CLI / Wydania projektów",
    program: "danaco-project-release (danaco-managed-deploy --project)",
    description:
      "Organizacja GitHub, z której wydania projektów pobierają kod z adresu git@github.com:<organizacja>/<katalog projektu>.git przy użyciu klucza wdrożeniowego wskazanego w indeksie kluczy. Kopie repozytoriów projektów znajdują się wyłącznie w serwisie GitHub.",
    effect:
      "Zmiana obowiązuje od następnego wydania na etap staging.",
    execution: "brak",
  },
  {
    name: "DANACO_PROJECT_RELEASES_RETENTION_COUNT",
    kind: "number",
    fallback: 90,
    tab: "Code CLI / Wydania projektów",
    program: "danaco-project-release (danaco-managed-deploy --project, danaco-releases-retention.timer)",
    description:
      "Liczba najnowszych wydań production projektu przechowywanych jako rollback. Dalsze wydania trafiają do kosza. Bieżące wydanie, wydanie docelowe cofnięcia oraz najnowsze wydania w liczbie określonej zmienną DANACO_PROJECT_RELEASES_RETENTION_PROTECTED pozostają zawsze. Wydanie trafia do kosza po przekroczeniu dowolnego z limitów: 90 dni albo 90 wydań.",
    effect:
      "Zmiana obowiązuje od następnego wydania albo następnego przebiegu retencji.",
    execution: "brak",
    range: [2, 10000],
  },
  {
    name: "DANACO_PROJECT_RELEASES_RETENTION_DAYS",
    kind: "number",
    fallback: 90,
    tab: "Code CLI / Wydania projektów",
    program: "danaco-project-release (danaco-managed-deploy --project, danaco-releases-retention.timer)",
    description:
      "Liczba dni przechowywania wydań production projektów w katalogu environments/production/releases, które służą jako rollback. Starsze wydania trafiają do kosza przy każdym wydaniu oraz codziennie za sprawą timera danaco-releases-retention.timer. Obowiązuje limit 90 dni albo 90 wydań.",
    effect:
      "Zmiana obowiązuje od następnego wydania albo następnego przebiegu retencji.",
    execution: "brak",
    range: [1, 3650],
  },
  {
    name: "DANACO_PROJECT_RELEASES_RETENTION_PROTECTED",
    kind: "number",
    fallback: 2,
    tab: "Code CLI / Wydania projektów",
    program: "danaco-project-release (danaco-managed-deploy --project, danaco-releases-retention.timer)",
    description:
      "Liczba najnowszych wydań production projektu chronionych niezależnie od wieku i liczby wydań, obejmująca wydanie bieżące i rollback. Ochrona zapobiega usunięciu wydań rollback przez serię wydań w ciągu jednego dnia. Zawsze pozostają także wydania wskazywane przez dowiązania current, app i rollback/ oraz wydanie docelowe cofnięcia z rejestru wydań. Obowiązująca wartość obejmuje wydanie current i 2 najnowsze wydania.",
    effect:
      "Zmiana obowiązuje od następnego wydania albo następnego przebiegu retencji.",
    execution: "brak",
    range: [1, 100],
  },
  {
    name: "DANACO_RELEASES_TEXT_TIMEOUT_SECONDS",
    kind: "number",
    fallback: 60,
    tab: null,
    program: "danaco-code-cli",
    description:
      "Limit czasu odczytu danych tekstowych z serwera wydań, takich jak numer najnowszej wersji.",
    effect:
      "Zmiana obowiązuje od następnego wywołania skryptu danaco-code-cli-admin.",
    execution: "brak",
  },
  {
    name: "DANACO_RELEASES_URL",
    kind: "string",
    fallback: "https://downloads.claude.ai/claude-code-releases",
    tab: "Code CLI / Wersje",
    program: "danaco-code-cli",
    description:
      "Adres źródła wydań, z którego automatyczna aktualizacja i polecenie `download` pobierają wersje Code CLI. Wartość domyślna wskazuje serwer wydań dostawcy i pozostaje bez zmian, dopóki nie powstanie adres wydań Danaco; źródło można zmienić tą zmienną.",
    effect:
      "Zmiana obowiązuje od następnego pobrania wersji.",
    execution: "brak",
  },
  {
    name: "DANACO_SERVICE_AGENT_RUN_LIMIT",
    kind: "number",
    fallback: 200,
    tab: "Code CLI / Tryb usługi",
    program: "danaco-code-cli",
    description:
      "Największa liczba ostatnich zdarzeń przechowywanych w przebiegu każdego agenta wykazywanego przez usługę. Limit zapobiega nieograniczonemu wzrostowi pamięci w długotrwałej sesji. Po jego przekroczeniu najstarsze zdarzenia są usuwane.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ limit jest odczytywany przy uruchomieniu usługi. Wartość niebędąca liczbą skończoną zostaje zastąpiona wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_SERVICE_ERROR_FIELD_CHARS",
    kind: "number",
    fallback: 200,
    tab: "Code CLI / Tryb usługi",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków pola błędu, które usługa cytuje w komunikatach po zastąpieniu znaków sterujących zapisem ucieczkowym. Pole, które nie jest napisem, jest zastępowane krótkim opisem. W bieżącej wersji kodu funkcja stosująca ten limit jest zdefiniowana i udostępniona, lecz nie wywołują jej inne części programu.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Ponieważ funkcja cytująca pola błędu nie jest obecnie używana poza własnym modułem, zmiana wartości nie zmienia widocznych komunikatów usługi.",
    execution: "brak",
  },
  {
    name: "DANACO_SERVICE_ERROR_SNIPPET_CHARS",
    kind: "number",
    fallback: 512,
    tab: "Code CLI / Tryb usługi",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków fragmentu odebranego tekstu, który usługa cytuje w komunikatach o błędnych wierszach wejścia, na przykład o nieznanym typie wiersza albo nieprawidłowej roli. Znaki sterujące są zastępowane zapisem ucieczkowym. Dłuższy tekst jest obcinany i uzupełniany informacją o jego całkowitej długości.",
    effect:
      "Zmiana obowiązuje od następnego odczytanego wiersza wejścia w nowej sesji. Wartość niebędąca liczbą skończoną zostaje zastąpiona wartością domyślną. Przy wartości 0 komunikaty nie zawierają cytowanego fragmentu, a podawana jest tylko długość tekstu.",
    execution: "brak",
  },
  {
    name: "DANACO_SERVICE_ERROR_TYPE_CHARS",
    kind: "number",
    fallback: 40,
    tab: "Code CLI / Tryb usługi",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków typu wiersza, którą usługa rozpoznaje w polu type nieczytelnego wiersza wejścia, aby podać ten typ w komunikacie o błędzie. Typ dłuższy niż limit nie jest rozpoznawany i w komunikacie występuje jako unknown.",
    effect:
      "Zmiana obowiązuje od następnego nieczytelnego wiersza wejścia w nowej sesji. Wartość 0 lub mniejsza powoduje niepoprawny wzorzec rozpoznawania, a wartość niebędąca liczbą skończoną zostaje zastąpiona wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_SERVICE_FATAL_FLUSH_MS",
    kind: "number",
    fallback: 2000,
    tab: "Code CLI / Tryb usługi",
    program: "danaco-code-cli",
    description:
      "Czas w milisekundach przewidziany w definicji grupy na opróżnienie zapisów oczekujących przed zakończeniem usługi po błędzie krytycznym wejścia. Wartość domyślna wynosi 2000 milisekund.",
    effect:
      "W bieżącej wersji kodu żadna część programu nie odczytuje tej zmiennej, więc jej zmiana nie wpływa na działanie usługi. Usługa po błędzie wejścia oczekuje na zakończenie bieżących zapisów i narzędzi bez osobnego limitu czasu.",
    execution: "brak",
  },
  {
    name: "DANACO_SERVICE_HIDDEN_ROOT_DIRECTORIES",
    kind: "list",
    fallback: ["danaco-users", "danaco-projects", "danaco-cloud", "danaco-trash", "danaco-cache"],
    tab: "Code CLI / Usługi",
    program: "danaco-code-cli-launcher",
    description:
      "Katalogi w katalogu głównym serwera niedostępne dla usług uruchamianych z profili.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia usługi.",
    execution: "brak",
  },
  {
    name: "DANACO_SERVICE_HIDDEN_SYSTEM_PATHS",
    kind: "list",
    fallback: ["/etc/danaco/secrets", "/run/danaco-password", "/root", "/home"],
    tab: "Code CLI / Usługi",
    program: "danaco-code-cli-launcher",
    description:
      "Ścieżki systemowe niedostępne dla usług uruchamianych z profili.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia usługi.",
    execution: "brak",
  },
  {
    name: "DANACO_SERVICE_HOOK_CALLBACK_TIMEOUT_MS",
    kind: "number",
    fallback: 60000,
    tab: "Code CLI / Tryb usługi",
    program: "danaco-code-cli",
    description:
      "Czas w milisekundach, przez który usługa oczekuje na odpowiedź klienta na wywołanie zwrotne hooka zarejestrowanego przez klienta. Wartość domyślna wynosi 60000 milisekund, czyli jedną minutę. Wartość jest przekazywana przy rejestracji hooków klienta, która następuje przy każdym żądaniu inicjalizacji.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Sposób zachowania po przekroczeniu czasu określa moduł hooków klienta. Wartość niebędąca liczbą skończoną zostaje zastąpiona wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_SERVICE_KEEP_ALIVE_MS",
    kind: "number",
    fallback: 0,
    tab: "Code CLI / Tryb usługi",
    program: "danaco-code-cli",
    description:
      "Odstęp w milisekundach między kolejnymi wierszami typu keep_alive, które usługa zapisuje na wyjściu, aby klient mógł rozpoznać, że proces nadal działa. Wartość 0 oznacza, że puls nie jest wysyłany. Wartość ujemna również wyłącza puls.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ odstęp jest odczytywany przy uruchomieniu usługi. Puls nie utrzymuje procesu przy życiu i kończy się razem z usługą. Wartość niebędąca liczbą skończoną zostaje zastąpiona wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_SERVICE_MAX_LINE_CHARS",
    kind: "number",
    fallback: 268435456,
    tab: "Code CLI / Tryb usługi",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków, jaką czytnik wejścia trybu usługi gromadzi w pamięci, gdy w odebranych danych nie pojawił się jeszcze znak nowego wiersza. Wartość domyślna odpowiada 256 MiB znaków. Przekroczenie limitu jest traktowane jako błąd krytyczny wejścia.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Po przekroczeniu limitu usługa zapisuje komunikat o zbyt długim wierszu bez znaku nowego wiersza, przerywa bieżącą pracę i kończy działanie z kodem 1. Wartość niebędąca liczbą skończoną zostaje zastąpiona wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_SERVICE_PROTOCOL_VERSION",
    kind: "string",
    fallback: "1",
    tab: "Code CLI / Tryb usługi",
    program: "danaco-code-cli",
    description:
      "Wersja protokołu trybu usługi zapisywana w wierszu inicjalizacji sesji oraz udostępniana poleceniom jako informacja o bieżącej wersji protokołu. Klient strumieniowy rozpoznaje na tej podstawie format wymiany wierszy.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Kod nie sprawdza poprawności wartości.",
    execution: "brak",
  },
  {
    name: "DANACO_SERVICE_READ_BURST_CHARS",
    kind: "number",
    fallback: 1048576,
    tab: "Code CLI / Tryb usługi",
    program: "danaco-code-cli",
    description:
      "Łączna liczba znaków kolejno odczytanych wierszy wejścia, po której czytnik trybu usługi oddaje sterowanie pętli zdarzeń. Wartość domyślna odpowiada 1 MiB znaków. Próg działa równolegle z progiem z DANACO_SERVICE_READ_BURST_LINES, a oddanie sterowania następuje po przekroczeniu któregokolwiek z nich.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość 0 lub mniejsza powoduje oddawanie sterowania przed każdym kolejnym wierszem. Wartość niebędąca liczbą skończoną zostaje zastąpiona wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_SERVICE_READ_BURST_LINES",
    kind: "number",
    fallback: 64,
    tab: "Code CLI / Tryb usługi",
    program: "danaco-code-cli",
    description:
      "Liczba kolejno odczytanych wierszy wejścia, po której czytnik trybu usługi oddaje sterowanie pętli zdarzeń, aby inne zadania mogły być obsłużone w trakcie czytania długiej serii wierszy. Oddanie sterowania następuje, gdy przekroczony zostanie ten próg albo próg z DANACO_SERVICE_READ_BURST_CHARS.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość 0 lub mniejsza powoduje oddawanie sterowania przed każdym kolejnym wierszem. Wartość niebędąca liczbą skończoną zostaje zastąpiona wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_SESSION_API_GATEWAY_CONNECT_TIMEOUT_SECONDS",
    kind: "number",
    fallback: 1.0,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli-launcher",
    description:
      "Liczba sekund, przez które launcher oczekuje na odpowiedź bramy API przy starcie sesji.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
    range: [0.1, 30],
  },
  {
    name: "DANACO_SESSION_API_GATEWAY_STATUS_TIMEOUT_SECONDS",
    kind: "number",
    fallback: 3.0,
    tab: null,
    program: "danaco-code-cli",
    description:
      "Limit czasu sprawdzenia odpowiedzi usługi danaco-api-gateway przez polecenie danaco-api-gateway-check.",
    effect:
      "Zmiana obowiązuje od następnego sprawdzenia.",
    execution: "brak",
  },
  {
    name: "DANACO_SETTINGS_VALIDATION_TIMEOUT_SECONDS",
    kind: "number",
    fallback: 300,
    tab: null,
    program: "danaco-code-cli",
    description:
      "Limit czasu walidacji ustawień profilu wykonywanej przy renderze i teście wersji.",
    effect:
      "Zmiana obowiązuje od następnego renderu albo testu wersji.",
    execution: "brak",
  },
  {
    name: "DANACO_SINGLE_TEST_CLEANUP_AGE_SECONDS",
    kind: "number",
    fallback: 2592000,
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Wiek pliku w sekundach, po przekroczeniu którego sprzątanie usuwa go z katalogu konta w katalogu stanu hooka pojedynczego uruchomienia testu. Wartość domyślna odpowiada 30 dniom. Usuwane są wyłącznie zwykłe pliki starsze od podanej wartości.",
    effect:
      "Zmiana obowiązuje od następnego sprzątania, wykonywanego nie częściej niż co DANACO_SINGLE_TEST_CLEANUP_INTERVAL_SECONDS.",
    execution: "brak",
  },
  {
    name: "DANACO_SINGLE_TEST_CLEANUP_INTERVAL_SECONDS",
    kind: "number",
    fallback: 86400,
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Najkrótszy odstęp w sekundach między kolejnymi sprzątaniami katalogu konta w katalogu stanu hooka pojedynczego uruchomienia testu. Wartość domyślna odpowiada jednej dobie. Czas ostatniego sprzątania zapisuje plik znacznika, a sprzątanie jest pomijane, jeśli od jego zmiany upłynęło mniej sekund niż wynosi ta wartość.",
    effect:
      "Zmiana obowiązuje od następnej próby sprzątania, czyli od następnego zakończonego przebiegu testu.",
    execution: "brak",
  },
  {
    name: "DANACO_SINGLE_TEST_DATA_DIRECTORIES",
    kind: "list",
    fallback: ["/danaco-nexus/danaco-cache", "/danaco-server/danaco-cache"],
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Lista katalogów danych, spośród których hook pojedynczego uruchomienia testu wybiera miejsce zapisu stanu. Używany jest pierwszy katalog z listy, który istnieje, a stan jest zapisywany w jego podkatalogu o nazwie z DANACO_SINGLE_TEST_STATE_NAME. Zmienna jest pomijana, gdy ustawiono DANACO_SINGLE_TEST_DIR.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Gdy żaden katalog z listy nie istnieje, a DANACO_SINGLE_TEST_DIR jest pusta, hook nie ma stanu i przepuszcza polecenia bez sprawdzania powtórzeń.",
    execution: "brak",
  },
  {
    name: "DANACO_SINGLE_TEST_DIR",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Bezwzględna ścieżka katalogu stanu hooka pojedynczego uruchomienia testu, w którym zapisywane są wyniki zakończonych przebiegów testów i przebiegi oczekujące. Gdy zmienna jest pusta lub nieustawiona, katalog stanu wyznaczają zmienne DANACO_SINGLE_TEST_DATA_DIRECTORIES i DANACO_SINGLE_TEST_STATE_NAME.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia, ponieważ hook odczytuje ustawienia przy każdym zdarzeniu. Gdy nie da się wyznaczyć żadnego katalogu stanu, hook przepuszcza polecenie bez sprawdzania powtórzeń.",
    execution: "brak",
  },
  {
    name: "DANACO_SINGLE_TEST_GIT_TIMEOUT_MS",
    kind: "number",
    fallback: 8000,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Limit czasu w milisekundach dla pojedynczego polecenia git uruchamianego przez hook pojedynczego uruchomienia testu przy wyznaczaniu odcisku stanu kodu. Po przekroczeniu limitu polecenie jest przerywane i traktowane jak zakończone niepowodzeniem.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Gdy odcisk stanu kodu nie może zostać wyznaczony, hook przepuszcza polecenie bez sprawdzania powtórzeń.",
    execution: "brak",
  },
  {
    name: "DANACO_SINGLE_TEST_MAX_OUTPUT",
    kind: "number",
    fallback: 40000,
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków wyjścia testu zachowywana w zapisanym wyniku przebiegu. Gdy wyjście jest dłuższe, zachowywana jest jego końcówka o tej długości. Wartość 0 oznacza zachowanie całego wyjścia bez skracania.",
    effect:
      "Zmiana obowiązuje od następnego zakończonego przebiegu testu. Wyniki już zapisane nie są zmieniane.",
    execution: "brak",
  },
  {
    name: "DANACO_SINGLE_TEST_MAX_UNTRACKED",
    kind: "number",
    fallback: 20000,
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Największa liczba plików nieśledzonych przez git, których rozmiar i czas zmiany są uwzględniane w odcisku stanu kodu. Odcisk decyduje o tym, czy test uruchomiony ponownie dotyczy tego samego stanu kodu. Pliki nieśledzone ponad tę liczbę są pomijane, więc ich zmiana nie wpływa na odcisk, a wartość 0 wyłącza uwzględnianie takich plików.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Po zmianie odciski wyliczone wcześniej mogą przestać pasować do bieżących, więc test może zostać uruchomiony ponownie.",
    execution: "brak",
  },
  {
    name: "DANACO_SINGLE_TEST_RULES_BASIS",
    kind: "string",
    fallback: "§16.1",
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Oznaczenie podstawy w regulaminie pracy, które komunikat odmowy powtórzenia testu podaje jako uzasadnienie odmowy. Wartość jest wstawiana do komunikatu bez zmian.",
    effect:
      "Zmiana obowiązuje od następnej odmowy powtórzenia testu.",
    execution: "brak",
  },
  {
    name: "DANACO_SINGLE_TEST_RULES_FILE",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Ścieżka pliku regulaminu pracy, którą komunikat odmowy powtórzenia testu podaje jako miejsce podstawy odmowy. Gdy zmienna jest pusta lub nieustawiona, komunikat wskazuje plik danaco-work-rules.pl.md w katalogu reguł konfiguracji serwera.",
    effect:
      "Zmiana obowiązuje od następnej odmowy powtórzenia testu. Zmienna wpływa wyłącznie na treść komunikatu i nie jest sprawdzana pod względem istnienia pliku.",
    execution: "brak",
  },
  {
    name: "DANACO_SINGLE_TEST_STATE_NAME",
    kind: "string",
    fallback: "test-once",
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Nazwa podkatalogu stanu hooka pojedynczego uruchomienia testu, tworzonego w wybranym katalogu danych z DANACO_SINGLE_TEST_DATA_DIRECTORIES. Nazwa musi być zgodna z nazwą używaną przez hooki działające na serwerze, ponieważ obie strony czytają ten sam katalog stanu. Zmienna jest pomijana, gdy ustawiono DANACO_SINGLE_TEST_DIR.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Po zmianie nazwy dotychczas zapisane wyniki przestają być widoczne dla hooka, więc test może zostać uruchomiony ponownie.",
    execution: "brak",
  },
  {
    name: "DANACO_SINGLE_TEST_TOOLS",
    kind: "list",
    fallback: ["Bash", "mcp__Danaco__Bash"],
    tab: "Code CLI / Jakość kodu",
    program: "danaco-code-cli",
    description:
      "Lista nazw narzędzi, których wywołania hook pojedynczego uruchomienia testu sprawdza pod kątem powtórzenia testu. Wywołania narzędzi spoza listy są przepuszczane bez sprawdzania.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Pusta lista wyłącza działanie hooka.",
    execution: "brak",
  },
  {
    name: "DANACO_SKILLS_DESCRIPTION_LIMIT",
    kind: "number",
    fallback: 1024,
    tab: "Code CLI / Umiejętności",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków opisu umiejętności, określona jako zmienna grupy umiejętności. Wartość domyślna 1024 jest równa domyślnemu limitowi funkcji wczytującej umiejętności. Silnik nie przekazuje jednak tej zmiennej do funkcji wczytującej, więc zmiana wartości nie wpływa na wczytywane opisy.",
    effect:
      "Zmiana nie ma obecnie skutku w działaniu silnika, ponieważ żaden moduł nie odczytuje tej zmiennej.",
    execution: "brak",
  },
  {
    name: "DANACO_SKILLS_DIRS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Umiejętności",
    program: "danaco-code-cli",
    description:
      "Lista katalogów z umiejętnościami, oddzielonych przecinkami; spacje wokół pozycji są pomijane. Każdy podkatalog zawierający plik SKILL.md jest wczytywany jako umiejętność. Przy powtórzonej nazwie obowiązuje umiejętność z katalogu wymienionego wcześniej. Pusta lista oznacza brak umiejętności, a katalogi nieistniejące są pomijane. Gdy wczytano co najmniej jedną umiejętność, silnik rejestruje narzędzie umiejętności.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ umiejętności są wczytywane jednorazowo przy tworzeniu silnika.",
    execution: "brak",
  },
  {
    name: "DANACO_STORE_LOCK_TIMEOUT_MINUTES",
    kind: "number",
    fallback: 10,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Liczba minut, po której blokada katalogu wersji zostaje uznana za nieaktualną.",
    effect:
      "Zmiana obowiązuje od następnego polecenia.",
    execution: "brak",
    range: [1, 240],
  },
  {
    name: "DANACO_STORE_NAME",
    kind: "string",
    fallback: "danaco-code-cli",
    tab: "Code CLI / Magazyn",
    program: "danaco-code-cli, danaco-code-cli-launcher",
    description:
      "Nazwa katalogu wersji Code CLI w ścieżce /<serwer>/danaco-services/<nazwa>. Katalog zawiera wersje, przypisania do etapów, launchery i wyrenderowane profile. Program danaco-code-cli-session-start ma ścieżkę zapisaną bezpośrednio, ponieważ wczytuje launcher z katalogu wersji przed odczytem rejestru.",
    effect:
      "Zmiana obowiązuje od następnej sesji i następnego polecenia skryptu danaco-code-cli-admin. Przeniesienie katalogu na dysku wymaga osobnej operacji z dowiązaniem zgodności.",
    execution: "brak",
  },
  {
    name: "DANACO_SUBAGENT_LIMIT",
    kind: "number",
    fallback: 1000,
    tab: "Code CLI / Wersje",
    program: "danaco-code-cli",
    description:
      "Limit równoległych agentów zapisywany w pobieranej wersji Code CLI w miejsce wartości 16 ustalonej przez dostawcę.",
    effect:
      "Zmiana obowiązuje od następnego pobrania wersji.",
    execution: "brak",
    range: [16, 10000],
  },
  {
    name: "DANACO_SYSTEMCTL_TIMEOUT_SECONDS",
    kind: "number",
    fallback: 60,
    tab: null,
    program: "danaco-code-cli",
    description:
      "Limit czasu poleceń systemctl wykonywanych przez skrypt danaco-code-cli-admin dla jednostek profili i timera automatycznej aktualizacji.",
    effect:
      "Zmiana obowiązuje od następnego wywołania.",
    execution: "brak",
  },
  {
    name: "DANACO_SYSTEM_PROMPT_BLOCK_1_LOAD",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Miejsca",
    program: "system_prompt_builder.py (launcher przy starcie sesji, render profili)",
    description:
      "Ładowanie bloku 1 konfiguracji systemowej: true ładuje blok, false pomija blok bez odczytu katalogu.",
    effect:
      "Zmiana obowiązuje od następnej sesji; render --auto odświeża plik kontrolny wyniku.",
    execution: "brak",
  },
  {
    name: "DANACO_SYSTEM_PROMPT_BLOCK_2_LOAD",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Miejsca",
    program: "system_prompt_builder.py (launcher przy starcie sesji, render profili)",
    description:
      "Ładowanie bloku 2 konfiguracji systemowej: true ładuje blok, false pomija blok bez odczytu katalogu.",
    effect:
      "Zmiana obowiązuje od następnej sesji; render --auto odświeża plik kontrolny wyniku.",
    execution: "brak",
  },
  {
    name: "DANACO_SYSTEM_PROMPT_BLOCK_3_LOAD",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Miejsca",
    program: "system_prompt_builder.py (launcher przy starcie sesji, render profili)",
    description:
      "Ładowanie bloku 3 konfiguracji systemowej: true ładuje blok, false pomija blok bez odczytu katalogu.",
    effect:
      "Zmiana obowiązuje od następnej sesji; render --auto odświeża plik kontrolny wyniku.",
    execution: "brak",
  },
  {
    name: "DANACO_SYSTEM_PROMPT_BLOCK_4_LOAD",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Miejsca",
    program: "system_prompt_builder.py (launcher przy starcie sesji, render profili)",
    description:
      "Ładowanie bloku 4 konfiguracji systemowej: true ładuje blok, false pomija blok bez odczytu katalogu.",
    effect:
      "Zmiana obowiązuje od następnej sesji; render --auto odświeża plik kontrolny wyniku.",
    execution: "brak",
  },
  {
    name: "DANACO_SYSTEM_PROMPT_BLOCK_5_LOAD",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Miejsca",
    program: "system_prompt_builder.py (launcher przy starcie sesji, render profili)",
    description:
      "Ładowanie bloku 5 konfiguracji systemowej: true ładuje blok, false pomija blok bez odczytu katalogu.",
    effect:
      "Zmiana obowiązuje od następnej sesji; render --auto odświeża plik kontrolny wyniku.",
    execution: "brak",
  },
  {
    name: "DANACO_SYSTEM_PROMPT_DIR_1",
    kind: "string",
    fallback: "01-directive",
    tab: "Code CLI / Miejsca",
    program: "system_prompt_builder.py (launcher przy starcie sesji, render profili)",
    description:
      "Katalog bloku 1 (dyrektywa systemowa) w warstwie. Plik aktywny ma końcówkę -0 przed rozszerzeniem, plik pomijany końcówkę -1.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Brak katalogu albo dwa pliki -0 przerywają start sesji profili z warstwą.",
    execution: "brak",
  },
  {
    name: "DANACO_SYSTEM_PROMPT_DIR_2",
    kind: "string",
    fallback: "02-policy",
    tab: "Code CLI / Miejsca",
    program: "system_prompt_builder.py (launcher przy starcie sesji, render profili)",
    description:
      "Katalog bloku 2 (polityka) w warstwie. Plik aktywny ma końcówkę -0 przed rozszerzeniem, plik pomijany końcówkę -1.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Brak katalogu albo dwa pliki -0 przerywają start sesji profili z warstwą.",
    execution: "brak",
  },
  {
    name: "DANACO_SYSTEM_PROMPT_DIR_3",
    kind: "string",
    fallback: "03-regulations-<server>",
    tab: "Code CLI / Miejsca",
    program: "system_prompt_builder.py (launcher przy starcie sesji, render profili)",
    description:
      "Katalog bloku 3 (informacja o regulaminie serwera) w warstwie; znacznik <server> generator zastępuje nazwą serwera.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Brak katalogu albo dwa pliki -0 przerywają start sesji profili z warstwą.",
    execution: "brak",
  },
  {
    name: "DANACO_SYSTEM_PROMPT_DIR_4",
    kind: "string",
    fallback: "04-agent-report",
    tab: "Code CLI / Miejsca",
    program: "system_prompt_builder.py (launcher przy starcie sesji, render profili)",
    description:
      "Katalog bloku 4 (raport agenta) w warstwie. Plik aktywny ma końcówkę -0 przed rozszerzeniem, plik pomijany końcówkę -1.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Brak katalogu albo dwa pliki -0 przerywają start sesji profili z warstwą.",
    execution: "brak",
  },
  {
    name: "DANACO_SYSTEM_PROMPT_DIR_5",
    kind: "string",
    fallback: "05-reserved",
    tab: "Code CLI / Miejsca",
    program: "system_prompt_builder.py (launcher przy starcie sesji, render profili)",
    description:
      "Katalog bloku 5 (blok zarezerwowany) w warstwie. Plik aktywny ma końcówkę -0 przed rozszerzeniem, plik pomijany końcówkę -1.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Brak katalogu albo dwa pliki -0 przerywają start sesji profili z warstwą.",
    execution: "brak",
  },
  {
    name: "DANACO_SYSTEM_PROMPT_MANDATORY_SOURCES",
    kind: "list",
    fallback: ["docs/DNC-SYS-DIR-2026-10-20-001.EN.hpp", "docs/DNC-SYS-PROMPT-POLICY-2026-10-25-003.md"],
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli-admin render --auto (jednostka danaco-code-cli-render.service)",
    description:
      "Wykaz plików warstwy obowiązkowej konfiguracji systemowej w kolejności składania: ścieżki względem katalogu danaco-code-cli-config. Render dołącza te pliki przed blokami każdego profilu; brak zmiennej, pusta lista albo brak pliku z wykazu przerywa render wszystkich profili.",
    effect:
      "Zmiana obowiązuje od następnego renderu profili. Po zmianie nazwy dokumentu w katalogu docs wartość trzeba ustawić na nowe ścieżki w tej samej zmianie repozytorium.",
    execution: "brak",
  },
  {
    name: "DANACO_SYSTEM_PROMPT_OUTPUT",
    kind: "string",
    fallback: "system-prompt/<profile>/system-prompt.conf",
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli-admin render, render --auto (system_prompt_builder.py)",
    description:
      "Plik kontrolny złożonej konfiguracji systemowej profilu z warstwą, względem katalogu wersji Code CLI; znacznik <profile> to identyfikator profilu. Plik ma prawa 0600 i zapis atomowy.",
    effect:
      "Zmiana obowiązuje od następnego renderu; render --check wykazuje różnicę, gdy plik kontrolny nie odpowiada bieżącym blokom.",
    execution: "brak",
  },
  {
    name: "DANACO_SYSTEM_PROMPT_ROOT",
    kind: "string",
    fallback: "danaco-system-prompt-config",
    tab: "Code CLI / Miejsca",
    program: "system_prompt_builder.py (launcher przy starcie sesji, render profili)",
    description:
      "Katalog warstw konfiguracji systemowej względem katalogu danaco-config. Warstwa profilu z kluczem layer to podkatalog <konto> albo <konto>/subagent z pięcioma katalogami bloków.",
    effect:
      "Zmiana obowiązuje od następnej sesji; render po zmianie wykazuje różnice sum bloków. Ścieżka bezwzględna albo z `..` przerywa start sesji profili z warstwą.",
    execution: "brak",
  },
  {
    name: "DANACO_TEST_ACCOUNT",
    kind: "string",
    fallback: "nobody",
    tab: null,
    program: "danaco-code-cli",
    description:
      "Konto bez uprawnień i bez tokenu, na którym test wersji uruchamia próbę Code CLI.",
    effect:
      "Zmiana obowiązuje od następnego testu wersji. Wskazane konto musi istnieć.",
    execution: "brak",
  },
  {
    name: "DANACO_TEST_TIMEOUT_SECONDS",
    kind: "number",
    fallback: 90,
    tab: null,
    program: "danaco-code-cli",
    description:
      "Limit czasu próbnego uruchomienia Code CLI w teście wersji, które oczekuje na zdarzenie system/init bez tokenu.",
    effect:
      "Zmiana obowiązuje od następnego testu wersji.",
    execution: "brak",
  },
  {
    name: "DANACO_TEST_VALIDITY_HOURS",
    kind: "number",
    fallback: 20,
    tab: "Code CLI / Wersje",
    program: "danaco-code-cli",
    description:
      "Liczba godzin ważności zaliczonego testu etapu staging. W tym czasie automatyczna aktualizacja nie powtarza testu.",
    effect:
      "Zmiana obowiązuje od następnego przebiegu automatycznej aktualizacji.",
    execution: "brak",
    range: [1, 168],
  },
  {
    name: "DANACO_TOO_SERVICE_ENABLED",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Usługi",
    program: "danaco-config-deploy (systemd/nexus/enabled.tsv)",
    description:
      "Włącza usługę danaco-too.service (Danaco Too to projekt w budowie, nie świadczona usługa) przy wdrożeniu konfiguracji na danaco-server.",
    effect:
      "Przy wartości false danaco-config-deploy nie tworzy dowiązania multi-user.target.wants/danaco-too.service, a istniejące dowiązanie usuwa i zatrzymuje jednostkę przy następnym wdrożeniu. Wartość true przywraca dowiązanie. Pozostałe jednostki projektu nie zależą od tej zmiennej.",
    execution: "brak",
  },
  {
    name: "DANACO_VERSION_CHECK_TIMEOUT_SECONDS",
    kind: "number",
    fallback: 60,
    tab: null,
    program: "danaco-code-cli",
    description:
      "Limit czasu odczytu wersji Code CLI opcją `--version` po pobraniu.",
    effect:
      "Zmiana obowiązuje od następnej kontroli wersji.",
    execution: "brak",
  },
];

export { REGISTRY_ENTRIES };
