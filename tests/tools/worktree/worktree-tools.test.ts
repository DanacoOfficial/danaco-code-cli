// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzi EnterWorktree i ExitWorktree: walidacja name/path, działanie keep/remove, odmowa
// usunięcia z niezapisanymi zmianami, bramka uprawnień i brak sterownika.

import { expect, test } from "bun:test";
import { createEnterWorktreeTool, createExitWorktreeTool, parseEnter, parseExit, ENTER_WORKTREE, EXIT_WORKTREE } from "../../../src/tools/worktree/worktree-tools.ts";
import type { EnterRequest, ExitRequest, WorktreeController, WorktreeResult } from "../../../src/tools/worktree/worktree-tools.ts";
import { toolContext } from "../toolctx.ts";

function controller(enter: WorktreeResult, exit: WorktreeResult): { backend: WorktreeController; calls: { enter: EnterRequest[]; exit: ExitRequest[] } } {
  const calls = { enter: [] as EnterRequest[], exit: [] as ExitRequest[] };
  const backend: WorktreeController = {
    enterWorktree: async (request) => { calls.enter.push(request); return enter; },
    exitWorktree: async (request) => { calls.exit.push(request); return exit; },
  };
  return { backend, calls };
}

const OK_ENTER: WorktreeResult = { ok: true, message: "created", path: "/repo/.worktrees/fix", branch: "fix" };
const OK_EXIT: WorktreeResult = { ok: true, message: "left worktree" };

test("EnterWorktree validates the name and forwards the request", async () => {
  const { backend, calls } = controller(OK_ENTER, OK_EXIT);
  const result = await createEnterWorktreeTool({ controller: backend }).run({ name: "fix-login" }, toolContext());
  expect(calls.enter[0]).toEqual({ name: "fix-login" });
  expect((result.data as Record<string, unknown>)["branch"]).toBe("fix");
});

test("parseEnter rejects name with path together and invalid name characters", () => {
  expect(() => parseEnter({ name: "a", path: "/b" })).toThrow(/mutually exclusive/);
  expect(() => parseEnter({ name: "bad name!" })).toThrow(/letters, digits/);
  expect(parseEnter({ path: "/repo/wt" })).toEqual({ path: "/repo/wt" });
  expect(parseEnter({})).toEqual({});
});

test("ExitWorktree refuses to remove a worktree with uncommitted changes", async () => {
  const refusal: WorktreeResult = { ok: false, message: "worktree has changes", needsConfirmation: true, changes: ["src/a.ts"] };
  const { backend } = controller(OK_ENTER, refusal);
  await expect(createExitWorktreeTool({ controller: backend }).run({ action: "remove" }, toolContext())).rejects.toThrow(/Uncommitted changes: src\/a.ts/);
});

test("ExitWorktree passes discard_changes through to the controller", async () => {
  const { backend, calls } = controller(OK_ENTER, OK_EXIT);
  await createExitWorktreeTool({ controller: backend }).run({ action: "remove", discard_changes: true }, toolContext());
  expect(calls.exit[0]).toEqual({ action: "remove", discardChanges: true });
  expect(parseExit({ action: "keep" })).toEqual({ action: "keep", discardChanges: false });
});

test("worktree tools honour a permission denial and the missing controller", async () => {
  const { backend } = controller(OK_ENTER, OK_EXIT);
  await expect(createEnterWorktreeTool({ controller: backend }).run({ name: "x" }, toolContext({ behavior: "deny", reason: "blocked" }))).rejects.toThrow(/blocked/);
  await expect(createExitWorktreeTool().run({ action: "keep" }, toolContext())).rejects.toThrow(/not available/);
});

test("worktree tool names and side effects match the contract", () => {
  expect(createEnterWorktreeTool().name).toBe(ENTER_WORKTREE);
  expect(createExitWorktreeTool().name).toBe(EXIT_WORKTREE);
  expect(createEnterWorktreeTool().sideEffects).toBe("exec");
  expect(createExitWorktreeTool().inputSchema.required).toEqual(["action"]);
});
