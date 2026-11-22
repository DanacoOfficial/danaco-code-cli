// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy sprawdzają rozpoznanie polecenia `/STOP` i treść dla modelu.

import { expect, test } from "bun:test";
import { STOP_EMPTY_TEXT, stopText } from "../../src/service/stop-command.ts";

test("the stop command is recognized regardless of case and plugin prefix", () => {
  expect(stopText("/STOP")).toBe(STOP_EMPTY_TEXT);
  expect(stopText("  /stop  look at the logs")).toBe("look at the logs");
  expect(stopText("/danaco-praca:Stop wait")).toBe("wait");
  expect(stopText("/stopped")).toBeUndefined();
  expect(stopText("please /stop")).toBeUndefined();
});

test("a stop command followed only by whitespace sends the waiting notice", () => {
  expect(stopText("/stop   ")).toBe(STOP_EMPTY_TEXT);
  expect(stopText("/STOP\n\n")).toBe(STOP_EMPTY_TEXT);
  expect(stopText("/stop\nline one\nline two")).toBe("line one\nline two");
});
