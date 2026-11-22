// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: host-capabilities (sektor core Danaco Code).
// Odpowiedzialność: moduł jest jedynym wykrywaczem zdolności hosta. Ustala, które zewnętrzne programy
//   wykonywalne (klient i generator kluczy OpenSSH, GnuPG, magazyn sekretów systemu, wirtualizacja
//   QEMU, środowiska kontenerowe, menedżer pakietów) oraz które komponenty natywne są dostępne na
//   hoście, sprawdza działanie programów przez odczyt wersji, wylicza braki i buduje plan
//   provisioningu przekazywany do sektora provisioning. Wykrywanie jest wyłącznie odczytem stanu
//   systemu; moduł niczego nie instaluje. Wszystkie operacje zewnętrzne (wyszukiwanie w PATH,
//   uruchomienie programu, rozwiązanie modułu, odczyt składu komponentów) są wstrzykiwalne, co
//   umożliwia wykrywanie zdolności hosta zdalnego oraz testy bez dostępu do systemu.
// Zależności: globalny interfejs `Bun` (wyszukiwanie programu w PATH, rozwiązanie modułu i
//   uruchomienie procesu) jako domyślne realizacje operacji zewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.2.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Stopień potrzeby zdolności: zdolność wymagana jest niezbędna do pracy funkcji produktu, zalecana
 * odblokowuje wskazaną funkcję, a opcjonalna rozszerza możliwości hosta.
 */
type CapabilityNeed = "required" | "recommended" | "optional";

/**
 * Menedżer pakietów systemu, dla którego moduł zna nazwy pakietów i polecenie instalacji.
 */
type PackageManager = "apt-get" | "dnf" | "pacman" | "zypper" | "apk" | "brew";

/**
 * Nazwy pakietów systemowych dostarczających zdolność, pogrupowane według menedżera pakietów.
 */
type PackageHints = Partial<Record<PackageManager, readonly string[]>>;

/**
 * Pojedyncza sonda zdolności hosta będącej programem wykonywalnym. Struktura wiąże nazwę logiczną
 * zdolności z listą nazw programów, których obecność w zmiennej PATH świadczy o dostępności tej
 * zdolności.
 *
 * Pole `capability` zawiera nazwę logiczną zdolności. Pole `binaries` zawiera uporządkowaną listę
 * alternatywnych nazw programów; wykrycie dowolnego z nich uznaje zdolność za dostępną. Pole `need`
 * wskazuje stopień potrzeby. Pole `purpose` opisuje funkcję produktu, której zdolność dotyczy. Pole
 * `versionArgs` zawiera argumenty odczytu wersji wykonywanego podczas sprawdzenia działania. Pole
 * `identity` zawiera wyrażenie regularne, któremu musi odpowiadać wyjście odczytu wersji, aby program
 * został uznany za właściwy (na przykład implementację OpenSSH). Pole `packages` wskazuje pakiety
 * systemowe dostarczające zdolność.
 */
interface CapabilityProbe {
  capability: string;
  binaries: string[];
  need?: CapabilityNeed;
  purpose?: string;
  versionArgs?: readonly string[];
  identity?: RegExp;
  packages?: PackageHints;
}

/**
 * Sonda komponentu natywnego, czyli modułu z binariami zależnymi od systemu i architektury.
 *
 * Pole `capability` zawiera nazwę logiczną zdolności. Pole `module` zawiera nazwę modułu rozwiązywaną
 * w środowisku uruchomieniowym. Pole `component` zawiera identyfikator komponentu w manifeście
 * provisioningu, który dostarcza moduł. Pola `need` i `purpose` mają to samo znaczenie co w sondzie
 * programu.
 */
interface NativeComponentProbe {
  capability: string;
  module: string;
  component: string;
  need?: CapabilityNeed;
  purpose?: string;
}

/**
 * Wynik rozstrzygnięcia pojedynczej sondy zdolności.
 *
 * Pole `capability` powtarza nazwę logiczną sondowanej zdolności. Pole `available` informuje, czy
 * zdolność jest dostępna. Pole `path` zawiera bezwzględną ścieżkę pierwszego odnalezionego programu
 * albo modułu i jest obecne wyłącznie wtedy, gdy zdolność jest dostępna. Pole `version` zawiera
 * pierwszy wiersz wyjścia odczytu wersji. Pole `reason` wyjaśnia, dlaczego odnaleziony program został
 * uznany za niedostępny. Pola `need`, `purpose`, `source`, `component` i `packages` przenoszą opis sondy,
 * na którym opiera się plan provisioningu.
 */
interface CapabilityStatus {
  capability: string;
  available: boolean;
  path?: string;
  version?: string;
  reason?: string;
  need?: CapabilityNeed;
  purpose?: string;
  source?: "program" | "native";
  component?: string;
  packages?: PackageHints;
}

/**
 * Zbiorczy raport zdolności hosta. Pole `capabilities` zawiera stan każdej sondy w kolejności, w jakiej
 * sondy zostały przekazane do procedury wykrywającej. Pole `platform` zawiera identyfikator systemu
 * operacyjnego, pole `arch` architekturę procesora, a pole `packageManager` nazwę wykrytego menedżera
 * pakietów, o ile został wykryty.
 */
interface HostCapabilitiesReport {
  capabilities: CapabilityStatus[];
  platform: string;
  arch: string;
  packageManager?: string;
}

/**
 * Opcje sterujące wykrywaniem zdolności hosta.
 *
 * Pole `probes` pozwala zastąpić domyślny zbiór sond programów własną listą. Pole `native` wskazuje
 * sondy komponentów natywnych; pominięcie pola oznacza brak sprawdzania komponentów w wykrywaniu
 * synchronicznym. Pole `which` pozwala wstrzyknąć procedurę wyszukiwania programu w PATH. Pole
 * `resolveModule` pozwala wstrzyknąć rozwiązanie modułu. Pola `platform` i `arch` pozwalają ustalić
 * system i architekturę niezależnie od bieżącego procesu.
 */
interface ProbeOptions {
  probes?: CapabilityProbe[];
  native?: NativeComponentProbe[];
  which?: (binary: string) => string | null;
  resolveModule?: (module: string) => string | null;
  platform?: string;
  arch?: string;
}

/**
 * Wynik uruchomienia programu sprawdzającego wersję: kod wyjścia albo wartość `null`, gdy proces nie
 * został uruchomiony, oraz połączone wyjście standardowe i błędów.
 */
interface RunOutcome {
  exitCode: number | null;
  output: string;
}

/**
 * Opcje wykrywania zdolności z uruchamianiem programów.
 *
 * Pole `run` pozwala wstrzyknąć procedurę uruchamiania programu, na przykład wykonującą polecenie na
 * hoście zdalnym. Pole `isProvisioned` pozwala wskazać, że komponent o podanym identyfikatorze został
 * dostarczony przez provisioning do składu komponentów, nawet gdy moduł nie jest widoczny w środowisku.
 */
interface RuntimeProbeOptions extends ProbeOptions {
  run?: (argv: string[]) => Promise<RunOutcome>;
  isProvisioned?: (component: string) => boolean | Promise<boolean>;
}

/**
 * Rodzaj kroku planu provisioningu: dociągnięcie komponentu przez provisioning, instalacja pakietu
 * systemowego wykonywana przez operatora albo czynność ręczna.
 */
type PlanActionKind = "install-component" | "install-system-package" | "manual";

/**
 * Krok planu provisioningu usuwający jeden brak zdolności.
 *
 * Pole `capability` wskazuje usuwaną zdolność. Pole `need` wskazuje jej stopień potrzeby. Pole `action`
 * wskazuje rodzaj kroku. Pole `componentId` zawiera identyfikator komponentu dla kroku dociągnięcia.
 * Pola `packageManager`, `packages` i `command` opisują instalację pakietu systemowego. Pole `reason`
 * opisuje przyczynę oraz, dla kroku ręcznego, powód braku automatycznej ścieżki.
 */
interface PlanStep {
  capability: string;
  need: CapabilityNeed;
  action: PlanActionKind;
  componentId?: string;
  packageManager?: string;
  packages?: readonly string[];
  command?: string;
  reason: string;
}

/**
 * Plan provisioningu wyliczony z raportu zdolności hosta.
 *
 * Pole `steps` zawiera kroki w kolejności raportu. Pole `components` zawiera identyfikatory
 * komponentów do dociągnięcia przez sektor provisioning. Pole `systemPackages` zawiera pakiety
 * systemowe do zainstalowania przez operatora. Pole `manual` zawiera zdolności bez ścieżki
 * automatycznej. Pole `complete` jest prawdziwe, gdy plan nie zawiera kroków.
 */
interface ProvisioningPlan {
  platform: string;
  arch: string;
  packageManager?: string;
  steps: PlanStep[];
  components: string[];
  systemPackages: { manager: string; packages: string[]; command: string }[];
  manual: string[];
  complete: boolean;
}

/**
 * Opcje budowy planu provisioningu.
 *
 * Pole `componentIds` zawiera identyfikatory komponentów dostępnych w manifeście provisioningu; brak
 * pola oznacza, że manifest nie ogranicza dostępnych komponentów. Pole `includeOptional` włącza do
 * planu także zdolności opcjonalne; domyślnie plan obejmuje zdolności wymagane i zalecane.
 */
interface PlanOptions {
  componentIds?: Iterable<string>;
  includeOptional?: boolean;
}

/** Stała kolejność menedżerów pakietów rozpoznawanych na wspieranych systemach. */
const PACKAGE_MANAGERS: readonly PackageManager[] = ["apt-get", "dnf", "pacman", "zypper", "apk", "brew"];

/** Polecenia instalacji pakietów dla poszczególnych menedżerów pakietów. */
const INSTALL_COMMANDS: Readonly<Record<PackageManager, string>> = {
  "apt-get": "apt-get install -y",
  dnf: "dnf install -y",
  pacman: "pacman -S --noconfirm",
  zypper: "zypper install -y",
  apk: "apk add",
  brew: "brew install",
};

/** Pakiety dostarczające klienta i generator kluczy OpenSSH. */
const OPENSSH_PACKAGES: PackageHints = {
  "apt-get": ["openssh-client"],
  dnf: ["openssh-clients"],
  pacman: ["openssh"],
  zypper: ["openssh-clients"],
  apk: ["openssh-client"],
  brew: ["openssh"],
};

/**
 * Domyślny zbiór sond programów: klient i generator kluczy OpenSSH, GnuPG, magazyn sekretów systemu,
 * wirtualizacja QEMU, środowiska kontenerowe oraz menedżery pakietów rozpoznawane na wspieranych
 * systemach operacyjnych.
 */
const DEFAULT_PROBES: readonly CapabilityProbe[] = [
  { capability: "ssh-client", binaries: ["ssh"], need: "recommended", purpose: "wykonanie zdalne i transport SSH", versionArgs: ["-V"], identity: /OpenSSH/i, packages: OPENSSH_PACKAGES },
  { capability: "ssh-keygen", binaries: ["ssh-keygen"], need: "recommended", purpose: "generowanie kluczy dostępu do celów zdalnych", packages: OPENSSH_PACKAGES },
  {
    capability: "gpg",
    binaries: ["gpg", "gpg2"],
    need: "recommended",
    purpose: "podpisy i weryfikacja artefaktów",
    versionArgs: ["--version"],
    packages: { "apt-get": ["gnupg"], dnf: ["gnupg2"], pacman: ["gnupg"], zypper: ["gpg2"], apk: ["gnupg"], brew: ["gnupg"] },
  },
  {
    capability: "secret-store",
    binaries: ["secret-tool"],
    need: "optional",
    purpose: "przechowywanie sekretów w magazynie systemu",
    packages: { "apt-get": ["libsecret-tools"], dnf: ["libsecret"], pacman: ["libsecret"], zypper: ["libsecret-tools"], apk: ["libsecret"] },
  },
  {
    capability: "virtualization",
    binaries: ["qemu-system-x86_64", "qemu-system-aarch64"],
    need: "optional",
    purpose: "maszyny wirtualne",
    versionArgs: ["--version"],
    packages: { "apt-get": ["qemu-system-x86"], dnf: ["qemu-system-x86-core"], pacman: ["qemu-system-x86"], zypper: ["qemu-x86"], apk: ["qemu-system-x86_64"], brew: ["qemu"] },
  },
  {
    capability: "containers",
    binaries: ["docker", "podman"],
    need: "optional",
    purpose: "środowiska kontenerowe",
    versionArgs: ["--version"],
    packages: { "apt-get": ["docker.io"], dnf: ["moby-engine"], pacman: ["docker"], zypper: ["docker"], apk: ["docker"], brew: ["docker"] },
  },
  { capability: "package-manager", binaries: [...PACKAGE_MANAGERS], need: "optional", purpose: "instalacja pakietów systemowych" },
];

/**
 * Domyślny zbiór sond komponentów natywnych: obsługa dokumentów PDF, mowy, mediów i rozpoznawania
 * tekstu. Komponenty te są obowiązkowe i nie mają trybu obniżonej jakości.
 */
const DEFAULT_NATIVE_PROBES: readonly NativeComponentProbe[] = [
  { capability: "native-pdf", module: "@hyzyla/pdfium", component: "pdfium", need: "required", purpose: "odczyt dokumentów PDF" },
  { capability: "native-speech", module: "sherpa-onnx-node", component: "sherpa-onnx-node", need: "required", purpose: "rozpoznawanie i synteza mowy" },
  { capability: "native-media", module: "node-av-lgpl", component: "node-av-lgpl", need: "required", purpose: "dekodowanie i kodowanie mediów" },
  { capability: "native-ocr", module: "tesseract.js", component: "tesseract.js", need: "required", purpose: "rozpoznawanie tekstu ze skanów" },
];

/** Najdłuższy czas oczekiwania na wynik odczytu wersji programu w milisekundach. */
const VERSION_TIMEOUT_MS = 5000;

/** Najdłuższa liczba znaków zapisywana jako wersja programu. */
const VERSION_MAX_CHARS = 120;

/**
 * Domyślna procedura wyszukiwania programu w zmiennej PATH oparta na interfejsie `Bun.which`.
 *
 * @param binary Nazwa programu wykonywalnego do odnalezienia.
 * @returns Bezwzględna ścieżka programu albo wartość `null`, gdy program nie występuje w PATH.
 */
function defaultWhich(binary: string): string | null {
  return Bun.which(binary);
}

/**
 * Domyślna procedura rozwiązania modułu względem bieżącego katalogu roboczego.
 *
 * @param module Nazwa modułu.
 * @returns Ścieżka rozwiązanego modułu albo wartość `null`, gdy moduł nie jest dostępny.
 */
function defaultResolveModule(module: string): string | null {
  try {
    return Bun.resolveSync(module, process.cwd());
  } catch {
    return null;
  }
}

/**
 * Domyślna procedura uruchamiania programu z ograniczeniem czasu. Niepowodzenie uruchomienia daje
 * wynik z kodem `null`.
 *
 * @param argv Nazwa programu wraz z argumentami.
 * @returns Wynik uruchomienia z kodem wyjścia i połączonym wyjściem.
 */
async function defaultRun(argv: string[]): Promise<RunOutcome> {
  try {
    const child = Bun.spawn(argv, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const timer = setTimeout(() => child.kill(), VERSION_TIMEOUT_MS);
    try {
      const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
      const exitCode = await child.exited;
      return { exitCode, output: out + err };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return { exitCode: null, output: "" };
  }
}

/**
 * Przenosi opis sondy do wyniku, pomijając pola niezdefiniowane.
 *
 * @param probe Sonda programu.
 * @returns Część wyniku wynikająca z opisu sondy.
 */
function describeProbe(probe: CapabilityProbe): Partial<CapabilityStatus> {
  const out: Partial<CapabilityStatus> = {};
  if (probe.need !== undefined) out.need = probe.need;
  if (probe.purpose !== undefined) out.purpose = probe.purpose;
  if (probe.packages !== undefined) out.packages = probe.packages;
  return out;
}

/**
 * Rozstrzyga pojedynczą sondę programu, wyszukując kolejno programy wymienione w jej liście.
 *
 * @param probe Sonda zdolności wiążąca nazwę logiczną z listą nazw programów.
 * @param which Procedura wyszukiwania programu w PATH.
 * @returns Stan zdolności; pole `available` jest prawdziwe, a pole `path` ustawione, gdy odnaleziono
 *   pierwszy program z listy, w przeciwnym razie zdolność jest oznaczona jako niedostępna.
 */
function probeOne(probe: CapabilityProbe, which: (binary: string) => string | null): CapabilityStatus {
  const extra = describeProbe(probe);
  for (const binary of probe.binaries) {
    const found = which(binary);
    if (found !== null && found !== "") return { capability: probe.capability, available: true, path: found, ...extra };
  }
  return { capability: probe.capability, available: false, ...extra };
}

/**
 * Rozstrzyga sondę komponentu natywnego przez rozwiązanie modułu.
 *
 * @param probe Sonda komponentu natywnego.
 * @param resolveModule Procedura rozwiązania modułu.
 * @returns Stan zdolności komponentu natywnego.
 */
function probeNative(probe: NativeComponentProbe, resolveModule: (module: string) => string | null): CapabilityStatus {
  const found = resolveModule(probe.module);
  const base: CapabilityStatus = { capability: probe.capability, available: false, source: "native", component: probe.component };
  if (probe.need !== undefined) base.need = probe.need;
  if (probe.purpose !== undefined) base.purpose = probe.purpose;
  if (found !== null && found !== "") return { ...base, available: true, path: found };
  return base;
}

/**
 * Wyznacza menedżer pakietów z raportu: pierwsza dostępna zdolność `package-manager` wskazuje program,
 * którego nazwa jest nazwą menedżera.
 *
 * @param capabilities Stany zdolności.
 * @returns Nazwa menedżera pakietów albo wartość niezdefiniowana.
 */
function detectPackageManager(capabilities: readonly CapabilityStatus[]): string | undefined {
  const status = capabilities.find((item) => item.capability === "package-manager" && item.available && item.path !== undefined);
  if (status?.path === undefined) return undefined;
  const name = status.path.split(/[\\/]/).pop() ?? "";
  return PACKAGE_MANAGERS.find((manager) => name === manager || name.startsWith(manager + ".")) ?? undefined;
}

/**
 * Składa raport z gotowych stanów zdolności i opcji platformy.
 *
 * @param capabilities Stany zdolności.
 * @param options Opcje wykrywania z platformą i architekturą.
 * @returns Raport zdolności hosta.
 */
function buildReport(capabilities: CapabilityStatus[], options: ProbeOptions): HostCapabilitiesReport {
  const manager = detectPackageManager(capabilities);
  return { capabilities, platform: options.platform ?? process.platform, arch: options.arch ?? process.arch, ...(manager !== undefined ? { packageManager: manager } : {}) };
}

/**
 * Wykonuje synchroniczne wykrywanie zdolności hosta dla zadanego zbioru sond. Wykrywanie obejmuje
 * obecność programów w PATH oraz, gdy podano sondy komponentów natywnych, dostępność modułów.
 *
 * @param options Opcje wykrywania; pominięcie powoduje użycie domyślnego zbioru sond programów oraz
 *   domyślnej procedury wyszukiwania opartej na `Bun.which`.
 * @returns Raport zawierający stan każdej sondy w kolejności wejściowej.
 */
function probeHostCapabilities(options: ProbeOptions = {}): HostCapabilitiesReport {
  const probes = options.probes ?? [...DEFAULT_PROBES];
  const which = options.which ?? defaultWhich;
  const resolveModule = options.resolveModule ?? defaultResolveModule;
  const statuses = probes.map((probe) => probeOne(probe, which));
  for (const probe of options.native ?? []) statuses.push(probeNative(probe, resolveModule));
  return buildReport(statuses, options);
}

/**
 * Odczytuje pierwszy niepusty wiersz wyjścia jako wersję programu.
 *
 * @param output Wyjście odczytu wersji.
 * @returns Wersja skrócona do granicy długości albo wartość niezdefiniowana, gdy wyjście jest puste.
 */
function versionOf(output: string): string | undefined {
  const line = output.split(/\r?\n/).map((item) => item.trim()).find((item) => item.length > 0);
  return line === undefined ? undefined : line.slice(0, VERSION_MAX_CHARS);
}

/**
 * Sprawdza działanie odnalezionego programu przez odczyt wersji. Program, którego wyjście nie odpowiada
 * wymaganej tożsamości albo którego odczyt wersji zawodzi, jest uznawany za niedostępny.
 *
 * @param probe Sonda programu.
 * @param status Stan zdolności po wyszukaniu w PATH.
 * @param run Procedura uruchamiania programu.
 * @returns Stan zdolności uzupełniony o wersję albo o przyczynę niedostępności.
 */
async function verifyRuntime(probe: CapabilityProbe, status: CapabilityStatus, run: (argv: string[]) => Promise<RunOutcome>): Promise<CapabilityStatus> {
  if (!status.available || status.path === undefined || probe.versionArgs === undefined) return status;
  const outcome = await run([status.path, ...probe.versionArgs]);
  if (outcome.exitCode === null) return { ...status, available: false, reason: "program nie uruchamia się" };
  const version = versionOf(outcome.output);
  if (probe.identity !== undefined && !probe.identity.test(outcome.output))
    return { ...status, available: false, ...(version !== undefined ? { version } : {}), reason: "program nie jest oczekiwaną implementacją" };
  return version !== undefined ? { ...status, version } : status;
}

/**
 * Wykonuje pełne wykrywanie zdolności hosta: wyszukuje programy w PATH, sprawdza ich działanie przez
 * odczyt wersji oraz tożsamość implementacji, a także rozstrzyga dostępność komponentów natywnych na
 * podstawie rozwiązania modułu i składu komponentów provisioningu. Ta sama procedura obsługuje host
 * zdalny, gdy przekazano wyszukiwanie i uruchamianie wykonujące polecenia na tym hoście.
 *
 * @param options Opcje wykrywania; pominięcie powoduje użycie domyślnych sond programów i komponentów
 *   natywnych oraz domyślnych operacji hosta lokalnego.
 * @returns Raport zdolności hosta z wersjami, tożsamością programów i komponentami natywnymi.
 */
async function probeHostRuntime(options: RuntimeProbeOptions = {}): Promise<HostCapabilitiesReport> {
  const probes = options.probes ?? [...DEFAULT_PROBES];
  const which = options.which ?? defaultWhich;
  const run = options.run ?? defaultRun;
  const resolveModule = options.resolveModule ?? defaultResolveModule;
  const statuses: CapabilityStatus[] = [];
  for (const probe of probes) statuses.push(await verifyRuntime(probe, probeOne(probe, which), run));
  for (const probe of options.native ?? [...DEFAULT_NATIVE_PROBES]) {
    const status = probeNative(probe, resolveModule);
    if (!status.available && options.isProvisioned !== undefined && (await options.isProvisioned(probe.component))) statuses.push({ ...status, available: true });
    else statuses.push(status);
  }
  return buildReport(statuses, options);
}

/**
 * Sprawdza w gotowym raporcie, czy wskazana zdolność jest dostępna.
 *
 * @param report Raport zdolności hosta zwrócony przez procedurę wykrywającą.
 * @param capability Nazwa logiczna poszukiwanej zdolności.
 * @returns Wartość prawdziwą, gdy raport zawiera dostępną zdolność o podanej nazwie.
 */
function capabilityAvailable(report: HostCapabilitiesReport, capability: string): boolean {
  return report.capabilities.some((status) => status.capability === capability && status.available);
}

/**
 * Wylicza braki raportu: zdolności niedostępne, w kolejności raportu.
 *
 * @param report Raport zdolności hosta.
 * @param options Opcje budowy; pole `includeOptional` włącza zdolności opcjonalne, domyślnie braki
 *   obejmują zdolności wymagane i zalecane. Zdolność bez określonego stopnia potrzeby jest zalecana.
 * @returns Lista stanów zdolności niedostępnych.
 */
function missingCapabilities(report: HostCapabilitiesReport, options: Pick<PlanOptions, "includeOptional"> = {}): CapabilityStatus[] {
  return report.capabilities.filter((status) => !status.available && (options.includeOptional === true || (status.need ?? "recommended") !== "optional"));
}

/**
 * Buduje krok planu dla zdolności będącej komponentem natywnym.
 *
 * @param status Stan niedostępnego komponentu natywnego.
 * @param available Zbiór identyfikatorów komponentów dostępnych w manifeście albo wartość niezdefiniowana.
 * @returns Krok dociągnięcia komponentu albo krok ręczny, gdy manifest nie zawiera komponentu.
 */
function nativeStep(status: CapabilityStatus, available: ReadonlySet<string> | undefined): PlanStep {
  const need = status.need ?? "required";
  const purpose = status.purpose !== undefined ? " (" + status.purpose + ")" : "";
  const component = status.component ?? status.capability;
  if (available !== undefined && !available.has(component))
    return { capability: status.capability, need, action: "manual", reason: "komponent „" + component + "” nie występuje w manifeście provisioningu" + purpose };
  return { capability: status.capability, need, action: "install-component", componentId: component, reason: "brak komponentu natywnego" + purpose };
}

/**
 * Buduje krok planu dla zdolności będącej programem systemowym.
 *
 * @param status Stan niedostępnego programu.
 * @param manager Wykryty menedżer pakietów albo wartość niezdefiniowana.
 * @returns Krok instalacji pakietu systemowego albo krok ręczny, gdy nie znaleziono pakietu.
 */
function programStep(status: CapabilityStatus, manager: string | undefined): PlanStep {
  const need = status.need ?? "recommended";
  const purpose = status.purpose !== undefined ? " (" + status.purpose + ")" : "";
  const reason = (status.reason !== undefined ? status.reason : "brak programu w zmiennej PATH") + purpose;
  const known = PACKAGE_MANAGERS.find((item) => item === manager);
  const packages = known !== undefined ? status.packages?.[known] : undefined;
  if (known === undefined || packages === undefined || packages.length === 0)
    return { capability: status.capability, need, action: "manual", reason: reason + "; brak znanego pakietu dla tego systemu" };
  return { capability: status.capability, need, action: "install-system-package", packageManager: known, packages, command: INSTALL_COMMANDS[known] + " " + packages.join(" "), reason };
}

/**
 * Buduje plan provisioningu z raportu zdolności hosta. Brakujące komponenty natywne trafiają do
 * kroków dociągnięcia wykonywanych przez sektor provisioning, brakujące programy do kroków instalacji
 * pakietów systemowych wykonywanych przez operatora, a pozostałe do kroków ręcznych.
 *
 * @param report Raport zdolności hosta.
 * @param options Opcje budowy planu.
 * @returns Plan provisioningu.
 */
function planProvisioning(report: HostCapabilitiesReport, options: PlanOptions = {}): ProvisioningPlan {
  const available = options.componentIds !== undefined ? new Set(options.componentIds) : undefined;
  const steps = missingCapabilities(report, options).map((status) => (status.source === "native" ? nativeStep(status, available) : programStep(status, report.packageManager)));
  const components = [...new Set(steps.filter((step) => step.action === "install-component").map((step) => step.componentId as string))];
  const grouped = new Map<string, Set<string>>();
  for (const step of steps) {
    if (step.action !== "install-system-package" || step.packageManager === undefined || step.packages === undefined) continue;
    const set = grouped.get(step.packageManager) ?? new Set<string>();
    for (const item of step.packages) set.add(item);
    grouped.set(step.packageManager, set);
  }
  const systemPackages = [...grouped.entries()].map(([manager, set]) => {
    const packages = [...set];
    const command = INSTALL_COMMANDS[manager as PackageManager] + " " + packages.join(" ");
    return { manager, packages, command };
  });
  const manual = steps.filter((step) => step.action === "manual").map((step) => step.capability);
  return {
    platform: report.platform,
    arch: report.arch,
    ...(report.packageManager !== undefined ? { packageManager: report.packageManager } : {}),
    steps,
    components,
    systemPackages,
    manual,
    complete: steps.length === 0,
  };
}

export {
  DEFAULT_NATIVE_PROBES,
  DEFAULT_PROBES,
  INSTALL_COMMANDS,
  PACKAGE_MANAGERS,
  capabilityAvailable,
  missingCapabilities,
  planProvisioning,
  probeHostCapabilities,
  probeHostRuntime,
};
export type {
  CapabilityNeed,
  CapabilityProbe,
  CapabilityStatus,
  HostCapabilitiesReport,
  NativeComponentProbe,
  PackageHints,
  PackageManager,
  PlanActionKind,
  PlanOptions,
  PlanStep,
  ProbeOptions,
  ProvisioningPlan,
  RunOutcome,
  RuntimeProbeOptions,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
