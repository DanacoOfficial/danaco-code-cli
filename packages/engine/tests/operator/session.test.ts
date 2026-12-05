// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/operator/session.test.ts
// Responsibility:   Testy sesji Operatora na symulowanej sesji: atestacja kanału, kolejka promptów, zatrzymanie zadań w tle, załączniki, głos i zamknięcie sesji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { OperatorSessions } from "@danaco-code-cli/engine/operator/session.ts";
import { attestOperatorChannel } from "@danaco-code-cli/engine/operator/signals.ts";
import type { LoopPort, OperatorAttestation } from "@danaco-code-cli/engine/operator/signals.ts";
import type { DeliveryEvent } from "@danaco-code-cli/engine/tools/native/core/index.ts";
import type { Native } from "@danaco-code-cli/engine/tools/native/index.ts";
import { SERVICES as ASSIST_SERVICES } from "@danaco-code-cli/engine/tools/native/sub-assist/index.ts";
import type { MainControl } from "@danaco-code-cli/engine/tools/native/sub-assist/index.ts";
import { simulate, turnSignals } from "./support.ts";
import type { Simulated } from "./support.ts";

let sim: Simulated | undefined;

afterEach(async () => {
  await sim?.close();
  sim = undefined;
});

function start(): { sim: Simulated; operator: OperatorAttestation } {
  sim = simulate();
  return { sim, operator: attestOperatorChannel("terminal") };
}

function resultOf(current: Simulated, id: string | null) {
  return current.result(id);
}

function operatorMessages(current: Simulated): DeliveryEvent[] {
  return current.agent.filter((event) => event.type === "operator");
}

test("the Operator role comes only from an attested channel, never from a forged object or a model call", async () => {
  const { sim: current, operator } = start();
  const forged = JSON.parse(JSON.stringify(operator)) as OperatorAttestation;
  expect(() => current.session.call(forged, "PromptQuery", { action: "add", content: "x" })).toThrow("attested Operator channel");
  expect(() => current.session.assistant({ channel: "terminal" }, "subprom", { action: "open" })).toThrow("attested Operator channel");
  const foreign = current.session.call(operator, "Bash", { command: "true" });
  expect(foreign.accepted).toBe(false);
  expect(foreign.text).toContain("nie jest poleceniem Operatora");
  const model = current.native.submit("PromptQuery", { action: "add", content: "od modelu" });
  const denied = await current.until(() => current.agent.find((event) => event.type === "result" && event.id === model.id));
  expect(denied.text).toContain("operator_required");
  const accepted = current.session.call(operator, "PromptQuery", { action: "add", content: "od Operatora" });
  expect(accepted.accepted).toBe(true);
  expect((await resultOf(current, accepted.id)).isError).toBe(false);
  expect(current.agent.some((event) => event.id === accepted.id)).toBe(false);
  const rewind = current.native.submit("SessionRewind", { action: "retry", hint: "inaczej" });
  expect(rewind.accepted).toBe(false);
  expect(rewind.text).toContain("operator_required");
  const listed = current.session.call(operator, "SessionRewind", { action: "list" });
  expect((await resultOf(current, listed.id)).isError).toBe(false);
});

test("a queue change by the Operator is reported with the idle state of the main agent and stays out of the agent context", async () => {
  const { sim: current, operator } = start();
  const changes: boolean[] = [];
  current.session.onQueueChange((idle) => void changes.push(idle));
  const turn = turnSignals(1);
  for (const signal of turn.start("start")) current.session.accept(signal);
  const during = current.session.call(operator, "PromptQuery", { action: "add", content: "w trakcie tury" });
  await resultOf(current, during.id);
  current.session.accept(turn.end("raport"));
  const after = current.session.call(operator, "PromptQuery", { action: "add", content: "w bezczynności" });
  await resultOf(current, after.id);
  expect(changes).toEqual([false, true]);
  expect(operatorMessages(current)).toHaveLength(0);
  const released = await current.native.promptRelease.turnEnded({ turn_id: "t1", final_report: true });
  expect(released.released?.content).toBe("w trakcie tury");
  expect((await current.until(() => operatorMessages(current)[0])).text).toContain("w trakcie tury");
});

test("stopping background work on behalf of an assistant leaves Operator work untouched", async () => {
  const { sim: current, operator } = start();
  const background = current.native.submit("Bash", { command: "head -c 4000000000 /dev/urandom | md5sum" });
  await current.until(() => (current.native.executor.work(background.id ?? "")?.state === "running" ? true : undefined));
  const queued = current.session.call(operator, "PromptQuery", { action: "list" });
  const control = current.session.services()["sub_assist_main_control"] as import("@danaco-code-cli/engine/tools/native/sub-assist/index.ts").MainControl;
  await control.stopBackground("naruszenie zakresu", { window: "subcor", intervention_id: "intervention-1", agreement_id: null, rule_id: null, basis: "polecenie Operatora" });
  const stopped = await current.until(() => current.agent.find((event) => event.type === "result" && event.id === background.id));
  expect(stopped.type === "result" && stopped.state).toBe("stopped");
  expect((await resultOf(current, queued.id)).isError).toBe(false);
});

test("a file attached by the Operator reaches the agent as an Operator event and the window as attach events", async () => {
  const { sim: current, operator } = start();
  const file = join(current.dir, "notatka.txt");
  writeFileSync(file, "treść notatki\n");
  const receipt = current.session.call(operator, "SessionAttach", { action: "add", paths: [file] });
  expect(receipt.accepted).toBe(true);
  const announced = await current.until(() => operatorMessages(current)[0]);
  expect(announced.text).toContain("Operator załączył plik");
  expect(announced.type === "operator" && announced.data).toMatchObject({ kind: "operator_attachment" });
  expect(current.agent.some((event) => event.type === "result" && event.id === receipt.id)).toBe(false);
  expect(current.client.some((event) => event.channel === "attach" && event.event.type === "stored")).toBe(true);
});

test("the voice agent port sends the transcript as an Operator message and resolves with the reply of the finished turn", async () => {
  const { sim: current } = start();
  const voice = current.session.services()["media_voice_agent"] as import("@danaco-code-cli/engine/tools/native/media/ports.ts").VoiceAgentPort;
  expect(voice.lastReply()).toBeNull();
  await voice.message("otwórz plik");
  expect(current.loop.messages).toEqual([{ text: "otwórz plik", origin: { source: "voice" } }]);
  const pending = voice.reply(new AbortController().signal);
  const turn = turnSignals(1);
  for (const signal of turn.start("otwórz plik")) current.session.accept(signal);
  current.session.accept(turn.end("przerwano", "aborted"));
  expect(voice.lastReply()).toBeNull();
  current.session.accept(turn.end("plik otwarty"));
  expect(await pending).toBe("plik otwarty");
  expect(voice.lastReply()).toBe("plik otwarty");
  const aborted = new AbortController();
  const rejected = voice.reply(aborted.signal);
  aborted.abort();
  await expect(rejected).rejects.toThrow("przerwano");
});

test("a closed Operator session never calls its native tools provider, so no intervention or Operator call reopens the closed tools session", async () => {
  const sessions = new OperatorSessions();
  const session = sessions.for("/closed-session");
  let provided = 0;
  const provider = (): Native | undefined => {
    provided += 1;
    return undefined;
  };
  const loop: LoopPort = { message: () => undefined, stopTurn: () => undefined, context: () => ({ conversation: [], cwd: "/", tasks: [], instructions: "" }) };
  session.connect({ loop, native: provider });
  const control = session.services()[ASSIST_SERVICES.mainControl] as MainControl;
  sessions.close("/closed-session");
  session.connect({ native: provider });
  await control.stopBackground("ocena po zamknięciu", { window: "subcor", intervention_id: "intervention-1", agreement_id: null, rule_id: null, basis: "polecenie Operatora" });
  const receipt = session.call(attestOperatorChannel("terminal"), "PromptQuery", { action: "list" });
  expect(receipt).toMatchObject({ accepted: false, state: "rejected" });
  expect(session.services()[ASSIST_SERVICES.mainControl]).toBeUndefined();
  expect(provided).toBe(0);
  expect(sessions.get("/closed-session")).toBeUndefined();
  expect(sessions.for("/closed-session")).not.toBe(session);
});

test("voice frames from the client reach the subscribed stream and voice events reach the client", () => {
  const { sim: current } = start();
  const client = current.session.services()["media_voice_client"] as import("@danaco-code-cli/engine/tools/native/media/ports.ts").VoiceClientPort;
  const frames: unknown[] = [];
  const stop = client.subscribe("stream-1", (frame) => void frames.push(frame));
  expect(current.session.voiceFrame("stream-1", { type: "end" })).toBe(true);
  expect(current.session.voiceFrame("other", { type: "end" })).toBe(false);
  stop();
  expect(current.session.voiceFrame("stream-1", { type: "end" })).toBe(false);
  client.emit({ type: "state", session: "voice-1", state: "listening" });
  expect(frames).toEqual([{ type: "end" }]);
  expect(current.client).toContainEqual({ channel: "voice", event: { type: "state", session: "voice-1", state: "listening" } });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
