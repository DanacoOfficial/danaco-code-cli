// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: transport/index (sektor warstwy wykonania Danaco Code).
// Odpowiedzialność: moduł udostępnia publiczny interfejs warstwy wykonania pracy oraz fabrykę, która
//   buduje transport właściwy dla deskryptora celu albo dla konfiguracji bieżącej sesji. Fabryka
//   wybiera transport lokalny dla celu lokalnego, transport SSH dla celu zdalnego oraz transport
//   środowiska chmurowego dla celu chmury.
// Zależności: definicje warstwy wykonania (transport/transport), implementacja lokalna
//   (transport/local), implementacja SSH (transport/ssh), implementacja środowiska chmurowego
//   (transport/cloud), prowisjonowanie (transport/provision) oraz konfiguracja celu (config/targets).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { LocalTransport } from "./local.ts";
import { SshTransport } from "./ssh.ts";
import { CloudTransport } from "./cloud.ts";
import { resolveRemoteSettings } from "../config/targets.ts";
import type { ExecutionTransport } from "./transport.ts";
import type { CloudFetch } from "./cloud.ts";
import type { EnvSource } from "../config/env.ts";
import type { TargetDescriptor } from "../config/targets.ts";

/**
 * Zależności fabryki transportu.
 *
 * Pole `host` wskazuje transport uruchamiający klienta SSH dla celu zdalnego; pominięcie powoduje
 * użycie transportu hosta lokalnego. Pole `sshProgram` zawiera nazwę programu klienta SSH; pominięcie
 * powoduje użycie nazwy `ssh`. Pole `env` wskazuje źródło zmiennych środowiskowych, z którego transport
 * chmury odczytuje adres bramy i uwierzytelnienie; pominięcie powoduje użycie `process.env`. Pole
 * `cloudFetch` dostarcza funkcję wykonującą żądania HTTP transportu chmury; pominięcie powoduje
 * użycie funkcji globalnej.
 */
interface TransportDeps {
  host?: ExecutionTransport;
  sshProgram?: string;
  env?: EnvSource;
  cloudFetch?: CloudFetch;
}

/**
 * Buduje transport wykonania właściwy dla przekazanego deskryptora celu. Transport chmury nie nawiązuje
 * połączenia przy budowie; adres bramy i uwierzytelnienie są rozstrzygane przy pierwszej operacji.
 *
 * @param descriptor Deskryptor celu wykonania pracy.
 * @param deps Zależności fabryki obejmujące transport klienta SSH, nazwę programu klienta, źródło
 *   zmiennych środowiskowych oraz funkcję żądań HTTP transportu chmury.
 * @returns Transport kierujący pracę na wskazany cel.
 */
function transportFor(descriptor: TargetDescriptor, deps: TransportDeps = {}): ExecutionTransport {
  if (descriptor.kind === "local") return new LocalTransport();
  if (descriptor.kind === "ssh")
    return new SshTransport({
      target: descriptor,
      ...(deps.host !== undefined ? { host: deps.host } : {}),
      ...(deps.sshProgram !== undefined ? { sshProgram: deps.sshProgram } : {}),
      ...(deps.env !== undefined ? { env: deps.env } : {}),
    });
  return new CloudTransport({
    target: descriptor,
    ...(deps.env !== undefined ? { env: deps.env } : {}),
    ...(deps.cloudFetch !== undefined ? { fetch: deps.cloudFetch } : {}),
  });
}

/**
 * Buduje transport wykonania właściwy dla konfiguracji bieżącej sesji odczytanej ze zmiennych
 * środowiskowych.
 *
 * @param env Źródło zmiennych środowiskowych; pominięcie powoduje użycie `process.env`.
 * @param deps Zależności fabryki obejmujące transport klienta SSH oraz funkcję żądań HTTP transportu
 *   chmury.
 * @returns Transport kierujący pracę na cel rozpoznany w konfiguracji.
 * @throws TargetConfigError, gdy wybrany cel wymaga adresu, którego nie podano.
 */
function transportFromEnv(env: EnvSource = process.env, deps: TransportDeps = {}): ExecutionTransport {
  const settings = resolveRemoteSettings(env);
  return transportFor(settings.descriptor, {
    ...(deps.host !== undefined ? { host: deps.host } : {}),
    ...(deps.cloudFetch !== undefined ? { cloudFetch: deps.cloudFetch } : {}),
    env,
    sshProgram: deps.sshProgram ?? settings.sshProgram,
  });
}

export { transportFor, transportFromEnv };
export type { TransportDeps };

export {
  TransportError,
  TargetUnavailableError,
  isTransportError,
  providesBundledCodeCli,
  providesRemoteCredentialEnv,
} from "./transport.ts";
export type {
  BundledCodeCliSource,
  RemoteCredentialSource,
  TransportKind,
  OutputStream,
  SpawnRequest,
  SpawnOutcome,
  FileStat,
  RemoveOptions,
  MkdirOptions,
  TransportFs,
  ExecutionTransport,
} from "./transport.ts";

export { LocalTransport, localFs, LOCAL_DESCRIPTOR } from "./local.ts";

export { SshTransport, quotePosix, createPosixFs } from "./ssh.ts";
export type { SshTransportOptions, ShellRunner, RunOptions } from "./ssh.ts";

export { CloudTransport, GATEWAY_URL_NOT_CONFIGURED } from "./cloud.ts";
export type { CloudTransportOptions, CloudFetch, CloudFileOptions } from "./cloud.ts";
export { CLOUD_EXCHANGE_PATH, CLOUD_FRAME_MEDIA_TYPE, parseCloudFrame } from "./cloud-protocol.ts";
export type {
  CloudOperation,
  CloudRequest,
  CloudSessionRequest,
  CloudExecRequest,
  CloudPutRequest,
  CloudGetRequest,
  CloudCloseRequest,
  CloudFrame,
  CloudOutputFrame,
  CloudProgressFrame,
  CloudEndFrame,
  CloudSessionResult,
  CloudExecResult,
  CloudGetResult,
} from "./cloud-protocol.ts";

export { ensureEngine, probeVersion, missingPrograms, ProvisionError, DEFAULT_VERSION_ARGS } from "./provision.ts";
export type { ProvisionStatus, ProvisionResult, ProvisionDeps } from "./provision.ts";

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
} from "../config/targets.ts";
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
} from "../config/targets.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
