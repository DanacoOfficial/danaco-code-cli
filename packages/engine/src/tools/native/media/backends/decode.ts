// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/media/backends/decode.ts
// Responsibility:   Moduł decode.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { importLibraryModule } from "../../../../components/paths.ts";
import { ToolError } from "../../core/index.ts";
import type { Bitmap, DecodeBackend, Keyframe, KeyframeRequest, MediaProbe, Pcm, StreamInfo, TimeRange } from "./types.ts";

type Lib = typeof import("node-av-lgpl/lib");
type Constants = typeof import("node-av-lgpl/constants");
type FormatContext = InstanceType<Lib["FormatContext"]>;
type CodecContext = InstanceType<Lib["CodecContext"]>;
type Frame = InstanceType<Lib["Frame"]>;
type Packet = InstanceType<Lib["Packet"]>;
type Stream = FormatContext["streams"][number];

interface Av {
  lib: Lib;
  c: Constants;
}

const FRAME_MAX_WIDTH = 1280;
/** Jakość JPEG klatek: skala kwantyzacji 3 w jednostkach biblioteki (118 na stopień). */
const JPEG_QUALITY = 3 * 118;
const MICROSECONDS = 1_000_000;

let loaded: Promise<Av> | null = null;

/** Ładuje moduł natywny Node-API z bibliotekami FFmpeg do procesu przy pierwszym użyciu. */
function load(): Promise<Av> {
  loaded ??= Promise.all([importLibraryModule<Lib>("node-av-lgpl/dist/lib/index.js"), importLibraryModule<Constants>("node-av-lgpl/dist/constants/index.js")]).then(([lib, c]) => {
    lib.Log.setLevel(c.AV_LOG_QUIET);
    return { lib, c };
  });
  return loaded;
}

function failed(path: string, reason: string): ToolError {
  return new ToolError("decode_failed", "Nie udało się zdekodować pliku " + path + ": " + reason + ".");
}

function seconds(value: bigint, base: { num: number; den: number }): number {
  return value < 0n || base.den === 0 ? 0 : (Number(value) * base.num) / base.den;
}

async function openInput(av: Av, path: string): Promise<FormatContext> {
  const format = new av.lib.FormatContext();
  if ((await format.openInput(path)) < 0) throw failed(path, "format nierozpoznany albo plik uszkodzony");
  if ((await format.findStreamInfo()) < 0) {
    await format.closeInput();
    throw failed(path, "brak informacji o strumieniach");
  }
  return format;
}

async function openDecoder(av: Av, path: string, stream: Stream): Promise<CodecContext> {
  const codec = av.lib.Codec.findDecoder(stream.codecpar.codecId);
  if (codec === null) throw failed(path, "brak dekodera kodeka " + (av.lib.avGetCodecName(stream.codecpar.codecId) ?? "nieznanego"));
  const decoder = new av.lib.CodecContext();
  decoder.allocContext3(codec);
  decoder.parametersToContext(stream.codecpar);
  if ((await decoder.open2(codec, null)) < 0) {
    decoder.freeContext();
    throw failed(path, "dekoder nie przyjął parametrów strumienia");
  }
  return decoder;
}

function streamKind(av: Av, stream: Stream): StreamInfo["kind"] {
  const type = stream.codecpar.codecType;
  if (type === av.c.AVMEDIA_TYPE_VIDEO) return "video";
  if (type === av.c.AVMEDIA_TYPE_AUDIO) return "audio";
  return type === av.c.AVMEDIA_TYPE_SUBTITLE ? "subtitle" : "other";
}

function streamInfo(av: Av, stream: Stream): StreamInfo {
  const parameters = stream.codecpar;
  const info: StreamInfo = { index: stream.index, kind: streamKind(av, stream), codec: av.lib.avGetCodecName(parameters.codecId) ?? "", durationS: seconds(stream.duration, stream.timeBase) };
  const bitRate = Number(parameters.bitRate);
  if (bitRate > 0) info.bitRate = bitRate;
  const language = stream.metadata?.get("language") ?? null;
  if (language !== null) info.language = language;
  if (info.kind === "video") {
    info.width = parameters.width;
    info.height = parameters.height;
    const rate = stream.avgFrameRate;
    if (rate.den > 0 && rate.num > 0) info.fps = Math.round((rate.num / rate.den) * 100) / 100;
  }
  if (info.kind === "audio") {
    info.sampleRate = parameters.sampleRate;
    info.channels = parameters.channels;
  }
  return info;
}

/** Zbiera zdekodowany dźwięk i sprowadza go do jednego kanału o zadanej częstotliwości. */
class MonoSink {
  private readonly av: Av;
  private readonly rate: number;
  private readonly resampler: InstanceType<Lib["SoftwareResampleContext"]>;
  private readonly chunks: Float32Array[] = [];
  private ready = false;

  constructor(av: Av, rate: number) {
    this.av = av;
    this.rate = rate;
    this.resampler = new av.lib.SoftwareResampleContext();
  }

  async push(frame: Frame): Promise<void> {
    if (!this.ready) {
      const mono = { nbChannels: 1, order: this.av.c.AV_CHANNEL_ORDER_NATIVE, mask: this.av.c.AV_CH_LAYOUT_MONO };
      this.resampler.allocSetOpts2(mono, this.av.c.AV_SAMPLE_FMT_FLT, this.rate, frame.channelLayout, frame.format as never, frame.sampleRate);
      if (this.resampler.init() < 0) throw new ToolError("decode_failed", "Nie udało się przygotować zmiany częstotliwości próbkowania.");
      this.ready = true;
    }
    await this.convert(frame.extendedData, frame.nbSamples, this.resampler.getOutSamples(frame.nbSamples));
  }

  async finish(): Promise<Float32Array> {
    if (this.ready) await this.convert(null, 0, this.rate);
    this.resampler.free();
    let total = 0;
    for (const chunk of this.chunks) total += chunk.length;
    const samples = new Float32Array(total);
    let offset = 0;
    for (const chunk of this.chunks) {
      samples.set(chunk, offset);
      offset += chunk.length;
    }
    return samples;
  }

  private async convert(input: Buffer[] | null, count: number, capacity: number): Promise<void> {
    if (capacity <= 0) return;
    const output = Buffer.alloc(capacity * 4);
    const produced = await this.resampler.convert([output], capacity, input, count);
    if (produced > 0) this.chunks.push(new Float32Array(output.buffer.slice(output.byteOffset, output.byteOffset + produced * 4)));
  }
}

/** Skaluje klatkę do formatu docelowego; szerokość ograniczona do `maxWidth`. */
async function convertFrame(av: Av, frame: Frame, pixelFormat: number, maxWidth: number): Promise<Frame> {
  const ratio = Math.min(1, maxWidth / frame.width);
  const width = Math.max(2, Math.round((frame.width * ratio) / 2) * 2);
  const height = Math.max(2, Math.round((frame.height * ratio) / 2) * 2);
  const scaler = new av.lib.SoftwareScaleContext();
  scaler.getContext(frame.width, frame.height, frame.format as never, width, height, pixelFormat as never, av.c.SWS_BILINEAR);
  const target = new av.lib.Frame();
  target.alloc();
  target.format = pixelFormat as never;
  target.width = width;
  target.height = height;
  target.getBuffer(0);
  const result = await scaler.scaleFrame(target, frame);
  scaler.freeContext();
  if (result < 0) {
    target.free();
    throw new ToolError("decode_failed", "Nie udało się przeskalować klatki obrazu.");
  }
  return target;
}

async function encodeJpeg(av: Av, frame: Frame): Promise<{ jpeg: Uint8Array; width: number; height: number }> {
  const codec = av.lib.Codec.findEncoderByName("mjpeg" as never);
  if (codec === null) throw new ToolError("decode_failed", "Biblioteka dekodowania nie zawiera kodera JPEG.");
  const scaled = await convertFrame(av, frame, av.c.AV_PIX_FMT_YUVJ420P, FRAME_MAX_WIDTH);
  const encoder = new av.lib.CodecContext();
  const packet = new av.lib.Packet();
  try {
    encoder.allocContext3(codec);
    encoder.width = scaled.width;
    encoder.height = scaled.height;
    encoder.pixelFormat = av.c.AV_PIX_FMT_YUVJ420P;
    encoder.timeBase = new av.lib.Rational(1, 25);
    encoder.setFlags(av.c.AV_CODEC_FLAG_QSCALE);
    encoder.globalQuality = JPEG_QUALITY;
    scaled.quality = JPEG_QUALITY;
    scaled.pts = 0n;
    packet.alloc();
    const opened = await encoder.open2(codec, null);
    if (opened < 0 || (await encoder.sendFrame(scaled)) < 0) throw new ToolError("decode_failed", "Koder JPEG odrzucił klatkę.");
    await encoder.sendFrame(null);
    if ((await encoder.receivePacket(packet)) < 0 || packet.data === null) throw new ToolError("decode_failed", "Koder JPEG nie zwrócił obrazu.");
    return { jpeg: new Uint8Array(packet.data), width: scaled.width, height: scaled.height };
  } finally {
    packet.free();
    encoder.freeContext();
    scaled.free();
  }
}

/** Kopiuje piksele RGBA klatki bez dopełnienia wierszy. */
function frameBitmap(frame: Frame): Bitmap {
  const plane = frame.data?.[0];
  const stride = frame.linesize[0] ?? 0;
  if (plane === undefined) throw new ToolError("decode_failed", "Klatka obrazu nie zawiera danych.");
  const rgba = new Uint8Array(frame.width * frame.height * 4);
  for (let row = 0; row < frame.height; row += 1) rgba.set(plane.subarray(row * stride, row * stride + frame.width * 4), row * frame.width * 4);
  return { width: frame.width, height: frame.height, rgba };
}

interface VideoInput {
  format: FormatContext;
  decoder: CodecContext;
  stream: Stream;
  packet: Packet;
  frame: Frame;
}

async function openVideo(av: Av, path: string): Promise<VideoInput> {
  const format = await openInput(av, path);
  const index = format.findBestStream(av.c.AVMEDIA_TYPE_VIDEO);
  const stream = format.streams[index];
  if (index < 0 || stream === undefined) {
    await format.closeInput();
    throw new ToolError("no_video", "Plik " + path + " nie zawiera obrazu.");
  }
  const decoder = await openDecoder(av, path, stream).catch(async (error: unknown) => {
    await format.closeInput();
    throw error;
  });
  const packet = new av.lib.Packet();
  packet.alloc();
  const frame = new av.lib.Frame();
  frame.alloc();
  return { format, decoder, stream, packet, frame };
}

async function closeVideo(input: VideoInput): Promise<void> {
  input.frame.free();
  input.packet.free();
  input.decoder.freeContext();
  await input.format.closeInput();
}

/** Dekoduje pojedynczy pakiet klatki kluczowej bez sąsiednich pakietów. */
async function decodeAlone(input: VideoInput): Promise<boolean> {
  input.decoder.flushBuffers();
  await input.decoder.sendPacket(input.packet);
  await input.decoder.sendPacket(null);
  const decoded = (await input.decoder.receiveFrame(input.frame)) >= 0;
  input.decoder.flushBuffers();
  return decoded;
}

/** Klasa dekoduje i demultipleksuje media bibliotekami FFmpeg w procesie (moduł Node-API node-av-lgpl). */
class LibavDecode implements DecodeBackend {
  readonly name = "node-av-lgpl";

  async probe(path: string): Promise<MediaProbe> {
    const av = await load();
    const format = await openInput(av, path);
    try {
      const streams = format.streams.map((stream) => streamInfo(av, stream));
      const longest = Math.max(0, ...streams.map((stream) => stream.durationS));
      const durationS = format.duration > 0n ? Number(format.duration) / MICROSECONDS : longest;
      return { format: format.iformat?.name ?? "", durationS, bitRate: Math.max(0, Number(format.bitRate)), tags: format.metadata?.getAll() ?? {}, streams };
    } finally {
      await format.closeInput();
    }
  }

  async audio(path: string, rate: number, range: TimeRange, signal?: AbortSignal): Promise<Pcm> {
    const av = await load();
    const format = await openInput(av, path);
    const index = format.findBestStream(av.c.AVMEDIA_TYPE_AUDIO);
    const stream = format.streams[index];
    if (index < 0 || stream === undefined) {
      await format.closeInput();
      throw new ToolError("no_audio", "Plik " + path + " nie zawiera ścieżki dźwiękowej.");
    }
    const decoder = await openDecoder(av, path, stream).catch(async (error: unknown) => {
      await format.closeInput();
      throw error;
    });
    const packet = new av.lib.Packet();
    packet.alloc();
    const frame = new av.lib.Frame();
    frame.alloc();
    const sink = new MonoSink(av, rate);
    try {
      if (range.startS > 0) await format.seekFrame(-1, BigInt(Math.floor(range.startS * MICROSECONDS)), av.c.AVSEEK_FLAG_BACKWARD);
      let open = true;
      const drain = async (): Promise<void> => {
        while (open && (await decoder.receiveFrame(frame)) >= 0) {
          const startS = seconds(frame.pts, stream.timeBase);
          const endS = startS + frame.nbSamples / Math.max(1, frame.sampleRate);
          if (range.endS > 0 && startS >= range.endS) open = false;
          else if (endS > range.startS) await sink.push(frame);
          frame.unref();
        }
      };
      while (open && signal?.aborted !== true && (await format.readFrame(packet)) >= 0) {
        if (packet.streamIndex === index && (await decoder.sendPacket(packet)) >= 0) await drain();
        packet.unref();
      }
      await decoder.sendPacket(null);
      await drain();
      return { samples: await sink.finish(), rate };
    } finally {
      frame.free();
      packet.free();
      decoder.freeContext();
      await format.closeInput();
    }
  }

  async keyframes(path: string, request: KeyframeRequest, onFrame: (frame: Keyframe) => Promise<void> | void, signal?: AbortSignal): Promise<number> {
    const av = await load();
    const input = await openVideo(av, path);
    let count = 0;
    let next = request.startS;
    try {
      if (request.startS > 0) await input.format.seekFrame(-1, BigInt(Math.floor(request.startS * MICROSECONDS)), av.c.AVSEEK_FLAG_BACKWARD);
      while (count < request.limit && signal?.aborted !== true && (await input.format.readFrame(input.packet)) >= 0) {
        const timeS = seconds(input.packet.pts, input.stream.timeBase);
        const wanted = input.packet.streamIndex === input.stream.index && input.packet.isKeyframe && timeS >= next;
        if (wanted && request.endS > 0 && timeS > request.endS) break;
        if (wanted && (await decodeAlone(input))) {
          const image = await encodeJpeg(av, input.frame);
          input.frame.unref();
          await onFrame({ timeS, ...image });
          count += 1;
          next = timeS + request.intervalS;
        }
        input.packet.unref();
      }
      return count;
    } finally {
      await closeVideo(input);
    }
  }

  async image(path: string, maxPixels = 0): Promise<Bitmap> {
    const av = await load();
    const input = await openVideo(av, path);
    try {
      let decoded = false;
      while (!decoded && (await input.format.readFrame(input.packet)) >= 0) {
        if (input.packet.streamIndex === input.stream.index) decoded = await decodeAlone(input);
        input.packet.unref();
      }
      if (!decoded) throw failed(path, "plik nie zawiera obrazu możliwego do odczytania");
      const { width, height } = input.frame;
      if (width <= 0 || height <= 0) throw failed(path, "obraz bez wymiarów");
      const limit = maxPixels > 0 && width * height > maxPixels ? Math.floor(Math.sqrt((maxPixels * width) / height)) : Number.MAX_SAFE_INTEGER;
      const converted = await convertFrame(av, input.frame, av.c.AV_PIX_FMT_RGBA, limit);
      try {
        return frameBitmap(converted);
      } finally {
        converted.free();
      }
    } finally {
      await closeVideo(input);
    }
  }
}

export { LibavDecode };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
