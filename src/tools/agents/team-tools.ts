// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Narzędzia zespołu: TeamCreate, TeamTeardown i TeamStatus działają na tym samym pliku `zespol.json`
// co hook /team (odczyt jego formatu, zapis zgodnego dokumentu), z okresem parkowania po rozwiązaniu.

import { randomBytes } from "node:crypto";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { flatSchema, numberArgument, requirePermission, textArgument } from "./common.ts";
import { buildCreateDoc, isActive, nodeTeamIo, parkExpired, projectTeamState, readTeamSettings, teamFilePath, teardownDoc, TeamStore } from "../../agents/team.ts";
import type { CreateInput, NativeTeamDoc, RoleInput, TeamSettings } from "../../agents/team.ts";
import { keyValue, panel, viewModel, withId } from "../../view/index.ts";
import type { KeyValueEntry } from "../../view/index.ts";
import type { TeamState } from "../../agents/shared-types.ts";

const DEFAULT_ROLES = ["researcher", "executor", "controller", "debugger"];
const BUDGET_DEFAULT = 30;
const BUDGET_MAX = 1000;
const NAME_MAX = 120;
const TASK_MAX = 4000;
const NOTES_MAX = 2000;

interface TeamRuntime {
  settings: TeamSettings;
  store: TeamStore;
  path: string;
}

function teamRuntimeOf(context: ToolContext): TeamRuntime {
  return { settings: readTeamSettings(context.env), store: new TeamStore(nodeTeamIo()), path: teamFilePath(context.session.dir) };
}

function newTeamId(): string {
  return Buffer.from(randomBytes(4)).toString("hex");
}

/** Lista nazw ról z wejścia; brak daje zestaw domyślny. */
function roleNames(input: Record<string, unknown>): string[] {
  const value = input["roles"];
  if (value === undefined || value === null) return [...DEFAULT_ROLES];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.trim().length === 0))
    throw new ToolError("invalid_argument", "Field roles must be a list of non-empty strings.");
  return (value as string[]).map((item) => item.trim());
}

function roleMap(names: string[]): Record<string, RoleInput> {
  const roles: Record<string, RoleInput> = {};
  for (const name of names) roles[name] = { label: name, type: name };
  return roles;
}

/** Widok zespołu z pól stanu i członków. */
function teamView(state: TeamState, stateLabel: string): ReturnType<typeof viewModel> {
  const entries: KeyValueEntry[] = [
    { key: "team", value: state.name },
    { key: "state", value: stateLabel },
    { key: "budget", value: state.budgetUsd.toFixed(2) + " USD" },
    { key: "members", value: String(state.members.length) },
  ];
  for (const member of state.members) entries.push({ key: member.name, value: member.role + " (" + member.state + ")" });
  return viewModel(withId(keyValue(entries), "team"));
}

function reactivationBlock(doc: NativeTeamDoc, nowMs: number): void {
  if (isActive(doc)) throw new ToolError("conflict", "A team is already active in this session (" + projectTeamState(doc).name + ").", "Tear it down first with TeamTeardown.");
  if (!parkExpired(doc, nowMs)) throw new ToolError("conflict", "The previous team is still parked; try again after the park timeout.", "Wait for the park window to pass.");
}

/** Wykonanie `TeamCreate`. */
async function runTeamCreate(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const runtime = teamRuntimeOf(context);
  const name = textArgument(input, "team_name", true, 1, NAME_MAX);
  const budgetUsd = numberArgument(input, "budget_usd", BUDGET_DEFAULT, 0, BUDGET_MAX, false);
  const task = textArgument(input, "task", false, 0, TASK_MAX);
  const notes = textArgument(input, "notes", false, 0, NOTES_MAX);
  const names = roleNames(input);
  await requirePermission(context, "TeamCreate", "write", input, runtime.path);
  const nowMs = context.clock.now();
  const existing = runtime.store.readDoc(runtime.path);
  if (existing !== null) reactivationBlock(existing, nowMs);
  const create: CreateInput = { name, session: context.session.id, cwd: context.cwd, budgetUsd, task, notes, roles: roleMap(names), id: newTeamId() };
  const doc = buildCreateDoc(create, new Date(nowMs).toISOString());
  runtime.store.writeDoc(runtime.path, doc);
  const state = projectTeamState(doc);
  return { view: teamView(state, "active"), data: { team: state, file: runtime.path }, text: "Team " + name + " created with " + String(names.length) + " roles and a budget of " + budgetUsd.toFixed(2) + " USD." };
}

/** Wykonanie `TeamTeardown`. */
async function runTeamTeardown(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const runtime = teamRuntimeOf(context);
  await requirePermission(context, "TeamTeardown", "write", input, runtime.path);
  const nowMs = context.clock.now();
  const doc = runtime.store.readDoc(runtime.path);
  if (doc === null) throw new ToolError("not_found", "No team exists in this session.", "Create one with TeamCreate.");
  if (!isActive(doc)) {
    const parked = projectTeamState(doc);
    return { view: teamView(parked, "stopped"), data: { team: parked, alreadyStopped: true }, text: "The team " + parked.name + " was already stopped." };
  }
  const stopped = teardownDoc(doc, new Date(nowMs).toISOString(), nowMs, runtime.settings.TEARDOWN_PARK_MS);
  runtime.store.writeDoc(runtime.path, stopped);
  const state = projectTeamState(stopped);
  return { view: teamView(state, "stopped"), data: { team: state, parkUntil: stopped.park_until }, text: "Team " + state.name + " torn down; it stays parked for " + String(Math.round(runtime.settings.TEARDOWN_PARK_MS / 1000)) + " s." };
}

/** Wykonanie `TeamStatus`. */
async function runTeamStatus(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const runtime = teamRuntimeOf(context);
  await requirePermission(context, "TeamStatus", "read", input, runtime.path);
  const doc = runtime.store.readDoc(runtime.path);
  if (doc === null) return { view: viewModel(withId(panel("Team", "No team in this session."), "team")), data: { team: null }, text: "No team in this session." };
  const state = projectTeamState(doc);
  return { view: teamView(state, isActive(doc) ? "active" : "stopped"), data: { team: state, active: isActive(doc) }, text: "Team " + state.name + " is " + (isActive(doc) ? "active" : "stopped") + " with " + String(state.members.length) + " members." };
}

function teamCreateTool(): ToolDefinition {
  return {
    name: "TeamCreate",
    title: "Create a role team",
    description: "Creates a team of role agents for this session on the shared zespol.json state. The main session coordinates the team; roles default to researcher, executor, controller and debugger.\n\n# Instructions\n- team_name labels the team; roles narrows the role set; budget_usd caps the shared budget.\n- A team already active (or still parked after a teardown) blocks a new one until it is released.\n\nExample: team_name \"review\", roles [\"researcher\", \"controller\"], budget_usd 12.",
    inputSchema: flatSchema({
      team_name: { type: "string", minLength: 1, maxLength: NAME_MAX, description: "Team label. Default: none (required)." },
      roles: { type: "array", items: { type: "string", minLength: 1 }, description: "Role names for the team. Default: researcher, executor, controller, debugger." },
      budget_usd: { type: "number", minimum: 0, maximum: BUDGET_MAX, description: "Shared budget in USD. Default: " + String(BUDGET_DEFAULT) + "." },
      task: { type: "string", maxLength: TASK_MAX, description: "Team task for the coordinator. Default: empty." },
      notes: { type: "string", maxLength: NOTES_MAX, description: "Extra notes for the team. Default: empty." },
    }, ["team_name"]),
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: runTeamCreate,
  };
}

function teamTeardownTool(): ToolDefinition {
  return {
    name: "TeamTeardown",
    title: "Tear down the team",
    description: "Tears down the session team and keeps it parked for the teardown park timeout before a new team can start.\n\n# Instructions\n- Use it when the team finished its work; the state is marked stopped and parked.\n- An already stopped team is reported without change.\n\nExample: call without arguments.",
    inputSchema: flatSchema({}, []),
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: runTeamTeardown,
  };
}

function teamStatusTool(): ToolDefinition {
  return {
    name: "TeamStatus",
    title: "Team status",
    description: "Reads the session team state: name, budget and members with their roles and states.\n\nExample: call without arguments.",
    inputSchema: flatSchema({}, []),
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: runTeamStatus,
  };
}

function teamTools(): ToolDefinition[] {
  return [teamCreateTool(), teamTeardownTool(), teamStatusTool()];
}

export { teamTools, teamCreateTool, teamTeardownTool, teamStatusTool, runTeamCreate, runTeamTeardown, runTeamStatus, roleNames, roleMap, newTeamId, reactivationBlock };
export type { TeamRuntime };
