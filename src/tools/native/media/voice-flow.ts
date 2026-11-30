// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: voice-flow (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł realizuje przebiegi interakcji głosowej: syntezę i odczyt tekstu zdanie
//   po zdaniu, zbieranie i rozpoznawanie wypowiedzi ze strumienia, pojedynczą turę rozmowy oraz
//   ciągłą rozmowę głosową z przerywaniem odczytu mową Operatora.
// Zależności: klasa błędu i typ `ToolContext` z sektora rdzenia, moduły `audio`, `common`,
//   `phonemes`, `read-media`, `voice-input`, `voice-store`, `settings`, porty głosowe oraz
//   definicje backendów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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

/**
 * Przeznaczenie rozpoznanej treści: pole czatu, wiadomość Operatora albo tura rozmowy głosowej.
 */
type Target = "input" | "send" | "talk";

/**
 * Opcje odczytu tekstu. Pola określają identyfikator głosu, tempo mowy oraz znacznik wysyłania
 * fragmentów dźwięku klientowi do odtworzenia.
 */
interface SpeakOptions {
  voice: string;
  rate: number;
  /** Wysyła fragmenty dźwięku klientowi do odtworzenia. */
  playback: boolean;
}

/**
 * Wynik odczytu tekstu. Pola określają ścieżkę nagrania, czas trwania w sekundach, liczbę
 * odczytanych zdań oraz znacznik przerwania odczytu.
 */
interface Spoken {
  path: string;
  seconds: number;
  sentences: number;
  interrupted: boolean;
}

/**
 * Wynik rozpoznania wypowiedzi. Pola określają rozpoznany tekst, czas trwania w sekundach oraz
 * przyczynę zakończenia zbierania wypowiedzi.
 */
interface Heard {
  text: string;
  seconds: number;
  end: CaptureEnd;
}

/** Długość fragmentu dźwięku wysyłanego klientowi w milisekundach. */
const OUTPUT_CHUNK_MS = 250;

/**
 * Wysyła dźwięk klientowi w kolejnych fragmentach o stałej długości, oznaczając fragment końcowy.
 *
 * @param link Łącze sesji głosowej, przez które wysyłane są zdarzenia dźwięku.
 * @param audio Dźwięk do wysłania wraz z częstotliwością próbkowania.
 * @param last Znacznik, czy wysyłany dźwięk jest ostatnią częścią odczytu.
 * @returns Brak wartości; funkcja wysyła zdarzenia dźwięku do klienta.
 */
function sendAudio(link: VoiceLink, audio: Pcm, last: boolean): void {
  const size = Math.max(1, Math.round((audio.rate * OUTPUT_CHUNK_MS) / 1000));
  for (let start = 0; start < audio.samples.length; start += size) {
    const end = Math.min(audio.samples.length, start + size);
    link.emit({ type: "audio", session: link.session.id, seq: link.nextSequence(), rate: audio.rate, data: encodeChunk(audio.samples.subarray(start, end)), last: last && end === audio.samples.length });
  }
}

/**
 * Syntezuje i odczytuje tekst zdanie po zdaniu: każde zdanie trafia do klienta zaraz po
 * wytworzeniu, a warunek przerwania kończy odczyt przed następnym zdaniem; całość zostaje
 * zapisana jako plik WAV w obszarze roboczym sesji.
 *
 * @param context Kontekst narzędzia udostępniający sygnał przerwania, zapis oraz zgłaszanie postępu.
 * @param link Łącze sesji głosowej.
 * @param backends Zestaw backendów przetwarzania udostępniający syntezę mowy.
 * @param text Tekst do odczytu.
 * @param options Opcje odczytu: głos, tempo oraz wysyłanie dźwięku klientowi.
 * @param interrupted Funkcja zwracająca znacznik żądania przerwania odczytu.
 * @returns Wynik odczytu wraz ze ścieżką nagrania oraz znacznikiem przerwania.
 * @throws ToolError, gdy tekst do odczytu nie zawiera słów.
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

/**
 * Tworzy mechanizm zbierania wypowiedzi, który w trakcie mowy wysyła klientowi transkrypcję
 * częściową.
 *
 * @param context Kontekst narzędzia udostępniający sygnał przerwania.
 * @param link Łącze sesji głosowej, przez które wysyłana jest transkrypcja częściowa.
 * @param backends Zestaw backendów przetwarzania udostępniający model mowy.
 * @param settings Konfiguracja narzędzi mediów, w tym limity czasu wypowiedzi.
 * @param silenceMs Czas ciszy kończący wypowiedź w milisekundach.
 * @param target Przeznaczenie rozpoznanej treści.
 * @returns Mechanizm zbierania pojedynczej wypowiedzi.
 */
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

/**
 * Oczekuje na zakończenie zbierania wypowiedzi i zwraca jego przyczynę; brak mowy przez czas
 * bezczynności albo zatrzymanie zadania kończy zbieranie.
 *
 * @param context Kontekst narzędzia udostępniający zegar oraz sygnał przerwania.
 * @param heard Mechanizm zbierania wypowiedzi.
 * @param idleMs Czas bezczynności w milisekundach kończący oczekiwanie przy braku mowy.
 * @returns Przyczyna zakończenia zbierania wypowiedzi.
 */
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

/**
 * Rozpoznaje zebraną wypowiedź i wysyła transkrypcję końcową klientowi.
 *
 * @param link Łącze sesji głosowej.
 * @param backends Zestaw backendów przetwarzania udostępniający model mowy.
 * @param heard Mechanizm zbierania wypowiedzi z zebranym dźwiękiem.
 * @param end Przyczyna zakończenia zbierania wypowiedzi.
 * @param target Przeznaczenie rozpoznanej treści.
 * @returns Wynik rozpoznania wypowiedzi.
 */
async function recognize(link: VoiceLink, backends: MediaBackends, heard: UtteranceCapture, end: CaptureEnd, target: Target): Promise<Heard> {
  const audio = heard.audio();
  link.state("recognizing");
  const text = audio.samples.length === 0 ? "" : (await (await backends.speech()).transcribe(audio)).text;
  if (text !== "") link.emit({ type: "transcript", session: link.session.id, final: true, text, target });
  return { text, seconds: audio.samples.length / audio.rate, end };
}

/**
 * Prowadzi dyktowanie ze strumienia klienta: zbiera jedną wypowiedź wraz z transkrypcją częściową
 * i końcową.
 *
 * @param context Kontekst narzędzia.
 * @param link Łącze sesji głosowej.
 * @param backends Zestaw backendów przetwarzania.
 * @param client Port klienta udostępniający strumień dźwięku.
 * @param stream Identyfikator strumienia dźwięku.
 * @param settings Konfiguracja narzędzi mediów.
 * @param target Przeznaczenie rozpoznanej treści.
 * @returns Wynik rozpoznania wypowiedzi.
 */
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

/**
 * Opcje rozmowy głosowej rozszerzające opcje odczytu o identyfikator strumienia oraz czas ciszy
 * kończący wypowiedź.
 */
interface TalkOptions extends SpeakOptions {
  stream: string;
  silenceMs: number;
}

/**
 * Wynik rozmowy głosowej. Pola określają liczbę tur, przyczynę zakończenia, ostatnią odpowiedź
 * agenta oraz ścieżkę ostatniego nagrania.
 */
interface TalkOutcome {
  turns: number;
  end: string;
  lastReply: string;
  lastPath: string;
}

/**
 * Kieruje ramki strumienia klienta do bieżącego odbiorcy: zbierania wypowiedzi albo czuwania
 * w czasie odczytu, odnotowując koniec strumienia.
 */
class FrameRouter {
  current: (frame: InputFrame) => void = () => undefined;
  ended = false;

  /**
   * Przyjmuje kolejną ramkę strumienia i przekazuje ją bieżącemu odbiorcy, odnotowując koniec
   * strumienia.
   *
   * @param frame Ramka strumienia wejściowego.
   * @returns Brak wartości; funkcja przekazuje ramkę bieżącemu odbiorcy.
   */
  receive(frame: InputFrame): void {
    if (frame.type === "end") this.ended = true;
    this.current(frame);
  }
}

/**
 * Wynik pojedynczej tury rozmowy. Pola określają odpowiedź agenta, wynik jej odczytu oraz
 * przyczynę przerwania odczytu albo jej brak.
 */
interface Turn {
  reply: string;
  spoken: Spoken;
  cause: "speech" | "client" | null;
}

/**
 * Przeprowadza turę rozmowy po rozpoznaniu wypowiedzi: przekazuje wiadomość agentowi, odbiera jego
 * odpowiedź i odczytuje ją, czuwając nad przerwaniem odczytu mową Operatora albo żądaniem klienta.
 *
 * @param context Kontekst narzędzia udostępniający sygnał przerwania.
 * @param link Łącze sesji głosowej.
 * @param backends Zestaw backendów przetwarzania.
 * @param agent Port agenta prowadzącego rozmowę.
 * @param text Rozpoznana treść wypowiedzi przekazywana agentowi.
 * @param options Opcje odczytu odpowiedzi.
 * @param barge Mechanizm zbierania mowy przerywającej odczyt albo wartość `null`.
 * @param router Mechanizm kierowania ramek strumienia albo wartość `null`.
 * @returns Wynik tury rozmowy wraz z odpowiedzią agenta oraz przyczyną przerwania odczytu.
 */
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
 * Prowadzi ciągłą rozmowę głosową w strumieniu: rozpoznaje wypowiedź, przekazuje ją agentowi oraz
 * odczytuje odpowiedź, powtarzając ten cykl do końca strumienia, bezczynności albo zatrzymania;
 * mowa Operatora w czasie odczytu przerywa odczyt i staje się następną wypowiedzią.
 *
 * @param context Kontekst narzędzia udostępniający sygnał przerwania.
 * @param link Łącze sesji głosowej.
 * @param backends Zestaw backendów przetwarzania.
 * @param client Port klienta udostępniający strumień dźwięku.
 * @param agent Port agenta prowadzącego rozmowę.
 * @param settings Konfiguracja narzędzi mediów.
 * @param options Opcje rozmowy głosowej.
 * @returns Wynik rozmowy wraz z liczbą tur oraz przyczyną zakończenia.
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
