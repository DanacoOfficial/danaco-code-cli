// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: izolacja zdalna agentów w tle.
// Odpowiedzialność: moduł wiąże izolację "remote" narzędzia Agent z warstwą wykonania. Rozstrzyga,
// czy skonfigurowany jest cel zdalny dostępny przez protokół SSH albo przez chmurę Danaco, buduje
// jedyny transport wykonania (ExecutionTransport) dla tego celu, zapewnia obecność Code CLI na hoście
// docelowym przez prowisjonowanie oraz przygotowuje środowisko procesu agenta uruchamianego zdalnie.
// Moduł nie degraduje izolacji: brak celu, wyłączenie funkcji albo cel nieobsługiwany kończą się
// jawnym błędem.
// Zależności: moduł korzysta z typu błędu narzędzia, z konfiguracji celu wykonania (config/targets),
// z fabryki transportu i prowisjonowania warstwy wykonania (transport) oraz z nazw zmiennych grupy
// TOOLS_AGENTS modułu konfiguracji agentów.

import { TargetConfigError, resolveRemoteSettings, targetVariableNames } from "../../config/targets.ts";
import type { CloudTargetDescriptor, RemoteSettings, SshTargetDescriptor, TargetDescriptor } from "../../config/targets.ts";
import type { EnvSource } from "../../config/index.ts";
import { TargetUnavailableError, ensureEngine, transportFor } from "../../transport/index.ts";
import type { CloudFetch, ExecutionTransport, ProvisionDeps, SpawnOutcome, SpawnRequest } from "../../transport/index.ts";
import { ToolError } from "../tool.ts";
import { agentsVariableNames } from "./config.ts";

/** Prefiks nazw zmiennych środowiskowych produktu przekazywanych procesowi agenta uruchamianemu zdalnie. */
const PRODUCT_PREFIX = "DANACO_";

/**
 * Cel zdalny rozstrzygnięty dla izolacji "remote": pełna konfiguracja celu oraz deskryptor celu SSH
 * albo chmury Danaco.
 *
 * Pole `settings` zawiera konfigurację celu wraz z programem klienta SSH i konfiguracją
 * prowisjonowania. Pole `target` zawiera deskryptor celu SSH albo celu w chmurze Danaco.
 */
interface RemoteExecution {
  settings: RemoteSettings;
  target: SshTargetDescriptor | CloudTargetDescriptor;
}

/**
 * Buduje czytelną etykietę celu wykonania do prezentacji w stanie agenta. Etykieta nie zawiera ścieżki
 * klucza ani innych danych uwierzytelniających.
 *
 * @param descriptor Deskryptor celu wykonania.
 * @returns Etykieta w postaci `użytkownik@host:port` dla celu SSH, `cloud:środowisko[/identyfikator]`
 *   dla celu w chmurze Danaco albo napis `local`.
 */
function targetLabel(descriptor: TargetDescriptor): string {
  if (descriptor.kind === "ssh") return (descriptor.user !== undefined ? descriptor.user + "@" : "") + descriptor.host + ":" + String(descriptor.port);
  if (descriptor.kind === "cloud") return "cloud:" + descriptor.environment + (descriptor.environmentId !== undefined ? "/" + descriptor.environmentId : "");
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
 * hosta lokalnego. Pole `provision` zawiera zależności procedury prowisjonowania. Pole `cloudFetch`
 * dostarcza funkcję żądań HTTP transportu chmury Danaco; pominięcie powoduje użycie funkcji globalnej.
 */
interface RemoteDeps {
  host?: ExecutionTransport;
  provision?: ProvisionDeps;
  cloudFetch?: CloudFetch;
}

/**
 * Rozstrzyga cel zdalny dla izolacji "remote" na podstawie zmiennych DANACO_REMOTE_* oraz flagi
 * DANACO_AGENT_REMOTE_ENABLE.
 *
 * @param env Źródło zmiennych środowiskowych sesji.
 * @param enabled Wartość zmiennej DANACO_AGENT_REMOTE_ENABLE.
 * @returns Konfiguracja celu wraz z deskryptorem celu SSH albo chmury Danaco.
 * @throws ToolError z kodem `unavailable`, gdy izolacja zdalna jest wyłączona, gdy cel zdalny nie jest
 *   zdefiniowany albo gdy konfiguracja celu jest niekompletna.
 */
function resolveRemoteExecution(env: EnvSource, enabled: boolean): RemoteExecution {
  if (!enabled)
    throw new ToolError("unavailable", "Remote isolation is unavailable: no remote execution resource is configured (DANACO_AGENT_REMOTE_ENABLE=false).", "Use isolation stdio or worktree, or enable a remote resource.");
  let settings: RemoteSettings;
  try {
    settings = resolveRemoteSettings(env);
  } catch (failure) {
    if (failure instanceof TargetConfigError)
      throw new ToolError("unavailable", "Remote isolation is unavailable: the remote target configuration is incomplete (" + failure.message + ").", "Set DANACO_REMOTE_TARGET=ssh together with DANACO_REMOTE_SSH_HOST, or DANACO_REMOTE_TARGET=cloud.");
    throw failure;
  }
  const descriptor = settings.descriptor;
  if (descriptor.kind === "ssh" || descriptor.kind === "cloud") return { settings, target: descriptor };
  throw new ToolError("unavailable", "Remote isolation is unavailable: no remote execution target is defined (DANACO_REMOTE_TARGET is local).", "Set DANACO_REMOTE_TARGET=ssh together with DANACO_REMOTE_SSH_HOST, or DANACO_REMOTE_TARGET=cloud, or use isolation stdio or worktree.");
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
 * Sesja zdalna agenta: transport wykonania dla celu SSH albo chmury Danaco oraz jednokrotne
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
   * @param env Źródło zmiennych środowiskowych, z którego transport chmury odczytuje adres bramy i
   *   uwierzytelnienie; pominięcie powoduje użycie środowiska procesu.
   */
  constructor(execution: RemoteExecution, deps: RemoteDeps = {}, env?: EnvSource) {
    this.#settings = execution.settings;
    this.#provision = deps.provision ?? {};
    this.#transport = transportFor(execution.target, {
      sshProgram: execution.settings.sshProgram,
      ...(deps.host !== undefined ? { host: deps.host } : {}),
      ...(env !== undefined ? { env } : {}),
      ...(deps.cloudFetch !== undefined ? { cloudFetch: deps.cloudFetch } : {}),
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
 * @returns Sesja zdalna związana z celem SSH albo chmury Danaco.
 * @throws TargetConfigError, gdy konfiguracja celu jest niekompletna.
 * @throws TargetUnavailableError, gdy rozstrzygnięty cel jest celem lokalnym.
 */
function openRemoteSession(env: EnvSource, deps: RemoteDeps = {}): RemoteSession {
  const settings = resolveRemoteSettings(env);
  const descriptor = settings.descriptor;
  if (descriptor.kind === "local")
    throw new TargetUnavailableError(descriptor.kind, "izolacja zdalna agenta wymaga celu SSH albo chmury (DANACO_REMOTE_TARGET=ssh albo cloud)");
  return new RemoteSession({ settings, target: descriptor }, deps, env);
}

export { RemoteSession, describeRemoteTarget, openRemoteSession, remoteEnvironment, resolveRemoteExecution, targetLabel };
export type { RemoteDeps, RemoteExecution };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
