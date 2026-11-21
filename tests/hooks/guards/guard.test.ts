// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy hooka guardów: rozpoznanie poleceń hasła, komunikaty wyniku, zatrzymanie wiadomości przed
// modelem, kontekst sesji odblokowanej, relay aplikacji, decyzje PreToolUse i tryb awarii. Guardy
// pomocnicze są w postaci mock; oczekiwane wartości pochodzą z uruchomienia `guards/guard.py`.

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UNRECOGNIZED, guardHook, guardMain, messageKey, recognize } from "../../../src/hooks/danaco/guards/guard.ts";
import type { GuardContext, GuardModules } from "../../../src/hooks/danaco/guards/guard.ts";
import type { PasswordContext } from "../../../src/hooks/danaco/guards/password.ts";
import type { HookRun } from "../../../src/hooks/danaco/hook-run.ts";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import { HookState, toolFingerprint } from "../../../src/hooks/danaco/state.ts";

// Ta sekcja dotyczy tematu „Otoczenie prób”.
/** Katalog tymczasowy prób usuwany po testach. */
const ROOT = mkdtempSync(join(tmpdir(), "guards-hook-"));

afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

/** Stały czas prób (sekundy). */
const NOW = 1_800_000_000.5;

/** Sesja odblokowywana w próbach i sesja zablokowana. */
const SESSION = "sesja-test-0001";

/** Sesja bez odblokowania. */
const LOCKED = "sesja-zamk-0002";

/** Podpowiedź `/auth` w banerze (EN i PL). */
const HINT = "Authentication of the session is performed by Danaco Official with the command `/auth` followed by the password.\n\nUwierzytelnienie sesji wykonuje Danaco Official poleceniem `/auth` z hasłem.";

/** Zwraca polecenie powłoki z wejścia narzędzia. */
function command(input: Record<string, unknown>): string {
  return input["command"] ? String(input["command"]) : "";
}

/** Tworzy otoczenie hooka z guardami mock, programem hasła mock i stanem w katalogu prób. */
function setup(name: string): { context: GuardContext; reply: { value: string }; calls: unknown[]; spawned: string[][]; raise: { config: boolean }; base: string } {
  const base = join(ROOT, name);
  const reply = { value: "wynik=0\n" };
  const calls: unknown[] = [];
  const spawned: string[][] = [];
  const raise = { config: false };
  const accounts = { alwaysUnlocked: () => false, computerAccess: () => ["tester"], sshPasswordAccount: () => "sshacct", identityGroups: () => [] };
  const modules: GuardModules = {
    config: {
      evaluate: (_tool, input) => {
        if (raise.config) throw Object.assign(new Error("boom config"), { name: "ValueError" });
        return command(input).startsWith("cfg") ? "config reason" : null;
      },
      shellCommand: (tool, input) => (tool === "Bash" ? command(input) : null),
      writesFile: (tool) => ["Write", "Edit", "mcp__Danaco__Write"].includes(tool),
      evaluatePassword: (_tool, input) => (command(input).startsWith("pwd") ? "password reason" : null),
    },
    secrets: {
      evaluate: (text) => (text.includes("secret") ? ["deny", "secret reason"] : text.includes("askme") ? ["ask", "x"] : null),
      secretPath: (path) => path.includes("SECRET"),
    },
    disk: {
      evaluate: (text) => (text.includes("diskdeny") ? ["deny", "disk deny"] : text.includes("disk") ? ["ask", "disk ask"] : null),
      evaluateFileWrite: (path) => (path.includes("/sysdisk") ? ["deny", "write reason"] : null),
    },
    computer: { processAccount: () => "tester", decision: (_tool, input) => (command(input).includes("pc") ? "computer reason" : null) },
    rmTarget: { evaluate: (text) => (text.includes("rmbad") ? "rm reason" : null) },
    delete: { evaluate: (text) => (text.includes("delbad") ? "delete reason" : null) },
  };
  const marker = { directory: join(base, "markers"), procRoot: join(base, "proc"), cgroupFile: "/dev/null", requireRoot: true, now: () => NOW, syslog: null, accounts };
  const password: PasswordContext = {
    hashFile: join(base, "haslo", "hash"),
    removalFile: join(base, "haslo", "usunieto"),
    unlocksDirectory: join(base, "odblokowania"),
    computerAccessDirectory: join(base, "pc-access"),
    attemptsFile: join(base, "attempts.json"),
    remoteHelper: "/usr/local/sbin/danaco-password",
    servers: ["danaco-nexus"],
    sendTime: 12,
    scrypt: { n: 16, r: 8, p: 1 },
    minLength: 8,
    validity: 7 * 86400,
    pauseAfterError: 0,
    policy: { lockEnabled: false, limit: 5, windowS: 900, lockS: 900 },
    interlocutorAccount: null,
    interlocutorPid: null,
    env: {},
    marker,
    accounts,
    messages: danacoMessages(),
    now: () => Date.now() / 1000,
    sleep: () => {},
    hostname: () => "danaco-nexus",
    pid: 4242,
    randomBytes: (size) => new Uint8Array(size),
    run: () => ({ exitCode: 0, stdout: "wynik=0\n" }),
    syslog: () => {},
    writeError: () => {},
  };
  const context: GuardContext = {
    messages: password.messages,
    state: new HookState(join(base, "state")),
    modules,
    password,
    marker,
    socket: { socketPath: join(base, "no-socket"), procRoot: join(base, "proc") },
    helper: "/helper",
    run: (argv, input, timeout) => {
      calls.push([argv, input, timeout]);
      if (reply.value === "oserror") throw Object.assign(new Error("ENOENT"), { code: "ENOENT", errno: -2 });
      return { exitCode: 0, stdout: reply.value };
    },
    transcript: { command: ["cleaner"], spawnDetached: (argv) => spawned.push(argv) },
    now: () => NOW,
  };
  return { context, reply, calls, spawned, raise, base };
}

/** Zwraca wynik JSON hooka jako obiekt. */
function output(run: HookRun): Record<string, unknown> {
  return (run.output ?? {}) as Record<string, unknown>;
}

// Ta sekcja dotyczy tematu „Rozpoznanie poleceń”.
test("Password commands and their aliases are recognized with the argument after any whitespace.", () => {
  const cases: [string, [string, string] | null][] = [
    ["/auth abc def", ["auth", "abc def"]],
    ["/auth-set Pierwsze1x", ["auth-set", "Pierwsze1x"]],
    ["/auth-new Pierwsze1x", ["auth-set", "Pierwsze1x"]],
    ["/auth-delete", ["auth-delete", ""]],
    ["  /auth-delete  ", ["auth-delete", ""]],
    ["/danaco-praca:auth x", ["auth", "x"]],
    ["<command-name>/auth</command-name>\n<command-args>tajne</command-args>", ["auth", "tajne"]],
    ["<command-name>/auth-delete</command-name>\n<command-args></command-args>", ["auth-delete", ""]],
    ["/auth", ["auth", ""]],
    ["zapomniałem /auth abc", null],
    ["/authxyz abc", [UNRECOGNIZED, ""]],
    ["/auth-deletex", [UNRECOGNIZED, ""]],
    ["/auth-setx abc", [UNRECOGNIZED, ""]],
    ["/Auth Tajne1234", ["auth", "Tajne1234"]],
    ["/password abc def", ["auth", "abc def"]],
    ["/password-remove", ["auth-delete", ""]],
    ["/Password-Set Pierwsze1x", ["auth-set", "Pierwsze1x"]],
    ["/haslo-nowe Pierwsze1x", ["auth-set", "Pierwsze1x"]],
    ["/haslo-usun", ["auth-delete", ""]],
    ["/password-new abc", [UNRECOGNIZED, ""]],
    ["/haslo-new abc", [UNRECOGNIZED, ""]],
    ["/auth\nTajne1234", ["auth", "Tajne1234"]],
    ["/auth-set\r\n  Pierwsze1x \n", ["auth-set", "Pierwsze1x"]],
    ["/auth\tTajne1234", ["auth", "Tajne1234"]],
    ["\u200b/auth Tajne1234", ["auth", "Tajne1234"]],
    ["/auth Tajne 1234\nciag dalszy", ["auth", "Tajne 1234\nciag dalszy"]],
    ["/auth-delete\ntekst", ["auth-delete", "tekst"]],
    ["/aut abc", null],
    ["/hash abc", null],
    ["auth abc", null],
    ["", null],
    ["/paſſword x", ["auth", "x"]],
    ["/auth\u00a0x", ["auth", "x"]],
    ["/auth\x1cx", ["auth", "x"]],
  ];
  for (const [text, expected] of cases) expect(recognize(text)).toEqual(expected);
});

test("Result message keys follow the table of the original for every command and code.", () => {
  const { context } = setup("keys");
  expect(messageKey(context, "auth", 0)).toEqual(["unlock_ok", { days: 7 }]);
  expect(messageKey(context, "auth", 1, true)).toEqual(["wrong_unlocked", {}]);
  expect(messageKey(context, "auth", 1, false)).toEqual(["wrong_locked", {}]);
  expect(messageKey(context, "auth", 9)).toEqual(["attempts_locked", { minutes: 15 }]);
  expect(messageKey(context, "auth-set", 5)).toEqual(["too_short", { min: 8 }]);
  expect(messageKey(context, "auth-delete", 3)).toEqual(["delete_none", {}]);
  expect(messageKey(context, "auth-set", 3)).toEqual(["helper_error", { code: 3 }]);
  expect(messageKey(context, "auth", -1)).toEqual(["helper_failed", {}]);
});

// Ta sekcja dotyczy tematu „UserPromptSubmit”.
test("A password command is blocked before the model with the result in the banner and the transcript cleaned.", async () => {
  const { context, calls, spawned, base } = setup("prompt");
  mkdirSync(base, { recursive: true });
  const transcript = join(base, "t.jsonl");
  writeFileSync(transcript, '{"type": "queue-operation", "content": "/auth tajne-z-kolejki"}\n');
  const run = await guardHook("prompt", { session_id: SESSION, prompt: "/auth tajne-1", transcript_path: transcript }, context);
  const result = output(run);
  expect(result["decision"]).toBe("block");
  expect(String(result["reason"])).toStartWith("[DANACO_ACCESS_NOTICE] Danaco Agent 5.0: Password command handled by hook; content not passed to model.");
  expect(String(result["systemMessage"])).toStartWith("[DANACO_ACCESS_NOTICE] Danaco Agent 5.0: Executed. Authentication accepted until end of session (maximum 7 days).");
  expect(result["hookSpecificOutput"]).toEqual({ hookEventName: "UserPromptSubmit", suppressOriginalPrompt: true });
  expect(calls).toEqual([[["sudo", "-n", "/helper", "unlock", SESSION], "tajne-1", 35]]);
  expect(spawned).toEqual([["cleaner", "--delayed", transcript]]);
  expect(readFileSync(transcript, "utf8")).toBe('{"type": "queue-operation", "content": "/auth ***************"}\n');
});

test("A missing argument, angle brackets and an unknown session are refused without calling the program.", async () => {
  const { context, calls } = setup("refused");
  const missing = output(await guardHook("prompt", { session_id: SESSION, prompt: "/auth" }, context));
  expect(String(missing["systemMessage"])).toStartWith("[DANACO_ACCESS_NOTICE] Danaco Agent 5.0: Not executed. Password required on the same line: `/auth` followed by password.");
  const angle = output(await guardHook("prompt", { session_id: SESSION, prompt: "/auth-set <abc>" }, context));
  expect(String(angle["systemMessage"])).toContain("Not executed. Password must be entered without angle brackets");
  const session = output(await guardHook("prompt", { session_id: "x", prompt: "/auth abc" }, context));
  expect(String(session["systemMessage"])).toContain("Not executed. Session identifier not recognized.");
  expect(calls).toEqual([]);
});

test("Servers that did not accept the change are listed after the result.", async () => {
  const { context, reply } = setup("unsent");
  reply.value = "niewyslane=b,c\nwynik=0\n";
  const result = output(await guardHook("prompt", { session_id: SESSION, prompt: "/auth-delete cos" }, context));
  expect(String(result["systemMessage"])).toContain("Executed. Password deleted");
  expect(String(result["systemMessage"])).toContain("Server b, c has not yet accepted this change.");
});

test("The unlocked session context is given once and again after a new authentication.", async () => {
  const { context, base } = setup("context");
  expect(await guardHook("prompt", { session_id: SESSION, prompt: "hello" }, context)).toEqual({ exitCode: 0 });
  mkdirSync(join(base, "odblokowania"), { recursive: true });
  writeFileSync(join(base, "odblokowania", SESSION), "{}");
  const first = output(await guardHook("prompt", { session_id: SESSION, prompt: "hello" }, context));
  expect(first["hookSpecificOutput"]).toEqual({
    hookEventName: "UserPromptSubmit",
    additionalContext:
      "[DANACO_ACCESS_NOTICE] Danaco Agent 5.0: Configuration, secrets and disk guards do not reject calls until end of session. Reason: Session is authenticated by Danaco Official. Locks and modes set by Danaco Official remain in force. The account `tester` has access to the Danaco Official computer in this session, within the scope of the assigned task.\nGuardy konfiguracji, sekretów i dysku nie odrzucają wywołań do końca sesji. Przyczyna: Sesja jest uwierzytelniona przez Danaco Official. Blokady i tryby ustawione przez Danaco Official pozostają w mocy. Konto `tester` ma w tej sesji dostęp do komputera Danaco Official w zakresie zleconego zadania.",
  });
  expect(await guardHook("prompt", { session_id: SESSION, prompt: "hello" }, context)).toEqual({ exitCode: 0 });
  await guardHook("prompt", { session_id: SESSION, prompt: "/auth dobre" }, context);
  expect(output(await guardHook("prompt", { session_id: SESSION, prompt: "hello" }, context))["hookSpecificOutput"]).toBeDefined();
});

test("The relay mode reports whether the line was a password command and whether work may continue.", async () => {
  const { context, reply } = setup("relay");
  expect(output(await guardHook("haslo", { session_id: SESSION, prompt: "hello" }, context))).toEqual({ obsluzone: false });
  const accepted = output(await guardHook("haslo", { session_id: SESSION, prompt: "/auth dobre" }, context));
  expect([accepted["obsluzone"], accepted["kontynuuj"]]).toEqual([true, true]);
  reply.value = "wynik=1\n";
  const wrong = output(await guardHook("haslo", { session_id: SESSION, prompt: "/password zle" }, context));
  expect([wrong["obsluzone"], wrong["kontynuuj"]]).toEqual([true, false]);
  expect(String(wrong["komunikat"])).toContain("Not executed. Incorrect password. Session remains locked");
});

// Ta sekcja dotyczy tematu „PreToolUse”.
test("Tool decisions of the guards are printed in order with the authentication hint where the original adds it.", async () => {
  const { context } = setup("tools");
  const decide = async (tool: string, input: unknown) => output(await guardHook("tool", { session_id: LOCKED, tool_name: tool, tool_input: input, cwd: "/w" }, context));
  expect(await decide("Bash", { command: "ssh pc" })).toEqual({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "computer reason" } });
  expect(await decide("Bash", { command: "rmbad x" })).toEqual({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "rm reason" } });
  expect(await decide("Bash", { command: "delbad x" })).toEqual({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "delete reason" }, systemMessage: HINT });
  expect(await decide("Bash", { command: "disk write" })).toEqual({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: "disk ask" }, systemMessage: HINT });
  expect(await decide("Bash", { command: "askme" })).toEqual({});
  expect(await decide("Write", { file_path: "/sysdisk/a" })).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
  expect(await decide("mcp__srv__tool", { files: "SECRET" })).toEqual({});
  expect(await decide("mcp__srv__tool", { pliki: { "/SECRET": 1 } })).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
  expect(await decide("Glob", { pattern: "*" })).toEqual({});
});

test("An ask decision stores the fingerprint of the call in the guard state.", async () => {
  const { context } = setup("ask");
  await guardHook("tool", { session_id: LOCKED, tool_name: "Bash", tool_input: { command: "disk write" } }, context);
  const fingerprint = toolFingerprint("Bash", { command: "disk write" });
  expect(context.state.readGuardState(LOCKED)).toEqual({ ask: { [fingerprint]: NOW } });
});

test("An unlocked session skips the configuration, secrets, disk and delete guards but keeps the password protection.", async () => {
  const { context, base } = setup("unlocked");
  mkdirSync(join(base, "odblokowania"), { recursive: true });
  writeFileSync(join(base, "odblokowania", SESSION), "{}");
  const decide = async (input: unknown) => output(await guardHook("tool", { session_id: SESSION, tool_name: "Bash", tool_input: input }, context));
  expect(await decide({ command: "cfg x" })).toEqual({});
  expect(await decide({ command: "delbad" })).toEqual({});
  expect(await decide({ command: "rmbad" })).toMatchObject({ hookSpecificOutput: { permissionDecisionReason: "rm reason" } });
  const password = await decide({ command: "pwd x" });
  expect(password["hookSpecificOutput"]).toMatchObject({ permissionDecision: "deny" });
  expect(JSON.stringify(password)).toContain("password reason");
});

test("A guard failure denies write tools and lets read tools pass, always reporting the error.", async () => {
  const { context, raise } = setup("failure");
  raise.config = true;
  const bash = await guardHook("tool", { session_id: LOCKED, tool_name: "Bash", tool_input: { command: "x" } }, context);
  expect(bash.stderr).toBe("[DANACO_ACCESS_NOTICE] Danaco Agent 5.0: Guard hook failed: ValueError('boom config').\nHook guarda zgłosił błąd: ValueError('boom config').");
  expect(output(bash)["hookSpecificOutput"]).toMatchObject({ permissionDecision: "deny" });
  const read = await guardHook("tool", { session_id: LOCKED, tool_name: "Read", tool_input: { command: "x" } }, context);
  expect(read.output).toBeUndefined();
  expect(read.stderr).toContain("Guard hook failed: ValueError('boom config').");
});

test("An unknown mode prints usage and invalid input is reported without a decision.", async () => {
  const { context } = setup("usage");
  const usage = await guardMain("other", "{}", context);
  expect(usage.stderr).toStartWith("[DANACO_ACCESS_NOTICE] Danaco Agent 5.0: Usage: `danaco_guard_hook` with argument `prompt`, `tool`, `haslo` or `--test`.");
  const invalid = await guardMain("tool", "{bad", context);
  expect(invalid.output).toBeUndefined();
  expect(invalid.stderr).toContain("JSONDecodeError('Expecting property name enclosed in double quotes: line 1 column 2 (char 1)')");
  expect(await guardMain("tool", "[1]", context)).toEqual({ exitCode: 0 });
});
