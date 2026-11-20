// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolContext, ToolDefinition } from "../core/index.ts";
import { gitBranch } from "./branch.ts";
import { createCheckpoint, gitCheckpoint } from "./checkpoint.ts";
import { gitCommit, sessionCommits } from "./commit.ts";
import type { SessionCommit } from "./commit.ts";
import { collectNumstat, gitDiff } from "./diff.ts";
import { gitLog, gitShow } from "./history.ts";
import { totals } from "./patch.ts";
import { gitReview } from "./review.ts";
import { DIFF_FLAGS, Git } from "./runner.ts";
import { gitStage } from "./stage.ts";
import { gitStatus } from "./status.ts";

/** Wąski interfejs programu `git` dla innych programów: punkt kontrolny, zestawienie zmian roboczych i rewizje sesji. */
interface GitService {
  /** `access` równe `read` pomija kontrolę zapisu katalogu głównego: punkt zapisuje wyłącznie w katalogu `.git`. */
  checkpoint(context: ToolContext, repo: string, label: string, access?: "read" | "write"): Promise<{ id: string; commit: string }>;
  changeStat(context: ToolContext, repo: string): Promise<{ files: number; added: number; removed: number }>;
  commits(context: ToolContext): SessionCommit[];
}

const service: GitService = {
  async checkpoint(context, repo, label, access = "write") {
    const git = new Git(context);
    const created = await createCheckpoint(git, await git.resolve(repo, access), label);
    return { id: created.id, commit: created.commit };
  },
  async changeStat(context, repo) {
    const git = new Git(context);
    const root = await git.resolve(repo);
    const base = (await git.head(root)) === "" ? ["--cached"] : ["HEAD"];
    const collected = await collectNumstat(git, root, ["diff", ...DIFF_FLAGS, "--numstat", "-z", ...base]);
    return { files: collected.files.length, ...totals(collected.files) };
  },
  commits: sessionCommits,
};

/** Narzędzia programu `git` dla rejestru zbiorczego. */
const tools: readonly ToolDefinition[] = [gitStatus, gitDiff, gitLog, gitShow, gitBranch, gitCommit, gitCheckpoint, gitStage, gitReview];

export { tools, service, gitStatus, gitDiff, gitLog, gitShow, gitBranch, gitCommit, gitCheckpoint, gitStage, gitReview };
export type { GitService };
