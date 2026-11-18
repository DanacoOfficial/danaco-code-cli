// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia Stat. Odpowiada za metadane wielu ścieżek bez czytania treści (istnienie,
// typ, rozmiar, czas, prawa, konto, cel dowiązania, sha256, wiersze, kodowanie), wiersze
// `missing`, `protected` i `=` dla znanych skrótów oraz definicję narzędzia.

import type { ToolDefinition, ToolResult } from "../tool.ts";
import { ToolError } from "../tool.ts";
import { argumentError, booleanArgument, buildResult, guarded, hashMap, prepare, protectedIn, stringList, tabRowsTable } from "./common.ts";
import type { ResultLink } from "./common.ts";
import { canonical, policyDenied } from "./guard.ts";
import { STAT_COLUMNS, statEntry } from "./grep.ts";
import { prop } from "./read.ts";

// --- Wiersze wyniku ---
/** Wiersz Stat: ścieżka i wartości kolumn; `missing` dla brakującej, `=` dla znanego skrótu. */
function statRow(entry: Record<string, unknown>, columns: string[], wantHash: boolean, known: Record<string, string>): string {
  const path = String(entry["path"]);
  if (entry["exists"] !== true) return path + "\tmissing";
  const prefix = known[path];
  if (prefix !== undefined && prefix !== "" && String(entry["sha256"] ?? "").startsWith(prefix)) return path + "\t=";
  const cells = columns.filter((column) => column !== "exists" && column !== "protected").map((column) => String(entry[column] ?? "-"));
  if (columns.includes("protected")) cells.push("0");
  if (wantHash && !columns.includes("sha256") && typeof entry["sha256"] === "string") cells.push(entry["sha256"]);
  return cells.length > 0 ? [path, ...cells].join("\t") : path + "\t1";
}

/** Obsługa narzędzia Stat. */
async function runStat(input: Record<string, unknown>, ctx: Parameters<ToolDefinition["run"]>[1]): Promise<ToolResult> {
  const run = prepare(ctx);
  const paths = stringList(input["paths"], "paths", run.settings.MAX_STAT_PATHS);
  if (paths.length === 0) throw new ToolError("invalid_argument", "field paths is required.", 'Example: paths=["/path/file.py"].');
  const columns = stringList(input["columns"], "columns", STAT_COLUMNS.length);
  const chosen = columns.length > 0 ? columns : ["type", "size", "mtime"];
  const unknown = chosen.filter((name) => !STAT_COLUMNS.includes(name));
  if (unknown.length > 0) throw argumentError("field columns contains unknown values " + unknown.join(", ") + "; allowed: " + STAT_COLUMNS.join(", ") + ".");
  const known = hashMap(input["known"], "known");
  const wantHash = booleanArgument(input, "hash", false);
  const entries: Record<string, unknown>[] = [];
  const rows: string[] = [];
  let hidden = 0;
  for (const original of paths) {
    if (protectedIn(run, original)) {
      hidden++;
      entries.push({ path: original, protected: true });
      rows.push(original + "\tprotected");
      continue;
    }
    guarded(run, original);
    const entry = statEntry(canonical(original, run.cwd, run.env).lexical, chosen, wantHash || original in known, run.settings.READ_HEAD_BYTES, run.settings.READ_ENCODING_FALLBACK);
    entry["path"] = original;
    entries.push(entry);
    rows.push(statRow(entry, chosen, wantHash, known));
  }
  if (paths.length === 1 && hidden > 0) throw policyDenied();
  const text = rows.join("\n");
  const data: Record<string, unknown> = { count: paths.length, entries };
  if (hidden > 0) data["hidden_by_policy"] = hidden;
  const links: ResultLink[] = entries.filter((entry) => entry["exists"] === true && entry["type"] === "f" && entry["protected"] !== true).map((entry) => ({ path: canonical(String(entry["path"]), run.cwd, run.env).real, description: "" }));
  return buildResult(run, { text, data, view: tabRowsTable("stat", ["path", ...chosen.filter((c) => c !== "exists")], rows), links, unchangedSince: input["unchanged_since"] });
}

// --- Definicja narzędzia ---
/** Narzędzie Stat: metadane wielu ścieżek bez czytania treści. */
const STAT: ToolDefinition = {
  name: "Stat",
  title: "Path metadata",
  description: "Returns metadata of many paths without reading content: existence, type, size, modification time, sha256.\n\n# Instructions\n- A missing path has missing in its row; a protected path has protected and no metadata.\n- Result row: path, tab, column values separated by tabs.\n\nDo NOT use it to read content; Read does that.\n\nExample: paths [\"/path/a.py\", \"/path/b.py\"], columns [\"size\", \"mtime\"].",
  inputSchema: {
    type: "object",
    properties: {
      paths: prop("array", "Paths to check; at most 200", "none (required)", { items: { type: "string" } }),
      columns: prop("array", "Columns: exists, type, size, mtime, mode, account, symlink, sha256, lines, encoding, eol, protected", "type, size, mtime", { items: { type: "string" } }),
      hash: prop("boolean", "Adds file sha256", "false"),
      known: prop("object", "Known sha256 {path: sha256 prefix}; a matching file has = in its row", "none", { additionalProperties: true }),
      unchanged_since: prop("string", "Etag of the previous result; a matching etag returns no content", "none"),
    },
    required: ["paths"],
    additionalProperties: false,
  },
  sideEffects: "read",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  run: runStat,
};

export { STAT, runStat, statRow };
