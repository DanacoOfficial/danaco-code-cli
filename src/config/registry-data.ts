// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Dane rejestru zmiennych serwera. Odpowiada za wykaz zmiennych Danaco Code CLI przeniesiony z
// rejestru konfiguracji serwera: nazwa, rodzaj, wartość domyślna, opis, skutek zmiany i zakres.
// Plik zawiera wyłącznie dane; odczyt i walidację realizuje registry.ts.

import type { RegistryEntry } from "./registry.ts";

// --- Wykaz zmiennych w kolejności alfabetycznej nazw ---
/** Wszystkie zmienne rejestru serwera z wartościami domyślnymi; bez wartości bieżących. */
const REGISTRY_ENTRIES: readonly RegistryEntry[] = [
  {
    name: "DANACO_ACCOUNT_CONFIG_DIR",
    kind: "string",
    fallback: "memory",
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli-launcher, danaco-accounts",
    description:
      "Nazwa katalogu konfiguracji Code CLI w katalogu konta tożsamości, w postaci <katalog konta>/<nazwa>. Katalog jest wartością CLAUDE_CONFIG_DIR sesji poza projektem i celem ścieżki ~/.claude. Nazwą docelową jest `config`. Zmianę wartości należy wykonać dopiero po przeniesieniu katalogu z dowiązaniem zgodności, ponieważ konto z katalogiem pod inną nazwą nadal z niego korzysta.",
    effect:
      "Zmiana obowiązuje od następnej sesji i następnego wywołania danaco-accounts create, które zapisuje wiersz CLAUDE_CONFIG_DIR w plikach powłoki konta.",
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
      "Adres nasłuchu bramy API. Dopuszczalny jest wyłącznie adres pętli zwrotnej 127.0.0.1 albo ::1. Zmienna jest jedynym źródłem adresu bramy: launcher, program uruchamiający agentów w tle i przełącznik obejścia wyznaczają na jej podstawie wartość ANTHROPIC_BASE_URL w postaci http://<adres>:<port>.",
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
      "Włącza przejmowanie egzemplarzy Code CLI zapisywanych przez aplikację desktop w katalogu ~/.claude/remote/ccd-cli kont. Przejęcie obejmuje kontrolę sumy, przeniesienie pliku do katalogu wersji i zastąpienie go dowiązaniem do launchera sesji.",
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
      "Adres serwera wydań dostawcy, z którego automatyczna aktualizacja i polecenie `download` pobierają wersje Code CLI.",
    effect:
      "Zmiana obowiązuje od następnego pobrania wersji.",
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
