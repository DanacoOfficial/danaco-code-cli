// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/host-capabilities.test.ts
// Responsibility:   Testy probe zdolności hosta: wstrzyknięta wyszukiwarka PATH, struktura raportu oraz funkcja sprawdzania pojedynczej zdolności.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { probeHostCapabilities, capabilityAvailable, DEFAULT_PROBES } from "@danaco-code-cli/engine/core/host-capabilities.ts";

function whichFrom(found: Record<string, string>): (binary: string) => string | null {
  return (binary) => found[binary] ?? null;
}

test("reports available capability with resolved path", () => {
  const report = probeHostCapabilities({
    probes: [{ capability: "ssh-client", binaries: ["ssh"] }],
    which: whichFrom({ ssh: "/usr/bin/ssh" }),
  });
  expect(report.capabilities).toEqual([{ capability: "ssh-client", available: true, path: "/usr/bin/ssh" }]);
});

test("reports missing capability without a path field", () => {
  const report = probeHostCapabilities({
    probes: [{ capability: "containers", binaries: ["docker", "podman"] }],
    which: whichFrom({}),
  });
  expect(report.capabilities[0]).toEqual({ capability: "containers", available: false });
});

test("picks the first candidate found in PATH", () => {
  const report = probeHostCapabilities({
    probes: [{ capability: "gpg", binaries: ["gpg", "gpg2"] }],
    which: whichFrom({ gpg2: "/usr/bin/gpg2" }),
  });
  expect(report.capabilities[0]).toEqual({ capability: "gpg", available: true, path: "/usr/bin/gpg2" });
});

test("capabilityAvailable reads the report", () => {
  const report = probeHostCapabilities({
    probes: [{ capability: "virtualization", binaries: ["qemu-system-x86_64"] }],
    which: whichFrom({ "qemu-system-x86_64": "/usr/bin/qemu-system-x86_64" }),
  });
  expect(capabilityAvailable(report, "virtualization")).toBe(true);
  expect(capabilityAvailable(report, "containers")).toBe(false);
});

test("default probes cover provisioning runtimes without side effects", () => {
  const names = DEFAULT_PROBES.map((probe) => probe.capability);
  expect(names).toContain("ssh-client");
  expect(names).toContain("package-manager");
  const report = probeHostCapabilities({ which: () => null });
  expect(report.capabilities.every((status) => status.available === false)).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
