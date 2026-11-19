// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wspólne elementy testów podsystemu vm: klient zastępczy `danaco-vm` w PATH, próbny katalog
// programów, środowisko podsystemu i kontekst narzędzia.

import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveConfig } from "../../../src/config/index.ts";
import type { EnvSource } from "../../../src/config/index.ts";
import { systemClock } from "../../../src/shared/index.ts";
import type { Clock } from "../../../src/shared/index.ts";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import type { PermissionDecision, PermissionRequest, ToolContext, ToolResult, ToolError } from "../../../src/tools/tool.ts";
import type { Result } from "../../../src/shared/index.ts";
import type { ViewModel } from "../../../src/view/index.ts";
import { buildVmTools, registerVm, vmRuntime } from "../../../src/tools/vm/index.ts";
import type { VmRuntime } from "../../../src/tools/vm/index.ts";

/** Skrypt klienta zastępczego; wypisuje argumenty i kończy kodem 3 dla `fail`. */
const FAKE_VM = `#!/bin/sh
echo "args: $*"
for last; do :; done
case "$*" in *ekran*) printf 'PNG' > "$last" ;; esac
case "$*" in *podglad*) echo "tunnel: http://127.0.0.1:6080/vnc.html." ;; esac
case "$*" in *fail*) echo "boom" >&2; exit 3 ;; esac
case "$*" in *slow*) exec sleep 5 ;; esac
case "$*" in *big*) i=0; while [ $i -lt 400 ]; do echo "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"; i=$((i+1)); done ;; esac
exit 0
`;

function makeRoot(): string {
  return mkdtempSync(join(tmpdir(), "danaco-vm-test-"));
}

function removeRoot(root: string): void {
  rmSync(root, { recursive: true, force: true });
}

function installFakeVm(root: string): void {
  mkdirSync(join(root, "bin"), { recursive: true });
  const path = join(root, "bin", "danaco-vm");
  writeFileSync(path, FAKE_VM, "utf8");
  chmodSync(path, 0o755);
}

function writeJson(path: string, data: unknown): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, JSON.stringify(data), "utf8");
}

function writeSkill(catalog: string, name: string, body = "Machine skill " + name + "."): string {
  const path = join(catalog, "skills", name, "SKILL.md");
  mkdirSync(join(catalog, "skills", name), { recursive: true });
  writeFileSync(path, "---\nname: " + name + "\n---\n" + body + "\n", "utf8");
  return path;
}

/** Środowisko prób: klient zastępczy na początku PATH, katalog próbny, bez zmiennych sesji. */
function baseEnvironment(root: string, extra: EnvSource = {}, withFakeVm = true): EnvSource {
  return {
    PATH: (withFakeVm ? join(root, "bin") + ":" : "") + "/usr/bin:/bin",
    TMPDIR: root,
    HOME: root,
    DANACO_TOOLS_VM_CATALOG_DIR: join(root, "catalog"),
    DANACO_TOOLS_VM_CATALOG_MODE: "local",
    ...extra,
  };
}

function makeRuntime(root: string, extra: EnvSource = {}, withFakeVm = true): VmRuntime {
  return vmRuntime(baseEnvironment(root, extra, withFakeVm));
}

/** Zegar, którego odliczanie kończy się natychmiast; do prób limitu czasu. */
const instantClock: Clock = {
  now: () => systemClock.now(),
  monotonicNow: () => systemClock.monotonicNow(),
  setTimeout(callback) {
    const timer = setTimeout(callback, 0);
    return () => clearTimeout(timer);
  },
};

interface Probe {
  emitted: ViewModel[];
  requests: PermissionRequest[];
}

/**
 * Kontekst narzędzia z zapisem emisji, bramką o stałej decyzji i jawnym środowiskiem prób
 * (domyślnie środowisko bazowe katalogu prób).
 */
function makeContext(root: string, probe: Probe, decision: PermissionDecision = { behavior: "allow" }, clock: Clock = systemClock, env: EnvSource = baseEnvironment(root)): ToolContext {
  return {
    config: resolveConfig({}),
    env,
    clock,
    signal: new AbortController().signal,
    cwd: root,
    session: { dir: root, id: "session" },
    emit: (view) => {
      probe.emitted.push(view);
    },
    permission: async (request) => {
      probe.requests.push(request);
      return decision;
    },
  };
}

const REGISTRY_ENVIRONMENTS = new WeakMap<ToolRegistry, EnvSource>();

/** Rejestr z narzędziami vm zbudowanymi dla środowiska; środowisko trafia do kontekstu wywołań. */
function makeRegistry(runtime: VmRuntime): ToolRegistry {
  const registry = new ToolRegistry();
  registerVm(registry, buildVmTools(runtime.env));
  REGISTRY_ENVIRONMENTS.set(registry, runtime.env);
  return registry;
}

/**
 * Wywołuje narzędzie z rejestru z kontekstem niosącym środowisko rejestru i zwraca wynik albo
 * błąd narzędzia.
 */
async function callTool(registry: ToolRegistry, name: string, input: Record<string, unknown>, ctx: ToolContext): Promise<Result<ToolResult, ToolError>> {
  return registry.call(name, input, { ...ctx, env: REGISTRY_ENVIRONMENTS.get(registry) ?? ctx.env });
}

function textOf(result: Result<ToolResult, ToolError>): string {
  if (!result.ok) throw new Error("tool failed: " + result.error.code + ": " + result.error.message);
  return result.value.text ?? "";
}

export { FAKE_VM, makeRoot, removeRoot, installFakeVm, writeJson, writeSkill, baseEnvironment, makeRuntime, instantClock, makeContext, makeRegistry, callTool, textOf };
export type { Probe };
