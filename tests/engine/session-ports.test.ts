// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł testowy: engine/session-ports.
// Odpowiedzialność: testy osiągalności z sesji narzędzi dostarczania, cyklu życia rozmowy i wyzwalaczy
//   zdalnych: sesja bez portów oferuje je w wariancie domyślnym, a sesja z portami hosta wiąże sygnały
//   narzędzi z odbiorcami hosta i zatrzymuje odbiornik webhooków przy zamknięciu.
// Zależności: bun:test, sesja Code CLI, rejestr narzędzi, moduł wyzwalaczy zdalnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { afterEach, beforeEach, expect, test } from "bun:test";
import { createEngine } from "../../src/engine/index.ts";
import { createToolContext, runBuiltinTool } from "../../src/tools/registry.ts";
import { createTriggerHost } from "../../src/tools/trigger/host.ts";
import type { EngineHooks } from "../../src/hooks/engine-hooks.ts";
import { openSandbox } from "../session/cli-runner.ts";
import type { SessionSandbox } from "../session/cli-runner.ts";

const PORT_TOOLS = ["EndConversation", "ProposeGoal", "RemoteTrigger", "SendFile", "SendUserFile", "SendUserMessage", "WrapUp"];

let sandbox: SessionSandbox;

beforeEach(() => {
  sandbox = openSandbox();
});

afterEach(() => {
  sandbox.close();
});

function quietHooks(): EngineHooks {
  const hooks = {
    delivered: async () => [],
    registry: {},
    bind: () => {},
    run: async () => ({ notices: [], contexts: [], action: "allow" }),
    prompt: async (text: string) => ({ blocked: false, content: text }),
    wrapExecute: (execute: unknown) => execute,
    permissionRequest: async () => undefined,
    variables: () => ({}),
    attachTranscript: () => {},
  };
  return hooks as unknown as EngineHooks;
}

test("a session without host ports still offers the delivery, lifecycle and trigger tools in their default variants", async () => {
  const engine = await createEngine({ env: sandbox.env, cwd: sandbox.cwd, permission: async () => ({ behavior: "allow" }), hooks: quietHooks() });
  try {
    for (const name of PORT_TOOLS) expect(engine.toolNames).toContain(name);
  } finally {
    await engine.close("test finished");
  }
});

test("a session with host ports routes lifecycle signals to the host and stops the trigger listener when it closes", async () => {
  const seen: string[] = [];
  let stopped = 0;
  const trigger = createTriggerHost(sandbox.env, {
    dispatcher: async () => undefined,
    binder: () => ({ port: 1, stop: () => void (stopped += 1) }),
  });
  const engine = await createEngine({
    env: sandbox.env,
    cwd: sandbox.cwd,
    permission: async () => ({ behavior: "allow" }),
    hooks: quietHooks(),
    lifecycle: { endConversation: { sink: (end) => seen.push("end:" + end.reason) }, wrapUp: { sink: (report) => seen.push("wrap:" + report.summary) } },
    trigger,
  });
  try {
    const context = createToolContext({ env: sandbox.env, cwd: sandbox.cwd, signal: new AbortController().signal, session: engine.session, emit: () => {}, permission: async () => ({ behavior: "allow" }) });
    expect((await runBuiltinTool(engine.tools, "WrapUp", { summary: "Gotowe" }, context)).ok).toBe(true);
    expect((await runBuiltinTool(engine.tools, "EndConversation", { reason: "completed" }, context)).ok).toBe(true);
    const created = await runBuiltinTool(engine.tools, "RemoteTrigger", { action: "create", name: "build", prompt: "Sprawdź build" }, context);
    expect(created.ok).toBe(true);
    expect(trigger.port()).toBe(1);
    expect(seen).toEqual(["wrap:Gotowe", "end:completed"]);
  } finally {
    await engine.close("test finished");
  }
  expect(stopped).toBe(1);
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
