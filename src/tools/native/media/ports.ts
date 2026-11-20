// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

interface ModelRequest {
  kind: "image" | "audio";
  path: string;
  mime: string;
  question: string;
}

/** Kanał Code CLI do modelu sesji: plik jako treść multimodalna. */
interface SessionModelPort {
  describe(request: ModelRequest, signal: AbortSignal): Promise<{ text: string; model?: string }>;
}

type VoiceState = "listening" | "recognizing" | "thinking" | "speaking" | "finished" | "stopped" | "failed";

type InputFrame =
  | { type: "audio"; seq: number; rate: number; data: string }
  | { type: "end" }
  | { type: "interrupt" };

/** Zdarzenie dla klienta; dźwięk w ramkach i zdarzeniach to próbki 16-bitowe, jeden kanał, base64. */
type VoiceEvent =
  | { type: "state"; session: string; state: VoiceState }
  | { type: "transcript"; session: string; final: boolean; text: string; target: "input" | "send" | "talk" }
  | { type: "reply"; session: string; text: string }
  | { type: "audio"; session: string; seq: number; rate: number; data: string; last: boolean }
  | { type: "interrupted"; session: string; reason: "speech" | "client" | "stop" }
  | { type: "error"; session: string; code: string; message: string };

interface VoiceClientPort {
  subscribe(stream: string, receive: (frame: InputFrame) => void): () => void;
  emit(event: VoiceEvent): void;
}

interface VoiceAgentPort {
  message(text: string): Promise<void>;
  /** Odpowiedź agenta po zakończeniu jego tury. */
  reply(signal: AbortSignal): Promise<string>;
  lastReply(): string | null;
}

export type { InputFrame, ModelRequest, SessionModelPort, VoiceAgentPort, VoiceClientPort, VoiceEvent, VoiceState };
