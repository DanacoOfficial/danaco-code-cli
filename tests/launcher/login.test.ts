// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { expect, test } from "bun:test";
import { runLogin } from "../../src/launcher/login.ts";
import type { LoginFlow, LoginRegistry } from "../../src/launcher/login.ts";
import type { AccountCredential, AccountDescriptor } from "../../src/gateway/local/accounts.ts";

function fakeFlow(overrides: Partial<LoginFlow> = {}): LoginFlow {
  return {
    begin: async () => ({ url: "https://login.example/authorize?x=1", expires_at: "2026-11-19T10:00:00.000Z" }),
    complete: async () => ({ name: "work", credential: { kind: "apiKey", apiKey: "secret" }, credentialsPath: "/accounts/work/credentials.json" }),
    ...overrides,
  };
}

function recordingRegistry(): LoginRegistry & { added: AccountDescriptor[]; switched: Array<[string, string]>; active: Map<string, string> } {
  const added: AccountDescriptor[] = [];
  const switched: Array<[string, string]> = [];
  const active = new Map<string, string>();
  return {
    added,
    switched,
    active,
    async add(descriptor: AccountDescriptor, _credential?: AccountCredential) {
      added.push(descriptor);
    },
    async switchTo(group: string, name: string) {
      switched.push([group, name]);
      active.set(group, name);
    },
    activeFor(group: string) {
      return active.get(group);
    },
  };
}

test("an invalid account name is rejected before any network call", async () => {
  const outcome = await runLogin({ env: {}, name: "..", io: { write() {}, async prompt() { return ""; } }, deps: { createFlow: () => fakeFlow(), createRegistry: async () => recordingRegistry() } });
  expect(outcome.ok).toBe(false);
  expect(outcome.message).toContain("invalid account name");
});

test("login is unavailable without an OAuth client id", async () => {
  const outcome = await runLogin({ env: {}, name: "work", io: { write() {}, async prompt() { return "code#state"; } }, deps: { createFlow: () => undefined, createRegistry: async () => recordingRegistry() } });
  expect(outcome.ok).toBe(false);
  expect(outcome.message).toBe("OAuth login requires DANACO_OAUTH_CLIENT_ID.");
});

test("an empty pasted code aborts the login", async () => {
  const outcome = await runLogin({ env: {}, name: "work", io: { write() {}, async prompt() { return "   "; } }, deps: { createFlow: () => fakeFlow(), createRegistry: async () => recordingRegistry() } });
  expect(outcome.ok).toBe(false);
  expect(outcome.message).toContain("Nie podano kodu");
});

test("a completed login prints the authorize url, registers the account and makes it active", async () => {
  const lines: string[] = [];
  const registry = recordingRegistry();
  const outcome = await runLogin({
    env: {},
    name: "work",
    io: { write: (text) => lines.push(text), async prompt() { return "code#state"; } },
    deps: { createFlow: () => fakeFlow(), createRegistry: async () => registry },
  });
  expect(outcome.ok).toBe(true);
  expect(lines.join("")).toContain("https://login.example/authorize?x=1");
  expect(registry.added).toEqual([{ name: "work", kind: "oauth", credentialsPath: "/accounts/work/credentials.json" }]);
  expect(registry.switched).toEqual([["default", "work"]]);
  expect(registry.activeFor("default")).toBe("work");
});

test("a failed code exchange is reported without throwing", async () => {
  const flow = fakeFlow({ complete: async () => { throw new Error("exchange rejected"); } });
  const outcome = await runLogin({ env: {}, name: "work", io: { write() {}, async prompt() { return "bad#state"; } }, deps: { createFlow: () => flow, createRegistry: async () => recordingRegistry() } });
  expect(outcome.ok).toBe(false);
  expect(outcome.message).toContain("exchange rejected");
});
