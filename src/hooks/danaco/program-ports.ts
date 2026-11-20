// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Porty programów hooków z zależnościami zewnętrznymi dla potoku adaptera. Integrator dostarcza
// zasoby, a każdy port scala dane uruchomieniowe adaptera z zasobami i wywołuje hook z `gate/`.

import { ControlBase } from "./control-base.ts";
import {
  brevityAgentHook,
  complianceAgentHook,
  patternsDirectory,
  programsDirectory,
  programsHook,
  requestAgentHook,
  requiredReviewHook,
  requiredStudioHook,
  spawnClient,
} from "./gate/index.ts";
import type { ClientRunner, GateDeps, StopAgentDeps } from "./gate/index.ts";
import { stateDir } from "./work-mode/state.ts";
import { portedPrograms } from "./adapter.ts";
import type { DanacoHookRuntime, DanacoPort } from "./adapter.ts";
import { hookPrograms } from "./catalog.ts";
import type { HookRun } from "./hook-run.ts";

const PROGRAMS_PROGRAM = "dcc_programs_hook";
const REVIEW_PROGRAM = "dcc_review_mandatory_hook";
const STUDIO_PROGRAM = "dcc_studio_mandatory_hook";
const REQUEST_PROGRAM = "dcc_request_agent";
const COMPLIANCE_PROGRAM = "dcc_compliance_agent";
const BREVITY_PROGRAM = "dcc_brevity_agent";

/** Programy, dla których ten moduł wystawia porty. */
const PROGRAM_PORT_PROGRAMS: readonly string[] = [
  PROGRAMS_PROGRAM,
  REVIEW_PROGRAM,
  STUDIO_PROGRAM,
  REQUEST_PROGRAM,
  COMPLIANCE_PROGRAM,
  BREVITY_PROGRAM,
];

/**
 * Zasoby bram zasobów: katalog konfiguracji konta oraz opcjonalnie katalog programów, katalog
 * galerii, klient studia i generator nazw tymczasowych. Pominięte katalogi wylicza środowisko.
 */
interface GatePortResources {
  configurationDirectory: string;
  catalogDirectory?: string;
  patternsDirectory?: string;
  studioRunner?: ClientRunner;
  temporaryName?: () => string;
}

/** Zasoby agentów Stop: plik ról, konto procesu, katalog zapasowy stanu i losowość wariantów. */
interface StopPortResources {
  roleFile: string;
  processAccount: () => string | null;
  stateFallbackDirectory: string;
  random?: () => number;
}

/** Zasoby portów programów hooków: bramy zasobów i agenci Stop, każda grupa niezależnie. */
interface DanacoProgramPortResources {
  gate?: GatePortResources;
  stop?: StopPortResources;
}

function gateBase(runtime: DanacoHookRuntime, resources: GatePortResources): GateDeps {
  const home = runtime.env["HOME"] ?? "";
  return {
    messages: runtime.messages,
    env: runtime.env,
    configurationDirectory: resources.configurationDirectory,
    catalogDirectory:
      resources.catalogDirectory ??
      programsDirectory(runtime.env["DANACO_CATALOG"], runtime.env["XDG_CACHE_HOME"], home, runtime.env),
    ...(resources.temporaryName ? { temporaryName: resources.temporaryName } : {}),
  };
}

/** Porty bram zasobów: opisy programów, przegląd wzorców i studio projektowe. */
function gateProgramPorts(resources: GatePortResources): Map<string, DanacoPort> {
  return new Map<string, DanacoPort>([
    [PROGRAMS_PROGRAM, (event, entry, runtime) => programsHook(entry.argument ?? "", event, gateBase(runtime, resources))],
    [
      REVIEW_PROGRAM,
      (event, entry, runtime) =>
        requiredReviewHook(entry.argument ?? "", event, {
          ...gateBase(runtime, resources),
          patternsDirectory: resources.patternsDirectory ?? patternsDirectory(runtime.env["DANACO_PATTERNS"], runtime.env),
        }),
    ],
    [
      STUDIO_PROGRAM,
      (event, entry, runtime) =>
        requiredStudioHook(entry.argument ?? "", event, {
          ...gateBase(runtime, resources),
          account: () => runtime.account,
          temporaryDirectory: runtime.env["TMPDIR"],
          sessionDirectory: runtime.sessionDirectory,
          workingDirectory: runtime.workingDirectory,
          monotonic: () => runtime.clock.monotonicNow() / 1000,
          runner: resources.studioRunner ?? spawnClient,
          nodename: runtime.hostName,
          systemTemporaryDirectory: runtime.env["TMPDIR"] ?? "",
        }),
    ],
  ]);
}

function stopEventText(event: unknown): string {
  return typeof event === "string" ? event : JSON.stringify(event ?? {});
}

function stopDeps(runtime: DanacoHookRuntime, resources: StopPortResources): StopAgentDeps {
  return {
    env: runtime.env,
    messages: runtime.messages,
    control: new ControlBase({
      messages: runtime.messages,
      switchStateDirectory: stateDir(runtime.env, resources.stateFallbackDirectory),
      ...(resources.random ? { random: resources.random } : {}),
    }),
    roleFile: resources.roleFile,
    processAccount: resources.processAccount,
    stateFallbackDirectory: resources.stateFallbackDirectory,
  };
}

/** Porty agentów Stop: integralność tożsamości, zgodność z konfiguracją i zwięzłość odpowiedzi. */
function stopAgentPorts(resources: StopPortResources): Map<string, DanacoPort> {
  const port = (hook: (eventText: string, deps: StopAgentDeps) => HookRun): DanacoPort => {
    return (event, _entry, runtime) => hook(stopEventText(event), stopDeps(runtime, resources));
  };
  return new Map<string, DanacoPort>([
    [REQUEST_PROGRAM, port(requestAgentHook)],
    [COMPLIANCE_PROGRAM, port(complianceAgentHook)],
    [BREVITY_PROGRAM, port(brevityAgentHook)],
  ]);
}

/** Buduje porty programów hooków; grupa bram i grupa agentów Stop wchodzą niezależnie. */
function danacoProgramPorts(resources: DanacoProgramPortResources): ReadonlyMap<string, DanacoPort> {
  const ports = new Map<string, DanacoPort>();
  if (resources.gate) for (const [name, port] of gateProgramPorts(resources.gate)) ports.set(name, port);
  if (resources.stop) for (const [name, port] of stopAgentPorts(resources.stop)) ports.set(name, port);
  return ports;
}

/** Programy katalogu bez portu rdzenia adaptera i bez portu tego modułu. */
function remainingUnportedPrograms(): string[] {
  const covered = new Set<string>([...portedPrograms(), ...PROGRAM_PORT_PROGRAMS]);
  return hookPrograms().filter((program) => !covered.has(program));
}

export {
  PROGRAM_PORT_PROGRAMS,
  danacoProgramPorts,
  gateProgramPorts,
  stopAgentPorts,
  remainingUnportedPrograms,
};
export type { DanacoProgramPortResources, GatePortResources, StopPortResources };
