// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: host-capabilities (sektor core Danaco Code).
// Odpowiedzialność: moduł ustala, które zewnętrzne programy wykonywalne są obecne w zmiennej
//   PATH bieżącego hosta, aby dalsze etapy przygotowania środowiska mogły stwierdzić dostępność
//   poszczególnych zdolności. Wszystkie operacje są wyłącznie odczytem stanu systemu; moduł nie
//   instaluje żadnego oprogramowania ani nie wprowadza efektów ubocznych.
// Zależności: globalny interfejs `Bun.which`, wykorzystywany jako domyślna procedura wyszukiwania
//   programów w PATH. Zbiór sond jest wstrzykiwalny przez wywołującego, co umożliwia testy.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Pojedyncza sonda zdolności hosta. Struktura wiąże nazwę logiczną zdolności z listą nazw
 * programów wykonywalnych, których obecność w zmiennej PATH świadczy o dostępności tej zdolności.
 *
 * Pole `capability` zawiera nazwę logiczną zdolności (na przykład klienta protokołu SSH).
 * Pole `binaries` zawiera uporządkowaną listę alternatywnych nazw programów; wykrycie dowolnego
 * z nich uznaje zdolność za dostępną.
 */
interface CapabilityProbe {
  capability: string;
  binaries: string[];
}

/**
 * Wynik rozstrzygnięcia pojedynczej sondy zdolności.
 *
 * Pole `capability` powtarza nazwę logiczną sondowanej zdolności. Pole `available` informuje, czy
 * którykolwiek z programów sondy został odnaleziony. Pole `path` zawiera bezwzględną ścieżkę
 * pierwszego odnalezionego programu i jest obecne wyłącznie wtedy, gdy zdolność jest dostępna.
 */
interface CapabilityStatus {
  capability: string;
  available: boolean;
  path?: string;
}

/**
 * Zbiorczy raport zdolności hosta. Pole `capabilities` zawiera stan każdej sondy w kolejności,
 * w jakiej sondy zostały przekazane do procedury wykrywającej.
 */
interface HostCapabilitiesReport {
  capabilities: CapabilityStatus[];
}

/**
 * Opcje sterujące wykrywaniem zdolności hosta.
 *
 * Pole `probes` pozwala zastąpić domyślny zbiór sond własną listą; pominięcie pola powoduje użycie
 * stałej `DEFAULT_PROBES`. Pole `which` pozwala wstrzyknąć własną procedurę wyszukiwania programu
 * w PATH, co jest wykorzystywane w testach; pominięcie pola powoduje użycie interfejsu `Bun.which`.
 */
interface ProbeOptions {
  probes?: CapabilityProbe[];
  which?: (binary: string) => string | null;
}

/**
 * Domyślny zbiór sond zdolności hosta obejmujący klienta i generator kluczy protokołu SSH,
 * narzędzie GnuPG, magazyn sekretów systemu, wirtualizację, środowiska kontenerowe oraz
 * menedżery pakietów rozpoznawane na wspieranych systemach operacyjnych.
 */
const DEFAULT_PROBES: readonly CapabilityProbe[] = [
  { capability: "ssh-client", binaries: ["ssh"] },
  { capability: "ssh-keygen", binaries: ["ssh-keygen"] },
  { capability: "gpg", binaries: ["gpg", "gpg2"] },
  { capability: "secret-store", binaries: ["secret-tool"] },
  { capability: "virtualization", binaries: ["qemu-system-x86_64", "qemu-system-aarch64"] },
  { capability: "containers", binaries: ["docker", "podman"] },
  { capability: "package-manager", binaries: ["apt-get", "dnf", "pacman", "zypper", "apk", "brew"] },
];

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
 * Rozstrzyga pojedynczą sondę, wyszukując kolejno programy wymienione w jej liście.
 *
 * @param probe Sonda zdolności wiążąca nazwę logiczną z listą nazw programów.
 * @param which Procedura wyszukiwania programu w PATH.
 * @returns Stan zdolności; pole `available` jest prawdziwe, a pole `path` ustawione, gdy odnaleziono
 *   pierwszy program z listy, w przeciwnym razie zdolność jest oznaczona jako niedostępna.
 */
function probeOne(probe: CapabilityProbe, which: (binary: string) => string | null): CapabilityStatus {
  for (const binary of probe.binaries) {
    const found = which(binary);
    if (found !== null && found !== "") return { capability: probe.capability, available: true, path: found };
  }
  return { capability: probe.capability, available: false };
}

/**
 * Wykonuje wykrywanie zdolności hosta dla zadanego zbioru sond.
 *
 * @param options Opcje wykrywania; pominięcie powoduje użycie domyślnego zbioru sond oraz
 *   domyślnej procedury wyszukiwania opartej na `Bun.which`.
 * @returns Raport zawierający stan każdej sondy w kolejności wejściowej.
 */
function probeHostCapabilities(options: ProbeOptions = {}): HostCapabilitiesReport {
  const probes = options.probes ?? [...DEFAULT_PROBES];
  const which = options.which ?? defaultWhich;
  return { capabilities: probes.map((probe) => probeOne(probe, which)) };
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

export { probeHostCapabilities, capabilityAvailable, DEFAULT_PROBES };
export type { CapabilityProbe, CapabilityStatus, HostCapabilitiesReport, ProbeOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
