// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Polecenia sesji w trakcie rozmowy: wybór sesji do wznowienia, tytuł gałęzi, komunikaty przejścia do
// innej sesji oraz tura w tle w sesji rozwidlonej poleceniem `/fork`.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { EnvSource } from "../config/index.ts";
import { readEngineKeys } from "../engine/keys.ts";
import { readSession, sessionPlace, sessionsOfDirectory, sessionsTitled } from "./locate.ts";
import type { SessionPlace, SessionSummary } from "./locate.ts";
import { diskPorts, openSessionStore } from "./store.ts";

interface SessionListing {
  sessionId: string;
  title: string | undefined;
  lastActivity: number;
}

/** Sesje katalogu roboczego od najnowszej oraz wyszukanie po identyfikatorze, ścieżce albo tytule. */
interface SessionDirectory {
  recent(limit: number): SessionListing[];
  find(value: string): SessionListing[];
  titles(): ReadonlySet<string>;
}

/** Sesje katalogu roboczego, rozwidlenie sesji i tura w tle w sesji rozwidlonej. */
interface SessionSwitcher {
  directory(): SessionDirectory;
  /** Nowa sesja z kopią łańcucha sesji `source` i przejściem `transition` we wpisie `session_start`; zwraca jej identyfikator. */
  fork(source: string, transition: "fork" | "branch"): Promise<string>;
  startTurn(sessionId: string, prompt: string): boolean;
}

/** Skutek polecenia sesji: tekst dla Operatora oraz, przy `open`, przejście do wskazanej sesji. */
interface SwitchOutcome {
  text: string;
  error: boolean;
  open?: { sessionId: string; title?: string };
}

type ResumeChoice = { kind: "text"; text: string; error: boolean } | { kind: "open"; session: SessionListing };

const RESUME_LIST_LIMIT = 20;
const BRANCH_SUFFIX = " (Branch";
const DEFAULT_TITLE = "Conversation";

function listingLine(session: SessionListing): string {
  return "  " + session.sessionId + "  " + (session.title ?? "(untitled)") + "  (" + new Date(session.lastActivity).toISOString() + ")";
}

function notFound(value: string): string {
  return "No conversation found with session ID: " + value;
}

/** `/resume` bez argumentu wypisuje wykaz; argument wskazuje jedną sesję albo kończy się komunikatem. */
function chooseResume(directory: SessionDirectory, value: string | undefined): ResumeChoice {
  if (value === undefined || value.trim() === "") {
    const recent = directory.recent(RESUME_LIST_LIMIT);
    if (recent.length === 0) return { kind: "text", text: "No saved conversations in this directory.", error: false };
    return { kind: "text", text: ["Recent conversations (resume with /resume <id>):", ...recent.map(listingLine)].join("\n"), error: false };
  }
  const found = directory.find(value.trim());
  const only = found[0];
  if (found.length === 1 && only !== undefined) return { kind: "open", session: only };
  if (found.length === 0) return { kind: "text", text: notFound(value.trim()), error: true };
  const lines = found.map((session) => "  " + session.sessionId + "  (modified " + new Date(session.lastActivity).toISOString() + ")");
  return { kind: "text", text: ['"' + value.trim() + '" matches ' + String(found.length) + " sessions. Pass one of these session IDs to disambiguate:", ...lines].join("\n"), error: true };
}

/** Tytuł gałęzi: podany albo tytuł sesji z dopiskiem `(Branch)`, przy zajętym `(Branch N)` od N = 2. */
function branchTitle(base: string | undefined, requested: string | undefined, taken: ReadonlySet<string>): string {
  if (requested !== undefined && requested.trim() !== "") return requested.trim();
  const stem = base === undefined || base.trim() === "" ? DEFAULT_TITLE : base.trim();
  const first = stem + BRANCH_SUFFIX + ")";
  if (!taken.has(first)) return first;
  let number = 2;
  while (taken.has(stem + BRANCH_SUFFIX + " " + String(number) + ")")) number += 1;
  return stem + BRANCH_SUFFIX + " " + String(number) + ")";
}

function resumedText(sessionId: string, title: string | undefined): string {
  return "Resumed session " + sessionId + (title === undefined ? "" : " (" + title + ")") + ".";
}

function forkedText(sessionId: string): string {
  return "Forked conversation into session " + sessionId + ". Resume it with: /resume " + sessionId;
}

function branchedText(title: string, sessionId: string, previous: string): string {
  return 'Branched conversation "' + title + '". You are now in the new branch (session ' + sessionId + "). Use /resume " + previous + " to return to the original, or run danaco-code -r " + previous + " in a new terminal.";
}

function resumeSwitch(switcher: SessionSwitcher, current: string, value: string | undefined): SwitchOutcome {
  const choice = chooseResume(switcher.directory(), value);
  if (choice.kind === "text") return { text: choice.text, error: choice.error };
  if (choice.session.sessionId === current) return { text: "This conversation is already open.", error: false };
  return { text: resumedText(choice.session.sessionId, choice.session.title), error: false, open: { sessionId: choice.session.sessionId } };
}

async function forkSwitch(switcher: SessionSwitcher, current: string, prompt: string | undefined): Promise<SwitchOutcome> {
  const forked = await switcher.fork(current, "fork");
  if (prompt === undefined) return { text: forkedText(forked), error: false };
  const started = switcher.startTurn(forked, prompt);
  const note = started ? "The prompt runs in the forked session in the background." : "The prompt could not be started in the forked session.";
  return { text: forkedText(forked) + "\n" + note, error: !started };
}

async function branchSwitch(switcher: SessionSwitcher, current: string, requested: string | undefined): Promise<SwitchOutcome> {
  const directory = switcher.directory();
  const title = branchTitle(directory.find(current)[0]?.title, requested, directory.titles());
  const branched = await switcher.fork(current, "branch");
  return { text: branchedText(title, branched, current), error: false, open: { sessionId: branched, title } };
}

/** Tura w sesji rozwidlonej biegnie w osobnym procesie Code CLI w trybie wydruku, bez wyjścia na terminal. */
function startForkTurn(sessionId: string, prompt: string, env: EnvSource, cwd: string): boolean {
  const entry = fileURLToPath(new URL("../cli.ts", import.meta.url));
  if (!existsSync(entry)) return false;
  const variables = Object.fromEntries(Object.entries(env).filter((pair): pair is [string, string] => typeof pair[1] === "string"));
  const child = spawn(process.execPath, [entry, "--resume", sessionId, "-p", prompt], { cwd, env: variables, detached: true, stdio: "ignore" });
  child.on("error", () => undefined);
  child.unref();
  return true;
}

function listing(summary: SessionSummary): SessionListing {
  return { sessionId: summary.sessionId, title: summary.title, lastActivity: summary.lastActivity };
}

/** Sesje katalogu roboczego z katalogu `$ROOT`: identyfikator wskazuje jedną sesję, inna wartość tytuł z `/rename`. */
function sessionDirectory(place: SessionPlace, cwd: string): SessionDirectory {
  return {
    recent: (limit) => sessionsOfDirectory(place, cwd).slice(0, limit).map(listing),
    find(value) {
      const named = readSession(place, value);
      return named === undefined ? sessionsTitled(place, cwd, value).map(listing) : [listing(named)];
    },
    titles: () => new Set(sessionsOfDirectory(place, cwd).flatMap((session) => (session.customTitle === undefined ? [] : [session.customTitle]))),
  };
}

/** Polecenia sesji na katalogu sesji Code CLI: rozwidlenie otwiera magazyn sesji z kopią łańcucha i od razu go zamyka. */
function createSessionSwitcher(env: EnvSource, cwd: string): SessionSwitcher {
  const keys = readEngineKeys(env);
  return {
    directory: () => sessionDirectory(sessionPlace(keys), cwd),
    async fork(source, transition) {
      const launch = { kind: "resume" as const, target: { sessionId: source }, fork: true, persist: true };
      const store = await openSessionStore(keys, launch, { env, cwd, model: keys.model, transition, ...diskPorts(keys, env) });
      await store.close();
      return store.id;
    },
    startTurn: (sessionId, prompt) => startForkTurn(sessionId, prompt, env, cwd),
  };
}

export { branchSwitch, branchTitle, chooseResume, createSessionSwitcher, forkSwitch, resumeSwitch, resumedText };
export type { SessionDirectory, SessionListing, SessionSwitcher, SwitchOutcome };
