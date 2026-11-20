// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł testowy: tools/session-ports.
// Odpowiedzialność: testy wywołania przez rejestr narzędzi dostarczania (SendUserMessage, SendFile,
//   SendUserFile), cyklu życia rozmowy (ProposeGoal, WrapUp, EndConversation) i wyzwalaczy zdalnych
//   (RemoteTrigger): obecność w rejestrze wbudowanym, schematy wejścia, skutki uboczne, zgody oraz
//   zachowanie wariantów z portami sesji.
// Zależności: bun:test, tools/registry, tools/trigger/host.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NativeSessions } from "../../src/tools/bridge/session.ts";
import { createBuiltinRegistry, createToolContext, runBuiltinTool, sessionPortTools } from "../../src/tools/registry.ts";
import { ToolRegistry } from "../../src/tools/tool.ts";
import type { PermissionDecision } from "../../src/tools/tool.ts";
import { createTriggerHost } from "../../src/tools/trigger/host.ts";
import type { TriggerEvent } from "../../src/tools/trigger/index.ts";
import type { ListenerBinder } from "../../src/tools/trigger/webhook.ts";

const PORT_TOOLS = ["EndConversation", "ProposeGoal", "RemoteTrigger", "SendFile", "SendUserFile", "SendUserMessage", "WrapUp"];

let dir = "";
let sessions = new NativeSessions();
let registry: ToolRegistry;

function env(extra: Record<string, string> = {}): Record<string, string> {
  return { PATH: "/usr/bin:/bin", HOME: dir, DANACO_DELIVERY_OUTBOX: join(dir, "outbox"), ...extra };
}

function context(behavior: PermissionDecision["behavior"] = "allow", asked: string[] = [], extra: Record<string, string> = {}) {
  return createToolContext({
    env: env(extra),
    cwd: dir,
    signal: new AbortController().signal,
    session: { dir, id: "ports" },
    emit: () => undefined,
    permission: async (request) => (asked.push(`${request.tool}:${request.sideEffects}`), { behavior }),
  });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "danaco-ports-"));
  sessions = new NativeSessions();
  const built = createBuiltinRegistry(env(), sessions);
  if (!built.ok) throw built.error;
  registry = built.value;
});

afterEach(async () => {
  await sessions.shutdownAll("test finished");
  rmSync(dir, { recursive: true, force: true });
});

test("the builtin registry offers every delivery, lifecycle and trigger tool with an object input schema", () => {
  for (const name of PORT_TOOLS) {
    const tool = registry.get(name);
    expect(tool?.name).toBe(name);
    expect(tool?.inputSchema.type).toBe("object");
    expect(tool?.description.length).toBeGreaterThan(0);
  }
});

test("side effects follow the real effect of each tool", () => {
  const effects = Object.fromEntries(PORT_TOOLS.map((name) => [name, registry.get(name)?.sideEffects]));
  expect(effects).toEqual({
    EndConversation: "read",
    ProposeGoal: "read",
    RemoteTrigger: "network",
    SendFile: "write",
    SendUserFile: "write",
    SendUserMessage: "read",
    WrapUp: "read",
  });
});

test("SendUserMessage delivers a view after the gate and is refused when the gate denies", async () => {
  const asked: string[] = [];
  const delivered = await runBuiltinTool(registry, "SendUserMessage", { message: "Gotowe", severity: "success" }, context("allow", asked));
  expect(delivered.ok).toBe(true);
  expect(delivered.ok ? delivered.value.data : undefined).toMatchObject({ delivered: true, severity: "success" });
  const denied = await runBuiltinTool(registry, "SendUserMessage", { message: "Gotowe" }, context("deny", asked));
  expect(denied.ok ? "" : denied.error.code).toBe("permission");
  expect(asked).toEqual(["SendUserMessage:read", "SendUserMessage:read"]);
});

test("SendUserMessage rejects an empty message and a message over the configured limit", async () => {
  const empty = await runBuiltinTool(registry, "SendUserMessage", { message: "  " }, context());
  expect(empty.ok ? "" : empty.error.code).toBe("invalid_argument");
  const long = await runBuiltinTool(registry, "SendUserMessage", { message: "abcdef" }, context("allow", [], { DANACO_DELIVERY_MAX_MESSAGE_CHARS: "5" }));
  expect(long.ok ? "" : long.error.code).toBe("invalid_argument");
});

test("SendFile copies the file to the outbox after a write permission and refuses without it", async () => {
  writeFileSync(join(dir, "raport.txt"), "treść raportu");
  const asked: string[] = [];
  const denied = await runBuiltinTool(registry, "SendFile", { path: "raport.txt" }, context("deny", asked));
  expect(denied.ok ? "" : denied.error.code).toBe("permission");
  expect(existsSync(join(dir, "outbox", "raport.txt"))).toBe(false);
  const sent = await runBuiltinTool(registry, "SendFile", { path: "raport.txt", description: "wynik" }, context("allow", asked));
  expect(sent.ok).toBe(true);
  expect(readFileSync(join(dir, "outbox", "raport.txt"), "utf8")).toBe("treść raportu");
  expect(asked).toEqual(["SendFile:write", "SendFile:write"]);
});

test("SendUserFile refuses a file outside the allowed directories", async () => {
  const outside = mkdtempSync(join(tmpdir(), "danaco-outside-"));
  try {
    writeFileSync(join(outside, "tajne.txt"), "x");
    const refused = await runBuiltinTool(registry, "SendUserFile", { file_path: join(outside, "tajne.txt"), message: "plik" }, context());
    expect(refused.ok).toBe(false);
    expect(existsSync(join(dir, "outbox"))).toBe(false);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

test("ProposeGoal and WrapUp return their data through the registry", async () => {
  const goal = await runBuiltinTool(registry, "ProposeGoal", { goal: "Dodać walidację", success_criteria: ["testy przechodzą"] }, context());
  expect(goal.ok).toBe(true);
  const wrap = await runBuiltinTool(registry, "WrapUp", { summary: "Zrobione", completed: ["a"], remaining: [], artifacts: ["b"] }, context());
  expect(wrap.ok).toBe(true);
  const invalid = await runBuiltinTool(registry, "WrapUp", {}, context());
  expect(invalid.ok ? "" : invalid.error.code).toBe("invalid_argument");
});

test("EndConversation is refused when the switch DANACO_LIFECYCLE_END_ENABLE is off and allowed otherwise", async () => {
  const off = await runBuiltinTool(registry, "EndConversation", { reason: "completed" }, context("allow", [], { DANACO_LIFECYCLE_END_ENABLE: "false" }));
  expect(off.ok ? "" : off.error.code).toBe("disabled");
  const on = await runBuiltinTool(registry, "EndConversation", { reason: "completed", message: "Koniec" }, context());
  expect(on.ok).toBe(true);
  expect(on.ok ? on.value.data : undefined).toMatchObject({ status: "ended", reason: "completed" });
  const unknown = await runBuiltinTool(registry, "EndConversation", { reason: "bored" }, context());
  expect(unknown.ok ? "" : unknown.error.code).toBe("invalid_argument");
});

test("RemoteTrigger lists without a session executor but refuses to create a trigger it could not run", async () => {
  const listed = await runBuiltinTool(registry, "RemoteTrigger", { action: "list" }, context());
  expect(listed.ok).toBe(true);
  const created = await runBuiltinTool(registry, "RemoteTrigger", { action: "create", name: "build", prompt: "Sprawdź build" }, context());
  expect(created.ok ? "" : created.error.code).toBe("trigger_unavailable");
});

test("session port tools route lifecycle signals to the injected sinks", async () => {
  const seen: string[] = [];
  const own = new ToolRegistry();
  for (const tool of sessionPortTools(env(), {
    lifecycle: {
      proposeGoal: { sink: (proposal) => seen.push("goal:" + proposal.goal) },
      wrapUp: { sink: (report) => seen.push("wrap:" + report.summary) },
      endConversation: { sink: (end) => seen.push("end:" + end.reason) },
    },
  }))
    own.register(tool);
  await runBuiltinTool(own, "ProposeGoal", { goal: "Cel" }, context());
  await runBuiltinTool(own, "WrapUp", { summary: "Podsumowanie" }, context());
  await runBuiltinTool(own, "EndConversation", { reason: "user_request" }, context());
  expect(seen).toEqual(["goal:Cel", "wrap:Podsumowanie", "end:user_request"]);
});

test("a trigger host with an executor binds the listener once, runs a delivery and stops the listener", async () => {
  const bound: number[] = [];
  let stopped = 0;
  const binder: ListenerBinder = () => {
    bound.push(1);
    return { port: 4321, stop: () => void (stopped += 1) };
  };
  const events: TriggerEvent[] = [];
  const host = createTriggerHost(env(), { dispatcher: async (event) => void events.push(event), binder });
  const own = new ToolRegistry();
  for (const tool of sessionPortTools(env(), { trigger: host })) own.register(tool);
  const asked: string[] = [];
  const created = await runBuiltinTool(own, "RemoteTrigger", { action: "create", name: "build", prompt: "Sprawdź build" }, context("allow", asked));
  expect(created.ok).toBe(true);
  expect(asked).toEqual(["RemoteTrigger:network"]);
  const data = (created.ok ? created.value.data : {}) as { trigger: { id: string }; secret: string; url: string };
  const second = await runBuiltinTool(own, "RemoteTrigger", { action: "create", name: "deploy", prompt: "Wdróż" }, context());
  expect(second.ok).toBe(true);
  expect(bound.length).toBe(1);
  expect(host.port()).toBe(4321);
  const response = await host.module.handler(new Request(data.url, { method: "POST", headers: { "x-danaco-trigger-secret": data.secret }, body: "ładunek" }));
  expect(response.status).toBeLessThan(300);
  expect(events.map((event) => `${event.trigger.name}:${event.payload}`)).toEqual(["build:ładunek"]);
  await host.stop();
  expect(stopped).toBe(1);
  expect(host.port()).toBeUndefined();
});

test("a listener that cannot be bound fails the create call without leaving a trigger behind", async () => {
  const binder: ListenerBinder = () => {
    throw new Error("EADDRINUSE");
  };
  const host = createTriggerHost(env(), { dispatcher: async () => undefined, binder });
  const own = new ToolRegistry();
  for (const tool of sessionPortTools(env(), { trigger: host })) own.register(tool);
  const created = await runBuiltinTool(own, "RemoteTrigger", { action: "create", name: "build", prompt: "Sprawdź" }, context());
  expect(created.ok ? "" : created.error.code).toBe("listener_unavailable");
  expect(host.module.store.list()).toEqual([]);
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
