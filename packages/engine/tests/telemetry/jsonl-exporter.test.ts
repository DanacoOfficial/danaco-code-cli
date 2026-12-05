// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/telemetry/jsonl-exporter.test.ts
// Responsibility:   Testy eksportera JSONL: brak katalogu eksportu wyłącza zapis, a wskazany katalog kieruje rekordy do osobnych plików przez wstrzyknięte dopisywanie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { jsonlExporter } from "@danaco-code-cli/engine/telemetry/jsonl-exporter.ts";
import { resolveTelemetryConfig } from "@danaco-code-cli/engine/telemetry/keys.ts";
import { makeLogRecord } from "@danaco-code-cli/engine/telemetry/log.ts";

function appendSpy(): { calls: Array<[string, string]>; append: (path: string, line: string) => void } {
  const calls: Array<[string, string]> = [];
  return { calls, append: (path, line) => void calls.push([path, line]) };
}

test("empty export dir writes nothing", () => {
  const spy = appendSpy();
  const exporter = jsonlExporter(resolveTelemetryConfig({}), { append: spy.append });
  exporter.exportLogs([makeLogRecord({ severity: "info", body: "x" })]);
  expect(spy.calls).toHaveLength(0);
});

test("configured dir routes records to per-signal files", () => {
  const spy = appendSpy();
  const config = resolveTelemetryConfig({ DANACO_CODE_CLI_TELEMETRY_EXPORT_DIR: "/var/telemetry" });
  const exporter = jsonlExporter(config, { append: spy.append });
  exporter.exportLogs([makeLogRecord({ severity: "info", body: "hello", timeUnixMs: 1 })]);
  exporter.exportMetrics([{ kind: "sum", name: "c", labels: {}, value: 1, monotonic: true }]);
  expect(spy.calls[0]?.[0]).toBe("/var/telemetry/logs.jsonl");
  expect(spy.calls[0]?.[1].endsWith("\n")).toBe(true);
  expect(spy.calls[1]?.[0]).toBe("/var/telemetry/metrics.jsonl");
  expect(JSON.parse(spy.calls[0]?.[1] ?? "{}").body).toBe("hello");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
