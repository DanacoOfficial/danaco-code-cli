// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/auth/device-login.test.ts
// Responsibility:   Testy klienta logowania urządzenia przeciw tymczasowej lokalnej usłudze zgodnej z umową interfejsu: rozpoczęcie logowania, odpytywanie z oczekiwaniem i spowolnieniem, wygaśnięcie, odmowa, odnowienie, wylogowanie i odczyt danych użytkownika.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { fetchUserProfile, pollDeviceToken, refreshLogin, revokeLogin, startDeviceLogin } from "@danaco-code-cli/engine/auth/device-login.ts";
import { startDanacoCodeApi } from "../../../../tests/support/danaco-code-api.ts";
import type { DanacoCodeApi } from "../../../../tests/support/danaco-code-api.ts";

let api: DanacoCodeApi | undefined;
afterEach(() => api?.stop());

function env(): Record<string, string> {
  return { DANACO_CODE_CLI_CODE_API_URL: api?.url ?? "" };
}

test("the device login returns the code, the address and the polling interval from the contract", async () => {
  api = startDanacoCodeApi();
  const authorization = await startDeviceLogin(env());
  expect(authorization).toMatchObject({ deviceCode: "dev-123", userCode: "ABCD-EFGH", interval: 1, expiresIn: 600 });
  expect(authorization.verificationUri).toBe(`${api.url}/activate`);
  expect(api.requests[0]).toMatchObject({ method: "POST", path: "/v1/auth/device" });
});

test("polling waits through authorization_pending and returns the tokens with the user", async () => {
  api = startDanacoCodeApi({ pendingPolls: 2, expiresIn: 120 });
  const authorization = await startDeviceLogin(env());
  const waits: number[] = [];
  const login = await pollDeviceToken(env(), authorization, { now: () => 1_000_000, sleep: async (milliseconds) => void waits.push(milliseconds) });
  expect(waits).toEqual([1000, 1000, 1000]);
  expect(login).toMatchObject({ accessToken: "acc-1", refreshToken: "ref-1", expiresAt: 1_000_000 + 120_000 });
  expect(login.user?.email).toBe("uzytkownik@example.test");
  expect(api.requests.filter((request) => request.path === "/v1/auth/token").every((request) => request.body["device_code"] === "dev-123")).toBe(true);
});

test("slow_down lengthens the polling interval", async () => {
  api = startDanacoCodeApi({ slowDownPolls: 1, pendingPolls: 1 });
  const authorization = await startDeviceLogin(env());
  const waits: number[] = [];
  await pollDeviceToken(env(), authorization, { now: () => 0, sleep: async (milliseconds) => void waits.push(milliseconds) });
  expect(waits).toEqual([1000, 6000, 6000]);
});

test("an expired or denied login ends with a clear error", async () => {
  api = startDanacoCodeApi({ finalError: "expired_token" });
  const expired = await startDeviceLogin(env());
  await expect(pollDeviceToken(env(), expired, { now: () => 0, sleep: async () => undefined })).rejects.toThrow("kod logowania wygasł");
  api.stop();
  api = startDanacoCodeApi({ finalError: "access_denied" });
  const denied = await startDeviceLogin(env());
  await expect(pollDeviceToken(env(), denied, { now: () => 0, sleep: async () => undefined })).rejects.toThrow("odrzucone");
});

test("polling stops when the code lifetime passes", async () => {
  api = startDanacoCodeApi({ pendingPolls: 100 });
  const authorization = await startDeviceLogin(env());
  let clock = 0;
  await expect(pollDeviceToken(env(), authorization, { now: () => clock, sleep: async (milliseconds) => void (clock += milliseconds * 100) })).rejects.toThrow("kod logowania wygasł");
});

test("the refresh returns new tokens and reports a rejected refresh token", async () => {
  api = startDanacoCodeApi();
  const login = await pollDeviceToken(env(), await startDeviceLogin(env()), { now: () => 0, sleep: async () => undefined });
  const outcome = await refreshLogin(env(), login, fetch, () => 5_000);
  expect(outcome.kind).toBe("refreshed");
  if (outcome.kind === "refreshed") expect(outcome.login).toMatchObject({ accessToken: "acc-2", refreshToken: "ref-2", expiresAt: 5_000 + 3_600_000 });
  expect((await refreshLogin(env(), { ...login, refreshToken: "obcy" }, fetch)).kind).toBe("rejected");
});

test("the logout and the user profile use the bearer token", async () => {
  api = startDanacoCodeApi();
  const login = await pollDeviceToken(env(), await startDeviceLogin(env()), { now: () => 0, sleep: async () => undefined });
  expect((await fetchUserProfile(env(), login.accessToken))?.plan).toBe("pro");
  expect(await fetchUserProfile(env(), "zly")).toBeNull();
  expect(await revokeLogin(env(), login.accessToken, login.refreshToken)).toBe(true);
  expect(await revokeLogin(env(), "zly", undefined)).toBe(false);
  expect(api.requests.find((request) => request.path === "/v1/auth/logout")?.authorization).toBe(`Bearer ${login.accessToken}`);
});

test("an unreachable interface is reported without a stack of the network layer", async () => {
  await expect(startDeviceLogin({ DANACO_CODE_CLI_CODE_API_URL: "http://127.0.0.1:1" })).rejects.toThrow("nieosiągalny");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
