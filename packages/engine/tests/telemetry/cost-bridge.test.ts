// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/telemetry/cost-bridge.test.ts
// Responsibility:   Testy warstwy kosztów: zapis przyrostów kosztu i tokenów, brak podwójnego liczenia przy powtórnym widoku oraz brak metryk przy wyłączeniu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { CostBridge } from "@danaco-code-cli/engine/telemetry/cost-bridge.ts";
import { Meter } from "@danaco-code-cli/engine/telemetry/metrics.ts";
import type { SumPoint } from "@danaco-code-cli/engine/telemetry/metrics.ts";
import type { CostView } from "@danaco-code-cli/engine/core/cost-ledger.ts";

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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
