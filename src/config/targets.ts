// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: config/targets (sektor konfiguracji Danaco Code).
// Odpowiedzialność: moduł rozstrzyga cel wykonania pracy bieżącej sesji — host lokalny, host
//   dostępny przez protokół SSH albo środowisko chmury Danaco — wyłącznie na podstawie zmiennych
//   konfiguracji z grupy DANACO_REMOTE_*. Moduł nie nawiązuje żadnego połączenia ani nie uruchamia
//   procesów; dostarcza opisowy deskryptor celu konsumowany przez warstwę wykonania.
// Zależności: pomocnicze procedury grup konfiguracji (config/group) oraz typ źródła zmiennych
//   środowiskowych (config/env). Wartości domyślne są neutralne i wskazują host lokalny.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineGroup, groupNames, readGroup } from "./group.ts";
import type { EnvSource } from "./env.ts";
import type { Values } from "./group.ts";

/**
 * Rodzaj celu wykonania pracy. Wartość `local` oznacza host, na którym uruchomiono Code CLI;
 * wartość `ssh` oznacza host osiągany przez protokół SSH; wartość `cloud` oznacza środowisko
 * chmury Danaco osiągane przez bramę Danaco.
 */
type TargetKind = "local" | "ssh" | "cloud";

/**
 * Metoda uwierzytelnienia połączenia SSH. Wartość `key` wskazuje uwierzytelnienie plikiem klucza
 * prywatnego; wartość `agent` wskazuje uwierzytelnienie przez agenta kluczy SSH systemu.
 */
type SshAuthMethod = "key" | "agent";

/**
 * Polityka weryfikacji klucza hosta SSH odwzorowana na opcję `StrictHostKeyChecking`. Wartość
 * `accept-new` przyjmuje nieznany klucz przy pierwszym połączeniu i odrzuca jego późniejszą zmianę;
 * wartość `yes` wymaga wcześniejszej obecności klucza w pliku znanych hostów; wartość `no` wyłącza
 * weryfikację.
 */
type HostKeyCheck = "accept-new" | "yes" | "no";

/**
 * Deskryptor celu lokalnego. Praca przebiega na hoście, na którym działa Code CLI.
 */
interface LocalTargetDescriptor {
  readonly kind: "local";
}

/**
 * Deskryptor celu osiąganego przez protokół SSH.
 *
 * Pole `host` zawiera nazwę albo adres hosta docelowego. Pole `port` zawiera numer portu usługi SSH.
 * Pole `user` zawiera konto zdalne albo wartość `undefined`, gdy konto wynika z konfiguracji klienta.
 * Pole `keyFile` wskazuje plik klucza prywatnego, gdy metodą uwierzytelnienia jest klucz. Pole
 * `knownHosts` wskazuje plik znanych hostów sesji albo wartość `undefined`. Pole `authMethod` określa
 * metodę uwierzytelnienia. Pole `hostKeyCheck` określa politykę weryfikacji klucza hosta. Pole
 * `remoteCwd` wskazuje katalog roboczy na hoście zdalnym albo wartość `undefined`. Pole
 * `connectTimeoutS` zawiera dopuszczalny czas nawiązania połączenia w sekundach. Pole `aliveIntervalS`
 * zawiera odstęp pakietów podtrzymania połączenia w sekundach.
 */
interface SshTargetDescriptor {
  readonly kind: "ssh";
  readonly host: string;
  readonly port: number;
  readonly user: string | undefined;
  readonly keyFile: string | undefined;
  readonly knownHosts: string | undefined;
  readonly authMethod: SshAuthMethod;
  readonly hostKeyCheck: HostKeyCheck;
  readonly remoteCwd: string | undefined;
  readonly connectTimeoutS: number;
  readonly aliveIntervalS: number;
}

/**
 * Deskryptor celu w chmurze Danaco. Praca w środowisku chmurowym przechodzi przez bramę Danaco, której
 * adres wynika z konfiguracji `DANACO_API_GATEWAY_URL`, dlatego deskryptor nie zawiera adresu maszyny.
 *
 * Pole `environment` nazywa rodzaj środowiska chmury (na przykład `linux`, `windows`, `android` lub
 * `studio`). Pole `environmentId` zawiera identyfikator konkretnego środowiska albo wartość
 * `undefined`, gdy brama ma przydzielić środowisko samodzielnie. Pole `profile` zawiera nazwę profilu
 * środowiska albo wartość `undefined`, gdy ma obowiązywać profil domyślny.
 */
interface CloudTargetDescriptor {
  readonly kind: "cloud";
  readonly environment: string;
  readonly environmentId: string | undefined;
  readonly profile: string | undefined;
}

/**
 * Deskryptor celu wykonania pracy w postaci unii rozłącznej po polu `kind`.
 */
type TargetDescriptor = LocalTargetDescriptor | SshTargetDescriptor | CloudTargetDescriptor;

/**
 * Konfiguracja prowisjonowania zdalnego Code CLI na cel wykonania.
 *
 * Pole `enable` włącza samoczynne zapewnienie obecności Code CLI na świeżym hoście. Pole `installDir`
 * wskazuje katalog instalacji na hoście docelowym. Pole `binaryName` zawiera nazwę pliku programu po
 * stronie docelowej. Pole `decodeCommand` zawiera polecenie dekodujące strumień przesyłanego programu
 * z postaci Base64. Pole `sourcePath` wskazuje lokalny plik programu do dostarczenia albo wartość
 * `undefined`, gdy źródło ustala wywołujący. Pole `programs` zawiera listę nazw programów zdalnych,
 * których obecność prowisjonowanie dodatkowo zapewnia.
 */
interface ProvisionSettings {
  readonly enable: boolean;
  readonly installDir: string;
  readonly binaryName: string;
  readonly decodeCommand: string;
  readonly sourcePath: string | undefined;
  readonly programs: string[];
}

/**
 * Pełna konfiguracja celu wykonania bieżącej sesji.
 *
 * Pole `kind` zawiera rozpoznany rodzaj celu. Pole `descriptor` zawiera opisowy deskryptor celu. Pole
 * `sshProgram` zawiera nazwę programu klienta SSH używanego do połączeń zdalnych. Pole `provision`
 * zawiera konfigurację prowisjonowania zdalnego.
 */
interface RemoteSettings {
  readonly kind: TargetKind;
  readonly descriptor: TargetDescriptor;
  readonly sshProgram: string;
  readonly provision: ProvisionSettings;
}

/**
 * Błąd konfiguracji celu wykonania. Sygnalizuje niespójny albo niekompletny opis celu, na przykład
 * cel SSH bez wskazanego hosta.
 */
class TargetConfigError extends Error {
  readonly code: string;
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "TargetConfigError";
    this.code = "ERR_TARGET_CONFIG";
  }
}

const DEFAULT_SSH_PORT = 22;
const DEFAULT_CONNECT_TIMEOUT_S = 15;
const DEFAULT_ALIVE_INTERVAL_S = 30;
const DEFAULT_INSTALL_DIR = ".danaco-code/bin";
const DEFAULT_BINARY_NAME = "danaco-code";
const DEFAULT_DECODE_COMMAND = "base64 -d";

/** Grupa zmiennych zdalnego celu wykonania: rodzaj celu oraz parametry połączenia SSH. */
const REMOTE = defineGroup("REMOTE", {
  TARGET: { kind: "string", fallback: "local" },
  SSH_HOST: { kind: "optional" },
  SSH_PORT: { kind: "number", fallback: DEFAULT_SSH_PORT },
  SSH_USER: { kind: "optional" },
  SSH_KEY_FILE: { kind: "optional" },
  SSH_KNOWN_HOSTS: { kind: "optional" },
  SSH_AUTH_METHOD: { kind: "string", fallback: "key" },
  SSH_HOST_KEY_CHECK: { kind: "string", fallback: "accept-new" },
  SSH_REMOTE_CWD: { kind: "optional" },
  SSH_CONNECT_TIMEOUT_S: { kind: "number", fallback: DEFAULT_CONNECT_TIMEOUT_S },
  SSH_ALIVE_INTERVAL_S: { kind: "number", fallback: DEFAULT_ALIVE_INTERVAL_S },
  SSH_PROGRAM: { kind: "string", fallback: "ssh" },
  CLOUD_ENVIRONMENT: { kind: "string", fallback: "linux" },
  CLOUD_ENVIRONMENT_ID: { kind: "optional" },
  CLOUD_PROFILE: { kind: "optional" },
  PROVISION_ENABLE: { kind: "boolean", fallback: false },
  PROVISION_INSTALL_DIR: { kind: "string", fallback: DEFAULT_INSTALL_DIR },
  PROVISION_BINARY_NAME: { kind: "string", fallback: DEFAULT_BINARY_NAME },
  PROVISION_DECODE_COMMAND: { kind: "string", fallback: DEFAULT_DECODE_COMMAND },
  PROVISION_SOURCE_PATH: { kind: "optional" },
  PROVISION_PROGRAMS: { kind: "list", fallback: [] },
});

/** Dopuszczalne metody uwierzytelniania SSH. */
const SSH_AUTH_METHODS: readonly SshAuthMethod[] = ["key", "agent"];
/** Dopuszczalne tryby weryfikacji klucza hosta SSH. */
const HOST_KEY_CHECKS: readonly HostKeyCheck[] = ["accept-new", "yes", "no"];

/** Normalizuje nazwę metody uwierzytelniania SSH; wartość nieznana daje metodę `key`. */
function normalizeAuthMethod(value: string): SshAuthMethod {
  const lower = value.toLowerCase().trim();
  return (SSH_AUTH_METHODS as readonly string[]).includes(lower) ? (lower as SshAuthMethod) : "key";
}

/** Normalizuje tryb weryfikacji klucza hosta; wartość nieznana daje tryb `accept-new`. */
function normalizeHostKeyCheck(value: string): HostKeyCheck {
  const lower = value.toLowerCase().trim();
  return (HOST_KEY_CHECKS as readonly string[]).includes(lower) ? (lower as HostKeyCheck) : "accept-new";
}

type RawRemote = Values<typeof REMOTE.members>;

/**
 * Rozstrzyga rodzaj celu na podstawie jawnej zmiennej `DANACO_REMOTE_TARGET` oraz obecności adresów
 * pomocniczych. Wartość `auto` wybiera cel SSH, gdy wskazano host zdalny, cel chmury, gdy wskazano
 * identyfikator środowiska chmury, a w przeciwnym razie cel lokalny.
 *
 * @param raw Odczytane wartości grupy konfiguracji zdalnej.
 * @returns Rozpoznany rodzaj celu wykonania.
 */
function resolveKind(raw: RawRemote): TargetKind {
  const declared = raw.TARGET.toLowerCase().trim();
  if (declared === "local" || declared === "ssh" || declared === "cloud") return declared;
  if (declared === "auto" || declared === "") {
    if (raw.SSH_HOST !== undefined) return "ssh";
    if (raw.CLOUD_ENVIRONMENT_ID !== undefined) return "cloud";
    return "local";
  }
  return "local";
}

function buildSshDescriptor(raw: RawRemote): SshTargetDescriptor {
  if (raw.SSH_HOST === undefined)
    throw new TargetConfigError("cel SSH wymaga wskazania hosta przez zmienną DANACO_REMOTE_SSH_HOST");
  return {
    kind: "ssh",
    host: raw.SSH_HOST,
    port: raw.SSH_PORT,
    user: raw.SSH_USER,
    keyFile: raw.SSH_KEY_FILE,
    knownHosts: raw.SSH_KNOWN_HOSTS,
    authMethod: normalizeAuthMethod(raw.SSH_AUTH_METHOD),
    hostKeyCheck: normalizeHostKeyCheck(raw.SSH_HOST_KEY_CHECK),
    remoteCwd: raw.SSH_REMOTE_CWD,
    connectTimeoutS: raw.SSH_CONNECT_TIMEOUT_S,
    aliveIntervalS: raw.SSH_ALIVE_INTERVAL_S,
  };
}

function buildCloudDescriptor(raw: RawRemote): CloudTargetDescriptor {
  const environment = raw.CLOUD_ENVIRONMENT.toLowerCase().trim();
  return {
    kind: "cloud",
    environment: environment === "" ? "linux" : environment,
    environmentId: raw.CLOUD_ENVIRONMENT_ID,
    profile: raw.CLOUD_PROFILE,
  };
}

function buildDescriptor(kind: TargetKind, raw: RawRemote): TargetDescriptor {
  if (kind === "ssh") return buildSshDescriptor(raw);
  if (kind === "cloud") return buildCloudDescriptor(raw);
  return { kind: "local" };
}

/**
 * Odczytuje pełną konfigurację celu wykonania z przekazanego źródła zmiennych środowiskowych.
 *
 * @param env Źródło zmiennych środowiskowych; pominięcie powoduje użycie `process.env`.
 * @returns Konfiguracja obejmująca rodzaj celu, deskryptor, nazwę programu klienta SSH oraz
 *   konfigurację prowisjonowania.
 * @throws TargetConfigError, gdy wybrany cel wymaga adresu, którego nie podano.
 */
function resolveRemoteSettings(env: EnvSource = process.env): RemoteSettings {
  const raw = readGroup(REMOTE, env);
  const kind = resolveKind(raw);
  return {
    kind,
    descriptor: buildDescriptor(kind, raw),
    sshProgram: raw.SSH_PROGRAM,
    provision: {
      enable: raw.PROVISION_ENABLE,
      installDir: raw.PROVISION_INSTALL_DIR,
      binaryName: raw.PROVISION_BINARY_NAME,
      decodeCommand: raw.PROVISION_DECODE_COMMAND,
      sourcePath: raw.PROVISION_SOURCE_PATH,
      programs: raw.PROVISION_PROGRAMS,
    },
  };
}

/**
 * Rozstrzyga deskryptor celu wykonania bieżącej sesji.
 *
 * @param env Źródło zmiennych środowiskowych; pominięcie powoduje użycie `process.env`.
 * @returns Deskryptor celu właściwy dla konfiguracji.
 * @throws TargetConfigError, gdy wybrany cel wymaga adresu, którego nie podano.
 */
function resolveTarget(env: EnvSource = process.env): TargetDescriptor {
  return resolveRemoteSettings(env).descriptor;
}

/**
 * Zwraca nazwy wszystkich zmiennych konfiguracji celu wykonania wraz ze zmienną główną grupy.
 *
 * @returns Lista nazw zmiennych środowiskowych grupy zdalnej.
 */
function targetVariableNames(): string[] {
  return groupNames(REMOTE);
}

export {
  REMOTE,
  resolveTarget,
  resolveRemoteSettings,
  targetVariableNames,
  normalizeAuthMethod,
  normalizeHostKeyCheck,
  TargetConfigError,
  SSH_AUTH_METHODS,
  HOST_KEY_CHECKS,
};
export type {
  TargetKind,
  SshAuthMethod,
  HostKeyCheck,
  LocalTargetDescriptor,
  SshTargetDescriptor,
  CloudTargetDescriptor,
  TargetDescriptor,
  ProvisionSettings,
  RemoteSettings,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
