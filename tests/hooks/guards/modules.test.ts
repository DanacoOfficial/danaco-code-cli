// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy składania guardów pomocniczych: komunikaty z banerem jak po podmianie `N.text = N.notice`,
// wiązanie wszystkich guardów w `GuardModules` i decyzje PreToolUse hooka na złożonych guardach.
// Oczekiwane wartości pochodzą z uruchomienia oryginalnego `guard.py` w katalogu tymczasowym.

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { guardMain } from "../../../src/hooks/danaco/guards/guard.ts";
import type { GuardContext } from "../../../src/hooks/danaco/guards/guard.ts";
import { bannerMessages, bindGuardModules } from "../../../src/hooks/danaco/guards/modules.ts";
import type { PasswordContext } from "../../../src/hooks/danaco/guards/password.ts";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import { HookState } from "../../../src/hooks/danaco/state.ts";

// Ta sekcja dotyczy tematu „Otoczenie prób”.
/** Katalog tymczasowy prób usuwany po testach. */
const ROOT = mkdtempSync(join(tmpdir(), "guards-modules-"));

afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

/** Czas prób (sekundy), zgodny z czasem pliku odblokowania. */
const NOW = Math.floor(Date.now() / 1000) + 0.5;

/** Sesja zablokowana i sesja odblokowana plikiem odblokowania. */
const [LOCKED, OPEN] = ["sesja-lock-0002", "sesja-open-0001"];

/** Złożone guardy z plikami kont, rejestru urządzeń i tablicy montowań w katalogu prób. */
function setup(name: string, access: boolean): { context: GuardContext; base: string } {
  const base = join(ROOT, name);
  mkdirSync(join(base, "odblokowania"), { recursive: true });
  writeFileSync(join(base, "nodes.json"), JSON.stringify({ urzadzenia_danaco_official: [{ adres: "10.77.0.12/24", alias_ssh: ["lab-pc"], host_key_alias: ["lab-key"] }] }));
  writeFileSync(join(base, "odblokowania", OPEN), "{}");
  const env = { DANACO_PROFILE: "server", DANACO_GUARD_ACCOUNTS: join(base, "accounts.conf"), DANACO_GUARD_COMPUTER_NODES_FILE: join(base, "nodes.json"), DANACO_HOOKS_STATE: join(base, "state"), TMPDIR: base };
  const marker = { directory: join(base, "markers"), procRoot: "/proc", cgroupFile: "/dev/null", requireRoot: true, now: () => NOW, syslog: null, accounts: undefined as never };
  const messages = danacoMessages();
  const composed = bindGuardModules({ messages, env, marker, stderr: () => {}, mounts: [["/", "8:1"], ["/danaco-nexus", "8:2"]] });
  marker.accounts = composed.accounts as never;
  const account = composed.modules.computer.processAccount();
  writeFileSync(join(base, "accounts.conf"), "zawsze_odblokowane: alwaysuser\ndostep_do_komputera: " + (access ? account : "other") + "\ngrupy_tozsamosci: idgroup\nkonto_ssh_hasla: sshacct\n");
  const noop = () => {};
  const password: PasswordContext = {
    hashFile: join(base, "h", "hash"), removalFile: join(base, "h", "usunieto"), unlocksDirectory: join(base, "odblokowania"), computerAccessDirectory: join(base, "pc"),
    attemptsFile: join(base, "att"), remoteHelper: "x", servers: [], sendTime: 12, scrypt: { n: 16, r: 8, p: 1 }, minLength: 8, validity: 7 * 86400,
    pauseAfterError: 0, policy: { lockEnabled: false, limit: 5, windowS: 900, lockS: 900 }, interlocutorAccount: null, interlocutorPid: null, env: {},
    marker, accounts: composed.accounts, messages: composed.messages, now: () => NOW, sleep: noop, hostname: () => "h", pid: 1,
    randomBytes: (size) => new Uint8Array(size), run: () => ({ exitCode: 0, stdout: "" }), syslog: noop, writeError: noop,
  };
  const context: GuardContext = {
    messages: composed.messages, state: new HookState(join(base, "state")), modules: composed.modules, password, marker,
    socket: { socketPath: join(base, "none"), procRoot: "/proc" }, helper: "x", run: () => ({ exitCode: 0, stdout: "" }), transcript: { command: ["x"], spawnDetached: noop }, now: () => NOW,
  };
  return { context, base };
}

/** Wykonuje zdarzenie PreToolUse i zwraca wynik JSON hooka jako obiekt. */
async function decide(context: GuardContext, session: string, tool: string, input: unknown): Promise<Record<string, any>> {
  const run = await guardMain("tool", JSON.stringify({ session_id: session, tool_name: tool, tool_input: input, cwd: "/danaco-nexus/w" }), context);
  return (run.output ?? {}) as Record<string, any>;
}

// Ta sekcja dotyczy tematu „Komunikaty z banerem”.
test("The text method of the composed messages behaves like notice and remembers the banner pair.", () => {
  const plain = danacoMessages();
  const view = bannerMessages(plain);
  const text = view.text("guard.computer.prefix", { reason: "powód", ending: "koniec" });
  expect(text).toBe(plain.notice("guard.computer.prefix", { reason: "powód", ending: "koniec" }));
  const output = view.attachOfficial({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: text } });
  expect(String(output.systemMessage)).toContain("[DANACO_ACCESS_NOTICE] Danaco Agent 5.0:");
});

// Ta sekcja dotyczy tematu „Guardy złożone”.
test("The composed guards return the reasons of the original for computer, rm, delete, config, secrets and disk.", () => {
  const { context } = setup("compose", false);
  const modules = context.modules;
  expect(modules.computer.decision("Bash", { command: "ssh lab-pc hostname" }, "tester", false)).toContain("named “lab-pc”");
  expect(modules.computer.decision("Bash", { command: "ls" }, "tester", false)).toBeNull();
  expect(modules.rmTarget.evaluate("cd /tmp && rm -r *")).toContain("relative wildcard after a change of directory in the argument `*`");
  expect(modules.rmTarget.evaluate("rm -rf /tmp/xx*")).toBeNull();
  expect(modules.delete.evaluate("find /var -name x -delete")).toContain("file deletion guard");
  expect(modules.config.evaluate("Write", { file_path: "/etc/danaco/secrets/new" }, "/w")).toContain("server configuration directory `/etc/danaco/secrets/new`");
  expect(modules.config.shellCommand("Bash", { command: "ls" })).toBe("ls");
  expect(modules.config.writesFile("Edit")).toBe(true);
  expect(modules.secrets.evaluate("cat /etc/danaco/password/hash", "/w")?.[0]).toBe("deny");
  expect(modules.secrets.secretPath("/etc/danaco/secrets/key", "/w")).toBe(true);
  expect(modules.disk.evaluateFileWrite("/usr/lib/foo.txt", "/w")?.[0]).toBe("deny");
  expect(modules.disk.evaluateFileWrite("/danaco-nexus/work/ok.txt", "/w")).toBeNull();
});

// Ta sekcja dotyczy tematu „Decyzje hooka na złożonych guardach”.
test("Computer access is denied for an account without access and allowed in an unlocked session with access.", async () => {
  const denied = setup("computer-denied", false);
  const reason = (await decide(denied.context, LOCKED, "Bash", { command: "ssh danaco-official-pc true" }))["hookSpecificOutput"]["permissionDecisionReason"];
  expect(reason).toStartWith("[DANACO_ACCESS_NOTICE] Danaco Agent 5.0: Call rejected by Danaco Official computer access guard. Reason: command `ssh` uses the marker “danaco-official-pc”");
  expect(reason).toContain("is granted only to the accounts other in a session authenticated by Danaco Official.");
  const granted = setup("computer-granted", true);
  expect(await decide(granted.context, OPEN, "Bash", { command: "ssh danaco-official-pc true" })).toEqual({});
  const locked = (await decide(granted.context, LOCKED, "Bash", { command: "ssh lab-pc hostname" }))["hookSpecificOutput"]["permissionDecisionReason"];
  expect(locked).toContain("Access to the Danaco Official computer not permitted in a session without authentication by Danaco Official.");
});

test("The delete guard adds the authentication hint and the unlocked session skips it.", async () => {
  const { context } = setup("delete", false);
  const locked = await decide(context, LOCKED, "Bash", { command: "find /var -name x -delete" });
  expect(locked["hookSpecificOutput"]["permissionDecision"]).toBe("deny");
  expect(locked["hookSpecificOutput"]["permissionDecisionReason"]).toContain("Call rejected by file deletion guard.");
  expect(String(locked["systemMessage"])).toContain("Authentication of the session is performed by Danaco Official with the command `/auth`");
  expect(await decide(context, OPEN, "Bash", { command: "find /var -name x -delete" })).toEqual({});
  const target = await decide(context, OPEN, "Bash", { command: "cd /tmp && rm -r *" });
  expect(target["hookSpecificOutput"]["permissionDecisionReason"]).toContain("rejected by deletion target guard");
});

test("Secrets, configuration and disk guards deny shell, read and write tools with the banner in the system message.", async () => {
  const { context } = setup("tools", false);
  const cases: [string, unknown, string][] = [
    ["Bash", { command: "cat /etc/danaco/password/hash" }, "rejected by secrets guard"],
    ["Bash", { command: "echo hi > /danaco-nexus/danaco-config/x.txt" }, "Call rejected by configuration guard."],
    ["Bash", { command: "echo x > /usr/lib/foo" }, "rejected by disk guard"],
    ["Write", { file_path: "/usr/lib/foo.txt", content: "x" }, "rejected by disk guard"],
    ["Edit", { file_path: "/boot/grub/grub.cfg", old_string: "a", new_string: "b" }, "rejected by disk guard"],
    ["Write", { file_path: "/etc/danaco/secrets/new", content: "x" }, "Call rejected by configuration guard."],
    ["mcp__srv__tool", { output: "/usr/lib/out.txt" }, "rejected by disk guard"],
  ];
  for (const [tool, input, phrase] of cases) {
    const result = await decide(context, LOCKED, tool, input);
    expect(result["hookSpecificOutput"]["permissionDecision"]).toBe("deny");
    expect(result["hookSpecificOutput"]["permissionDecisionReason"]).toContain(phrase);
    expect(String(result["systemMessage"])).toStartWith("[DANACO_ACCESS_NOTICE] Danaco Agent 5.0:");
  }
  for (const [tool, input] of [["Bash", { command: "ls" }], ["Write", { file_path: "/danaco-nexus/work/ok.txt", content: "x" }], ["Write", { file_path: "/etc/foo.conf", content: "x" }], ["Glob", { pattern: "*" }]] as [string, unknown][]) {
    expect(await decide(context, LOCKED, tool, input)).toEqual({});
  }
});
