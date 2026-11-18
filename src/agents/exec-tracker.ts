// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Śledzenie polecenia uruchomionego w tle. Z surowego wyjścia pseudoterminala wydobywamy ostatni
// niepusty wiersz i co pewien czas zapisujemy stan zadania (praca, oczekiwanie na dane,
// bezczynność), aby użytkownik widział postęp bez przeglądania całego wyjścia.

import type { Clock } from "../shared/index.ts";
import { clip, stripEscapes } from "./worker-exit.ts";
import type { JobStore } from "./worker-ports.ts";

/** Odliczanie nie wstrzymuje zakończenia procesu, więc nie trzeba go zatrzymywać przy wyjściu. */
function repeatEvery(clock: Clock, ms: number, task: () => void): () => void {
  let stopped = false;
  let cancel: () => void = () => {};
  const arm = (): void => {
    cancel = clock.setTimeout(
      () => {
        if (stopped) return;
        task();
        if (!stopped) arm();
      },
      ms,
      { unref: true },
    );
  };
  arm();
  return () => {
    stopped = true;
    cancel();
  };
}

/** Cofnięcie kursora w wyjściu polecenia oddziela kolejne wiersze. */
const CURSOR_BACK = /\u001b\[\d*D/g;

const CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

/** Cofnięcia kursora i powroty karetki traktujemy jak końce wierszy, a inne sekwencje usuwamy. */
function normalizeOutput(chunk: string): string {
  const marked = chunk.includes("\u001b")
    ? stripEscapes(chunk.replace(CURSOR_BACK, "\u0000"))
    : chunk;
  return marked.replace(/\r\n?/g, "\n").replace(/\u0000+$/, "").replace(/\u0000/g, "\n");
}

interface ExecTrackerLimits {
  trackMs: number;
  lineChars: number;
}

interface ExecTracker {
  feed(chunk: string): void;
  dispose(): void;
  readonly lastLine: string;
}

/**
 * Niezakończony ostatni wiersz oznacza oczekiwanie na dane (np. na odpowiedź użytkownika). Ten sam
 * stan z tym samym szczegółem nie jest zapisywany ponownie, aby nie powielać zapisów.
 */
function createExecTracker(
  short: string,
  store: JobStore,
  clock: Clock,
  limits: ExecTrackerLimits,
): ExecTracker {
  let pending = "";
  let line = "";
  let atLineStart = true;
  let lastFeedAt = 0;
  let lastKey = "";
  let disposed = false;
  const lastLine = (): string => clip(line.replace(CONTROL_CHARS, ""), limits.lineChars);
  const publish = (state: string, tempo: "active" | "blocked" | "idle"): void => {
    const detail = lastLine();
    const key = state + "|" + tempo + "|" + detail;
    if (key === lastKey) return;
    lastKey = key;
    void store
      .read(short)
      .then((job) => {
        if (!job || disposed) return undefined;
        const updatedAt = new Date(clock.now()).toISOString();
        return store.write(short, { ...job, state, tempo, detail, updatedAt });
      })
      .catch(() => undefined);
  };
  const stop = repeatEvery(clock, limits.trackMs, () => {
    if (lastFeedAt > 0 && clock.now() - lastFeedAt < limits.trackMs) publish("working", "active");
    else if (!atLineStart && line) publish("blocked", "blocked");
    else publish("working", "idle");
  });
  return {
    feed(chunk) {
      const text = normalizeOutput(chunk);
      if (!text) return;
      lastFeedAt = clock.now();
      pending += text;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      atLineStart = pending === "";
      const previous = lines.findLast((candidate) => candidate.trim() !== "")?.trim();
      line = pending.trim() || previous || line;
      if (pending.length > limits.lineChars * 2) pending = pending.slice(-limits.lineChars);
      if (lastKey.startsWith("blocked|")) publish("working", "active");
    },
    dispose() {
      disposed = true;
      stop();
    },
    get lastLine() {
      return lastLine();
    },
  };
}

export { repeatEvery, normalizeOutput, createExecTracker };
export type { ExecTrackerLimits, ExecTracker };
