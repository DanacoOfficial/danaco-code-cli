// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
//
// Moduł testowy: lifecycle
// Odpowiedzialność: Testy weryfikują narzędzia cyklu życia rozmowy: walidację wejścia, widoki,
//   porty hosta, limit długości z konfiguracji DANACO_* oraz rejestrację w rejestrze narzędzi.
// Zależności: bun:test, moduł lifecycle oraz moduł kontekstu narzędzi.
// Autor: Danaco Official — Danaco Agent
// Wersja: 1.0.0
// Licencja: Własnościowa, Danaco Official.

import { expect, test } from "bun:test";
import {
  END_CONVERSATION,
  LIFECYCLE_TEXT_LIMIT_ENV,
  PROPOSE_GOAL,
  WRAP_UP,
  createEndConversationTool,
  createProposeGoalTool,
  createWrapUpTool,
  lifecycleTools,
  registerLifecycle,
  resolveTextLimit,
} from "../../../src/tools/lifecycle/index.ts";
import type { ConversationEnd, GoalProposal, WrapUpReport } from "../../../src/tools/lifecycle/index.ts";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import { toolContext } from "../toolctx.ts";

test("ProposeGoal przekazuje propozycję do portu i zwraca status proposed", async () => {
  const captured: GoalProposal[] = [];
  const tool = createProposeGoalTool({ sink: (proposal) => captured.push(proposal) });
  const result = await tool.run({ goal: "  Dodać walidację  ", rationale: "Brak kontroli wejścia", success_criteria: ["testy przechodzą", "  "] }, toolContext());
  const data = result.data as Record<string, unknown>;
  expect(data["status"]).toBe("proposed");
  expect(data["goal"]).toBe("Dodać walidację");
  expect(data["success_criteria"]).toEqual(["testy przechodzą"]);
  expect(captured).toHaveLength(1);
  expect(captured[0]?.rationale).toBe("Brak kontroli wejścia");
  expect(result.text).toContain("Dodać walidację");
  expect(result.view.root.kind).toBe("panel");
});

test("ProposeGoal odrzuca pusty cel i nieprawidłowe kryteria", async () => {
  const tool = createProposeGoalTool();
  await expect(tool.run({ goal: "   " }, toolContext())).rejects.toThrow(/goal/);
  await expect(tool.run({ goal: "x", success_criteria: "nie lista" }, toolContext())).rejects.toThrow(/array/);
  await expect(tool.run({ goal: "x", success_criteria: [1] }, toolContext())).rejects.toThrow(/string/);
  await expect(tool.run({ goal: "x", rationale: 5 }, toolContext())).rejects.toThrow(/rationale/);
  const excessiveItems = Array.from({ length: 33 }, () => "a");
  await expect(tool.run({ goal: "x", success_criteria: excessiveItems }, toolContext())).rejects.toThrow(/32 items/);
});

test("ProposeGoal bez portu zwraca wynik bez rationale", async () => {
  const result = await createProposeGoalTool().run({ goal: "Cel" }, toolContext());
  expect((result.data as Record<string, unknown>)["rationale"]).toBeNull();
});

test("WrapUp przekazuje podsumowanie do portu i pomija puste listy w widoku", async () => {
  const captured: WrapUpReport[] = [];
  const tool = createWrapUpTool({ sink: (report) => captured.push(report) });
  const result = await tool.run({ summary: "Gotowe", completed: ["a", "b"], artifacts: ["moduł"] }, toolContext());
  const data = result.data as Record<string, unknown>;
  expect(data["status"]).toBe("wrapped_up");
  expect(data["remaining"]).toEqual([]);
  expect(captured[0]?.completed).toEqual(["a", "b"]);
  expect(JSON.stringify(result.view)).toContain("- a");
  expect(JSON.stringify(result.view)).not.toContain("Pozostało");
  expect(result.text).toBe("WrapUp: Gotowe");
});

test("WrapUp odrzuca pusty summary", async () => {
  await expect(createWrapUpTool().run({ summary: "" }, toolContext())).rejects.toThrow(/summary/);
  await expect(createWrapUpTool().run({}, toolContext())).rejects.toThrow(/summary/);
});

test("EndConversation przekazuje sygnał do portu i waliduje powód", async () => {
  const captured: ConversationEnd[] = [];
  const tool = createEndConversationTool({ sink: (end) => captured.push(end) });
  const result = await tool.run({ reason: "completed", message: " Do widzenia " }, toolContext());
  expect((result.data as Record<string, unknown>)["status"]).toBe("ended");
  expect(captured[0]).toEqual({ reason: "completed", message: "Do widzenia" });
  expect(result.text).toContain("completed");
  await expect(tool.run({ reason: "nieznany" }, toolContext())).rejects.toThrow(/reason/);
  const withoutMessage = await tool.run({ reason: "blocked" }, toolContext());
  expect((withoutMessage.data as Record<string, unknown>)["message"]).toBeNull();
});

test("limit długości pola jest odczytywany ze zmiennej DANACO_LIFECYCLE_TEXT_LIMIT", async () => {
  const context = toolContext(undefined, { env: { [LIFECYCLE_TEXT_LIMIT_ENV]: "5" } });
  await expect(createProposeGoalTool().run({ goal: "za długi cel" }, context)).rejects.toThrow(/5 characters/);
  const accepted = await createProposeGoalTool().run({ goal: "cel" }, context);
  expect((accepted.data as Record<string, unknown>)["goal"]).toBe("cel");
});

test("resolveTextLimit stosuje wartość domyślną dla wartości niepoprawnych", () => {
  expect(resolveTextLimit({})).toBe(2000);
  expect(resolveTextLimit({ [LIFECYCLE_TEXT_LIMIT_ENV]: "abc" })).toBe(2000);
  expect(resolveTextLimit({ [LIFECYCLE_TEXT_LIMIT_ENV]: "0" })).toBe(2000);
  expect(resolveTextLimit({ [LIFECYCLE_TEXT_LIMIT_ENV]: "99999" })).toBe(2000);
  expect(resolveTextLimit({ [LIFECYCLE_TEXT_LIMIT_ENV]: " 300 " })).toBe(300);
});

test("lifecycleTools zwraca trzy narzędzia gotowe do rejestracji i wywołania przez rejestr", async () => {
  const tools = lifecycleTools();
  expect(tools.map((tool) => tool.name)).toEqual([PROPOSE_GOAL, WRAP_UP, END_CONVERSATION]);
  const registry = new ToolRegistry();
  registerLifecycle(registry);
  expect(registry.names()).toEqual([END_CONVERSATION, PROPOSE_GOAL, WRAP_UP]);
  expect(() => registerLifecycle(registry)).toThrow(/already registered/);
  const called = await registry.call(PROPOSE_GOAL, { goal: "Cel", nieznane: 1 }, toolContext());
  expect(called.ok).toBe(false);
  const valid = await registry.call(WRAP_UP, { summary: "Koniec" }, toolContext());
  expect(valid.ok).toBe(true);
});

// Copyright (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; kopiowanie, modyfikowanie i redystrybucja wymagają pisemnej zgody Danaco Official.
// Wsparcie: support@danaco-group.pl
// Koniec pliku: lifecycle (testy)
