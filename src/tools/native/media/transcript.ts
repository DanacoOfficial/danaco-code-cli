// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolContext } from "../core/index.ts";
import { slice, splitAtSilence } from "./audio.ts";
import type { MediaBackends, Pcm, SpeechToken } from "./backends/types.ts";
import { formatSeconds } from "./common.ts";
import { detectLanguage } from "./language.ts";
import type { LanguageGuess } from "./language.ts";

interface Word {
  text: string;
  startS: number;
  endS: number;
  confidence: number;
}

interface Segment {
  startS: number;
  endS: number;
  text: string;
}

interface Transcript {
  text: string;
  durationS: number;
  words: Word[];
  segments: Segment[];
  language: LanguageGuess;
  confidence: number;
  /** `true`, gdy praca została zatrzymana przed końcem nagrania. */
  partial: boolean;
}

/** Przerwa między słowami, po której zaczyna się nowy odcinek. */
const SEGMENT_GAP_S = 1;
const SEGMENT_MAX_CHARS = 200;

/** Składa słowa z jednostek modelu; jednostka zaczynająca się od odstępu otwiera słowo. */
function tokensToWords(tokens: SpeechToken[], offsetS: number): Word[] {
  const words: Word[] = [];
  for (const token of tokens) {
    const last = words[words.length - 1];
    const text = token.text.trim();
    if (text === "") continue;
    if (last === undefined || token.text.startsWith(" ") || token.text.startsWith("▁")) {
      words.push({ text: text.replace(/^▁/, ""), startS: offsetS + token.startS, endS: offsetS + token.endS, confidence: token.confidence });
    } else {
      last.text += text;
      last.endS = offsetS + token.endS;
      last.confidence = Math.min(last.confidence, token.confidence);
    }
  }
  return words.filter((word) => word.text !== "");
}

/** Łączy słowa w odcinki zamykane znakiem końca zdania, przerwą albo limitem długości. */
function wordsToSegments(words: Word[]): Segment[] {
  const segments: Segment[] = [];
  let current: Segment | null = null;
  for (const word of words) {
    if (current !== null && word.startS - current.endS > SEGMENT_GAP_S) {
      segments.push(current);
      current = null;
    }
    if (current === null) current = { startS: word.startS, endS: word.endS, text: word.text };
    else {
      current.text += " " + word.text;
      current.endS = word.endS;
    }
    if (/[.!?…]$/.test(word.text) || current.text.length >= SEGMENT_MAX_CHARS) {
      segments.push(current);
      current = null;
    }
  }
  if (current !== null) segments.push(current);
  return segments;
}

function buildTranscript(words: Word[], durationS: number, partial: boolean): Transcript {
  const text = words.map((word) => word.text).join(" ");
  const confidence = words.length === 0 ? 0 : Math.round((words.reduce((sum, word) => sum + word.confidence, 0) / words.length) * 100);
  return { text, durationS, words, segments: wordsToSegments(words), language: detectLanguage(text), confidence, partial };
}

/**
 * Transkrybuje dźwięk odcinkami dzielonymi w ciszy; postęp zgłasza notatkami, a po sygnale
 * zatrzymania zwraca część rozpoznaną.
 */
async function transcribe(context: ToolContext, backends: MediaBackends, audio: Pcm, offsetS: number, chunkS: number): Promise<Transcript> {
  const speech = await backends.speech();
  const spans = splitAtSilence(audio, chunkS);
  const words: Word[] = [];
  let partial = false;
  for (const [index, span] of spans.entries()) {
    if (context.signal.aborted) {
      partial = true;
      break;
    }
    if (spans.length > 1) context.emit("Transkrypcja: odcinek " + (index + 1) + " z " + spans.length);
    const result = await speech.transcribe(slice(audio, span));
    words.push(...tokensToWords(result.tokens, offsetS + span.startS));
  }
  return buildTranscript(words, audio.samples.length / audio.rate, partial);
}

function srtStamp(seconds: number): string {
  const whole = Math.floor(seconds);
  const pad = (value: number, width = 2): string => String(value).padStart(width, "0");
  return pad(Math.floor(whole / 3600)) + ":" + pad(Math.floor((whole % 3600) / 60)) + ":" + pad(whole % 60) + "," + pad(Math.round((seconds - whole) * 1000) % 1000, 3);
}

function toSrt(segments: Segment[]): string {
  return segments.map((segment, index) => index + 1 + "\n" + srtStamp(segment.startS) + " --> " + srtStamp(segment.endS) + "\n" + segment.text + "\n").join("\n");
}

function segmentLines(segments: Segment[]): string {
  return segments.map((segment) => "[" + formatSeconds(segment.startS) + "] " + segment.text).join("\n");
}

export { buildTranscript, segmentLines, toSrt, tokensToWords, transcribe, wordsToSegments };
export type { Segment, Transcript, Word };
