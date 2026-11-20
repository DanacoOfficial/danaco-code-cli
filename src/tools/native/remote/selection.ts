// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: remote/selection (program remote, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł prowadzi wybór celu wykonania narzędzi sesji. Przechowuje zarejestrowane cele SSH
//   (także z hostami pośrednimi tworzącymi kaskadę), wskazuje cel bieżący, buduje i zwalnia ich transporty oraz
//   utrwala rejestr w katalogu sesji. Cel początkowy wynika ze zmiennych konfiguracji DANACO_REMOTE_*.
// Zależności: warstwa transportu wykonania (fabryka transportu), deskryptory celów z konfiguracji, składanie
//   kaskady z rdzenia narzędzi oraz moduły `node:fs` i `node:path`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { EnvSource } from "../../../config/env.ts";
import { resolveRemoteSettings } from "../../../config/targets.ts";
import type { SshTargetDescriptor, TargetDescriptor } from "../../../config/targets.ts";
import { transportFor } from "../../../transport/index.ts";
import type { TransportDeps } from "../../../transport/index.ts";
import type { ExecutionTransport } from "../../../transport/transport.ts";
import { ToolError, cascadeTransport, describeTransport } from "../core/index.ts";

/** Nazwa celu lokalnego oraz nazwa celu odczytanego ze zmiennych konfiguracji. */
const LOCAL_NAME = "local";
const ENV_NAME = "env";
const NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;

/**
 * Dane rejestracji celu SSH podane przez użytkownika. Wszystkie pola poza `host` są opcjonalne i dostają wartości
 * domyślne takie jak w konfiguracji DANACO_REMOTE_*. Pole `via` wymienia nazwy zarejestrowanych celów, przez które
 * prowadzi kaskada, w kolejności od najbliższego hosta pośredniego.
 */
interface TargetSpec {
  host: string;
  port?: number;
  user?: string;
  keyFile?: string;
  knownHosts?: string;
  authMethod?: "key" | "agent";
  hostKeyCheck?: "accept-new" | "yes" | "no";
  remoteCwd?: string;
  connectTimeoutS?: number;
  via?: readonly string[];
}

/** Zarejestrowany cel: nazwa, deskryptor SSH i nazwy celów pośrednich kaskady. */
interface RegisteredTarget {
  name: string;
  descriptor: SshTargetDescriptor;
  via: string[];
}

/** Opis celu bieżącego dla uprawnień i wykazów: rodzaj, host i katalog roboczy celu, o ile jest znany. */
interface TargetInfo {
  name: string;
  kind: "local" | "ssh" | "cloud";
  host: string;
  /** Katalog roboczy narzędzi na celu z konfiguracji albo `~` (katalog domowy); pusty dla celu lokalnego. */
  cwd: string;
  via: string[];
}

/** Zależności wyboru celu: źródło konfiguracji, plik rejestru oraz fabryka transportu (podmiana w testach). */
interface SelectionOptions {
  env: EnvSource;
  /** Plik JSON z rejestrem celów; pominięcie wyłącza utrwalanie. */
  file?: string;
  transport?: (descriptor: TargetDescriptor, deps: TransportDeps) => ExecutionTransport;
  deps?: TransportDeps;
}

interface Stored {
  active: string;
  targets: Array<{ name: string; descriptor: SshTargetDescriptor; via: string[] }>;
}

/** Adres hosta celu w postaci `konto@host:port` albo opis środowiska chmury; pusty dla celu lokalnego. */
function hostOf(descriptor: TargetDescriptor): string {
  if (descriptor.kind === "ssh") return (descriptor.user === undefined ? "" : descriptor.user + "@") + descriptor.host + ":" + String(descriptor.port);
  if (descriptor.kind === "cloud") return descriptor.environment + (descriptor.environmentId === undefined ? "" : ":" + descriptor.environmentId);
  return "";
}

function describe(spec: TargetSpec): SshTargetDescriptor {
  if (typeof spec.host !== "string" || spec.host.trim() === "") throw new ToolError("invalid_argument", "Cel SSH wymaga pola host.");
  const port = spec.port ?? 22;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ToolError("invalid_argument", "Port SSH musi być liczbą całkowitą z zakresu 1–65535.");
  return {
    kind: "ssh",
    host: spec.host.trim(),
    port,
    user: spec.user,
    keyFile: spec.keyFile,
    knownHosts: spec.knownHosts,
    authMethod: spec.authMethod ?? "key",
    hostKeyCheck: spec.hostKeyCheck ?? "accept-new",
    remoteCwd: spec.remoteCwd,
    connectTimeoutS: spec.connectTimeoutS ?? 15,
    aliveIntervalS: 30,
  };
}

/**
 * Wybór celu wykonania sesji. Cel bieżący udostępnia `current`, które wykonawca odczytuje przy każdym wywołaniu,
 * więc przełączenie obejmuje kolejne wywołania bez przebudowy sesji.
 */
class TargetSelection {
  readonly #options: SelectionOptions;
  readonly #targets = new Map<string, RegisteredTarget>();
  readonly #transports = new Map<string, ExecutionTransport>();
  readonly #listeners = new Set<(info: TargetInfo) => void>();
  readonly #sshProgram: string;
  #active = LOCAL_NAME;

  constructor(options: SelectionOptions) {
    this.#options = options;
    const settings = resolveRemoteSettings(options.env);
    this.#sshProgram = settings.sshProgram;
    this.#load();
    if (settings.descriptor.kind === "ssh" && !this.#targets.has(ENV_NAME)) this.#targets.set(ENV_NAME, { name: ENV_NAME, descriptor: settings.descriptor, via: [] });
    if (settings.descriptor.kind === "cloud") this.#cloud = settings.descriptor;
    if (settings.descriptor.kind !== "local" && this.#active === LOCAL_NAME) this.#active = settings.descriptor.kind === "ssh" ? ENV_NAME : CLOUD_NAME;
  }

  #cloud: TargetDescriptor | undefined;

  /** Transport celu bieżącego; budowany przy pierwszym użyciu i zwalniany przy zmianie rejestracji celu. */
  current(): ExecutionTransport {
    return this.#transport(this.#active);
  }

  /** Opis celu bieżącego. */
  info(): TargetInfo {
    return this.#info(this.#active);
  }

  /** Nazwy i opisy wszystkich dostępnych celów; cel lokalny jest zawsze pierwszy. */
  list(): Array<TargetInfo & { active: boolean }> {
    const names = [LOCAL_NAME, ...(this.#cloud === undefined ? [] : [CLOUD_NAME]), ...[...this.#targets.keys()].sort()];
    return names.map((name) => ({ ...this.#info(name), active: name === this.#active }));
  }

  /** Rejestruje albo zastępuje cel SSH; zmiana celu bieżącego obejmuje kolejne wywołania. */
  register(name: string, spec: TargetSpec): TargetInfo {
    this.#requireName(name);
    const via = [...(spec.via ?? [])];
    for (const hop of via) if (hop === name || !this.#targets.has(hop)) throw new ToolError("invalid_argument", "Cel pośredni " + hop + " nie jest zarejestrowany albo wskazuje ten sam cel.");
    this.#targets.set(name, { name, descriptor: describe(spec), via });
    this.#release(name);
    this.#save();
    this.#notify();
    return this.#info(name);
  }

  /** Usuwa zarejestrowany cel; cel używany jako pośredni albo bieżący nie może zostać usunięty. */
  remove(name: string): void {
    if (!this.#targets.has(name)) throw new ToolError("not_found", "Cel " + name + " nie jest zarejestrowany.");
    if (name === this.#active) throw new ToolError("in_use", "Cel " + name + " jest bieżącym celem sesji.", "Najpierw wybierz inny cel.");
    const user = [...this.#targets.values()].find((target) => target.via.includes(name));
    if (user !== undefined) throw new ToolError("in_use", "Cel " + name + " jest hostem pośrednim celu " + user.name + ".");
    this.#targets.delete(name);
    this.#release(name);
    this.#save();
  }

  /** Wybiera cel bieżący po nazwie; `local` wraca do hosta lokalnego. */
  select(name: string): TargetInfo {
    if (name !== LOCAL_NAME && !(name === CLOUD_NAME && this.#cloud !== undefined) && !this.#targets.has(name)) throw new ToolError("not_found", "Cel " + name + " nie jest zarejestrowany.", "Wykaz celów zwraca polecenie list.");
    this.#active = name;
    this.#save();
    this.#notify();
    return this.#info(name);
  }

  /** Transport wskazanego celu (bez zmiany celu bieżącego), na przykład do próby połączenia. */
  transportOf(name: string): ExecutionTransport {
    if (name !== LOCAL_NAME && !(name === CLOUD_NAME && this.#cloud !== undefined) && !this.#targets.has(name)) throw new ToolError("not_found", "Cel " + name + " nie jest zarejestrowany.");
    return this.#transport(name);
  }

  /** Rejestruje odbiorcę zmian celu bieżącego i zarejestrowanych celów; zwraca funkcję wyrejestrowania. */
  onChange(listener: (info: TargetInfo) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** Zwalnia transporty wszystkich celów. */
  async close(): Promise<void> {
    const open = [...this.#transports.values()];
    this.#transports.clear();
    await Promise.all(open.map((transport) => transport.close().catch(() => undefined)));
  }

  #requireName(name: string): void {
    if (!NAME_PATTERN.test(name) || name === LOCAL_NAME || name === CLOUD_NAME) throw new ToolError("invalid_argument", "Nazwa celu: litera, potem litery, cyfry, myślnik lub podkreślenie (do 32 znaków); nazwy local i cloud są zastrzeżone.");
  }

  #info(name: string): TargetInfo {
    if (name === LOCAL_NAME) return { name, kind: "local", host: "", cwd: "", via: [] };
    if (name === CLOUD_NAME && this.#cloud !== undefined) return { name, kind: "cloud", host: hostOf(this.#cloud), cwd: "~", via: [] };
    const target = this.#targets.get(name);
    if (target === undefined) return { name: LOCAL_NAME, kind: "local", host: "", cwd: "", via: [] };
    return { name, kind: "ssh", host: hostOf(target.descriptor), cwd: target.descriptor.remoteCwd ?? "~", via: target.via };
  }

  #build(name: string): ExecutionTransport {
    const make = this.#options.transport ?? transportFor;
    const deps: TransportDeps = { ...this.#options.deps, env: this.#options.env, sshProgram: this.#sshProgram };
    if (name === LOCAL_NAME) return make({ kind: "local" }, deps);
    if (name === CLOUD_NAME && this.#cloud !== undefined) return make(this.#cloud, deps);
    const target = this.#targets.get(name) as RegisteredTarget;
    if (target.via.length === 0) return make(target.descriptor, deps);
    const hops = [...target.via.map((hop) => (this.#targets.get(hop) as RegisteredTarget).descriptor), target.descriptor];
    return cascadeTransport(hops, { sshProgram: this.#sshProgram });
  }

  #transport(name: string): ExecutionTransport {
    let transport = this.#transports.get(name);
    if (transport === undefined) {
      transport = this.#build(name);
      this.#transports.set(name, transport);
    }
    return transport;
  }

  /** Zwalnia transport celu i transporty celów, które prowadzą przez niego kaskadą. */
  #release(name: string): void {
    const stale = [name, ...[...this.#targets.values()].filter((target) => target.via.includes(name)).map((target) => target.name)];
    for (const item of stale) {
      const transport = this.#transports.get(item);
      this.#transports.delete(item);
      void transport?.close().catch(() => undefined);
    }
  }

  #notify(): void {
    const info = this.info();
    for (const listener of this.#listeners) listener(info);
  }

  #load(): void {
    const file = this.#options.file;
    if (file === undefined) return;
    try {
      const stored = JSON.parse(readFileSync(file, "utf8")) as Partial<Stored>;
      for (const item of stored.targets ?? []) if (NAME_PATTERN.test(item.name) && item.descriptor?.kind === "ssh") this.#targets.set(item.name, { name: item.name, descriptor: item.descriptor, via: [...(item.via ?? [])] });
      if (typeof stored.active === "string" && (stored.active === LOCAL_NAME || this.#targets.has(stored.active))) this.#active = stored.active;
    } catch {
      return;
    }
  }

  #save(): void {
    const file = this.#options.file;
    if (file === undefined) return;
    const stored: Stored = { active: this.#active === CLOUD_NAME ? LOCAL_NAME : this.#active, targets: [...this.#targets.values()].filter((target) => target.name !== ENV_NAME) };
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(stored, null, 2) + "\n", { mode: 0o600 });
    } catch {
      return;
    }
  }
}

const CLOUD_NAME = "cloud";

export { CLOUD_NAME, ENV_NAME, LOCAL_NAME, TargetSelection, describeTransport, hostOf };
export type { RegisteredTarget, SelectionOptions, TargetInfo, TargetSpec };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
