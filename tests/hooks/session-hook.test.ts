// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { appendFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { danacoMessages } from "../../src/hooks/danaco/messages-source.ts";
import { localStamp } from "../../src/hooks/danaco/session/session-hook/context.ts";
import { sessionHook } from "../../src/hooks/danaco/session/session-hook/hook.ts";
import { validateTopic } from "../../src/hooks/danaco/session/session-hook/title.ts";
import { HookState } from "../../src/hooks/danaco/state.ts";
import { pythonJson, pythonJsonPretty } from "../../src/shared/python-json.ts";
import { EXPECTED_STEPS, EXPECTED_TREE, SCENARIO } from "./session-hook-cases.ts";

type Step = Record<string, any>;

let workspace = "";

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), "danaco-session-hook-"));
});

afterAll(() => {
  rmSync(workspace, { recursive: true, force: true });
});

/**
 * Odtwarza scenariusz oryginału w katalogu tymczasowym i zwraca wyjścia kroków oraz drzewo
 * plików.
 */
function replay(run: string) {
  const env = { DANACO_SESSIONS_ROOT: run + "/legacy/sessions", DANACO_SESSIONS_USERS: run + "/users", DANACO_SESSIONS_SERVER_ROOT: run + "/server" };
  const homes: Record<string, string> = { "danaco-official": run + "/home/danaco-official" };
  let current = "danaco-official";
  const calls: string[][] = [];
  const system = {
    account: () => current,
    homeOf: (name: string) => homes[name],
    uid: () => (typeof process.getuid === "function" ? process.getuid() : -1),
    run: (argv: readonly string[]) => void calls.push([...argv]),
    marker: () => ({ zakres: "danaco-agent-test.scope", miejsce: "danaco-code/profil" }),
  };
  const clock = { now: () => Date.UTC(2026, 10, 18, 20, 0, 0), monotonicNow: () => 0, setTimeout: () => () => undefined };
  const messages = danacoMessages();
  const state = new HookState(run + "/hookstate");
  const subst = (value: unknown): unknown =>
    typeof value === "string"
      ? value.split("RUN").join(run)
      : value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, subst(item)]))
        : value;
  const sessionDirectory = (sid: string): string => {
    const walk = (directory: string): string[] =>
      readdirSync(directory, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? [join(directory, entry.name), ...walk(join(directory, entry.name))] : []));
    return walk(run + "/home/danaco-official/sessions").find((path) => path.endsWith("-" + sid.slice(0, 8))) ?? "";
  };
  const resolve = (path: string): string => {
    const full = path.split("RUN").join(run);
    if (!full.startsWith("@")) return full;
    const [sid = "", ...rest] = full.slice(1).split("/");
    return sessionDirectory(sid) + "/" + rest.join("/");
  };
  const quote = (text: string): string => (text === "" ? "''" : /[^\w@%+=:,./-]/.test(text) ? "'" + text.replace(/'/g, "'\"'\"'") + "'" : text);
  const steps: { stdout: string; calls: string[][] }[] = [];
  for (const step of SCENARIO as Step[]) {
    if (step["setup"]) {
      for (const directory of step["setup"].mkdir) mkdirSync(resolve(directory), { recursive: true });
      continue;
    }
    if (step["write"]) {
      const path = resolve(step["write"].path);
      mkdirSync(dirname(path), { recursive: true });
      if ("append" in step["write"]) appendFileSync(path, subst(step["write"].append) as string);
      else writeFileSync(path, subst(step["write"].text) as string);
      continue;
    }
    if (step["patch"]) {
      const path = resolve("@" + step["patch"].sid + "/session.json");
      writeFileSync(path, pythonJsonPretty({ ...JSON.parse(readFileSync(path, "utf8")), ...step["patch"].set }));
      continue;
    }
    current = step["account"] ?? "danaco-official";
    calls.length = 0;
    const flags = (subst(step["env"] ?? {}) ?? {}) as Record<string, unknown>;
    const result = sessionHook(step["arg"] ?? step["event"], subst(step["data"]), {
      messages,
      env,
      clock,
      nodeName: "danaco-nexus",
      system,
      state,
      cwd: "/",
      home: run + "/home/danaco-official",
      configurationDirectory: run + "/cfg",
      parentPid: 4242,
      clientPid: step["client"] ?? 0,
      forkFlagParent: "",
      timeZone: "UTC",
      ...(flags["subagent"] ? { subagent: true } : {}),
      ...(flags["parentSession"] ? { parentSession: flags["parentSession"] as string } : {}),
      ...(flags["projectHome"] ? { projectHome: flags["projectHome"] as string } : {}),
      ...(flags["startupTitle"] ? { startupTitle: flags["startupTitle"] as string } : {}),
      ...(flags["skip"] ? { skip: true } : {}),
    });
    if (result.variables) {
      const lines = Object.entries(result.variables).map(([name, value]) => (value === null ? `unset ${name}` : `export ${name}=${quote(value)}`));
      if (lines.length > 0) appendFileSync(run + "/env.txt", lines.join("\n") + "\n");
    }
    const normalize = (text: string): string => text.split(run).join("RUN");
    steps.push({ stdout: result.output ? normalize(pythonJson(result.output)) + "\n" : "", calls: calls.map((argv) => argv.map(normalize)) });
  }
  const tree: Record<string, { text?: string; nlink?: number }> = {};
  const walk = (directory: string): void => {
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      const status = lstatSync(path);
      const entry: { text?: string; nlink?: number } = {};
      if (status.isFile()) {
        entry.text = readFileSync(path, "utf8").split(run).join("RUN");
        entry.nlink = status.nlink;
      }
      tree[relative(run, path)] = entry;
      if (status.isDirectory()) walk(path);
    }
  };
  walk(run);
  return { steps, tree };
}

test("every event of the reference scenario gives the same output and system calls as the server hook", () => {
  const result = replay(join(workspace, "events"));
  expect(result.steps).toHaveLength(EXPECTED_STEPS.length);
  result.steps.forEach((step, index) => expect({ index, ...step }).toEqual({ index, ...EXPECTED_STEPS[index]! }));
});

test("the session directories, session.json, README and the environment file match the server hook byte for byte", () => {
  const result = replay(join(workspace, "files"));
  expect(Object.keys(result.tree).sort()).toEqual(Object.keys(EXPECTED_TREE).sort());
  for (const [path, entry] of Object.entries(EXPECTED_TREE)) expect({ path, ...result.tree[path] }).toEqual({ path, ...entry });
});

test("validateTopic accepts a short noun phrase and rejects sentences, quotes, identifiers and long topics", () => {
  expect(validateTopic("  Port   hooka ")).toEqual(["Port hooka", null]);
  expect(validateTopic("Zrób to.")).toEqual(["Zrób to.", "session_hook.title_error_sentence"]);
  expect(validateTopic("dysk Z:")).toEqual(["dysk Z:", null]);
  expect(validateTopic("„cytat”")).toEqual(["„cytat”", "session_hook.title_error_quotes"]);
  expect(validateTopic("12345")).toEqual(["12345", "session_hook.title_error_identifier"]);
  expect(validateTopic("aaaaaaaa")).toEqual(["aaaaaaaa", "session_hook.title_error_identifier"]);
  expect(validateTopic("jeden dwa trzy cztery")).toEqual(["jeden dwa trzy cztery", "session_hook.title_error_length"]);
  expect(validateTopic("zakres", true)).toEqual(["zakres", null]);
  expect(validateTopic("")).toEqual(["", "session_hook.title_error_empty"]);
  expect(validateTopic("a\u0007b")[1]).toBe("session_hook.title_error_control");
});

test("localStamp writes the local time with the zone abbreviation like strftime in Python", () => {
  expect(localStamp(1779130800000, "UTC")).toBe("2026-05-18 19:00:00 UTC");
  expect(localStamp(1779130800000, "Europe/Warsaw")).toBe("2026-05-18 21:00:00 CEST");
});

test("the loop hooks pass the session title to the interface and keep the session variables for tools", async () => {
  const run = join(workspace, "engine");
  mkdirSync(run + "/home/danaco-official/sessions", { recursive: true });
  const { createEngineHooks } = await import("../../src/hooks/engine-hooks.ts");
  const hooks = createEngineHooks({
    env: { DANACO_SESSIONS_ROOT: run + "/legacy", DANACO_SESSIONS_USERS: run + "/users", DANACO_SESSIONS_SERVER_ROOT: run + "/server", DANACO_HOOKS_STATE: run + "/state" },
    cwd: run,
    clock: { now: () => Date.UTC(2026, 10, 18, 20, 0, 0), monotonicNow: () => 0, setTimeout: () => () => undefined },
    account: "danaco-official",
    hostName: "danaco-nexus",
    session: {
      system: { account: () => "danaco-official", homeOf: (name: string) => (name === "danaco-official" ? run + "/home/danaco-official" : undefined), uid: () => -1, run: () => undefined, marker: () => ({}) },
      timeZone: "UTC",
      home: run + "/home/danaco-official",
    },
  });
  hooks.bind({ id: "aaaaaaaa-1111-4111-8111-111111111111", dir: run + "/engine-session" });
  const titles: string[] = [];
  const first = await hooks.prompt("start", new AbortController().signal, { title: (text) => titles.push(text) });
  expect(first.blocked).toBe(false);
  expect(titles).toEqual(["2026-11-18-aaaaaaaa", "2026-11-18-aaaaaaaa"]);
  expect(hooks.variables()).toEqual({
    DANACO_SESSION: run + "/home/danaco-official/sessions/2026-11-18-aaaaaaaa",
    DANACO_CODE_CLI_SESSION_ID: "aaaaaaaa-1111-4111-8111-111111111111",
  });
});
