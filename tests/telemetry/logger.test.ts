// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy loggera strukturalnego: próg wagi, maskowanie sekretnych atrybutów oraz dołączanie
// identyfikatorów trace z kontekstu.

import { expect, test } from "bun:test";
import { StructuredLogger } from "../../src/telemetry/logger.ts";
import type { LogRecord } from "../../src/telemetry/log.ts";

function sink(): { records: LogRecord[]; emit: (record: LogRecord) => void } {
  const records: LogRecord[] = [];
  return { records, emit: (record) => void records.push(record) };
}

test("records below the threshold are dropped", () => {
  const out = sink();
  const logger = new StructuredLogger({ level: "warn", emit: out.emit });
  logger.info("skip");
  logger.error("keep");
  expect(out.records.map((record) => record.severity)).toEqual(["error"]);
});

test("secret attribute values are masked", () => {
  const out = sink();
  const logger = new StructuredLogger({ level: "debug", emit: out.emit });
  logger.log("info", "auth", { api_key: "secret-value", route: "/x" });
  expect(out.records[0]?.attributes["api_key"]).toBe("***");
  expect(out.records[0]?.attributes["route"]).toBe("/x");
});

test("trace link from context is attached", () => {
  const out = sink();
  const logger = new StructuredLogger({ level: "debug", emit: out.emit, traceContext: () => ({ traceId: "t", spanId: "s" }) });
  logger.info("hi");
  expect(out.records[0]?.traceId).toBe("t");
  expect(out.records[0]?.spanId).toBe("s");
});

test("off level emits nothing", () => {
  const out = sink();
  const logger = new StructuredLogger({ level: "off", emit: out.emit });
  logger.error("nope");
  expect(out.records).toHaveLength(0);
});
