// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: read-media (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł realizuje polecenia transkrypcji dźwięku oraz przetwarzania obrazu
//   wideo; odczytuje parametry strumieni, dekoduje i transkrybuje ścieżkę dźwiękową, zapisuje
//   klatki kluczowe wraz z rozpoznanym tekstem oraz składa wyniki tekstowe i pliki pochodne.
// Zależności: klasa błędu i typy z sektora rdzenia, moduły `common`, `transcript`, `settings`,
//   definicje backendów oraz moduł `node:fs`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { rmSync } from "node:fs";
import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import type { MediaBackends, MediaProbe, StreamInfo, TimeRange } from "./backends/types.ts";
import type { CachedResult } from "./cache.ts";
import { decimal, formatSeconds, optionalService, writeArea, writeAreaText } from "./common.ts";
import type { InputFile } from "./common.ts";
import type { SessionModelPort } from "./ports.ts";
import { AREA, SERVICES } from "./settings.ts";
import type { MediaSettings } from "./settings.ts";
import { segmentLines, toSrt, transcribe } from "./transcript.ts";
import type { Transcript } from "./transcript.ts";

/**
 * Interfejs opisuje opcje polecenia przetwarzania obrazu wideo. Pola określają zakres czasu, odstęp między
 * klatkami kluczowymi, maksymalną liczbę klatek, włączenie rozpoznawania tekstu i transkrypcji
 * oraz języki rozpoznawania.
 */
interface VideoOptions extends TimeRange {
  intervalS: number;
  maxFrames: number;
  ocr: boolean;
  transcribe: boolean;
  /** Pole włącza przekazanie klatek kluczowych modelowi sesji w celu opisu ich treści. */
  describe: boolean;
  languages: string[];
}

/**
 * Interfejs opisuje zapisaną klatkę kluczową. Pola określają czas klatki w sekundach, ścieżkę pliku,
 * rozpoznany tekst oraz poziom pewności rozpoznania.
 */
interface FrameNote {
  timeS: number;
  path: string;
  text: string;
  confidence: number;
}

/** Stała określa częstotliwość próbkowania w hercach stosowaną przy dekodowaniu dźwięku do transkrypcji. */
const SPEECH_RATE = 16_000;
/** Najniższa pewność tekstu klatki, przy której trafia on do wyniku. */
const FRAME_TEXT_MIN = 60;

/**
 * Odczytuje zakres czasu z parametrów wejściowych polecenia i sprawdza jego poprawność.
 *
 * @param input Parametry wejściowe polecenia.
 * @returns Zakres czasu wyznaczony czasem początku i końca w sekundach.
 * @throws ToolError, gdy koniec zakresu jest niewiększy od jego początku.
 */
function timeRange(input: Record<string, unknown>): TimeRange {
  const startS = typeof input["start_s"] === "number" ? input["start_s"] : 0;
  const endS = typeof input["end_s"] === "number" ? input["end_s"] : 0;
  if (endS > 0 && endS <= startS) throw new ToolError("invalid_argument", "Koniec zakresu (" + endS + " s) musi być większy od początku (" + startS + " s).");
  return { startS, endS };
}

/**
 * Wyznacza długość zakresu czasu w sekundach z uwzględnieniem czasu trwania pliku.
 *
 * @param probe Opis strumieni pliku wraz z czasem trwania.
 * @param range Zakres czasu wyznaczony czasem początku i końca.
 * @returns Długość zakresu w sekundach, nie mniejsza niż zero.
 */
function rangeSeconds(probe: MediaProbe, range: TimeRange): number {
  const end = range.endS > 0 ? Math.min(range.endS, probe.durationS || range.endS) : probe.durationS;
  return Math.max(0, end - range.startS);
}

/**
 * Składa czytelny opis pojedynczego strumienia pliku multimedialnego.
 *
 * @param stream Opis strumienia obrazu, dźwięku, napisów albo innego rodzaju.
 * @returns Jednowierszowy opis strumienia.
 */
function streamText(stream: StreamInfo): string {
  if (stream.kind === "video") return "obraz " + stream.codec + " " + stream.width + "×" + stream.height + (stream.fps !== undefined ? " " + decimal(stream.fps, 2) + " kl./s" : "");
  if (stream.kind === "audio") return "dźwięk " + stream.codec + " " + stream.sampleRate + " Hz, kanały: " + stream.channels + (stream.language !== undefined && stream.language !== "und" ? ", język " + stream.language : "");
  return (stream.kind === "subtitle" ? "napisy " : "strumień ") + stream.codec;
}

/**
 * Składa czytelny opis pliku multimedialnego: format, czas trwania, strumienie oraz tytuł.
 *
 * @param probe Opis strumieni pliku wraz z formatem, czasem trwania i znacznikami.
 * @returns Jednowierszowy opis pliku multimedialnego.
 */
function probeText(probe: MediaProbe): string {
  const names = probe.format.split(",");
  const parts = [names.includes("mp4") ? "mp4" : (names[0] ?? ""), "czas " + formatSeconds(probe.durationS) + " (" + decimal(probe.durationS) + " s)", ...probe.streams.map(streamText)];
  const title = probe.tags["title"];
  return parts.filter((part) => part !== "").join("; ") + (title !== undefined ? "; tytuł: " + title : "");
}

/**
 * Dekoduje ścieżkę dźwiękową pliku w zadanym zakresie czasu i zwraca jej transkrypcję.
 *
 * @param context Kontekst narzędzia udostępniający sygnał przerwania oraz zgłaszanie postępu.
 * @param backends Zestaw backendów przetwarzania udostępniający dekoder oraz model mowy.
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @param range Zakres czasu wyznaczający fragment ścieżki dźwiękowej.
 * @param settings Konfiguracja narzędzi mediów, w tym limity czasu i długości odcinka.
 * @returns Kompletny wynik transkrypcji ścieżki dźwiękowej.
 * @throws ToolError, gdy plik nie zawiera ścieżki dźwiękowej albo zakres przekracza limit długości.
 */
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

/**
 * Składa wiersz podsumowania transkrypcji: czas trwania, liczbę słów, język, poziom pewności
 * oraz oznaczenie wyniku częściowego.
 *
 * @param transcript Kompletny wynik transkrypcji.
 * @returns Jednowierszowe podsumowanie transkrypcji.
 */
function transcriptSummary(transcript: Transcript): string {
  const language = transcript.language.language === "und" ? "język nierozpoznany" : "język " + transcript.language.language;
  return decimal(transcript.durationS) + " s, słowa: " + transcript.words.length + ", " + language + ", pewność: " + transcript.confidence + "%" + (transcript.partial ? ", wynik częściowy po zatrzymaniu" : "");
}

/**
 * Buduje wynik polecenia transkrypcji dźwięku: wiersz podsumowania, treść transkrypcji oraz
 * pliki szczegółów i napisów zapisane w obszarze roboczym sesji.
 *
 * @param context Kontekst narzędzia udostępniający zapis w obszarze roboczym sesji.
 * @param key Klucz pamięci podręcznej wyznaczający nazwy plików pochodnych.
 * @param transcript Kompletny wynik transkrypcji.
 * @param timestamps Sposób prezentacji czasu: oznaczenia odcinków albo sam tekst.
 * @returns Wynik polecenia wraz z tekstem, danymi strukturalnymi oraz plikami pochodnymi.
 */
function audioResult(context: ToolContext, key: string, transcript: Transcript, timestamps: string): CachedResult {
  const details = writeAreaText(context, "audio/" + key + ".json", JSON.stringify(transcript));
  const subtitles = writeAreaText(context, "audio/" + key + ".srt", toSrt(transcript.segments));
  const body = timestamps === "none" ? transcript.text : segmentLines(transcript.segments);
  const text = "Transkrypcja: " + transcriptSummary(transcript) + ", słowa z czasem: " + details + ", napisy: " + subtitles + "\n" + body;
  return { text, data: { duration_s: transcript.durationS, words: transcript.words.length, language: transcript.language.language, confidence: transcript.confidence, partial: transcript.partial, details, subtitles }, artifacts: [details, subtitles], complete: !transcript.partial };
}

/**
 * Buduje opcje polecenia przetwarzania obrazu wideo na podstawie parametrów wejściowych oraz
 * konfiguracji, ograniczając liczbę klatek do limitu konfiguracji.
 *
 * @param input Parametry wejściowe polecenia.
 * @param settings Konfiguracja narzędzi mediów.
 * @returns Opcje polecenia przetwarzania obrazu wideo.
 */
function videoOptions(input: Record<string, unknown>, settings: MediaSettings): VideoOptions {
  const wanted = typeof input["max_frames"] === "number" ? input["max_frames"] : 12;
  return {
    ...timeRange(input),
    intervalS: typeof input["interval_s"] === "number" ? input["interval_s"] : 10,
    maxFrames: Math.min(wanted, settings.videoMaxFrames),
    ocr: input["ocr"] !== false,
    transcribe: input["transcribe"] !== false,
    describe: input["describe"] !== false,
    languages: settings.ocrLanguages,
  };
}

/** Stała zawiera polecenie opisu klatki filmu kierowane do modelu sesji. */
const FRAME_QUESTION = "Opisz zwięźle, co widać na tej klatce filmu: osoby, przedmioty, miejsce, czynność i widoczny tekst.";

/**
 * Przekazuje klatki kluczowe modelowi sesji kanałem Code CLI i zwraca opis każdej klatki. Opis klatki, której model
 * nie opisał, pozostaje pusty, a błąd modelu nie przerywa pozostałych klatek.
 *
 * @param context Kontekst narzędzia udostępniający port modelu sesji, sygnał przerwania oraz zgłaszanie postępu.
 * @param frames Lista zapisanych klatek kluczowych.
 * @returns Opisy klatek w kolejności klatek albo wartość `null`, gdy kanał modelu sesji nie jest podłączony.
 */
async function describeFrames(context: ToolContext, frames: readonly FrameNote[]): Promise<string[] | null> {
  const model = optionalService<SessionModelPort>(context, SERVICES.model);
  if (model === null) return null;
  const descriptions: string[] = [];
  for (const frame of frames) {
    if (context.signal.aborted) break;
    context.emit("Opis klatki: " + formatSeconds(frame.timeS));
    try {
      const reply = await model.describe({ kind: "image", path: frame.path, mime: "image/jpeg", question: FRAME_QUESTION }, context.signal);
      descriptions.push(reply.text.trim());
    } catch {
      descriptions.push("");
    }
  }
  return descriptions;
}

/**
 * Zapisuje klatki kluczowe w obszarze roboczym sesji i opcjonalnie rozpoznaje na nich tekst.
 *
 * @param context Kontekst narzędzia udostępniający zapis, sygnał przerwania oraz zgłaszanie postępu.
 * @param backends Zestaw backendów przetwarzania udostępniający dekoder oraz rozpoznawanie tekstu.
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @param key Klucz pamięci podręcznej wyznaczający katalog plików pochodnych.
 * @param options Opcje polecenia przetwarzania obrazu wideo.
 * @param timeoutMs Limit czasu rozpoznawania tekstu pojedynczej klatki w milisekundach.
 * @returns Lista opisów zapisanych klatek kluczowych.
 */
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

/**
 * Składa wiersze tekstu rozpoznanego na klatkach, pomijając kolejne powtórzenia tej samej treści.
 *
 * @param frames Lista opisów klatek kluczowych.
 * @returns Lista wierszy tekstu poprzedzonych czasem klatki.
 */
function frameLines(frames: FrameNote[]): string[] {
  const lines: string[] = [];
  let previous = "";
  for (const frame of frames) {
    if (frame.text !== "" && frame.text !== previous) lines.push("[" + formatSeconds(frame.timeS) + "] " + frame.text);
    previous = frame.text;
  }
  return lines;
}

/**
 * Sprawdza obecność poprawnego strumienia obrazu w pliku wideo.
 *
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @param probe Opis strumieni pliku.
 * @returns Brak wartości, gdy plik zawiera poprawny strumień obrazu.
 * @throws ToolError, gdy plik nie zawiera obrazu albo strumień obrazu jest pozbawiony wymiarów.
 */
function requireVideo(file: InputFile, probe: MediaProbe): void {
  const video = probe.streams.filter((stream) => stream.kind === "video");
  if (video.length === 0) throw new ToolError("no_video", "Plik " + file.path + " nie zawiera obrazu.", "Samą ścieżkę dźwiękową czyta polecenie audio.");
  if (video.every((stream) => (stream.width ?? 0) === 0 || (stream.height ?? 0) === 0)) throw new ToolError("decode_failed", "Plik " + file.path + " jest uszkodzony: strumień obrazu bez wymiarów.", "Stan pliku podaje polecenie info.");
}

/**
 * Zbiera klatki kluczowe oraz transkrypcję ścieżki dźwiękowej, usuwając pliki pochodne z obszaru
 * roboczego sesji w razie błędu w trakcie przetwarzania.
 *
 * @param context Kontekst narzędzia udostępniający zapis, sygnał przerwania oraz zgłaszanie postępu.
 * @param backends Zestaw backendów przetwarzania.
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @param key Klucz pamięci podręcznej wyznaczający katalog plików pochodnych.
 * @param options Opcje polecenia przetwarzania obrazu wideo.
 * @param settings Konfiguracja narzędzi mediów.
 * @param hasAudio Znacznik obecności ścieżki dźwiękowej w pliku.
 * @returns Zebrane klatki kluczowe oraz transkrypcja albo jej brak.
 * @throws ToolError, gdy nie udało się zdekodować żadnej klatki obrazu niepochodzącej z przesuniętego początku.
 */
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

/**
 * Buduje wynik polecenia przetwarzania obrazu wideo: parametry pliku, klatki kluczowe wraz
 * z rozpoznanym tekstem oraz transkrypcję ścieżki dźwiękowej.
 *
 * @param context Kontekst narzędzia udostępniający zapis, sygnał przerwania oraz zgłaszanie postępu.
 * @param backends Zestaw backendów przetwarzania.
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @param key Klucz pamięci podręcznej wyznaczający nazwy plików pochodnych.
 * @param options Opcje polecenia przetwarzania obrazu wideo.
 * @param settings Konfiguracja narzędzi mediów.
 * @returns Wynik polecenia wraz z tekstem, danymi strukturalnymi, plikami pochodnymi i znacznikiem kompletności.
 */
async function videoResult(context: ToolContext, backends: MediaBackends, file: InputFile, key: string, options: VideoOptions, settings: MediaSettings): Promise<CachedResult> {
  const probe = await (await backends.decode()).probe(file.path);
  requireVideo(file, probe);
  const hasAudio = probe.streams.some((stream) => stream.kind === "audio");
  // Dostępność modułów jest sprawdzana przed zapisem pierwszej klatki w katalogu sesji.
  await backends.require?.([...(options.ocr ? ["ocr"] : []), ...(options.transcribe && hasAudio ? ["speech"] : [])]);
  const { frames, transcript } = await videoParts(context, backends, file, key, options, settings, hasAudio);
  const descriptions = options.describe ? await describeFrames(context, frames) : [];
  const details = writeAreaText(context, "video/" + key + "/video.json", JSON.stringify({ probe, frames, descriptions, transcript }));
  const lines = [probeText(probe), "Klatki kluczowe: " + frames.length + (frames.length > 0 ? " w " + context.session.path("media", "video", key) : "") + ", szczegóły: " + details];
  const texts = frameLines(frames);
  if (texts.length > 0) lines.push("Tekst na klatkach:", ...texts);
  if (descriptions === null) lines.push("Opis klatek: kanał modelu sesji nie jest podłączony; klatki leżą w katalogu powyżej i opisuje je polecenie image");
  else if (descriptions.some((item) => item !== "")) lines.push("Opis klatek od modelu sesji:", ...frames.flatMap((frame, index) => (descriptions[index] === undefined || descriptions[index] === "" ? [] : ["[" + formatSeconds(frame.timeS) + "] " + descriptions[index]])));
  if (transcript !== null) lines.push("Transkrypcja (" + transcriptSummary(transcript) + "):", segmentLines(transcript.segments));
  const artifacts = [details, ...frames.map((frame) => frame.path)];
  const complete = !context.signal.aborted && transcript?.partial !== true && descriptions !== null;
  return {
    text: lines.join("\n"),
    data: { duration_s: probe.durationS, frames: frames.map((frame) => ({ time_s: frame.timeS, path: frame.path })), words: transcript?.words.length ?? 0, language: transcript?.language.language ?? "", described: descriptions !== null && descriptions.some((item) => item !== ""), details },
    artifacts,
    complete,
  };
}

export { SPEECH_RATE, audioResult, frameLines, probeText, timeRange, transcribeFile, transcriptSummary, videoOptions, videoResult };
export type { FrameNote, VideoOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
