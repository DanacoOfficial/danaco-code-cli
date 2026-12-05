// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/builtin-servers.test.ts
// Responsibility:   Testy rejestru serwerów wbudowanych: rozstrzyganie dostępności przez sondę zasobów (serwer gotowy albo niedostępny z powodem), odrzucanie duplikatów i nieznanych nazw oraz dobór wielu serwerów.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { browserServerDescriptor, chromeServerDescriptor, createBuiltinServerRegistry, defaultBuiltinServerRegistry } from "@danaco-code-cli/engine/programs/builtin-servers.ts";
import type { BuiltinServerDescriptor, ResourceProbe } from "@danaco-code-cli/engine/programs/builtin-servers.ts";

function probeOf(map: Record<string, string>): ResourceProbe {
  return {
    has: (resource) => resource in map,
    locate: (resource) => map[resource],
  };
}

const fullProbe = probeOf({ "browser-runtime": "/usr/bin/node", "browser-server-script": "/opt/browser-mcp.mjs", "chrome-proxy-url": "https://gate.example/chrome" });
const emptyProbe = probeOf({});

test("the default registry carries the browser and chrome builtin servers", () => {
  const registry = defaultBuiltinServerRegistry();
  expect(registry.names()).toEqual(["browser", "chrome"]);
  expect(registry.describe("browser")?.requires).toContain("browser-runtime");
  expect(registry.describe("missing")).toBeUndefined();
});

test("a browser server with its runtime and script resolves to a ready stdio spec", () => {
  const registry = defaultBuiltinServerRegistry();
  const resolution = registry.resolve("browser", fullProbe);
  expect(resolution.status).toBe("ready");
  expect(resolution.spec).toEqual({ kind: "stdio", command: "/usr/bin/node", args: ["/opt/browser-mcp.mjs"] });
  expect(resolution.summary).toContain("przeglądarki");
});

test("a browser server is unavailable with a clear reason when a required resource is missing", () => {
  const registry = defaultBuiltinServerRegistry();
  const noRuntime = registry.resolve("browser", probeOf({ "browser-server-script": "/opt/browser-mcp.mjs" }));
  expect(noRuntime.status).toBe("unavailable");
  expect(noRuntime.reason).toContain("środowiska");
  const noScript = registry.resolve("browser", probeOf({ "browser-runtime": "/usr/bin/node" }));
  expect(noScript.status).toBe("unavailable");
  expect(noScript.reason).toContain("skryptu");
});

test("a chrome server resolves to a proxy spec when its address is configured and is otherwise unavailable", () => {
  const registry = defaultBuiltinServerRegistry();
  const ready = registry.resolve("chrome", fullProbe);
  expect(ready.status).toBe("ready");
  expect(ready.spec).toEqual({ kind: "proxy", url: "https://gate.example/chrome" });
  const missing = registry.resolve("chrome", emptyProbe);
  expect(missing.status).toBe("unavailable");
  expect(missing.reason).toContain("proxy");
});

test("resolving or selecting an unregistered name reports an unknown status", () => {
  const registry = defaultBuiltinServerRegistry();
  const resolution = registry.resolve("nope", fullProbe);
  expect(resolution.status).toBe("unknown");
  expect(resolution.reason).toContain("nope");
});

test("select resolves each requested server once, in order, and marks unknown names", () => {
  const registry = defaultBuiltinServerRegistry();
  const resolutions = registry.select(["chrome", "browser", "chrome", "ghost"], fullProbe);
  expect(resolutions.map((entry) => entry.name)).toEqual(["chrome", "browser", "ghost"]);
  expect(resolutions.map((entry) => entry.status)).toEqual(["ready", "ready", "unknown"]);
});

test("the registry rejects an empty name and a duplicate registration", () => {
  const registry = createBuiltinServerRegistry();
  const empty: BuiltinServerDescriptor = { name: "  ", summary: "x", requires: [], availability: () => ({ available: false, reason: "n/a" }) };
  expect(registry.register(empty).ok).toBe(false);
  expect(registry.register(browserServerDescriptor()).ok).toBe(true);
  const duplicate = registry.register(browserServerDescriptor());
  expect(duplicate.ok).toBe(false);
  if (!duplicate.ok) expect(duplicate.error.code).toBe("config");
  expect(registry.names()).toEqual(["browser"]);
});

test("a custom descriptor can be registered and resolved through the mechanism", () => {
  const registry = createBuiltinServerRegistry();
  const descriptor: BuiltinServerDescriptor = {
    name: "docs",
    summary: "Serwer dokumentów jako proces potomny.",
    requires: ["docs-runtime"],
    availability: (probe) => {
      const runtime = probe.locate("docs-runtime");
      return runtime === undefined ? { available: false, reason: "brak środowiska dokumentów" } : { available: true, spec: { kind: "stdio", command: runtime } };
    },
  };
  expect(registry.register(descriptor).ok).toBe(true);
  expect(registry.resolve("docs", probeOf({ "docs-runtime": "/usr/bin/docs" })).spec).toEqual({ kind: "stdio", command: "/usr/bin/docs" });
  expect(registry.resolve("docs", emptyProbe).status).toBe("unavailable");
  expect(chromeServerDescriptor().name).toBe("chrome");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
