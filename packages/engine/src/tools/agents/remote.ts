// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/agents/remote.ts
// Responsibility:   moduł wiąże izolację "remote" narzędzia Agent z warstwą wykonania. Rozstrzyga, czy skonfigurowany jest cel zdalny dostępny przez protokół SSH, buduje jedyny transport wykonania (ExecutionTransport) dla tego celu, zapewnia obecność Code CLI na hoście docelowym przez prowisjonowanie oraz przygotowuje środowisko procesu agenta uruchamianego zdalnie. Moduł nie degraduje izolacji: brak celu, wyłączenie funkcji albo cel nieobsługiwany kończą się jawnym błędem.
// Dependencies:     moduł korzysta z typu błędu narzędzia, z konfiguracji celu wykonania (config/targets), z fabryki transportu i prowisjonowania warstwy wykonania (transport) oraz z nazw zmiennych grupy TOOLS_AGENTS modułu konfiguracji agentów.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { TargetConfigError, resolveRemoteSettings, targetVariableNames } from "@danaco-code-cli/config/targets.ts";
import type { RemoteSettings, SshTargetDescriptor, TargetDescriptor } from "@danaco-code-cli/config/targets.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { TargetUnavailableError, ensureEngine, transportFor } from "../../transport/index.ts";
import type { ExecutionTransport, ProvisionDeps, SpawnOutcome, SpawnRequest } from "../../transport/index.ts";
import { ToolError } from "../tool.ts";
import { agentsVariableNames } from "./config.ts";

/** Prefiks nazw zmiennych środowiskowych produktu przekazywanych procesowi agenta uruchamianemu zdalnie. */
const PRODUCT_PREFIX = "DANACO_";

/**
 * Cel zdalny rozstrzygnięty dla izolacji "remote": pełna konfiguracja celu oraz deskryptor celu.
 *
 * Pole `settings` zawiera konfigurację celu wraz z programem klienta SSH i konfiguracją
 * prowisjonowania. Pole `target` zawiera deskryptor celu SSH.
 */
interface RemoteExecution {
  settings: RemoteSettings;
  target: SshTargetDescriptor;
}

/**
 * Buduje czytelną etykietę celu wykonania do prezentacji w stanie agenta. Etykieta nie zawiera ścieżki
 * klucza ani innych danych uwierzytelniających.
 *
 * @param descriptor Deskryptor celu wykonania.
 * @returns Etykieta w postaci `użytkownik@host:port` dla celu SSH albo napis `local` dla pozostałych celów.
 */
function targetLabel(descriptor: TargetDescriptor): string {
  if (descriptor.kind === "ssh") return (descriptor.user !== undefined ? descriptor.user + "@" : "") + descriptor.host + ":" + String(descriptor.port);
  return "local";
}

/**
 * Ustala etykietę celu zdalnego ze zmiennych DANACO_REMOTE_*; niekompletna konfiguracja celu daje
 * napis pusty, ponieważ etykieta służy wyłącznie prezentacji.
 *
 * @param env Źródło zmiennych środowiskowych zawierające konfigurację celu.
 * @returns Etykieta celu albo napis pusty.
 */
function describeRemoteTarget(env: EnvSource): string {
  try {
    return targetLabel(resolveRemoteSettings(env).descriptor);
  } catch {
    return "";
  }
}

/**
 * Zależności sesji zdalnej umożliwiające podmianę operacji w testach.
 *
 * Pole `host` wskazuje transport uruchamiający klienta SSH; pominięcie powoduje użycie transportu
 * hosta lokalnego. Pole `provision` zawiera zależności procedury prowisjonowania.
 */
interface RemoteDeps {
  host?: ExecutionTransport;
  provision?: ProvisionDeps;
}

/**
 * Rozstrzyga cel zdalny dla izolacji "remote" na podstawie zmiennych DANACO_REMOTE_* oraz flagi
 * DANACO_CODE_CLI_AGENT_REMOTE_ENABLE.
 *
 * @param env Źródło zmiennych środowiskowych sesji.
 * @param enabled Wartość zmiennej DANACO_CODE_CLI_AGENT_REMOTE_ENABLE.
 * @returns Konfiguracja celu wraz z deskryptorem celu SSH.
 * @throws ToolError z kodem `unavailable`, gdy izolacja zdalna jest wyłączona, gdy cel zdalny nie jest
 *   zdefiniowany, gdy konfiguracja celu jest niekompletna albo gdy celem jest chmura Danaco.
 */
function resolveRemoteExecution(env: EnvSource, enabled: boolean): RemoteExecution {
  if (!enabled)
    throw new ToolError("unavailable", "Remote isolation is unavailable: no remote execution resource is configured (DANACO_CODE_CLI_AGENT_REMOTE_ENABLE=false).", "Use isolation stdio or worktree, or enable a remote resource.");
  let settings: RemoteSettings;
  try {
    settings = resolveRemoteSettings(env);
  } catch (failure) {
    if (failure instanceof TargetConfigError)
      throw new ToolError("unavailable", "Remote isolation is unavailable: the remote target configuration is incomplete (" + failure.message + ").", "Set DANACO_CODE_CLI_REMOTE_TARGET=ssh together with DANACO_CODE_CLI_REMOTE_SSH_HOST, or DANACO_CODE_CLI_REMOTE_TARGET=cloud.");
    throw failure;
  }
  const descriptor = settings.descriptor;
  if (descriptor.kind === "cloud")
    throw new ToolError("unavailable", "Remote isolation is unavailable: the configured cloud target does not support agent execution.", "Set DANACO_CODE_CLI_REMOTE_TARGET=ssh together with DANACO_CODE_CLI_REMOTE_SSH_HOST.");
  if (descriptor.kind === "ssh") return { settings, target: descriptor };
  throw new ToolError("unavailable", "Remote isolation is unavailable: no remote execution target is defined (DANACO_CODE_CLI_REMOTE_TARGET is local).", "Set DANACO_CODE_CLI_REMOTE_TARGET=ssh together with DANACO_CODE_CLI_REMOTE_SSH_HOST, or DANACO_CODE_CLI_REMOTE_TARGET=cloud, or use isolation stdio or worktree.");
}

/**
 * Wybiera ze środowiska procesu agenta zmienne produktu przekazywane na host zdalny. Zmienne
 * związane z lokalnym hostem, czyli konfiguracja celu wykonania oraz grupa TOOLS_AGENTS, pozostają
 * poza zestawem, ponieważ wskazują zasoby, które na hoście zdalnym nie istnieją.
 *
 * @param env Środowisko procesu agenta przygotowane na hoście lokalnym.
 * @returns Mapa zmiennych środowiskowych przekazywanych procesowi zdalnemu.
 */
function remoteEnvironment(env: Record<string, string>): Record<string, string> {
  const hostBound = new Set([...agentsVariableNames(), ...targetVariableNames()]);
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) if (key.startsWith(PRODUCT_PREFIX) && !hostBound.has(key)) out[key] = value;
  return out;
}

/**
 * Sesja zdalna agenta: transport wykonania dla celu zdalnego oraz jednokrotne
 * zapewnienie obecności Code CLI na hoście docelowym.
 */
class RemoteSession {
  readonly #settings: RemoteSettings;
  readonly #transport: ExecutionTransport;
  readonly #provision: ProvisionDeps;
  #binaryPath: string | undefined;

  /**
   * Tworzy sesję zdalną dla rozstrzygniętego celu.
   *
   * @param execution Cel zdalny rozstrzygnięty przez funkcję resolveRemoteExecution.
   * @param deps Zależności sesji; pominięcie powoduje użycie transportu hosta lokalnego i operacji
   *   prowisjonowania domyślnych.
   */
  constructor(execution: RemoteExecution, deps: RemoteDeps = {}) {
    this.#settings = execution.settings;
    this.#provision = deps.provision ?? {};
    this.#transport = transportFor(execution.target, {
      sshProgram: execution.settings.sshProgram,
      ...(deps.host !== undefined ? { host: deps.host } : {}),
    });
  }

  /** Czytelna etykieta celu zdalnego w postaci `użytkownik@host:port` bez danych uwierzytelniających. */
  get label(): string {
    return targetLabel(this.#settings.descriptor);
  }

  /** Katalog roboczy na hoście zdalnym albo wartość niezdefiniowana, gdy obowiązuje katalog domyślny celu. */
  get cwd(): string | undefined {
    const descriptor = this.#settings.descriptor;
    return descriptor.kind === "ssh" ? descriptor.remoteCwd : undefined;
  }

  /**
   * Zapewnia obecność Code CLI na hoście docelowym i zwraca ścieżkę programu na tym hoście. Procedura
   * prowisjonowania wykonuje się raz na sesję; kolejne wywołania zwracają zapamiętaną ścieżkę.
   *
   * @returns Ścieżka programu Code CLI na hoście docelowym.
   * @throws ProvisionError, gdy program jest nieobecny, a prowisjonowanie wyłączono albo zawiodło.
   * @throws TransportError, gdy połączenie z hostem docelowym nie może zostać nawiązane.
   */
  async engine(): Promise<string> {
    if (this.#binaryPath !== undefined) return this.#binaryPath;
    const result = await ensureEngine(this.#transport, this.#settings.provision, this.#provision);
    this.#binaryPath = result.binaryPath;
    return result.binaryPath;
  }

  /**
   * Uruchamia proces na hoście docelowym.
   *
   * @param request Żądanie uruchomienia procesu.
   * @returns Wynik wykonania procesu zdalnego.
   * @throws TransportError, gdy procesu nie można uruchomić.
   */
  spawn(request: SpawnRequest): Promise<SpawnOutcome> {
    return this.#transport.spawn(request);
  }

  /** Zwalnia zasoby transportu sesji. Operacja jest idempotentna. */
  close(): Promise<void> {
    return this.#transport.close();
  }
}

/**
 * Otwiera sesję zdalną dla środowiska procesu agenta.
 *
 * @param env Źródło zmiennych środowiskowych zawierające konfigurację celu DANACO_REMOTE_*.
 * @param deps Zależności sesji.
 * @returns Sesja zdalna związana z celem SSH.
 * @throws TargetConfigError, gdy konfiguracja celu jest niekompletna.
 * @throws TargetUnavailableError, gdy rozstrzygnięty cel nie jest celem SSH.
 */
function openRemoteSession(env: EnvSource, deps: RemoteDeps = {}): RemoteSession {
  const settings = resolveRemoteSettings(env);
  const descriptor = settings.descriptor;
  if (descriptor.kind !== "ssh")
    throw new TargetUnavailableError(descriptor.kind, "izolacja zdalna agenta wymaga celu SSH (DANACO_CODE_CLI_REMOTE_TARGET=ssh)");
  return new RemoteSession({ settings, target: descriptor }, deps);
}

export { RemoteSession, describeRemoteTarget, openRemoteSession, remoteEnvironment, resolveRemoteExecution, targetLabel };
export type { RemoteDeps, RemoteExecution };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
