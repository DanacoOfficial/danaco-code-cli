// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { statSync } from "node:fs";
import { userInfo } from "node:os";
import type { EnvSource, SpawnOutcome, ToolContext } from "../../core/index.ts";
import { argumentsOf, filled } from "./settings.ts";
import type { LocalSettings } from "./settings.ts";
import type { ContainerRuntime, RuntimeOptions } from "./stack.ts";

const KINDS = ["docker", "podman"] as const;
type RuntimeKind = (typeof KINDS)[number];

/** Błąd operacji stosu lokalnego opisany dla wywołującego; backend zamienia go na wynik z kodem błędu. */
class StackError extends Error {}

interface RuntimeChoice {
  available: boolean;
  kind: RuntimeKind | "";
  program: string;
  reasons: string[];
}

interface ProgramProbe {
  ok: boolean;
  reason: string;
}

interface ProbeEntry {
  at: number;
  settled: boolean;
  result: Promise<ProgramProbe>;
}

/** Wyniki prób `info` według ścieżki programu: udane obowiązują przez `RUNTIME_PROBE_TTL_S`, trwające są wspólne. */
const probes = new Map<string, ProbeEntry>();

function isKind(value: string): value is RuntimeKind {
  return (KINDS as readonly string[]).includes(value);
}

/** Kolejność prób: wskazany rodzaj albo `RUNTIME_ORDER` (inna wartość `RUNTIME` działa jak `auto`). */
function runtimeOrder(settings: LocalSettings): RuntimeKind[] {
  const chosen = settings.RUNTIME.trim().toLowerCase();
  if (isKind(chosen)) return [chosen];
  const order = argumentsOf(settings.RUNTIME_ORDER.toLowerCase()).filter(isKind);
  return order.length > 0 ? order : [...KINDS];
}

function tail(text: string, chars: number): string {
  const trimmed = text.trim();
  return trimmed.length <= chars ? trimmed : "…" + trimmed.slice(-chars);
}

/** Ostatnia część wyjścia procesu do komunikatu błędu: najpierw `stderr`, potem `stdout`. */
function outcomeText(outcome: SpawnOutcome, settings: LocalSettings): string {
  if (outcome.timedOut) return "przekroczony czas (" + Math.round(outcome.durationMs / 1000) + " s)";
  const text = tail(outcome.stderr, settings.ERROR_TAIL_CHARS) || tail(outcome.stdout, settings.ERROR_TAIL_CHARS);
  return text === "" ? "kod " + String(outcome.exitCode ?? outcome.signal) : text;
}

function succeeded(outcome: SpawnOutcome): boolean {
  return outcome.exitCode === 0 && !outcome.timedOut && !outcome.stopped;
}

function findProgram(env: EnvSource, name: string): string | null {
  return Bun.which(name, { PATH: env["PATH"] ?? "" });
}

async function runProbe(context: ToolContext, program: string, settings: LocalSettings): Promise<ProgramProbe> {
  try {
    const outcome = await context.spawn({ argv: [program, "info"], timeoutMs: settings.RUNTIME_PROBE_TIMEOUT_S * 1000, captureChars: settings.ERROR_TAIL_CHARS * 4 });
    return succeeded(outcome) ? { ok: true, reason: "" } : { ok: false, reason: outcomeText(outcome, settings) };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

function probeProgram(context: ToolContext, program: string, settings: LocalSettings): Promise<ProgramProbe> {
  const known = probes.get(program);
  if (known !== undefined && (!known.settled || context.clock.now() - known.at < settings.RUNTIME_PROBE_TTL_S * 1000)) return known.result;
  const entry: ProbeEntry = { at: context.clock.now(), settled: false, result: Promise.resolve({ ok: false, reason: "" }) };
  entry.result = runProbe(context, program, settings).then((result) => {
    entry.settled = true;
    if (!result.ok && probes.get(program) === entry) probes.delete(program);
    return result;
  });
  probes.set(program, entry);
  return entry.result;
}

/** Pierwsze działające środowisko kontenerów z kolejności prób; każde odrzucone daje własny powód. */
async function chooseRuntime(context: ToolContext, settings: LocalSettings): Promise<RuntimeChoice> {
  const reasons: string[] = [];
  for (const kind of runtimeOrder(settings)) {
    const program = findProgram(context.env, kind);
    if (program === null) {
      reasons.push("środowisko kontenerów " + kind + ": brak programu na PATH");
      continue;
    }
    const probe = await probeProgram(context, program, settings);
    if (probe.ok) return { available: true, kind, program, reasons: [] };
    reasons.push("środowisko kontenerów " + kind + " (" + program + " info): " + probe.reason);
  }
  return { available: false, kind: "", program: "", reasons };
}

/** Środowisko kontenerów jednego wywołania: procesy przez `context.spawn`, domyślny limit `COMMAND_TIMEOUT_S`. */
function createRuntime(context: ToolContext, choice: RuntimeChoice, settings: LocalSettings, signal: AbortSignal): ContainerRuntime {
  return {
    kind: choice.kind,
    program: choice.program,
    run(args: readonly string[], options: RuntimeOptions = {}): Promise<SpawnOutcome> {
      return context.spawn({
        argv: [choice.program, ...args],
        timeoutMs: options.timeoutMs ?? settings.COMMAND_TIMEOUT_S * 1000,
        signal: options.signal ?? signal,
        ...(options.stdin === undefined ? {} : { stdin: options.stdin }),
        ...(options.onLine === undefined ? {} : { onLine: options.onLine }),
      });
    },
  };
}

/** Uruchamia polecenie środowiska kontenerów; niepowodzenie jest błędem stosu z opisem `what`. */
async function runChecked(runtime: ContainerRuntime, settings: LocalSettings, what: string, args: readonly string[], options: RuntimeOptions = {}): Promise<SpawnOutcome> {
  const outcome = await runtime.run(args, options);
  if (!succeeded(outcome)) throw new StackError(what + ": " + outcomeText(outcome, settings));
  return outcome;
}

/** Wartości pól `{uid}`, `{gid}`, `{kvm_gid}` i `{host}` ustawień. */
function hostIds(settings: LocalSettings): Record<string, string | number> {
  const account = userInfo();
  const kvm = statSync(settings.KVM_DEVICE, { throwIfNoEntry: false });
  return { uid: account.uid, gid: account.gid, kvm_gid: kvm === undefined ? "" : kvm.gid };
}

/** Konto procesów kontenera, pod którym pliki w katalogach hosta należą do konta Code CLI. */
function hostIdentity(runtime: ContainerRuntime, settings: LocalSettings): string {
  return filled(runtime.kind === "podman" ? settings.PODMAN_HOST_ID : settings.DOCKER_HOST_ID, hostIds(settings));
}

/** Argumenty dostępu do urządzenia KVM: urządzenie i grupa według rodzaju środowiska kontenerów. */
function kvmArguments(runtime: ContainerRuntime, settings: LocalSettings): string[] {
  const ids = hostIds(settings);
  const group = ids["kvm_gid"] === "" ? [] : argumentsOf(runtime.kind === "podman" ? settings.PODMAN_KVM_ARGS : settings.DOCKER_KVM_ARGS, ids);
  return ["--device", settings.KVM_DEVICE, ...group];
}

export { KINDS, StackError, isKind, runtimeOrder, tail, outcomeText, succeeded, findProgram, probeProgram, chooseRuntime, createRuntime, runChecked, hostIds, hostIdentity, kvmArguments };
export type { RuntimeKind, RuntimeChoice, ProgramProbe };
