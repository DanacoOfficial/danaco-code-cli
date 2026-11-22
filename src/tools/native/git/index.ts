// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: git/index (program git, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł stanowi pojedynczy punkt wejścia programu git. Udostępnia
//   publiczne definicje narzędzi operacji na repozytorium (stan, różnica, historia,
//   pokazanie rewizji, gałęzie, rewizja, punkt kontrolny, indeks, samokontrola) w postaci
//   rejestru zbiorczego oraz wąski interfejs programowy wykorzystywany przez pozostałe
//   programy sektora narzędzi.
// Zależności: typy `ToolContext` i `ToolDefinition` z sektora rdzenia narzędzi oraz
//   moduły `branch`, `checkpoint`, `commit`, `diff`, `history`, `patch`, `review`,
//   `runner`, `stage` i `status` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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

/** Implementacja wąskiego interfejsu programowego programu git udostępniana innym programom sektora. */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
