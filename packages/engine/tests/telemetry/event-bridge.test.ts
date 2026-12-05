// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/telemetry/event-bridge.test.ts
// Responsibility:   Testy warstwy zdarzeń: mapowanie typu zdarzenia na wagę i treść, atrybuty koperty oraz brak emisji przy wyłączeniu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { EventBridge, eventToLogRecord, severityOfEvent } from "@danaco-code-cli/engine/telemetry/event-bridge.ts";
import type { EnvelopedEvent } from "@danaco-code-cli/engine/core/event.ts";
import type { LogRecord } from "@danaco-code-cli/engine/telemetry/log.ts";

function event(type: string): EnvelopedEvent {
  return { seq: 4, logicalTs: 1, wallTs: 100, sessionId: "sess", type, payload: null, actor: "model", requestId: "req-1" };
}

test("severity follows the event type", () => {
  expect(severityOfEvent("tool.failed")).toBe("error");
  expect(severityOfEvent("api.retry")).toBe("warn");
  expect(severityOfEvent("session.start")).toBe("info");
});

test("event maps to a log record with envelope attributes", () => {
  const record = eventToLogRecord(event("tool.failed"));
  expect(record.severity).toBe("error");
  expect(record.body).toBe("tool.failed");
  expect(record.timeUnixMs).toBe(100);
  expect(record.attributes["event.seq"]).toBe(4);
  expect(record.attributes["session.id"]).toBe("sess");
  expect(record.attributes["event.actor"]).toBe("model");
  expect(record.attributes["event.request_id"]).toBe("req-1");
});

test("disabled bridge emits nothing", () => {
  const records: LogRecord[] = [];
  const enabled = new EventBridge({ emit: (record) => void records.push(record), enabled: false });
  enabled.handleEvent(event("session.start"));
  expect(records).toHaveLength(0);
  const active = new EventBridge({ emit: (record) => void records.push(record), enabled: true });
  active.handleEvent(event("session.start"));
  expect(records).toHaveLength(1);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
