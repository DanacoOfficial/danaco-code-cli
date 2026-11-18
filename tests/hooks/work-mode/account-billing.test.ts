// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
process.env["TZ"] = "UTC";
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import { render } from "../../../src/hooks/danaco/work-mode/account-billing.ts";
import { bindBilling } from "../../../src/hooks/danaco/work-mode/account-billing-bind.ts";
import { isOsError, osErrorName } from "../../../src/hooks/danaco/work-mode/python-io.ts";
import { deepCopy, parsePythonJson, pythonDumps } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict } from "../../../src/hooks/danaco/work-mode/python-value.ts";

interface Scenario {
  command: string;
  view: PyDict | null;
  error: string;
  transcript: string | null;
  has_dir: boolean;
  now: number;
  expected: string;
}

const fixture = parsePythonJson(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", "account-billing.json.gz"))).toString("utf8")) as unknown as { scenarios: Scenario[]; rates: string };
const messages = danacoMessages();
const clock = { now: () => 1763467200500, monotonicNow: () => 0, setTimeout: () => () => {} };

function walk(directory: string, root: string, files: Record<string, string>): void {
  for (const item of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, item.name);
    if (item.isDirectory()) walk(path, root, files);
    else if (item.name !== "t.jsonl" && item.name !== "cost-rates.json") files[path.slice(root.length + 1)] = readFileSync(path, "utf8");
  }
}

async function execute(scenario: Scenario): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), "wm-billing-"));
  try {
    const transcript = join(root, "t.jsonl");
    if (scenario.transcript !== null) writeFileSync(transcript, scenario.transcript);
    const session = join(root, "sess");
    mkdirSync(session);
    writeFileSync(join(root, "cost-rates.json"), fixture.rates);
    const env = {};
    const snapshot = scenario.view === null ? ([null, scenario.error] as [PyDict | null, string]) : ([deepCopy(scenario.view), ""] as [PyDict | null, string]);
    const goal = {
      notice: { messages, modernize: (text: string) => text } as never,
      sessionDir: () => (scenario.has_dir ? session : ""),
      clock,
      env,
      pid: 4242,
    };
    const deps = bindBilling({ messages, env, clock, pid: 4242, cost: { env, codeDirectory: root }, goal, accountsSnapshot: async () => snapshot, currentAccount: () => "tester" });
    const result: PyDict = {};
    try {
      result["ret"] = await render(scenario.command, "abcd1234efgh", scenario.transcript !== null ? transcript : join(root, "none.jsonl"), "", scenario.now, deps);
    } catch (failure) {
      result["error"] = isOsError(failure) ? osErrorName(failure) : (failure as Error).name;
    }
    const files: Record<string, string> = {};
    walk(root, root, files);
    result["files"] = files;
    return pythonDumps(result, true).replaceAll(root, "{ROOT}");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("account and billing views match the original with real reports, cost and gateway account modules", async () => {
  const bad: string[] = [];
  for (const [index, scenario] of fixture.scenarios.entries()) {
    const actual = await execute(scenario);
    if (actual !== scenario.expected) {
      let at = 0;
      while (actual[at] === scenario.expected[at]) at++;
      bad.push(`#${index} ${scenario.command} at ${at}\n  ${actual.slice(Math.max(0, at - 150), at + 150)}\n  ${scenario.expected.slice(Math.max(0, at - 150), at + 150)}`);
    }
  }
  expect(bad.slice(0, 4)).toEqual([]);
});
