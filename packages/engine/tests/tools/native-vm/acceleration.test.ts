// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native-vm/acceleration.test.ts
// Responsibility:   Testy wyboru akceleracji maszyn puli lokalnej: mechanizm według systemu hosta, brak twardej blokady przy braku akceleracji sprzętowej oraz argumenty akceleracji dla qemu, kontenerów i emulatora.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { containerArguments, emulatorArguments, nativeKind, qemuValues, readAccelerationSettings, selectAcceleration, windowsArguments } from "@danaco-code-cli/engine/tools/native/vm/local/acceleration.ts";
import type { Acceleration } from "@danaco-code-cli/engine/tools/native/vm/local/acceleration.ts";
import { accelerationWarning, measureHost, requirementReasons } from "@danaco-code-cli/engine/tools/native/vm/local/host.ts";
import { readLocalSettings } from "@danaco-code-cli/engine/tools/native/vm/local/settings.ts";
import type { ContainerRuntime, StackRequirements } from "@danaco-code-cli/engine/tools/native/vm/local/stack.ts";

const input = { mode: "auto", deviceProblem: "", containerized: false } as const;
const runtime: ContainerRuntime = { kind: "docker", program: "docker", run: () => Promise.reject(new Error("nieużywane")) };

test("mechanizm akceleracji wynika z systemu hosta", () => {
  expect(nativeKind("linux")).toBe("kvm");
  expect(nativeKind("darwin")).toBe("hvf");
  expect(nativeKind("win32")).toBe("whpx");
  expect(nativeKind("freebsd")).toBe("tcg");
  expect(selectAcceleration({ ...input, platform: "linux" })).toEqual({ kind: "kvm", hardware: true, warning: "" });
  expect(selectAcceleration({ ...input, platform: "darwin" })).toEqual({ kind: "hvf", hardware: true, warning: "" });
  expect(selectAcceleration({ ...input, platform: "win32" })).toEqual({ kind: "whpx", hardware: true, warning: "" });
});

test("brak akceleracji sprzętowej daje ostrzeżenie i tcg zamiast blokady", () => {
  const missing = selectAcceleration({ ...input, platform: "linux", deviceProblem: "brak urządzenia /dev/kvm" });
  expect(missing.kind).toBe("tcg");
  expect(missing.hardware).toBe(false);
  expect(missing.warning).toContain("brak urządzenia /dev/kvm");
  const unknown = selectAcceleration({ ...input, platform: "freebsd" });
  expect(unknown.kind).toBe("tcg");
  expect(unknown.warning).toContain("freebsd");
});

test("kontener korzysta wyłącznie z kvm albo tcg, a wybór Operatora jest respektowany", () => {
  const darwinContainer = selectAcceleration({ ...input, platform: "darwin", containerized: true });
  expect(darwinContainer.kind).toBe("tcg");
  expect(darwinContainer.warning).toContain("hvf");
  expect(selectAcceleration({ ...input, platform: "linux", containerized: true }).kind).toBe("kvm");
  expect(selectAcceleration({ ...input, platform: "linux", mode: "tcg" })).toEqual({ kind: "tcg", hardware: false, warning: "" });
  expect(selectAcceleration({ ...input, platform: "linux", mode: "WHPX" }).kind).toBe("tcg");
  expect(selectAcceleration({ ...input, platform: "win32", mode: "whpx" }).kind).toBe("whpx");
  expect(selectAcceleration({ ...input, platform: "linux", mode: "nieznany" }).kind).toBe("kvm");
});

test("ustawienie DANACO_CODE_CLI_VM_LOCAL_ACCEL ma wartość domyślną auto", () => {
  expect(readAccelerationSettings({}).ACCEL).toBe("auto");
  expect(readAccelerationSettings({ DANACO_CODE_CLI_VM_LOCAL_ACCEL: "tcg" }).ACCEL).toBe("tcg");
});

test("argumenty akceleracji dla qemu, kontenerów, obrazu Windows i emulatora", () => {
  const kvm: Acceleration = { kind: "kvm", hardware: true, warning: "" };
  const tcg: Acceleration = { kind: "tcg", hardware: false, warning: "x" };
  const settings = readLocalSettings({});
  expect(qemuValues(kvm)).toEqual({ accel: "kvm", cpu: "host" });
  expect(qemuValues(tcg)).toEqual({ accel: "tcg", cpu: "max" });
  expect(containerArguments(runtime, settings, tcg)).toEqual([]);
  expect(containerArguments(runtime, settings, kvm)).toContain("--device");
  expect(windowsArguments(settings, kvm)).toEqual(["--device", settings.KVM_DEVICE]);
  expect(windowsArguments(settings, tcg)).toEqual(["-e", "KVM=N"]);
  expect(emulatorArguments(kvm)).toEqual([]);
  expect(emulatorArguments(tcg)).toEqual(["-accel", "off"]);
});

test("pomiar hosta bez akceleracji nie wyklucza hosta, a wymaganie sprzętowe daje tylko ostrzeżenie", () => {
  const settings = readLocalSettings({});
  const requirements: StackRequirements = { accelerated: true, cpus: 1, memoryMb: 1, diskGb: 0, programs: [] };
  const measure = measureHost({ PATH: "" }, settings, "/tmp", [], true, "freebsd");
  expect(measure.host.acceleration.kind).toBe("tcg");
  expect(requirementReasons(requirements, measure, "/tmp")).toEqual([]);
  expect(accelerationWarning(requirements, measure)).toContain("tcg");
  expect(accelerationWarning({ ...requirements, accelerated: false }, measure)).toBe("");
  expect(measureHost({ PATH: "" }, settings, "/tmp", [], true, "darwin").host.acceleration.kind).toBe("tcg");
  expect(measureHost({ PATH: "", DANACO_CODE_CLI_VM_LOCAL_ACCEL: "tcg" }, settings, "/tmp", [], true, "linux").host.acceleration.hardware).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
