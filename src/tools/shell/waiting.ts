// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł oczekiwania na zadania. Odpowiada za czekanie na koniec zadania, na koniec dowolnego
// z wielu zadań oraz na zdarzenie wyjścia (nowe wiersze albo wiersz pasujący do wzorca), zawsze
// z górną granicą czasu i z przerwaniem po anulowaniu wywołania.

import { sleep } from "../../shared/index.ts";
import type { Clock } from "../../shared/index.ts";
import { readChunk } from "./files.ts";
import type { Job } from "./job.ts";
import type { Notifier } from "./notifier.ts";
import { cleanText } from "./text.ts";

// --- Kontrakt menedżera potrzebny oczekiwaniu ---
/**
 * Część menedżera używana przez oczekiwanie: zegar, odczyt stanu, sygnał zadania i limit odczytu.
 */
interface WaitHost {
  clock: Clock;
  readCap: number;
  refresh(job: Job): Job;
  event(job: Job): Notifier | undefined;
}

/** Krok oczekiwania: budzenie sygnałem zadania (do 200 ms) albo krótki sen (do 100 ms). */
async function pauseStep(host: WaitHost, job: Job, remaining: number): Promise<void> {
  const event = host.event(job);
  if (event !== undefined) await event.wait(Math.min(remaining, 200), host.clock);
  else await sleep(Math.min(remaining, 100), host.clock);
}

// --- Koniec zadania ---
/** Czeka do zakończenia zadania albo upływu `timeoutMs` (albo anulowania przez `signal`). */
async function waitDone(host: WaitHost, job: Job, timeoutMs: number, signal?: AbortSignal): Promise<Job> {
  const end = host.clock.monotonicNow() + Math.max(0, timeoutMs);
  for (;;) {
    host.refresh(job);
    if (job.finished) return job;
    const remaining = end - host.clock.monotonicNow();
    if (remaining <= 0 || signal?.aborted === true) return job;
    await pauseStep(host, job, remaining);
  }
}

/**
 * Czeka do `timeoutMs` na zakończenie któregokolwiek z `jobs`; zwraca najwcześniej zakończone albo
 * `null`.
 */
async function waitAny(host: WaitHost, jobs: Job[], timeoutMs: number, signal?: AbortSignal): Promise<Job | null> {
  const end = host.clock.monotonicNow() + Math.max(0, timeoutMs);
  for (;;) {
    const done = jobs.filter((job) => host.refresh(job).finished);
    if (done.length > 0)
      return done.reduce((best, job) => ((job.ended ?? Number.POSITIVE_INFINITY) < (best.ended ?? Number.POSITIVE_INFINITY) ? job : best));
    const remaining = end - host.clock.monotonicNow();
    if (remaining <= 0 || signal?.aborted === true) return null;
    await sleep(Math.min(remaining, 50), host.clock);
  }
}

// --- Zdarzenie wyjścia ---
/**
 * Jeden odczyt nowego wyjścia (przesuwa `positions`): czy jest zdarzenie i przesunięcia początku
 * odczytu.
 */
function poll(host: WaitHost, job: Job, positions: number[], paths: string[], pattern: RegExp | null): [boolean, [number, number]] {
  const begin: [number, number] = [positions[0] ?? 0, positions[1] ?? 0];
  const chunks: string[] = [];
  paths.forEach((file, index) => {
    const chunk = readChunk(file, positions[index] ?? 0, host.readCap, job.finished);
    positions[index] = chunk.offset;
    chunks.push(cleanText(chunk.text, { repeats: false }));
  });
  if (pattern !== null) return [chunks.some((chunk) => chunk.split("\n").some((line) => pattern.test(line))), begin];
  return [chunks.some((chunk) => chunk.trim() !== ""), begin];
}

/**
 * Czeka na koniec zadania, nowe wyjście (`until` output albo any) albo wiersz pasujący do
 * wzorca; każdy bajt czytany raz. Zwraca przesunięcia, od których czytać wynik: początek porcji
 * z trafieniem albo przesunięcia wejściowe.
 */
async function waitEvent(host: WaitHost, job: Job, offsets: [number, number], timeoutMs: number, until: string, pattern: RegExp | null, signal?: AbortSignal): Promise<[number, number]> {
  const end = host.clock.monotonicNow() + Math.max(0, timeoutMs);
  const positions = [...offsets];
  const paths = job.meta.merge_stderr ? [job.stdoutPath] : [job.stdoutPath, job.stderrPath];
  for (;;) {
    host.refresh(job);
    if (pattern !== null || until === "output" || until === "any") {
      const [found, begin] = poll(host, job, positions, paths, pattern);
      if (found) return pattern !== null ? begin : offsets;
    }
    if (job.finished) return offsets;
    const remaining = end - host.clock.monotonicNow();
    if (remaining <= 0 || signal?.aborted === true) return offsets;
    await pauseStep(host, job, remaining);
  }
}

export { waitDone, waitAny, waitEvent };
export type { WaitHost };
