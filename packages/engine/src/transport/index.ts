// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/transport/index.ts
// Responsibility:   moduł udostępnia publiczny interfejs warstwy wykonania pracy oraz fabrykę, która buduje transport właściwy dla deskryptora celu albo dla konfiguracji bieżącej sesji. Fabryka wybiera transport lokalny dla celu lokalnego, transport SSH dla celu zdalnego, a dla celu chmury zgłasza niedostępność do czasu ustalenia protokołu połączenia.
// Dependencies:     definicje warstwy wykonania (transport/transport), implementacja lokalna (transport/local), implementacja SSH (transport/ssh), prowisjonowanie (transport/provision) oraz konfiguracja celu (config/targets).
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { TargetUnavailableError } from "./transport.ts";
import { LocalTransport } from "./local.ts";
import { SshTransport } from "./ssh.ts";
import { resolveRemoteSettings } from "@danaco-code-cli/config/targets.ts";
import type { ExecutionTransport } from "./transport.ts";
import type { EnvSource } from "@danaco-code-cli/config/env.ts";
import type { TargetDescriptor } from "@danaco-code-cli/config/targets.ts";

/**
 * Zależności fabryki transportu.
 *
 * Pole `host` wskazuje transport uruchamiający klienta SSH dla celu zdalnego; pominięcie powoduje
 * użycie transportu hosta lokalnego. Pole `sshProgram` zawiera nazwę programu klienta SSH; pominięcie
 * powoduje użycie nazwy `ssh`.
 */
interface TransportDeps {
  host?: ExecutionTransport;
  sshProgram?: string;
}

/**
 * Buduje transport wykonania właściwy dla przekazanego deskryptora celu.
 *
 * @param descriptor Deskryptor celu wykonania pracy.
 * @param deps Zależności fabryki obejmujące transport klienta SSH oraz nazwę programu klienta.
 * @returns Transport kierujący pracę na wskazany cel.
 * @throws TargetUnavailableError, gdy cel chmury nie jest jeszcze dostępny w bieżącej konfiguracji.
 */
function transportFor(descriptor: TargetDescriptor, deps: TransportDeps = {}): ExecutionTransport {
  if (descriptor.kind === "local") return new LocalTransport();
  if (descriptor.kind === "ssh")
    return new SshTransport({
      target: descriptor,
      ...(deps.host !== undefined ? { host: deps.host } : {}),
      ...(deps.sshProgram !== undefined ? { sshProgram: deps.sshProgram } : {}),
    });
  throw new TargetUnavailableError("cloud", "cel chmury Danaco nie jest jeszcze dostępny dla warstwy wykonania");
}

/**
 * Buduje transport wykonania właściwy dla konfiguracji bieżącej sesji odczytanej ze zmiennych
 * środowiskowych.
 *
 * @param env Źródło zmiennych środowiskowych; pominięcie powoduje użycie `processEnvironment()`.
 * @param deps Zależności fabryki obejmujące transport klienta SSH.
 * @returns Transport kierujący pracę na cel rozpoznany w konfiguracji.
 * @throws TargetConfigError, gdy wybrany cel wymaga adresu, którego nie podano.
 * @throws TargetUnavailableError, gdy cel chmury nie jest jeszcze dostępny w bieżącej konfiguracji.
 */
function transportFromEnv(env: EnvSource = processEnvironment(), deps: TransportDeps = {}): ExecutionTransport {
  const settings = resolveRemoteSettings(env);
  return transportFor(settings.descriptor, {
    ...(deps.host !== undefined ? { host: deps.host } : {}),
    sshProgram: deps.sshProgram ?? settings.sshProgram,
  });
}

export { transportFor, transportFromEnv };
export type { TransportDeps };

export {
  TransportError,
  TargetUnavailableError,
  isTransportError,
} from "./transport.ts";
export type {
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

export { SshTransport, quotePosix } from "./ssh.ts";
export type { SshTransportOptions } from "./ssh.ts";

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
} from "@danaco-code-cli/config/targets.ts";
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
} from "@danaco-code-cli/config/targets.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
