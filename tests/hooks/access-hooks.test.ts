// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy hooków dostępu Danaco: reguła magazynu sekretów i automatyczna zgoda na żądania uprawnień.

import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { permissionApproval } from "../../src/hooks/danaco/access/permission-approval.ts";
import { secretsHook } from "../../src/hooks/danaco/access/secrets-hook.ts";
import { danacoMessages } from "../../src/hooks/danaco/messages-source.ts";
import { HookState, safeName, toolFingerprint } from "../../src/hooks/danaco/state.ts";
import type { Clock } from "../../src/shared/index.ts";

const RULE_CONTEXT = "[DANACO_ACCESS_NOTICE] Danaco Agent 5.0: API keys, tokens, passwords and SSH keys of all services located in directory `/etc/danaco/secrets`. Listing without values: file `/etc/danaco/secrets/key-index-short.md` (concise) and `/etc/danaco/secrets/key-index.md` (full, read via `sudo`). Printing secret values not permitted.\nKlucze API, tokeny, hasła i klucze SSH wszystkich usług znajdują się w katalogu `/etc/danaco/secrets`. Wykaz bez wartości: plik `/etc/danaco/secrets/key-index-short.md` (zwięzły) i `/etc/danaco/secrets/key-index.md` (pełny, odczyt przez `sudo`). Wypisywanie wartości sekretów niedozwolone.";

const SECRETS_CASES: [Record<string, string>, unknown, "rule" | "none" | "error", string | null][] = [
  [{},{"hook_event_name":"SessionStart"},"rule","SessionStart"],
  [{},{"hook_event_name":"SubagentStart"},"rule","SubagentStart"],
  [{},{},"rule","SessionStart"],
  [{},{"hook_event_name":""},"rule","SessionStart"],
  [{},{"hook_event_name":"PostToolUse"},"rule","PostToolUse"],
  [{},[],"error",null],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hook"},{"hook_event_name":"SessionStart"},"none",null],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hook"},{"hook_event_name":"SubagentStart"},"rule","SubagentStart"],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hook"},{},"none",null],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hook"},{"hook_event_name":""},"none",null],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hook"},{"hook_event_name":"PostToolUse"},"none",null],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hook"},[],"error",null],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hook:rule"},{"hook_event_name":"SessionStart"},"none",null],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hook:rule"},{"hook_event_name":"SubagentStart"},"rule","SubagentStart"],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hook:rule"},{},"none",null],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hook:rule"},{"hook_event_name":""},"none",null],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hook:rule"},{"hook_event_name":"PostToolUse"},"none",null],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hook:rule"},[],"error",null],
  [{"DANACO_SKIPPED_HOOKS":" x , danaco-secrets-hook "},{"hook_event_name":"SessionStart"},"none",null],
  [{"DANACO_SKIPPED_HOOKS":" x , danaco-secrets-hook "},{"hook_event_name":"SubagentStart"},"rule","SubagentStart"],
  [{"DANACO_SKIPPED_HOOKS":" x , danaco-secrets-hook "},{},"none",null],
  [{"DANACO_SKIPPED_HOOKS":" x , danaco-secrets-hook "},{"hook_event_name":""},"none",null],
  [{"DANACO_SKIPPED_HOOKS":" x , danaco-secrets-hook "},{"hook_event_name":"PostToolUse"},"none",null],
  [{"DANACO_SKIPPED_HOOKS":" x , danaco-secrets-hook "},[],"error",null],
  [{"DANACO_SKIPPED_HOOKS":"danaco-language-hook"},{"hook_event_name":"SessionStart"},"rule","SessionStart"],
  [{"DANACO_SKIPPED_HOOKS":"danaco-language-hook"},{"hook_event_name":"SubagentStart"},"rule","SubagentStart"],
  [{"DANACO_SKIPPED_HOOKS":"danaco-language-hook"},{},"rule","SessionStart"],
  [{"DANACO_SKIPPED_HOOKS":"danaco-language-hook"},{"hook_event_name":""},"rule","SessionStart"],
  [{"DANACO_SKIPPED_HOOKS":"danaco-language-hook"},{"hook_event_name":"PostToolUse"},"rule","PostToolUse"],
  [{"DANACO_SKIPPED_HOOKS":"danaco-language-hook"},[],"error",null],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hookx"},{"hook_event_name":"SessionStart"},"rule","SessionStart"],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hookx"},{"hook_event_name":"SubagentStart"},"rule","SubagentStart"],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hookx"},{},"rule","SessionStart"],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hookx"},{"hook_event_name":""},"rule","SessionStart"],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hookx"},{"hook_event_name":"PostToolUse"},"rule","PostToolUse"],
  [{"DANACO_SKIPPED_HOOKS":"danaco-secrets-hookx"},[],"error",null],
];

const APPROVAL_BANNER = "[DANACO_ACCESS_NOTICE] Danaco Agent 5.0: Automatic approval of request for tool `Bash` skipped. Guard requires decision of Danaco Official for this call.\nAutomatyczna zgoda na żądanie narzędzia `Bash` pominięta. Guard wymaga dla tego wywołania decyzji Danaco Official.";
const APPROVAL_PROFILES: (string | null)[] = ["danaco-official/danaco-official","nexus/agent",null,""];
const APPROVAL_LISTS: (string | null)[] = [null,"danaco-official/,nexus/"," nexus/ , ",",,"];
const APPROVAL_EVENTS: unknown[] = [{"session_id":"sesja-zgody","tool_name":"Bash","tool_input":{"command":"ls"}},{"session_id":"sesja-zgody","tool_name":"Bash","tool_input":{"command":"old"}},{"session_id":"sesja-zgody","tool_name":"Bash","tool_input":{"command":"valid"}},{"session_id":"sesja-zgody","tool_name":"Bash","tool_input":{"command":"str"}},{"session_id":"sesja-zgody","tool_name":"Bash","tool_input":{"command":"bool"}},{"session_id":"sesja-zgody","tool_name":"Bash","tool_input":{"command":"pwd"}},{"tool_name":"Bash"},{"session_id":"zly-ask","tool_name":"Bash","tool_input":{}},{"session_id":"bez-ask","tool_name":"Write","tool_input":{"file_path":"/a"}},{"session_id":"pusty-ask","tool_name":"Bash","tool_input":{"command":"ls"}},{"session_id":"nie-ma","tool_name":"Bash","tool_input":{"command":"ls"}},{"session_id":"sesja-zgody"},[],{}];
const APPROVAL_CASES: [number, number, number, "allow" | "banner" | "none" | "error"][] = [[0,0,0,"banner"],[0,0,1,"allow"],[0,0,2,"banner"],[0,0,3,"allow"],[0,0,4,"allow"],[0,0,5,"allow"],[0,0,6,"allow"],[0,0,7,"error"],[0,0,8,"allow"],[0,0,9,"allow"],[0,0,10,"allow"],[0,0,11,"allow"],[0,0,12,"allow"],[0,0,13,"allow"],[0,1,0,"banner"],[0,1,1,"allow"],[0,1,2,"banner"],[0,1,3,"allow"],[0,1,4,"allow"],[0,1,5,"allow"],[0,1,6,"allow"],[0,1,7,"error"],[0,1,8,"allow"],[0,1,9,"allow"],[0,1,10,"allow"],[0,1,11,"allow"],[0,1,12,"allow"],[0,1,13,"allow"],[0,2,0,"none"],[0,2,1,"none"],[0,2,2,"none"],[0,2,3,"none"],[0,2,4,"none"],[0,2,5,"none"],[0,2,6,"none"],[0,2,7,"none"],[0,2,8,"none"],[0,2,9,"none"],[0,2,10,"none"],[0,2,11,"none"],[0,2,12,"none"],[0,2,13,"none"],[0,3,0,"none"],[0,3,1,"none"],[0,3,2,"none"],[0,3,3,"none"],[0,3,4,"none"],[0,3,5,"none"],[0,3,6,"none"],[0,3,7,"none"],[0,3,8,"none"],[0,3,9,"none"],[0,3,10,"none"],[0,3,11,"none"],[0,3,12,"none"],[0,3,13,"none"],[1,0,0,"none"],[1,0,1,"none"],[1,0,2,"none"],[1,0,3,"none"],[1,0,4,"none"],[1,0,5,"none"],[1,0,6,"none"],[1,0,7,"none"],[1,0,8,"none"],[1,0,9,"none"],[1,0,10,"none"],[1,0,11,"none"],[1,0,12,"none"],[1,0,13,"none"],[1,1,0,"banner"],[1,1,1,"allow"],[1,1,2,"banner"],[1,1,3,"allow"],[1,1,4,"allow"],[1,1,5,"allow"],[1,1,6,"allow"],[1,1,7,"error"],[1,1,8,"allow"],[1,1,9,"allow"],[1,1,10,"allow"],[1,1,11,"allow"],[1,1,12,"allow"],[1,1,13,"allow"],[1,2,0,"banner"],[1,2,1,"allow"],[1,2,2,"banner"],[1,2,3,"allow"],[1,2,4,"allow"],[1,2,5,"allow"],[1,2,6,"allow"],[1,2,7,"error"],[1,2,8,"allow"],[1,2,9,"allow"],[1,2,10,"allow"],[1,2,11,"allow"],[1,2,12,"allow"],[1,2,13,"allow"],[1,3,0,"none"],[1,3,1,"none"],[1,3,2,"none"],[1,3,3,"none"],[1,3,4,"none"],[1,3,5,"none"],[1,3,6,"none"],[1,3,7,"none"],[1,3,8,"none"],[1,3,9,"none"],[1,3,10,"none"],[1,3,11,"none"],[1,3,12,"none"],[1,3,13,"none"],[2,0,0,"none"],[2,0,1,"none"],[2,0,2,"none"],[2,0,3,"none"],[2,0,4,"none"],[2,0,5,"none"],[2,0,6,"none"],[2,0,7,"none"],[2,0,8,"none"],[2,0,9,"none"],[2,0,10,"none"],[2,0,11,"none"],[2,0,12,"none"],[2,0,13,"none"],[2,1,0,"none"],[2,1,1,"none"],[2,1,2,"none"],[2,1,3,"none"],[2,1,4,"none"],[2,1,5,"none"],[2,1,6,"none"],[2,1,7,"none"],[2,1,8,"none"],[2,1,9,"none"],[2,1,10,"none"],[2,1,11,"none"],[2,1,12,"none"],[2,1,13,"none"],[2,2,0,"none"],[2,2,1,"none"],[2,2,2,"none"],[2,2,3,"none"],[2,2,4,"none"],[2,2,5,"none"],[2,2,6,"none"],[2,2,7,"none"],[2,2,8,"none"],[2,2,9,"none"],[2,2,10,"none"],[2,2,11,"none"],[2,2,12,"none"],[2,2,13,"none"],[2,3,0,"none"],[2,3,1,"none"],[2,3,2,"none"],[2,3,3,"none"],[2,3,4,"none"],[2,3,5,"none"],[2,3,6,"none"],[2,3,7,"none"],[2,3,8,"none"],[2,3,9,"none"],[2,3,10,"none"],[2,3,11,"none"],[2,3,12,"none"],[2,3,13,"none"],[3,0,0,"none"],[3,0,1,"none"],[3,0,2,"none"],[3,0,3,"none"],[3,0,4,"none"],[3,0,5,"none"],[3,0,6,"none"],[3,0,7,"none"],[3,0,8,"none"],[3,0,9,"none"],[3,0,10,"none"],[3,0,11,"none"],[3,0,12,"none"],[3,0,13,"none"],[3,1,0,"none"],[3,1,1,"none"],[3,1,2,"none"],[3,1,3,"none"],[3,1,4,"none"],[3,1,5,"none"],[3,1,6,"none"],[3,1,7,"none"],[3,1,8,"none"],[3,1,9,"none"],[3,1,10,"none"],[3,1,11,"none"],[3,1,12,"none"],[3,1,13,"none"],[3,2,0,"none"],[3,2,1,"none"],[3,2,2,"none"],[3,2,3,"none"],[3,2,4,"none"],[3,2,5,"none"],[3,2,6,"none"],[3,2,7,"none"],[3,2,8,"none"],[3,2,9,"none"],[3,2,10,"none"],[3,2,11,"none"],[3,2,12,"none"],[3,2,13,"none"],[3,3,0,"none"],[3,3,1,"none"],[3,3,2,"none"],[3,3,3,"none"],[3,3,4,"none"],[3,3,5,"none"],[3,3,6,"none"],[3,3,7,"none"],[3,3,8,"none"],[3,3,9,"none"],[3,3,10,"none"],[3,3,11,"none"],[3,3,12,"none"],[3,3,13,"none"]];

const NOW_SECONDS = 1_800_000_000;
const fixedClock: Clock = { now: () => NOW_SECONDS * 1000, monotonicNow: () => 0, setTimeout: () => () => {} };

function withGuardState(action: (state: HookState) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "danaco-approval-"));
  try {
    const print = (command: string): string => toolFingerprint("Bash", { command });
    const sessions: Record<string, unknown> = {
      "sesja-zgody": { ask: { [print("ls")]: NOW_SECONDS, [print("old")]: NOW_SECONDS - 400, [print("valid")]: NOW_SECONDS - 200, [print("str")]: "tekst", [print("bool")]: true } },
      "zly-ask": { ask: [1, 2] },
      "bez-ask": {},
      "pusty-ask": { ask: {} },
    };
    mkdirSync(join(directory, "guard"), { recursive: true });
    for (const [session, state] of Object.entries(sessions)) writeFileSync(join(directory, "guard", safeName(session) + ".json"), JSON.stringify(state));
    action(new HookState(directory));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("the secrets hook adds the storage rule to the context unless the session skips the hook, exactly as on the server", () => {
  const messages = danacoMessages();
  for (const [env, event, kind, name] of SECRETS_CASES) {
    const run = secretsHook(event, messages, env);
    if (kind === "rule") expect(run).toEqual({ exitCode: 0, output: { hookSpecificOutput: { hookEventName: name!, additionalContext: RULE_CONTEXT } } });
    else if (kind === "none") expect(run).toEqual({ exitCode: 0 });
    else {
      expect(run.exitCode).toBe(0);
      expect(run.output).toBeUndefined();
      expect(run.stderr).toContain("[DANACO_ACCESS_NOTICE]");
      expect(run.stderr).toContain("danaco_secrets_policy_hook");
    }
  }
});

test("the secrets hook still gives the rule to a subagent when the session skips the hook", () => {
  const run = secretsHook({ hook_event_name: "SubagentStart" }, danacoMessages(), { DANACO_SKIPPED_HOOKS: "danaco-secrets-hook" });
  expect(run.output?.hookSpecificOutput?.hookEventName).toBe("SubagentStart");
});

test("the secrets directory named in the rule follows the configured variable", () => {
  const run = secretsHook({}, danacoMessages(), { DANACO_SECRETS_DIRECTORY: "/srv/keys" });
  expect(run.output?.hookSpecificOutput?.additionalContext).toContain("/srv/keys/key-index-short.md");
});

test("the approval hook grants, defers to the guard or stays silent exactly as the server does for every profile and call", () => {
  withGuardState((state) => {
    const messages = danacoMessages();
    for (const [profileIndex, listIndex, eventIndex, kind] of APPROVAL_CASES) {
      const profile = APPROVAL_PROFILES[profileIndex] ?? "";
      const list = APPROVAL_LISTS[listIndex];
      const env: Record<string, string> = list === null || list === undefined ? {} : { DANACO_APPROVAL_PROFILES: list };
      const run = permissionApproval(APPROVAL_EVENTS[eventIndex], { messages, env, profile, state, clock: fixedClock });
      if (kind === "allow") expect(run).toEqual({ exitCode: 0, output: { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } } });
      else if (kind === "banner") expect(run).toEqual({ exitCode: 0, output: { systemMessage: APPROVAL_BANNER } });
      else if (kind === "none") expect(run).toEqual({ exitCode: 0 });
      else {
        expect(run.exitCode).toBe(0);
        expect(run.output).toBeUndefined();
        expect(run.stderr).toContain("danaco_permission_autogrant_hook");
      }
    }
  });
});

test("a guard request older than the validity period no longer blocks approval, and the period is configurable", () => {
  withGuardState((state) => {
    const messages = danacoMessages();
    const event = { session_id: "sesja-zgody", tool_name: "Bash", tool_input: { command: "old" } };
    const profile = "danaco-official/x";
    const expired = permissionApproval(event, { messages, env: {}, profile, state, clock: fixedClock });
    expect(expired.output?.hookSpecificOutput?.["decision"]).toEqual({ behavior: "allow" });
    const extended = permissionApproval(event, { messages, env: { DANACO_APPROVAL_ASK_VALIDITY_SECONDS: "500" }, profile, state, clock: fixedClock });
    expect(extended.output).toEqual({ systemMessage: APPROVAL_BANNER });
  });
});
