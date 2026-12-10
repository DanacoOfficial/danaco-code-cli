// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/conversation/conversation.test.ts
// Responsibility:   Testy narzędzi rozmowy: lista zadań, cel, podsumowanie, zakończenie, wiadomości, pliki, powiadomienia, skrzynka, zgłoszenia jakości i wdrożenie.
// Dependencies:     bun:test; moduły tools/conversation, engine/conversation-ports; pomocnik toolctx.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { askConversationPorts } from "@danaco-code-cli/engine/engine/conversation-ports.ts";
import { CONVERSATION_TOOL_NAMES, conversationTools, postInbox } from "@danaco-code-cli/engine/tools/conversation/index.ts";
import type { ConversationPorts, FeedbackReport, OutgoingMessage, PushRequest } from "@danaco-code-cli/engine/tools/conversation/index.ts";
import type { ToolDefinition } from "@danaco-code-cli/engine/tools/tool.ts";
import { toolContext } from "../toolctx.ts";
import type { TestContext } from "../toolctx.ts";

const directories: string[] = [];

afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function session(): TestContext {
  const dir = mkdtempSync(join(process.env["TMPDIR"] ?? tmpdir(), "danaco-conversation-"));
  directories.push(dir);
  return toolContext({ behavior: "allow" }, { cwd: dir, session: { dir, id: "session-test" } });
}

function tool(name: string, ports: ConversationPorts = {}): ToolDefinition {
  const found = conversationTools(ports).find((item) => item.name === name);
  if (found === undefined) throw new Error("missing tool " + name);
  return found;
}

test("wykaz obejmuje wszystkie narzędzia rozmowy z unikalnymi nazwami", () => {
  expect(CONVERSATION_TOOL_NAMES).toEqual([
    "TodoWrite",
    "ProposeGoal",
    "WrapUp",
    "EndConversation",
    "SendUserMessage",
    "SendUserFile",
    "SendFile",
    "PushNotification",
    "ReadNotifications",
    "FetchInboxMessage",
    "SendFeedback",
    "ShowOnboardingRolePicker",
    "ShareOnboardingGuide",
  ]);
  for (const definition of conversationTools()) {
    expect(definition.description).toContain("# Instrukcje");
    expect(definition.inputSchema.type).toBe("object");
  }
});

test("TodoWrite zastępuje listę, zwraca poprzednią i odrzuca dwie pozycje w toku", async () => {
  const context = session();
  const todo = tool("TodoWrite");
  const first = await todo.run({ todos: [{ content: "Dodać testy", status: "in_progress", activeForm: "Dodawanie testów" }, { content: "Wydać", status: "pending" }] }, context);
  expect(first.text).toContain("0/2");
  expect(first.text).toContain("[>] Dodawanie testów");
  const second = await todo.run({ todos: [{ content: "Dodać testy", status: "completed" }, { content: "Wydać", status: "completed" }] }, context);
  expect((second.data as { oldTodos: unknown[] }).oldTodos).toHaveLength(2);
  expect(second.text).toContain("Wszystkie pozycje wykonane");
  expect(JSON.parse(readFileSync(join(context.session.dir, "conversation", "todos.json"), "utf8"))).toHaveLength(2);
  await expect(todo.run({ todos: [{ content: "A", status: "in_progress" }, { content: "B", status: "in_progress" }] }, context)).rejects.toThrow(/Only one todo/);
  await expect(todo.run({ todos: [{ content: "A", status: "done" }] }, context)).rejects.toThrow(/status must be one of/);
  await expect(todo.run({ todos: [{ content: "A", status: "pending" }, { content: "A", status: "pending" }] }, context)).rejects.toThrow(/Duplicate/);
});

test("ProposeGoal: decyzja Operatora ustawia cel, odrzucony cel nie wraca, brak portu daje pending", async () => {
  const context = session();
  const set: string[] = [];
  let answer = true;
  const ports: ConversationPorts = { decideGoal: async () => answer, setGoal: (goal) => void set.push(goal) };
  const accepted = await tool("ProposeGoal", ports).run({ goal: "Testy sdk przechodzą", criteria: ["bun test kończy się kodem 0"] }, context);
  expect((accepted.data as { status: string }).status).toBe("accepted");
  expect(set).toEqual(["Testy sdk przechodzą"]);
  expect(JSON.parse(readFileSync(join(context.session.dir, "conversation", "goal.json"), "utf8")).goal).toBe("Testy sdk przechodzą");
  answer = false;
  const rejected = await tool("ProposeGoal", ports).run({ goal: "Przepisać silnik" }, context);
  expect((rejected.data as { status: string }).status).toBe("rejected");
  await expect(tool("ProposeGoal", ports).run({ goal: "Przepisać silnik" }, context)).rejects.toThrow(/already rejected/);
  const pending = await tool("ProposeGoal").run({ goal: "Inny cel" }, session());
  expect((pending.data as { status: string }).status).toBe("pending");
  expect(pending.text).toContain("/goal");
});

test("port pytań rozstrzyga cel i rolę przez AskUserQuestion", async () => {
  const context = session();
  const ports = askConversationPorts(async (questions) => ({ answers: [{ header: questions[0]?.header ?? "", selected: [questions[0]?.header === "Cel" ? "Przyjmij" : "DevOps"] }] }));
  const goal = await tool("ProposeGoal", ports).run({ goal: "Wydanie 1.1.1" }, context);
  expect((goal.data as { status: string }).status).toBe("accepted");
  const role = await tool("ShowOnboardingRolePicker", ports).run({}, context);
  expect(role.text).toContain("devops");
  const again = await tool("ShowOnboardingRolePicker", ports).run({}, context);
  expect((again.data as { asked: boolean }).asked).toBe(false);
  expect(askConversationPorts(undefined)).toEqual({});
});

test("WrapUp zapisuje podsumowanie Markdown z sekcjami", async () => {
  const context = session();
  const result = await tool("WrapUp").run({ summary: "Dodano narzędzia rozmowy", completed: ["TodoWrite", "WrapUp"], remaining: ["testy E2E"], next_steps: [] }, context);
  const path = (result.data as { path: string }).path;
  const body = readFileSync(path, "utf8");
  expect(body).toContain("# Podsumowanie");
  expect(body).toContain("## Wykonane\n\n- TodoWrite\n- WrapUp");
  expect(body).toContain("## Pozostałe");
  expect(body).not.toContain("## Następne kroki");
  expect((result.data as { counts: Record<string, number> }).counts).toEqual({ completed: 2, remaining: 1, next_steps: 0, files: 0 });
});

test("EndConversation wywołuje port, zapisuje stan i odrzuca ponowne zakończenie", async () => {
  const context = session();
  const ended: string[] = [];
  const end = tool("EndConversation", { end: (request) => void ended.push(request.reason) });
  const result = await end.run({ reason: "task_complete", message: "Gotowe." }, context);
  expect(ended).toEqual(["task_complete"]);
  expect(result.text).toContain("Host zamknie rozmowę");
  await expect(end.run({ reason: "other" }, context)).rejects.toThrow(/already ended/);
  await expect(tool("EndConversation").run({ reason: "bored" }, session())).rejects.toThrow(/reason must be one of/);
  const open = await tool("EndConversation").run({ reason: "user_request" }, session());
  expect(open.text).toContain("rozmowa pozostaje otwarta");
});

test("SendUserMessage i SendUserFile kopiują pliki do skrzynki nadawczej i doręczają portem", async () => {
  const context = session();
  const delivered: OutgoingMessage[] = [];
  const ports: ConversationPorts = { deliver: (message) => void delivered.push(message) };
  writeFileSync(join(context.cwd, "raport.txt"), "wynik 1");
  const message = await tool("SendUserMessage", ports).run({ message: "Testy przeszły", attachments: ["raport.txt"], proactive: true }, context);
  expect(delivered[0]?.proactive).toBe(true);
  const copy = delivered[0]?.files[0] ?? "";
  writeFileSync(join(context.cwd, "raport.txt"), "wynik 2");
  expect(readFileSync(copy, "utf8")).toBe("wynik 1");
  expect((message.data as { delivered: boolean }).delivered).toBe(true);
  const file = await tool("SendUserFile", ports).run({ path: join(context.cwd, "raport.txt"), caption: "Raport" }, context);
  expect(delivered[1]?.kind).toBe("file");
  expect(delivered[1]?.recipient).toBe("user");
  expect(file.text).toContain("doręczono");
  await expect(tool("SendUserFile", ports).run({ path: "brak.txt" }, context)).rejects.toThrow(/File not found/);
  await expect(tool("SendUserFile", ports).run({ path: context.cwd }, context)).rejects.toThrow(/Not a regular file/);
  const offline = await tool("SendUserMessage").run({ message: "Bez hosta" }, session());
  expect(offline.text).toContain("host nie doręcza");
});

test("SendFile wymaga poprawnego odbiorcy", async () => {
  const context = session();
  writeFileSync(join(context.cwd, "a.txt"), "a");
  const delivered: OutgoingMessage[] = [];
  await tool("SendFile", { deliver: (message) => void delivered.push(message) }).run({ path: "a.txt", recipient: "agent:3" }, context);
  expect(delivered[0]?.recipient).toBe("agent:3");
  await expect(tool("SendFile").run({ path: "a.txt", recipient: "ktokolwiek" }, context)).rejects.toThrow(/recipient must be/);
});

test("PushNotification sprawdza adres i doręcza portem", async () => {
  const pushed: PushRequest[] = [];
  const result = await tool("PushNotification", { push: (item) => void pushed.push(item) }).run({ title: "Build gotowy", body: "1.1.1", priority: "high", url: "https://example.com/r" }, session());
  expect(pushed[0]?.priority).toBe("high");
  expect(result.text).toContain("wysłano");
  await expect(tool("PushNotification").run({ title: "x", body: "y", url: "http://insecure" }, session())).rejects.toThrow(/https/);
  const local = await tool("PushNotification").run({ title: "x", body: "y" }, session());
  expect(local.text).toContain("host nie wysyła");
});

test("ReadNotifications i FetchInboxMessage czytają skrzynkę zasilaną przez host", async () => {
  const context = session();
  postInbox(context.session.dir, { kind: "notification", from: "trigger:deploy", title: "Wdrożenie", text: "zakończone", files: [] });
  postInbox(context.session.dir, { kind: "notification", from: "cron", title: "", text: "kopia gotowa", files: [] });
  const first = postInbox(context.session.dir, { kind: "message", from: "telefon", title: "", text: "Sprawdź logi", files: ["/tmp/log.txt"] });
  postInbox(context.session.dir, { kind: "message", from: "telefon", title: "", text: "I wyślij raport", files: [] });
  const notifications = await tool("ReadNotifications").run({ limit: 1 }, context);
  expect((notifications.data as { notifications: unknown[]; unread: number }).unread).toBe(1);
  const rest = await tool("ReadNotifications").run({}, context);
  expect(rest.text).toContain("kopia gotowa");
  const empty = await tool("ReadNotifications").run({}, context);
  expect(empty.text).toBe("Brak powiadomień.");
  const all = await tool("ReadNotifications").run({ unread_only: false, mark_read: false }, context);
  expect((all.data as { notifications: unknown[] }).notifications).toHaveLength(2);
  const message = await tool("FetchInboxMessage").run({}, context);
  expect((message.data as { message: { id: string }; unread: number }).message.id).toBe(first);
  expect((message.data as { unread: number }).unread).toBe(1);
  expect(message.text).toContain("/tmp/log.txt");
  await tool("FetchInboxMessage").run({}, context);
  const none = await tool("FetchInboxMessage").run({}, context);
  expect((none.data as { message: unknown }).message).toBeNull();
  const byId = await tool("FetchInboxMessage").run({ id: first }, context);
  expect(byId.text).toContain("Sprawdź logi");
  await expect(tool("FetchInboxMessage").run({ id: "msg-none" }, context)).rejects.toThrow(/No inbox message/);
});

test("SendFeedback zapisuje zgłoszenie bez poświadczeń i przekazuje je portem", async () => {
  const context = session();
  const reports: FeedbackReport[] = [];
  const result = await tool("SendFeedback", { feedback: (report) => { reports.push(report); return "remote-7"; } }).run(
    { category: "destructive_actions", severity: "high", summary: "Usunięto build bez zgody", details: "token=abc123secret", evidence: ["work-12", "ghp_aaaaaaaaaaaaaaaaaaaaaaaa"] },
    context,
  );
  expect(result.text).toContain("remote-7");
  expect(reports[0]?.details).toBe("token=[REDACTED]");
  expect(reports[0]?.evidence).toEqual(["work-12", "[REDACTED]"]);
  expect(reports[0]?.session).toBe("session-test");
  expect(readFileSync(join(context.session.dir, "conversation", "feedback.jsonl"), "utf8")).not.toContain("abc123secret");
  await expect(tool("SendFeedback").run({ category: "other", summary: "x" }, context)).rejects.toThrow(/details is required/);
  await expect(tool("SendFeedback").run({ category: "slow", summary: "x" }, context)).rejects.toThrow(/category must be one of/);
  const failing = await tool("SendFeedback", { feedback: () => { throw new Error("brama niedostępna"); } }).run({ category: "looping", summary: "Pętla" }, context);
  expect(failing.text).toContain("wysyłka nieudana: brama niedostępna");
});

test("ShowOnboardingRolePicker bez portu zwraca unavailable; ShareOnboardingGuide zapisuje i doręcza przewodnik", async () => {
  await expect(tool("ShowOnboardingRolePicker").run({}, session())).rejects.toThrow(/not available/);
  await expect(tool("ShowOnboardingRolePicker", { pickRole: async () => "x" }).run({ roles: [{ id: "A B", label: "x" }, { id: "b", label: "y" }] }, session())).rejects.toThrow(/must match/);
  const context = session();
  const delivered: OutgoingMessage[] = [];
  const result = await tool("ShareOnboardingGuide", { deliver: (message) => void delivered.push(message) }).run(
    { title: "Pierwsze kroki: Łódź", role: "devops", sections: [{ heading: "Uruchomienie", body: "danaco-code w katalogu projektu." }] },
    context,
  );
  const path = (result.data as { path: string }).path;
  expect(path.endsWith("pierwsze-kroki-lodz.md")).toBe(true);
  expect(existsSync(path)).toBe(true);
  expect(readFileSync(path, "utf8")).toContain("## Uruchomienie");
  expect(delivered[0]?.files).toEqual([path]);
  await expect(tool("ShareOnboardingGuide").run({ title: "x", sections: [] }, context)).rejects.toThrow(/sections must be/);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
