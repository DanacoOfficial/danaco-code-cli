// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cloud/device.test.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Testy sesji sterowanej zdalnie: urządzenie rejestruje się w kanałach bramy konta, a podstawiony klient „telefonu” uruchamia nową sesję, przejmuje trwającą sesję lokalną, wysyła wiadomości, zatwierdza działania i zgłasza obecność. Testy sprawdzają także odmowy i brak punktu bramy.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CloudUnavailableError, PENDING_ELEMENTS } from "@danaco-code-cli/engine/cloud/endpoint.ts";
import { startDeviceChannel } from "@danaco-code-cli/engine/cloud/device.ts";
import type { DeviceHandle } from "@danaco-code-cli/engine/cloud/device.ts";
import { eventually, fakeSessionFactory, startGateway } from "./support/helpers.ts";
import type { Started } from "./support/helpers.ts";

let started: Started | undefined;
let handle: DeviceHandle | undefined;
let cwd = "";

afterEach(async () => {
  await handle?.stop();
  handle = undefined;
  await started?.gateway.stop();
  started = undefined;
  if (cwd !== "") rmSync(cwd, { recursive: true, force: true });
  cwd = "";
});

/** Ta funkcja rejestruje urządzenie testowe w bramie i zwraca jego uchwyt. */
async function registerDevice(maxSessions = 4): Promise<DeviceHandle> {
  cwd = mkdtempSync(join(tmpdir(), "danaco-device-"));
  handle = await startDeviceChannel({
    api: started!.client(),
    factory: fakeSessionFactory,
    version: "test",
    log: () => undefined,
    name: "telefon-test",
    defaultCwd: cwd,
    maxSessions,
    pollWaitMs: 50,
    worker: { pollWaitMs: 100, heartbeatMs: 40 },
    localSessions: () => [{ localSessionId: "local-1", title: "Naprawa testów", cwd: "/projekt", updatedAt: "2026-11-21T10:00:00.000Z" }],
  });
  return handle;
}

/** Ta funkcja zwraca teksty odpowiedzi asystenta zebrane w zdarzeniach sesji. */
function replies(sessionId: string): string[] {
  return started!.gateway.sessions.get(sessionId)!.events.flatMap((event) => {
    const message = event.payload["message"] as { content?: { text?: string }[] } | undefined;
    return event.kind === "output" && event.payload["type"] === "assistant" ? (message?.content ?? []).map((block) => block.text ?? "") : [];
  });
}

test("the device registers under the account and appears as an environment and a channel", async () => {
  started = startGateway();
  const device = await registerDevice();
  const phone = started.client();
  const channels = await phone.listChannels();
  expect(channels).toHaveLength(1);
  expect(channels[0]).toMatchObject({ id: device.channelId, name: "telefon-test", state: "online", environmentId: device.environmentId });
  const environments = await phone.listEnvironments();
  expect(environments.environments.find((environment) => environment.id === device.environmentId)).toMatchObject({ kind: "device", name: "telefon-test" });
  const channel = started.gateway.channels.get(device.channelId)!;
  expect(channel.localSessions).toEqual([{ local_session_id: "local-1", title: "Naprawa testów", cwd: "/projekt", updated_at: "2026-11-21T10:00:00.000Z" }]);
});

test("the phone starts a new session on the device and drives it with messages, approvals and presence", async () => {
  started = startGateway();
  const device = await registerDevice();
  const phone = started.client();
  const session = await phone.createSession({ environmentId: device.environmentId, clientId: "phone-1", prompt: "z telefonu", model: "model-x" });
  await eventually(() => replies(session.id).includes("echo: z telefonu"), "odpowiedź na wiadomość z telefonu");
  const channel = started.gateway.channels.get(device.channelId)!;
  expect(channel.acks).toEqual([expect.objectContaining({ status: "accepted" })]);
  expect(device.activeSessions()).toEqual([session.id]);

  const init = started.gateway.sessions.get(session.id)!.events.find((event) => event.payload["subtype"] === "init")!.payload;
  expect(init["cwd"]).toContain("danaco-device-");
  expect((init["spec"] as Record<string, unknown>)["model"]).toBe("model-x");

  await phone.sendPresence(session.id, { clientId: "phone-1", kind: "phone", connectedAt: "2026-11-21T10:00:00.000Z" });
  expect(started.gateway.sessions.get(session.id)!.presence.get("phone-1")).toMatchObject({ kind: "phone" });
  await phone.sendPresence(session.id, { clientId: "phone-1", clear: true });
  expect(started.gateway.sessions.get(session.id)!.presence.has("phone-1")).toBe(false);

  await phone.sendMessage(session.id, { clientId: "phone-1", clientMessageId: "m1", text: "narzędzie:pwd" });
  await eventually(() => started!.gateway.sessions.get(session.id)!.events.some((event) => (event.payload["request"] as { subtype?: string } | undefined)?.subtype === "can_use_tool"), "żądanie uprawnienia");
  await phone.sendApproval(session.id, { clientId: "phone-1", requestId: "zadanie-1", behavior: "deny", message: "nie teraz" });
  await eventually(() => replies(session.id).includes("wynik: deny"), "wynik po odmowie");
  await phone.interrupt(session.id, "phone-1");
  await eventually(() => replies(session.id).includes("przerwano"), "przerwanie tury");

  await phone.archiveSession(session.id);
  await eventually(() => device.activeSessions().length === 0, "zakończenie sesji po archiwizacji");
});

test("the phone takes over a running local session and the earlier binding is released", async () => {
  started = startGateway();
  const device = await registerDevice();
  const phone = started.client();
  const first = await phone.createSession({ environmentId: device.environmentId, clientId: "phone-1", prompt: "pierwsza", resumeLocalSessionId: "local-1" });
  await eventually(() => replies(first.id).includes("echo: pierwsza"), "pierwsza odpowiedź");
  const init = started.gateway.sessions.get(first.id)!.events.find((event) => event.payload["subtype"] === "init")!.payload;
  expect((init["spec"] as Record<string, unknown>)["resumeLocalSessionId"]).toBe("local-1");

  const second = await phone.createSession({ environmentId: device.environmentId, clientId: "phone-2", prompt: "przejęta", resumeLocalSessionId: "local-1" });
  await eventually(() => replies(second.id).includes("echo: przejęta"), "odpowiedź po przejęciu");
  expect(device.activeSessions()).toEqual([second.id]);
  expect(started.gateway.sessions.get(first.id)!.workerStates).toContain("stopped");
});

test("the device refuses a session above its capacity and reports a missing working directory", async () => {
  started = startGateway();
  const device = await registerDevice(1);
  const phone = started.client();
  const first = await phone.createSession({ environmentId: device.environmentId, clientId: "phone-1", prompt: "a" });
  await eventually(() => replies(first.id).includes("echo: a"), "pierwsza sesja");
  await phone.createSession({ environmentId: device.environmentId, clientId: "phone-1", prompt: "b" });
  const channel = started.gateway.channels.get(device.channelId)!;
  await eventually(() => channel.acks.some((ack) => ack.status === "refused"), "odmowa ponad pojemność");
  await phone.createSession({ environmentId: device.environmentId, clientId: "phone-1", cwd: join(cwd, "nie-ma-takiego-katalogu") });
  await eventually(() => channel.acks.some((ack) => ack.status === "failed"), "błąd katalogu roboczego");
  expect(channel.acks.find((ack) => ack.status === "failed")?.reason).toContain("nie istnieje");
});

test("stopping the device ends its sessions and deregisters the channel", async () => {
  started = startGateway();
  const device = await registerDevice();
  const phone = started.client();
  const session = await phone.createSession({ environmentId: device.environmentId, clientId: "phone-1", prompt: "x" });
  await eventually(() => replies(session.id).includes("echo: x"), "sesja w toku");
  await device.stop();
  handle = undefined;
  expect(started.gateway.channels.get(device.channelId)!.state).toBe("offline");
  expect(started.gateway.sessions.get(session.id)!.workerStates).toContain("stopped");
});

test("registering the device without the channels endpoint gives the pending message", async () => {
  started = startGateway();
  started.gateway.disabledPrefixes.add("/v1/code/channels");
  const failure = await registerDevice().catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(CloudUnavailableError);
  expect((failure as Error).message).toBe(`usługa niedostępna (do dokończenia): ${PENDING_ELEMENTS.channels}`);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
