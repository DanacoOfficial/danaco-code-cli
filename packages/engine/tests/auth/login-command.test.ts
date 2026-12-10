// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/auth/login-command.test.ts
// Responsibility:   Testy poleceń login, logout, status i setup-token przeciw tymczasowej lokalnej usłudze zgodnej z umową interfejsu danaco-code: wypisanie kodu i adresu, otwarcie przeglądarki, zapis tokenów, odczyt stanu, wylogowanie oraz wydawanie, wykaz i unieważnianie długotrwałych tokenów.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { runLogin, runLogout, runStatus } from "@danaco-code-cli/engine/auth/login-command.ts";
import type { LoginCommandDeps } from "@danaco-code-cli/engine/auth/login-command.ts";
import { runSetupToken } from "@danaco-code-cli/engine/auth/setup-token-command.ts";
import { startDanacoCodeApi } from "../../../../tests/support/danaco-code-api.ts";
import type { DanacoCodeApi } from "../../../../tests/support/danaco-code-api.ts";
import { memoryTokenStore } from "../../../../tests/support/memory-store.ts";

let api: DanacoCodeApi | undefined;
afterEach(() => api?.stop());

interface Harness {
  deps: LoginCommandDeps;
  out: string[];
  err: string[];
  opened: string[];
  store: ReturnType<typeof memoryTokenStore>;
}

function harness(extra: Record<string, string> = {}, browser = true): Harness {
  const out: string[] = [];
  const err: string[] = [];
  const opened: string[] = [];
  const store = memoryTokenStore();
  const deps: LoginCommandDeps = {
    env: { DANACO_CODE_CLI_CODE_API_URL: api?.url ?? "", ...extra },
    out: (line) => void out.push(line),
    err: (line) => void err.push(line),
    store,
    sleep: async () => undefined,
    now: () => 1_000_000,
    openBrowser: async (url) => {
      opened.push(url);
      return true;
    },
    browserAvailable: () => browser,
  };
  return { deps, out, err, opened, store };
}

test("the login prints the code and the address, opens the browser and stores the tokens", async () => {
  api = startDanacoCodeApi({ pendingPolls: 1 });
  const run = harness();
  expect(await runLogin([], run.deps)).toBe(0);
  expect(run.out).toContain(`Otwórz adres: ${api.url}/activate`);
  expect(run.out).toContain("Wpisz kod: ABCD-EFGH");
  expect(run.opened).toEqual([`${api.url}/activate`]);
  expect(run.store.current().login).toMatchObject({ accessToken: "acc-1", refreshToken: "ref-1" });
  expect(run.out.join("\n")).toContain("Zalogowano jako uzytkownik@example.test (plan pro)");
  expect(run.out.join("\n")).not.toContain("acc-1");
});

test("the browser is not opened with --no-browser or when none is available", async () => {
  api = startDanacoCodeApi();
  const flagged = harness();
  expect(await runLogin(["--no-browser"], flagged.deps)).toBe(0);
  expect(flagged.opened).toEqual([]);
  const headless = harness({}, false);
  expect(await runLogin([], headless.deps)).toBe(0);
  expect(headless.opened).toEqual([]);
  expect(headless.out).toContain("Wpisz kod: ABCD-EFGH");
});

test("the login reports the pending state when the interface address is missing", async () => {
  const run = harness({ DANACO_CODE_CLI_CODE_API_URL: "" });
  run.deps.env = {};
  expect(await runLogin([], run.deps)).toBe(1);
  expect(run.err).toEqual(["brak adresu interfejsu danaco-code (do dokończenia)"]);
  expect(await runLogin(["--inne"], run.deps)).toBe(2);
});

test("help of login, logout and status prints the usage on standard output with code 0 and contacts nothing", async () => {
  const run = harness();
  run.deps.env = {};
  for (const command of [runLogin, runLogout, runStatus]) {
    for (const flag of ["--help", "-h"]) expect(await command([flag], run.deps)).toBe(0);
  }
  expect(run.err).toEqual([]);
  expect(run.out[0]?.startsWith("Użycie: danaco-code login")).toBe(true);
  expect(run.opened).toEqual([]);
});

test("a denied login ends with a failure and stores nothing", async () => {
  api = startDanacoCodeApi({ finalError: "access_denied" });
  const run = harness();
  expect(await runLogin([], run.deps)).toBe(1);
  expect(run.err.join("\n")).toContain("odrzucone");
  expect(run.store.current()).toEqual({});
});

test("the status shows the address, the source, the user and the plan without printing tokens", async () => {
  api = startDanacoCodeApi();
  const run = harness();
  expect(await runStatus([], run.deps)).toBe(1);
  expect(run.out.join("\n")).toContain("Nie zalogowano");
  await runLogin([], run.deps);
  run.out.length = 0;
  expect(await runStatus([], run.deps)).toBe(0);
  const text = run.out.join("\n");
  expect(text).toContain(`Adres interfejsu danaco-code: ${api.url}`);
  expect(text).toContain("logowanie użytkownika Danaco zapisane w magazynie poświadczeń");
  expect(text).toContain("Użytkownik: uzytkownik@example.test (plan pro)");
  expect(text).not.toContain("acc-1");
  expect(text).not.toContain("ref-1");
});

test("the status reports the pending address and an access key from the environment", async () => {
  const run = harness({ DANACO_CODE_CLI_ACCESS_KEY: "klucz-testowy" });
  run.deps.env = { DANACO_CODE_CLI_ACCESS_KEY: "klucz-testowy" };
  expect(await runStatus([], run.deps)).toBe(0);
  expect(run.out.join("\n")).toContain("brak adresu interfejsu danaco-code (do dokończenia)");
  expect(run.out.join("\n")).toContain("klucz dostępu ze zmiennej DANACO_CODE_CLI_ACCESS_KEY");
});

test("the logout revokes the login in the interface and removes the stored credentials", async () => {
  api = startDanacoCodeApi();
  const run = harness();
  await runLogin([], run.deps);
  expect(await runLogout([], run.deps)).toBe(0);
  expect(run.store.current()).toEqual({});
  expect(api.requests.some((request) => request.path === "/v1/auth/logout" && request.authorization === "Bearer acc-1")).toBe(true);
  run.out.length = 0;
  expect(await runLogout([], run.deps)).toBe(0);
  expect(run.out).toEqual(["Nie było zapisanych poświadczeń."]);
});

test("the setup token issues a long-lived token with the session token and explains its use", async () => {
  api = startDanacoCodeApi();
  const run = harness();
  await runLogin([], run.deps);
  run.out.length = 0;
  expect(await runSetupToken([], run.deps)).toBe(0);
  expect(run.out.join("\n")).toContain("ll-2");
  expect(run.out.join("\n")).toContain("DANACO_CODE_CLI_ACCESS_KEY");
  expect(run.out.join("\n")).toContain("danaco-code access-key set");
  expect(run.out.join("\n")).toContain("setup-token --revoke id-2");
  expect(api.requests.find((request) => request.method === "POST" && request.path === "/v1/auth/long-lived-tokens")?.authorization).toBe("Bearer acc-1");
});

test("the setup token without a stored login runs the device login first and does not store the session", async () => {
  api = startDanacoCodeApi();
  const run = harness();
  expect(await runSetupToken([], run.deps)).toBe(0);
  expect(run.out.join("\n")).toContain("Wpisz kod: ABCD-EFGH");
  expect(run.out.join("\n")).toContain("ll-2");
  expect(run.store.current()).toEqual({});
});

test("the setup token lists and revokes the issued tokens", async () => {
  api = startDanacoCodeApi();
  const run = harness();
  await runLogin([], run.deps);
  await runSetupToken([], run.deps);
  run.out.length = 0;
  expect(await runSetupToken(["--list"], run.deps)).toBe(0);
  expect(run.out.join("\n")).toContain("id-2  2026-11-21T10:00:00Z");
  expect(await runSetupToken(["--revoke", "id-2"], run.deps)).toBe(0);
  expect(api.longLived.size).toBe(0);
  expect(await runSetupToken(["--revoke", "id-2"], run.deps)).toBe(1);
  expect(run.err.join("\n")).toContain("nie znaleziono tokenu");
  expect(await runSetupToken(["--revoke"], run.deps)).toBe(2);
});

test("a long-lived token works as the bearer token of the interface", async () => {
  api = startDanacoCodeApi();
  const run = harness();
  await runLogin([], run.deps);
  await runSetupToken([], run.deps);
  const token = [...api.longLived.values()][0]?.token ?? "";
  const response = await fetch(`${api.url}/v1/models`, { headers: { Authorization: `Bearer ${token}` } });
  expect(response.status).toBe(200);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
