// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native-vm/provision.test.ts
// Responsibility:   Testy planu przygotowania hosta: wykrywanie braku środowiska kontenerów, akceleracji i katalogu wzorców, opis planu, wykonanie kroków wyłącznie za zgodą oraz wpięcie planu w ocenę zdolności puli lokalnej. Testy nie instalują oprogramowania: uruchamianie procesów i zgody są mockami.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { probeHostCapabilities } from "@danaco-code-cli/engine/core/host-capabilities.ts";
import type { HostCapabilitiesReport } from "@danaco-code-cli/engine/core/host-capabilities.ts";
import type { ToolContext } from "@danaco-code-cli/engine/tools/native/core/contract.ts";
import { createLocalBackend } from "@danaco-code-cli/engine/tools/native/vm/local/backend.ts";
import type { LocalStacks } from "@danaco-code-cli/engine/tools/native/vm/local/backend.ts";
import { applyProvision, describePlan, packageManager, planProvision } from "@danaco-code-cli/engine/tools/native/vm/local/provision.ts";
import type { ProvisionInput } from "@danaco-code-cli/engine/tools/native/vm/local/provision.ts";
import { POOLS } from "@danaco-code-cli/engine/tools/native/vm/names.ts";
import type { Pool } from "@danaco-code-cli/engine/tools/native/vm/names.ts";
import { readVmSettings } from "@danaco-code-cli/engine/tools/native/vm/settings.ts";

const hardware = { kind: "kvm", hardware: true, warning: "" } as const;
const software = { kind: "tcg", hardware: false, warning: "akceleracja kvm niedostępna (brak urządzenia)" } as const;

function report(present: Record<string, string>): HostCapabilitiesReport {
  const probes = ["containers", "package-manager", "virtualization"].map((capability) => ({ capability, binaries: [capability] }));
  return probeHostCapabilities({ probes, which: (binary) => present[binary] ?? null });
}

function input(overrides: Partial<ProvisionInput>): ProvisionInput {
  return { report: report({}), acceleration: hardware, platform: "linux", catalogPresent: true, catalogTransports: 0, ...overrides };
}

test("host gotowy nie wymaga żadnych kroków", () => {
  const plan = planProvision(input({ report: report({ containers: "/usr/bin/docker" }) }));
  expect(plan.steps).toEqual([]);
  expect(describePlan(plan)).toBe("");
});

test("brak środowiska kontenerów daje polecenie instalacji dla wykrytego menedżera pakietów", () => {
  const plan = planProvision(input({ report: report({ "package-manager": "/usr/bin/apt-get" }) }));
  expect(plan.steps).toHaveLength(1);
  expect(plan.steps[0]).toMatchObject({ id: "container-runtime", command: ["apt-get", "install", "-y", "docker.io"], privileged: true });
  const brew = planProvision(input({ report: report({ "package-manager": "/opt/homebrew/bin/brew" }) }));
  expect(brew.steps[0]).toMatchObject({ command: ["brew", "install", "podman"], privileged: false });
  expect(packageManager(report({ "package-manager": "/usr/bin/dnf" }))).toBe("dnf");
  expect(describePlan(plan)).toContain("apt-get install -y docker.io");
});

test("brak rozpoznanego menedżera pakietów daje krok ręczny bez polecenia", () => {
  const plan = planProvision(input({}));
  expect(plan.steps[0]).toMatchObject({ id: "container-runtime", command: null });
  expect(plan.steps[0]?.description).toContain("ręcznie");
});

test("brak akceleracji i katalogu wzorców są krokami planu, a stos bez akceleracji ich nie dodaje", () => {
  const plan = planProvision(input({ report: report({ containers: "/usr/bin/podman" }), acceleration: software, catalogPresent: false, catalogTransports: 1 }));
  expect(plan.steps.map((step) => step.id)).toEqual(["acceleration", "catalog"]);
  expect(plan.steps[0]?.description).toContain("firmware");
  expect(planProvision(input({ report: report({ containers: "/usr/bin/podman" }), acceleration: null, catalogPresent: false, catalogTransports: 0 })).steps).toEqual([]);
  expect(planProvision(input({ report: report({ containers: "/usr/bin/podman" }), acceleration: software, platform: "win32" })).steps[0]?.description).toContain("hypervisora");
});

function applyContext(behavior: "allow" | "deny", spawned: string[][], permissions: string[], exitCode = 0): ToolContext {
  return {
    call: { id: "t", tool: "VmLinuxInfo", command: null, role: null },
    permission: async (request: { target?: string }) => {
      permissions.push(request.target ?? "");
      return { behavior };
    },
    spawn: async (request: { argv: string[] }) => {
      spawned.push(request.argv);
      return { exitCode, timedOut: false };
    },
  } as unknown as ToolContext;
}

test("wykonanie planu uruchamia instalację dopiero po zgodzie, a katalog zasila funkcja synchronizacji", async () => {
  const plan = planProvision(input({ report: report({ "package-manager": "/usr/bin/apt-get" }), acceleration: software, catalogPresent: false, catalogTransports: 1 }));
  const spawned: string[][] = [];
  const permissions: string[] = [];
  let synced = 0;
  const outcomes = await applyProvision(applyContext("allow", spawned, permissions), plan, async () => void (synced += 1));
  expect(outcomes.map((item) => item.status)).toEqual(["done", "manual", "done"]);
  expect(spawned).toEqual([["apt-get", "install", "-y", "docker.io"]]);
  expect(permissions).toEqual(["apt-get install -y docker.io"]);
  expect(synced).toBe(1);
  const refusedSpawns: string[][] = [];
  const refused = await applyProvision(applyContext("deny", refusedSpawns, []), plan, async () => undefined);
  expect(refused[0]?.status).toBe("denied");
  expect(refusedSpawns).toEqual([]);
  const failed = await applyProvision(applyContext("allow", [], [], 1), plan, async () => undefined);
  expect(failed[0]?.status).toBe("failed");
});

test("ocena zdolności formy lokalnej opisuje plan przygotowania hosta bez środowiska kontenerów", async () => {
  const stacks = Object.fromEntries(POOLS.map((pool) => [pool, { environment: pool, requirements: () => ({ accelerated: true, cpus: 1, memoryMb: 1, diskGb: 0, programs: [] }), execute: () => Promise.reject(new Error("nieużywane")) }])) as unknown as LocalStacks;
  const env = { PATH: "", HOME: "/tmp/danaco-provision-test", DANACO_CODE_CLI_VM_LOCAL_CATALOG_DIR: "/tmp/danaco-provision-test/brak" };
  const context = { env, clock: { now: () => Date.now(), monotonicNow: () => 0 }, signal: new AbortController().signal, spawn: () => Promise.reject(new Error("nieużywane")) } as unknown as ToolContext;
  const capability = await createLocalBackend(stacks).capability("linux" as Pool, context, readVmSettings(env));
  expect(capability.available).toBe(false);
  expect(capability.reasons.join(" ")).toContain("brak programu na PATH");
  expect(capability.details["provision"]).toContain("container-runtime");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
