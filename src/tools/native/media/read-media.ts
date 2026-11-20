// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { rmSync } from "node:fs";
import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import type { MediaBackends, MediaProbe, StreamInfo, TimeRange } from "./backends/types.ts";
import type { CachedResult } from "./cache.ts";
import { decimal, formatSeconds, writeArea, writeAreaText } from "./common.ts";
import type { InputFile } from "./common.ts";
import { AREA } from "./settings.ts";
import type { MediaSettings } from "./settings.ts";
import { segmentLines, toSrt, transcribe } from "./transcript.ts";
import type { Transcript } from "./transcript.ts";

interface VideoOptions extends TimeRange {
  intervalS: number;
  maxFrames: number;
  ocr: boolean;
  transcribe: boolean;
  languages: string[];
}

interface FrameNote {
  timeS: number;
  path: string;
  text: string;
  confidence: number;
}

const SPEECH_RATE = 16_000;
/** Najniższa pewność tekstu klatki, przy której trafia on do wyniku. */
const FRAME_TEXT_MIN = 60;

function timeRange(input: Record<string, unknown>): TimeRange {
  const startS = typeof input["start_s"] === "number" ? input["start_s"] : 0;
  const endS = typeof input["end_s"] === "number" ? input["end_s"] : 0;
  if (endS > 0 && endS <= startS) throw new ToolError("invalid_argument", "Koniec zakresu (" + endS + " s) musi być większy od początku (" + startS + " s).");
  return { startS, endS };
}

function rangeSeconds(probe: MediaProbe, range: TimeRange): number {
  const end = range.endS > 0 ? Math.min(range.endS, probe.durationS || range.endS) : probe.durationS;
  return Math.max(0, end - range.startS);
}

function streamText(stream: StreamInfo): string {
  if (stream.kind === "video") return "obraz " + stream.codec + " " + stream.width + "×" + stream.height + (stream.fps !== undefined ? " " + decimal(stream.fps, 2) + " kl./s" : "");
  if (stream.kind === "audio") return "dźwięk " + stream.codec + " " + stream.sampleRate + " Hz, kanały: " + stream.channels + (stream.language !== undefined && stream.language !== "und" ? ", język " + stream.language : "");
  return (stream.kind === "subtitle" ? "napisy " : "strumień ") + stream.codec;
}

function probeText(probe: MediaProbe): string {
  const names = probe.format.split(",");
  const parts = [names.includes("mp4") ? "mp4" : (names[0] ?? ""), "czas " + formatSeconds(probe.durationS) + " (" + decimal(probe.durationS) + " s)", ...probe.streams.map(streamText)];
  const title = probe.tags["title"];
  return parts.filter((part) => part !== "").join("; ") + (title !== undefined ? "; tytuł: " + title : "");
}

/** Dekoduje ścieżkę dźwiękową w zakresie czasu i transkrybuje ją. */
async function transcribeFile(context: ToolContext, backends: MediaBackends, file: InputFile, range: TimeRange, settings: MediaSettings): Promise<Transcript> {
  const decode = await backends.decode();
  const probe = await decode.probe(file.path);
  if (!probe.streams.some((stream) => stream.kind === "audio")) throw new ToolError("no_audio", "Plik " + file.path + " nie zawiera ścieżki dźwiękowej.");
  const lengthS = rangeSeconds(probe, range);
  if (lengthS > settings.audioMaxSeconds) throw new ToolError("too_long", "Zakres ma " + Math.round(lengthS) + " s; limit to " + settings.audioMaxSeconds + " s.", "Zakres zawężają parametry start_s i end_s.");
  context.emit("Dekodowanie dźwięku: " + formatSeconds(lengthS));
  const audio = await decode.audio(file.path, SPEECH_RATE, range, context.signal);
  return transcribe(context, backends, audio, range.startS, settings.audioChunkSeconds);
}

function transcriptSummary(transcript: Transcript): string {
  const language = transcript.language.language === "und" ? "język nierozpoznany" : "język " + transcript.language.language;
  return decimal(transcript.durationS) + " s, słowa: " + transcript.words.length + ", " + language + ", pewność: " + transcript.confidence + "%" + (transcript.partial ? ", wynik częściowy po zatrzymaniu" : "");
}

/** Wynik polecenia `audio`: podsumowanie, transkrypcja oraz pliki szczegółów i napisów. */
function audioResult(context: ToolContext, key: string, transcript: Transcript, timestamps: string): CachedResult {
  const details = writeAreaText(context, "audio/" + key + ".json", JSON.stringify(transcript));
  const subtitles = writeAreaText(context, "audio/" + key + ".srt", toSrt(transcript.segments));
  const body = timestamps === "none" ? transcript.text : segmentLines(transcript.segments);
  const text = "Transkrypcja: " + transcriptSummary(transcript) + ", słowa z czasem: " + details + ", napisy: " + subtitles + "\n" + body;
  return { text, data: { duration_s: transcript.durationS, words: transcript.words.length, language: transcript.language.language, confidence: transcript.confidence, partial: transcript.partial, details, subtitles }, artifacts: [details, subtitles], complete: !transcript.partial };
}

function videoOptions(input: Record<string, unknown>, settings: MediaSettings): VideoOptions {
  const wanted = typeof input["max_frames"] === "number" ? input["max_frames"] : 12;
  return {
    ...timeRange(input),
    intervalS: typeof input["interval_s"] === "number" ? input["interval_s"] : 10,
    maxFrames: Math.min(wanted, settings.videoMaxFrames),
    ocr: input["ocr"] !== false,
    transcribe: input["transcribe"] !== false,
    languages: settings.ocrLanguages,
  };
}

/** Zapisuje klatki kluczowe w katalogu sesji i rozpoznaje na nich tekst. */
async function collectFrames(context: ToolContext, backends: MediaBackends, file: InputFile, key: string, options: VideoOptions, timeoutMs: number): Promise<FrameNote[]> {
  const decode = await backends.decode();
  const frames: FrameNote[] = [];
  await decode.keyframes(
    file.path,
    { startS: options.startS, endS: options.endS, intervalS: options.intervalS, limit: options.maxFrames },
    async (frame) => {
      const name = "frame-" + String(frames.length + 1).padStart(4, "0") + "-" + Math.round(frame.timeS) + "s.jpg";
      const path = writeArea(context, "video/" + key + "/" + name, frame.jpeg);
      context.emit("Klatka " + (frames.length + 1) + ": " + formatSeconds(frame.timeS));
      const note: FrameNote = { timeS: frame.timeS, path, text: "", confidence: 0 };
      if (options.ocr) {
        const page = await (await backends.ocr()).recognize({ image: frame.jpeg, languages: options.languages, layout: "sparse", source: "klatki " + formatSeconds(frame.timeS) + " pliku " + file.path, timeoutMs, signal: context.signal });
        if (page.confidence >= FRAME_TEXT_MIN) Object.assign(note, { text: page.text.replace(/\s+/g, " ").trim(), confidence: page.confidence });
      }
      frames.push(note);
    },
    context.signal,
  );
  return frames;
}

/** Tekst klatek bez kolejnych powtórzeń tej samej treści. */
function frameLines(frames: FrameNote[]): string[] {
  const lines: string[] = [];
  let previous = "";
  for (const frame of frames) {
    if (frame.text !== "" && frame.text !== previous) lines.push("[" + formatSeconds(frame.timeS) + "] " + frame.text);
    previous = frame.text;
  }
  return lines;
}

/** Uszkodzenie widoczne w parametrach pliku wideo: strumień obrazu bez wymiarów. */
function requireVideo(file: InputFile, probe: MediaProbe): void {
  const video = probe.streams.filter((stream) => stream.kind === "video");
  if (video.length === 0) throw new ToolError("no_video", "Plik " + file.path + " nie zawiera obrazu.", "Samą ścieżkę dźwiękową czyta polecenie audio.");
  if (video.every((stream) => (stream.width ?? 0) === 0 || (stream.height ?? 0) === 0)) throw new ToolError("decode_failed", "Plik " + file.path + " jest uszkodzony: strumień obrazu bez wymiarów.", "Stan pliku podaje polecenie info.");
}

/** Klatki i transkrypcja; błąd w trakcie usuwa pliki pochodne zapisane w katalogu sesji. */
async function videoParts(context: ToolContext, backends: MediaBackends, file: InputFile, key: string, options: VideoOptions, settings: MediaSettings, hasAudio: boolean): Promise<{ frames: FrameNote[]; transcript: Transcript | null }> {
  try {
    const frames = await collectFrames(context, backends, file, key, options, settings.ocrPageTimeoutMs);
    if (frames.length === 0 && options.startS === 0 && !context.signal.aborted) throw new ToolError("decode_failed", "Plik " + file.path + " jest uszkodzony: nie udało się zdekodować żadnej klatki obrazu.", "Stan pliku podaje polecenie info.");
    const transcript = options.transcribe && hasAudio && !context.signal.aborted ? await transcribeFile(context, backends, file, options, settings) : null;
    return { frames, transcript };
  } catch (error) {
    rmSync(context.session.path(AREA, "video", key), { recursive: true, force: true });
    throw error;
  }
}

/** Wynik polecenia `video`: metadane, klatki kluczowe z tekstem, transkrypcja ścieżki dźwiękowej. */
async function videoResult(context: ToolContext, backends: MediaBackends, file: InputFile, key: string, options: VideoOptions, settings: MediaSettings): Promise<CachedResult> {
  const probe = await (await backends.decode()).probe(file.path);
  requireVideo(file, probe);
  const hasAudio = probe.streams.some((stream) => stream.kind === "audio");
  // Dostępność modułów jest sprawdzana przed zapisem pierwszej klatki w katalogu sesji.
  await backends.require?.([...(options.ocr ? ["ocr"] : []), ...(options.transcribe && hasAudio ? ["speech"] : [])]);
  const { frames, transcript } = await videoParts(context, backends, file, key, options, settings, hasAudio);
  const details = writeAreaText(context, "video/" + key + "/video.json", JSON.stringify({ probe, frames, transcript }));
  const lines = [probeText(probe), "Klatki kluczowe: " + frames.length + (frames.length > 0 ? " w " + context.session.path("media", "video", key) : "") + ", szczegóły: " + details];
  const texts = frameLines(frames);
  if (texts.length > 0) lines.push("Tekst na klatkach:", ...texts);
  if (transcript !== null) lines.push("Transkrypcja (" + transcriptSummary(transcript) + "):", segmentLines(transcript.segments));
  const artifacts = [details, ...frames.map((frame) => frame.path)];
  const complete = !context.signal.aborted && transcript?.partial !== true;
  return { text: lines.join("\n"), data: { duration_s: probe.durationS, frames: frames.map((frame) => ({ time_s: frame.timeS, path: frame.path })), words: transcript?.words.length ?? 0, details }, artifacts, complete };
}

export { SPEECH_RATE, audioResult, frameLines, probeText, timeRange, transcribeFile, transcriptSummary, videoOptions, videoResult };
export type { FrameNote, VideoOptions };
