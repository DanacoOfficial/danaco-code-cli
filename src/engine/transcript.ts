// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zapis historii rozmowy w katalogu sesji, dzięki któremu sesję można wznowić po ponownym
// uruchomieniu silnika. Plik jest zastępowany w całości po każdej wiadomości, bo kompaktacja
// skraca historię i dopisywanie przyrostowe nie oddałoby jej stanu.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DanacoError, writeFileAtomicSync } from "../shared/index.ts";
import type { MessageParam } from "../sdk/types.ts";

/** Wersja formatu pliku; inna wartość oznacza plik, którego ta wersja silnika nie odczyta. */
const TRANSCRIPT_VERSION = 1;

/** Zawartość pliku historii zapisywana obok wiadomości dla kontroli przy wznowieniu. */
interface Transcript {
  version: number;
  sessionId: string;
  model: string;
  cwd: string;
  savedAt: string;
  messages: MessageParam[];
}

function transcriptPath(dir: string, fileName: string): string {
  return join(dir, fileName);
}

/** Zapisuje historię atomowo z prawami 0600, bo zawiera treść rozmowy i wyniki narzędzi. */
function saveTranscript(path: string, transcript: Omit<Transcript, "version">): void {
  const body: Transcript = { version: TRANSCRIPT_VERSION, ...transcript };
  writeFileAtomicSync(path, `${JSON.stringify(body)}\n`, { mode: 0o600 });
}

/**
 * Odczytuje historię wznawianej sesji. Brak pliku albo nieznany format kończy się błędem, ponieważ
 * wznowienie z pustą historią wyglądałoby dla operatora jak utrata rozmowy.
 */
function loadTranscript(path: string): Transcript {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf-8"));
  } catch (failure) {
    throw new DanacoError("ERR_ENGINE_RESUME", `No saved conversation could be read from ${path}.`, { cause: failure });
  }
  const transcript = parsed as Partial<Transcript>;
  if (transcript.version !== TRANSCRIPT_VERSION || !Array.isArray(transcript.messages)) {
    throw new DanacoError("ERR_ENGINE_RESUME", `The saved conversation in ${path} has an unsupported format.`);
  }
  return transcript as Transcript;
}

export { TRANSCRIPT_VERSION, loadTranscript, saveTranscript, transcriptPath };
export type { Transcript };
