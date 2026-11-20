// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: config/registry-data.
// Odpowiedzialność: Wykaz zmiennych Danaco Code CLI przeniesiony z rejestru konfiguracji serwera. Plik zawiera
//   wyłącznie dane; odczyt i walidację realizuje registry.ts.
// Zależności: moduły platform, registry; biblioteka standardowa (node:path).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.

import { join, sep } from "node:path";
import { cacheHome, dataHome } from "./platform.ts";
import type { RegistryEntry } from "./registry.ts";

/**
 * Wykaz zmiennych konfiguracji produktu wraz z rodzajem, wartością domyślną, opisem i skutkiem
 * zmiany.
 */
const REGISTRY_ENTRIES: readonly RegistryEntry[] = [
  {
    name: "DANACO_ACCESS_KEY",
    kind: "string",
    fallback: "",
    sensitive: true,
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Klucz dostępu konta Danaco, którym Code CLI uwierzytelnia się wobec zdalnej bramy API. Klucz identyfikuje konto, nie ma daty ważności, nie wymaga logowania interaktywnego ani odświeżania i jest wysyłany do bramy wyłącznie w nagłówku Authorization w postaci Bearer. Kolejność źródeł klucza: ta zmienna (z aliasem DANACO_USER_TOKEN), plik z DANACO_ACCESS_KEY_FILE, magazyn kluczy wypełniany poleceniem danaco-code access-key set. Klucz jest odrębnym poświadczeniem względem kluczy i tokenów dostawcy modelu i nie trafia do rejestru kont.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Odpowiedź bramy 401 oznacza klucz nieznany albo unieważniony; wymaga wydania nowego klucza dla konta.",
    execution: "brak",
  },
  {
    name: "DANACO_ACCESS_KEY_FILE",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Ścieżka pliku zawierającego klucz dostępu konta Danaco (jeden wiersz). Plik jest odczytywany, gdy zmienna DANACO_ACCESS_KEY (ani jej alias DANACO_USER_TOKEN) nie jest ustawiona; nieczytelny albo pusty plik kończy start jawnym błędem. Klucz nie jest zapisywany w wierszu poleceń ani w dziennikach.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_ACCOUNTS_FILE",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Plik z listami kont guardów (konta zawsze odblokowane, dostęp do komputera, grupy tożsamości, konto wymiany hasła). Bez wartości plik leży w katalogu konfiguracji guardów: w profilu server pod katalogiem konfiguracji serwera, w profilu standalone w podkatalogu guards katalogu konfiguracji produktu. Brak pliku oznacza puste listy.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia guarda. Brak pliku nie powoduje błędu: listy są puste.",
    execution: "brak",
  },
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
    name: "DANACO_AGENT_BUILTINS_DISABLE",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Wyłącza wbudowane definicje agentów Explore i Plan udostępniane narzędziu Agent przez rejestr definicji.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_AGENT_DEFINITIONS_DIRS",
    kind: "list",
    fallback: [".danaco/agents"],
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Katalogi z definicjami agentów (frontmatter: tools, model, permissionMode, memory, hooks) wczytywanymi przez loader definicji.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_AGENT_FORK_ENABLE",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Zezwala na tryb fork narzędzia Agent, który dziedziczy kontekst rozmowy rodzica bez podnoszenia uprawnień.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_AGENT_HANDBACK_ENABLE",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Włącza narzędzie SubagentHandback, którym subagent zwraca pracę rodzicowi w ustalonym schemacie.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_AGENT_MAX_CONCURRENT",
    kind: "number",
    fallback: 5,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Najwyższa liczba subagentów pracujących równolegle w sesji; wartość zero oznacza brak limitu.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_AGENT_MAX_PER_SESSION",
    kind: "number",
    fallback: 0,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Najwyższa liczba subagentów uruchomionych w jednej sesji; wartość zero oznacza brak limitu.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_AGENT_MAX_SPAWN_DEPTH",
    kind: "number",
    fallback: 1,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Najwyższa głębokość zagnieżdżenia subagentów; agent w tle nie uruchamia kolejnych agentów ponad tę głębokość.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_AGENT_MEMORY_DIR",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Katalog pamięci definicji agentów. Wartość jest odczytywana do konfiguracji definicji agentów (pole memoryDir), lecz w bieżącym kodzie żaden moduł jej nie wykorzystuje.",
    effect: "Zmiana nie ma obecnie skutku w działaniu kodu.",
    execution: "brak",
  },
  {
    name: "DANACO_AGENT_MODEL_FORCE",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Wymusza model wszystkich subagentów; pusta wartość pozostawia model z wywołania, roli lub konta.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_AGENT_OBSERVERS_ENABLE",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Włącza agentów obserwatorów uruchamianych co kilka tur w trybie tylko do odczytu, bez podnoszenia uprawnień.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_AGENT_OBSERVER_EVERY_TURNS",
    kind: "number",
    fallback: 5,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Liczba tur między kolejnymi uruchomieniami agenta obserwatora, gdy obserwatorzy są włączeni.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_AGENT_OBSERVER_TYPE",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Typ agenta obserwatora; pusta wartość używa typu domyślnego obserwatora.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_AGENT_PROGRESS_HISTORY_MAX",
    kind: "number",
    fallback: 50,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Najwyższa liczba wpisów historii postępu przechowywanych dla jednego agenta.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_AGENT_PROGRESS_SUMMARIES",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Włącza podsumowania postępu agenta w wyniku narzędzia i w widoku listy agentów.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_AGENT_REMOTE_ENABLE",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Udostępnia izolację remote narzędzia Agent, gdy skonfigurowano zasób wykonania zdalnego.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_AGENT_SYNC_DEFAULT",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Domyślny tryb narzędzia Agent przy braku pola run_in_background: wartość true uruchamia agenta synchronicznie, a wartość false w tle.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_AGENT_SYNC_WAIT_MAX_S",
    kind: "number",
    fallback: 1800,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Najdłuższy czas oczekiwania na wynik subagenta synchronicznego w sekundach; po jego upływie wynik otrzymuje status stopped.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_API_GATEWAY_ADDRESS",
    kind: "string",
    fallback: "127.0.0.1",
    tab: "Code CLI / Brama API",
    program: "danaco-api-gateway",
    description:
      "Adres nasłuchu bramy API po stronie serwera. Dopuszczalny jest wyłącznie adres pętli zwrotnej 127.0.0.1 albo ::1. Dla klientów lokalnych zmienna wraz z PORT jest źródłem adresu bramy: launcher, program uruchamiający agentów w tle i przełącznik obejścia wyznaczają na jej podstawie wartość DANACO_AUTH_API_URL w postaci http://<adres>:<port>. Adres bramy zdalnej po stronie klienta wskazuje odrębna zmienna DANACO_API_GATEWAY_URL, która ma pierwszeństwo przed parą ADDRESS i PORT.",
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
      "Adres pośrednika HTTP CONNECT, przez który Code CLI wysyła żądania do dostawcy modeli. Brak wartości oznacza połączenie bezpośrednie z uwzględnieniem zmiennych HTTPS_PROXY i NO_PROXY środowiska.",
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
      "Port nasłuchu bramy API po stronie serwera zarejestrowany w pliku services/ports.tsv. Zmienna jest jedynym miejscem wartości portu bramy w konfiguracji, a klienci lokalni wyznaczają adres na podstawie zmiennych ADDRESS i PORT. Klienci zdalni nie korzystają z tej pary: ich adres bramy podaje DANACO_API_GATEWAY_URL, a nasłuch serwera dla klientów zdalnych wyznaczają zmienne REMOTE_ADDRESS i REMOTE_PORT.",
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
      "Włącza przechodzenie Code CLI na inne konto po odrzuceniu żądania z powodu konta (kody z DANACO_API_GATEWAY_EXCLUDING_STATUS_CODES). Po wyłączeniu żądanie idzie zawsze na aktywne konto grupy sesji, a odpowiedź odmowna trafia do klienta bez zmiany konta.",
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
    name: "DANACO_API_GATEWAY_SCHEME",
    kind: "string",
    fallback: "https",
    tab: "Code CLI / Brama API",
    program: "danaco-code-cli",
    description:
      "Schemat dopisywany do adresu z DANACO_API_GATEWAY_URL, gdy adres nie zawiera schematu. Wartość nie zmienia adresów podanych ze schematem i nie dotyczy nasłuchu serwera bramy.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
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
    name: "DANACO_API_GATEWAY_URL",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Brama API",
    program: "danaco-code-cli",
    description:
      "Pełny adres bramy API po stronie klienta w postaci schemat://host[:port][/ścieżka]. Zmienna jest adresem, pod którym Code CLI łączy się z bramą, i nie ma związku z nasłuchem serwera bramy, który wyznaczają ADDRESS, PORT oraz zmienne REMOTE_*. Ustawiony adres razem z poświadczeniem użytkownika Danaco (DANACO_USER_TOKEN albo magazyn poświadczeń) włącza tryb zdalny: Code CLI nie tworzy wtedy lokalnej puli kont dostawcy, a do bramy wysyła wyłącznie nagłówek Authorization w postaci Bearer. Adres bez schematu dostaje schemat z DANACO_API_GATEWAY_SCHEME. Brak wartości oznacza adres złożony z ADDRESS i PORT.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość pusta albo niepoprawna kończy odczyt konfiguracji błędem GATEWAY_URL_EMPTY albo GATEWAY_URL_INVALID.",
    execution: "brak",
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
      "Adres bazowy API, do którego Code CLI wysyła żądania z kluczem albo tokenem. Brak wartości oznacza adres bramy z konfiguracji Code CLI (DANACO_API_GATEWAY_URL albo para ADDRESS i PORT). Adres jest jednym z dwóch dopuszczalnych sposobów połączenia: klucz API albo adres z tokenem.",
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
      "Włącza zastępowanie tokenów, kluczy i nagłówków uwierzytelnienia znacznikiem zamaskowania we wpisach dzienników Code CLI. Wyłączenie jest przeznaczone wyłącznie do diagnostyki w środowisku testowym, ponieważ token nigdy nie powinien trafić do dziennika.",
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
      "Margines w sekundach przed wygaśnięciem tokenu OAuth, od którego Code CLI odświeża token przed wysłaniem żądania. Większy margines zmniejsza ryzyko odrzucenia żądania wygasłym tokenem kosztem częstszego odświeżania.",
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
      "Numer deskryptora pliku, z którego Code CLI odczytuje token przy starcie. Deskryptor pozwala przekazać token bez umieszczania go w środowisku procesu. Wartość musi być nieujemną liczbą całkowitą.",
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
    name: "DANACO_CACHE_AGENT_TTL",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Czas życia znaczników cache z pola cacheTtl definicji agenta. Proces agenta w tle dostaje tę zmienną od Code CLI, gdy definicja agenta ma pole cacheTtl. Wartość ustępuje zmiennym DANACO_CACHE_TTL_FORCE_5M, DANACO_CACHE_TTL_MAIN i DANACO_CACHE_TTL_SUBAGENT oraz ustawieniom, a wartość 1h jest pomijana, gdy konto rozlicza żądania ponad limit (overage). Dopuszczalne wartości to 5m i 1h. Brak wartości oznacza brak nadpisania.",
    effect:
      "Zmiana obowiązuje od następnej sesji Code CLI. Wartość spoza dopuszczalnego zbioru jest ignorowana, jakby nie została ustawiona.",
    execution: "brak",
    allowed: ["5m", "1h"],
  },
  {
    name: "DANACO_CACHE_DISABLED_MODEL_FAMILIES",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Lista fragmentów nazw modeli, dla których cache promptów jest wyłączony. Model jest wyłączony, gdy jego nazwa zawiera którykolwiek niepusty element listy, bez rozróżniania wielkości liter. Pusta lista oznacza, że cache nie jest wyłączony dla żadnego modelu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia wysyłającego żądanie.",
    execution: "brak",
  },
  {
    name: "DANACO_CACHE_ENABLE_1H",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Przełącznik, który włącza czas życia znaczników równy 1h dla żądań, dla których nie rozstrzygnęła wcześniejsza reguła: wymuszenie 5m, zmienne DANACO_CACHE_TTL_MAIN i DANACO_CACHE_TTL_SUBAGENT, ustawienia albo definicja agenta. Po wyłączeniu o czasie życia decydują reguły subskrypcji.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia wysyłającego żądanie.",
    execution: "brak",
  },
  {
    name: "DANACO_CACHE_EXPLAIN",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Przełącznik, który włącza dołączanie uzasadnienia do każdej decyzji planu cache. Uzasadnienie zawiera identyfikator bloku, segment, wybrany czas życia oraz różnicę wartości między długim a krótkim czasem życia. Po wyłączeniu plan nie zawiera uzasadnień.",
    effect:
      "Zmiana obowiązuje od następnego planu cache.",
    execution: "brak",
  },
  {
    name: "DANACO_CACHE_FORK_PIN",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Przełącznik drugiego znacznika cache w wiadomościach wątku: znacznik stoi na przedostatniej wiadomości, która może go nieść, obok znacznika ostatniej wiadomości. Wartość domyślna wynosi false. Domyślnie wznowiona sesja, sesja rozwidlona i kolejne tury mają wyłącznie znacznik ostatniej wiadomości. Znacznik na poziomie żądania (evict_on_complete) i drugi znacznik przy rozbieżności historii mają pierwszeństwo przed przypięciem.",
    effect:
      "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_CACHE_MAX_BREAKPOINTS",
    kind: "number",
    fallback: 4,
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaczników cache, jaką planista może umieścić w jednym żądaniu. Przy polityce oszczędnej faktycznie stosowany limit nie przekracza 2, przy zbalansowanej nie przekracza 3, a przy agresywnej jest równy wartości tej zmiennej.",
    effect:
      "Zmiana obowiązuje od następnego planu cache.",
    execution: "brak",
  },
  {
    name: "DANACO_CACHE_ONE_HOUR_SOURCES",
    kind: "list",
    fallback: ["repl_main_thread*", "sdk", "auto_mode", "memdir_relevance"],
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Lista źródeł zapytań, które są traktowane jak wątek główny przy wyborze czasu życia znacznika cache. Gwiazdka na końcu wzorca oznacza dowolny prefiks, a wzorzec bez gwiazdki wymaga pełnej zgodności nazwy. Źródło resume_cache_warm jest porównywane jako sdk. Źródła spoza listy są traktowane jak podagenty.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia wysyłającego żądanie.",
    execution: "brak",
  },
  {
    name: "DANACO_CACHE_PLANNER",
    kind: "string",
    fallback: "prototype",
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Planista znaczników cache na wiadomościach. Wartość prototype stosuje reguły rozmieszczenia: znacznik na ostatniej wiadomości, która może go nieść, drugi znacznik przy rozbieżności historii i przypięcie punktu rozwidlenia przy włączonej zmiennej DANACO_CACHE_FORK_PIN. Wartość allocator wybiera pozycje w tym samym budżecie znaczników modelem kosztu i stabilności segmentów, z prognozą odstępów między żądaniami. Znaczniki promptu systemowego, czas życia i bety nie zależą od planisty; definicje narzędzi nie dostają znacznika. Panel /cache pokazuje aktywnego planistę i symulację polityk allocatora obok planu z ostatniego żądania.",
    effect:
      "Zmiana obowiązuje od następnej sesji Code CLI. Wartość nieznana jest traktowana jak prototype.",
    execution: "brak",
    allowed: ["prototype", "allocator"],
  },
  {
    name: "DANACO_CACHE_POLICY",
    kind: "string",
    fallback: "balanced",
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Tryb polityki cache, który określa liczbę znaczników umieszczanych w żądaniu. Tryb economical ogranicza ją do 2, tryb balanced do 3, a tryb aggressive pozwala wykorzystać pełny limit wyznaczony zmienną DANACO_CACHE_MAX_BREAKPOINTS.",
    effect:
      "Zmiana obowiązuje od następnego planu cache. Wartość nieznana jest traktowana jak balanced.",
    execution: "brak",
    allowed: ["economical", "balanced", "aggressive"],
  },
  {
    name: "DANACO_CACHE_QUERY_SOURCE",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Źródło zapytań sesji używane przy wyborze czasu życia znaczników cache i porównywane z listą DANACO_CACHE_ONE_HOUR_SOURCES. Brak wartości oznacza źródło repl_main_thread dla wątku głównego oraz agent:<numer> dla procesu agenta w tle z ustawioną zmienną DANACO_AGENT_NUMBER.",
    effect:
      "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_CACHE_ROOT",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Katalog podręczny Code CLI użyty dosłownie. Bez wartości katalog wynika z systemu: w systemie Windows podkatalog danaco-code w katalogu LOCALAPPDATA, w systemie macOS podkatalog danaco-code w katalogu Library/Caches, w pozostałych systemach podkatalog danaco-code w katalogu XDG_CACHE_HOME albo .cache w katalogu domowym.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Dane zapisane w poprzednim katalogu nie są przenoszone.",
    execution: "brak",
  },
  {
    name: "DANACO_CACHE_SIMULATE_PROXY",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Przełącznik, który symuluje serwer pośredni nieobsługujący cache. Po włączeniu planista nie umieszcza znaczników cache w żądaniach, co pozwala sprawdzić zachowanie wykrywania braku pokrycia cache.",
    effect:
      "Zmiana obowiązuje od następnego planu cache.",
    execution: "brak",
  },
  {
    name: "DANACO_CACHE_SUBAGENT_EVICT",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Przełącznik, który w procesie agenta w tle (ustawiona zmienna DANACO_AGENT_NUMBER, sesja niewznowiona) dokłada do każdego żądania z włączonym cache znacznik cache_control na poziomie żądania z polem evict_on_complete oraz betę prompt-caching-evict-2026-05-12. Odrzucenie żądania kodem 400 z opisem evict_on_complete i bety wyłącza wariant do końca sesji, a żądanie jest ponawiane raz bez znacznika i bety. Wątek główny nigdy nie wysyła tego znacznika.",
    effect:
      "Zmiana obowiązuje od następnej sesji Code CLI, w tym od następnego uruchomienia agenta w tle.",
    execution: "brak",
  },
  {
    name: "DANACO_CACHE_TTL_FORCE_5M",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Przełącznik, który wymusza czas życia znaczników równy 5m dla wszystkich źródeł zapytań. Wymuszenie ma pierwszeństwo przed zmiennymi DANACO_CACHE_TTL_MAIN, DANACO_CACHE_TTL_SUBAGENT i DANACO_CACHE_ENABLE_1H, ustawieniami, definicją agenta oraz subskrypcją. Nie obejmuje przypadku, w którym cache jest wyłączony dla modelu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia wysyłającego żądanie.",
    execution: "brak",
  },
  {
    name: "DANACO_CACHE_TTL_LONG",
    kind: "string",
    fallback: "1h",
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Długi czas życia znacznika cache. Planista wybiera go dla znacznika, gdy oczekiwany zysk z odczytów w tym czasie przewyższa zysk przy krótkim czasie życia. Dopuszczalne wartości to 5m i 1h.",
    effect:
      "Zmiana obowiązuje od następnego planu cache. Wartość spoza dopuszczalnego zbioru zostaje zastąpiona wartością domyślną 1h.",
    execution: "brak",
    allowed: ["5m", "1h"],
  },
  {
    name: "DANACO_CACHE_TTL_MAIN",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Czas życia znaczników cache dla żądań wątku głównego, czyli źródeł wymienionych w zmiennej DANACO_CACHE_ONE_HOUR_SOURCES. Wartość ma pierwszeństwo przed ustawieniami, definicją agenta i subskrypcją, a ustępuje wyłącznie zmiennej DANACO_CACHE_TTL_FORCE_5M. Ta sama zmienna w pliku danaco.settings.json jest ustawieniem: wartość środowiska równa wpisowi pliku liczy się jako ustawienie. Dopuszczalne wartości to 5m i 1h. Brak wartości oznacza brak nadpisania.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia wysyłającego żądanie. Wartość spoza dopuszczalnego zbioru jest ignorowana, jakby nie została ustawiona.",
    execution: "brak",
    allowed: ["5m", "1h"],
  },
  {
    name: "DANACO_CACHE_TTL_MESSAGES",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Skrócenie czasu życia znaczników cache w wiadomościach rozmowy oraz znacznika na poziomie żądania. Wartość 5m wymusza 5m niezależnie od czasu bloku systemowego. Brak wartości oznacza ten sam czas co blok systemowy, także 1h. Wydłużenie do 1h nie jest dostępne, bo znacznik 1h za znacznikiem 5m jest odrzucany przez API.",
    effect:
      "Zmiana obowiązuje od następnej sesji Code CLI. Wartość spoza dopuszczalnego zbioru jest ignorowana, jakby nie została ustawiona.",
    execution: "brak",
    allowed: ["5m"],
  },
  {
    name: "DANACO_CACHE_TTL_SHORT",
    kind: "string",
    fallback: "5m",
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Krótki czas życia znacznika cache. Wartość jest używana jako czas zapisu przy wyborze znaczników oraz jako wynik wyboru, gdy krótki czas jest bardziej opłacalny od długiego. Dopuszczalne wartości to 5m i 1h.",
    effect:
      "Zmiana obowiązuje od następnego planu cache. Wartość spoza dopuszczalnego zbioru zostaje zastąpiona wartością domyślną 5m.",
    execution: "brak",
    allowed: ["5m", "1h"],
  },
  {
    name: "DANACO_CACHE_TTL_SUBAGENT",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Cache promptów",
    program: "danaco-code-cli",
    description:
      "Czas życia znaczników cache dla żądań podagentów, czyli źródeł niewymienionych w zmiennej DANACO_CACHE_ONE_HOUR_SOURCES. Wartość ma pierwszeństwo przed ustawieniami, definicją agenta i subskrypcją, a ustępuje wyłącznie zmiennej DANACO_CACHE_TTL_FORCE_5M. Ta sama zmienna w pliku danaco.settings.json jest ustawieniem: wartość środowiska równa wpisowi pliku liczy się jako ustawienie. Dopuszczalne wartości to 5m i 1h. Brak wartości oznacza brak nadpisania.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia wysyłającego żądanie. Wartość spoza dopuszczalnego zbioru jest ignorowana, jakby nie została ustawiona.",
    execution: "brak",
    allowed: ["5m", "1h"],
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
    name: "DANACO_CATALOG_HOST",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Nazwa hosta, z którego pula lokalna maszyn wirtualnych odświeża kopię katalogu wzorców. Bez wartości używana jest zmienna DANACO_NEXUS_HOST, a gdy i jej brak, kopia nie jest odświeżana, bo katalog jest czytany lokalnie.",
    effect:
      "Zmiana obowiązuje od następnego odczytu katalogu wzorców.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_CLI_BIN",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Ścieżka programu Code CLI uruchamianego przez weryfikację dowodów trybu pracy. Bez wartości używana jest ścieżka slotu serwera w profilu server albo bieżący program wykonywalny.",
    effect:
      "Zmiana obowiązuje od następnego odczytu konfiguracji dowodów.",
    execution: "brak",
  },
  {
    name: "DANACO_CODE_CLI_TELEMETRY",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Zmienna nadrzędna włączająca telemetrię Code CLI. Gdy jest ustawiona, jej wartość ma pierwszeństwo przed zmienną DANACO_TELEMETRY_ENABLED. Zmienna DANACO_TELEMETRY_DISABLED wyłącza telemetrię niezależnie od tej zmiennej.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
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
      "Nazwa pliku dziennika obserwacji w katalogu stanu hooków. W bieżącym kodzie żaden moduł nie odczytuje tej wartości, więc zmiana nie wpływa na działanie kontroli.",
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
    fallback: [`${join(dataHome(), "projects", "danaco-code")}${sep}`],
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
    name: "DANACO_COMPUTER_NODES_FILE",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Plik rejestru urządzeń Danaco Official poszerzający wartości wbudowane guarda dostępu do komputera. Bez wartości plik wynika ze slotu serwera w profilu server albo leży w katalogu konfiguracji produktu. Brak pliku oznacza użycie wyłącznie wartości wbudowanych.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia guarda. Brak pliku nie powoduje błędu.",
    execution: "brak",
  },
  {
    name: "DANACO_CONFIG_ROOT",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Katalog konfiguracji Code CLI użyty dosłownie. Bez wartości katalog wynika z systemu: w systemie Windows podkatalog danaco-code w katalogu APPDATA, w systemie macOS podkatalog danaco-code w katalogu Library/Application Support, w pozostałych systemach podkatalog danaco-code w katalogu XDG_CONFIG_HOME albo .config w katalogu domowym.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Pliki zapisane w poprzednim katalogu nie są przenoszone.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_AUTO_COMPACT_ENABLED",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Włącza kompakcję automatyczną rozmowy. Przed każdym żądaniem tury Code CLI porównuje zajętość kontekstu z progiem kompakcji i po jego osiągnięciu zastępuje wcześniejszą część rozmowy streszczeniem. Wartość fałszywa wyłącza kompakcję automatyczną; zajętość na poziomie blokady kończy wtedy turę bez żądania komunikatem „Prompt is too long”. Odpowiada ustawieniu autoCompactEnabled i zmiennej DISABLE_AUTO_COMPACT.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość nierozpoznana jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_AUTO_COMPACT_PCT",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Procent okna efektywnego (okna kompakcji pomniejszonego o rezerwę wyjścia), przy którym zaczyna się kompakcja automatyczna, w zakresie od 1 do 100. Próg jest mniejszą z dwóch wartości: tym procentem okna efektywnego i progiem domyślnym, czyli oknem efektywnym pomniejszonym o DANACO_CONTEXT_COMPACT_HEADROOM_TOKENS. Zmienna nie ma wartości domyślnej; wartość pusta albo spoza zakresu nie zmienia progu. Odpowiada zmiennej CLAUDE_AUTOCOMPACT_PCT_OVERRIDE.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_AUTO_COMPACT_WINDOW",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Rozmiar okna kontekstu w tokenach, od którego liczy się próg kompakcji automatycznej, na przykład 200k, 1m albo 200000. Wartość większa niż okno modelu jest ograniczana do okna modelu, a wartość spoza przedziału od DANACO_CONTEXT_WINDOW_MIN_TOKENS do DANACO_CONTEXT_WINDOW_MAX_TOKENS do granicy przedziału. Przy ustawionym oknie (źródło env) kompakcja automatyczna biegnie przed żądaniem tury po przekroczeniu progu i zachowuje dosłownie ostatnią grupę rund rozmowy. Zmienna nie ma wartości domyślnej; bez niej obowiązuje okno modelu z katalogu modeli, a przy źródle okna auto kompakcję uruchamia dopiero odpowiedź prompt is too long. Odpowiada zmiennej CLAUDE_CODE_AUTO_COMPACT_WINDOW.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość nieczytelna jest pomijana.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_BARE_THOUSANDS_MAX",
    kind: "number",
    fallback: 1000,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Górna granica przedziału, w którym liczba bez przyrostka w ustawieniu okna kompakcji oznacza tysiące tokenów.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_BARE_THOUSANDS_MIN",
    kind: "number",
    fallback: 100,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Dolna granica przedziału, w którym liczba bez przyrostka w ustawieniu okna kompakcji oznacza tysiące tokenów.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_BLOCKED_GAP_TOKENS",
    kind: "number",
    fallback: 3000,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Zapas w tokenach między poziomem blokady a oknem efektywnym modelu, czyli oknem modelu pomniejszonym o rezerwę wyjścia. Zajętość równa albo większa od okna efektywnego modelu pomniejszonego o tę wartość daje poziom blokady.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_BLOCKING_LIMIT_OVERRIDE",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Zajętość kontekstu w tokenach, od której obowiązuje poziom blokady, zamiast wartości wyznaczonej z okna modelu. Przy wyłączonej kompakcji automatycznej albo ustawionym oknie kompakcji poziom blokady kończy turę bez żądania z powodem blocking_limit. Zmienna nie ma wartości domyślnej. Odpowiada zmiennej CLAUDE_CODE_BLOCKING_LIMIT_OVERRIDE.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość nieczytelna albo niedodatnia jest pomijana.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_COMPACT_ENABLED",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Włącza kompakcję rozmowy w każdej postaci: automatycznej, ręcznej poleceniem /compact i metodą compact sesji oraz kompakcji po odpowiedzi „prompt is too long”. Wartość fałszywa wyłącza je wszystkie, a żądanie kompakcji ręcznej kończy się komunikatem o wyłączeniu. Odpowiada zmiennej DISABLE_COMPACT.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość nierozpoznana jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_COMPACT_FAILURE_LIMIT",
    kind: "number",
    fallback: 3,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Liczba kolejnych nieudanych kompakcji automatycznych w jednej pętli zapytania (turze z wiadomości Operatora albo ze zdarzeń), po której kompakcja automatyczna jest wyłączana do końca tej pętli z komunikatem dla Operatora „Could not compact · try /compact” albo „Could not compact · <przyczyna>”. Następna pętla zaczyna licznik od zera, udana kompakcja go zeruje, a odmowa hooka PreCompact nie jest liczona.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
    range: [1, 100],
  },
  {
    name: "DANACO_CONTEXT_COMPACT_HEADROOM_TOKENS",
    kind: "number",
    fallback: 13000,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Zapas w tokenach między progiem kompakcji automatycznej a oknem efektywnym. Próg kompakcji wynosi okno efektywne pomniejszone o tę wartość.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_COMPACT_PTL_RETRIES",
    kind: "number",
    fallback: 3,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Największa liczba ponowień żądania streszczenia po odpowiedzi „prompt is too long”. Przed każdym ponowieniem Code CLI odcina najstarsze rundy rozmowy w liczbie pokrywającej nadwyżkę tokenów podaną w treści błędu. Po wyczerpaniu ponowień kompakcja kończy się komunikatem „Conversation too long”.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
    range: [0, 10],
  },
  {
    name: "DANACO_CONTEXT_COMPACT_RESTORE_FILES",
    kind: "number",
    fallback: 5,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Największa liczba ostatnio czytanych plików, których bieżąca treść wraca do rozmowy po kompakcji. Pliki widoczne w zachowanych wiadomościach oraz pliki instrukcji i pamięci są pomijane. Wartość zero wyłącza przywracanie.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
    range: [0, 50],
  },
  {
    name: "DANACO_CONTEXT_COMPACT_RESTORE_FILE_TOKENS",
    kind: "number",
    fallback: 5000,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Największa liczba tokenów treści jednego pliku przywracanego po kompakcji; plik dłuższy wraca jako nota compact_file_reference odsyłająca do narzędzia Read, bez treści.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_COMPACT_RESTORE_TOTAL_TOKENS",
    kind: "number",
    fallback: 50000,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Największa łączna liczba tokenów treści plików przywracanych po kompakcji.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_DISABLED_1M_WINDOW_TOKENS",
    kind: "number",
    fallback: 200000,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Okno kompakcji w tokenach stosowane, gdy DANACO_CONTEXT_DISABLE_1M_CONTEXT wyłącza okno 1M, a model deklaruje okno większe.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_DISABLE_1M_CONTEXT",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Wyłącza okno kontekstu 1M przy wyznaczaniu okna kompakcji; obowiązuje wtedy okno DANACO_CONTEXT_DISABLED_1M_WINDOW_TOKENS.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość nierozpoznana jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Wyłącza oznaczanie okna modelu nierozpoznanego jako źródła unknown-model przy wyznaczaniu okna kompakcji; okno takiego modelu ma wtedy źródło auto.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość nierozpoznana jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_LONG_WINDOW_TOKENS",
    kind: "number",
    fallback: 1000000,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Rozmiar okna w tokenach uznawanego za długi kontekst przy wyznaczaniu okna kompakcji.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_MICROCOMPACT_IMAGE_TOKENS",
    kind: "number",
    fallback: 2000,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Liczba tokenów przypisywana każdemu obrazowi w wyniku narzędzia przy szacowaniu oszczędności mikrokompakcji. Tekst jest liczony jako cztery znaki na token.",
    effect:
      "Zmiana obowiązuje od następnego powrotu po bezczynności w sesji Code CLI.",
    execution: "brak",
    range: [0, 100000],
  },
  {
    name: "DANACO_CONTEXT_MICROCOMPACT_KEEP_RECENT",
    kind: "number",
    fallback: 5,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Liczba ostatnich wywołań narzędzi, których wyniki mikrokompakcja zostawia bez zmian. Mikrokompakcja działa przy powrocie po bezczynności dłuższej niż DANACO_CONTEXT_TOOL_CLEARING_IDLE_SECONDS, gdy edycja serwera clear_tool_uses_20250919 jest niedostępna: tryb off, odmowa modelu albo odrzucenie pola context_management. Starsze wyniki narzędzi Read, Bash, PowerShell, SearchContent, SearchFile, SearchWeb, Fetch, Edit i Write, także treść wyników narzędzi natywnych w doręczeniach <task-notification>, są zastępowane odnośnikiem do pliku w podkatalogu tool-results katalogu sesji albo tekstem [Old tool result content cleared]. Wartość mniejsza od 1 działa jak 1.",
    effect:
      "Zmiana obowiązuje od następnego powrotu po bezczynności w sesji Code CLI.",
    execution: "brak",
    range: [0, 1000],
  },
  {
    name: "DANACO_CONTEXT_MICROCOMPACT_MIN_SAVED_TOKENS",
    kind: "number",
    fallback: 20000,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Najmniejsza szacowana oszczędność w tokenach, przy której mikrokompakcja czyści stare wyniki narzędzi. Przy mniejszej oszczędności historia rozmowy zostaje bez zmian, a dziennik sesji nie dostaje zdarzenia context.microcompact.",
    effect:
      "Zmiana obowiązuje od następnego powrotu po bezczynności w sesji Code CLI.",
    execution: "brak",
    range: [0, 10000000],
  },
  {
    name: "DANACO_CONTEXT_OUTPUT_RESERVE_TOKENS",
    kind: "number",
    fallback: 20000,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Rezerwa na odpowiedź modelu w tokenach. Okno efektywne to okno kompakcji pomniejszone o mniejszą z dwóch wartości: tę rezerwę i limit wyjścia modelu.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_PRECOMPUTE_ARM_TOKENS",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Zajętość kontekstu w tokenach, od której Code CLI przygotowuje w tle streszczenie do następnej kompakcji, gdy jest mniejsza od progu wyznaczonego przez DANACO_CONTEXT_PRECOMPUTE_BUFFER_FRACTION. Zmienna nie ma wartości domyślnej.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość nieczytelna jest pomijana.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_PRECOMPUTE_BUFFER_FRACTION",
    kind: "number",
    fallback: 0.2,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Udział okna efektywnego wyznaczający próg przygotowania streszczenia w tle: okno efektywne pomniejszone o ten udział, nie więcej niż próg kompakcji. Po osiągnięciu tego progu Code CLI liczy w tle streszczenie dotychczasowej rozmowy, a przy kompakcji (po osiągnięciu progu albo po odpowiedzi prompt is too long przy źródle okna auto) używa go bez drugiego żądania streszczenia.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość spoza przedziału od 0 do 1 jest traktowana jak 0.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_STANDARD_WINDOW_TOKENS",
    kind: "number",
    fallback: 200000,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Standardowe okno kontekstu w tokenach. Przy oknie kompakcji ustawionym zmienną streszczenie w tle jest przygotowywane tylko dla okna co najmniej tej wielkości.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_THRASH_TRIPS",
    kind: "number",
    fallback: 3,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Liczba szybkich ponownych zapełnień kontekstu z rzędu, po której Code CLI kończy turę bez kolejnej kompakcji, z powodem rapid_refill_breaker i komunikatem o zapętleniu kompakcji automatycznej.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_THRASH_TURNS",
    kind: "number",
    fallback: 3,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Liczba rund rozmowy po kompakcji, w których ponowne osiągnięcie progu kompakcji jest liczone jako szybkie ponowne zapełnienie.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_TOOL_CLEARING",
    kind: "string",
    fallback: "on",
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Tryb czyszczenia starych wyników narzędzi po powrocie z bezczynności. Wartość on dokłada do żądań tury pole context_management z edycją clear_tool_uses_20250919 i betę context-management-2025-06-27, a treść wyników narzędzi natywnych w doręczeniach, której edycja serwera nie obejmuje, czyści Code CLI według DANACO_CONTEXT_TOOL_CLEARING_KEEP i DANACO_CONTEXT_TOOL_CLEARING_CLEAR_AT_LEAST_TOKENS; odmowa modelu albo odrzucenie pola przez API wyłącza edycję, ponawia żądanie bez niej i uruchamia mikrokompakcję. Wartość shadow zapisuje plan edycji w dzienniku sesji jako zdarzenie context.tool_clearing bez wysyłania pola. Wartość off nie wysyła pola i czyści wyniki mikrokompakcją po stronie Code CLI.",
    effect:
      "Zmiana obowiązuje od następnego powrotu po bezczynności w sesji Code CLI. Wartość nierozpoznana działa jak on.",
    execution: "brak",
    allowed: ["on", "shadow", "off"],
  },
  {
    name: "DANACO_CONTEXT_TOOL_CLEARING_CLEAR_AT_LEAST_TOKENS",
    kind: "number",
    fallback: 20000,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Wartość clear_at_least edycji clear_tool_uses_20250919: najmniejsza liczba tokenów wejścia, którą serwer musi zwolnić, aby wyczyścić wyniki narzędzi.",
    effect:
      "Zmiana obowiązuje od następnego żądania tury po powrocie z bezczynności.",
    execution: "brak",
    range: [0, 10000000],
  },
  {
    name: "DANACO_CONTEXT_TOOL_CLEARING_IDLE_SECONDS",
    kind: "number",
    fallback: 3900,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Odstęp w sekundach od ostatniej odpowiedzi modelu, po którym żądanie tury jest powrotem z bezczynności. Wartość domyślna przekracza godzinny czas życia cache promptu, więc czyszczenie wyników nie unieważnia ważnego prefiksu.",
    effect:
      "Zmiana obowiązuje od następnego żądania tury.",
    execution: "brak",
    range: [1, 604800],
  },
  {
    name: "DANACO_CONTEXT_TOOL_CLEARING_KEEP",
    kind: "number",
    fallback: 12,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Liczba ostatnich wywołań narzędzi zachowywanych przez edycję clear_tool_uses_20250919 (pole keep). Próg wyzwolenia edycji (pole trigger) wynosi tę wartość powiększoną o 15.",
    effect:
      "Zmiana obowiązuje od następnego żądania tury po powrocie z bezczynności.",
    execution: "brak",
    range: [0, 1000],
  },
  {
    name: "DANACO_CONTEXT_WARN_GAP_TOKENS",
    kind: "number",
    fallback: 20000,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Zapas w tokenach między poziomem ostrzeżenia a progiem kompakcji, a przy wyłączonej kompakcji automatycznej między poziomem ostrzeżenia a oknem efektywnym.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_WINDOW_ENV_PREVIEW_CHARS",
    kind: "number",
    fallback: 32,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków wartości DANACO_CONTEXT_AUTO_COMPACT_WINDOW przytaczana w komunikacie o wartości nieczytelnej albo spoza zakresu.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_WINDOW_MAX_TOKENS",
    kind: "number",
    fallback: 1000000,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Górna granica okna kompakcji ustawianego zmienną DANACO_CONTEXT_AUTO_COMPACT_WINDOW.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CONTEXT_WINDOW_MIN_TOKENS",
    kind: "number",
    fallback: 100000,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Dolna granica okna kompakcji ustawianego zmienną DANACO_CONTEXT_AUTO_COMPACT_WINDOW.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_CRYPTO_ALGORITHMS",
    kind: "list",
    fallback: ["ed25519"],
    tab: "Code CLI / Kryptografia",
    program: "danaco-code-cli",
    description:
      "Lista schematów podpisu akceptowanych przy weryfikacji: ed25519, openpgp, ssh. Wartości nierozpoznane są pomijane, a pusta lista po odfiltrowaniu daje wyłącznie schemat ed25519. Podpis w schemacie spoza listy jest odrzucany jako niezaufany.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_CRYPTO_COMMIT_VERIFY_POLICY",
    kind: "string",
    fallback: "off",
    tab: "Code CLI / Kryptografia",
    program: "danaco-code-cli",
    description:
      "Polityka reakcji na wynik weryfikacji podpisów rewizji git. Wartość off nie egzekwuje niczego, warn zgłasza rewizje bez zaufanego podpisu, a require blokuje operację dla rewizji bez zaufanego podpisu. Polityka działa wyłącznie przy włączonym DANACO_CRYPTO_VERIFY_ENABLED.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
    allowed: ["off", "warn", "require"],
  },
  {
    name: "DANACO_CRYPTO_DIGEST",
    kind: "string",
    fallback: "sha256",
    tab: "Code CLI / Kryptografia",
    program: "danaco-code-cli",
    description:
      "Algorytm skrótu stosowany przez warstwę kryptografii przy sumach kontrolnych wydań i odciskach kluczy. Wartość nierozpoznana jest zastępowana wartością sha256.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_CRYPTO_GPG_BIN",
    kind: "string",
    fallback: "gpg",
    tab: "Code CLI / Kryptografia",
    program: "danaco-code-cli",
    description:
      "Nazwa lub ścieżka programu gpg używanego do weryfikacji i tworzenia podpisów OpenPGP w izolowanym katalogu kluczy. Brak programu powoduje degradację zgodnie z polityką weryfikacji.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_CRYPTO_KEYCHAIN_BACKEND",
    kind: "string",
    fallback: "auto",
    tab: "Code CLI / Kryptografia",
    program: "danaco-code-cli",
    description:
      "Backend składu poświadczeń. Wartość auto wybiera skład systemowy właściwy dla platformy (macOS, Windows, libsecret), a platformę nierozpoznaną sprowadza do pliku. Wartość file wymusza skład plikowy z prawami 0600. Magazyn poświadczeń uwierzytelniania korzysta ze składu systemowego wyłącznie wtedy, gdy zmienna jest ustawiona jawnie.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
    allowed: ["auto", "file", "macos", "windows", "libsecret"],
  },
  {
    name: "DANACO_CRYPTO_KEYCHAIN_FILE_PATH",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Kryptografia",
    program: "danaco-code-cli",
    description:
      "Ścieżka pliku składu poświadczeń dla backendu plikowego oraz dla szyfrogramu na platformie Windows. Brak wartości oznacza plik keychain.json w katalogu danych Code CLI.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_CRYPTO_KEYCHAIN_SERVICE",
    kind: "string",
    fallback: "danaco-code",
    tab: "Code CLI / Kryptografia",
    program: "danaco-code-cli",
    description:
      "Nazwa usługi, pod którą sekrety są zapisywane w składzie poświadczeń systemu. Zmiana nazwy sprawia, że wcześniej zapisane sekrety przestają być widoczne dla Code CLI.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_CRYPTO_PLUGIN_VERIFY_POLICY",
    kind: "string",
    fallback: "off",
    tab: "Code CLI / Kryptografia",
    program: "danaco-code-cli",
    description:
      "Polityka reakcji na wynik weryfikacji podpisu wtyczek. Wartość off nie egzekwuje niczego, warn zgłasza wtyczkę bez zaufanego podpisu, a require odmawia załadowania takiej wtyczki.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
    allowed: ["off", "warn", "require"],
  },
  {
    name: "DANACO_CRYPTO_RELEASE_VERIFY_POLICY",
    kind: "string",
    fallback: "off",
    tab: "Code CLI / Kryptografia",
    program: "danaco-code-cli",
    description:
      "Polityka reakcji na wynik weryfikacji integralności i podpisu wydania Code CLI. Wartość off nie egzekwuje niczego, warn zgłasza wydanie bez zaufanego podpisu, a require przerywa uruchomienie takiego wydania.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
    allowed: ["off", "warn", "require"],
  },
  {
    name: "DANACO_CRYPTO_SIGN_ALGORITHM",
    kind: "string",
    fallback: "ed25519",
    tab: "Code CLI / Kryptografia",
    program: "danaco-code-cli",
    description:
      "Schemat podpisu rewizji i wydań tworzonych przez Code CLI. Schematy openpgp i ssh korzystają z natywnego podpisywania narzędzia git, a schemat ed25519 dopisuje podpis kluczem ze składu poświadczeń. Wartość nierozpoznana jest zastępowana wartością ed25519.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
    allowed: ["ed25519", "openpgp", "ssh"],
  },
  {
    name: "DANACO_CRYPTO_SIGN_KEY_ID",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Kryptografia",
    program: "danaco-code-cli",
    description:
      "Identyfikator klucza podpisującego rewizje i wydania: nazwa konta klucza prywatnego w składzie poświadczeń dla schematu ed25519, identyfikator klucza dla openpgp albo ścieżka klucza dla ssh. Brak wartości oznacza, że podpisywanie nie jest wymuszane.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_CRYPTO_SSH_KEYGEN_BIN",
    kind: "string",
    fallback: "ssh-keygen",
    tab: "Code CLI / Kryptografia",
    program: "danaco-code-cli",
    description:
      "Nazwa lub ścieżka programu ssh-keygen używanego do weryfikacji i tworzenia podpisów SSH (polecenia -Y verify i -Y sign) z listą allowed_signers zbudowaną z magazynu zaufanych kluczy.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_CRYPTO_TRUSTED_KEYS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Kryptografia",
    program: "danaco-code-cli",
    description:
      "Lista zaufanych kluczy publicznych podana wprost: każdy element jest kluczem publicznym w formacie PEM, OpenPGP albo SSH. Klucze z tej listy łączą się z kluczami z katalogu DANACO_CRYPTO_TRUSTED_KEYS_DIR.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_CRYPTO_TRUSTED_KEYS_DIR",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Kryptografia",
    program: "danaco-code-cli",
    description:
      "Katalog z plikami zaufanych kluczy publicznych (PEM, OpenPGP, SSH). Brak wartości oznacza, że źródłem zaufania jest wyłącznie lista DANACO_CRYPTO_TRUSTED_KEYS.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_CRYPTO_VERIFY_ENABLED",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Kryptografia",
    program: "danaco-code-cli",
    description:
      "Włącza weryfikację podpisów rewizji, wydań i wtyczek. Przy wartości false żadna weryfikacja nie jest uruchamiana, a polityki DANACO_CRYPTO_*_VERIFY_POLICY nie mają skutku.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_DATA_ROOT",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Katalog danych Code CLI użyty dosłownie. Bez wartości katalog wynika z systemu: w systemie Windows podkatalog danaco-code w katalogu APPDATA, w systemie macOS podkatalog danaco-code w katalogu Library/Application Support, w pozostałych systemach podkatalog danaco-code w katalogu XDG_DATA_HOME albo .local/share w katalogu domowym.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Dane zapisane w poprzednim katalogu nie są przenoszone.",
    execution: "brak",
  },
  {
    name: "DANACO_DELIVERY_DIRS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Dostarczanie do użytkownika",
    program: "danaco-code-cli",
    description:
      "Katalogi, z których narzędzia SendFile i SendUserFile mogą dostarczać pliki użytkownikowi; ścieżki rozdziela przecinek. Pusta wartość oznacza wyłącznie katalog roboczy sesji. Plik spoza wymienionych katalogów jest odrzucany.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_DELIVERY_MAX_BYTES",
    kind: "number",
    fallback: 26214400,
    tab: "Code CLI / Dostarczanie do użytkownika",
    program: "danaco-code-cli",
    description:
      "Największy rozmiar pliku dostarczanego użytkownikowi w bajtach. Większy plik jest odrzucany. Wartość niedodatnia jest zastępowana wartością domyślną, czyli 25 MiB.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_DELIVERY_MAX_MESSAGE_CHARS",
    kind: "number",
    fallback: 20000,
    tab: "Code CLI / Dostarczanie do użytkownika",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków wiadomości przekazywanej użytkownikowi narzędziem SendUserMessage. Dłuższa wiadomość jest odrzucana jako błędny argument. Wartość niedodatnia jest zastępowana wartością domyślną.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_DELIVERY_MODE",
    kind: "string",
    fallback: "local",
    tab: "Code CLI / Dostarczanie do użytkownika",
    program: "danaco-code-cli",
    description:
      "Tryb dostarczania plików użytkownikowi: local składa kopię w katalogu wyjściowym, remote przekazuje zawartość klientowi sesji żądaniem user_delivery. W sesji usługi tryb nieustawiony kieruje plik najpierw do klienta, a przy jego niepowodzeniu do katalogu wyjściowego; wartość local pomija klienta.",
    allowed: ["local", "remote"],
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_DELIVERY_OUTBOX",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Dostarczanie do użytkownika",
    program: "danaco-code-cli",
    description:
      "Katalog wyjściowy transportu lokalnego, w którym lądują pliki dostarczane użytkownikowi. Pusta wartość oznacza podkatalog outbox katalogu sesji. Istniejące pliki nie są nadpisywane, a kolizja nazw skutkuje nadaniem numeru.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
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
    kind: "string",
    fallback: null,
    tab: "Code CLI / Kontekst",
    program: "danaco-code-cli",
    description:
      "Dawny próg kompakcji automatycznej w tokenach. Code CLI go nie stosuje: próg wynika z okna kontekstu modelu, DANACO_CONTEXT_AUTO_COMPACT_WINDOW i DANACO_CONTEXT_AUTO_COMPACT_PCT. Ustawiona wartość daje na starcie sesji komunikat dla Operatora ze zmiennymi zastępczymi i zdarzenie context.window_notice w dzienniku sesji.",
    effect:
      "Brak wpływu na kompakcję; komunikat pojawia się od następnej sesji, dopóki zmienna jest ustawiona.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_COMPACT_MAX_TOKENS",
    kind: "number",
    fallback: 16000,
    tab: "Code CLI / Pętla rozmowy",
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
    fallback: "",
    tab: "Code CLI / Pętla rozmowy",
    program: "danaco-code-cli",
    description:
      "Treść główna promptu streszczenia kompakcji, zastępująca treść domyślną (dziewięć sekcji, blok <analysis> i blok <summary>). Code CLI otacza ją zakazem wywołań narzędzi, dopisuje brakujące noty o zachowaniu ograniczeń bezpieczeństwa i o rolach wiadomości oraz instrukcje dodatkowe z żądania kompakcji i hooków PreCompact. Odpowiedź musi zawierać blok <summary>. Wartość pusta oznacza treść domyślną.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_MAX_TOKENS",
    kind: "number",
    fallback: 8192,
    tab: "Code CLI / Pętla rozmowy",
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
    tab: "Code CLI / Pętla rozmowy",
    program: "danaco-code-cli",
    description:
      "Największa liczba tur, czyli żądań do modelu, którą Code CLI wykonuje w odpowiedzi na jedną wiadomość operatora. Po wyczerpaniu limitu pętla kończy się z powodem osiągnięcia maksymalnej liczby tur. Wartość zero albo ujemna powoduje zakończenie przed pierwszym żądaniem. Limit z argumentu wywołania usługi ma pierwszeństwo przed tą zmienną.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną albo pusta jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_MODEL",
    kind: "string",
    fallback: "claude-haiku-4-5",
    tab: "Code CLI / Pętla rozmowy",
    program: "danaco-code-cli",
    description:
      "Nazwa modelu po stronie dostawcy, której Code CLI używa w nowej sesji, gdy nie wskazano modelu argumentem --model ani modelu zapisanego w historii wznawianej sesji. Pusta wartość oznacza użycie wartości domyślnej.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Code CLI nie sprawdza poprawności nazwy, a nazwa nieznana dostawcy powoduje błąd odpowiedzi interfejsu API przy pierwszym żądaniu.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_RESUME_INTERRUPTED_TURN",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli",
    description:
      "Wartość true: Code CLI uruchamia turę kontynuacji od razu po wznowieniu sesji z turą przerwaną końcem procesu (terminal, wydruk, usługa, /resume), jak flaga --reply-on-resume. Wartość false: wiadomość kontynuacji dołącza do pierwszej tury, którą zaczyna wiadomość Operatora albo zdarzenie zadania w tle; model nie działa bez polecenia.",
    effect:
      "Zmiana obowiązuje od następnego wznowienia sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_RESUME_INTERRUPTED_TURN_MAX_AGE_MS",
    kind: "number",
    fallback: 0,
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli",
    description:
      "Największy wiek w milisekundach ostatniego wpisu rozmowy, przy którym Code CLI kontynuuje przy wznowieniu turę przerwaną końcem procesu. Wartość 0 oznacza brak limitu. Wartość ujemna albo nieliczbowa daje limit 3600000 ms. Tura starsza niż limit nie jest kontynuowana, a wywołania narzędzi bez wyniku dostają wyniki zastępcze.",
    effect:
      "Zmiana obowiązuje od następnego wznowienia sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_RESUME_PROMPT",
    kind: "string",
    fallback: "Continue from where you left off.",
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli",
    description:
      "Treść wiadomości kontynuacji, którą Code CLI dokłada na końcu historii przy wznowieniu sesji z turą przerwaną końcem procesu. Wiadomość trafia do transkryptu jako wpis user z polem isMeta i źródłem continuation. Pusta wartość oznacza użycie wartości domyślnej.",
    effect:
      "Zmiana obowiązuje od następnego wznowienia sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_REWIND_REQUEST_MAX_AGE_MS",
    kind: "number",
    fallback: 1800000,
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli",
    description:
      "Najdłuższy czas w milisekundach od odczytu żądania rewind_conversation trybu usługi do jego wykonania. Żądanie przechowane dłużej, na przykład za trwającą turą, jest odrzucane z powodem expired. Wartość 0 wyłącza limit; wartość ujemna jest traktowana jak 0.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_SESSIONS_ROOT",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli",
    description:
      "Katalog nadrzędny katalogów sesji z prawami 0700. Code CLI tworzy w nim podkatalog o nazwie równej identyfikatorowi sesji, a przy wznawianiu sesji szuka w nim podkatalogu wznawianej sesji. Zmienna nie ma wartości domyślnej; gdy jest pusta, używany jest katalog .danaco/sessions w katalogu domowym użytkownika.",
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
      "Katalog, w którym Code CLI zapisuje dane nowej sesji, w tym transkrypt i dziennik zdarzeń. Code CLI tworzy go wraz z katalogami nadrzędnymi z prawami 0700 oraz dowiązanie symboliczne do niego w katalogu określonym zmienną DANACO_ENGINE_SESSIONS_ROOT pod nazwą będącą identyfikatorem sesji. Zmienna nie ma wartości domyślnej; gdy jest pusta, katalog sesji powstaje w katalogu określonym zmienną DANACO_ENGINE_SESSIONS_ROOT. Przy wznawianiu i rozwidleniu sesji zmienna jest pomijana. Katalog wskazany przez hooki sesji (zmienna DANACO_SESSION) zastępuje po przyjęciu pierwszej wiadomości katalog roboczy narzędzi; transkrypt i dziennik zdarzeń zostają w katalogu sesji.",
    effect:
      "Zmiana obowiązuje od następnej nowej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_SYSTEM_PROMPT",
    kind: "string",
    fallback: "You are Danaco Agent, the coding agent of Danaco Code. Use the available tools to inspect and change files and run commands. Every built-in tool call returns at once with a work-N receipt and runs in the background; its result is delivered into the conversation automatically, so never poll, wait or sleep for a result: continue with other work or end the turn. A delivered result holds up to 1000 characters by default and the full result is kept in a file in the session directory. The full schema and skill of a tool are delivered on its first call. Answer concisely and report what you did.",
    tab: "Code CLI / Pętla rozmowy",
    program: "danaco-code-cli",
    description:
      "Treść bazowego polecenia systemowego wysyłanego do modelu w każdym żądaniu. Code CLI dołącza do niej po pustym wierszu katalog roboczy i nazwę platformy. To samo polecenie jest używane w żądaniu kompaktacji historii. Pusta wartość oznacza użycie wartości domyślnej.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_ENGINE_TOOL_RESULT_MAX_CHARS",
    kind: "number",
    fallback: 100000,
    tab: "Code CLI / Pętla rozmowy",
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
    fallback: "transcript.jsonl",
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli",
    description:
      "Nazwa pliku transkryptu w katalogu sesji: wiersze JSON dopisywane na końcu pliku z prawami 0600, po jednym wpisie rozmowy albo metadanych w wierszu, połączone polami uuid i parentUuid. Wartość bez rozszerzenia .jsonl albo ze znakiem / oznacza użycie wartości domyślnej. Sesja bez transkryptu z zapisem history.json w wersji 1 albo 2 dostaje transkrypt przy pierwszym wznowieniu, a tytuł z wersji 2 przechodzi do wpisu custom-title; plik history.json pozostaje bez zmian.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wznowienie sesji szuka pliku o tej nazwie, a bez niego pliku history.json; brak obu kończy się błędem No conversation found with session ID.",
    execution: "brak",
  },
  {
    name: "DANACO_GUARDS_MODE",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Tryb guardów zakładających infrastrukturę serwera: enforce odrzuca wywołanie, warn zamienia odmowę na ostrzeżenie. Bez wartości w profilu server obowiązuje enforce, a w profilu standalone warn.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia guarda.",
    execution: "brak",
    allowed: ["enforce", "warn"],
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
    name: "DANACO_HOOKS_STATE",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Katalog stanu hooków. Brak wartości oznacza podkatalog danaco-hook-state w katalogu konfiguracji konta. Ścieżka jest sprowadzana do postaci kanonicznej.",
    effect:
      "Zmiana obowiązuje od następnego odczytu stanu hooków.",
    execution: "brak",
  },
  {
    name: "DANACO_HOOK_HARD_KILL_ON_BUDGET",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Hooki",
    program: "danaco-code-cli",
    description:
      "Określa skutek przekroczenia limitu czasu przez handler hooka. Przy wartości prawdziwej przekroczenie limitu kończy łańcuch handlerów odmową z komunikatem o przekroczonym limicie. Przy wartości fałszywej handler, który przekroczył limit, jest pomijany, a łańcuch przechodzi do następnego handlera.",
    effect:
      "Zmiana obowiązuje od następnego zdarzenia hooka.",
    execution: "brak",
  },
  {
    name: "DANACO_HOST_NEXUS_NAME",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Nazwa pierwszego serwera we wspólnym haśle guarda hasła. Bez wartości w profilu server obowiązuje nazwa historyczna serwera, a w profilu standalone nazwa jest pusta, więc guard nie zakłada serwera.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia guarda hasła.",
    execution: "brak",
  },
  {
    name: "DANACO_HOST_NEXUS_ROOT",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Katalog główny danych pierwszego serwera: pod nim leżą konfiguracja, katalog programów, usługi i dane podręczne. Bez wartości w profilu server obowiązuje wartość historyczna, a w profilu standalone slot jest pusty i guardy nie zakładają infrastruktury serwera.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia hooka.",
    execution: "brak",
  },
  {
    name: "DANACO_HOST_SERVER_ROOT",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Katalog główny danych drugiego serwera. Bez wartości w profilu server obowiązuje wartość historyczna, a w profilu standalone slot jest pusty.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia hooka.",
    execution: "brak",
  },
  {
    name: "DANACO_INFRA_MARKER",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Ścieżka pliku lub katalogu, którego istnienie potwierdza infrastrukturę Danaco przy automatycznym wyborze profilu. Bez wartości infrastruktura nie jest wykrywana i profil automatyczny to standalone.",
    effect:
      "Zmiana obowiązuje od następnego rozstrzygnięcia profilu.",
    execution: "brak",
  },
  {
    name: "DANACO_KNOWN_SERVERS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Lista nazw serwerów Danaco rozdzielona przecinkami. Profil server wybierany automatycznie wymaga, aby nazwa hosta należała do listy i istniała infrastruktura wskazana przez DANACO_INFRA_MARKER. Lista określa też serwery obsługiwane przez launcher.",
    effect:
      "Zmiana obowiązuje od następnego rozstrzygnięcia profilu.",
    execution: "brak",
  },
  {
    name: "DANACO_LIFECYCLE_END_ENABLE",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Cykl życia rozmowy",
    program: "danaco-code-cli",
    description:
      "Zezwala narzędziu EndConversation na zakończenie rozmowy. Po wyłączeniu narzędzie odrzuca wywołanie błędem disabled, a sesja trwa dalej.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_LIFECYCLE_TEXT_LIMIT",
    kind: "number",
    fallback: 2000,
    tab: "Code CLI / Cykl życia rozmowy",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków pojedynczego pola tekstowego narzędzi ProposeGoal, WrapUp i EndConversation, na przykład celu, uzasadnienia, podsumowania albo wiadomości końcowej. Wartość spoza zakresu od 1 do 20000 jest zastępowana wartością domyślną.",
    range: [1, 20000],
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_ALLOW_LOCAL_FILES",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Zezwala na ładowanie plików instrukcji lokalnych o nazwie wskazanej przez DANACO_MEMORY_LOCAL_INSTRUCTIONS_FILE. Po wyłączeniu pliki typu Local nie są wczytywane.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość nierozpoznana jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_ALLOW_PROJECT_FILES",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Zezwala na ładowanie plików instrukcji, plików dodatkowych i reguł z katalogów projektu oraz z dodatkowych katalogów. Po wyłączeniu pliki typu Project nie są wczytywane.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość nierozpoznana jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_ALLOW_USER_FILES",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Zezwala na ładowanie plików instrukcji i reguł z katalogu konfiguracji użytkownika. Po wyłączeniu pliki typu User nie są wczytywane.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość nierozpoznana jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_AUTO_ENABLED",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Włącza pamięć automatyczną. Wartość prawdziwa ustawia tryb początkowy pamięci na włączony, a wartość fałszywa na wyłączony. W trybie wyłączonym zapisy wpisów pamięci są odrzucane, a wyciąg automatyczny po turze nie jest wykonywany.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość nierozpoznana jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_CONFIG_DIR_NAME",
    kind: "string",
    fallback: ".danaco",
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Nazwa podkatalogu konfiguracji w katalogu projektu. Code CLI szuka w nim pliku instrukcji, plików dodatkowych oraz katalogu reguł wskazanego przez DANACO_MEMORY_RULES_DIR_NAME.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_CONTENT_LIMIT_MIN_CHARS",
    kind: "number",
    fallback: 40000,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Najmniejsza wartość limitu treści pojedynczego pliku instrukcji, wyrażona w znakach. Limit wynosi tyle, ile większa z dwóch wartości: ta zmienna oraz iloczyn rozmiaru okna kontekstu modelu w tokenach, DANACO_MEMORY_CONTENT_LIMIT_WINDOW_RATIO i liczby znaków na token (4 dla rodzin claude-3, opus-4-0 do opus-4-6, sonnet-4-0 do sonnet-4-6 i haiku-4-5, także z przedrostkiem danaco-, oraz 3 dla pozostałych modeli). Raport limitów wskazuje pliki, które ten limit przekraczają.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_CONTENT_LIMIT_WINDOW_RATIO",
    kind: "number",
    fallback: 0.05,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Udział okna kontekstu modelu, wyrażony jako ułamek, służący do wyznaczenia limitu treści pojedynczego pliku instrukcji. Iloczyn rozmiaru okna w tokenach, tej wartości i liczby znaków na token (4 albo 3, zależnie od rodziny modelu) jest porównywany z DANACO_MEMORY_CONTENT_LIMIT_MIN_CHARS, a obowiązuje większa z tych dwóch liczb; przy oknie 200000 i 4 znakach na token limit wynosi 40000 znaków, przy oknie 1000000 — 200000 znaków.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_DIR",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Katalog pamięci automatycznej z plikiem indeksu MEMORY.md i plikami wpisów. Wartość pusta oznacza katalog domyślny <katalog domowy>/.danaco/projects/<klucz projektu>/memory, w którym klucz projektu to bezwzględna ścieżka kanonicznego korzenia repozytorium git katalogu, w którym sesja startuje (dla dodatkowego drzewa roboczego git — korzenia repozytorium głównego, poza repozytorium — samego katalogu), ze znakami spoza liter i cyfr zastąpionymi znakiem minus. Pliki z tego katalogu nie wracają do rozmowy jako ostatnio czytane pliki po kompakcji.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_ENTRY_MAX_BYTES",
    kind: "number",
    fallback: 102400,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Największy rozmiar pojedynczego wpisu pamięci. Przy zapisie pliku pamięci limit jest liczony w bajtach treści, a wpis o większej treści jest odrzucany z przyczyną zbyt dużej zawartości. W magazynie wpisów pamięci sesji ta sama wartość ogranicza długość tekstu wpisu liczoną w znakach.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_EXCLUDES",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Lista wzorców ścieżek, rozdzielonych przecinkami, których pliki instrukcji są pomijane. We wzorcu znak * zastępuje dowolny ciąg znaków poza separatorem katalogów, znak ** zastępuje dowolny ciąg znaków łącznie z separatorami, a znak ? zastępuje jeden znak poza separatorem. Wzorzec jest dopasowywany do pełnej ścieżki pliku. Wykluczenia dotyczą wyłącznie plików typu User, Project i Local. Pusta wartość oznacza brak wykluczeń.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_EXTRACT_DRAIN_MS",
    kind: "number",
    fallback: 60000,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Najdłuższy czas w milisekundach, przez który zamknięcie sesji Code CLI w trybie -p i w trybie usługi czeka na wyciąg pamięci automatycznej w toku, także na przebieg końcowy po koalescencji. Po tym czasie wyciąg jest przerywany, a wpisy zapisane do tej chwili zostają w katalogu pamięci. Sesja terminala przerywa wyciąg w toku od razu. Wartość 0 przerywa wyciąg od razu.",
    effect:
      "Zmiana obowiązuje od następnej sesji Code CLI. Wartość ujemna jest traktowana jak 0, a wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_EXTRACT_ENABLED",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Włącza wyciąg pamięci automatycznej po turze wątku głównego: żądanie w tle z prefiksem tury i poleceniem wyciągu zapisuje wpisy w katalogu pamięci. Wyciąg działa wyłącznie w trybie pamięci on i nie wstrzymuje kolejnej tury.",
    effect:
      "Zmiana obowiązuje od następnej sesji Code CLI. Wartość nierozpoznana jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_EXTRACT_EVERY_TURNS",
    kind: "number",
    fallback: 1,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Co ile tur wątku głównego uruchamiany jest wyciąg pamięci automatycznej. Tura, w której agent sam zapisał do katalogu pamięci, nie uruchamia wyciągu.",
    effect:
      "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
    range: [1, 1000],
  },
  {
    name: "DANACO_MEMORY_EXTRACT_MAX_TURNS",
    kind: "number",
    fallback: 5,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Największa liczba tur modelu w jednym wyciągu pamięci automatycznej.",
    effect:
      "Zmiana obowiązuje od następnego wyciągu.",
    execution: "brak",
    range: [1, 100],
  },
  {
    name: "DANACO_MEMORY_EXTRA_INSTRUCTION_FILES",
    kind: "list",
    fallback: ["AGENTS.md"],
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Lista nazw dodatkowych plików instrukcji, rozdzielonych przecinkami. Każda nazwa jest wyszukiwana w katalogu projektu i w jego podkatalogu konfiguracji, po pliku głównym, i jest ładowana jako instrukcja projektu. Pusta wartość oznacza brak plików dodatkowych.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_INCLUDE_EXTERNAL",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Zezwala na ładowanie plików importowanych spoza katalogów projektu oraz plików instrukcji użytkownika będących dowiązaniami symbolicznymi lub mającymi więcej niż jedno dowiązanie twarde. Przy wartości fałszywej takie pliki są pomijane i wykazywane jako wstrzymane.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość nierozpoznana jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_INDEX_ENTRY_MAX_CHARS",
    kind: "number",
    fallback: 150,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Największa długość jednego wiersza indeksu pamięci automatycznej tworzonego przy zapisie wpisu, wyrażona w znakach. Dłuższy wiersz jest skracany i kończony wielokropkiem. Wartość jest również podawana w ostrzeżeniu o obcięciu indeksu jako zalecana długość wiersza.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_INDEX_FILE",
    kind: "string",
    fallback: "MEMORY.md",
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Nazwa pliku indeksu w katalogu pamięci automatycznej. Plik o tej nazwie jest odczytywany jako indeks z obcięciem według limitów DANACO_MEMORY_INDEX_MAX_LINES i DANACO_MEMORY_INDEX_MAX_BYTES, a przy zapisie nowego wpisu pamięci jest do niego dopisywany wskaźnik na plik tematyczny.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_INDEX_MAX_BYTES",
    kind: "number",
    fallback: 25000,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Największy rozmiar indeksu pamięci automatycznej wczytywanego do kontekstu, wyrażony w bajtach. Treść ponad limit jest odcinana po ostatnim końcu wiersza mieszczącym się w limicie, a do wczytanej treści jest dołączane ostrzeżenie.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_INDEX_MAX_LINES",
    kind: "number",
    fallback: 200,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Największa liczba wierszy indeksu pamięci automatycznej wczytywanych do kontekstu. Wiersze ponad limit są odcinane, a do wczytanej treści jest dołączane ostrzeżenie wskazujące miejsce odcięcia.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_INSTRUCTIONS_ENABLED",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Włącza ładowanie plików instrukcji. Po wyłączeniu Code CLI nie wczytuje żadnych plików instrukcji, a wynik ładowania jest pusty. Rozpoznawane wartości to 1, true, yes, on oraz 0, false, no, off.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość nierozpoznana jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_INSTRUCTIONS_FILE",
    kind: "string",
    fallback: "DANACO.md",
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Nazwa pliku instrukcji, który Code CLI wyszukuje w katalogach projektu, w katalogu konfiguracji użytkownika oraz w katalogu zarządzanym. W katalogach projektu plik jest szukany bezpośrednio w katalogu i w jego podkatalogu konfiguracji wskazanym przez DANACO_MEMORY_CONFIG_DIR_NAME.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_LOCAL_INSTRUCTIONS_FILE",
    kind: "string",
    fallback: "DANACO.local.md",
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Nazwa pliku instrukcji lokalnych, który Code CLI wyszukuje w każdym katalogu łańcucha od korzenia projektu do katalogu roboczego oraz w dodatkowych katalogach. Plik jest ładowany jako instrukcja typu Local, o ile nie zabrania tego DANACO_MEMORY_ALLOW_LOCAL_FILES.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_MAX_FILES",
    kind: "number",
    fallback: 1000,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Największa liczba niepustych plików instrukcji wczytywanych w jednym ładowaniu, łącznie z importami i regułami. Po wyczerpaniu tej liczby kolejne pliki nie są wczytywane i są wykazywane jako wstrzymane z przyczyną wyczerpania budżetu plików.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_MAX_FILE_BYTES",
    kind: "number",
    fallback: 4194304,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Największy rozmiar pojedynczego pliku instrukcji w bajtach. Plik większy od tej wartości nie jest wczytywany i jest wykazywany jako wstrzymany wraz z podaniem przekroczonego limitu.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_MAX_IMPORT_DEPTH",
    kind: "number",
    fallback: 5,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Największa głębokość zagnieżdżenia importów plików instrukcji. Plik główny ma głębokość 0, a plik, którego głębokość jest równa tej wartości albo ją przekracza, nie jest wczytywany.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_PATH_MAX_BYTES",
    kind: "number",
    fallback: 1024,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Największa długość ścieżki wpisu pamięci automatycznej w bajtach UTF-8. Dłuższa ścieżka jest odrzucana przy zapisie wpisu.",
    effect:
      "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
    range: [1, 65536],
  },
  {
    name: "DANACO_MEMORY_PATH_MAX_SEGMENTS",
    kind: "number",
    fallback: 20,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Największa liczba segmentów ścieżki wpisu pamięci automatycznej. Ścieżka z większą liczbą segmentów jest odrzucana przy zapisie wpisu.",
    effect:
      "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
    range: [1, 1000],
  },
  {
    name: "DANACO_MEMORY_RULES_DIR_NAME",
    kind: "string",
    fallback: "rules",
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Nazwa katalogu reguł. W katalogach projektu i w katalogu zarządzanym katalog ten leży w podkatalogu konfiguracji wskazanym przez DANACO_MEMORY_CONFIG_DIR_NAME, a w katalogu konfiguracji użytkownika bezpośrednio w tym katalogu.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_TOTAL_LIMIT_MIN_CHARS",
    kind: "number",
    fallback: 120000,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Najmniejsza wartość limitu łącznej treści wszystkich plików instrukcji, wyrażona w znakach. Limit łączny wynosi tyle, ile większa z dwóch wartości: ta zmienna oraz limit pojedynczego pliku. Raport limitów wskazuje przekroczenie limitu łącznego.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_WITHHELD_REPORT_LIMIT",
    kind: "number",
    fallback: 200,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Największa liczba plików wstrzymanych podczas ładowania instrukcji, które są wykazywane w wyniku ładowania. Kolejne wstrzymane pliki ponad ten limit nie są wykazywane.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_MEMORY_WRITE_LINT",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Pamięć",
    program: "danaco-code-cli",
    description:
      "Włącza kontrolę zapisu do pamięci automatycznej: ścieżka ze znakami sterującymi albo formatującymi jest odrzucana, a treść ze znakami niewidocznymi albo znacznikami uprzęży jest odrzucana przy zapisie interaktywnym (/memory add oraz narzędzia Write i Edit pliku .md w katalogu pamięci projektu albo użytkownika w wątku głównym, przed wykonaniem narzędzia) i oczyszczana przy wyciągu w tle. Każda decyzja trafia do dziennika sesji jako zdarzenie memory.write_lint.",
    effect:
      "Zmiana obowiązuje od następnej sesji Code CLI. Wartość nierozpoznana jest zastępowana wartością domyślną.",
    execution: "brak",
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
      "Katalog modeli jest składany ze środowiska przy każdym wywołaniu, więc zmiana obowiązuje od następnego wywołania funkcji katalogu. W obecnym kodzie żaden moduł poza definicją katalogu nie wywołuje tych funkcji.",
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
      "Katalog modeli jest składany ze środowiska przy każdym wywołaniu, więc zmiana obowiązuje od następnego wywołania funkcji katalogu. W obecnym kodzie żaden moduł poza definicją katalogu nie wywołuje tych funkcji.",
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
      "Katalog modeli jest składany ze środowiska przy każdym wywołaniu, więc zmiana obowiązuje od następnego wywołania funkcji katalogu. W obecnym kodzie żaden moduł poza definicją katalogu nie wywołuje tych funkcji.",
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
      "Katalog modeli jest składany ze środowiska przy każdym wywołaniu, więc zmiana obowiązuje od następnego wywołania funkcji katalogu. W obecnym kodzie żaden moduł poza definicją katalogu nie wywołuje tych funkcji.",
    execution: "brak",
  },
  {
    name: "DANACO_MODEL_CATALOG_PATH",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Modele",
    program: "danaco-code-cli",
    description:
      "Ścieżka pliku JSON katalogu modeli (tablica rekordów albo obiekt z polem models) z oknem kontekstu, limitem wyjścia, możliwościami i cennikiem. Katalog wczytuje jedna funkcja dla progu autokompakcji, limitu instrukcji, polecenia /context i wyceny trybu usługi. Pusta wartość albo plik nieczytelny oznacza katalog pusty: rodziny haiku-4-5, sonnet-4-5, sonnet-4-6, opus-4-1, opus-4-8 i fable-5-2 dostają okno, okno maksymalne i limit wyjścia z wbudowanego katalogu modeli, a pozostałe modele wartości DANACO_MODEL_UNKNOWN_WINDOW_TOKENS, DANACO_MODEL_OUTPUT_DEFAULT_TOKENS i DANACO_MODEL_OUTPUT_UPPER_TOKENS. Nazwy z przedrostkiem danaco- odpowiadają rodzinom z przedrostkiem claude-.",
    effect:
      "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_MODEL_OUTPUT_DEFAULT_TOKENS",
    kind: "number",
    fallback: 32000,
    tab: "Code CLI / Modele",
    program: "danaco-code-cli",
    description:
      "Domyślny limit tokenów wyjścia modelu bez rekordu w katalogu i bez wpisu w tabeli rodzin. Mniejsza z wartości tego limitu i 20000 tokenów pomniejsza okno kontekstu do okna efektywnego autokompakcji.",
    effect:
      "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
    range: [1, 10000000],
  },
  {
    name: "DANACO_MODEL_OUTPUT_UPPER_TOKENS",
    kind: "number",
    fallback: 128000,
    tab: "Code CLI / Modele",
    program: "danaco-code-cli",
    description:
      "Górny limit tokenów wyjścia modelu bez rekordu w katalogu i bez wpisu w tabeli rodzin.",
    effect:
      "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
    range: [1, 10000000],
  },
  {
    name: "DANACO_MODEL_UNKNOWN_WINDOW_TOKENS",
    kind: "number",
    fallback: 1000000,
    tab: "Code CLI / Modele",
    program: "danaco-code-cli",
    description:
      "Okno kontekstu w tokenach modelu bez rekordu w katalogu i bez wpisu w tabeli rodzin, jak okno długie dla modelu spoza katalogu; przy wyłączonym oknie 1M obowiązuje okno standardowe. Okno wyznacza próg autokompakcji, poziomy zajętości polecenia /context i limit treści plików instrukcji.",
    effect:
      "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
    range: [1000, 100000000],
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
      "Zmiana obowiązuje od następnego testu wersji na serwerze testowym.",
    execution: "brak",
  },
  {
    name: "DANACO_NEXUS_HOST",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Nazwa hosta serwera programów. Tryb zdalny narzędzi programów (ssh i rsync) wymaga ustawionego hosta; bez wartości programy działają lokalnie, a katalog programów jest opcjonalny.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia programów.",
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
      "Adres bazowy serwera logowania OAuth, z którego Code CLI wyprowadza adresy autoryzacji, wymiany tokenów, unieważnienia i przekierowania ręcznego. Brak wartości oznacza adres bramy z konfiguracji Code CLI (DANACO_API_GATEWAY_URL albo para ADDRESS i PORT). Gdy DANACO_OAUTH_ALLOWED_HOSTS nie jest pusta, adres musi się na niej znajdować.",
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
      "Identyfikator klienta OAuth. Bez identyfikatora Code CLI nie korzysta z magazynu OAuth, a logowanie kolejnych kont w kliencie zwraca błąd ACCOUNT_LOGIN_UNAVAILABLE. Jawny identyfikator wyłącza zakresy domyślne, więc zakresy trzeba wtedy podać w DANACO_OAUTH_SCOPES.",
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
    name: "DANACO_OUTPUT_STYLE_DIRECTORY",
    kind: "string",
    fallback: "output-styles",
    tab: "Code CLI / Styl odpowiedzi",
    program: "danaco-code-cli",
    description:
      "Nazwa podkatalogu warstw ustawień (konto i projekt), z którego wczytywane są pliki stylów odpowiedzi w formacie .md. Pliki stylów przesłaniają style wbudowane według precedencji: wbudowane, plugin, konto, projekt, polityka.",
    effect:
      "Zmiana obowiązuje od następnego zbudowania rejestru stylów przy starcie sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_OUTPUT_STYLE_MAX_FILE_BYTES",
    kind: "number",
    fallback: 1048576,
    tab: "Code CLI / Styl odpowiedzi",
    program: "danaco-code-cli",
    description:
      "Największy rozmiar w bajtach pojedynczego pliku stylu odpowiedzi wczytywanego z warstw ustawień. Plik większy niż ten limit jest pomijany podczas budowy rejestru stylów.",
    effect:
      "Zmiana obowiązuje od następnego zbudowania rejestru stylów przy starcie sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_OUTPUT_STYLE_SELECTED",
    kind: "string",
    fallback: "default",
    tab: "Code CLI / Styl odpowiedzi",
    program: "danaco-code-cli",
    description:
      "Nazwa wybranego stylu odpowiedzi. Wartość default oznacza styl domyślny, czyli pełne instrukcje kodu bez dodatkowego promptu stylu. Nazwa spoza rejestru stylów sprowadza się do stylu domyślnego. Wymuszony styl pluginu ma pierwszeństwo przed tą wartością.",
    effect:
      "Zmiana obowiązuje od następnej kompozycji konfiguracji systemowej, czyli od następnej wiadomości w sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_ACCEPT_EDITS_BLOCKED_OPTIONS",
    kind: "list",
    fallback: ["rg:--pre", "rg:--hostname-bin", "test:-v", "test:-R"],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Lista opcji poleceń powłoki, które wykluczają zgodę automatyczną w trybie acceptEdits i rozpoznanie polecenia jako tylko do odczytu w trybie plan. Wpis ma postać polecenie:opcja. Opcje z listy uruchamiają inny program albo obliczają argument, więc polecenie z taką opcją zawsze trafia do pytania.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_ACCEPT_EDITS_COMMANDS",
    kind: "list",
    fallback: ["cat", "ls", "pwd", "echo", "grep", "rg", "head", "tail", "wc", "which", "true", "test", "touch"],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Lista poleceń powłoki przyjmowanych bez pytania w trybie acceptEdits. Polecenie przechodzi tylko wtedy, gdy rozbiór powłoki jest pełny, nazwa i argumenty są stałe, a ścieżki argumentów i cele przekierowań leżą w katalogach roboczych. Ta sama lista bez poleceń zapisu wyznacza polecenia tylko do odczytu w trybie plan.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_ACCEPT_EDITS_WRITE_COMMANDS",
    kind: "list",
    fallback: ["touch"],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Polecenia z listy DANACO_PERMISSION_ACCEPT_EDITS_COMMANDS, których argumenty są celami zapisu. Ich ścieżki są sprawdzane jako zapis w katalogach roboczych, a w trybie plan takie polecenia są traktowane jak zmieniające stan.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_ALWAYS_ALLOW",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Lista wzorców nazw narzędzi, które bramka uprawnień dopuszcza bez pytania. Wzorzec może być nazwą narzędzia, nazwą z gwiazdką, nazwą serwera MCP w postaci mcp__serwer albo samą gwiazdką. Wpis nie znosi reguły odmowy, reguły pytania, listy serwerów MCP, blokady zakresu katalogów ani trybu plan, a przy regułach wyłącznie zarządzanych i przy usterce ustawień jest pomijany. Wartość z pliku ustawień projektu nie obowiązuje. Pusta lista oznacza brak narzędzi dopuszczonych w ten sposób.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_AUTO_MAX_CONSECUTIVE_DENIALS",
    kind: "number",
    fallback: 3,
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Liczba kolejnych odmów klasyfikatora w trybie auto, po której decyzja wraca do operatora. Wartość niedodatnia albo nieliczbowa jest zastępowana wartością domyślną.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_AUTO_MAX_TOTAL_DENIALS",
    kind: "number",
    fallback: 20,
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Łączna liczba odmów klasyfikatora w sesji trybu auto, po której decyzja wraca do operatora. Wartość niedodatnia albo nieliczbowa jest zastępowana wartością domyślną.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_AUTO_SAFE_TOOLS",
    kind: "list",
    fallback: ["TaskCreate", "TaskUpdate", "TaskGet", "TaskList", "AskUserQuestion", "ExitPlanMode"],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Narzędzia przyjmowane w trybie auto bez wywołania klasyfikatora. Nazwa jest porównywana dokładnie, a narzędzie serwera MCP o nazwie narzędzia wbudowanego z listy nie korzysta.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_BYPASS_AVAILABLE",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Określa, czy tryb bypassPermissions jest dostępny. Tryb działa wyłącznie wtedy, gdy jest wybrany, ta zmienna ma wartość prawdziwą, wykonanie nie jest zdalne i żadna warstwa ustawień nie zawiera disableBypassPermissionsMode o wartości disable. Tryb niedostępny jest zastępowany trybem default, a jego wybór w trakcie sesji jest odrzucany. Reguły odmowy i reguły pytania obowiązują także w tym trybie.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_CLASSIFIER_CONTEXT_CHARS",
    kind: "number",
    fallback: 12000,
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków rozmowy dołączanej do zapytania klasyfikatora bezpieczeństwa. Wpisy starsze, które się nie mieszczą, są pomijane w całości; opis ocenianego działania nie jest skracany.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_CLASSIFIER_CONTEXT_ITEMS",
    kind: "number",
    fallback: 20,
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Liczba ostatnich wpisów rozmowy (wiadomości operatora i wywołań narzędzi) dołączanych do zapytania klasyfikatora bezpieczeństwa.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_CLASSIFIER_ENABLED",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Włącza klasyfikator bezpieczeństwa i jest warunkiem dostępności trybu auto. Błąd, przekroczenie czasu albo nieczytelny werdykt klasyfikatora nigdy nie dają zgody: żądanie trafia do pytania operatora. Klasyfikator włączony bez portu modelu zwraca wyłącznie werdykty niedokończone.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_CLASSIFIER_MAX_TOKENS",
    kind: "number",
    fallback: 1024,
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Limit tokenów odpowiedzi klasyfikatora bezpieczeństwa przekazywany portowi modelu.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_CLASSIFIER_MODEL",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Oznaczenie modelu klasyfikatora bezpieczeństwa. Pusta wartość oznacza model wybrany przez port modelu.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_CLASSIFIER_PROMPT_PATH",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Ścieżka pliku z treścią polecenia klasyfikatora bezpieczeństwa, która zastępuje treść wbudowaną. Pusta wartość oznacza treść wbudowaną. Pliku nieczytelnego albo pustego nie zastępuje treść wbudowana: klasyfikator zwraca wtedy werdykty niedokończone.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_CLASSIFIER_SCOPE",
    kind: "string",
    fallback: "auto",
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Zakres pracy klasyfikatora bezpieczeństwa. Wartość auto oznacza ocenę tylko w trybie auto, a wartość all dodatkowo kontrolę każdego żądania przed regułami zezwolenia w pozostałych trybach. Wartość nieznana jest traktowana jak auto.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
    allowed: ["auto", "all"],
  },
  {
    name: "DANACO_PERMISSION_CLASSIFIER_TARGET_CONTEXT",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Dołącza do zapytania klasyfikatora bezpieczeństwa opis celu wykonania sesji (rodzaj, host i katalog na hoście), gdy sesja pracuje na celu zdalnym. Cel lokalny nie dodaje opisu. Wyłączenie nie zmienia klasyfikacji działań na celu zdalnym jako sieciowych.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_CLASSIFIER_TIMEOUT_MS",
    kind: "number",
    fallback: 15000,
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Limit czasu jednej oceny klasyfikatora bezpieczeństwa w milisekundach. Po jego przekroczeniu werdykt jest niedokończony i żądanie trafia do pytania operatora.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_COMMAND_MAX_CHARS",
    kind: "number",
    fallback: 32768,
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Największa długość polecenia powłoki poddawanego rozbiorowi. Polecenie dłuższe ma rozbiór nierozstrzygnięty, więc nie dostaje zgody automatycznej ani zezwolenia z reguły ze specyfikatorem.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_COMMAND_MAX_DEPTH",
    kind: "number",
    fallback: 16,
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Największa głębokość zagnieżdżenia podstawień i podpowłok w rozbiorze polecenia powłoki. Po jej przekroczeniu rozbiór jest nierozstrzygnięty.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_COMMAND_WRAPPERS",
    kind: "list",
    fallback: [
      "sh", "bash", "zsh", "dash", "env", "sudo", "doas", "su", "xargs", "eval", "exec", "command", "builtin", "nohup", "time", "timeout",
      "nice", "ionice", "stdbuf", "setsid", "watch", "strace",
    ],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Polecenia, które uruchamiają inne polecenie podane w argumentach. Reguły odmowy i pytania są dopasowywane także do każdego końcowego ciągu argumentów takiego polecenia oraz do poleceń rozebranych z argumentu będącego tekstem powłoki, więc odmowa Bash(curl *) obejmuje timeout 5 curl i sh -c z poleceniem curl. Reguły zezwolenia widzą wyłącznie polecenie w zapisie podanym.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_DENY_INSTEAD_OF_PROMPTING",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Odpowiednik ustawienia permissions.denyInsteadOfPrompting ze środowiska. Przy wartości prawdziwej żądanie, które wymagałoby pytania operatora, kończy się odmową. Ustawienie niczego nie zezwala i działa po regułach, klasyfikatorze i hooku zgody.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_EDIT_TOOLS",
    kind: "list",
    fallback: ["Write", "Edit", "MultiEdit", "NotebookEdit"],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Narzędzia edycji przyjmowane bez pytania w trybie acceptEdits, gdy ich ścieżka zapisu jest ustalona i leży w katalogach roboczych. Narzędzie z listy bez wpisu w DANACO_PERMISSION_TOOL_PATHS nie dostaje zgody automatycznej.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_LOCAL_SETTINGS_FILE",
    kind: "string",
    fallback: "settings.local.json",
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Nazwa pliku ustawień lokalnych projektu w katalogu konfiguracji projektu. Plik niesie blok permissions warstwy local i jest miejscem zapisu reguł dodawanych z miejscem docelowym localSettings.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_MANAGED_DROPIN_DIR_NAME",
    kind: "string",
    fallback: "managed-settings.d",
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Nazwa katalogu dokładek ustawień zarządzanych, leżącego obok pliku ustawień zarządzanych. Pliki z końcówką .json są scalane w kolejności nazw. Błędna albo nieczytelna dokładka jest błędem warstwy polityki i wyłącza zgody automatyczne.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_MANAGED_SETTINGS_PATH",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Bezwzględna ścieżka pliku ustawień zarządzanych (warstwa polityki). Bez tej wartości używana jest zmienna DANACO_MANAGED_SOURCE ustawiana przez launcher, a bez obu warstwy polityki nie ma. Ścieżka względna oraz plik nieistniejący, nieczytelny albo błędny są błędem warstwy polityki i wyłączają zgody automatyczne. Wartość z pliku ustawień projektu nie obowiązuje.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_MODE_DEFAULT",
    kind: "string",
    fallback: "default",
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Domyślny tryb uprawnień ze środowiska. Tryb default pyta zgodnie z regułami, plan przepuszcza tylko żądania niezmieniające stanu, acceptEdits przyjmuje narzędzia edycji i bezpieczne polecenia powłoki w katalogach roboczych, dontAsk odmawia żądaniu, które wymagałoby pytania, auto oddaje takie żądania klasyfikatorowi bezpieczeństwa, a bypassPermissions zezwala na wszystko, czego nie zatrzymała reguła odmowy albo pytania. Zapis manual oznacza default. Pierwszeństwo przed tą zmienną mają flaga --permission-mode oraz permissions.defaultMode z warstw managed i flag, a za nią są warstwy local, project i user.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość nieznana jest pomijana, a tryb niedostępny (bypassPermissions, auto) jest zastępowany trybem default.",
    execution: "brak",
    allowed: ["default", "plan", "acceptEdits", "dontAsk", "auto", "bypassPermissions", "manual"],
  },
  {
    name: "DANACO_PERMISSION_NETWORK_COMMANDS",
    kind: "list",
    fallback: ["ssh", "scp", "sftp", "rsync", "sshfs", "mosh"],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Programy powłoki łączące się z hostem zdalnym. Polecenie zaczynające się od takiego programu jest działaniem sieciowym wobec hosta wskazanego w poleceniu, a nie wykonaniem na celu sesji.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_PLAN_ALLOWED_TOOLS",
    kind: "list",
    fallback: ["ExitPlanMode", "AskUserQuestion", "TaskCreate", "TaskUpdate"],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Narzędzia, których tryb plan nie zatrzymuje mimo zmiany stanu. Pozostałe żądania zmieniające stan dostają w trybie plan pytanie, którego nie znosi reguła zezwolenia, wpis always-allow ani hook zgody.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_PROTECTED_PATHS",
    kind: "list",
    fallback: [
      ".git", ".danaco", ".vscode", ".idea", ".husky", ".cargo", ".devcontainer", ".yarn", ".mvn", ".gitconfig", ".gitmodules",
      ".bashrc", ".bash_profile", ".zshrc", ".zprofile", ".profile",
    ],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Nazwy katalogów i plików chronionych. Zapis narzędziem albo przekierowaniem powłoki do ścieżki, której dowolny człon ma nazwę z listy, dostaje pytanie operatora, którego nie znosi reguła zezwolenia, tryb acceptEdits ani skrót trybu auto. Tryb bypassPermissions i wpis always-allow działają bez zmian. Pusta lista wyłącza ochronę.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_REMOTE_AS_NETWORK",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Klasyfikuje działania narzędzi z listy DANACO_PERMISSION_REMOTE_TOOLS jako sieciowe z hostem celu, gdy sesja pracuje na celu zdalnym SSH. Reguły domen i klasyfikator oceniają wtedy takie działanie jak połączenie z hostem zewnętrznym. Wartość false zostawia pierwotny rodzaj skutku.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_REMOTE_TOOLS",
    kind: "list",
    fallback: [
      "Bash", "Read", "Write", "Edit", "MultiEdit", "NotebookEdit", "Delete", "SearchFile", "SearchContent", "Stat",
      "GitStatus", "GitDiff", "GitLog", "GitShow", "GitBranch", "GitCommit", "GitStage", "GitCheckpoint", "GitReview",
    ],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Narzędzia, których wykonanie podąża za celem sesji. Przy celu zdalnym ich działania są klasyfikowane według DANACO_PERMISSION_REMOTE_AS_NETWORK.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_RULES_PATH",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Ścieżka pliku ustawień warstwy flag z blokiem permissions (reguły allow, deny i ask oraz klucze zakresu katalogów). Ścieżka względna jest liczona od katalogu roboczego sesji. Pusta wartość oznacza brak pliku; tekst flagi --settings jest scalany po tym pliku.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_SAFE_REDIRECT_TARGETS",
    kind: "list",
    fallback: ["/dev/null"],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Cele przekierowań zapisu w poleceniach powłoki, które nie podlegają kontroli zakresu katalogów.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_SETTINGS_DIR_NAME",
    kind: "string",
    fallback: ".danaco",
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Nazwa katalogu konfiguracji z plikami ustawień uprawnień: w katalogu domowym dla warstwy user i w katalogu projektu dla warstw project i local.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_SETTINGS_FILE",
    kind: "string",
    fallback: "settings.json",
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Nazwa pliku ustawień warstw user i project w katalogu konfiguracji. Plik niesie blok permissions oraz klucze list serwerów MCP.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_SETTINGS_MAX_BYTES",
    kind: "number",
    fallback: 1048576,
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Największy rozmiar pliku ustawień uprawnień w bajtach. Plik większy jest pomijany z diagnostyką i w każdej warstwie wyłącza zgody automatyczne.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_SHELL_CWD_FIELDS",
    kind: "list",
    fallback: ["cwd"],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Nazwy pól wejścia narzędzia powłoki, które podają katalog wykonania polecenia. Ścieżki względne z argumentów i przekierowań polecenia są liczone od tego katalogu przy kontroli zakresu i przy regułach Read oraz Edit. Bez takiego pola obowiązuje katalog sesji.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_SHELL_TOOLS",
    kind: "list",
    fallback: ["Bash"],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Narzędzia, których pole command przechodzi rozbiór powłoki bash. Polecenie innego narzędzia jest traktowane jak nierozstrzygnięte: obejmują je reguły odmowy i pytania, a reguła zezwolenia ze specyfikatorem go nie obejmuje.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_SUGGESTION_EXACT_COMMANDS",
    kind: "list",
    fallback: [
      "sh", "bash", "zsh", "env", "sudo", "doas", "su", "xargs", "eval", "exec", "command", "nohup", "time", "timeout",
      "nice", "ssh", "watch", "strace", "python", "python3", "node", "bun", "perl", "ruby",
    ],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Polecenia, dla których sugerowana reguła zezwolenia zawiera dokładny tekst polecenia zamiast przedrostka. Są to polecenia uruchamiające inne polecenia, więc reguła przedrostka obejmowałaby dowolny program.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_SUGGESTION_PREFIX_WORDS",
    kind: "number",
    fallback: 2,
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Liczba początkowych słów polecenia w sugerowanej regule zezwolenia z gwiazdką. Wartość mniejsza niż 1 jest zastępowana wartością domyślną.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_TOOL_ALIASES",
    kind: "list",
    fallback: ["WebFetch=Fetch", "WebSearch=SearchWeb", "Glob=SearchFile", "Grep=SearchContent"],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Nazwy zgodności narzędzi w regułach. Wpis ma postać nazwa=narzędzie: reguła zapisana pod nazwą z lewej strony obowiązuje narzędzie z prawej, więc WebFetch(domain:example.org) dotyczy narzędzia Fetch. Wpis o innym zapisie jest pomijany z komunikatem.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_TOOL_PATHS",
    kind: "list",
    fallback: [
      "Read=read:file_path|paths",
      "SearchContent=read:path|paths",
      "SearchFile=read:path|pattern",
      "Stat=read:paths",
      "Write=write:file_path|path",
      "Write=read:content_from",
      "Edit=write:file_path|path",
      "MultiEdit=write:file_path|path",
      "NotebookEdit=write:file_path|notebook_path|path",
      "SearchCode=read:path",
      "Bash=read:cwd|stdin_file",
      "Bash=write?:save_to",
      "GitStatus=read:repo",
      "GitDiff=read:repo",
      "GitLog=read:repo",
      "GitShow=read:repo",
      "GitBranch=write?:repo",
      "GitCommit=write?:repo",
      "Lsp=read:file|root",
    ],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Mapa narzędzi na pola wejścia ze ścieżkami. Wpis ma postać Narzędzie=dostęp:pole|pole, gdzie dostęp to read albo write, a znak zapytania po dostępie oznacza pole opcjonalne. Ścieżki z mapy przechodzą kanonizację, kontrolę zakresu katalogów i dopasowanie reguł Read oraz Edit. Brak ścieżki zapisu nieopcjonalnej i błędny wpis czynią ścieżki narzędzia nieustalonymi, co wyklucza zgodę automatyczną.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_TRUSTED_PROJECT_ROOTS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Bezwzględne ścieżki katalogów, w których projekty są zaufane. Plik ustawień projektu i plik lokalny projektu przyznają uprawnienia (reguły zezwolenia, katalogi dodatkowe, tryb acceptEdits, lista dozwolonych serwerów MCP) tylko wtedy, gdy korzeń projektu leży w jednym z tych katalogów. W pozostałych projektach z obu plików działają wyłącznie wpisy zacieśniające, a wpisy pominięte są zgłaszane operatorowi. Wartość z pliku ustawień projektu nie obowiązuje.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PERMISSION_UPDATE_MAX_ITEMS",
    kind: "number",
    fallback: 4096,
    tab: "Code CLI / Uprawnienia",
    program: "danaco-code-cli",
    description:
      "Największa łączna liczba aktualizacji, reguł i katalogów w jednej liście aktualizacji uprawnień z hooka zgody albo z odpowiedzi klienta. Lista większa jest odrzucana w całości.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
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
    name: "DANACO_PLUGINS_CACHE_DIR",
    kind: "string",
    fallback: "~/.danaco/plugins",
    tab: "Code CLI / Pluginy",
    program: "danaco-code-cli",
    description:
      "Katalog instalacji pluginów. Każdy jego podkatalog z manifestem jest rozpoznawany przy odkrywaniu jako plugin z kontenera i wymaga wpisu na liście DANACO_PLUGINS_ENABLED. Tylda na początku oznacza katalog domowy konta.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ katalog jest odczytywany jednorazowo przy odkrywaniu pluginów.",
    execution: "brak",
  },
  {
    name: "DANACO_PLUGINS_DIRS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Pluginy",
    program: "danaco-code-cli",
    description:
      "Lista katalogów pluginów wskazanych wprost, oddzielonych przecinkami; spacje wokół pozycji są pomijane. Plugin z takiego katalogu jest włączony zawsze (pochodzenie katalogowe), w odróżnieniu od pluginu z kontenera, który wymaga wpisu na liście włączeń. Katalogi nieistniejące są pomijane.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ katalogi są odczytywane jednorazowo przy odkrywaniu pluginów.",
    execution: "brak",
  },
  {
    name: "DANACO_PLUGINS_ENABLED",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Pluginy",
    program: "danaco-code-cli",
    description:
      "Lista nazw pluginów włączanych z kontenerów (cache i marketplace), oddzielonych przecinkami. Wpis ma postać nazwy albo nazwa@marketplace; przedrostek - albo ! wyłącza, a ostatnie dopasowanie przeważa. Plugin spoza listy i spoza katalogów wskazanych wprost nie jest ładowany.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Polecenie przeładowania pluginów ponownie odkrywa katalogi, lecz stosuje listę odczytaną przy starcie sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_PLUGINS_MARKETPLACES",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Pluginy",
    program: "danaco-code-cli",
    description:
      "Lista katalogów źródeł marketplace z indeksem pluginów, oddzielonych przecinkami. Indeks jest odczytywany lokalnie, a Code CLI niczego nie pobiera z sieci; bez portu instalatora instalacja zwraca wyłącznie plan. Podkatalogi z manifestem w tych katalogach są dodatkowo odkrywane jak pluginy z kontenera.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ wykaz marketplace jest budowany jednorazowo przy odkrywaniu pluginów.",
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
    name: "DANACO_PRODUCTION_PATHS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Lista wzorców ścieżek wdrożeniowych rozdzielona przecinkami, chronionych przy wyłączonej blokadzie produkcji. Bez wartości w profilu server obowiązują wzorce katalogów projektów serwerów i ścieżki systemowe, a w profilu standalone lista jest pusta.",
    effect:
      "Zmiana obowiązuje od następnej oceny reguł trybu pracy.",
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
    name: "DANACO_PRODUCT_DIRECTORY",
    kind: "string",
    fallback: "danaco-code",
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Nazwa podkatalogu produktu dodawanego do katalogów użytkownika (danych, konfiguracji, podręcznego i stanu), o ile nie użyto jawnych korzeni DANACO_DATA_ROOT, DANACO_CONFIG_ROOT, DANACO_CACHE_ROOT i DANACO_STATE_ROOT.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Dane zapisane pod poprzednią nazwą nie są przenoszone.",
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
    name: "DANACO_PROFILE",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Profil uruchomienia: server zakłada infrastrukturę serwera Danaco (guardy wymuszają odmowy), standalone działa bez niej (guardy ostrzegają). Bez wartości profil wybierany jest automatycznie: server tylko wtedy, gdy nazwa hosta należy do DANACO_KNOWN_SERVERS i istnieje infrastruktura wskazana przez DANACO_INFRA_MARKER. Inna wartość jest ignorowana i oznacza nazwę profilu sesji.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia Code CLI i hooków.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_ALLOWED_SERVERS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Lista dozwolonych nazw serwerów MCP (polityka zarządzana), oddzielonych przecinkami. Lista pusta oznacza brak aktywnej listy dozwolonych, czyli każdy serwer jest dopuszczony. Gdy lista jest niepusta, serwer spoza niej nie jest ładowany, z wyjątkiem serwera zarządzanego. Lista zabronionych ma pierwszeństwo.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ polityka serwerów jest rozstrzygana jednorazowo przy łączeniu z serwerami.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_APPROVALS_STORE",
    kind: "string",
    fallback: "~/.danaco/mcp-approvals.json",
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Ścieżka pliku JSON ze stanem zatwierdzeń serwerów z projektowego pliku .mcp.json, utrwalanym osobno dla każdego katalogu projektu. Serwer projektu bez zatwierdzenia i bez włączenia wszystkich serwerów projektu nie jest ładowany. Polecenie mcp reset-project-choices zeruje wybór. Tylda oznacza katalog domowy konta.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ magazyn zatwierdzeń jest otwierany jednorazowo przy łączeniu z serwerami.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_BUILTIN_SERVERS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Lista nazw serwerów wbudowanych (na przykład browser, chrome), oddzielonych przecinkami. W bieżącym kodzie żaden moduł nie odczytuje tej wartości, a funkcja wyboru serwerów wbudowanych po nazwach nie ma wywołań.",
    effect:
      "Zmiana nie ma obecnie skutku w działaniu kodu.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_CALL_TIMEOUT_MS",
    kind: "number",
    fallback: 0,
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Najdłuższy czas oczekiwania w milisekundach na odpowiedź serwera programu na żądania wysyłane po nawiązaniu połączenia, w tym na pobranie wykazu narzędzi i wywołanie narzędzia. Dla serwerów uruchamianych przez standardowe wejście i wyjście wartość 0 lub mniejsza oznacza brak ograniczenia czasu, a dla serwerów sieciowych wartość 0 lub mniejsza oznacza limit 60000 milisekund.",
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
      "Ścieżka do pliku JSON z opisem zewnętrznych serwerów programów, z którymi Code CLI łączy się przez standardowe wejście i wyjście. Plik zawiera sekcję mcpServers, a w niej wpisy z polami command, args, env i cwd; wpisy innego typu niż stdio albo bez pola command są pomijane. Brak wartości oznacza, że żaden serwer nie jest podłączany, a narzędzia programów nie są rejestrowane.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ plik jest odczytywany jednorazowo podczas łączenia Code CLI z programami. Błąd odczytu albo niepoprawny zapis JSON w podanym pliku przerywa łączenie programów.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_CONNECT_TIMEOUT_MS",
    kind: "number",
    fallback: 30000,
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Najdłuższy czas oczekiwania w milisekundach na odpowiedź serwera programu na żądanie inicjalizacji podczas nawiązywania połączenia. Wartość 0 lub mniejsza wyłącza ograniczenie czasu, a Code CLI czeka na odpowiedź bez limitu.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Po przekroczeniu czasu połączenie z danym serwerem zostaje zamknięte, a przyczyna jest zapisywana jako niepowodzenie tego serwera; pozostałe serwery są podłączane niezależnie. Wartość niebędąca liczbą skończoną zostaje zastąpiona wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_DENIED_SERVERS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Lista zabronionych nazw serwerów MCP (polityka zarządzana), oddzielonych przecinkami. Serwer z tej listy nie jest ładowany niezależnie od innych ustawień. Lista zabronionych ma pierwszeństwo nad listą dozwolonych.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ polityka serwerów jest rozstrzygana jednorazowo przy łączeniu z serwerami.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_DISABLED_JSON_SERVERS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Lista nazw serwerów z projektowego pliku .mcp.json odrzuconych przez użytkownika, oddzielonych przecinkami. Serwer z tej listy jest pomijany przy ładowaniu. Lista odejmująca działa w kaskadzie zakresów user, project, local.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ wybór serwerów projektu jest rozstrzygany jednorazowo przy łączeniu z serwerami.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_ENABLED_JSON_SERVERS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Lista nazw serwerów z projektowego pliku .mcp.json zatwierdzonych przez użytkownika, oddzielonych przecinkami. Serwer z tej listy jest traktowany jak zatwierdzony i może zostać załadowany. Lista zabronionych nadal ma pierwszeństwo.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ wybór serwerów projektu jest rozstrzygany jednorazowo przy łączeniu z serwerami.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_ENABLE_ALL_PROJECT",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Przełącznik automatycznego zatwierdzania wszystkich serwerów z projektowego pliku .mcp.json. Przy wartości prawda serwery projektu są ładowane bez osobnego zatwierdzenia; przy fałszu każdy wymaga zatwierdzenia. Serwer zabroniony polityką nie jest ładowany mimo tego przełącznika.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ zatwierdzenie serwerów projektu jest rozstrzygane jednorazowo przy łączeniu z serwerami.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_MAX_OUTPUT_TOKENS",
    kind: "number",
    fallback: 0,
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Górny limit rozmiaru wyniku narzędzia MCP wyrażony w tokenach, przeliczany na bajty. Wartość większa od zera ma pierwszeństwo; wartość zero oznacza użycie limitu wyniku narzędzi z klucza DANACO_TOOLS_CORE_OUTPUT_TOKENS. Wynik ponad limit jest odrzucany jako zbyt duży, a nie cicho obcinany.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ limit jest odczytywany jednorazowo przy budowaniu limitów transportu.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_OAUTH_CALLBACK_PORT",
    kind: "number",
    fallback: 0,
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Port pętli zwrotnej dla odbioru kodu autoryzacji w przepływie OAuth serwera MCP. Wartość zero oznacza port efemeryczny wybierany przez system. Wartość spoza zakresu jest traktowana jak port efemeryczny.",
    effect:
      "Zmiana obowiązuje przy następnym uruchomieniu przepływu OAuth serwera MCP.",
    execution: "brak",
    range: [0, 65535],
  },
  {
    name: "DANACO_PROGRAMS_OAUTH_CLIENT_METADATA_URL",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Adres metadanych klienta OAuth używanych przy rejestracji klienta wobec serwera autoryzacji MCP. Brak wartości oznacza pominięcie metadanych klienta w przepływie.",
    effect:
      "Zmiana obowiązuje przy następnym uruchomieniu przepływu OAuth serwera MCP.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_OAUTH_CLIENT_SECRET",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Sekret klienta OAuth serwera MCP. Wartość jest poufna i podlega redakcji w dziennikach i w podglądzie. Brak wartości oznacza klienta publicznego bez sekretu.",
    effect:
      "Zmiana obowiązuje przy następnym uruchomieniu przepływu OAuth serwera MCP.",
    execution: "brak",
    sensitive: true,
  },
  {
    name: "DANACO_PROGRAMS_OAUTH_TOKEN_STORE",
    kind: "string",
    fallback: "~/.danaco/mcp-tokens.json",
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Ścieżka pliku magazynu tokenów OAuth serwerów MCP, zapisywanego z prawami 0600. Token przechowywany jest tutaj i odświeżany po wygaśnięciu. Tylda na początku oznacza katalog domowy konta.",
    effect:
      "Zmiana obowiązuje przy następnym odczycie albo zapisie tokenów OAuth serwera MCP.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_PROJECT_CONFIG_NAME",
    kind: "string",
    fallback: ".mcp.json",
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Nazwa pliku konfiguracji serwerów MCP w katalogu projektu, poszukiwanego obok pliku ze zmiennej DANACO_PROGRAMS_CONFIG. Plik zawiera sekcję mcpServers. Serwer z tego pliku wymaga zatwierdzenia, zanim zostanie załadowany.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ konfiguracja projektu jest wyszukiwana jednorazowo przy łączeniu z serwerami.",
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
    name: "DANACO_PROGRAMS_PROXY_URL",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Adres proxy łączników MCP. W bieżącym kodzie żaden moduł nie odczytuje tej wartości; adres transportu proxy pochodzi z pola url wpisu serwera typu proxy.",
    effect:
      "Zmiana nie ma obecnie skutku w działaniu kodu.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_RESULTS_DIR",
    kind: "string",
    fallback: "program-results",
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Katalog domyślny wyników uruchomień narzędzia uruchamiającego programy, bezwzględny albo względny wobec katalogu roboczego. Wyniki każdego uruchomienia trafiają do podkatalogu o nazwie uruchomienia, o ile wywołanie nie wskazuje własnego katalogu wyników.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_PROGRAMS_ROOT",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Programy",
    program: "danaco-code-cli",
    description:
      "Korzeń katalogu programów: podkatalog catalog z indeksem i kartami, bin z programami, assets z zasobami oraz agents z serwerami MCP. Bez wartości w profilu server korzeniem jest katalog programów serwera ze slotu, a w profilu standalone podkatalog programs katalogu danych produktu. Brak katalogu jest stanem dopuszczalnym: katalog programów jest opcjonalny.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia i hooka.",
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
      "Liczba najnowszych wydań production projektu przechowywanych jako rollback. Dalsze wydania trafiają do kosza. Bieżące wydanie, wydanie docelowe cofnięcia oraz najnowsze wydania w liczbie określonej zmienną DANACO_PROJECT_RELEASES_RETENTION_PROTECTED pozostają zawsze. Wydanie trafia do kosza po przekroczeniu dowolnego z limitów: liczby dni z DANACO_PROJECT_RELEASES_RETENTION_DAYS albo liczby wydań z tej zmiennej.",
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
      "Liczba dni przechowywania wydań production projektów w katalogu environments/production/releases, które służą jako rollback. Starsze wydania trafiają do kosza przy każdym wydaniu oraz codziennie za sprawą timera danaco-releases-retention.timer. Obowiązuje limit liczby dni z tej zmiennej albo liczby wydań z DANACO_PROJECT_RELEASES_RETENTION_COUNT.",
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
    name: "DANACO_SCHEDULE_EVENT_MAX",
    kind: "number",
    fallback: 200,
    tab: "Code CLI / Harmonogram",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków nazwy zdarzenia wyzwalającego wybudzenie w narzędziu ScheduleWakeup. Dłuższa nazwa jest odrzucana jako błędny argument. Wartość mniejsza niż 1 jest podnoszona do 1.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_SCHEDULE_MAX_AHEAD_S",
    kind: "number",
    fallback: 604800,
    tab: "Code CLI / Harmonogram",
    program: "danaco-code-cli",
    description:
      "Największe opóźnienie wybudzenia zlecanego przez ScheduleWakeup w sekundach. Większe opóźnienie jest ograniczane do tej wartości, a wartość mniejsza od DANACO_SCHEDULE_MIN_AHEAD_S jest podnoszona do tamtej.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_SCHEDULE_MIN_AHEAD_S",
    kind: "number",
    fallback: 1,
    tab: "Code CLI / Harmonogram",
    program: "danaco-code-cli",
    description:
      "Najmniejsze opóźnienie wybudzenia zlecanego przez ScheduleWakeup w sekundach. Mniejsze opóźnienie jest podnoszone do tej wartości, a wartość mniejsza niż 1 jest podnoszona do 1.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_SCHEDULE_PROMPT_MAX",
    kind: "number",
    fallback: 4000,
    tab: "Code CLI / Harmonogram",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków pola prompt dołączanego do wybudzenia w narzędziu ScheduleWakeup. Dłuższy tekst jest odrzucany jako błędny argument. Wartość mniejsza niż 1 jest podnoszona do 1.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_SCHEDULE_REASON_MAX",
    kind: "number",
    fallback: 2000,
    tab: "Code CLI / Harmonogram",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków pola reason, czyli powodu wybudzenia w narzędziu ScheduleWakeup. Dłuższy tekst jest odrzucany jako błędny argument. Wartość mniejsza niż 1 jest podnoszona do 1.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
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
    name: "DANACO_SESSIONS_CACHE",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli",
    description:
      "Katalog podręczny kont, w którym hooki trybu pracy szukają katalogów sesji. Bez wartości, gdy nie ustawiono DANACO_SESSIONS_ROOT, w profilu server jest to katalog kont w przestrzeni danych podręcznych serwera, a w profilu standalone podkatalog accounts katalogu podręcznego produktu.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia hooka.",
    execution: "brak",
  },
  {
    name: "DANACO_SESSIONS_ROOT",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli",
    description:
      "Katalog główny sesji. Bez wartości w profilu server jest to katalog sesji kont serwera, a w profilu standalone podkatalog sessions katalogu danych produktu.",
    effect:
      "Zmiana obowiązuje od następnej sesji i następnego uruchomienia hooka.",
    execution: "brak",
  },
  {
    name: "DANACO_SESSION_ACCOUNT",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Nazwa konta sesji, według której hooki kończące turę rozpoznają konto operatora. Brak wartości albo wartość złożona z samych białych znaków powoduje użycie konta wskazanego zmienną konta sesji, a w jej braku konta procesu.",
    effect:
      "Zmiana obowiązuje od następnego zdarzenia hooka.",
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
    name: "DANACO_SESSION_BACKGROUND_KIND",
    kind: "string",
    fallback: "bg",
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Wartość zmiennej DANACO_SESSION_KIND, która oznacza sesję w tle. Porównanie dotyczy wartości dokładnej, bez zmiany wielkości liter.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_SESSION_KIND",
    kind: "string",
    fallback: "interactive",
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Rodzaj sesji. Sesja jest uznawana za sesję w tle, gdy wartość tej zmiennej po obcięciu białych znaków jest równa wartości zmiennej DANACO_SESSION_BACKGROUND_KIND. W sesji w tle katalog roboczy procesu nie jest przekazywany jako katalog roboczy sesji.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_SESSION_SKIP",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Przełącznik pomijania czynności początkowych sesji. Wartość 1 powoduje, że nie jest dołączany tekst celu sesji przy starcie po kompaktowaniu i wznowieniu, a hook sesji nie wykonuje swojej czynności. Każda inna wartość oraz brak wartości pozostawiają te czynności włączone.",
    effect:
      "Zmiana obowiązuje od następnego startu sesji.",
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
    fallback: [cacheHome()],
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
      "Największa liczba znaków opisu umiejętności wczytywanej z pliku SKILL.md. Dłuższy opis jest obcinany do tego limitu. Code CLI przekazuje wartość funkcji wczytującej umiejętności przy uruchamianiu sesji.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ umiejętności są wczytywane jednorazowo przy uruchamianiu sesji. Wartość niebędąca liczbą skończoną zostaje zastąpiona wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_SKILLS_DIRS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Umiejętności",
    program: "danaco-code-cli",
    description:
      "Lista katalogów z umiejętnościami, oddzielonych przecinkami; spacje wokół pozycji są pomijane. Każdy podkatalog zawierający plik SKILL.md jest wczytywany jako umiejętność. Przy powtórzonej nazwie obowiązuje umiejętność z katalogu wymienionego wcześniej. Pusta lista oznacza brak katalogów dodatkowych, a katalogi projektu i użytkownika są odkrywane niezależnie od niej. Katalogi nieistniejące są pomijane. Gdy wczytano co najmniej jedną umiejętność, Code CLI rejestruje narzędzie umiejętności.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ umiejętności są wczytywane jednorazowo przy uruchamianiu sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_SKILLS_DISABLED",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Umiejętności",
    program: "danaco-code-cli",
    description:
      "Lista nazw umiejętności wyłączonych, oddzielonych przecinkami; wymusza tryb off w mapie nadpisań umiejętności. Umiejętność z tej listy nie jest dostępna ani dla modelu, ani jako polecenie, a próba użycia daje komunikat o wyłączeniu umiejętności. Code CLI nie przekazuje mapy trybów z ustawień, więc ta lista jest jedynym źródłem nadpisań.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ lista jest odczytywana jednorazowo przy uruchamianiu sesji; polecenie przeładowania umiejętności jej nie odświeża.",
    execution: "brak",
  },
  {
    name: "DANACO_SKILLS_PROJECT_DIR_NAME",
    kind: "string",
    fallback: ".danaco/skills",
    tab: "Code CLI / Umiejętności",
    program: "danaco-code-cli",
    description:
      "Nazwa katalogu umiejętności projektu, odczytywanego w katalogu roboczym jako pierwsze źródło odkrywania. Umiejętność projektu przesłania umiejętność użytkownika o tej samej nazwie. Katalog nieistniejący jest pomijany.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ katalogi umiejętności są odkrywane jednorazowo przy uruchamianiu sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_SKILLS_USER_DIR",
    kind: "string",
    fallback: "~/.danaco/skills",
    tab: "Code CLI / Umiejętności",
    program: "danaco-code-cli",
    description:
      "Katalog umiejętności użytkownika, odczytywany jako drugie źródło odkrywania, po katalogu projektu. Tylda na początku oznacza katalog domowy konta. Katalog nieistniejący jest pomijany.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ katalogi umiejętności są odkrywane jednorazowo przy uruchamianiu sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_SNAPSHOT_EVERY_N_TURNS",
    kind: "number",
    fallback: 10,
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli",
    description:
      "Co ile zakończonych tur jądro sesji Code CLI zapisuje obraz stanu tożsamości sesji i historii tur w katalogu images katalogu sesji. Liczba całkowita nieujemna; wartość 0 wyłącza obrazy okresowe, a obraz przy rozwidleniu i przy zamknięciu sesji powstaje nadal. Wznowienie odtwarza stan z najnowszego obrazu i dalszych zdarzeń dziennika events.jsonl.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Obrazy zapisane wcześniej pozostają w katalogu sesji i są używane przy wznowieniu.",
    execution: "brak",
  },
  {
    name: "DANACO_SNAPSHOT_INCREMENTAL",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Sesje",
    program: "danaco-code-cli",
    description:
      "Pomija zapis obrazu jądra sesji Code CLI, gdy żaden magazyn stanu nie zmienił się od poprzedniego obrazu tej sesji. Wartość false zapisuje każdy obraz okresowy i obraz przy zamknięciu sesji.",
    effect: "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_STATE_ROOT",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Katalog stanu Code CLI użyty dosłownie. Bez wartości katalog wynika z systemu: w systemie Windows podkatalog danaco-code w katalogu LOCALAPPDATA, w systemie macOS podkatalog danaco-code w katalogu Library/Application Support, w pozostałych systemach podkatalog danaco-code w katalogu XDG_STATE_HOME albo .local/state w katalogu domowym.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Stan zapisany w poprzednim katalogu nie jest przenoszony.",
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
    name: "DANACO_TEAM_BROADCAST_MAX",
    kind: "number",
    fallback: 20,
    tab: "Code CLI / Zespół",
    program: "danaco-code-cli",
    description:
      "Najwyższa liczba adresatów wiadomości broadcast narzędzia SendMessage w jednym wywołaniu.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TEAM_INBOX_POLL_MS",
    kind: "number",
    fallback: 700,
    tab: "Code CLI / Zespół",
    program: "danaco-code-cli",
    description:
      "Okres odpytywania skrzynki zespołu w milisekundach, przewidziany jako odstęp pollera skrzynki. W bieżącym kodzie żaden moduł nie odczytuje tej wartości.",
    effect: "Zmiana nie ma obecnie skutku w działaniu kodu.",
    execution: "brak",
  },
  {
    name: "DANACO_TEAM_REMOTE_SESSION",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Zespół",
    program: "danaco-code-cli",
    description:
      "Zezwala na adresowanie sesji zdalnej w narzędziu SendMessage; adresowanie zdalne wymaga uprawnienia sieciowego.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TEAM_TEARDOWN_PARK_MS",
    kind: "number",
    fallback: 30000,
    tab: "Code CLI / Zespół",
    program: "danaco-code-cli",
    description:
      "Czas parkowania zespołu przy rozwiązaniu przez TeamTeardown w milisekundach, zanim stan zespołu wygaśnie.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TELEMETRY_DISABLED",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Jawne wyłączenie telemetrii Code CLI. Wartość prawdziwa wyłącza telemetrię niezależnie od zmiennych DANACO_CODE_CLI_TELEMETRY i DANACO_TELEMETRY_ENABLED; nie powstaje wtedy żaden eksporter, nie jest rejestrowany żaden pomiar i nie jest wysyłane żadne żądanie.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_TELEMETRY_ENABLED",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Włącza telemetrię Code CLI. Domyślnie telemetria jest wyłączona i nie wykonuje żadnej pracy. Włączenie samej telemetrii nie włącza poszczególnych sygnałów: logi, metryki i ślady włączają odrębne zmienne, a odbiorcę eksportu wskazuje zmienna DANACO_TELEMETRY_EXPORTERS.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI. Zmienna DANACO_CODE_CLI_TELEMETRY, gdy jest ustawiona, ma pierwszeństwo.",
    execution: "brak",
  },
  {
    name: "DANACO_TELEMETRY_ENDPOINT",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Adres bazowy odbiornika zgodnego z protokołem OTLP przez HTTP w kodowaniu JSON, do którego eksporter otlp wysyła logi, metryki i ślady pod ścieżkami /v1/logs, /v1/metrics i /v1/traces. Akceptowane są adresy protokołów http i https bez danych uwierzytelniających w treści adresu; adres niepoprawny jest traktowany jak brak adresu, a eksporter otlp bez adresu nie wysyła niczego.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_TELEMETRY_EXPORTERS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Lista eksporterów telemetrii rozdzielona przecinkami. Rozpoznawane nazwy: jsonl (pliki w katalogu DANACO_TELEMETRY_EXPORT_DIR), console (strumień diagnostyczny), otlp (odbiornik wskazany zmienną DANACO_TELEMETRY_ENDPOINT) oraz noop. Nazwy nieznane są pomijane. Pusta lista oznacza brak eksportu.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_TELEMETRY_EXPORT_DIR",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Katalog zapisu eksportu plikowego JSONL: pliki logs.jsonl, spans.jsonl i metrics.jsonl. Katalog musi istnieć; przy pustej wartości albo braku katalogu eksporter jsonl niczego nie zapisuje.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_TELEMETRY_HEADERS",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Nagłówki dołączane do każdego żądania eksportera otlp, zapisane jako lista par klucz=wartość rozdzielonych przecinkami, na przykład do uwierzytelnienia u odbiorcy. Pary bez znaku równości lub z pustym kluczem są pomijane. Wartości nie trafiają do dzienników ani do eksportowanych sygnałów.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
    sensitive: true,
  },
  {
    name: "DANACO_TELEMETRY_LOGS_ENABLED",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Włącza sygnał logów telemetrii: dzienniki strukturalne, zdarzenia sesji i wpisy diagnostyki trafiają do eksporterów. Działa tylko przy włączonej telemetrii.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_TELEMETRY_LOG_FORMAT",
    kind: "string",
    fallback: "json",
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Format wierszy eksportera console: json albo text. Wartość nieznana jest zastępowana wartością domyślną.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
    allowed: ["json", "text"],
  },
  {
    name: "DANACO_TELEMETRY_LOG_LEVEL",
    kind: "string",
    fallback: "warn",
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Najniższy poziom rekordów dziennika przekazywanych do eksporterów: off, error, warn, info albo debug. Wartość nieznana jest zastępowana wartością domyślną.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
    allowed: ["off", "error", "warn", "info", "debug"],
  },
  {
    name: "DANACO_TELEMETRY_MASK_SECRETS",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Maskuje dane wrażliwe przed eksportem: wartości atrybutów o nazwach poświadczeń oraz w treści dzienników, nazwach i atrybutach spanów oraz etykietach metryk nagłówki okaziciela, klucze, tokeny JWT, dane uwierzytelniające w adresach i przypisania wartości do nazw poświadczeń. Wyłączenie maskowania nie jest zalecane.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_TELEMETRY_MAX_QUEUE",
    kind: "number",
    fallback: 2048,
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Pojemność kolejki spanów oczekujących na eksport oraz największa liczba jednocześnie oczekujących żądań eksportera otlp. Po przekroczeniu pojemności najstarsze spany są odrzucane, a nowe żądania eksportu są pomijane.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI. Wartość ujemna lub niebędąca liczbą jest zastępowana wartością domyślną.",
    execution: "brak",
    range: [0, 1000000],
  },
  {
    name: "DANACO_TELEMETRY_METRICS_ENABLED",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Włącza sygnał metryk telemetrii: koszty, zużycie tokenów, czasy wykonania narzędzi, czasy i liczba żądań do modelu oraz operacje powolne. Działa tylko przy włączonej telemetrii.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_TELEMETRY_METRICS_FLUSH_MS",
    kind: "number",
    fallback: 60000,
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Okres cyklicznego zrzutu metryk i spanów do eksporterów w milisekundach. Wartość zero wyłącza zrzut cykliczny; zrzut końcowy następuje przy zamknięciu sesji.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI. Wartość ujemna lub niebędąca liczbą jest zastępowana wartością domyślną.",
    execution: "brak",
    range: [0, 86400000],
  },
  {
    name: "DANACO_TELEMETRY_RESOURCE_ATTRS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Dodatkowe atrybuty zasobu dołączane do wszystkich sygnałów, zapisane jako lista par klucz=wartość rozdzielonych przecinkami. Pary bez znaku równości lub z pustym kluczem są pomijane.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_TELEMETRY_SAMPLE_RATIO",
    kind: "number",
    fallback: 1,
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Współczynnik próbkowania śladów z przedziału od zera do jedności, rozstrzygany raz dla całej sesji. Zero wyłącza eksport śladów, jedność eksportuje ślad każdej sesji.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
    range: [0, 1],
  },
  {
    name: "DANACO_TELEMETRY_SCHEMA_VERSION",
    kind: "number",
    fallback: 1,
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Wersja schematu kodowania eksportowanych sygnałów.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI. Wartość ujemna lub niebędąca liczbą jest zastępowana wartością domyślną.",
    execution: "brak",
    range: [0, 1000],
  },
  {
    name: "DANACO_TELEMETRY_SERVICE_NAME",
    kind: "string",
    fallback: "danaco-code",
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Nazwa usługi zapisywana w zasobie telemetrii jako atrybut service.name.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_TELEMETRY_SERVICE_VERSION",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Wersja usługi zapisywana w zasobie telemetrii jako atrybut service.version. Pusta wartość oznacza brak atrybutu.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
    execution: "brak",
  },
  {
    name: "DANACO_TELEMETRY_TIMEOUT_MS",
    kind: "number",
    fallback: 10000,
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Limit czasu pojedynczego żądania eksportera otlp w milisekundach. Wartość zero wyłącza limit. Żądanie przerwane po upływie limitu jest pomijane, a błąd nie wpływa na pracę sesji.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI. Wartość ujemna lub niebędąca liczbą jest zastępowana wartością domyślną.",
    execution: "brak",
    range: [0, 600000],
  },
  {
    name: "DANACO_TELEMETRY_TRACES_ENABLED",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Telemetria",
    program: "danaco-code-cli",
    description:
      "Włącza sygnał śladów telemetrii: spany sesji, tur, wywołań narzędzi, agentów i żądań do modelu powiązane wspólnym identyfikatorem śladu. Działa tylko przy włączonej telemetrii.",
    effect: "Zmiana obowiązuje od następnej sesji Code CLI.",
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
    name: "DANACO_TOOLS_AGENTS_BASE_DIR_TEMPLATE",
    kind: "string",
    fallback: "{data}/agents/{user}",
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Szablon katalogu bazowego, w którym narzędzia agentów w tle przechowują stan agentów konta. W szablonie symbol {data} zastępowany jest katalogiem danych produktu właściwym dla systemu operacyjnego, symbol {host} nazwą hosta bez domeny, a symbol {user} nazwą konta systemowego.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_CLI_ARGS",
    kind: "list",
    fallback: ["-p", "--output-format", "stream-json", "--input-format", "stream-json", "--verbose"],
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Argumenty wiersza poleceń przekazywane programowi agenta w tle przed argumentami identyfikatora sesji lub wznowienia, które są dodawane automatycznie.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia agenta w tle.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_CLI_COMMAND",
    kind: "string",
    fallback: "danaco-code",
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Nazwa lub ścieżka programu, który uruchamia proces agenta w tle.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia agenta w tle.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_DEFAULT_MODEL",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Model agenta w tle stosowany, gdy argument model nie został podany. Pusta wartość oznacza brak modelu domyślnego z tej zmiennej. Gdy lista DANACO_TOOLS_AGENTS_MODELS jest niepusta, model domyślny również musi do niej należeć.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Model spoza niepustej listy dozwolonych jest odrzucany z błędem niepoprawnego argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_DEFAULT_TYPE",
    kind: "string",
    fallback: "ogolny",
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Typ agenta w tle stosowany, gdy argument type nie został podany. Wartość powinna należeć do listy ze zmiennej DANACO_TOOLS_AGENTS_TYPES.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_DESCRIPTION_MAX_CHARS",
    kind: "number",
    fallback: 120,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków krótkiego opisu celu agenta (argument description), wyświetlanego na liście agentów. Dłuższy opis jest odrzucany.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Argument spoza dozwolonej długości jest odrzucany z błędem niepoprawnego argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_ERROR_LIMIT",
    kind: "number",
    fallback: 500,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków komunikatu błędu zapisywanego w stanie agenta w tle, który zakończył pracę błędem. Dłuższy komunikat jest skracany.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia agenta w tle.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_FOLLOW",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Przełącznik określający, czy narzędzie uruchamiające agenta w tle ma po uruchomieniu czekać na jego wynik i zwracać go w tej samej odpowiedzi. Wartość false oznacza zwrócenie odpowiedzi zaraz po starcie agenta.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_FOLLOW_STEP_S",
    kind: "number",
    fallback: 30,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Czas w sekundach pojedynczego oczekiwania na wynik, powtarzanego przy włączonym śledzeniu uruchomienia (DANACO_TOOLS_AGENTS_FOLLOW), aż agent zakończy pracę.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_FULL_RESULT_LIMIT",
    kind: "number",
    fallback: 10000,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków pełnego wyniku agenta w tle, zwracana wtedy, gdy opis ma postać pełną. Dłuższy wynik jest obcinany do tej liczby znaków.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_GOAL_LIMIT",
    kind: "number",
    fallback: 120,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków opisu celu agenta w tle zapisywanego przy jego uruchomieniu oraz pokazywanego w opisie i na liście agentów. Dłuższy opis jest skracany.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_IDLE_CLOSE_S",
    kind: "number",
    fallback: 60,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Czas w sekundach bezczynności agenta w tle po otrzymaniu wyniku tury, po którym wejście procesu jest zamykane, jeżeli nie czekają na niego wiadomości.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia agenta w tle.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_LIST_WAIT_MAX_S",
    kind: "number",
    fallback: 600,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Najwyższa dopuszczalna wartość argumentu wait_s w sekundach przy odczycie listy agentów w tle. Rzeczywisty czas oczekiwania jest mniejszy z tej wartości i granicy ustalonej zmienną DANACO_TOOLS_AGENTS_WAIT_MAX_S.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Argument powyżej tej wartości jest odrzucany z błędem niepoprawnego argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_MAX_BUDGET_USD",
    kind: "number",
    fallback: 1000,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa wartość argumentu budget_usd, czyli budżetu agenta w tle w dolarach amerykańskich, wliczając wznowienia. Wartość 0 argumentu oznacza budżet przyjęty z roli agenta.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Argument spoza zakresu od 0 do tej wartości jest odrzucany z błędem niepoprawnego argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_MAX_SCOPE_DIRS",
    kind: "number",
    fallback: 10,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa liczba katalogów w argumencie write_scope, który wskazuje jedyne katalogi dostępne dla agenta w tle do zapisu. Dłuższa lista jest odrzucana.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Zbyt długa lista jest odrzucana z błędem niepoprawnego argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_MAX_TURNS",
    kind: "number",
    fallback: 1000,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa wartość argumentu max_turns, czyli limitu tur agenta w tle. Wartość 0 argumentu oznacza limit przyjęty z roli agenta, a bez roli brak limitu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Argument spoza zakresu od 0 do tej wartości jest odrzucany z błędem niepoprawnego argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_MESSAGE_MAX_CHARS",
    kind: "number",
    fallback: 50000,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków wiadomości (argument text) wysyłanej do działającego agenta w tle. Dłuższa wiadomość jest odrzucana.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Argument spoza dozwolonej długości jest odrzucany z błędem niepoprawnego argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_MODELS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Lista dozwolonych modeli agenta w tle, czyli wartości argumentu model. Pusta lista oznacza brak ograniczenia, a model spoza niepustej listy jest odrzucany.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Model spoza niepustej listy jest odrzucany z błędem niepoprawnego argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_NOTIFY_DEFAULT",
    kind: "string",
    fallback: "finish",
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Domyślny tryb powiadomienia o zmianie stanu agenta w tle, stosowany, gdy argument notify nie został podany. Argument przyjmuje wartości none (bez powiadomienia), finish (zakończenie, błąd i zatrzymanie) oraz error (wyłącznie błąd).",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_REMOTE_QUEUE_LIMIT",
    kind: "number",
    fallback: 16,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa liczba agentów zdalnych oczekujących w kolejce na wolne miejsce w jednej sesji. Po jej osiągnięciu uruchomienie kolejnego agenta zdalnego jest odrzucane z błędem limitu. Wartość 0 wyłącza kolejkę: agent ponad limit współbieżności jest odrzucany.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_REMOTE_RESUME_DELAY_S",
    kind: "number",
    fallback: 5,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Czas oczekiwania w sekundach przed każdą próbą wznowienia połączenia agenta z celem zdalnym po utracie połączenia.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia agenta.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_REMOTE_RESUME_MAX",
    kind: "number",
    fallback: 3,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa liczba automatycznych wznowień połączenia z celem zdalnym po jego utracie w trakcie pracy agenta. Wznowienie kontynuuje sesję Code CLI agenta. Po wyczerpaniu liczby agent przechodzi w stan błędu. Wartość 0 wyłącza wznowienia.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia agenta.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_REMOTE_RUNNING_LIMIT",
    kind: "number",
    fallback: 2,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa liczba jednocześnie pracujących agentów w tle uruchamianych na celu zdalnym (izolacja remote) w jednej sesji. Po jej osiągnięciu kolejny agent zdalny trafia do kolejki oczekujących i startuje, gdy któryś agent zdalny zakończy pracę. Wartość 0 wyłącza ograniczenie.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_REQUEST_MAX",
    kind: "number",
    fallback: 300,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków ostatniej prośby agenta w tle skierowanej do agenta głównego, pokazywanej w opisie agenta. Dłuższa prośba jest skracana.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_RESULT_MAX_CHARS",
    kind: "number",
    fallback: 4000,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków wyniku agenta w tle zwracana w jednym opisie. Dłuższy wynik jest skracany po zastosowaniu limitu wierszy.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_RESULT_MAX_LINES",
    kind: "number",
    fallback: 40,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa liczba wierszy wyniku agenta w tle zwracana w jednym opisie. Dłuższy wynik jest skracany, a w opisie podawana jest informacja o skróceniu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_RESULT_STEP_MAX",
    kind: "number",
    fallback: 60,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków opisu ostatniego kroku agenta w tle, pokazywanego przy odczycie stanu pracującego agenta. Dłuższy opis jest skracany.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_RESULT_WAIT_MAX_S",
    kind: "number",
    fallback: 1800,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Najwyższa dopuszczalna wartość argumentu wait_s w sekundach przy odczycie wyniku agenta w tle. Rzeczywisty czas oczekiwania jest mniejszy z tej wartości i granicy ustalonej zmienną DANACO_TOOLS_AGENTS_WAIT_MAX_S, a przy śledzeniu uruchomienia granicy ustalonej zmienną DANACO_TOOLS_AGENTS_FOLLOW_STEP_S.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Argument powyżej tej wartości jest odrzucany z błędem niepoprawnego argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_RUNNING_LIMIT",
    kind: "number",
    fallback: 5,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa liczba jednocześnie pracujących agentów w tle w jednej sesji. Po jej osiągnięciu uruchomienie kolejnego agenta jest odrzucane, dopóki któryś agent nie zakończy pracy albo nie zostanie zatrzymany.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_START_WAIT_S",
    kind: "number",
    fallback: 2,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Czas w sekundach, przez który narzędzie uruchamiające agenta w tle czeka po uruchomieniu na potwierdzenie jego startu, zanim zwróci odpowiedź.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_STEP_LIMIT",
    kind: "number",
    fallback: 160,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków opisu kroku agenta w tle zapisywanego podczas jego pracy. Dłuższy opis jest skracany.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia agenta w tle.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_STOP_GRACE_S",
    kind: "number",
    fallback: 15,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Łączny czas w sekundach od zapisania znacznika zatrzymania, po upływie którego proces agenta w tle, jeżeli nadal działa, jest kończony sygnałem SIGTERM. Wartość mniejsza od wartości zmiennej DANACO_TOOLS_AGENTS_STOP_WAIT_S powoduje wysłanie sygnału bezpośrednio po czasie oczekiwania.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_STOP_WAIT_S",
    kind: "number",
    fallback: 2.5,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Czas w sekundach, przez który narzędzie zatrzymujące agenta w tle czeka na zakończenie jego procesu po zapisaniu znacznika zatrzymania.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_TASK_MAX_CHARS",
    kind: "number",
    fallback: 100000,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków treści zadania (argument task) przy uruchamianiu agenta w tle. Dłuższe zadanie jest odrzucane.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Argument spoza dozwolonej długości jest odrzucany z błędem niepoprawnego argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_TASK_MIN_CHARS",
    kind: "number",
    fallback: 20,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Najmniejsza liczba znaków treści zadania (argument task) przy uruchamianiu agenta w tle. Krótsze zadanie jest odrzucane.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Argument spoza dozwolonej długości jest odrzucany z błędem niepoprawnego argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_TOTAL_LIMIT",
    kind: "number",
    fallback: 1000,
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Największa łączna liczba agentów w tle pracujących na serwerze, liczona dla wszystkich sesji. Po jej osiągnięciu uruchomienie kolejnego agenta jest odrzucane.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_TYPES",
    kind: "list",
    fallback: ["ogolny", "rozpoznanie", "wykonawca", "weryfikator", "orkiestrator"],
    tab: "Code CLI / Agenci w tle",
    program: "danaco-code-cli",
    description:
      "Lista dozwolonych typów agenta w tle, czyli wartości argumentu type. Typ spoza listy jest odrzucany.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Argument spoza listy jest odrzucany z błędem niepoprawnego argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_WAIT_MAX_S",
    kind: "number",
    fallback: 3,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Największy czas oczekiwania w sekundach na zmianę stanu agenta w tle w jednym wywołaniu narzędzi listy i wyniku. Wartość ogranicza argument wait_s tych narzędzi.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_AGENTS_WORK_TIME_S",
    kind: "number",
    fallback: 14400,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Najdłuższy czas w sekundach jednej tury pracy procesu agenta w tle. Po jego upływie proces jest kończony sygnałem SIGTERM.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia agenta w tle.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_AUDIT_FILE",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Ścieżka pliku dziennika zdarzeń narzędzi w formacie JSON, do którego dopisywane są kolejne rekordy. Pusta wartość oznacza plik „danaco-tools/audit.jsonl” w katalogu tymczasowym środowiska. Błąd zapisu do dziennika jest pomijany i nie przerywa działania narzędzia.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_CACHE_DIR",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Katalog, w którym narzędzia podstawowe przechowują pamięć podręczną na dysku. Pusta wartość oznacza katalog „danaco-tools/cache” w katalogu tymczasowym środowiska.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_CACHE_MAX_MB",
    kind: "number",
    fallback: 64,
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Największy łączny rozmiar pamięci podręcznej na dysku, wyrażony w megabajtach. Narzędzia podstawowe ograniczają zawartość pamięci podręcznej do tego rozmiaru.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_CURSOR_TTL_S",
    kind: "number",
    fallback: 300,
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Czas ważności kursora stronicowania wyników, wyrażony w sekundach. Po jego upływie kursor przestaje być przyjmowany i wynik trzeba pobrać ponownie.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_MASK_MIN_RESULT_VALUE",
    kind: "number",
    fallback: 16,
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Liczba znaków wartości w parze nazwa=wartość, powyżej której wartość jest maskowana w treści wyniku narzędzia. Wartości o tej długości lub krótsze pozostają bez zmian.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_MASK_MIN_VALUE",
    kind: "number",
    fallback: 8,
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Najmniejsza liczba znaków wartości w parze nazwa=wartość, od której wartość jest maskowana w dzienniku. Wartości krótsze niż ta liczba pozostają bez zmian.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_MASK_RESULTS",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Włącza maskowanie wartości wyglądających na poświadczenia w treści wyniku zwracanego przez narzędzia. Wartość fałszywa wyłącza maskowanie wyników; inna wartość pozostawia je włączone.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca rozpoznanym przełącznikiem jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_OUTPUT_TOKENS",
    kind: "number",
    fallback: 25000,
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Domyślny limit tokenów wyniku, z którego wylicza się dopuszczalną liczbę znaków wyniku. Limit ten zastępuje zmienna MAX_MCP_OUTPUT_TOKENS, jeżeli zawiera liczbę całkowitą.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_OVERFLOW_DIR_NAME",
    kind: "string",
    fallback: "danaco-tools-results",
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Nazwa podkatalogu, w którym zapisywane są pełne wyniki przekraczające limit rozmiaru. Podkatalog jest tworzony w katalogu tymczasowym środowiska, a gdy go brak, w katalogu „.cache” w katalogu domowym, z uprawnieniami wyłącznie właściciela.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_OVERFLOW_KEEP_S",
    kind: "number",
    fallback: 172800,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Czas przechowywania plików z wynikami przekraczającymi limit rozmiaru, wyrażony w sekundach. Domyślnie są to dwie doby.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_PREVIEW_DIFFS_MAX_BYTES",
    kind: "number",
    fallback: 209715200,
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Największy łączny rozmiar plików z podglądem różnic przechowywanych w katalogu podglądu, wyrażony w bajtach. Porządkowanie katalogu stosuje ten limit do łącznego rozmiaru plików.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_PREVIEW_DIFFS_MAX_FILES",
    kind: "number",
    fallback: 500,
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Największa liczba plików z podglądem różnic przechowywanych w katalogu podglądu. Porządkowanie katalogu stosuje ten limit do liczby plików.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_PREVIEW_DIFF_MAX_BYTES",
    kind: "number",
    fallback: 2097152,
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Największy rozmiar pojedynczego zapisanego podglądu różnic, wyrażony w bajtach. Treść dłuższa jest obcinana do tego rozmiaru.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_PREVIEW_ENABLED",
    kind: "string",
    fallback: "1",
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Włącza kanał podglądu, w którym narzędzia zapisują podsumowania zdarzeń i różnice zmian do późniejszego wyświetlenia. Wyłącza go wyłącznie wartość „0”; każda inna wartość pozostawia podgląd włączony.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_PREVIEW_KEEP_PER_KIND",
    kind: "number",
    fallback: 20,
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Liczba najnowszych pozycji podglądu zachowywanych dla każdego rodzaju zdarzeń na liście najnowszych pozycji. Starsze pozycje nie są na tej liście zachowywane.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_PREVIEW_ROWS",
    kind: "number",
    fallback: 10,
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Największa liczba wierszy tabeli podglądu wyświetlanych w jednym zestawieniu. Dalsze pozycje nie są w zestawieniu pokazywane.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_READ_TOOL",
    kind: "string",
    fallback: "mcp__Danaco__Read",
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Nazwa narzędzia odczytu, którą komunikaty o nadwyżce wyniku podają jako sposób odczytania pełnej treści. Pusta wartość oznacza nazwę domyślną.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_REMOTE_RECONNECT_ATTEMPTS",
    kind: "number",
    fallback: 3,
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Liczba ponownych prób nawiązania połączenia z celem zdalnym, gdy łącze nie zostało zestawione (odmowa połączenia, brak trasy, przekroczony czas, nierozpoznana nazwa). Odmowa uwierzytelnienia i niezgodny klucz hosta kończą próby od razu, a polecenie, które zdążyło ruszyć, nie jest ponawiane. Wartość 0 wyłącza ponawianie.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_REMOTE_RECONNECT_DELAY_MS",
    kind: "number",
    fallback: 500,
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Odstęp przed pierwszą ponowną próbą połączenia z celem zdalnym w milisekundach. Każda kolejna próba podwaja odstęp, do wartości DANACO_TOOLS_CORE_REMOTE_RECONNECT_MAX_DELAY_MS.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_REMOTE_RECONNECT_MAX_DELAY_MS",
    kind: "number",
    fallback: 8000,
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Górna granica odstępu między ponownymi próbami połączenia z celem zdalnym w milisekundach. Wartość mniejsza od 1 jest podnoszona do 1.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_RESULTS_DIR",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Katalog, w którym zapisywane są wyniki działania narzędzi, w tym pliki wskazane parametrem zapisu wyniku. Pusta wartość oznacza katalog „danaco-tools/activity” w katalogu tymczasowym środowiska.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_RESULT_MAX_CHARS",
    kind: "number",
    fallback: 10000,
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Górna granica liczby znaków wyniku przyjmowanego przez Code CLI, wyliczanej z limitu tokenów wyniku. Wynik nie przekracza tej granicy nawet wtedy, gdy limit tokenów pozwalałby na więcej.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_SAVE_PREVIEW_LINES",
    kind: "number",
    fallback: 10,
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Liczba początkowych wierszy zapisanego wyniku, które narzędzie pokazuje w odpowiedzi jako podgląd.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_SAVE_TO_OVERWRITE",
    kind: "string",
    fallback: "0",
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Określa, czy zapis wyniku nadpisuje istniejący plik. Wartość „1” włącza nadpisywanie; każda inna wartość powoduje dodanie sufiksu do nazwy pliku zamiast nadpisania.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CORE_SAVE_TO_ROOTS",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Narzędzia podstawowe",
    program: "danaco-code-cli",
    description:
      "Lista dodatkowych katalogów, w których dozwolony jest zapis wyniku pod ścieżką bezwzględną. Wpisy rozdziela się dwukropkami, a znak tyldy na początku wpisu oznacza katalog domowy. Katalog wyników jest dozwolony zawsze.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CRON_KEEP_LOGS_PER_JOB",
    kind: "number",
    fallback: 10,
    tab: "Code CLI / Zadania okresowe",
    program: "danaco-code-cli",
    description:
      "Liczba dzienników wykonania zachowywanych dla każdego zadania okresowego. Starsze dzienniki ponad tę liczbę są usuwane. Wartość 0 oznacza niezachowywanie dzienników. Wartości ujemne są traktowane jak 0.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CRON_KILL_GRACE_S",
    kind: "number",
    fallback: 3,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Czas w sekundach między sygnałem SIGTERM a sygnałem SIGKILL wysyłanym do grupy procesów zadania okresowego, które po pierwszym sygnale nadal działa. Wartość 0 oznacza natychmiastowe wysłanie drugiego sygnału. Wartości ujemne są traktowane jak 0.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CRON_MAX_COMMAND",
    kind: "number",
    fallback: 4000,
    tab: "Code CLI / Zadania okresowe",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków polecenia zadania okresowego. Dłuższe polecenie jest odrzucane. Wartości mniejsze od 1 są podnoszone do 1.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Zbyt długie polecenie jest odrzucane z błędem niepoprawnego argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CRON_MAX_INTERVAL_DAYS",
    kind: "number",
    fallback: 366,
    tab: "Code CLI / Zadania okresowe",
    program: "danaco-code-cli",
    description:
      "Najdłuższy dopuszczalny odstęp w dniach w harmonogramie zadania okresowego określonym interwałem. Wartości mniejsze od 1 są podnoszone do 1.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Interwał spoza dozwolonego przedziału jest odrzucany z błędem harmonogramu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CRON_MAX_JOBS",
    kind: "number",
    fallback: 50,
    tab: "Code CLI / Zadania okresowe",
    program: "danaco-code-cli",
    description:
      "Największa liczba jednocześnie aktywnych zadań okresowych. Po jej osiągnięciu dodanie kolejnego zadania jest odrzucane do czasu usunięcia któregoś z istniejących. Wartości mniejsze od 1 są podnoszone do 1.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CRON_MAX_NAME",
    kind: "number",
    fallback: 80,
    tab: "Code CLI / Zadania okresowe",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków nazwy zadania okresowego. Dłuższa nazwa jest obcinana do tej liczby znaków. Wartości mniejsze od 1 są podnoszone do 1.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CRON_MAX_RUNS_LIMIT",
    kind: "number",
    fallback: 100000,
    tab: "Code CLI / Zadania okresowe",
    program: "danaco-code-cli",
    description:
      "Największa wartość pola max_runs, czyli liczby uruchomień, po których zadanie okresowe przestaje być wykonywane. Wartości mniejsze od 1 są podnoszone do 1.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Wartość pola max_runs spoza przedziału od 1 do tej wartości jest odrzucana z błędem niepoprawnego argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CRON_MAX_TEXT",
    kind: "number",
    fallback: 2000,
    tab: "Code CLI / Zadania okresowe",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków komunikatu zadania okresowego. Dłuższy komunikat jest odrzucany. Wartości mniejsze od 1 są podnoszone do 1.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Zbyt długi komunikat jest odrzucany z błędem niepoprawnego argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CRON_MAX_TIMEOUT_S",
    kind: "number",
    fallback: 86400,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Największy limit czasu w sekundach, jaki zadanie okresowe może określić w polu timeout_s. Wartości mniejsze od 1 są podnoszone do 1.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Pole timeout_s spoza przedziału od 1 do tej wartości jest odrzucane z błędem niepoprawnego argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CRON_MIN_INTERVAL_S",
    kind: "number",
    fallback: 30,
    tab: "Code CLI / Zadania okresowe",
    program: "danaco-code-cli",
    description:
      "Najkrótszy dopuszczalny odstęp w sekundach w harmonogramie zadania okresowego określonym interwałem. Wartości mniejsze od 1 są podnoszone do 1.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Interwał spoza dozwolonego przedziału jest odrzucany z błędem harmonogramu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CRON_MISSED_GRACE_S",
    kind: "number",
    fallback: 120,
    tab: "Code CLI / Zadania okresowe",
    program: "danaco-code-cli",
    description:
      "Największe spóźnienie w sekundach, przy którym zadanie okresowe jest jeszcze uruchamiane po planowanym terminie. Zadanie spóźnione bardziej nie jest uruchamiane, a jego następny termin jest wyznaczany od bieżącej chwili. Wartości ujemne są traktowane jak 0.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CRON_PREVIEW_COMMAND_CHARS",
    kind: "number",
    fallback: 120,
    tab: "Code CLI / Zadania okresowe",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków polecenia pokazywanego w komunikacie o uruchomieniu zadania okresowego. Z polecenia usuwane są rozpoznane poświadczenia, a dłuższe polecenie jest obcinane. Wartości mniejsze od 1 są podnoszone do 1.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CRON_PROTECTED_ROOTS",
    kind: "list",
    fallback: ["/etc/danaco/secrets"],
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Lista katalogów chronionych, w których zadania okresowe nie mogą wskazywać katalogu roboczego. Katalog leżący w którymkolwiek z nich oraz katalog nieistniejący albo niebędący katalogiem są odrzucane. Porównanie uwzględnia rzeczywiste ścieżki.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Katalog w obrębie chronionego jest odrzucany z błędem ścieżki chronionej.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CRON_TAIL_LINES",
    kind: "number",
    fallback: 5,
    tab: "Code CLI / Zadania okresowe",
    program: "danaco-code-cli",
    description:
      "Liczba ostatnich niepustych wierszy dziennika wykonania pokazywanych w opisie zadania okresowego. Wartość 0 wyłącza pokazywanie wierszy. Wartości ujemne są traktowane jak 0.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CRON_TAIL_LINE_CHARS",
    kind: "number",
    fallback: 200,
    tab: "Code CLI / Zadania okresowe",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków pojedynczego wiersza dziennika pokazywanego w opisie zadania okresowego. Z wiersza usuwane są rozpoznane poświadczenia, a dłuższy wiersz jest obcinany. Wartości mniejsze od 1 są podnoszone do 1.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_CRON_TIMEOUT_S",
    kind: "number",
    fallback: 900,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Domyślny limit czasu w sekundach wykonania polecenia zadania okresowego, stosowany, gdy zadanie nie określa własnego limitu. Wartość jest ograniczana do przedziału od 1 do wartości zmiennej DANACO_TOOLS_CRON_MAX_TIMEOUT_S.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_BACKUP",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Przełącznik tworzenia kopii zapasowej pliku przed jego zmianą. Wywołanie może zmienić to ustawienie polem backup. Kopie trafiają do katalogu określonego zmienną DANACO_TOOLS_FILES_BACKUP_DIR.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_BACKUP_DIR",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Katalog kopii zapasowych tworzonych przed zmianą pliku, gdy kopie są włączone. Pliki kopii mają rozszerzenie .bak i uprawnienia 0600. Pusta wartość oznacza podkatalog backups katalogu stanu określonego zmienną DANACO_TOOLS_FILES_STATE_DIR.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Gdy katalogu nie można utworzyć albo zapisać w nim kopii, kopia nie powstaje.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_DIFF_MAX_CHARS",
    kind: "number",
    fallback: 1048576,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Największa łączna liczba znaków dawnej i nowej treści, dla której narzędzia zapisu i edycji tworzą różnice w formacie zunifikowanym. Przy większej treści różnice są wstrzymywane.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_DIFF_MAX_LINES",
    kind: "number",
    fallback: 20000,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Największa liczba wierszy, dla której narzędzia zapisu i edycji tworzą różnice w formacie zunifikowanym. Przy większej liczbie wierszy różnice są wstrzymywane.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_EDIT_BATCH",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Przełącznik pola edits, które pozwala zastosować wiele zmian jednego pliku w jednym wywołaniu narzędzia edycji. Po wyłączeniu zmiany należy wykonywać w osobnych wywołaniach.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Użycie pola edits przy wyłączonym przełączniku kończy się błędem.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_EDIT_CONTEXT_LINES",
    kind: "number",
    fallback: 0,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Domyślna liczba wierszy kontekstu pokazywanych wokół zmiany w wyniku edycji. Wartość 0 oznacza brak widoku kontekstu. Wywołanie może wskazać własną wartość w polu context_lines, od 0 do 50.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_EDIT_DIFF",
    kind: "string",
    fallback: "stat",
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Domyślna postać opisu zmiany zwracanego przez narzędzie edycji. Wartość none pomija opis, stat podaje liczbę dodanych i usuniętych wierszy, a unified podaje różnice w formacie zunifikowanym. Przy wywołaniu próbnym bez wskazanej postaci obowiązuje unified. Wywołanie może wskazać własną wartość w polu diff.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość spoza listy jest zastępowana wartością stat.",
    execution: "brak",
    allowed: ["none", "stat", "unified"],
  },
  {
    name: "DANACO_TOOLS_FILES_EDIT_MAX_EDITS",
    kind: "number",
    fallback: 200,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Największa liczba zmian w jednym wywołaniu narzędzia edycji, wskazanych w polu edits, oraz największa liczba operacji w polu ops narzędzia edycji notatników.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Przekroczenie limitu kończy wywołanie błędem argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_EDIT_MAX_MATCHES",
    kind: "number",
    fallback: 100000,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Największa liczba dopasowań, którą narzędzie edycji uwzględnia przy jednej zmianie. Ten sam limit ogranicza wartości pól occurrence i expected_count.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_EDIT_UNDO_KEEP",
    kind: "number",
    fallback: 20,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Liczba migawek umożliwiających cofnięcie zmian, przechowywanych w sesji dla narzędzi zapisu i edycji. Po przekroczeniu liczby najstarsze migawki są usuwane. Wartość 0 albo ujemna wyłącza tworzenie migawek.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_EDIT_VALIDATE",
    kind: "string",
    fallback: "warn",
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Domyślny tryb kontroli składni pliku po edycji. Wartość off wyłącza kontrolę, warn dołącza do wyniku ostrzeżenie o wykrytym problemie, a reject odrzuca zmianę. Wywołanie może wskazać własną wartość w polu validate.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość spoza listy jest zastępowana wartością warn.",
    execution: "brak",
    allowed: ["off", "warn", "reject"],
  },
  {
    name: "DANACO_TOOLS_FILES_EDIT_WHITESPACE",
    kind: "string",
    fallback: "exact",
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Domyślny sposób porównywania białych znaków przy wyszukiwaniu tekstu do zamiany w narzędziu edycji. Wartość exact wymaga dokładnej zgodności, trailing pomija białe znaki na końcu wierszy, indent pomija różnice wcięć, a normalize ujednolica białe znaki. Wywołanie może wskazać własną wartość w polu whitespace.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość spoza listy jest zastępowana wartością exact.",
    execution: "brak",
    allowed: ["exact", "trailing", "indent", "normalize"],
  },
  {
    name: "DANACO_TOOLS_FILES_GLOB_EXCLUDE_DEFAULT",
    kind: "list",
    fallback: ["vcs"],
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Lista domyślnych zestawów wykluczeń stosowanych przez wyszukiwanie plików po nazwie, gdy wywołanie nie wskazuje pola exclude_preset. Pozycje oddziela się przecinkami. Dozwolone są zestawy vcs, deps, build i cache oraz wartość none, która wyłącza wykluczenia.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Nieznana nazwa zestawu powoduje błąd argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_GLOB_MAX_RESULTS",
    kind: "number",
    fallback: 1000,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Domyślna liczba wyników na stronie wyszukiwania plików po nazwie. Wywołanie może wskazać własny limit w polu limit.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_GLOB_TIMEOUT_S",
    kind: "number",
    fallback: 30,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Limit czasu w sekundach przeszukiwania katalogów przez wyszukiwanie plików po nazwie.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_GREP_BACKEND",
    kind: "string",
    fallback: "rg",
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Nazwa programu zewnętrznego uruchamianego przez wyszukiwanie w treści plików oraz przez wyszukiwanie plików po nazwie. Domyślnie jest to program rg.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Gdy programu nie można uruchomić, wywołanie kończy się błędem.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_GREP_MAX_FILESIZE",
    kind: "string",
    fallback: "10M",
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Domyślny największy rozmiar pliku przeszukiwanego w treści, zapisany w postaci przyjmowanej przez program wyszukujący, na przykład 10M. Wywołanie może wskazać własną wartość w polu max_filesize.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_GREP_MAX_LINE_CHARS",
    kind: "number",
    fallback: 500,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Domyślna największa liczba znaków wiersza w wynikach wyszukiwania w treści plików. Wywołanie może wskazać własną wartość w polu max_columns, nie mniejszą niż 20.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_GREP_MAX_MATCHES",
    kind: "number",
    fallback: 1000,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Domyślna największa liczba wyników na stronie wyszukiwania w treści plików. Wywołanie może wskazać własny limit w polu head_limit.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_GREP_THREADS",
    kind: "number",
    fallback: 0,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Domyślna liczba wątków programu wyszukującego w treści plików. Wartość 0 oznacza dobór automatyczny. Wywołanie może wskazać własną wartość w polu threads.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_GREP_TIMEOUT_S",
    kind: "number",
    fallback: 60,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Limit czasu w sekundach pojedynczego wyszukiwania w treści plików.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_MASK_RESULTS",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Przełącznik maskowania danych wrażliwych w treści zwracanej przez odczyt pliku i wyszukiwanie w treści plików. Gdy jest włączony, wykryte dane są zastępowane w wyniku, a rodzaje zamaskowanych danych są podawane w polu masked. Wyłączenie powoduje zwracanie treści bez maskowania.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_MAX_BATCH",
    kind: "number",
    fallback: 20,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Największa liczba plików odczytywanych jednym wywołaniem narzędzia odczytu. Wywołanie wskazujące więcej ścieżek jest odrzucane.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Przekroczenie limitu kończy wywołanie błędem argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_MAX_BYTES",
    kind: "number",
    fallback: 10485760,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Największy rozmiar pliku w bajtach, który narzędzia zapisu, edycji i edycji notatników wczytują i zapisują. Wczytywany plik albo wynik zapisu większy od tego limitu jest odrzucany.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Przekroczenie limitu kończy wywołanie błędem o zbyt dużym rozmiarze.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_MAX_GREP_PATHS",
    kind: "number",
    fallback: 200,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Największa liczba ścieżek, które można przeszukać jednym wywołaniem narzędzia wyszukiwania w treści plików.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_MAX_STAT_PATHS",
    kind: "number",
    fallback: 200,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Największa liczba ścieżek, których metadane można pobrać jednym wywołaniem narzędzia stat.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_NOTEBOOK_OUTPUTS",
    kind: "string",
    fallback: "summary",
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Domyślny zakres wyników komórek zwracanych przy odczycie notatnika. Dostępne wartości to none, summary, text i full. Wywołanie może wskazać własną wartość.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość spoza listy jest zastępowana wartością summary.",
    execution: "brak",
    allowed: ["none", "summary", "text", "full"],
  },
  {
    name: "DANACO_TOOLS_FILES_NOTEBOOK_SOURCE_MAX_CHARS",
    kind: "number",
    fallback: 2000,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Domyślna największa liczba znaków kodu źródłowego komórki zwracanych przy odczycie notatnika. Wywołanie może wskazać własną wartość w polu source_max_chars.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_NOTEBOOK_SYNTAX_CHECK",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Przełącznik domyślnej kontroli składni komórek kodu przy edycji notatnika, wykonywanej programem python3. Wywołanie może zmienić to ustawienie polem syntax_check.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_PATHS_PROTECTED",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Lista ścieżek chronionych, oddzielonych dwukropkami. Narzędzia plików odrzucają odwołania do wskazanej ścieżki, do jej podkatalogów oraz do ścieżek, które po rozwiązaniu dowiązań symbolicznych trafiają w chroniony obszar. Ścieżki względne są liczone od katalogu roboczego, a początkowy znak ~ oznacza katalog domowy konta. Niezależnie od tej zmiennej chronione pozostają pliki środowiska .env (poza szablonami), katalog /root oraz pliki /etc/shadow i /etc/gshadow. Pusta wartość oznacza brak dodatkowych ścieżek chronionych.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_PDF_TIMEOUT_S",
    kind: "number",
    fallback: 120,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Limit czasu w sekundach pojedynczego uruchomienia programu zewnętrznego przy wyodrębnianiu tekstu ze stron dokumentu PDF i ich renderowaniu do obrazów.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_PROGRAM_TIMEOUT_S",
    kind: "number",
    fallback: 60,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Limit czasu w sekundach pojedynczego uruchomienia programu zewnętrznego przez narzędzia plików, na przykład przy przekształcaniu obrazów, wyznaczaniu zarysu i symboli, kontroli składni oraz wyszukiwaniu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_READ_AROUND_MAX_MATCHES",
    kind: "number",
    fallback: 50,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Największa liczba dopasowań wzorca uwzględnianych przy odczycie fragmentów pliku wokół dopasowań.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_READ_ENCODING_FALLBACK",
    kind: "list",
    fallback: ["utf-8", "cp1250", "iso-8859-2"],
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Lista nazw kodowań, które narzędzia plików biorą pod uwagę przy odczycie plików tekstowych bez jawnie wskazanego kodowania. Pozycje oddziela się przecinkami. Lista dotyczy odczytu, wyszukiwania i metadanych oraz wczytywania istniejącej treści przez narzędzia zapisu i edycji.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_READ_FULL_MAX_BYTES",
    kind: "number",
    fallback: 67108864,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Największy rozmiar pliku w bajtach, który narzędzie odczytu wczytuje. Przy większym pliku odczyt jest odrzucany, a komunikat wskazuje wyszukiwanie w treści i pobranie metadanych jako sposób dalszej pracy.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_READ_IMAGE_MAX_BYTES",
    kind: "number",
    fallback: 3500000,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Największy rozmiar obrazu w bajtach dołączanego do wyniku odczytu. Większy obraz jest zmniejszany programem magick, o ile jest dostępny.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Gdy obraz nadal przekracza limit albo nie można go przekształcić, odczyt kończy się błędem o zbyt dużym rozmiarze.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_READ_IMAGE_MAX_DIM",
    kind: "number",
    fallback: 2000,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Największy wymiar obrazu w pikselach (dłuższy bok) dołączanego do wyniku odczytu. Obraz o większym wymiarze jest zmniejszany programem magick, o ile jest dostępny.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Gdy obraz nadal przekracza limit albo nie można go przekształcić, odczyt kończy się błędem o zbyt dużym rozmiarze.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_READ_IMAGE_MODE",
    kind: "string",
    fallback: "block",
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Sposób zwracania obrazów przez odczyt pliku. Wartość block dołącza obraz do wyniku, w razie potrzeby po zmniejszeniu go do limitów rozmiaru i wymiarów. Wartość describe zwraca wyłącznie opis z wymiarami, typem i rozmiarem pliku.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Każda inna wartość jest traktowana jak block.",
    execution: "brak",
    allowed: ["block", "describe"],
  },
  {
    name: "DANACO_TOOLS_FILES_READ_MAX_CHARS",
    kind: "number",
    fallback: 10000,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Domyślna i jednocześnie największa liczba znaków treści zwracanych jednym odczytem plików. Wywołanie może wskazać mniejszy limit w polu max_chars, nie mniejszy od wartości zmiennej DANACO_TOOLS_FILES_READ_MIN_CHARS. Faktyczny limit nie przekracza limitu wyniku narzędzi plików.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_READ_MAX_COLUMNS",
    kind: "number",
    fallback: 4000,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Domyślna największa liczba znaków pojedynczego wiersza zwracanego przez odczyt pliku. Wywołanie może wskazać własną wartość w polu max_columns, nie mniejszą niż 20.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_READ_MAX_LINES",
    kind: "number",
    fallback: 2000,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Domyślna największa liczba wierszy zwracanych jednym odczytem pliku. Wywołanie może wskazać własny limit wierszy w polu limit.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_READ_MIN_CHARS",
    kind: "number",
    fallback: 200,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Najmniejsza liczba znaków, jaką wywołanie odczytu może wskazać w polu max_chars.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_READ_NUMBERS",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Przełącznik numerowania wierszy w treści zwracanej przez odczyt pliku. Numerowanie nie dotyczy notatników. Wywołanie może zmienić to ustawienie polem numbers.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_READ_OUTLINE_THRESHOLD",
    kind: "number",
    fallback: 0,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Liczba wierszy pliku, powyżej której odczyt bez wskazania zakresu zwraca zarys pliku zamiast jego treści. Wartość 0 wyłącza ten mechanizm. Wywołanie może zażądać zarysu albo go odrzucić polem outline_first.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_READ_PDF_DPI",
    kind: "number",
    fallback: 100,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Rozdzielczość w punktach na cal, z jaką strony dokumentu PDF są renderowane do obrazów przy odczycie.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_READ_PDF_IMAGE_PAGES",
    kind: "number",
    fallback: 3,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Największa liczba stron dokumentu PDF, które odczyt zwraca jako obrazy PNG. Pominięte strony są wymienione w osobnym wierszu wyniku.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_READ_PDF_MAX_PAGES",
    kind: "number",
    fallback: 20,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Największa liczba stron dokumentu PDF odczytywanych jednym wywołaniem. Gdy dokument ma więcej stron, wynik zawiera wskazówkę z zakresem kolejnych stron do odczytania.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Zakres stron przekraczający limit jest odrzucany jako błędny argument.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_READ_RANGES_MAX",
    kind: "number",
    fallback: 50,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Największa liczba zakresów wierszy wskazanych w jednym odczycie pliku.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_RESULT_MAX_CHARS",
    kind: "number",
    fallback: 10000,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Górny limit liczby znaków wyniku zwracanego przez narzędzia odczytu i wyszukiwania. Faktyczny limit nie jest mniejszy od wartości zmiennej DANACO_TOOLS_FILES_RESULT_MIN_CHARS. Dłuższa treść jest dzielona na strony albo skracana.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_RESULT_MIN_CHARS",
    kind: "number",
    fallback: 500,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Dolna granica limitu liczby znaków wyniku narzędzi plików. Gdy wartość zmiennej DANACO_TOOLS_FILES_RESULT_MAX_CHARS jest mniejsza, obowiązuje wartość tej zmiennej.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_ROOTS_ALLOWED",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Lista katalogów, poza którymi narzędzia plików nie zapisują ani nie modyfikują plików. Pozycje oddziela się przecinkami, a początkowy znak ~ oznacza katalog domowy konta. Pusta lista oznacza brak ograniczenia do wskazanych katalogów.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Zapis poza wskazanymi katalogami kończy się błędem chronionej ścieżki.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_STALE_CHECK",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Przełącznik kontroli aktualności pliku przed zapisem. Gdy jest włączony, zapis lub edycja istniejącego pliku wymaga wcześniejszego odczytu pliku w tej sesji i nie przechodzi, jeśli plik zmieniono po ostatnim odczycie. Kontrola nie obowiązuje, gdy wywołanie podaje skrót w polu expect_sha256, który jest wtedy sprawdzany zamiast niej.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_STATE_DIR",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Katalog, w którym narzędzia plików przechowują stan odczytów sesji, na podstawie którego sprawdzają, czy plik zmieniono po ostatnim odczycie. Dane każdej sesji trafiają do osobnego podkatalogu. Pusta wartość oznacza katalog danaco-tools/files-state w katalogu tymczasowym wskazanym przez zmienną TMPDIR, TEMP albo TMP, a przy ich braku w katalogu /tmp.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Stan zapisany w poprzednim katalogu nie jest przenoszony.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_WRITE_DIFF",
    kind: "string",
    fallback: "stat",
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Domyślna postać opisu zmiany zwracanego przez narzędzie zapisu. Wartość none pomija opis, stat podaje liczbę dodanych i usuniętych wierszy, a unified podaje różnice w formacie zunifikowanym. Przy wywołaniu próbnym bez wskazanej postaci obowiązuje unified. Wywołanie może wskazać własną wartość w polu diff.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość spoza listy jest zastępowana wartością stat.",
    execution: "brak",
    allowed: ["none", "stat", "unified"],
  },
  {
    name: "DANACO_TOOLS_FILES_WRITE_SKIP_IDENTICAL",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Przełącznik pomijania zapisu, gdy nowa treść jest identyczna z treścią istniejącego pliku. Wywołanie może zmienić to ustawienie polem skip_if_identical.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_FILES_WRITE_VALIDATE",
    kind: "string",
    fallback: "warn",
    tab: "Code CLI / Narzędzia plików",
    program: "danaco-code-cli",
    description:
      "Domyślny tryb kontroli składni pliku po zapisie. Wartość off wyłącza kontrolę, warn dołącza do wyniku ostrzeżenie o wykrytym problemie, a reject odrzuca zapis. Wywołanie może wskazać własną wartość w polu validate.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość spoza listy jest zastępowana wartością warn.",
    execution: "brak",
    allowed: ["off", "warn", "reject"],
  },
  {
    name: "DANACO_TOOLS_GIT_CONTEXT_DEFAULT",
    kind: "number",
    fallback: 3,
    tab: "Code CLI / Narzędzia git",
    program: "danaco-code-cli",
    description:
      "Domyślna liczba wierszy kontekstu wokół zmian w wyniku różnic, gdy wywołanie nie podaje parametru context.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_GIT_CONTEXT_MAX",
    kind: "number",
    fallback: 200,
    tab: "Code CLI / Narzędzia git",
    program: "danaco-code-cli",
    description:
      "Największa liczba wierszy kontekstu, którą wywołanie może zażądać parametrem context. Wartość spoza zakresu od 0 do tego maksimum jest odrzucana z błędem nieprawidłowego argumentu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_GIT_CONVENTIONAL_COMMITS",
    kind: "string",
    fallback: "1",
    tab: "Code CLI / Narzędzia git",
    program: "danaco-code-cli",
    description:
      "Określa, czy nagłówek komunikatu rewizji musi być zgodny z konwencją Conventional Commits. Wymóg wyłącza wyłącznie wartość „0”; każda inna wartość pozostawia go włączony.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Nagłówek niezgodny z konwencją jest odrzucany z błędem nieprawidłowego argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_GIT_LOG_MAX_COUNT_DEFAULT",
    kind: "number",
    fallback: 30,
    tab: "Code CLI / Narzędzia git",
    program: "danaco-code-cli",
    description:
      "Domyślna liczba rewizji zwracanych przez polecenie historii, gdy wywołanie nie podaje parametru max_count.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_GIT_LOG_MAX_COUNT_MAX",
    kind: "number",
    fallback: 500,
    tab: "Code CLI / Narzędzia git",
    program: "danaco-code-cli",
    description:
      "Największa liczba rewizji, którą wywołanie polecenia historii może zażądać parametrem max_count. Wartość spoza zakresu od 1 do tego maksimum jest odrzucana z błędem nieprawidłowego argumentu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_GIT_MESSAGE_MAX_CHARS",
    kind: "number",
    fallback: 20000,
    tab: "Code CLI / Narzędzia git",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków komunikatu rewizji przyjmowanego przez narzędzie git. Dłuższy komunikat jest odrzucany z błędem nieprawidłowego argumentu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_GIT_OVERFLOW_DIR",
    kind: "string",
    fallback: "tools-results",
    tab: "Code CLI / Narzędzia git",
    program: "danaco-code-cli",
    description:
      "Katalog względem katalogu sesji, w którym narzędzie git zapisuje treść wyników przekraczających limit rozmiaru. Wartość jest łączona ze ścieżką katalogu bieżącej sesji.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_GIT_PREVIEW_DIR",
    kind: "string",
    fallback: "preview/diffs",
    tab: "Code CLI / Narzędzia git",
    program: "danaco-code-cli",
    description:
      "Katalog względem katalogu sesji, w którym narzędzie git zapisuje podglądy różnic. Wartość jest łączona ze ścieżką katalogu bieżącej sesji.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_GIT_PROTECTED_BRANCHES",
    kind: "list",
    fallback: ["main", "master", "release/*"],
    tab: "Code CLI / Narzędzia git",
    program: "danaco-code-cli",
    description:
      "Lista wzorców nazw gałęzi chronionych, na których narzędzie git odmawia tworzenia rewizji. Wzorzec może zawierać znaki „*” i „?”, a wielkość liter ma znaczenie. Lista pusta oznacza brak gałęzi chronionych.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Pozycje listy rozdziela się przecinkami, a puste pozycje są pomijane.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_GIT_PROTECTED_PATHS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Narzędzia git",
    program: "danaco-code-cli",
    description:
      "Lista dodatkowych ścieżek, które narzędzie git traktuje jako chronione. Ścieżki względne są rozwiązywane względem katalogu roboczego, a znak tyldy na początku oznacza katalog domowy. Lista jest łączona ze ścieżkami ze zmiennej DANACO_TOOLS_FILES_PATHS_PROTECTED.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Pozycje listy rozdziela się przecinkami, a puste pozycje są pomijane.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_GIT_RESULT_MAX_CHARS",
    kind: "number",
    fallback: 10000,
    tab: "Code CLI / Narzędzia git",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków wyniku narzędzia git zwracanych w odpowiedzi. Treść dłuższa jest kierowana do katalogu nadmiaru wyników określonego zmienną DANACO_TOOLS_GIT_OVERFLOW_DIR.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_GIT_STATUS_LIMIT_DEFAULT",
    kind: "number",
    fallback: 200,
    tab: "Code CLI / Narzędzia git",
    program: "danaco-code-cli",
    description:
      "Domyślna liczba pozycji zwracanych przez polecenie stanu repozytorium, gdy wywołanie nie podaje parametru limitu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_GIT_STATUS_LIMIT_MAX",
    kind: "number",
    fallback: 5000,
    tab: "Code CLI / Narzędzia git",
    program: "danaco-code-cli",
    description:
      "Największa liczba pozycji, którą wywołanie polecenia stanu repozytorium może zażądać parametrem limitu. Wartość spoza zakresu od 1 do tego maksimum jest odrzucana z błędem nieprawidłowego argumentu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_GIT_TIMEOUT_S",
    kind: "number",
    fallback: 30,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Największy czas wykonywania pojedynczego polecenia git, wyrażony w sekundach. Po jego upływie narzędzie zgłasza błąd przekroczenia limitu czasu. Wartość mniejsza niż 1 jest podnoszona do 1, a część ułamkowa jest odrzucana.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_LSP_CTAGS_TIMEOUT_S",
    kind: "number",
    fallback: 20,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Największy czas działania programu ctags przy wyszukiwaniu symboli, wyrażony w sekundach.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_LSP_DEFAULT_LIMIT",
    kind: "number",
    fallback: 100,
    tab: "Code CLI / Nawigacja kodu",
    program: "danaco-code-cli",
    description:
      "Domyślna liczba pozycji zwracanych przez narzędzie nawigacji kodu, gdy wywołanie nie podaje parametru limit.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_LSP_DEFAULT_TIMEOUT_S",
    kind: "number",
    fallback: 20,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Domyślny czas oczekiwania na serwer języka w wywołaniu narzędzia nawigacji kodu, wyrażony w sekundach, gdy wywołanie nie podaje parametru timeout_s.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_LSP_IDLE_S",
    kind: "number",
    fallback: 300,
    tab: "Code CLI / Nawigacja kodu",
    program: "danaco-code-cli",
    description:
      "Czas bezczynności serwera języka, po którym serwer jest zamykany, wyrażony w sekundach. Wartość mniejsza niż 1 jest podnoszona do 1, a część ułamkowa jest odrzucana.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_LSP_INITIALIZE_TIMEOUT_S",
    kind: "number",
    fallback: 40,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Czas oczekiwania na zakończenie inicjalizacji serwera języka, wyrażony w sekundach.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_LSP_LIMIT_MAX",
    kind: "number",
    fallback: 500,
    tab: "Code CLI / Nawigacja kodu",
    program: "danaco-code-cli",
    description:
      "Największa wartość parametru limit przyjmowana przez narzędzia nawigacji kodu i wyszukiwania symboli. Wartość ta jest podawana w schemacie parametrów tych narzędzi.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_LSP_MAX_FILES",
    kind: "number",
    fallback: 20000,
    tab: "Code CLI / Nawigacja kodu",
    program: "danaco-code-cli",
    description:
      "Największa liczba plików przeszukiwanych przy budowaniu indeksu symboli. Po osiągnięciu limitu wynik wyszukiwania zawiera ostrzeżenie, że przeszukano tylko tę liczbę plików.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_LSP_MAX_FILE_BYTES",
    kind: "number",
    fallback: 1000000,
    tab: "Code CLI / Nawigacja kodu",
    program: "danaco-code-cli",
    description:
      "Największy rozmiar pliku źródłowego, który narzędzia nawigacji kodu wczytują, wyrażony w bajtach. Plik większy, nieczytelny albo niebędący zwykłym plikiem jest odrzucany z błędem przekroczenia rozmiaru.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_LSP_MAX_SERVERS",
    kind: "number",
    fallback: 4,
    tab: "Code CLI / Nawigacja kodu",
    program: "danaco-code-cli",
    description:
      "Największa liczba jednocześnie utrzymywanych serwerów języków. Po przekroczeniu limitu zamykane są najdawniej używane serwery. Wartość mniejsza niż 1 jest podnoszona do 1, a część ułamkowa jest odrzucana.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_LSP_PYTHON_TIMEOUT_S",
    kind: "number",
    fallback: 20,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Największy czas działania interpretera Pythona przy sprawdzaniu składni pliku, wyrażony w sekundach.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_LSP_REQUEST_TIMEOUT_S",
    kind: "number",
    fallback: 20,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Domyślny czas oczekiwania na odpowiedź serwera języka na pojedyncze żądanie, wyrażony w sekundach.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_LSP_SEARCH_DEFAULT_LIMIT",
    kind: "number",
    fallback: 50,
    tab: "Code CLI / Nawigacja kodu",
    program: "danaco-code-cli",
    description:
      "Domyślna liczba symboli zwracanych przez narzędzie wyszukiwania symboli, gdy wywołanie nie podaje parametru limit.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_LSP_SERVERS",
    kind: "string",
    fallback: "auto",
    tab: "Code CLI / Nawigacja kodu",
    program: "danaco-code-cli",
    description:
      "Określa, czy narzędzia nawigacji kodu uruchamiają serwery języków. Wartość „off”, bez względu na wielkość liter, wyłącza uruchamianie serwerów i pozostawia analizę lokalną; każda inna wartość je włącza.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_LSP_TIMEOUT_MAX_S",
    kind: "number",
    fallback: 120,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Największa wartość parametru timeout_s przyjmowana przez narzędzie nawigacji kodu, wyrażona w sekundach. Wartość ta jest podawana w schemacie parametrów narzędzia.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SESSION_ACTIVITY_LIMIT_DEFAULT",
    kind: "number",
    fallback: 50,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Domyślna liczba zdarzeń zwracanych przez widok aktywności raportu sesji, gdy wywołanie nie podaje argumentu limit.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia raportu. Wartość spoza zakresu od 1 do DANACO_TOOLS_SESSION_ACTIVITY_LIMIT_MAX powoduje odrzucenie wywołania jako niepoprawnego.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SESSION_ACTIVITY_LIMIT_MAX",
    kind: "number",
    fallback: 500,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Największa liczba zdarzeń, o którą można poprosić argumentem limit w widoku aktywności raportu sesji. Wywołanie z większą wartością jest odrzucane jako niepoprawne.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia raportu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SESSION_ACTIVITY_LINES_DEFAULT",
    kind: "number",
    fallback: 10,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Domyślna liczba wierszy ostatniej aktywności pokazywanych na pulpicie sesji, gdy wywołanie nie podaje argumentu activity_lines. Wartość 0 oznacza brak wierszy aktywności.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość spoza zakresu od 0 do DANACO_TOOLS_SESSION_ACTIVITY_LINES_MAX powoduje odrzucenie wywołania jako niepoprawnego.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SESSION_ACTIVITY_LINES_MAX",
    kind: "number",
    fallback: 50,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Największa liczba wierszy ostatniej aktywności, o którą można poprosić argumentem activity_lines na pulpicie sesji. Wywołanie z większą wartością jest odrzucane jako niepoprawne.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SESSION_AGENTS_FILE",
    kind: "string",
    fallback: "agents.json",
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Nazwa pliku z listą agentów, odczytywanego z katalogu sesji na potrzeby pulpitu sesji. Brak pliku o tej nazwie daje pustą sekcję agentów.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SESSION_COPY_DIR",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Katalog, w którym zapisywana jest kopia raportu sesji. Brak wartości oznacza katalog wskazany zmienną DANACO_SESSION. Kopia nie jest zapisywana, gdy katalog nie istnieje albo nie ma do niego prawa zapisu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia raportu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SESSION_JOBS_FILE",
    kind: "string",
    fallback: "jobs.json",
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Nazwa pliku z listą prac w tle, odczytywanego z katalogu sesji na potrzeby pulpitu sesji. Brak pliku o tej nazwie daje pustą sekcję prac.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SESSION_JOBS_FINISHED_SHOWN",
    kind: "number",
    fallback: 5,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Liczba ostatnio zakończonych prac w tle pokazywanych na pulpicie sesji obok prac aktywnych. Pozostałe zakończone prace są pomijane, a pulpit podaje ich liczbę.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SESSION_REPORT_AUTOSAVE",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Przełącznik automatycznego zapisu raportu sesji. Gdy jest włączony, wygenerowany raport o zakresie sesji jest zapisywany jako plik Markdown w katalogu raportów sesji, a jego kopia trafia do katalogu wskazanego zmienną DANACO_TOOLS_SESSION_COPY_DIR albo DANACO_SESSION. Po wyłączeniu raport nie jest zapisywany.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia raportu. Błąd zapisu nie przerywa generowania raportu i jest zgłaszany jako ostrzeżenie.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SESSION_REPORT_ENABLED",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Przełącznik narzędzia raportu sesji. Po wyłączeniu każde wywołanie tego narzędzia kończy się błędem informującym, że raport jest wyłączony.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SESSION_REPORT_EXPORT_FORMAT",
    kind: "string",
    fallback: "md",
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Domyślny format eksportu raportu sesji. Dozwolone wartości to md (Markdown), html i json.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia raportu. Wartość spoza dozwolonych jest zastępowana wartością md.",
    execution: "brak",
    allowed: ["md", "html", "json"],
  },
  {
    name: "DANACO_TOOLS_SESSION_REPORT_MAX_LINES",
    kind: "number",
    fallback: 40,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Największa liczba wierszy raportu sesji zwracana w jednej odpowiedzi. Pozostałe wiersze są udostępniane kolejnymi stronami przez kursor zwrócony w odpowiedzi.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia raportu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SESSION_RESULTS_DIR",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Katalog nadrzędny katalogów sesji, z którego raport zbiera dane przy zakresach obejmujących więcej niż jedną sesję. Brak wartości oznacza katalog nadrzędny katalogu bieżącej sesji.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia raportu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SESSION_STATUS_ENABLED",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Przełącznik narzędzia pulpitu sesji. Po wyłączeniu każde wywołanie tego narzędzia kończy się błędem informującym, że pulpit sesji jest wyłączony.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SESSION_TASKS_DIR",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Katalog, z którego narzędzia sesji odczytują pliki stanu zadań <nazwa sesji>.json. Brak wartości oznacza podkatalog tasks katalogu wskazanego zmienną DANACO_SESSION, a gdy ten katalog nie jest dostępny, podkatalog danaco-tools/tasks katalogu tymczasowego.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_CANCEL_GRACE_S",
    kind: "number",
    fallback: 3,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Czas w sekundach oczekiwania na zakończenie grupy procesów po sygnale TERM, zanim zostanie użyty sygnał KILL. Dotyczy zatrzymania polecenia po anulowaniu wywołania przez klienta oraz po przekroczeniu limitu czasu timeout_s.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_COLLAPSE_CR",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Włącza zwijanie znaków powrotu karetki w wyjściu polecenia, tak aby pasek postępu nadpisywany w jednym wierszu był zwracany jako jego ostatnia postać. Wyłączenie zachowuje wszystkie pośrednie postacie wiersza.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_COLLAPSE_REPEATS",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Włącza zwijanie powtarzających się kolejno identycznych wierszy wyjścia polecenia. Wywołanie może zmienić to ustawienie polem dedupe_lines. Wyłączenie zachowuje wszystkie powtórzenia.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_COMMAND_MAX_CHARS",
    kind: "number",
    fallback: 100000,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Największa dopuszczalna długość pola command w wywołaniu Bash i PowerShell, liczona w znakach po przycięciu białych znaków na krańcach.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Dłuższe polecenie kończy się błędem argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_ENV_ALLOWED",
    kind: "list",
    fallback: ["DANACO_SESSION", "TMPDIR"],
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Lista nazw zmiennych środowiska, które polecenia Bash i PowerShell mogą otrzymać z pola env wywołania oraz ze środowiska procesu. Zmienne, których nazwa wskazuje poświadczenie, są odrzucane niezależnie od tej listy.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Przekazanie w polu env zmiennej spoza listy kończy się błędem argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_FILTER_CONTEXT_MAX",
    kind: "number",
    fallback: 20,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Największa liczba wierszy otoczenia, jaką wywołanie może zażądać w polu filter_context przy filtrowaniu wyjścia wyrażeniem regularnym. Pole oznacza liczbę wierszy przed i po każdym trafieniu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość pola większa od tego limitu kończy się błędem argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_FILTER_MATCH_MAX",
    kind: "number",
    fallback: 2000,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Największa liczba trafień wyrażenia regularnego uwzględnianych przy filtrowaniu wyjścia polecenia. Trafienia ponad ten limit nie są dołączane do wyniku wraz z otoczeniem.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_FOLLOW",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Włącza śledzenie polecenia, które przeszło do pracy w tle: wywołanie Bash albo PowerShell zwraca wynik dopiero po zakończeniu zadania zamiast natychmiast po przekazaniu go do tła. Wyłączenie przywraca natychmiastowy zwrot z identyfikatorem zadania.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_FOREGROUND",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Włącza uruchamianie poleceń Bash i PowerShell na pierwszym planie. Polecenie, które nie zakończy się w ciągu trzech sekund, jest przekazywane do pracy w tle. Po wyłączeniu każde polecenie musi być uruchamiane z background=true.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wywołanie na pierwszym planie przy wyłączonej zmiennej kończy się błędem disabled.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_GRACE_MAX_S",
    kind: "number",
    fallback: 60,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Największa wartość w sekundach pola grace_s akcji stop narzędzia Jobs, czyli czasu oczekiwania na zakończenie grupy procesów po wysłaniu sygnału, zanim zostanie użyty sygnał KILL.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Pole grace_s większe od tego limitu kończy się błędem argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_HANDOFF_TAIL_CHARS",
    kind: "number",
    fallback: 1500,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków dotychczasowego wyjścia dołączanego do wyniku polecenia, które przekroczyło trzy sekundy pierwszego planu i zostało przekazane do pracy w tle. Dołączany jest koniec wyjścia, a limit nie przekracza limitu znaków wyniku danego wywołania.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_JOBS_DIR",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Katalog, w którym narzędzia Bash i PowerShell przechowują zadania w tle wraz z plikami wyjścia i stanu. Pusta wartość oznacza podkatalog danaco-tools/shell-jobs w katalogu tymczasowym wskazanym przez TMPDIR, TEMP albo TMP, a gdy żadna z tych zmiennych nie jest ustawiona, w katalogu /tmp.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Zadania zapisane w poprzednim katalogu nie są przenoszone.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_JOBS_KEEP_DAYS",
    kind: "number",
    fallback: 2,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Liczba dni, przez które zakończone zadania w tle pozostają w katalogu zadań. Zadania starsze są usuwane podczas sprzątania. Wartość 0 albo ujemna wyłącza sprzątanie, więc zakończone zadania nie są usuwane automatycznie.",
    effect:
      "Zmiana obowiązuje od pierwszego wywołania narzędzia w nowej sesji dla danego katalogu zadań, ponieważ wtedy wykonywane jest sprzątanie.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_JOBS_MAX",
    kind: "number",
    fallback: 8,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Największa liczba jednocześnie działających zadań w tle. Po osiągnięciu limitu uruchomienie kolejnego zadania z background=true jest odrzucane, dopóki któreś zadanie się nie zakończy albo nie zostanie zatrzymane. Wartość mniejsza od 1 jest traktowana jak 1.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Zadania już uruchomione nie są przerywane.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_JOBS_NOTIFY",
    kind: "string",
    fallback: "exit",
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Domyślny tryb powiadomienia o zakończeniu zadania w tle, stosowany, gdy wywołanie nie podaje pola notify. Wartość exit powiadamia o każdym zakończeniu, error tylko o zakończeniu z niezerowym kodem wyjścia, a none wyłącza powiadomienia.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość spoza listy jest zastępowana wartością exit.",
    execution: "brak",
    allowed: ["none", "exit", "error"],
  },
  {
    name: "DANACO_TOOLS_SHELL_JOBS_STALL_S",
    kind: "number",
    fallback: 300,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Czas w sekundach bez nowego wyjścia, po którego przekroczeniu działające zadanie w tle otrzymuje stan STALL. Zadanie nie jest przerywane, a stan służy wyłącznie do wskazania bezczynności. Wartość 0 wyłącza wykrywanie bezczynności.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_JOBS_WAIT_MAX_S",
    kind: "number",
    fallback: 3,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Najdłuższy czas w sekundach, przez jaki jedno wywołanie narzędzi Jobs i Monitor czeka na zakończenie zadania albo na nowe wyjście. Wartość może wyłącznie skrócić stały limit trzech sekund, więc wartości większe od 3 nie mają skutku. Wartość 0 albo ujemna wyłącza czekanie, a wynik jest zwracany od razu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_LIMIT_CPU_S",
    kind: "number",
    fallback: 0,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Górny limit czasu procesora w sekundach dla pojedynczego polecenia. Pole max_cpu_s podane w wywołaniu nie może go przekroczyć, a gdy wywołanie nie podaje limitu, stosowany jest ten limit. Wartość 0 oznacza brak górnego limitu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_LIMIT_MEM_MB",
    kind: "number",
    fallback: 0,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Górny limit pamięci w megabajtach dla pojedynczego polecenia. Pole max_mem_mb podane w wywołaniu nie może go przekroczyć, a gdy wywołanie nie podaje limitu, stosowany jest ten limit. Wartość 0 oznacza brak górnego limitu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_MONITOR_LINES_CEILING",
    kind: "number",
    fallback: 500,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Największa liczba wierszy, jaką wywołanie narzędzia Monitor może zażądać w polu max_lines.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Pole max_lines większe od tego limitu kończy się błędem argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_MONITOR_LINE_MAX_CHARS",
    kind: "number",
    fallback: 500,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków jednego wiersza zwracanego przez narzędzie Monitor. Dłuższe wiersze są obcinane do tej długości po zamaskowaniu poświadczeń.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_MONITOR_MAX_LINES",
    kind: "number",
    fallback: 50,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Domyślna największa liczba wierszy zwracanych w jednym wyniku narzędzia Monitor, stosowana, gdy wywołanie nie podaje pola max_lines. Wynik zawiera najnowsze wiersze.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość poza przedziałem od 1 do DANACO_TOOLS_SHELL_MONITOR_LINES_CEILING kończy się błędem argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_NICE_MAX",
    kind: "number",
    fallback: 19,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Największa wartość pola nice, którą wywołanie może podać w celu obniżenia priorytetu polecenia. Wartość 0 oznacza brak obniżenia priorytetu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Pole nice większe od tego limitu kończy się błędem argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_OUTPUT_HEAD_RATIO",
    kind: "number",
    fallback: 0.375,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Udział początku wyjścia w ciętym wyniku, gdy wyjście przekracza limit znaków. Pozostała część limitu przypada na koniec wyjścia. Wartość jest ograniczana do przedziału od 0,05 do 0,95. Tryby head i tail narzucają własny udział.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość spoza przedziału jest zastępowana najbliższą granicą przedziału.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_OUTPUT_MAX_CHARS",
    kind: "number",
    fallback: 4000,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Domyślna największa liczba znaków wyjścia polecenia zwracana w wyniku narzędzia. Dłuższe wyjście jest skracane do początku i końca z jednym znacznikiem pominięcia. Wartość nie przekracza DANACO_TOOLS_SHELL_RESULT_MAX_CHARS, a wartość ujemna jest traktowana jak 0.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_OUTPUT_MODE",
    kind: "string",
    fallback: "auto",
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Domyślny tryb wyboru wyjścia polecenia w wyniku narzędzia, stosowany, gdy wywołanie nie podaje pola output. Tryby head i tail pokazują wyłącznie początek albo koniec, stderr i errors ograniczają wynik do błędów, summary zwraca kilka ostatnich wierszy, a none pomija wyjście.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość spoza listy jest zastępowana wartością auto.",
    execution: "brak",
    allowed: ["auto", "head_tail", "head", "tail", "stderr", "errors", "summary", "none"],
  },
  {
    name: "DANACO_TOOLS_SHELL_POWERSHELL_FALLBACK",
    kind: "string",
    fallback: "pwsh",
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Ścieżka programu PowerShell stosowana jako ostatnia możliwość, gdy DANACO_TOOLS_SHELL_POWERSHELL_PATH jest pusta, a w katalogach z PATH nie znaleziono programu pwsh ani powershell. Ścieżka jest używana tylko wtedy, gdy wskazuje plik wykonywalny.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_POWERSHELL_PATH",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Ścieżka programu PowerShell używanego przez narzędzie PowerShell. Niepusta wartość ma pierwszeństwo przed wyszukiwaniem programów pwsh i powershell w katalogach z PATH. Pusta wartość oznacza wyszukiwanie w PATH, a następnie ścieżkę DANACO_TOOLS_SHELL_POWERSHELL_FALLBACK.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_PROGRESS_REGEX",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Domyślne wyrażenie regularne, z którego grupy numer 1 odczytywany jest postęp zadania w procentach z końca plików wyjścia. Jest stosowane, gdy wywołanie nie podaje pola progress_regex. Pusta wartość oznacza brak wskazania postępu w procentach.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wyrażenie niepoprawne albo dłuższe niż dopuszczalna długość jest ignorowane, a postęp nie jest wskazywany.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_PROTECTED_PATHS",
    kind: "list",
    fallback: ["/etc/danaco/secrets"],
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Lista katalogów chronionych. Narzędzia Bash i PowerShell odrzucają użycie ścieżki leżącej w którymkolwiek z tych katalogów albo będącej nim jako katalog roboczy cwd oraz jako plik stdin_file. Ścieżki są sprawdzane po rozwinięciu katalogu domowego i rozwiązaniu dowiązań symbolicznych.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Użycie ścieżki chronionej kończy się błędem protected_path.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_PROTECTED_SEGMENTS",
    kind: "list",
    fallback: [".sekrety", ".ssh", ".gnupg"],
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Lista nazw segmentów ścieżki chronionych. Narzędzia Bash i PowerShell odrzucają użycie ścieżki zawierającej którykolwiek z tych segmentów jako katalog roboczy cwd oraz jako plik stdin_file, niezależnie od położenia ścieżki w systemie plików.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Użycie ścieżki chronionej kończy się błędem protected_path.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_QUIET_ON_SUCCESS",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Domyślnie włącza pomijanie wyjścia polecenia, które zakończyło się powodzeniem, stosowane, gdy wywołanie nie podaje pola quiet_on_success.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_READY_TIMEOUT_S",
    kind: "number",
    fallback: 15,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Czas w sekundach oczekiwania na gotowość nowo uruchamianej powłoki sesji Bash. Po jego upływie uruchomienie powłoki jest uznawane za nieudane.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Nieudane uruchomienie powłoki kończy się błędem unavailable z zaleceniem ponowienia wywołania z restart=true.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_RESULT_MAX_CHARS",
    kind: "number",
    fallback: 10000,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Bezwzględny górny limit liczby znaków wyjścia polecenia w jednym wyniku narzędzia. Ogranicza zarówno wartość domyślną DANACO_TOOLS_SHELL_OUTPUT_MAX_CHARS, jak i pole max_output_chars podawane w wywołaniu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Pole max_output_chars większe od tego limitu kończy się błędem argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_STDIN_MAX_CHARS",
    kind: "number",
    fallback: 1000000,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Największa dopuszczalna długość pola stdin w wywołaniu Bash i PowerShell, liczona w znakach.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Dłuższe wejście kończy się błędem argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_STRIP_ANSI",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Włącza usuwanie sekwencji sterujących ANSI z wyjścia polecenia przed jego zwróceniem. Wyłączenie zachowuje te sekwencje w tekście wyniku.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_SUMMARY_LINES",
    kind: "number",
    fallback: 8,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Liczba ostatnich wierszy wyjścia zwracanych w trybie summary.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_TERM_GRACE_S",
    kind: "number",
    fallback: 5,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Domyślny czas w sekundach oczekiwania na zakończenie grupy procesów po sygnale zatrzymania, zanim zostanie użyty sygnał KILL. Dotyczy akcji stop narzędzia Jobs, gdy wywołanie nie podaje pola grace_s.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_TIMEOUT_MAX_S",
    kind: "number",
    fallback: 86400,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Największa wartość w sekundach, jaką wywołanie może podać w polu timeout_s jako limit czasu całego polecenia. Wartość mniejsza od 1 jest traktowana jak 1.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Pole timeout_s większe od tego limitu kończy się błędem argumentu.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_SHELL_USAGE",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Narzędzia powłoki",
    program: "danaco-code-cli",
    description:
      "Włącza dołączanie do danych wyniku polecenia pierwszego planu informacji o zużyciu zasobów, o ile zostały zmierzone. Wyłączenie pomija te informacje.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_TASKS_AUTO_UNBLOCK",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Przełącznik raportowania odblokowanych zadań. Gdy jest włączony, odpowiedź na aktualizację zadania zawiera identyfikatory zadań, które przestały być blokowane przez zmianę. Po wyłączeniu odpowiedź nie zawiera tej informacji.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_TASKS_BATCH_MAX",
    kind: "number",
    fallback: 200,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Największa liczba zadań, które można utworzyć jednym wywołaniem. Wywołanie z większą liczbą zadań jest odrzucane jako niepoprawne.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_TASKS_BOARD_SYNC",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Przełącznik zapisu tablicy zadań. Gdy jest włączony, po każdej zmianie zadań narzędzie zapisuje plik tasks.md w katalogu sesji oraz jego kopię w katalogu wskazanym przez zmienną DANACO_SESSION. Po wyłączeniu plik tablicy nie jest zapisywany.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań. Błąd zapisu pliku nie przerywa operacji i jest zgłaszany jako ostrzeżenie.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_TASKS_CURSOR_PAGE",
    kind: "number",
    fallback: 50,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Liczba zadań zwracanych na jednej stronie listy przy stronicowaniu kursorem, gdy wywołanie nie podaje własnego limitu. Kolejne strony pobiera się, przekazując kursor z poprzedniej odpowiedzi.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_TASKS_DEDUPE",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Domyślne zachowanie przy tworzeniu zadania o temacie identycznym z istniejącym otwartym zadaniem. Gdy jest włączone, zamiast kopii zwracane jest istniejące zadanie. Argument dedupe w wywołaniu ma pierwszeństwo przed tą zmienną.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_TASKS_DESCRIPTION_MAX",
    kind: "number",
    fallback: 20000,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Największa dopuszczalna liczba znaków opisu zadania. Jest to także górna granica argumentu description_max_chars przy pobieraniu zadania. Wywołanie z dłuższym opisem jest odrzucane jako niepoprawne.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań. Zadania już zapisane nie są zmieniane.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_TASKS_DIR",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Katalog plików stanu zadań. Każda sesja zapisuje w nim plik <identyfikator sesji>.json. Brak wartości oznacza podkatalog tasks w katalogu sesji.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań. Zadania zapisane w poprzednim katalogu nie są przenoszone.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_TASKS_HISTORY_KEEP",
    kind: "number",
    fallback: 50,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Liczba ostatnich wpisów historii zmian przechowywanych przy każdym zadaniu. Gdy historia zadania przekracza tę liczbę, najstarsze wpisy są odrzucane. Wartości mniejsze niż 1 są traktowane jak 1.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań. Historia jest skracana przy kolejnej zmianie danego zadania.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_TASKS_LIST_DONE_DAYS",
    kind: "number",
    fallback: 7,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Liczba dni, po upływie których zadania zamknięte są domyślnie pomijane na liście zadań. Pominięte zadania są zliczane, a lista zawiera o nich wskazówkę. Wartość 0 albo ujemna wyłącza pomijanie zadań zamkniętych.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_TASKS_LIST_FORMAT",
    kind: "string",
    fallback: "compact",
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Domyślna postać tekstowa listy zadań, używana wtedy, gdy wywołanie nie wskazuje formatu. Wartość text oznacza zapis opisowy, compact zapis zwięzły, a markdown zapis w języku Markdown.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań. Wartość spoza dozwolonych jest zastępowana wartością compact.",
    execution: "brak",
    allowed: ["text", "compact", "markdown"],
  },
  {
    name: "DANACO_TOOLS_TASKS_LIST_LIMIT_MAX",
    kind: "number",
    fallback: 10000,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Największa wartość argumentu limit, czyli liczby zadań zwracanych przez jedno wywołanie listy zadań. Wartość limit większa od tej zmiennej jest odrzucana jako niepoprawna.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_TASKS_LOCK_TIMEOUT_MS",
    kind: "number",
    fallback: 5000,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Najdłuższy czas w milisekundach, przez jaki narzędzie zadań oczekuje na zwolnienie blokady pliku stanu zajętego przez inny proces. Po jego upływie operacja kończy się błędem informującym, że plik jest zablokowany, i można ją powtórzyć.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_TASKS_MAX",
    kind: "number",
    fallback: 500,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Największa liczba zadań, jaką może zawierać lista zadań jednej sesji. Po jej osiągnięciu narzędzie odrzuca tworzenie kolejnych zadań i zwraca błąd z informacją o limicie. Wartości mniejsze niż 1 są traktowane jak 1.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań. Istniejące zadania nie są usuwane, gdy nowy limit jest niższy od ich liczby.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_TASKS_NATIVE_DIR",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Katalog bazowy kopii zadań zapisywanej dla Code CLI. Kopia trafia do podkatalogu nazwanego identyfikatorem sesji. Brak wartości oznacza podkatalog tasks katalogu wskazanego zmienną DANACO_CONFIG_DIR; gdy i ta zmienna jest pusta, kopia nie jest zapisywana.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań. Zmienna działa tylko przy włączonej zmiennej DANACO_TOOLS_TASKS_NATIVE_SYNC.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_TASKS_NATIVE_SYNC",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Przełącznik zapisu kopii zadań w katalogu Code CLI. Gdy jest włączony i znany jest katalog bazowy, narzędzie zapisuje kopię zadań w podkatalogu nazwanym identyfikatorem sesji. Po wyłączeniu kopia nie jest zapisywana.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań. Bez identyfikatora sesji kopia nie jest zapisywana niezależnie od wartości zmiennej.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_TASKS_PROGRESS_BAR",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Przełącznik paska postępu przy zadaniach. Gdy jest włączony, lista zadań i plik tablicy tasks.md zawierają pasek postępu zadania. Po wyłączeniu pasek jest pomijany.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_TASKS_SUBJECT_MAX",
    kind: "number",
    fallback: 300,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Największa dopuszczalna liczba znaków tematu zadania. Wywołanie z dłuższym tematem jest odrzucane jako niepoprawne.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań. Zadania już zapisane nie są zmieniane.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_TASKS_TAGS_MAX",
    kind: "number",
    fallback: 20,
    tab: "Code CLI / Zadania sesji",
    program: "danaco-code-cli",
    description:
      "Największa liczba etykiet przypisanych do jednego zadania. Wywołanie przekraczające tę liczbę jest odrzucane jako niepoprawne.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia zadań.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_ACTIONS_MAX",
    kind: "number",
    fallback: 50,
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Największa liczba akcji wejścia (ruchów myszy, kliknięć, wpisywania tekstu, klawiszy, dotyku i pauz) przekazywanych w jednym wywołaniu operacji wejścia. Lista pusta albo dłuższa niż limit zostaje odrzucona.",
    effect:
      "Kontrola wartości przy wywołaniu obowiązuje od następnego wywołania narzędzia, a zakres zapisany w opisie schematu narzędzia od następnej sesji. Wartość spoza zakresu powoduje błąd argumentu. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_CATALOG_DIR",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Katalog z wykazem maszyn (plik vms.json) i skillami maszyn. Gdy zmienna jest ustawiona i niepusta, ma pierwszeństwo przed katalogiem wyznaczanym na podstawie trybu katalogu; gdy jest pusta albo nieustawiona, program używa katalogu serwera nexus (tryb lokalny) albo kopii w katalogu pamięci podręcznej konta.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia wykazu maszyn lub narzędzia maszyny. Gdy w wybranym katalogu nie da się odczytać pliku vms.json, wykaz maszyn jest pusty.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_CATALOG_MODE",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Tryb odczytu katalogu maszyn. Wartość „local” (wielkość liter nie ma znaczenia) oznacza odczyt katalogu bezpośrednio z serwera nexus. Każda inna niepusta wartość oznacza tryb zdalny, w którym program korzysta z kopii w pamięci podręcznej konta. Gdy zmienna jest pusta albo nieustawiona, tryb wynika z porównania nazwy hosta z wartością zmiennej DANACO_TOOLS_VM_NEXUS_HOST.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia wykazu maszyn lub narzędzia maszyny.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_CLIENT",
    kind: "string",
    fallback: "danaco-vm",
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Nazwa programu klienta maszyn wirtualnych, który narzędzia maszyn wirtualnych wyszukują w zmiennej PATH i uruchamiają przy każdej operacji. Gdy program nie zostanie znaleziony, operacja kończy się błędem z kodem wyjścia 127 i komunikatem o braku polecenia.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia maszyn wirtualnych.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_COMMAND_MAX_CHARS",
    kind: "number",
    fallback: 20000,
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Największa dopuszczalna liczba znaków polecenia przekazywanego do maszyny w operacji wykonania polecenia. Dłuższe polecenie zostaje odrzucone.",
    effect:
      "Kontrola wartości przy wywołaniu obowiązuje od następnego wywołania narzędzia, a zakres zapisany w opisie schematu narzędzia od następnej sesji. Wartość spoza zakresu powoduje błąd argumentu. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_EXEC_TIMEOUT_DEFAULT_S",
    kind: "number",
    fallback: 1800,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Czas w sekundach wykonywania polecenia wewnątrz maszyny, gdy wywołanie nie podaje pola timeout_s. Do tego czasu program dolicza stały zapas, który wyznacza limit czasu procesu klienta.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_EXEC_TIMEOUT_MAX_S",
    kind: "number",
    fallback: 7200,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Największy dopuszczalny czas w sekundach wykonywania polecenia wewnątrz maszyny (pole timeout_s). Wartość pola większa od limitu zostaje odrzucona.",
    effect:
      "Kontrola wartości przy wywołaniu obowiązuje od następnego wywołania narzędzia, a zakres zapisany w opisie schematu narzędzia od następnej sesji. Wartość spoza zakresu powoduje błąd argumentu. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_FPS_MAX",
    kind: "number",
    fallback: 240,
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Największa liczba klatek na sekundę (pole fps) dopuszczalna w operacji renderowania końcowego. Wartość pola większa od limitu zostaje odrzucona.",
    effect:
      "Kontrola wartości przy wywołaniu obowiązuje od następnego wywołania narzędzia, a zakres zapisany w opisie schematu narzędzia od następnej sesji. Wartość spoza zakresu powoduje błąd argumentu. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_GROUP_LIMIT",
    kind: "number",
    fallback: 500,
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków opisu maszyny w jednym wierszu wykazu maszyn. Dłuższy opis zostaje skrócony na granicy słowa i zakończony wielokropkiem.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia wykazu maszyn. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_IMAGE_LIMIT_BYTES",
    kind: "number",
    fallback: 3000000,
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Największy rozmiar w bajtach zrzutu ekranu maszyny, który zostaje dołączony do wyniku jako obraz PNG. Zrzut większy niż limit jest nadal zapisany w pliku, ale nie jest dołączany do wyniku.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_INSTALL_TIMEOUT_S",
    kind: "number",
    fallback: 900,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Limit czasu w sekundach procesu klienta maszyn wirtualnych dla operacji instalacji pakietu APK lub AAB. Po przekroczeniu limitu proces klienta zostaje zatrzymany, a operacja kończy się błędem z kodem wyjścia 124 i częściowym wyjściem.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_LOGCAT_LINES_MAX",
    kind: "number",
    fallback: 100000,
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Największa liczba wierszy dziennika logcat, którą można zażądać w jednym wywołaniu operacji odczytu dziennika (pole lines). Wartość pola większa od limitu zostaje odrzucona.",
    effect:
      "Kontrola wartości przy wywołaniu obowiązuje od następnego wywołania narzędzia, a zakres zapisany w opisie schematu narzędzia od następnej sesji. Wartość spoza zakresu powoduje błąd argumentu. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_NEXUS_CATALOG",
    kind: "string",
    fallback: join(dataHome(), "programs", "catalog"),
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Ścieżka katalogu programów na serwerze nexus, zawierającego plik vms.json i skille maszyn. Jest odczytywana bezpośrednio w trybie lokalnym i stanowi źródło synchronizacji kopii w trybie zdalnym.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia wykazu maszyn lub narzędzia maszyny.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_NEXUS_HOST",
    kind: "string",
    fallback: "danaco-nexus",
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Nazwa hosta serwera nexus. Porównanie z nazwą bieżącego hosta rozstrzyga o trybie lokalnym katalogu maszyn, gdy tryb nie jest podany wprost. Ta sama nazwa jest adresem źródła przy synchronizacji kopii katalogu programem rsync.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia wykazu maszyn lub narzędzia maszyny.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_PATHS_MAX",
    kind: "number",
    fallback: 100,
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Największa liczba ścieżek, które można podać w jednym wywołaniu operacji pobrania wyników z maszyny. Lista pusta albo dłuższa niż limit zostaje odrzucona.",
    effect:
      "Kontrola wartości przy wywołaniu obowiązuje od następnego wywołania narzędzia, a zakres zapisany w opisie schematu narzędzia od następnej sesji. Wartość spoza zakresu powoduje błąd argumentu. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_PREVIEW_ENABLED",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Przełącznik panelu maszyn wirtualnych. Wartość prawdziwa powoduje, że każda operacja na maszynie wysyła zdarzenie z celem, stanem, skrótem wyniku oraz ścieżką zrzutu, adresem podglądu lub plikiem arkusza. Wartość fałszywa wyłącza wysyłanie tych zdarzeń; sama operacja przebiega bez zmian.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia maszyny. Rozpoznawane wartości to 1, true, yes, on oraz 0, false, no, off; inna wartość daje wartość domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_RENDER_TIMEOUT_S",
    kind: "number",
    fallback: 600,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Limit czasu w sekundach procesu klienta maszyn wirtualnych dla operacji renderowania końcowego (zlecenie, lista, anulowanie i pobranie). Po przekroczeniu limitu proces klienta zostaje zatrzymany, a operacja kończy się błędem z kodem wyjścia 124 i częściowym wyjściem.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_RESULT_LIMIT",
    kind: "number",
    fallback: 10000,
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków wyniku zwracanego przez narzędzia maszyn wirtualnych i narzędzie wykazu maszyn. Dłuższy wynik zostaje ucięty, a jego pełny tekst zapisany w pliku tymczasowym, którego ścieżkę podaje dopisek na końcu wyniku. Ta sama wartość wyznacza także miejsce dla skilla maszyny w wyniku wykazu.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_RUN_TIMEOUT_S",
    kind: "number",
    fallback: 300,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Limit czasu w sekundach procesu klienta maszyn wirtualnych dla operacji uruchomienia aplikacji, odczytu dziennika logcat, wysłania wejścia i zmiany profilu. Po przekroczeniu limitu proces klienta zostaje zatrzymany, a operacja kończy się błędem z kodem wyjścia 124 i częściowym wyjściem.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_SAMPLES_MAX",
    kind: "number",
    fallback: 100000,
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Największa liczba próbek renderowania (pole samples) dopuszczalna w operacji renderowania końcowego. Wartość pola większa od limitu zostaje odrzucona.",
    effect:
      "Kontrola wartości przy wywołaniu obowiązuje od następnego wywołania narzędzia, a zakres zapisany w opisie schematu narzędzia od następnej sesji. Wartość spoza zakresu powoduje błąd argumentu. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_SHEET_WAIT_DEFAULT_S",
    kind: "number",
    fallback: 90,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Czas w sekundach oczekiwania na zbudowanie arkusza podglądu, gdy wywołanie operacji arkusza nie podaje pola wait_s. Do tego czasu program dolicza stały zapas, który wyznacza limit czasu całej operacji.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_SHEET_WAIT_MAX_S",
    kind: "number",
    fallback: 3600,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Największy dopuszczalny czas w sekundach oczekiwania na zbudowanie arkusza podglądu (pole wait_s operacji arkusza). Wartość pola większa od limitu zostaje odrzucona.",
    effect:
      "Kontrola wartości przy wywołaniu obowiązuje od następnego wywołania narzędzia, a zakres zapisany w opisie schematu narzędzia od następnej sesji. Wartość spoza zakresu powoduje błąd argumentu. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_SHORT_TIMEOUT_S",
    kind: "number",
    fallback: 120,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Limit czasu w sekundach procesu klienta maszyn wirtualnych dla krótkich operacji: zrzutu ekranu, odczytu drzewa interfejsu i adresu podglądu. Po przekroczeniu limitu proces klienta zostaje zatrzymany, a operacja kończy się błędem z kodem wyjścia 124 i częściowym wyjściem.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_START_TIMEOUT_S",
    kind: "number",
    fallback: 300,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Limit czasu w sekundach procesu klienta maszyn wirtualnych dla operacji uruchomienia sesji, liczony po doliczeniu czasu oczekiwania w kolejce podanego w polu wait_s. Po przekroczeniu limitu proces klienta zostaje zatrzymany, a operacja kończy się błędem z kodem wyjścia 124 i częściowym wyjściem.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_STATUS_TIMEOUT_S",
    kind: "number",
    fallback: 60,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Limit czasu w sekundach procesu klienta maszyn wirtualnych dla operacji sprawdzenia stanu puli maszyn. Po przekroczeniu limitu proces klienta zostaje zatrzymany, a operacja kończy się błędem z kodem wyjścia 124 i częściowym wyjściem.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_STOP_TIMEOUT_S",
    kind: "number",
    fallback: 120,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Limit czasu w sekundach procesu klienta maszyn wirtualnych dla operacji zakończenia sesji. Po przekroczeniu limitu proces klienta zostaje zatrzymany, a operacja kończy się błędem z kodem wyjścia 124 i częściowym wyjściem.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_SUMMARY_CHARS",
    kind: "number",
    fallback: 160,
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków skrótu wyniku operacji wyświetlanego w panelu maszyn wirtualnych. Dłuższy skrót zostaje skrócony na granicy słowa i zakończony wielokropkiem.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_SYNC_INTERVAL_S",
    kind: "number",
    fallback: 600,
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Czas w sekundach, przez który kopia katalogu maszyn po udanej synchronizacji jest uznawana za aktualną. Po jego upływie następne wywołanie uruchamia synchronizację w tle. Synchronizacja dotyczy wyłącznie trybu zdalnego, gdy program Programs jest wyłączony, i wymaga zgody bramki uprawnień.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_SYNC_RETRY_S",
    kind: "number",
    fallback: 180,
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Czas w sekundach, który musi upłynąć po nieudanej synchronizacji albo po braku zgody bramki uprawnień, zanim program podejmie kolejną próbę. Synchronizacja dotyczy wyłącznie trybu zdalnego, gdy program Programs jest wyłączony, i wymaga zgody bramki uprawnień.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_SYNC_TIMEOUT_S",
    kind: "number",
    fallback: 300,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Limit czasu w sekundach pojedynczej synchronizacji kopii katalogu maszyn programem rsync. Po jego przekroczeniu proces zostaje zatrzymany, a synchronizacja jest liczona jako nieudana. Synchronizacja dotyczy wyłącznie trybu zdalnego, gdy program Programs jest wyłączony, i wymaga zgody bramki uprawnień.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_TOUCH_TIMEOUT_S",
    kind: "number",
    fallback: 60,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Limit czasu w sekundach procesu klienta maszyn wirtualnych dla pojedynczej akcji dotyku (stuknięcie, przeciągnięcie, wpisanie tekstu, klawisz) w operacji wejścia na maszynie z systemem Android. Po przekroczeniu limitu proces klienta zostaje zatrzymany, a operacja kończy się błędem z kodem wyjścia 124 i częściowym wyjściem.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_TRANSFER_TIMEOUT_S",
    kind: "number",
    fallback: 1800,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Limit czasu w sekundach procesu klienta maszyn wirtualnych dla operacji przesłania plików do maszyny i pobrania wyników z maszyny. Po przekroczeniu limitu proces klienta zostaje zatrzymany, a operacja kończy się błędem z kodem wyjścia 124 i częściowym wyjściem.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_VM_WAIT_MAX_S",
    kind: "number",
    fallback: 86400,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Największy dopuszczalny czas w sekundach, przez jaki operacja może czekać w kolejce na wolne miejsce albo na zakończenie renderowania (pole wait_s). Wartość pola większa od limitu zostaje odrzucona.",
    effect:
      "Kontrola wartości przy wywołaniu obowiązuje od następnego wywołania narzędzia, a zakres zapisany w opisie schematu narzędzia od następnej sesji. Wartość spoza zakresu powoduje błąd argumentu. Wartość niebędąca liczbą skończoną jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_BATCH",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Przełącznik włączający pobieranie wielu adresów jednym wywołaniem narzędzia Fetch. Wartość 1 udostępnia argument urls z dodatkowymi adresami pobieranymi równolegle. Przy wartości 0 użycie tego argumentu kończy się błędem informującym o wyłączeniu pobierania wsadowego.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ definicja narzędzia jest budowana przy jego rejestracji.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_BATCH_MAX",
    kind: "number",
    fallback: 8,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Największa liczba adresów w jednym wywołaniu pobierania wsadowego. Przekroczenie limitu kończy wywołanie błędem. Zmienna działa tylko przy włączonym pobieraniu wsadowym.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość nieliczbowa jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_CACHE_DIR",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Katalog pamięci podręcznej odpowiedzi narzędzia Fetch. Brak wartości oznacza podkatalog web w katalogu pamięci podręcznej rdzenia narzędzi.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wpisy zapisane w poprzednim katalogu nie są przenoszone.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_CACHE_MAX_BYTES",
    kind: "number",
    fallback: 67108864,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Największa łączna wielkość pamięci podręcznej pobierania na dysku, wyrażona w bajtach. Po jej przekroczeniu najstarsze pliki są usuwane.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość nieliczbowa jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_CACHE_TTL_S",
    kind: "number",
    fallback: 900,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Domyślny czas ważności odpowiedzi zapisanej w pamięci podręcznej pobierania, wyrażony w sekundach. Odpowiedź zawierająca własne wskazówki w nagłówku Cache-Control jest oceniana na ich podstawie. Wartość 0 albo ujemna wyłącza pamięć podręczną pobierania.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość nieliczbowa jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_COMPRESSION",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Przełącznik zezwalający serwerowi na przesyłanie odpowiedzi w postaci skompresowanej (gzip lub deflate). Wartość 0 powoduje żądanie treści bez kompresji.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_IMAGES",
    kind: "string",
    fallback: "alt",
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Domyślny sposób przedstawiania obrazów w wyniku narzędzia Fetch. Wartość alt zastępuje obraz jego tekstem alternatywnym, a wartość drop pomija obrazy.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wywołujący może zastąpić tę wartość argumentem images.",
    execution: "brak",
    allowed: ["drop", "alt"],
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_LINKS",
    kind: "string",
    fallback: "inline",
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Domyślny sposób przedstawiania odnośników w wyniku narzędzia Fetch. Wartość inline umieszcza odnośniki w tekście, wartość list zbiera je w postaci przypisów, a wartość none je usuwa.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wywołujący może zastąpić tę wartość argumentem links.",
    execution: "brak",
    allowed: ["inline", "list", "none"],
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_MAIN_ONLY",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Domyślne ustawienie argumentu main_only narzędzia Fetch. Wartość 1 ogranicza wynik do treści głównej strony, bez nawigacji, stopek i skryptów, a wartość 0 zwraca całą treść.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wywołujący może zastąpić tę wartość argumentem main_only.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_MAX_BYTES",
    kind: "number",
    fallback: 2097152,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Największa liczba bajtów treści odpowiedzi, którą narzędzie Fetch pobiera z jednego adresu. Po przekroczeniu limitu pobieranie zostaje przerwane, a wynik zawiera ostrzeżenie, że pobrano tylko początek treści.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość nieliczbowa jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_MAX_REDIRECTS",
    kind: "number",
    fallback: 5,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Największa liczba przekierowań, które narzędzie Fetch śledzi w jednym żądaniu. Po jej przekroczeniu żądanie kończy się błędem przekroczenia limitu przekierowań. Wartość 0 wyłącza śledzenie przekierowań.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość nieliczbowa jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_OUTLINE_THRESHOLD",
    kind: "number",
    fallback: 0,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Próg długości przetworzonego tekstu strony HTML, wyrażony w znakach, powyżej którego narzędzie Fetch zwraca zamiast pełnej treści zarys strony. Wartość 0 wyłącza zarys. Zarys nie jest zwracany, gdy wywołanie wskazuje sekcję albo szukaną frazę.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość nieliczbowa jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_PAGE_BYTES",
    kind: "number",
    fallback: 9500,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Domyślny rozmiar jednej strony wyniku narzędzia Fetch w bajtach UTF-8. Pozostała część wyniku jest zwracana kolejnymi wywołaniami z argumentem offset. Rozmiar nie przekracza największej dopuszczalnej strony wynikającej ze zmiennych DANACO_TOOLS_WEB_FETCH_PAGE_MAX_BYTES i DANACO_TOOLS_WEB_RESULT_MAX_CHARS.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wywołujący może zastąpić tę wartość argumentem max_bytes. Wartość nieliczbowa jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_PAGE_MAX_BYTES",
    kind: "number",
    fallback: 9700,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Największy rozmiar jednej strony wyniku narzędzia Fetch w bajtach UTF-8, jaki może wskazać wywołujący argumentem max_bytes. Faktyczny limit jest mniejszą z wartości tej zmiennej oraz limitu wyniku DANACO_TOOLS_WEB_RESULT_MAX_CHARS pomniejszonego o stały zapas na wiersz sterujący, i nie spada poniżej najmniejszego rozmiaru strony.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość nieliczbowa jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_RETRIES",
    kind: "number",
    fallback: 1,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Liczba dodatkowych prób pobrania adresu po niepowodzeniu przejściowym. Wartość 0 oznacza pojedynczą próbę bez ponowień; wartość ujemna jest traktowana jak 0.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość nieliczbowa jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_REVALIDATE",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Przełącznik określający, czy po upływie czasu ważności wpisu pamięci podręcznej narzędzie Fetch sprawdza u serwera, czy treść uległa zmianie. Wartość 1 włącza ponowną weryfikację, a wartość 0 powoduje ponowne pobranie treści bez weryfikacji.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_TIMEOUT_S",
    kind: "number",
    fallback: 30,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Domyślny limit czasu pobierania adresu przez narzędzie Fetch, wyrażony w sekundach. Wywołujący narzędzie może zastąpić tę wartość argumentem timeout_s o wartości od 1 do 300 sekund.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość nieliczbowa jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_FETCH_USER_AGENT",
    kind: "string",
    fallback: "Danaco Code CLI",
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Wartość nagłówka User-Agent wysyłanego w żądaniach narzędzia Fetch. Wartość domyślna nie zawiera adresów poczty elektronicznej ani danych konta.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_HOSTS_DENIED",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Lista hostów i sieci, z którymi narzędzie Fetch nie łączy się, rozdzielona przecinkami lub białymi znakami. Wpis w postaci nazwy odrzuca ten host i jego poddomeny, a wpis w postaci sieci w notacji CIDR odrzuca adresy należące do tej sieci. Wielkość liter nie ma znaczenia, a puste wpisy są pomijane. Pusta wartość oznacza brak listy.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Odrzucone żądanie kończy się błędem polityki sieci.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_LOCAL_ALLOWED",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Przełącznik zezwalający narzędziu Fetch na łączenie się z adresami lokalnymi i niepublicznymi, a także z nazwą localhost i nazwami usług metadanych chmury. Przy wartości 0 takie adresy są odrzucane przez politykę sieci.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_OVERFLOW_DIR",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Katalog, w którym narzędzie Fetch zapisuje pełny tekst wyniku przekraczającego rozmiar jednej strony. Brak wartości oznacza podkatalog danaco-tools-results w katalogu wskazanym przez zmienną TMPDIR, a gdy ta jest pusta, w katalogu .cache w katalogu domowym.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Pliki zapisane w poprzednim katalogu nie są przenoszone.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_PREVIEW_ENABLED",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Przełącznik zapisu zdarzeń podglądu operatora dla narzędzi sieci. Zamaskowane zdarzenia trafiają do pliku events.jsonl w podkatalogu preview katalogu sesji oraz do stanu web.json z ostatnimi zdarzeniami. Wartość 0 wyłącza ten zapis. Błąd zapisu nie zmienia wyniku narzędzia.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_PREVIEW_MAX_BYTES",
    kind: "number",
    fallback: 8388608,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Największy rozmiar pliku zdarzeń podglądu narzędzi sieci, wyrażony w bajtach. Po przekroczeniu rozmiaru plik jest zastępowany nowym, a poprzedni zostaje zachowany pod nazwą z przyrostkiem .1.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość nieliczbowa jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_RESULT_MAX_CHARS",
    kind: "number",
    fallback: 10000,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Limit rozmiaru wyniku narzędzi sieci, wyrażony w znakach, z którego wyznaczany jest największy rozmiar strony wyniku narzędzia Fetch. Od tego limitu odejmowany jest zapas na wiersz sterujący stronicowania.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość nieliczbowa jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_SEARCH_DEFAULT_LIMIT",
    kind: "number",
    fallback: 8,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Domyślna liczba wyników zwracanych przez narzędzie SearchWeb, gdy wywołanie nie wskazuje argumentu limit. Wartość mieści się w zakresie od 1 do wartości DANACO_TOOLS_WEB_SEARCH_MAX_LIMIT.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ wartość jest zapisana w definicji narzędzia. Wartość nieliczbowa jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_SEARCH_ENABLED",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Przełącznik udostępniający narzędzie SearchWeb. Wartość 0 usuwa to narzędzie z listy narzędzi.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ lista narzędzi jest ustalana przy rejestracji.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_SEARCH_MAX_LIMIT",
    kind: "number",
    fallback: 10,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Największa liczba wyników, którą wywołujący może zażądać od narzędzia SearchWeb argumentem limit. Najmniejsza dopuszczalna liczba wyników wynosi 1.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ wartość jest zapisana w definicji narzędzia. Wartość nieliczbowa jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_SEARCH_MAX_QUERY",
    kind: "number",
    fallback: 500,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Największa długość zapytania przekazywanego narzędziu SearchWeb, wyrażona w znakach. Dłuższe zapytanie jest odrzucane jako błędny argument.",
    effect:
      "Zmiana obowiązuje od następnej sesji, ponieważ wartość jest zapisana w definicji narzędzia. Wartość nieliczbowa jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_SEARCH_MAX_SNIPPET",
    kind: "number",
    fallback: 400,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Największa długość fragmentu opisu przy jednym wyniku wyszukiwania, wyrażona w znakach.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość nieliczbowa jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_SEARCH_URL",
    kind: "string",
    fallback: "https://html.duckduckgo.com/html/",
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Adres dostawcy wyszukiwania używanego przez narzędzie SearchWeb. Do adresu dołączane są parametry zapytania, a dostawca musi zwracać wyniki w formacie strony HTML zgodnym z analizatorem narzędzia. Pusta wartość oznacza adres domyślny.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_TLS_CA_FILE",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Ścieżka pliku z dodatkowym certyfikatem urzędu certyfikacji, którym narzędzie Fetch weryfikuje połączenia TLS. Brak wartości oznacza użycie wyłącznie magazynu systemowego.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_TOOLS_WEB_URL_MAX_LENGTH",
    kind: "number",
    fallback: 8192,
    tab: "Code CLI / Narzędzia sieci",
    program: "danaco-code-cli",
    description:
      "Największa dopuszczalna długość adresu w żądaniu narzędzia Fetch, wyrażona w znakach. Limit dotyczy również adresów wskazanych w przekierowaniach.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość nieliczbowa jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_TOO_SERVICE_ENABLED",
    kind: "boolean",
    fallback: false,
    tab: "Code CLI / Usługi",
    program: "danaco-config-deploy (wykaz enabled.tsv w katalogu systemd serwera nexus)",
    description:
      "Włącza usługę danaco-too.service (Danaco Too to projekt w budowie, nie świadczona usługa) przy wdrożeniu konfiguracji na danaco-server.",
    effect:
      "Przy wartości false danaco-config-deploy nie tworzy dowiązania danaco-too.service w katalogu multi-user.target.wants, a istniejące dowiązanie usuwa i zatrzymuje jednostkę przy następnym wdrożeniu. Wartość true przywraca dowiązanie. Pozostałe jednostki projektu nie zależą od tej zmiennej.",
    execution: "brak",
  },
  {
    name: "DANACO_TRASH_RM_PATHS",
    kind: "list",
    fallback: [],
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Lista pełnych ścieżek opakowań usuwających pliki do kosza, rozdzielona przecinkami. Guard usuwania uznaje wywołanie takiego opakowania za bezpieczne także pod sudo. Do listy dołączane są ścieżki ze slotów serwera, o ile są ustawione; w profilu standalone lista jest domyślnie pusta.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia guarda usuwania.",
    execution: "brak",
  },
  {
    name: "DANACO_TRIGGER_LISTEN_ADDRESS",
    kind: "string",
    fallback: "127.0.0.1",
    tab: "Code CLI / Wyzwalacze zdalne",
    program: "danaco-code-cli",
    description:
      "Adres interfejsu, na którym odbiornik webhooków wyzwalaczy zdalnych przyjmuje zgłoszenia. Odbiornik jest uruchamiany przy utworzeniu pierwszego wyzwalacza w sesji usługi. Wartość inna niż adres pętli zwrotnej udostępnia odbiornik w sieci.",
    effect: "Zmiana obowiązuje od następnego uruchomienia odbiornika, czyli od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TRIGGER_LISTEN_PATH",
    kind: "string",
    fallback: "/hooks",
    tab: "Code CLI / Wyzwalacze zdalne",
    program: "danaco-code-cli",
    description:
      "Ścieżka bazowa adresów webhooków wyzwalaczy zdalnych. Adres wyzwalacza ma postać ścieżki bazowej, ukośnika i identyfikatora wyzwalacza.",
    effect: "Zmiana obowiązuje od następnego uruchomienia odbiornika, czyli od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TRIGGER_LISTEN_PORT",
    kind: "number",
    fallback: 18490,
    tab: "Code CLI / Wyzwalacze zdalne",
    program: "danaco-code-cli",
    description:
      "Port TCP odbiornika webhooków wyzwalaczy zdalnych. Wartość zero oznacza port przydzielony przez system operacyjny. Zajęty port kończy utworzenie wyzwalacza błędem listener_unavailable.",
    effect: "Zmiana obowiązuje od następnego uruchomienia odbiornika, czyli od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TRIGGER_LOG_LIMIT",
    kind: "number",
    fallback: 200,
    tab: "Code CLI / Wyzwalacze zdalne",
    program: "danaco-code-cli",
    description:
      "Największa liczba wpisów dziennika uruchomień przechowywanych dla jednego wyzwalacza zdalnego. Najstarsze wpisy są usuwane po przekroczeniu limitu.",
    effect: "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TRIGGER_MAX_TRIGGERS",
    kind: "number",
    fallback: 64,
    tab: "Code CLI / Wyzwalacze zdalne",
    program: "danaco-code-cli",
    description:
      "Największa liczba jednocześnie istniejących wyzwalaczy zdalnych w sesji. Utworzenie kolejnego wyzwalacza po osiągnięciu limitu kończy się błędem limit_reached.",
    effect: "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TRIGGER_PAYLOAD_MAX",
    kind: "number",
    fallback: 65536,
    tab: "Code CLI / Wyzwalacze zdalne",
    program: "danaco-code-cli",
    description:
      "Największy rozmiar ładunku jednego zgłoszenia webhooka w bajtach. Większe zgłoszenie jest odrzucane i zapisywane w dzienniku uruchomień wyzwalacza.",
    effect: "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TRIGGER_PROMPT_MAX",
    kind: "number",
    fallback: 4000,
    tab: "Code CLI / Wyzwalacze zdalne",
    program: "danaco-code-cli",
    description:
      "Największa liczba znaków polecenia przypisanego wyzwalaczowi zdalnemu. Dłuższe polecenie jest odrzucane jako błędny argument narzędzia RemoteTrigger.",
    effect: "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TRIGGER_PUBLIC_URL",
    kind: "string",
    fallback: "",
    tab: "Code CLI / Wyzwalacze zdalne",
    program: "danaco-code-cli",
    description:
      "Zewnętrzny adres bazowy ogłaszany nadawcom webhooków, na przykład adres serwera pośredniczącego. Pusta wartość oznacza adres wyprowadzony z adresu i portu nasłuchu.",
    effect: "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_TRUSTED_BIN_DIRS",
    kind: "list",
    fallback: ["/usr/local/sbin", "/usr/local/bin"],
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Lista katalogów programów zaufanych, rozdzielona przecinkami. Programy z tych katalogów oraz z katalogów ze slotów serwera nie są traktowane jako skrypty napisane przez model.",
    effect:
      "Zmiana obowiązuje od następnej oceny reguł trybu pracy.",
    execution: "brak",
  },
  {
    name: "DANACO_USER_TOKEN",
    kind: "string",
    fallback: "",
    sensitive: true,
    tab: "Code CLI / Uwierzytelnianie",
    program: "danaco-code-cli",
    description:
      "Dawna nazwa zmiennej DANACO_ACCESS_KEY, przyjmowana jako jej alias: klucz dostępu konta Danaco wysyłany do zdalnej bramy API wyłącznie w nagłówku Authorization w postaci Bearer. Gdy ustawiono obie zmienne, pierwszeństwo ma DANACO_ACCESS_KEY. Tryb zdalny bramy wymaga także DANACO_API_GATEWAY_URL.",
    effect:
      "Zmiana obowiązuje od następnej sesji. Klucz nie jest odświeżany.",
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
  {
    name: "DANACO_VM_LOCAL_ACCEL",
    kind: "string",
    fallback: "auto",
    tab: "Code CLI / Maszyny wirtualne",
    program: "danaco-code-cli",
    description:
      "Mechanizm akceleracji maszyn wirtualnych budowanych na hoście Code CLI. Wartość „auto” wybiera mechanizm według systemu hosta: kvm w systemie Linux, hvf w systemie macOS, whpx w systemie Windows. Wartości „kvm”, „hvf”, „whpx” i „tcg” wymuszają wskazany mechanizm; mechanizm niedostępny w systemie hosta jest zastępowany emulacją programową tcg. Brak akceleracji sprzętowej nie blokuje budowy maszyny: Code CLI zgłasza ostrzeżenie i uruchamia maszynę na emulacji programowej, która jest wolniejsza.",
    effect:
      "Zmiana obowiązuje od następnej oceny zdolności hosta albo następnego startu maszyny. Wartość nierozpoznana działa jak „auto”.",
    execution: "brak",
  },
  {
    name: "DANACO_VM_LOCAL_CATALOG_URL",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca dla ścieżek",
    program: "danaco-code-cli",
    description:
      "Adres https katalogu wzorców maszyn wirtualnych (plik vms.json oraz skille w podkatalogu skills). Gdy zmienna jest ustawiona, Code CLI pobiera kopię katalogu przez https bez użycia SSH, po uzyskaniu zgody na dostęp do sieci; transport https ma pierwszeństwo przed kopiowaniem programem rsync. Adres inny niż https jest odrzucany. Gdy zmienna jest pusta albo nieustawiona, transport https jest wyłączony.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia wykazu maszyn lub narzędzia maszyny, po upływie odstępu synchronizacji.",
    execution: "brak",
  },
  {
    name: "DANACO_WORKFLOW_BUDGET_TOKENS",
    kind: "number",
    fallback: 0,
    tab: "Code CLI / Workflow",
    program: "danaco-code-cli",
    description:
      "Budżet całego workflow w tokenach; przekroczenie przerywa przebieg. Wartość zero oznacza brak limitu.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_WORKFLOW_BUDGET_USD",
    kind: "number",
    fallback: 0,
    tab: "Code CLI / Workflow",
    program: "danaco-code-cli",
    description:
      "Budżet całego workflow w USD; przekroczenie przerywa przebieg. Wartość zero oznacza brak limitu.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_WORKFLOW_JOURNAL",
    kind: "boolean",
    fallback: true,
    tab: "Code CLI / Workflow",
    program: "danaco-code-cli",
    description:
      "Włącza zapis dziennika workflow na dysku, który służy do wznowienia przebiegu od pierwszego niezapisanego wywołania agent(). Po wyłączeniu dziennik jest przechowywany wyłącznie w pamięci.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_WORKFLOW_MAX_CONCURRENT",
    kind: "number",
    fallback: 4,
    tab: "Code CLI / Workflow",
    program: "danaco-code-cli",
    description:
      "Rozmiar puli slotów workflow, czyli najwyższa liczba agentów uruchamianych równolegle; wartość zero oznacza brak limitu.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_WORKFLOW_OUTPUT_SCHEMA_MAX",
    kind: "number",
    fallback: 16384,
    tab: "Code CLI / Workflow",
    program: "danaco-code-cli",
    description:
      "Najwyższy rozmiar schematu wyjścia agenta workflow w znakach; większy schemat jest odrzucany.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_WORKFLOW_SIZE_WARNING",
    kind: "number",
    fallback: 32768,
    tab: "Code CLI / Workflow",
    program: "danaco-code-cli",
    description:
      "Próg rozmiaru wejścia workflow w znakach, powyżej którego wynik zawiera ostrzeżenie o rozmiarze.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_WORKFLOW_STAGGER_MS",
    kind: "number",
    fallback: 0,
    tab: "Code CLI / Workflow",
    program: "danaco-code-cli",
    description:
      "Odstęp w milisekundach rozsuwający starty kolejnych slotów puli workflow.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_WORKFLOW_STALL_RESTART_LIMIT",
    kind: "number",
    fallback: 2,
    tab: "Code CLI / Workflow",
    program: "danaco-code-cli",
    description:
      "Najwyższa liczba ponowień agenta workflow po wykryciu zastoju lub utraconej odpowiedzi.",
    effect: "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_WORK_ANALYSIS_LIMIT",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Próg długości analizowanego polecenia powłoki w trybie pracy, wyrażony liczbą całkowitą. Brak wartości lub wartość pusta oznacza 262144, czyli 256 kB. Wartość mniejsza niż 4096 jest podnoszona do 4096.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia. Wartość niebędąca liczbą całkowitą powoduje błąd analizy polecenia.",
    execution: "brak",
  },
  {
    name: "DANACO_WORK_CONTINUOUS",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Przełącznik trybu pracy ciągłej, który hook kończący turę uwzględnia przy ocenie ukończenia pracy. Tryb jest włączony dla wartości 1, on, true lub tak, bez względu na wielkość liter i białe znaki. Każda inna wartość oraz brak wartości pozostawiają tryb wyłączony, o ile zdarzenie samo go nie wskazuje.",
    effect:
      "Zmiana obowiązuje od następnego zdarzenia zakończenia tury.",
    execution: "brak",
  },
  {
    name: "DANACO_WORK_DEBUG",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Plik dziennika diagnostycznego trybu pracy. Wiersze są dopisywane do pliku wyłącznie wtedy, gdy wartość jest ścieżką bezwzględną, to znaczy zaczyna się od znaku ukośnika. Brak wartości lub ścieżka względna wyłączają zapis.",
    effect:
      "Zmiana obowiązuje od następnego zdarzenia trybu pracy. Błąd zapisu do pliku jest pomijany.",
    execution: "brak",
  },
  {
    name: "DANACO_WORK_DECISIONS_DIR",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Katalog rejestru decyzji trybu pracy. Bez wartości w profilu server jest to katalog w danych podręcznych drugiego serwera, a w profilu standalone podkatalog work-decisions katalogu danych produktu.",
    effect:
      "Zmiana obowiązuje od następnego zapisu decyzji. Decyzje z poprzedniego katalogu nie są przenoszone.",
    execution: "brak",
  },
  {
    name: "DANACO_WORK_DEFAULT_LOCKS",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Lista nazw blokad włączanych na starcie nowej sesji, rozdzielonych przecinkami. Brak wartości oznacza blokady z ustawień konta, a gdy ich nie ma, standardowy zestaw blokad startowych. Nazwy niebędące znanymi blokadami są pomijane.",
    effect:
      "Zmiana obowiązuje od następnej sesji.",
    execution: "brak",
  },
  {
    name: "DANACO_WORK_DELAY",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Czas w sekundach, jaki obserwator odczekuje od pojawienia się wiadomości w kolejce do przerwania pracy klienta. Brak wartości oznacza 1 sekundę. Wartość 0 oznacza przerwanie bez zwłoki. Wartość ujemna jest podnoszona do 0.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia obserwatora. Wartość niebędąca liczbą jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_WORK_IDLE",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Czas w sekundach bez zmian w transkrypcie, po którym obserwator kończy pracę. Brak wartości lub wartość pusta oznacza 43200 sekund, czyli 12 godzin. Wartość mniejsza niż 1 jest podnoszona do 1.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia obserwatora. Wartość niebędąca liczbą całkowitą powoduje błąd odczytu ustawień.",
    execution: "brak",
  },
  {
    name: "DANACO_WORK_INTERRUPT",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Przełącznik przerywania pracy klienta przez obserwatora transkryptu po pojawieniu się nowej wiadomości w kolejce. Wartość 0 wyłącza przerywanie, każda inna wartość oraz brak wartości pozostawiają je włączone.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia obserwatora.",
    execution: "brak",
  },
  {
    name: "DANACO_WORK_MOUNTINFO",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Plik tablicy montowań, z którego kontrola dysku odczytuje punkty montowania. Brak wartości oznacza plik /proc/self/mountinfo.",
    effect:
      "Zmiana obowiązuje od następnego wywołania narzędzia.",
    execution: "brak",
  },
  {
    name: "DANACO_WORK_OBSERVER",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Przełącznik obserwatora transkryptu sesji. Wartość 0 wyłącza obserwatora, a każda inna wartość oraz brak wartości pozostawiają go włączonego.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia obserwatora.",
    execution: "brak",
  },
  {
    name: "DANACO_WORK_ORDERS_DIR",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Katalog eksportu zleceń zespołu trybu pracy. Bez wartości w profilu server jest to katalog w danych podręcznych drugiego serwera, a w profilu standalone podkatalog work-orders katalogu danych produktu.",
    effect:
      "Zmiana obowiązuje od następnego eksportu zlecenia. Wyeksportowane zlecenia nie są przenoszone.",
    execution: "brak",
  },
  {
    name: "DANACO_WORK_RESUME",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Czas w sekundach bez zmian w transkrypcie po przerwaniu pracy, po którym obserwator wznawia pracę klienta. Brak wartości oznacza 5 sekund. Wartość 0 wyłącza wznawianie.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia obserwatora. Wartość niebędąca liczbą jest zastępowana wartością domyślną.",
    execution: "brak",
  },
  {
    name: "DANACO_WORK_RULES_FILE",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Tryb pracy",
    program: "danaco-code-cli",
    description:
      "Plik reguł pracy podawany w komunikacie odmowy powtórki testu. Bez wartości plik wynika z katalogu konfiguracji serwera w profilu server albo z katalogu konfiguracji produktu w profilu standalone.",
    effect:
      "Zmiana obowiązuje od następnej odmowy powtórki testu.",
    execution: "brak",
  },
  {
    name: "DANACO_WORK_STATE",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Katalog stanu trybu pracy. Brak wartości oznacza podkatalog określony zmiennymi DANACO_PLUGIN_DATA i DANACO_WORK_STATE_SUBDIRECTORY, a gdy i ten nie jest ustawiony, katalog zapasowy przekazany przez wywołującego. Ścieżka jest sprowadzana do postaci kanonicznej.",
    effect:
      "Zmiana obowiązuje od następnego odczytu stanu trybu pracy. Stan zapisany w poprzednim katalogu nie jest przenoszony.",
    execution: "brak",
  },
  {
    name: "DANACO_WORK_STATE_SUBDIRECTORY",
    kind: "string",
    fallback: "stan",
    tab: "Code CLI / Miejsca",
    program: "danaco-code-cli",
    description:
      "Nazwa podkatalogu katalogu danych pluginu, w którym przechowywany jest stan trybu pracy. Zmienna jest używana tylko wtedy, gdy nie ustawiono zmiennej DANACO_WORK_STATE, a ustawiono katalog danych pluginu.",
    effect:
      "Zmiana obowiązuje od następnego odczytu stanu trybu pracy. Stan zapisany w poprzednim podkatalogu nie jest przenoszony.",
    execution: "brak",
  },
  {
    name: "DANACO_WORK_TRANSCRIPT_WAIT",
    kind: "string",
    fallback: null,
    tab: "Code CLI / Limity czasu",
    program: "danaco-code-cli",
    description:
      "Czas w sekundach, przez jaki obserwator oczekuje na powstanie pliku transkryptu sesji. Brak wartości oznacza 30 sekund. Po upływie tego czasu bez pliku obserwator kończy pracę.",
    effect:
      "Zmiana obowiązuje od następnego uruchomienia obserwatora. Wartość niebędąca liczbą jest zastępowana wartością domyślną.",
    execution: "brak",
  },
];

export { REGISTRY_ENTRIES };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
