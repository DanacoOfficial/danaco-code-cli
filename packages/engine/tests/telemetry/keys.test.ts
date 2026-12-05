// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/telemetry/keys.test.ts
// Responsibility:   Testy konfiguracji telemetrii: domyślne wyłączenie, przełącznik głowy, walidacja enumów oraz parsowanie list eksporterów i atrybutów zasobu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { resolveTelemetryConfig } from "@danaco-code-cli/engine/telemetry/keys.ts";

test("defaults are disabled and neutral", () => {
  const config = resolveTelemetryConfig({});
  expect(config.enabled).toBe(false);
  expect(config.logLevel).toBe("warn");
  expect(config.logFormat).toBe("json");
  expect(config.exporters).toEqual([]);
  expect(config.serviceName).toBe("danaco-code");
  expect(config.maskSecrets).toBe(true);
});

test("ENABLED switch and head variable both turn telemetry on", () => {
  expect(resolveTelemetryConfig({ DANACO_CODE_CLI_TELEMETRY_ENABLED: "true" }).enabled).toBe(true);
  expect(resolveTelemetryConfig({ DANACO_CODE_CLI_TELEMETRY: "on" }).enabled).toBe(true);
  expect(resolveTelemetryConfig({ DANACO_CODE_CLI_TELEMETRY: "off", DANACO_CODE_CLI_TELEMETRY_ENABLED: "true" }).enabled).toBe(false);
});

test("invalid enum values fall back to defaults", () => {
  const config = resolveTelemetryConfig({ DANACO_CODE_CLI_TELEMETRY_LOG_LEVEL: "loud", DANACO_CODE_CLI_TELEMETRY_LOG_FORMAT: "yaml" });
  expect(config.logLevel).toBe("warn");
  expect(config.logFormat).toBe("json");
});

test("unknown exporters are dropped and known ones deduplicated", () => {
  const config = resolveTelemetryConfig({ DANACO_CODE_CLI_TELEMETRY_EXPORTERS: "jsonl, mystery, console, jsonl" });
  expect(config.exporters).toEqual(["jsonl", "console"]);
});

test("resource attributes parse key=value pairs and ignore malformed entries", () => {
  const config = resolveTelemetryConfig({ DANACO_CODE_CLI_TELEMETRY_RESOURCE_ATTRS: "region=eu, bad, =novalue, team=code" });
  expect(config.resourceAttrs).toEqual({ region: "eu", team: "code" });
});

test("sample ratio is clamped into the unit interval", () => {
  expect(resolveTelemetryConfig({ DANACO_CODE_CLI_TELEMETRY_SAMPLE_RATIO: "2" }).sampleRatio).toBe(1);
  expect(resolveTelemetryConfig({ DANACO_CODE_CLI_TELEMETRY_SAMPLE_RATIO: "-1" }).sampleRatio).toBe(0);
  expect(resolveTelemetryConfig({ DANACO_CODE_CLI_TELEMETRY_SAMPLE_RATIO: "x" }).sampleRatio).toBe(1);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
