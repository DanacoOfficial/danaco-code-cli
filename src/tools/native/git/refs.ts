// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { Git } from "./runner.ts";

/** Odwołanie pomocnicze programu (punkt kontrolny albo pozycja kosza): nazwa bez przedrostka, pełny skrót, data i temat. */
interface RefEntry {
  ref: string;
  name: string;
  hash: string;
  date: string;
  subject: string;
}

const REF_FORMAT = ["%(refname)", "%(objectname)", "%(creatordate:iso-strict)", "%(contents:subject)"].join("\x1f");

/** Wykaz odwołań o wskazanym przedrostku. */
async function listRefs(git: Git, root: string, prefix: string): Promise<RefEntry[]> {
  const output = await git.run(root, ["for-each-ref", "--format=" + REF_FORMAT, prefix]);
  return output.split("\n").filter((line) => line !== "").map((line) => {
    const [ref = "", hash = "", date = "", subject = ""] = line.split("\x1f");
    return { ref, name: ref.slice(prefix.length), hash, date, subject };
  });
}

/** Usuwa odwołania jedną transakcją; odwołanie o innej wartości niż podana przerywa całość i daje `false`. */
async function deleteRefs(git: Git, root: string, entries: ReadonlyArray<{ ref: string; hash: string }>): Promise<boolean> {
  if (entries.length === 0) return true;
  const stdin = entries.map((entry) => "delete " + entry.ref + " " + entry.hash + "\n").join("");
  return (await git.exec(root, ["update-ref", "--stdin"], { mode: "plumbing", stdin })).code === 0;
}

export { listRefs, deleteRefs };
export type { RefEntry };
