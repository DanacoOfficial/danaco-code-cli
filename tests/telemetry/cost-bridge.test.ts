// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy warstwy kosztów: zapis przyrostów kosztu i tokenów, brak podwójnego liczenia przy powtórnym
// widoku oraz brak metryk przy wyłączeniu.

import { expect, test } from "bun:test";
import { CostBridge } from "../../src/telemetry/cost-bridge.ts";
import { Meter } from "../../src/telemetry/metrics.ts";
import type { SumPoint } from "../../src/telemetry/metrics.ts";
import type { CostView } from "../../src/core/cost-ledger.ts";

function view(usd: number, input: number): CostView {
  return {
    totalUsd: usd,
    totals: { inputTokens: input, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, webSearchRequests: 0 },
  } as unknown as CostView;
}

function sumFor(meter: Meter, name: string): number {
  const point = meter.collect().find((candidate): candidate is SumPoint => candidate.kind === "sum" && candidate.name === name);
  return point?.value ?? 0;
}

test("records cumulative view as deltas without double counting", () => {
  const meter = new Meter();
  const bridge = new CostBridge(meter);
  bridge.record(view(1, 100));
  bridge.record(view(1, 100));
  bridge.record(view(3, 250));
  expect(sumFor(meter, "cost.usage")).toBe(3);
  expect(sumFor(meter, "token.usage.input")).toBe(250);
});

test("disabled bridge records no metrics", () => {
  const meter = new Meter();
  const bridge = new CostBridge(meter, { enabled: false });
  bridge.record(view(5, 500));
  expect(meter.size).toBe(0);
});
