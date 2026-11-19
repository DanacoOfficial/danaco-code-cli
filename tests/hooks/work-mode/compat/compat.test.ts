// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Porównuje moduły work-mode z wynikami oryginału w Pythonie zapisanymi w plikach `expected-*.json`
// katalogu nagrań; każdy przypadek ma ten sam wynik, kod błędu i treść plików.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePythonJson } from "../../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyValue } from "../../../../src/hooks/danaco/work-mode/python-value.ts";
import { normalize, runCases, startGatewayServer } from "./runner.ts";
import type { Adapters, CaseResult } from "./runner.ts";

const MODULES = ["evidence", "reports", "supervisor", "debugger", "team"] as const;
const FIXTURES = join(import.meta.dir, "fixtures");
// Katalog roboczy jest krótki, bo część komunikatów oryginału jest obcinana do 300 znaków wraz ze ścieżkami.
const WORK_BASE = existsSync("/tmp") ? "/tmp" : tmpdir();

function readJson(name: string): PyValue[] {
  return parsePythonJson(readFileSync(join(FIXTURES, name), "utf-8")) as PyValue[];
}

for (const name of MODULES) {
  describe(`work-mode ${name} module`, () => {
    const cases = readJson(`cases-${name}.json`);
    const expected = readJson(`expected-${name}.json`);
    const root = realpathSync(mkdtempSync(join(WORK_BASE, `compat-${name}-`)));
    let actual: CaseResult[] = [];
    let stopServer = (): void => undefined;

    beforeAll(async () => {
      if (name === "reports") {
        const server = startGatewayServer(cases);
        process.env["FAKEGW_PORT"] = String(server.port);
        stopServer = server.stop;
      }
      const adapters = (await import(`./adapters/${name}.ts`)) as Adapters;
      actual = await runCases(adapters, cases, root);
    }, 900_000);

    afterAll(() => {
      stopServer();
      rmSync(root, { recursive: true, force: true });
    });

    cases.forEach((item, index) => {
      const record = item as Record<string, PyValue>;
      test(`the ${String(record["fn"])} function reproduces the output recorded from the original for case ${String(index)} (${String(record["id"] ?? "")}).`, () => {
        expect(normalize(actual[index] as PyValue, root)).toEqual(normalize(expected[index] as PyValue, root));
      });
    });

    test(`the ${name} module returns exactly one result for every recorded case.`, () => {
      expect(actual.length).toBe(cases.length);
      expect(expected.length).toBe(cases.length);
    });
  });
}
