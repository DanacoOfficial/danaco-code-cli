// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: budowa definicji narzędzi pul maszyn wirtualnych.
// Odpowiedzialność: moduł opisuje schematy pól wejścia poszczególnych operacji, składa specyfikacje
// operacji wraz z opisem, schematem i procedurą wykonania, prowadzi wspólny przebieg wywołania (przydział
// puli, strażnica skilla, wybór i kontrola formy, tor zapasowy bezczynności) oraz generuje definicje
// narzędzi dla każdej pary puli i operacji.
// Zależności: moduł korzysta z funkcji defineTool i typu ToolError oraz typów schematu i definicji narzędzi
// rdzenia, a także z pozostałych modułów pakietu realizujących operacje, formy, bezczynność, nazewnictwo,
// katalog, ekran, ustawienia, studio oraz przesył.

import { defineTool, ToolError } from "../core/index.ts";
import type { JsonSchemaProperty, KeepMode, SideEffects, ToolDefinition, ToolResult } from "../core/index.ts";
import { toolInstall, toolLogcat, toolRun, toolUi } from "./android.ts";
import { resolveBackends } from "./backend.ts";
import { vmSessionOf } from "./call.ts";
import type { Call, CallBase } from "./call.ts";
import { isAssigned } from "./catalog.ts";
import { toolExec } from "./exec.ts";
import { chooseForm, FORM_FIELD, formRefusal } from "./forms.ts";
import { beginUse, endUse, sweepIdle } from "./idle.ts";
import { ANDROID_PROFILES, OPERATIONS, POOLS, RENDER_FORMATS, RENDER_QUALITY, STUDIO_PROFILES, SYSTEMS, TOUCH_ACTIONS, toolName, VNC_ACTIONS, WORK_DIRECTORIES } from "./names.ts";
import type { Operation, Pool } from "./names.ts";
import { requireSkill, toolInfo, toolStart, toolStatus, toolStop } from "./operations.ts";
import { captureScreen, toolInput } from "./screen.ts";
import { readVmSettings } from "./settings.ts";
import { toolPreview, toolProfile, toolRender, toolSheet } from "./studio.ts";
import { toolGet, toolUpload } from "./transfer.ts";

type Properties = Record<string, JsonSchemaProperty>;

/** Rodzaj ścieżek pobieranych z maszyny: pule z katalogiem pracy podają ścieżki względne, urządzenie Android ścieżki urządzenia. */
const REMOTE_PATHS: Readonly<Record<Pool, string>> = {
  linux: "względne wobec katalogu pracy maszyny",
  windows: "względne wobec katalogu pracy maszyny",
  android: "plików urządzenia (na przykład /sdcard/Download/raport.txt)",
  "design-studio": "względne wobec katalogu pracy maszyny",
};

/** Specyfikacja operacji: rodzaj efektów ubocznych, tryb zachowania wyjścia, pola wymagane, opis, schemat pól oraz procedura wykonania. */
interface OperationSpec {
  sideEffects: SideEffects;
  keep?: KeepMode;
  required?: string[];
  describe(pool: Pool): string;
  properties(pool: Pool): Properties;
  run(call: Call): Promise<ToolResult>;
}

const GLOBS: JsonSchemaProperty = { type: "string", minLength: 1, maxLength: 300 };

const INFO_FORM_FIELD: JsonSchemaProperty = {
  ...FORM_FIELD,
  description:
    "Forma pracy: local (maszyna budowana z wzorca na hoście Code CLI z jego zasobów) albo cloud (gotowa maszyna w chmurze maszyn wirtualnych); wywołanie zapisuje dokumentację środowiska tej formy. Domyślnie dokumentacja obu form, a forma wywołania z rejestru sesji albo z wartości DANACO_TOOLS_VM_FORM_DEFAULT.",
};
const REGION: JsonSchemaProperty = {
  type: "object",
  properties: {
    x: { type: "integer", minimum: 0, description: "Lewa krawędź w pikselach. Domyślnie 0." },
    y: { type: "integer", minimum: 0, description: "Górna krawędź w pikselach. Domyślnie 0." },
    width: { type: "integer", minimum: 1, description: "Szerokość w pikselach. Domyślnie brak (wymagana)." },
    height: { type: "integer", minimum: 1, description: "Wysokość w pikselach. Domyślnie brak (wymagana)." },
  },
  required: ["width", "height"],
  additionalProperties: false,
  description: "Prostokąt obrazu do zachowania (x, y, width, height). Domyślnie cały obraz.",
};

/** Parametry obrazu wspólne zrzutu ekranu i arkusza: załącznik, porównanie, wycinek i skala. */
const IMAGE: Properties = {
  attach: { type: "boolean", description: "Dołącza obraz do danych wyniku; bez tego wynik podaje ścieżkę, wymiary i skrót. Domyślnie false." },
  diff_since: { type: "string", minLength: 1, maxLength: 4096, description: "Obraz odniesienia porównania: last (ostatni pełny zrzut ekranu tej sesji maszyny, wykonany bez region i scale) albo ścieżka pliku PNG; wynik podaje procent zmienionych pikseli i prostokąt zmian. Domyślnie brak." },
  region: REGION,
  scale: { type: "number", minimum: 0.05, maximum: 1, description: "Skala zmniejszenia obrazu od 0.05 do 1. Domyślnie 1." },
};

function sessionProperties(pool: Pool): Properties {
  const base: Properties = { form: FORM_FIELD, vm_session: { type: "string", minLength: 1, maxLength: 100, pattern: "^[A-Za-z0-9._@-]+$", description: "Identyfikator sesji maszyny (litery, cyfry, kropka, podkreślenie, @, łącznik); inna wartość oznacza osobną maszynę. Domyślnie 8 pierwszych znaków identyfikatora sesji Code CLI." } };
  if (pool === "design-studio") base["profile"] = { type: "string", enum: Object.keys(STUDIO_PROFILES), description: "Profil sandboxa; wymagany przy starcie, przy kilku otwartych sandboxach wskazuje właściwy. Domyślnie brak." };
  return base;
}

function startProperties(pool: Pool): Properties {
  const properties: Properties = {
    upload_dir: { type: "string", minLength: 1, maxLength: 4096, description: "Katalog na serwerze wysyłany do maszyny od razu po starcie. Domyślnie brak." },
    ttl_min: { type: "integer", minimum: 1, maximum: 1440, description: "Minuty bezczynności (bez operacji innych niż odczyt stanu), po których sesja jest zatrzymywana samoczynnie, a wynik zatrzymania doręczany zdarzeniem; wartość ponad limit Operatora (zmienna DANACO_TOOLS_VM_MAX_TTL_MIN, domyślnie 240) jest odrzucana. Domyślnie brak (bez samoczynnego zatrzymania)." },
    get_on_stop: { type: "array", items: GLOBS, maxItems: 100, description: "Ścieżki " + REMOTE_PATHS[pool] + " pobierane do target_dir przed samoczynnym zatrzymaniem; wymaga ttl_min. Domyślnie brak." },
    target_dir: { type: "string", minLength: 1, maxLength: 4096, description: "Katalog docelowy na serwerze dla get_on_stop. Domyślnie brak." },
  };
  if (pool === "android") properties["profile"] = { type: "string", enum: Object.keys(ANDROID_PROFILES), description: "Rodzaj urządzenia: phone albo tablet. Domyślnie phone." };
  if (pool === "design-studio") properties["project"] = { type: "string", minLength: 1, maxLength: 4096, description: "Katalog projektu na serwerze udostępniany sandboxowi. Domyślnie brak (wymagany)." };
  return properties;
}

function execProperties(pool: Pool): Properties {
  const language = pool === "windows" ? "PowerShell" : pool === "android" ? "powłoka urządzenia" : "bash";
  const properties: Properties = {
    command: { type: "string", minLength: 1, maxLength: 20000, description: "Polecenie (" + language + ") w katalogu pracy " + WORK_DIRECTORIES[pool] + "; wyklucza commands. Domyślnie brak." },
    commands: { type: "array", items: { type: "string", minLength: 1, maxLength: 20000 }, minItems: 1, maxItems: 20, description: "Polecenia wykonywane kolejno z przerwaniem po pierwszym błędzie i wynikiem na polecenie; wyklucza command. Domyślnie brak." },
    timeout_s: { type: "integer", minimum: 1, maximum: 7200, description: "Limit czasu jednego polecenia w maszynie w sekundach. Domyślnie 1800." },
    cwd: { type: "string", minLength: 1, maxLength: 1024, description: "Katalog polecenia względem katalogu pracy maszyny. Domyślnie katalog pracy." },
    env: { type: "object", description: "Zmienne środowiska polecenia {nazwa: wartość}. Domyślnie brak." },
    stdin: { type: "string", maxLength: 1000000, description: "Tekst przekazany poleceniu na standardowe wejście. Domyślnie brak." },
    output: { type: "string", enum: ["auto", "head", "tail", "stderr", "errors", "none"], description: "Część wyjścia w wyniku: auto i tail zachowują koniec, head początek, stderr strumień błędów, errors wiersze z błędami, none sam wiersz stanu. Domyślnie auto." },
    output_filter: { type: "string", minLength: 1, maxLength: 500, description: "Wyrażenie regularne; wynik zawiera tylko pasujące wiersze. Domyślnie brak." },
    quiet_on_success: { type: "boolean", description: "Przy kodzie wyjścia 0 zwraca sam wiersz stanu. Domyślnie false." },
    progress_regex: { type: "string", minLength: 1, maxLength: 200, description: "Wyrażenie regularne z grupą 1 liczbową; ostatnie trafienie w wyjściu daje procent w powiadomieniach o stanie. Domyślnie brak." },
  };
  if (pool === "windows") properties["desktop"] = { type: "boolean", description: "Uruchamia polecenie w sesji pulpitu (program z oknem). Domyślnie false." };
  return properties;
}

/** Pola akcji dotyku puli android: wyłącznie te, których używają akcje tap, swipe, drag, scroll, type i key. */
function touchFields(): Properties {
  return {
    x2: { type: "integer", minimum: 0, maximum: 10000, description: "Współrzędna pozioma końca gestu swipe albo drag. Domyślnie brak." },
    y2: { type: "integer", minimum: 0, maximum: 10000, description: "Współrzędna pionowa końca gestu swipe albo drag. Domyślnie brak." },
    text: { type: "string", maxLength: 5000, description: "Tekst akcji type. Domyślnie brak." },
    key: { type: "string", maxLength: 60, description: "Nazwa klawisza urządzenia przekazywana klientowi maszyn bez zmian; dozwolone nazwy podaje skill maszyny. Domyślnie brak." },
    direction: { type: "string", enum: ["up", "down", "left", "right"], description: "Kierunek przewinięcia scroll. Domyślnie down." },
    amount: { type: "integer", minimum: 1, maximum: 5000, description: "Długość przewinięcia w pikselach. Domyślnie 400." },
  };
}

/** Pola akcji ekranu VNC pul windows i design-studio: move, click, type, paste, key, key_combo i pause. */
function pointerFields(): Properties {
  return {
    button: { type: "integer", enum: [1, 3], description: "Przycisk myszy akcji click: 1 lewy, 3 prawy. Domyślnie 1." },
    text: { type: "string", maxLength: 5000, description: "Tekst akcji type (do 500 znaków w jednym wierszu) albo paste (do 5000 znaków, także wielowierszowy). Domyślnie brak." },
    key: { type: "string", maxLength: 60, description: "Nazwa klawisza, na przykład enter, tab, esc, f5; wielkość liter bez znaczenia. Domyślnie brak." },
    keys: { type: "array", items: { type: "string", minLength: 1, maxLength: 30 }, minItems: 2, maxItems: 5, description: "Klawisze skrótu key_combo wciskane razem, na przykład [ctrl, s]. Domyślnie brak." },
    seconds: { type: "number", exclusiveMinimum: 0, maximum: 60, description: "Czas akcji pause w sekundach, większy od 0; wartość ponad limit Operatora (zmienna DANACO_TOOLS_VM_INPUT_PAUSE_MAX_S, domyślnie 1) jest odrzucana kodem waiting_command. Domyślnie 1." },
  };
}

function actionItems(pool: Pool): JsonSchemaProperty {
  const actions = pool === "android" ? TOUCH_ACTIONS : VNC_ACTIONS.filter((name) => name !== "drag" && name !== "scroll");
  return {
    type: "object",
    properties: {
      action: { type: "string", enum: [...actions], description: "Rodzaj akcji. Domyślnie brak (wymagany)." },
      x: { type: "integer", minimum: 0, maximum: 10000, description: "Współrzędna pozioma w pikselach pełnego ekranu. Domyślnie brak." },
      y: { type: "integer", minimum: 0, maximum: 10000, description: "Współrzędna pionowa w pikselach pełnego ekranu. Domyślnie brak." },
      ...(pool === "android" ? touchFields() : pointerFields()),
    },
    required: ["action"],
    additionalProperties: false,
  };
}

function inputDescription(pool: Pool): string {
  const actions = pool === "android" ? "tap {x, y}, swipe i drag {x, y, x2, y2}, scroll {x, y, direction, amount}, type {text}, key {key}" : "move {x, y}, click {x, y, button} (bez x i y w miejscu ostatniego move tej serii), type {text} do 500 znaków, paste {text} raz na serię, key {key}, key_combo {keys}, pause {seconds}";
  return "Wysyła do ekranu maszyny serię akcji: " + actions + ". Współrzędne są sprawdzane względem rozdzielczości ostatniego zrzutu. Wynik to liczba wykonanych akcji; screenshot_after dołącza zrzut po serii w tym samym wywołaniu. NIE należy używać do poleceń w maszynie; służy do tego " + toolName(pool, "exec") + ".";
}

/** Specyfikacje wszystkich operacji narzędzi pul, indeksowane nazwą operacji. */
const SPECS: Record<Operation, OperationSpec> = {
  info: {
    sideEffects: "read",
    describe: (pool) =>
      "Zwraca skrócony opis puli " + pool + " (" + SYSTEMS[pool] + "): zasoby, limity, role i katalog pracy, oraz stan obu form pracy; pełny opis i skill maszyny oraz dokumentację środowiska dla formy z pola form (bez pola: obu form) zapisuje w plikach sesji. Odczyt jest wymagany przed " + toolName(pool, "start") + " i " + toolName(pool, "exec") + ". NIE należy używać do operacji na maszynie.",
    properties: () => ({
      include_skill: { type: "boolean", description: "Zapisuje skill maszyny w pliku sesji i oznacza go jako odczytany. Domyślnie true." },
      section: { type: "string", minLength: 1, maxLength: 120, description: "Fragment nagłówka sekcji skilla zwracanej w wyniku zamiast opisu puli. Domyślnie brak." },
    }),
    run: toolInfo,
  },
  status: {
    sideEffects: "read",
    describe: (pool) => "Pokazuje stan puli " + pool + " w trzech wierszach: gniazda, kolejka, sesja własna. Nie uruchamia maszyny. NIE należy używać do uruchomienia sesji; służy do tego " + toolName(pool, "start") + ".",
    properties: () => ({ unchanged_since: { type: "string", minLength: 1, maxLength: 64, description: "Znacznik etag poprzedniego wyniku; zgodny daje wynik „bez zmian”. Domyślnie brak." } }),
    run: toolStatus,
  },
  start: {
    sideEffects: "exec",
    describe: (pool) => "Uruchamia sesję maszyny " + pool + " z czystego wzorca; przy zajętych gniazdach stoi w kolejce, a gotowość jest doręczana samoczynnie. Zajmuje gniazdo do " + toolName(pool, "stop") + ". upload_dir wysyła katalog od razu po starcie. Wymaga wcześniejszego " + toolName(pool, "info") + ". NIE należy używać, gdy sesja już działa; jej stan pokazuje " + toolName(pool, "status") + ".",
    properties: startProperties,
    run: toolStart,
  },
  stop: {
    sideEffects: "exec",
    describe: (pool) => "Kończy sesję maszyny " + pool + " w dwóch krokach: wywołanie bez plan_id zwraca plan z wykazem plików niepobranych od ostatniego " + toolName(pool, "get") + ", wywołanie z plan_id zatrzymuje maszynę (opcjonalnie pobiera get_paths do target_dir). Maszyna i wszystkie jej dane znikają.",
    properties: (pool) => ({
      plan_id: { type: "string", pattern: "^plan-[0-9]+$", description: "Identyfikator planu z podglądu; jego podanie wykonuje zatrzymanie. Domyślnie brak (podgląd)." },
      get_paths: { type: "array", items: GLOBS, maxItems: 100, description: "Ścieżki " + REMOTE_PATHS[pool] + " pobierane przed zatrzymaniem; wymaga plan_id i target_dir, a po błędzie pobrania plan pozostaje ważny. Domyślnie brak." },
      target_dir: { type: "string", minLength: 1, maxLength: 4096, description: "Katalog docelowy na serwerze dla get_paths. Domyślnie brak." },
      replace: { type: "boolean", description: "Pozwala nadpisać w target_dir pliki o innej treści. Domyślnie false." },
      idle_stop: { type: "boolean", description: "Zatrzymanie po bezczynności zlecane zegarem sesji z ttl_min: zatrzymuje wyłącznie po upływie limitu, wcześniej podaje pozostały czas; wyklucza plan_id i get_paths. Domyślnie false." },
    }),
    run: toolStop,
  },
  exec: {
    sideEffects: "exec",
    keep: "tail",
    describe: (pool) => "Wykonuje polecenie albo serię poleceń w maszynie " + pool + "; wynik to wiersz stanu (OK, EXIT, TIMEOUT z kodem i czasem) i koniec wyjścia, doręczany po zakończeniu. Polecenia czekające są odrzucane. Wymaga wcześniejszego " + toolName(pool, "info") + ". NIE należy używać do przesyłu plików; służą do tego " + toolName(pool, "upload") + " i " + toolName(pool, "get") + ".",
    properties: execProperties,
    run: toolExec,
  },
  upload: {
    sideEffects: "write",
    required: ["source_dir"],
    describe: (pool) => "Wysyła katalog z serwera do katalogu pracy maszyny " + pool + ". Kolejne wysłania w tej sesji maszyny obejmują tylko pliki o zmienionej treści; pliki chronione są pomijane. Wynik: liczba plików, rozmiar, czas i ścieżka wykazu. NIE należy używać do pobierania wyników; służy do tego " + toolName(pool, "get") + ".",
    properties: () => ({
      source_dir: { type: "string", minLength: 1, maxLength: 4096, description: "Katalog na serwerze do wysłania. Domyślnie brak (wymagany)." },
      replace: { type: "boolean", description: "Kopia lustrzana: zastępuje zawartość katalogu pracy i wysyła wszystkie wybrane pliki. Domyślnie false." },
      include: { type: "array", items: GLOBS, maxItems: 100, description: "Wzorce glob plików do wysłania względem source_dir. Domyślnie wszystkie pliki." },
      exclude: { type: "array", items: GLOBS, maxItems: 100, description: "Wzorce glob plików pomijanych. Domyślnie brak." },
      gitignore: { type: "boolean", description: "Pomija pliki z .gitignore katalogu source_dir i katalog .git. Domyślnie false." },
    }),
    run: toolUpload,
  },
  get: {
    sideEffects: "write",
    required: ["paths", "target_dir"],
    describe: (pool) => "Pobiera pliki z katalogu pracy maszyny " + pool + " do katalogu na serwerze; wynik podaje pliki z rozmiarem i skrótem. Istniejący plik o innej treści wstrzymuje zapis alarmem do wywołania z replace=true. NIE należy używać po " + toolName(pool, "stop") + "; dane maszyny już nie istnieją.",
    properties: (pool) => ({
      paths: { type: "array", items: GLOBS, minItems: 1, maxItems: 100, description: "Ścieżki " + REMOTE_PATHS[pool] + "; gwiazdka dozwolona. Domyślnie brak (wymagane)." },
      target_dir: { type: "string", minLength: 1, maxLength: 4096, description: "Katalog docelowy na serwerze. Domyślnie brak (wymagany)." },
      replace: { type: "boolean", description: "Pozwala nadpisać pliki o innej treści; poprzednia treść trafia do migawki sesji. Domyślnie false." },
      newer_only: { type: "boolean", description: "Pomija pliki niezmienione od poprzedniego pobrania w tej sesji maszyny. Domyślnie false." },
    }),
    run: toolGet,
  },
  screenshot: {
    sideEffects: "write",
    describe: (pool) => "Zapisuje zrzut ekranu maszyny " + pool + " do pliku PNG w katalogu sesji i zwraca ścieżkę, wymiary i skrót; diff_since ocenia zmianę ekranu bez oglądania obrazu. NIE należy używać do sterowania maszyną; służy do tego " + toolName(pool, "input") + ".",
    properties: () => ({ path: { type: "string", minLength: 1, maxLength: 4096, description: "Plik PNG do zapisu. Domyślnie plik w katalogu sesji." }, ...IMAGE }),
    run: captureScreen,
  },
  input: {
    sideEffects: "exec",
    required: ["actions"],
    describe: inputDescription,
    properties: (pool) => ({
      actions: { type: "array", items: actionItems(pool), minItems: 1, maxItems: 50, description: "Akcje wykonywane kolejno. Domyślnie brak (wymagane)." },
      screenshot_after: { type: "boolean", description: "Wykonuje zrzut ekranu po serii akcji. Domyślnie false." },
      ...IMAGE,
    }),
    run: toolInput,
  },
  install: {
    sideEffects: "exec",
    required: ["file"],
    describe: () => "Instaluje plik APK albo AAB wysłany wcześniej narzędziem VmAndroidUpload; run=true uruchamia aplikację w tym samym wywołaniu.",
    properties: () => ({
      file: { type: "string", minLength: 1, maxLength: 4096, description: "Nazwa pliku .apk albo .aab z wysłanego katalogu. Domyślnie brak (wymagany)." },
      run: { type: "boolean", description: "Uruchamia aplikację po instalacji. Domyślnie false." },
      package: { type: "string", minLength: 1, maxLength: 300, description: "Nazwa pakietu do uruchomienia, gdy odpowiedź instalacji jej nie podaje. Domyślnie brak." },
      activity: { type: "string", minLength: 1, maxLength: 300, description: "Aktywność uruchamiana z run. Domyślnie startowa." },
      logcat_lines: { type: "integer", minimum: 1, maximum: 100000, description: "Liczba wierszy dziennika pakietu dołączanych po uruchomieniu. Domyślnie brak." },
    }),
    run: toolInstall,
  },
  run: {
    sideEffects: "exec",
    required: ["package"],
    describe: () => "Uruchamia aplikację po nazwie pakietu; przy błędzie dołącza ostatnie wiersze dziennika pakietu. NIE należy używać do instalacji; służy do tego VmAndroidInstall.",
    properties: () => ({
      package: { type: "string", minLength: 1, maxLength: 300, description: "Nazwa pakietu. Domyślnie brak (wymagany)." },
      activity: { type: "string", minLength: 1, maxLength: 300, description: "Aktywność do uruchomienia. Domyślnie startowa." },
      logcat_lines: { type: "integer", minimum: 1, maximum: 100000, description: "Liczba wierszy dziennika pakietu dołączanych po starcie. Domyślnie brak." },
    }),
    run: toolRun,
  },
  ui: {
    sideEffects: "read",
    describe: () => "Zwraca elementy interfejsu urządzenia klikalne i z tekstem w postaci tekst|id-zasobu x,y (współrzędne środka dla VmAndroidInput); pełne drzewo zapisuje w pliku sesji. NIE należy używać do odczytu dziennika; służy do tego VmAndroidLogcat.",
    properties: () => ({ find: { type: "string", minLength: 1, maxLength: 200, description: "Wyrażenie regularne zawężające elementy po tekście albo identyfikatorze. Domyślnie brak." } }),
    run: toolUi,
  },
  logcat: {
    sideEffects: "read",
    keep: "tail",
    describe: () => "Zwraca dziennik urządzenia: domyślnie poziom ostrzeżeń i wyższy, powtórzone wiersze zwinięte, ślady stosu skrócone do ramek pakietu. NIE należy używać do odczytu elementów interfejsu; służy do tego VmAndroidUi.",
    properties: () => ({
      package: { type: "string", minLength: 1, maxLength: 300, description: "Zawęża dziennik do pakietu. Domyślnie brak." },
      lines: { type: "integer", minimum: 1, maximum: 100000, description: "Liczba wierszy pobieranych z urządzenia. Domyślnie wartość klienta (500)." },
      filter: { type: "string", minLength: 1, maxLength: 500, description: "Znaczniki dziennika, np. 'flutter:V *:S'; zastępuje level. Domyślnie brak." },
      level: { type: "string", enum: ["V", "D", "I", "W", "E", "F"], description: "Najniższy poziom wierszy. Domyślnie W." },
      since_start: { type: "boolean", description: "Tylko wiersze od ostatniego VmAndroidRun. Domyślnie false." },
    }),
    run: toolLogcat,
  },
  sheet: {
    sideEffects: "write",
    describe: () => "Zwraca bieżący arkusz podglądu profilu sandboxa: identyfikator i ocenę, a z target, attach albo diff_since także plik PNG. Klient maszyn wymaga obejrzenia arkusza przed VmDesignStudioGet.",
    properties: () => ({
      target: { type: "string", minLength: 1, maxLength: 4096, description: "Katalog albo plik PNG do zapisu arkusza. Domyślnie brak (sam stan; z attach plik w katalogu sesji)." },
      state: { type: "boolean", description: "Wymusza sam stan bez pliku; wyklucza target, attach i diff_since. Domyślnie false." },
      file: { type: "string", minLength: 1, maxLength: 4096, description: "Ścieżka względna wobec /praca: arkusz tego pliku. Domyślnie bieżący arkusz profilu." },
      ...IMAGE,
    }),
    run: toolSheet,
  },
  render: {
    sideEffects: "exec",
    describe: () => "Zleca render finalny poza gniazdem (path) albo wypisuje (list), anuluje (cancel_id) i odbiera (fetch_id z target_dir) zlecone rendery; dokładnie jeden tryb. NIE należy używać do podglądu roboczego; służy do tego VmDesignStudioPreview.",
    properties: () => ({
      path: { type: "string", minLength: 1, maxLength: 4096, description: "Plik albo katalog w /praca do renderu. Domyślnie brak." },
      list: { type: "boolean", description: "Wykaz renderów konta. Domyślnie false." },
      all: { type: "boolean", description: "Z list: także starsze rendery. Domyślnie false." },
      cancel_id: { type: "string", minLength: 1, maxLength: 120, description: "Identyfikator renderu do anulowania. Domyślnie brak." },
      fetch_id: { type: "string", minLength: 1, maxLength: 120, description: "Identyfikator renderu do odbioru; wymaga target_dir. Domyślnie brak." },
      target_dir: { type: "string", minLength: 1, maxLength: 4096, description: "Katalog docelowy odbioru na serwerze. Domyślnie brak." },
      samples: { type: "integer", minimum: 1, maximum: 100000, description: "Liczba próbek renderu .blend. Domyślnie wartość projektu." },
      resolution: { type: "string", pattern: "^[0-9]+x[0-9]+$", description: "Rozdzielczość WxH. Domyślnie wartość projektu." },
      frames: { type: "string", pattern: "^[0-9]+(-[0-9]+)?$", description: "Zakres klatek A-B. Domyślnie wartość projektu." },
      format: { type: "string", enum: [...RENDER_FORMATS], description: "Format wyniku. Domyślnie wartość projektu." },
      quality: { type: "string", enum: [...RENDER_QUALITY], description: "Jakość HyperFrames. Domyślnie wartość projektu." },
      fps: { type: "integer", minimum: 1, maximum: 240, description: "Liczba klatek na sekundę. Domyślnie wartość projektu." },
      crf: { type: "integer", minimum: 0, maximum: 63, description: "Współczynnik jakości CRF; mniejszy daje lepszą jakość. Domyślnie wartość projektu." },
    }),
    run: toolRender,
  },
  preview: {
    sideEffects: "read",
    describe: () => "Zwraca w dwóch wierszach polecenie tunelu i adres podglądu noVNC sandboxa. NIE należy używać do renderu finalnego; służy do tego VmDesignStudioRender.",
    properties: () => ({}),
    run: toolPreview,
  },
  profile: {
    sideEffects: "exec",
    required: ["new_profile"],
    describe: () => "Zmienia narzędzie główne sandboxa w obrębie jego rodzaju i potwierdza gotowość sesji; pliki w /praca zostają. NIE należy używać do zmiany projektu; wymaga to nowego VmDesignStudioStart.",
    properties: () => ({ new_profile: { type: "string", enum: Object.keys(STUDIO_PROFILES), description: "Nowy profil sandboxa. Domyślnie brak (wymagany)." } }),
    run: toolProfile,
  },
};

/** Operacje wymagające odczytanego skilla maszyny. */
const SKILL_OPERATIONS: readonly Operation[] = ["start", "exec"];

/** Operacje odczytu, które nie liczą się jako użycie maszyny i nie przesuwają limitu bezczynności. */
const PASSIVE_OPERATIONS: readonly Operation[] = ["info", "status"];

function isTimedStop(operation: Operation, input: Record<string, unknown>): boolean {
  return operation === "stop" && input["idle_stop"] === true;
}

/** Operacja z oznaczeniem użycia maszyny; po niej odliczanie bezczynności na zegarze rdzenia rusza od nowa. */
async function runTracked(call: Call): Promise<ToolResult> {
  beginUse(call);
  let result: ToolResult;
  try {
    result = await SPECS[call.operation].run(call);
  } catch (error) {
    endUse(call);
    throw error;
  }
  const note = endUse(call);
  return note === "" ? result : { ...result, text: result.text + "\n" + note };
}

/**
 * Wspólny przebieg wywołania: przydział puli, strażnica skilla, wybór formy, odmowa formy niedostępnej bez wywołania
 * backendu, tor zapasowy sesji bezczynnych i operacja. `Info` nie wywołuje backendu, więc podaje stan form bez odmowy.
 */
async function runOperation(pool: Pool, operation: Operation, input: Record<string, unknown>, context: Parameters<ToolDefinition["run"]>[1]): Promise<ToolResult> {
  const settings = readVmSettings(context.env);
  if (!isAssigned(context.env, pool)) throw new ToolError("pool_not_assigned", "Pula " + pool + " nie należy do przydziału maszyn tego profilu.");
  const base: CallBase = { pool, operation, tool: toolName(pool, operation), input, context, settings, backends: resolveBackends(context), vmSession: vmSessionOf(input, context, settings) };
  if (SKILL_OPERATIONS.includes(operation)) requireSkill(base);
  const choice = await chooseForm(base);
  const call: Call = { ...base, form: choice.form, choice };
  if (operation === "info") return SPECS.info.run(call);
  const refusal = await formRefusal(call);
  if (refusal !== null) return refusal;
  if (isTimedStop(operation, input)) return SPECS.stop.run(call);
  const notes = await sweepIdle(call);
  const result = PASSIVE_OPERATIONS.includes(operation) ? await SPECS[operation].run(call) : await runTracked(call);
  return notes.length === 0 ? result : { ...result, text: notes.join("\n") + "\n" + result.text };
}

/**
 * Buduje definicję narzędzia dla wskazanej pary puli i operacji.
 *
 * @param pool Pula maszyn wirtualnych.
 * @param operation Operacja narzędzia.
 * @returns Definicja narzędzia z nazwą, opisem, schematem pól wejścia oraz procedurą wykonania.
 */
function buildTool(pool: Pool, operation: Operation): ToolDefinition {
  const spec = SPECS[operation];
  const properties = operation === "info" ? { form: INFO_FORM_FIELD, ...spec.properties(pool) } : { ...sessionProperties(pool), ...spec.properties(pool) };
  const required = [...(spec.required ?? []), ...(pool === "design-studio" && operation === "start" ? ["profile", "project"] : [])];
  return defineTool({
    name: toolName(pool, operation),
    description: spec.describe(pool),
    sideEffects: spec.sideEffects,
    ...(spec.keep === undefined ? {} : { keep: spec.keep }),
    ...(spec.sideEffects === "read" ? { annotations: { readOnlyHint: true } } : {}),
    inputSchema: { type: "object", properties, ...(required.length === 0 ? {} : { required }), additionalProperties: false },
    run: (input, context) => runOperation(pool, operation, input, context),
  });
}

/** Narzędzia wszystkich pul w kolejności pul i operacji. */
function buildPoolTools(): ToolDefinition[] {
  return POOLS.flatMap((pool) => OPERATIONS[pool].map((operation) => buildTool(pool, operation)));
}

export { SPECS, runOperation, buildTool, buildPoolTools };
export type { OperationSpec };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
