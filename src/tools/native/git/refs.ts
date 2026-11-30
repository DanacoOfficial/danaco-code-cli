// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: git/refs (program git, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł udostępnia operacje na odwołaniach pomocniczych programu
//   (punkty kontrolne oraz kosz odwołań): wykaz odwołań o wskazanym przedrostku wraz
//   ze skrótem, datą i tematem oraz usuwanie odwołań jedną transakcją.
// Zależności: warstwa wywołań `Git` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Git } from "./runner.ts";

/** Odwołanie pomocnicze programu (punkt kontrolny albo pozycja kosza): nazwa bez przedrostka, pełny skrót, data i temat. */
interface RefEntry {
  ref: string;
  name: string;
  hash: string;
  date: string;
  subject: string;
}

/** Szablon formatu `for-each-ref`: pełna nazwa odwołania, skrót obiektu, data utworzenia i temat, rozdzielone separatorem jednostki. */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
