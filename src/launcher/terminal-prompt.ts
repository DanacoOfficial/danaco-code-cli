// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Znak zachęty sesji terminala: wiersz Operatora albo wybudzenie zdarzeniem zadania w tle.

import type { WakePort } from "../engine/turns.ts";

/** Część interfejsu wiersza poleceń potrzebna do pytania z przerwaniem i odtworzenia wpisywanego tekstu. */
interface PromptReader {
  readonly line: string;
  question(query: string, options: { signal: AbortSignal }): Promise<string>;
  write(text: string): void;
}

type Prompted =
  | { kind: "line"; text: string }
  /** Zdarzenia czekają na turę; `typed` to tekst wpisany przez Operatora przed przerwaniem pytania. */
  | { kind: "wake"; typed: string }
  | { kind: "end" };

/**
 * Czeka na wiersz Operatora. Gdy zdarzenia zadań w tle czekają na agenta, pytanie jest przerywane, aby tura
 * ze zdarzeń zaczęła się bez wiadomości Operatora; tekst wpisany do tej chwili wraca przy następnym pytaniu.
 */
async function promptOrWake(reader: PromptReader, wake: Pick<WakePort, "pending" | "subscribe"> | undefined, query: string, typed = ""): Promise<Prompted> {
  if (wake?.pending() === true) return { kind: "wake", typed };
  const controller = new AbortController();
  const stop = wake?.subscribe(() => {
    if (wake.pending()) controller.abort();
  });
  try {
    const asked = reader.question(query, { signal: controller.signal });
    if (typed !== "") reader.write(typed);
    return { kind: "line", text: await asked };
  } catch {
    return controller.signal.aborted ? { kind: "wake", typed: reader.line } : { kind: "end" };
  } finally {
    stop?.();
  }
}

export { promptOrWake };
export type { PromptReader, Prompted };
