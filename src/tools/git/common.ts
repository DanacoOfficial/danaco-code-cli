// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wspólne elementy narzędzi git: warstwa wywołań, bramka uprawnień oraz zamaskowany wynik.

import { basename, join } from "node:path";
import { ToolError } from "../tool.ts";
import type { SideEffects, ToolContext, ToolResult } from "../tool.ts";
import type { ViewNode } from "../../view/index.ts";
import { viewModel } from "../../view/index.ts";
import { maskResult, maskValue } from "./guard.ts";
import { finalizeText, storeDiff } from "./output.ts";
import { GitRunner } from "./repo.ts";
import { readGitSettings } from "./settings.ts";
import type { GitSettings } from "./settings.ts";

/** Warstwa git, ustawienia i katalogi sesji potrzebne każdemu narzędziu. */
interface GitEnvironment {
  git: GitRunner;
  settings: GitSettings;
  previewDir: string;
  overflowDir: string;
}

function gitEnvironment(ctx: ToolContext): GitEnvironment {
  const settings = readGitSettings(ctx.env);
  return { git: new GitRunner(settings, ctx.clock, ctx.env), settings, previewDir: join(ctx.session.dir, settings.previewDir), overflowDir: join(ctx.session.dir, settings.overflowDir) };
}

/** Nazwa repozytorium do podsumowań: ostatni człon ścieżki korzenia. */
function repoName(root: string): string {
  return basename(root) || root;
}

/** Pyta bramkę uprawnień; `deny` i `ask` kończą się błędem `permission`, bo narzędzie nie prowadzi dialogu. */
async function requirePermission(ctx: ToolContext, tool: string, sideEffects: SideEffects, input: Record<string, unknown>, target: string): Promise<void> {
  const decision = await ctx.permission({ tool, sideEffects, input, target });
  if (decision.behavior === "allow") return;
  const reason = decision.reason ? ": " + decision.reason : "";
  if (decision.behavior === "deny") throw new ToolError("permission", "permission denied for " + tool + reason, "Ask the operator to allow " + sideEffects + " operations of " + tool + ".");
  throw new ToolError("permission", "operator confirmation required for " + tool + reason, "Repeat the call after the operator confirms the action.");
}

function storePreview(envr: GitEnvironment, ctx: ToolContext, target: string, patch: string): string {
  return storeDiff(envr.previewDir, target, patch, ctx.clock);
}

/** Składa wynik: widok, dane i tekst po maskowaniu poświadczeń; tekst jest ucinany do limitu, nadwyżka trafia do pliku. */
function toolResult(envr: GitEnvironment, ctx: ToolContext, root: ViewNode, data: unknown, text: string, label: string): ToolResult {
  const finalized = finalizeText(maskResult(text).text, envr.settings.resultMaxChars, label, envr.overflowDir, ctx.clock);
  return { view: viewModel(maskValue(root)), data: maskValue(data), text: finalized.text };
}

export { gitEnvironment, repoName, requirePermission, storePreview, toolResult };
export type { GitEnvironment };
