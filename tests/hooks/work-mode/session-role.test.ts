// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { memberName } from "../../../src/config/index.ts";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import { SessionRole } from "../../../src/hooks/danaco/work-mode/session-role.ts";
import type { PyDict } from "../../../src/hooks/danaco/work-mode/python-value.ts";

type Outcome = { ok?: unknown; err?: string };
interface Combo {
  account: string;
  decision: { mode: string; marker: PyDict | null } | null;
  flags: string[];
  parent: boolean;
  unlocked_marker: boolean;
  origin: string | null;
  boom_password: boolean;
  boom_marker: boolean;
  boom_transcript: boolean;
  modules: string;
}

const fixture = JSON.parse(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", "session-role-original.json.gz"))).toString("utf8")) as {
  files: Record<string, string>;
  peer_prefix: string;
  events: (PyDict | null)[];
  combos: Combo[];
  role_envs: Record<string, string>[];
  config: Record<string, Outcome>;
  env: Record<string, [boolean, string[], string, boolean]>;
  fork_parent: Record<string, Outcome>;
  origin: Record<string, Outcome>;
  role_marker: Record<string, [string, Outcome]>;
};

const root = mkdtempSync(join(tmpdir(), "wm-role-"));
mkdirSync(join(root, "f"));
for (const [name, hex] of Object.entries(fixture.files)) writeFileSync(join(root, "f", name), Buffer.from(hex, "hex"));
const file = (name: string): string => join(root, "f", name);
const forkVariable = memberName("ROLE_MARKER", "FORK_AUTH_INHERIT");
const roleEnvs = fixture.role_envs.map((env) => Object.fromEntries(Object.entries(env).map(([key, value]) => [key === "@FORK@" ? forkVariable : key, value])));
const notice = { messages: danacoMessages(), modernize: (text: string) => text };

const plain: Combo = { account: "", decision: null, flags: [], parent: false, unlocked_marker: false, origin: null, boom_password: false, boom_marker: false, boom_transcript: false, modules: "all" };

function role(combo: Combo, env: Record<string, string>, configFile: string): SessionRole {
  const boom = (flag: boolean): void => {
    if (flag) throw new Error("boom");
  };
  const none = combo.modules === "no_password";
  return new SessionRole({
    notice,
    env,
    configFile,
    peerPrefix: fixture.peer_prefix,
    markers: none || combo.modules === "no_session_marker" ? null : { MODE_MARKER: "marker", decision: () => (boom(combo.boom_marker), combo.decision), unlockedByMarker: () => combo.unlocked_marker },
    password: none ? null : { unlockedFlag: (id) => (boom(combo.boom_password), combo.flags.includes(id)), unlockedByParent: () => (boom(combo.boom_password), combo.parent) },
    transcript: none || combo.modules === "no_transcript" ? null : { originByPromptId: () => (boom(combo.boom_transcript), combo.origin) },
    uidAccount: () => combo.account,
  });
}

function outcome(fn: () => unknown): Outcome {
  try {
    return { ok: fn() };
  } catch (failure) {
    return { err: (failure as Error).name };
  }
}

function prepare(event: PyDict | null): PyDict | null {
  if (event === null) return null;
  const copy = { ...event };
  if (typeof copy["transcript_path"] === "string") copy["transcript_path"] = file(copy["transcript_path"]);
  return copy;
}

function classify(text: string): string {
  if (text === "") return "none";
  const account = /session account `([^`]*)`/.exec(text)?.[1] ?? "";
  if (text.includes("role `user`")) return `user:${account}`;
  return (text.includes("Highest-level authentication") ? "developer+password:" : "developer:") + account;
}

afterAll(() => rmSync(root, { recursive: true, force: true }));

test("developer accounts come from the configuration file and fall back to the built-in list on any file problem", () => {
  for (const name of ["sr_ok.json", "sr_bad.json", "sr_empty.json", "sr_nonstr.json", "sr_emptystr.json", "sr_list.json", "sr_nokey.json", "missing.json"]) {
    const subject = role(plain, {}, file(name));
    expect({ name, accounts: outcome(() => [...subject.developerAccounts()]) }).toEqual({ name, accounts: fixture.config[`accounts|${name}`] as Outcome });
    expect({ name, roles: ["acct-dev", "other-dev", "someone", "", "danaco-official"].map((account) => subject.roleOf(account)) }).toEqual({ name, roles: fixture.config[`roles|${name}`] as never });
  }
});

test("the rules switch, origin kinds, unknown-origin choice and fork inheritance follow the account variables", () => {
  roleEnvs.forEach((env, index) => {
    const subject = role(plain, {}, file("sr_ok.json"));
    expect({ index, values: [subject.rulesEnabled(env), [...subject.originKinds(env)], subject.originUnknown(env), subject.forkAuthInherit(env)] }).toEqual({ index, values: fixture.env[String(index)] as never });
  });
});

test("the parent session of a forked transcript is found within the first four hundred rows", () => {
  for (const [key, expected] of Object.entries(fixture.fork_parent)) {
    const [name, id] = key.split("|") as [string, string];
    expect({ key, received: outcome(() => role(plain, {}, file("sr_ok.json")).forkParent(file(name), id)) }).toEqual({ key, received: expected });
  }
});

test("the origin of a message is taken from the event, the transcript or the content", () => {
  fixture.events.forEach((event, eventIndex) => {
    for (const envIndex of [0, 1, 4, 5, 7, 12, 17]) {
      for (const comboIndex of [0, 3]) {
        const prepared = prepare(event);
        if (prepared === null) continue;
        const subject = role(fixture.combos[comboIndex] as Combo, {}, file("sr_ok.json"));
        const key = `orig|${eventIndex}|${envIndex}|${comboIndex}`;
        expect({ key, received: outcome(() => subject.messageOrigin(prepared)) }).toEqual({ key, received: fixture.origin[key] as Outcome });
      }
    }
  });
});

test("the role marker is allowed according to the origin kinds, the unknown-origin choice and the rules switch", () => {
  fixture.events.forEach((event, eventIndex) => {
    for (const envIndex of [0, 1, 4, 5, 7, 12, 17]) {
      for (const comboIndex of [0, 3]) {
        const prepared = prepare(event);
        if (prepared === null) continue;
        const subject = role(fixture.combos[comboIndex] as Combo, {}, file("sr_ok.json"));
        const key = `allowed|${eventIndex}|${envIndex}|${comboIndex}`;
        expect({ key, received: outcome(() => subject.markerAllowed(prepared, roleEnvs[envIndex] as Record<string, string>)) }).toEqual({ key, received: fixture.origin[key] as Outcome });
      }
    }
  });
});

test("the role marker states the account role and the password authentication for every module availability and account", () => {
  fixture.combos.forEach((combo, comboIndex) => {
    for (const envIndex of [0, 1, 17]) {
      for (const eventIndex of [null, 2, 3, 9]) {
        const event = prepare(eventIndex === null ? null : (fixture.events[eventIndex] as PyDict));
        const subject = role(combo, roleEnvs[envIndex] as Record<string, string>, file("sr_ok.json"));
        const key = `${comboIndex}|${envIndex}|${eventIndex === null ? "None" : eventIndex}`;
        const marker = outcome(() => subject.roleMarker("cur-session-1", event));
        const received = [marker.err ? `err:${marker.err}` : classify(marker.ok as string), outcome(() => subject.passwordAuthenticated("cur-session-1", event))];
        expect({ key, received }).toEqual({ key, received: fixture.role_marker[key] as never });
      }
    }
  });
});

test("a user account receives the user role text and a developer account without authentication only the developer line", () => {
  const user = role({ ...plain, account: "someone" }, {}, file("sr_ok.json")).roleMarker("s", null);
  expect(user).toContain("role `user`");
  expect(user).toContain("session account `someone`");
  const developer = role({ ...plain, account: "acct-dev" }, {}, file("sr_ok.json")).roleMarker("s", null);
  expect(developer).toContain("role `danaco-official`");
  expect(developer).not.toContain("Highest-level authentication");
});

test("an unknown account name is shown as unknown in the user role text", () => {
  expect(role({ ...plain, account: "" }, {}, file("sr_ok.json")).roleMarker("s", null)).toContain("`nieznane`");
});
