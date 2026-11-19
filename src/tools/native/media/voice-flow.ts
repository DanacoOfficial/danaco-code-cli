// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import { concat, encodeChunk, encodeWav } from "./audio.ts";
import type { MediaBackends, Pcm } from "./backends/types.ts";
import { writeArea } from "./common.ts";
import { phonemize } from "./phonemes.ts";
import type { InputFrame, VoiceAgentPort, VoiceClientPort } from "./ports.ts";
import { SPEECH_RATE } from "./read-media.ts";
import type { MediaSettings } from "./settings.ts";
import { UtteranceCapture } from "./voice-input.ts";
import type { CaptureEnd } from "./voice-input.ts";
import type { VoiceLink } from "./voice-store.ts";

type Target = "input" | "send" | "talk";

interface SpeakOptions {
  voice: string;
  rate: number;
  /** Wysyła fragmenty dźwięku klientowi do odtworzenia. */
  playback: boolean;
}

interface Spoken {
  path: string;
  seconds: number;
  sentences: number;
  interrupted: boolean;
}

interface Heard {
  text: string;
  seconds: number;
  end: CaptureEnd;
}

/** Długość fragmentu dźwięku wysyłanego klientowi. */
const OUTPUT_CHUNK_MS = 250;

function sendAudio(link: VoiceLink, audio: Pcm, last: boolean): void {
  const size = Math.max(1, Math.round((audio.rate * OUTPUT_CHUNK_MS) / 1000));
  for (let start = 0; start < audio.samples.length; start += size) {
    const end = Math.min(audio.samples.length, start + size);
    link.emit({ type: "audio", session: link.session.id, seq: link.nextSequence(), rate: audio.rate, data: encodeChunk(audio.samples.subarray(start, end)), last: last && end === audio.samples.length });
  }
}

/**
 * Syntezuje tekst zdanie po zdaniu: każde zdanie trafia do klienta zaraz po wytworzeniu,
 * a `interrupted` przerywa odczyt przed następnym zdaniem. Całość zapisuje jako plik WAV sesji.
 */
async function speak(context: ToolContext, link: VoiceLink, backends: MediaBackends, text: string, options: SpeakOptions, interrupted: () => boolean = () => false): Promise<Spoken> {
  const sentences = phonemize(text);
  if (sentences.length === 0) throw new ToolError("empty_text", "Tekst do odczytu nie zawiera słów.");
  const voice = await backends.voice();
  const parts: Float32Array[] = [];
  let rate = 0;
  let stopped = false;
  for (const [index, sentence] of sentences.entries()) {
    if (context.signal.aborted || interrupted()) {
      stopped = true;
      break;
    }
    if (sentences.length > 1) context.emit("Synteza: zdanie " + (index + 1) + " z " + sentences.length);
    const audio = await voice.synthesize({ sentences: [sentence], voice: options.voice, rate: options.rate });
    rate = audio.rate;
    parts.push(audio.samples);
    if (options.playback && link.connected) sendAudio(link, audio, index === sentences.length - 1);
  }
  const samples = concat(parts);
  const path = writeArea(context, "voice/" + link.session.id + "-" + context.call.id + "-" + (link.session.turns + 1) + ".wav", encodeWav({ samples, rate: rate || 22_050 }));
  return { path, seconds: rate > 0 ? samples.length / rate : 0, sentences: parts.length, interrupted: stopped };
}

/** Zbieranie wypowiedzi z transkrypcją częściową wysyłaną klientowi w trakcie mowy. */
function capture(context: ToolContext, link: VoiceLink, backends: MediaBackends, settings: MediaSettings, silenceMs: number, target: Target): UtteranceCapture {
  let busy = false;
  return new UtteranceCapture({
    rate: SPEECH_RATE,
    silenceMs,
    maxMs: settings.talkMaxUtteranceMs,
    partialMs: settings.partialMs,
    onPartial: (audio) => {
      if (busy || context.signal.aborted) return;
      busy = true;
      void backends
        .speech()
        .then((speech) => speech.transcribe(audio))
        .then((result) => link.emit({ type: "transcript", session: link.session.id, final: false, text: result.text, target }))
        .catch(() => undefined)
        .finally(() => (busy = false));
    },
  });
}

/** Zwraca powód końca wypowiedzi; brak mowy przez czas bezczynności albo zatrzymanie zadania kończy zbieranie. */
async function utteranceEnd(context: ToolContext, heard: UtteranceCapture, idleMs: number): Promise<CaptureEnd> {
  const cancelIdle = context.clock.setTimeout(() => {
    if (!heard.started) heard.finish("timeout");
  }, idleMs);
  const stop = (): void => heard.finish("stopped");
  context.signal.addEventListener("abort", stop, { once: true });
  if (context.signal.aborted) stop();
  try {
    return await heard.done;
  } finally {
    cancelIdle();
    context.signal.removeEventListener("abort", stop);
  }
}

async function recognize(link: VoiceLink, backends: MediaBackends, heard: UtteranceCapture, end: CaptureEnd, target: Target): Promise<Heard> {
  const audio = heard.audio();
  link.state("recognizing");
  const text = audio.samples.length === 0 ? "" : (await (await backends.speech()).transcribe(audio)).text;
  if (text !== "") link.emit({ type: "transcript", session: link.session.id, final: true, text, target });
  return { text, seconds: audio.samples.length / audio.rate, end };
}

/** Dyktowanie ze strumienia klienta: jedna wypowiedź z transkrypcją częściową i końcową. */
async function listenStream(context: ToolContext, link: VoiceLink, backends: MediaBackends, client: VoiceClientPort, stream: string, settings: MediaSettings, target: Target): Promise<Heard> {
  const heard = capture(context, link, backends, settings, settings.talkSilenceMs, target);
  const leave = client.subscribe(stream, (frame) => heard.feed(frame));
  try {
    link.state("listening");
    return await recognize(link, backends, heard, await utteranceEnd(context, heard, settings.talkIdleMs), target);
  } finally {
    leave();
  }
}

interface TalkOptions extends SpeakOptions {
  stream: string;
  silenceMs: number;
}

interface TalkOutcome {
  turns: number;
  end: string;
  lastReply: string;
  lastPath: string;
}

/** Kieruje ramki klienta do bieżącego odbiorcy: zbierania wypowiedzi albo czuwania w czasie odczytu. */
class FrameRouter {
  current: (frame: InputFrame) => void = () => undefined;
  ended = false;

  receive(frame: InputFrame): void {
    if (frame.type === "end") this.ended = true;
    this.current(frame);
  }
}

interface Turn {
  reply: string;
  spoken: Spoken;
  cause: "speech" | "client" | null;
}

/** Tura rozmowy po rozpoznaniu wypowiedzi: wiadomość do agenta, odpowiedź, odczyt z czuwaniem na przerwanie. */
async function replyTurn(context: ToolContext, link: VoiceLink, backends: MediaBackends, agent: VoiceAgentPort, text: string, options: SpeakOptions, barge: UtteranceCapture | null = null, router: FrameRouter | null = null): Promise<Turn> {
  link.state("thinking");
  await agent.message(text);
  const reply = await agent.reply(context.signal);
  link.emit({ type: "reply", session: link.session.id, text: reply });
  link.state("speaking");
  let cause: Turn["cause"] = null;
  if (router !== null && barge !== null) {
    router.current = (frame) => {
      if (frame.type === "interrupt") cause ??= "client";
      barge.feed(frame);
      if (barge.started) cause ??= "speech";
    };
  }
  const spoken = await speak(context, link, backends, reply, options, () => cause !== null);
  if (cause !== null) link.emit({ type: "interrupted", session: link.session.id, reason: cause });
  link.turn();
  return { reply, spoken, cause };
}

/**
 * Rozmowa głosowa w strumieniu: wypowiedź → wiadomość do agenta → odczyt odpowiedzi, w pętli do
 * końca strumienia, bezczynności albo zatrzymania. Mowa Operatora w czasie odczytu przerywa odczyt
 * i staje się następną wypowiedzią.
 */
async function talkStream(context: ToolContext, link: VoiceLink, backends: MediaBackends, client: VoiceClientPort, agent: VoiceAgentPort, settings: MediaSettings, options: TalkOptions): Promise<TalkOutcome> {
  const router = new FrameRouter();
  const leave = client.subscribe(options.stream, (frame) => router.receive(frame));
  const outcome: TalkOutcome = { turns: 0, end: "stopped", lastReply: "", lastPath: "" };
  let pending: UtteranceCapture | null = null;
  try {
    while (!context.signal.aborted && !router.ended) {
      const heard: UtteranceCapture = pending ?? capture(context, link, backends, settings, options.silenceMs, "talk");
      pending = null;
      router.current = (frame) => heard.feed(frame);
      link.state("listening");
      const result = await recognize(link, backends, heard, await utteranceEnd(context, heard, settings.talkIdleMs), "talk");
      outcome.end = result.end;
      if (result.end === "timeout" || result.end === "stopped") break;
      if (result.text === "") continue;
      const barge = capture(context, link, backends, settings, options.silenceMs, "talk");
      const turn = await replyTurn(context, link, backends, agent, result.text, options, barge, router);
      Object.assign(outcome, { turns: outcome.turns + 1, lastReply: turn.reply, lastPath: turn.spoken.path });
      if (turn.cause === "speech") pending = barge;
    }
    if (router.ended) outcome.end = "end";
    return outcome;
  } finally {
    leave();
  }
}

export { capture, listenStream, replyTurn, speak, talkStream, utteranceEnd };
export type { Heard, SpeakOptions, Spoken, TalkOptions, TalkOutcome, Target };
