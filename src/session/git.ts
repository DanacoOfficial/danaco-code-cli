// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Gałąź repozytorium jak `git rev-parse --abbrev-ref HEAD`, odczytana z pliku `HEAD`.

import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const BRANCH_REF = "ref: refs/heads/";
const GITDIR_LINE = /^gitdir:\s*(.+)$/m;

function headOf(git: string): string | undefined {
  try {
    if (statSync(git).isDirectory()) return join(git, "HEAD");
    const pointer = GITDIR_LINE.exec(readFileSync(git, "utf8"))?.[1];
    return pointer === undefined ? undefined : join(resolve(dirname(git), pointer.trim()), "HEAD");
  } catch {
    return undefined;
  }
}

function headFile(cwd: string): string | undefined {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    const head = headOf(join(dir, ".git"));
    if (head !== undefined || dirname(dir) === dir) return head;
  }
}

function gitBranchReader(cwd: string): () => string | undefined {
  const head = headFile(cwd);
  return () => {
    if (head === undefined) return undefined;
    try {
      const text = readFileSync(head, "utf8").trim();
      return text.startsWith(BRANCH_REF) ? text.slice(BRANCH_REF.length) : "HEAD";
    } catch {
      return undefined;
    }
  };
}

export { gitBranchReader };
