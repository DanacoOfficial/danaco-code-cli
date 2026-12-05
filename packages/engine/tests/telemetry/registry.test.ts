// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/telemetry/registry.test.ts
// Responsibility:   Testy rejestru zmiennych telemetrii: kompletność wpisów względem konfiguracji sektora, zgodność wartości domyślnych oraz walidacja wartości wyliczeniowych i liczbowych.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { REGISTRY_ENTRIES, resolveVariable } from "@danaco-code-cli/config/index.ts";
import { resolveTelemetryConfig } from "@danaco-code-cli/engine/telemetry/keys.ts";

const TELEMETRY_NAMES = [
  "DANACO_CODE_CLI_TELEMETRY",
  "DANACO_CODE_CLI_TELEMETRY_DISABLED",
  "DANACO_CODE_CLI_TELEMETRY_ENABLED",
  "DANACO_CODE_CLI_TELEMETRY_ENDPOINT",
  "DANACO_CODE_CLI_TELEMETRY_EXPORTERS",
  "DANACO_CODE_CLI_TELEMETRY_EXPORT_DIR",
  "DANACO_CODE_CLI_TELEMETRY_HEADERS",
  "DANACO_CODE_CLI_TELEMETRY_LOGS_ENABLED",
  "DANACO_CODE_CLI_TELEMETRY_LOG_FORMAT",
  "DANACO_CODE_CLI_TELEMETRY_LOG_LEVEL",
  "DANACO_CODE_CLI_TELEMETRY_MASK_SECRETS",
  "DANACO_CODE_CLI_TELEMETRY_MAX_QUEUE",
  "DANACO_CODE_CLI_TELEMETRY_METRICS_ENABLED",
  "DANACO_CODE_CLI_TELEMETRY_METRICS_FLUSH_MS",
  "DANACO_CODE_CLI_TELEMETRY_RESOURCE_ATTRS",
  "DANACO_CODE_CLI_TELEMETRY_SAMPLE_RATIO",
  "DANACO_CODE_CLI_TELEMETRY_SCHEMA_VERSION",
  "DANACO_CODE_CLI_TELEMETRY_SERVICE_NAME",
  "DANACO_CODE_CLI_TELEMETRY_SERVICE_VERSION",
  "DANACO_CODE_CLI_TELEMETRY_TIMEOUT_MS",
  "DANACO_CODE_CLI_TELEMETRY_TRACES_ENABLED",
];

test("the registry lists every telemetry variable exactly once under one tab", () => {
  const entries = REGISTRY_ENTRIES.filter((entry) => entry.name.startsWith("DANACO_CODE_CLI_TELEMETRY_") || entry.name === "DANACO_CODE_CLI_TELEMETRY");
  expect(entries.map((entry) => entry.name).sort()).toEqual([...TELEMETRY_NAMES].sort());
  expect(new Set(entries.map((entry) => entry.tab))).toEqual(new Set(["Code CLI / Telemetria"]));
});

test("registry defaults agree with the resolved telemetry configuration", () => {
  const config = resolveTelemetryConfig({});
  const defaults = (name: string) => REGISTRY_ENTRIES.find((entry) => entry.name === name)?.fallback;
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_ENABLED")).toBe(config.enabled);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_DISABLED")).toBe(config.disabled);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_LOG_LEVEL")).toBe(config.logLevel);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_LOG_FORMAT")).toBe(config.logFormat);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_EXPORTERS")).toEqual([...config.exporters]);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_EXPORT_DIR")).toBe(config.exportDir);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_ENDPOINT")).toBe(config.endpoint);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_TRACES_ENABLED")).toBe(config.tracesEnabled);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_METRICS_ENABLED")).toBe(config.metricsEnabled);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_LOGS_ENABLED")).toBe(config.logsEnabled);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_SAMPLE_RATIO")).toBe(config.sampleRatio);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_METRICS_FLUSH_MS")).toBe(config.metricsFlushMs);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_SERVICE_NAME")).toBe(config.serviceName);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_SERVICE_VERSION")).toBe(config.serviceVersion);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_MASK_SECRETS")).toBe(config.maskSecrets);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_MAX_QUEUE")).toBe(config.maxQueue);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_SCHEMA_VERSION")).toBe(config.schemaVersion);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_TIMEOUT_MS")).toBe(config.timeoutMs);
  expect(defaults("DANACO_CODE_CLI_TELEMETRY_HEADERS")).toBe("");
});

test("enumerated and bounded variables reject values outside their domain", () => {
  expect(resolveVariable("DANACO_CODE_CLI_TELEMETRY_LOG_LEVEL", { DANACO_CODE_CLI_TELEMETRY_LOG_LEVEL: "debug" })?.valid).toBe(true);
  expect(resolveVariable("DANACO_CODE_CLI_TELEMETRY_LOG_LEVEL", { DANACO_CODE_CLI_TELEMETRY_LOG_LEVEL: "loud" })?.valid).toBe(false);
  expect(resolveVariable("DANACO_CODE_CLI_TELEMETRY_LOG_FORMAT", { DANACO_CODE_CLI_TELEMETRY_LOG_FORMAT: "yaml" })?.valid).toBe(false);
  expect(resolveVariable("DANACO_CODE_CLI_TELEMETRY_SAMPLE_RATIO", { DANACO_CODE_CLI_TELEMETRY_SAMPLE_RATIO: "2" })?.valid).toBe(false);
  expect(resolveVariable("DANACO_CODE_CLI_TELEMETRY_SAMPLE_RATIO", { DANACO_CODE_CLI_TELEMETRY_SAMPLE_RATIO: "0.25" })?.value).toBe(0.25);
  expect(resolveVariable("DANACO_CODE_CLI_TELEMETRY_DISABLED", { DANACO_CODE_CLI_TELEMETRY_DISABLED: "yes" })?.value).toBe(true);
});

test("the header list is registered as sensitive and keeps no stored default", () => {
  const entry = REGISTRY_ENTRIES.find((candidate) => candidate.name === "DANACO_CODE_CLI_TELEMETRY_HEADERS");
  expect(entry?.sensitive).toBe(true);
  expect(entry?.fallback).toBe("");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
