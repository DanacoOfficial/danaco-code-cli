// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

interface VoiceConfig {
  audio: { sample_rate: number };
  espeak: { voice: string };
  language: { name_english: string };
  num_speakers: number;
  phoneme_id_map: Record<string, number[]>;
}

/** Znacznik pola `metadata_props` (nr 14, typ długościowy) w zapisie ONNX. */
const METADATA_TAG = 0x72;

function varint(value: number): number[] {
  const bytes: number[] = [];
  let rest = value;
  while (rest > 127) {
    bytes.push((rest & 127) | 128);
    rest = Math.floor(rest / 128);
  }
  bytes.push(rest);
  return bytes;
}

function field(tag: number, text: string): number[] {
  const bytes = new TextEncoder().encode(text);
  return [tag, ...varint(bytes.length), ...bytes];
}

/** Wpisy metadanych modelu dopisywane na końcu pliku ONNX; wymaga ich biblioteka syntezy. */
function voiceMetadata(config: VoiceConfig): Uint8Array {
  const entries: Array<[string, string]> = [
    ["model_type", "vits"],
    ["comment", "piper"],
    ["language", config.language.name_english],
    ["voice", config.espeak.voice],
    ["has_espeak", "1"],
    ["n_speakers", String(config.num_speakers)],
    ["sample_rate", String(config.audio.sample_rate)],
  ];
  const bytes: number[] = [];
  for (const [key, value] of entries) {
    const body = [...field(0x0a, key), ...field(0x12, value)];
    bytes.push(METADATA_TAG, ...varint(body.length), ...body);
  }
  return new Uint8Array(bytes);
}

function voiceTokens(config: VoiceConfig): string {
  return Object.entries(config.phoneme_id_map).map(([symbol, ids]) => symbol + " " + String(ids[0] ?? 0)).join("\n") + "\n";
}

export { voiceMetadata, voiceTokens };
export type { VoiceConfig };
