// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rozruch sesji: tworzy Code CLI przez `createEngine` i zwraca uchwyt z idempotentnym zamknięciem
// bramy oraz procesów programów, także po sygnale zakończenia.

import { createEngine } from "../engine/index.ts";
import type { Engine, EngineOptions } from "../engine/index.ts";

interface BootedSession {
  engine: Engine;
  close(): void;
}

type StopSignal = "SIGTERM" | "SIGHUP";

interface SignalHost {
  once(signal: StopSignal, handler: () => void): unknown;
  off(signal: StopSignal, handler: () => void): unknown;
}

interface BootOptions extends EngineOptions {
  create?: (options: EngineOptions) => Promise<Engine>;
  signals?: SignalHost | null;
  onSignal?: (signal: string) => void;
}

const SIGNALS: StopSignal[] = ["SIGTERM", "SIGHUP"];

/** Błąd jednego zasobu nie blokuje zwolnienia pozostałych. */
function releaseEngine(engine: Engine): void {
  for (const release of [() => engine.programs.close(), () => engine.gateway.close()]) {
    try {
      release();
    } catch {
      continue;
    }
  }
}

async function bootSession(options: BootOptions): Promise<BootedSession> {
  const { create = createEngine, signals = process, onSignal, ...engineOptions } = options;
  const engine = await create(engineOptions);
  let closed = false;
  const handlers: Array<{ signal: StopSignal; handler: () => void }> = [];
  const close = (): void => {
    if (closed) return;
    closed = true;
    for (const { signal, handler } of handlers) signals?.off(signal, handler);
    releaseEngine(engine);
  };
  if (signals) {
    for (const signal of SIGNALS) {
      const handler = (): void => {
        close();
        onSignal?.(signal);
      };
      handlers.push({ signal, handler });
      signals.once(signal, handler);
    }
  }
  return { engine, close };
}

export { bootSession, releaseEngine };
export type { BootedSession, BootOptions, SignalHost, StopSignal };
