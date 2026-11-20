// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { EnvSource, SpawnOutcome } from "../../core/index.ts";
import type { BackendCall, VmResult } from "../backend.ts";
import type { Pool } from "../names.ts";
import type { LocalSettings } from "./settings.ts";

interface StackRequirements {
  kvm: boolean;
  cpus: number;
  memoryMb: number;
  diskGb: number;
  programs: readonly string[];
}

interface HostResources {
  cpus: number;
  memoryMb: number;
  diskFreeGb: number;
  kvm: boolean;
  programs: Readonly<Record<string, string>>;
}

interface RuntimeOptions {
  stdin?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onLine?: (stream: "stdout" | "stderr", line: string) => void;
}

/** Procesy środowiska kontenerów uruchamia wyłącznie `context.spawn`. */
interface ContainerRuntime {
  readonly kind: string;
  readonly program: string;
  run(args: readonly string[], options?: RuntimeOptions): Promise<SpawnOutcome>;
}

/** Brak `signal` i `settings` uzupełniają `signalOf` i `settingsOf`. */
interface LocalContext {
  call: BackendCall;
  runtime: ContainerRuntime;
  host: HostResources;
  stateDir: string;
  signal?: AbortSignal;
  settings?: LocalSettings;
}

interface LocalStack {
  readonly environment: Pool;
  requirements(env: EnvSource): StackRequirements;
  execute(local: LocalContext): Promise<VmResult>;
}

export type { StackRequirements, HostResources, RuntimeOptions, ContainerRuntime, LocalContext, LocalStack };
