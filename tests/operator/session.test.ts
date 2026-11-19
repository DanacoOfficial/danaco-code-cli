// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy sesji Operatora na symulowanej sesji: atestacja kanału, kolejka promptów, zatrzymanie zadań w tle, załączniki i głos.

import { afterEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { attestOperatorChannel } from "../../src/operator/signals.ts";
import type { OperatorAttestation } from "../../src/operator/signals.ts";
import type { DeliveryEvent } from "../../src/tools/native/core/index.ts";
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
  return current.until(() => current.client.flatMap((event) => (event.channel === "result" && event.event.id === id ? [event.event] : []))[0]);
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
  expect((await resultOf(current, accepted.id)).is_error).toBe(false);
  expect(current.agent.some((event) => event.id === accepted.id)).toBe(false);
  const rewind = current.native.submit("SessionRewind", { action: "retry", hint: "inaczej" });
  expect(rewind.accepted).toBe(false);
  expect(rewind.text).toContain("operator_required");
  const listed = current.session.call(operator, "SessionRewind", { action: "list" });
  expect((await resultOf(current, listed.id)).is_error).toBe(false);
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
  const control = current.session.services()["sub_assist_main_control"] as import("../../src/tools/native/sub-assist/index.ts").MainControl;
  await control.stopBackground("naruszenie zakresu", { window: "subcor", intervention_id: "intervention-1", agreement_id: null });
  const stopped = await current.until(() => current.agent.find((event) => event.type === "result" && event.id === background.id));
  expect(stopped.type === "result" && stopped.state).toBe("stopped");
  expect((await resultOf(current, queued.id)).is_error).toBe(false);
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
  const voice = current.session.services()["media_voice_agent"] as import("../../src/tools/native/media/ports.ts").VoiceAgentPort;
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

test("voice frames from the client reach the subscribed stream and voice events reach the client", () => {
  const { sim: current } = start();
  const client = current.session.services()["media_voice_client"] as import("../../src/tools/native/media/ports.ts").VoiceClientPort;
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
