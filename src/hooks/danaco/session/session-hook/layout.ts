// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Katalogi sesji kont Danaco Official. Układ i reguły szukania są przeniesione z hooka serwera
// bez zmian, bo z tych katalogów korzystają też narzędzia serwera: jeden identyfikator sesji to
// jeden katalog, a szukanie obejmuje katalog główny sesji, układy `danaco-users`, domy kont i
// katalogi projektów.

import { readFileSync, realpathSync, statSync, unlinkSync } from "node:fs";
import { basename, join, normalize } from "node:path";
import { flockFileLock } from "../../../../shared/file-lock.ts";
import { pythonJsonPretty } from "../../../../shared/python-json.ts";
import { pythonSplitLines, pythonStrip } from "../../python-format.ts";
import {
  SESSION_PATTERN,
  existingAccounts,
  globEscape,
  isDirectory,
  lexists,
  makedirs,
  msg,
  pythonGlob,
  readJson,
  realPath,
  saveAtomically,
  share,
  sortCodePoints,
  teraz,
  today,
} from "./context.ts";
import type { SessionContext } from "./context.ts";
import { sessionName } from "./transcript.ts";

const TEMPLATE_MARKER = "<!-- szablon: uzupełnij -->";
const MODEL_ID = "danaco-agent-5-0";
const TARGET_FILE = "cel.md";
const CLI_DIRECTORY = ["danaco", "code", "cli"].join("-");
const LEGACY_GOAL_TEXTS = ["(cel sesji - uzupełnia agent)"];
const LEGACY_STATE_TEXTS = ["(co zrobione, co w toku, następny krok - przed końcem pracy)"];
const STATE_REPORTS: readonly [string, string][] = [
  ["current-report.md", "session_hook.report_current"],
  ["raport-koszt.md", "session_hook.report_cost"],
  ["limit-raport.md", "session_hook.report_limit"],
  ["petla-raport.md", "session_hook.report_loop"],
];

// Python zgłasza RuntimeError, a nazwa klasy trafia do wpisu w dzienniku przez repr błędu.
class RuntimeError extends Error {
  override name = "RuntimeError";
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function accountHomes(ctx: SessionContext): string[] {
  const homes: string[] = [];
  for (const account of existingAccounts(ctx)) {
    const home = ctx.deps.system.homeOf(account);
    if (home !== undefined) homes.push(realPath(home));
  }
  for (const value of [ctx.deps.home, ctx.deps.projectHome]) if (value) homes.push(realPath(value));
  return [...new Set(homes)];
}

function sessionDirectories(ctx: SessionContext, id8 = "*"): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const bases = [
    `${ctx.root.replace(/\/+$/, "")}/*`,
    `${ctx.users}/*/sessions/*`,
    `${ctx.users}/*/*/sessions/*`,
    `${ctx.serverRoot}/danaco-projects/*/*/sessions`,
    ...accountHomes(ctx).map((home) => `${globEscape(home)}/sessions`),
  ];
  for (const base of bases)
    for (const middle of ["", "*/"])
      for (const sub of ["", "*/subagents/"])
        for (const path of pythonGlob(`${base}/${middle}${sub}*-${id8}`)) {
          if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}-/.test(basename(path)) || !isDirectory(path)) continue;
          const real = realpathSync(path);
          if (seen.has(real)) continue;
          seen.add(real);
          found.push(real);
        }
  return sortCodePoints(found);
}

/**
 * Zwraca pierwotny katalog sesji (najwcześniejsza data w nazwie); katalog z innym identyfikatorem
 * w session.json jest pomijany.
 */
function findDirectory(ctx: SessionContext, sid: string): string | undefined {
  const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  const candidates = sessionDirectories(ctx, sid.slice(0, 8)).sort((a, b) => order(basename(a), basename(b)) || order(a, b));
  for (const directory of candidates) {
    const stored = readJson(join(directory, "session.json"))["session_id"];
    if (stored === sid || stored === undefined || stored === null || stored === "") return directory;
  }
  return undefined;
}

function allSessions(ctx: SessionContext): Record<string, unknown>[] {
  const list: Record<string, unknown>[] = [];
  for (const directory of sessionDirectories(ctx)) {
    const data = readJson(join(directory, "session.json"));
    if (data["session_id"]) {
      data["katalog"] = directory;
      list.push(data);
    }
  }
  const activity = (data: Record<string, unknown>): string => String(data["ostatnia_aktywnosc"] ?? "");
  return list.sort((a, b) => (activity(b) < activity(a) ? -1 : activity(b) > activity(a) ? 1 : 0));
}

function projectNameFromDirectory(name: string): string {
  let project = name.toLowerCase().replace(/-[0-9]+(?:\.[0-9]+)*$/, "");
  project = project.replace(/[^a-z0-9.-]/g, "-").replace(/^[-.]+|[-.]+$/g, "") || "projekt";
  return project.startsWith("danaco-") ? project : `danaco-${project}`;
}

function sessionProject(ctx: SessionContext, cwd: string, profileName: string): string {
  const root = ctx.serverRoot;
  const path = normalize(cwd || "/").replace(/(.)\/+$/, "$1");
  for (const directory of ["danaco-programs", "danaco-config"])
    if (path === `${root}/${directory}` || path.startsWith(`${root}/${directory}/`)) return directory;
  const escaped = root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`^${escaped}/danaco-projects/([^/]+)`).exec(path);
  if (match && match[1] !== "README.md") return projectNameFromDirectory(match[1] ?? "");
  if (profileName && profileName.includes("/")) {
    const project = projectNameFromDirectory(profileName.split("/", 1)[0] ?? "");
    if (isDirectory(join(root, "danaco-projects", project))) return project;
  }
  return ctx.serverProject;
}

/**
 * Zwraca katalog bazowy i projekt sesji: podagent trafia do katalogu rodzica, sesja konta do domu
 * konta.
 */
function baseDirectory(ctx: SessionContext, account: string, cwd: string, profileName: string): [string, unknown] {
  const parent = ctx.deps.parentSession ?? "";
  if (ctx.deps.subagent === true && SESSION_PATTERN.test(parent)) {
    const parentDirectory = findDirectory(ctx, parent);
    if (parentDirectory) {
      const base = join(parentDirectory, "subagents");
      makedirs(base, 0o2770);
      share(ctx, base, true);
      const data = readJson(join(parentDirectory, "session.json"));
      return [base, "projekt" in data ? data["projekt"] : ctx.serverProject];
    }
  }
  const projectHome = ctx.deps.projectHome ?? "";
  if (projectHome && isDirectory(join(projectHome, "sessions")))
    return [realPath(join(projectHome, "sessions")), sessionProject(ctx, cwd, profileName)];
  const home = ctx.deps.system.homeOf(account);
  if (home === undefined) throw new RuntimeError(`brak konta ${account} w passwd`);
  const sessions = realPath(join(realPath(home), "sessions"));
  if (!isDirectory(sessions)) throw new RuntimeError(`brak ${sessions} (danaco-accounts create ${account})`);
  return [sessions, sessionProject(ctx, cwd, profileName)];
}

function codeCliLabel(ctx: SessionContext): string {
  if (ctx.deps.codeCliLabel !== undefined) return ctx.deps.codeCliLabel;
  const program = realPath(`${ctx.serverRoot}/danaco-services/${CLI_DIRECTORY}/bin/${CLI_DIRECTORY}-production`);
  const version = basename(join(program, ".."));
  return /^[0-9]+(\.[0-9]+)+$/.test(version) ? `Danaco Code CLI ${version}` : "Danaco Code CLI";
}

function goalTemplateText(ctx: SessionContext): string {
  return msg(ctx, "session_hook.goal_placeholder");
}

function stateTemplateText(ctx: SessionContext): string {
  return msg(ctx, "session_hook.state_placeholder");
}

function descriptionTemplate(ctx: SessionContext, directory: string, sid: string, account: string, cwd: string, source: string, name: unknown): string {
  return msg(ctx, "session_hook.readme_template", {
    directory,
    name: name ? String(name) : sid.slice(0, 8),
    account,
    session_id: sid,
    started: teraz(ctx),
    cwd,
    short_id: sid.slice(0, 8),
    marker: TEMPLATE_MARKER,
    goal_placeholder: goalTemplateText(ctx),
    state_placeholder: stateTemplateText(ctx),
    source,
    model_id: MODEL_ID,
    code_cli: codeCliLabel(ctx),
  });
}

function createDirectory(
  ctx: SessionContext,
  event: Record<string, unknown>,
  account: string,
  base: string,
  project: unknown,
  marker: Record<string, string>,
  existing?: string,
): string {
  const sid = String(event["session_id"]);
  const cwd = (event["cwd"] as string) || ctx.deps.cwd;
  const source = (event["transcript_path"] as string) || "";
  const directory = existing ?? join(base, `${today(ctx)}-${sid.slice(0, 8)}`);
  makedirs(join(directory, "work"), 0o2770);
  makedirs(join(directory, "transcript-files"), 0o2770);
  const name = sessionName(ctx, sid, source);
  const session: Record<string, unknown> = {
    session_id: sid,
    konto_zalozenia: account,
    katalog: directory,
    cwd,
    transkrypt_zrodla: { [account]: source },
    nazwa: name,
    utworzono: teraz(ctx),
    ostatnia_aktywnosc: teraz(ctx),
    stan: msg(ctx, "session_hook.state_active"),
    przejecia: [],
    ...marker,
    projekt: project,
    konto: account,
    pid: ctx.deps.parentPid ?? process.ppid,
  };
  if (ctx.deps.subagent === true && ctx.deps.parentSession) session["rodzic"] = ctx.deps.parentSession;
  saveAtomically(join(directory, "session.json"), pythonJsonPretty(session, 1, false));
  const readme = join(directory, "README.md");
  if (!lexists(readme)) saveAtomically(readme, descriptionTemplate(ctx, directory, sid, account, cwd, source, name));
  for (const path of [directory, join(directory, "work"), join(directory, "transcript-files"), join(directory, "session.json"), readme]) share(ctx, path);
  return directory;
}

/** Zakłada katalog sesji pod blokadą, bo zdarzenia tej samej sesji mogą przyjść równolegle. */
function createDirectoryTree(ctx: SessionContext, event: Record<string, unknown>, account: string): string {
  const sid = String(event["session_id"]);
  const cwd = (event["cwd"] as string) || ctx.deps.cwd;
  const marker = ctx.deps.system.marker();
  const [base, project] = baseDirectory(ctx, account, cwd, marker["miejsce"] ?? "");
  const lockPath = join(base, `.creating-${sid.slice(0, 8)}.lock`);
  return flockFileLock.exclusive(lockPath, () => {
    const existing = findDirectory(ctx, sid);
    if (existing && lexists(join(existing, "session.json"))) return existing;
    const created = createDirectory(ctx, event, account, base, project, marker, existing);
    ctx.created.push(created);
    try {
      unlinkSync(lockPath);
    } catch {
      return created;
    }
    return created;
  });
}

// Python czyta plik w trybie tekstowym, więc zamienia końce wierszy na \n i bierze 4096 znaków.
function readTarget(directory: string): string {
  let raw: Buffer;
  try {
    raw = readFileSync(join(directory, TARGET_FILE));
  } catch {
    return "";
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(raw).replace(/\r\n?/g, "\n");
  return pythonStrip(Array.from(text).slice(0, 4096).join(""));
}

/**
 * Uzupełnia przy Stop sekcje README, które mają jeszcze tekst szablonu; treści wpisanej ręcznie
 * nie zmienia.
 */
function completeReadme(ctx: SessionContext, directory: string): void {
  const path = join(directory, "README.md");
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return;
  }
  let updated = text;
  const goal = readTarget(directory);
  if (goal && updated.includes(TEMPLATE_MARKER)) {
    const lines = pythonSplitLines(goal).filter((line) => pythonStrip(line) !== "" && !line.startsWith("#"));
    const summary = Array.from(lines.slice(0, 6).join(" ")).slice(0, 600).join("");
    const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const alternatives = [goalTemplateText(ctx), ...LEGACY_GOAL_TEXTS].map(escape).join("|");
    updated = updated.replace(new RegExp(escape(TEMPLATE_MARKER) + "\\n(?:" + alternatives + ")"), () => `${summary}\n${msg(ctx, "session_hook.goal_from_file")}`);
  }
  const reports = STATE_REPORTS.filter(([name]) => isFile(join(directory, name))).map(([name, key]) => `\`${name}\` (${msg(ctx, key)})`);
  const template = [stateTemplateText(ctx), ...LEGACY_STATE_TEXTS].find((value) => updated.includes(value));
  if (reports.length > 0 && template !== undefined)
    updated = updated.replace(template, () => msg(ctx, "session_hook.state_reports", { reports: reports.join(", ") }));
  if (updated !== text) saveAtomically(path, updated);
}

function takeCwdContext(ctx: SessionContext, directory: string): string {
  const path = join(directory, "hook-state", "cwd.json");
  let flag: unknown;
  try {
    flag = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path)));
    unlinkSync(path);
  } catch {
    return "";
  }
  if (typeof flag !== "object" || flag === null || Array.isArray(flag)) return "";
  const record = flag as Record<string, unknown>;
  if (typeof record["path"] !== "string") return "";
  return msg(ctx, record["home"] ? "directory_change.home_warning" : "directory_change.changed", { path: record["path"] });
}

export { allSessions, completeReadme, createDirectoryTree, findDirectory, readTarget, sessionDirectories, takeCwdContext };
