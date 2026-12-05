// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/exec-tracker.ts
// Responsibility:   moduł śledzi przebieg polecenia pracującego w tle, utrzymując ostatni niepusty wiersz wyjścia oraz okresowo zapisując stan zadania, tak aby użytkownik widział postęp bez przeglądania całości wyjścia.
// Dependencies:     typ zegara z modułu shared; funkcje przycinania i usuwania sekwencji sterujących z modułu agents/worker-exit; typ magazynu zadań z modułu agents/worker-ports.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { Clock } from "@danaco-code-cli/shared/index.ts";
import { clip, stripEscapes } from "./worker-exit.ts";
import type { JobStore } from "./worker-ports.ts";

/**
 * Uruchamia zadanie powtarzane w stałym odstępie czasu na podstawie zegara. Odliczanie nie wstrzymuje
 * zakończenia procesu, dlatego nie wymaga zatrzymania przy wyjściu.
 *
 * @param clock Zegar dostarczający mechanizm odmierzania czasu.
 * @param ms Odstęp powtarzania w milisekundach.
 * @param task Zadanie wywoływane po każdym odstępie.
 * @returns Funkcja zatrzymująca powtarzanie.
 * @remarks Metoda planuje cykliczne wywołania za pośrednictwem zegara.
 */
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

const CURSOR_BACK = /\u001b\[\d*D/g;

const CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

/**
 * Normalizuje fragment wyjścia, usuwając sekwencje sterujące oraz ujednolicając znaki końca wiersza.
 *
 * @param chunk Fragment surowego wyjścia.
 * @returns Znormalizowany fragment wyjścia z ujednoliconymi znakami końca wiersza.
 */
function normalizeOutput(chunk: string): string {
  const marked = chunk.includes("\u001b")
    ? stripEscapes(chunk.replace(CURSOR_BACK, "\u0000"))
    : chunk;
  return marked.replace(/\r\n?/g, "\n").replace(/\u0000+$/, "").replace(/\u0000/g, "\n");
}

/** Limity śledzenia przebiegu: odstęp zapisu stanu oraz maksymalna długość śledzonego wiersza. */
interface ExecTrackerLimits {
  trackMs: number;
  lineChars: number;
}

/**
 * Narzędzie śledzące przebieg polecenia: przyjmuje fragmenty wyjścia, zwalnia zasoby oraz udostępnia
 * ostatni śledzony wiersz.
 */
interface ExecTracker {
  feed(chunk: string): void;
  dispose(): void;
  readonly lastLine: string;
}

/**
 * Tworzy narzędzie śledzące przebieg polecenia pracującego w tle. Niezakończony ostatni wiersz
 * oznacza oczekiwanie na dane, na przykład na odpowiedź użytkownika. Ten sam stan z tym samym
 * szczegółem nie jest zapisywany ponownie, aby uniknąć powielania zapisów.
 *
 * @param short Krótki identyfikator zadania w magazynie zadań.
 * @param store Magazyn zadań, do którego zapisywany jest stan przebiegu.
 * @param clock Zegar sterujący okresowym zapisem stanu.
 * @param limits Limity śledzenia przebiegu.
 * @returns Narzędzie śledzące przebieg polecenia.
 * @remarks Narzędzie planuje okresowe zapisy do magazynu zadań za pośrednictwem zegara.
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
