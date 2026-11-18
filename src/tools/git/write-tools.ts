// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzi zapisu git. Odpowiada za definicje GitBranch i GitCommit: bramkę uprawnień
// przed zapisem, wywołanie warstwy zapisów pod polityką oraz widoki (tabela gałęzi, panel
// rewizji z diffem) z tekstem zapasowym.

import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { panel, table } from "../../view/index.ts";
import type { TableCell, ViewNode } from "../../view/index.ts";
import { booleanArgument, choiceArgument, stringListArgument, textArgument } from "./arguments.ts";
import type { Input } from "./arguments.ts";
import { gitEnvironment, repoName, requirePermission, storePreview, toolResult } from "./common.ts";
import { BRANCH_DESCRIPTION, COMMIT_DESCRIPTION, REPO_PROPERTY, WRITE } from "./descriptions.ts";
import { diffView, repoArgument } from "./read-tools.ts";
import { commit, createBranch, listBranches, switchBranch } from "./writes.ts";

// --- GitBranch ---
/** Uruchamia GitBranch: wykaz gałęzi jako tabela albo utworzenie/przełączenie po zgodzie bramki. */
async function runBranch(input: Input, ctx: ToolContext): Promise<ToolResult> {
  const envr = gitEnvironment(ctx);
  const action = choiceArgument(input, "action", ["list", "create", "switch"], "list");
  const root = await envr.git.resolve(repoArgument(input), ctx.cwd, action === "list" ? "read" : "write", "GitBranch");
  const name = textArgument(input, "name", action !== "list");
  if (action === "list") {
    const branches = await listBranches(envr.git, root);
    const current = branches.find((item) => item.current)?.name ?? (await envr.git.currentBranch(root));
    const lines = branches.map((item) => (item.current ? "* " : "  ") + item.name + " " + item.hash + " " + item.subject + (item.upstream ? " [" + item.upstream + (item.track ? ", " + item.track : "") + "]" : ""));
    const rows: TableCell[][] = branches.map((item) => [item.current ? "*" : "", item.name, item.hash, item.upstream, item.track, item.subject]);
    const view: ViewNode = { ...table([{ key: "current", label: "" }, { key: "name", label: "Branch" }, { key: "hash", label: "Hash" }, { key: "upstream", label: "Upstream" }, { key: "track", label: "Track" }, { key: "subject", label: "Subject" }], rows), title: "Git branches (" + branches.length + ")" };
    return toolResult(envr, ctx, view, { action: "list", branches, count: branches.length, current }, lines.join("\n") || "No branches.", "GitBranch");
  }
  await requirePermission(ctx, "GitBranch", "write", input, root);
  const data = action === "create"
    ? await createBranch(envr.git, root, name, textArgument(input, "start_point"), booleanArgument(input, "switch", false))
    : await switchBranch(envr.git, root, name);
  const text = (action === "create" ? "created " : "switched to ") + data.name + "; current branch: " + data.current;
  return toolResult(envr, ctx, panel("Git branch " + action, text), data, text, "GitBranch");
}

/** Definicja GitBranch. */
const GIT_BRANCH: ToolDefinition = {
  name: "GitBranch",
  title: "Gałęzie repozytorium git",
  description: BRANCH_DESCRIPTION,
  inputSchema: {
    type: "object",
    properties: {
      repo: REPO_PROPERTY,
      action: { type: "string", enum: ["list", "create", "switch"], description: "Operacja: list, create albo switch. Domyślnie list." },
      name: { type: "string", description: "Nazwa gałęzi (create, switch). Domyślnie brak." },
      start_point: { type: "string", description: "Rewizja początkowa nowej gałęzi. Domyślnie HEAD." },
      switch: { type: "boolean", description: "Przy create: przełącza na nową gałąź. Domyślnie false." },
    },
  },
  sideEffects: "write",
  annotations: WRITE,
  run: runBranch,
};

// --- GitCommit ---
/** Uruchamia GitCommit: rewizja pod polityką po zgodzie bramki, z diffem w podglądzie. */
async function runCommit(input: Input, ctx: ToolContext): Promise<ToolResult> {
  const envr = gitEnvironment(ctx);
  const root = await envr.git.resolve(repoArgument(input), ctx.cwd, "write", "GitCommit");
  const files = stringListArgument(input, "files", true);
  const message = textArgument(input, "message", true, 1, envr.settings.messageMaxChars);
  const everything = booleanArgument(input, "all", false);
  await requirePermission(ctx, "GitCommit", "write", input, root);
  const result = await commit(envr.git, root, message, files, everything);
  const reference = storePreview(envr, ctx, repoName(root) + "-" + result.short, result.patch);
  const summary = result.branch + " " + result.short + ": " + result.subject;
  const { patch, ...rest } = result;
  const data = { ...rest, diff_ref: reference };
  const text = summary + " (" + (result.stat || String(result.file_count)) + ")";
  return toolResult(envr, ctx, diffView("Git commit " + result.short, text, patch), data, text, "GitCommit");
}

/** Definicja GitCommit. */
const GIT_COMMIT: ToolDefinition = {
  name: "GitCommit",
  title: "Rewizja git",
  description: COMMIT_DESCRIPTION,
  inputSchema: {
    type: "object",
    properties: {
      repo: REPO_PROPERTY,
      message: { type: "string", description: "Komunikat rewizji (Conventional Commits). Domyślnie brak (wymagane)." },
      files: { type: "array", items: { type: "string" }, description: "Jawna lista plików rewizji; wyklucza all. Domyślnie brak." },
      all: { type: "boolean", description: "Rewizja wszystkich zmian (także nieśledzonych); wyklucza files. Domyślnie false." },
    },
    required: ["message"],
  },
  sideEffects: "write",
  annotations: WRITE,
  run: runCommit,
};

export { GIT_BRANCH, GIT_COMMIT };
