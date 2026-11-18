// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł watchdoga strumienia. Odpowiada za wykrycie zamarcia strumienia odpowiedzi (brak bajtów
// przez zadany czas) z ostrzeżeniami o częściowym zastoju, odróżnienie uśpienia systemu od
// prawdziwego zastoju oraz wyliczenie progów bezczynności z ustawień i ich granic.

import { DanacoError, systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import type { SectorKeys } from "./keys.ts";
import type { Logger } from "./log.ts";

// --- Błędy watchdoga ---
/**
 * Błąd zamarcia strumienia: brak bajtów przez `idleMs`, z liczbą odebranych bajtów i czasem
 * do pierwszego bajtu.
 */
class StreamIdleTimeoutError extends DanacoError {
  readonly idleMs: number;
  readonly bytesReceived: number;
  readonly ttfbMs: number | null;
  readonly sleptMs: number;
  constructor(idleMs: number, bytesReceived: number, ttfbMs: number | null, sleptMs: number) {
    super("STREAM_IDLE_TIMEOUT", `stream idle: no bytes for ${idleMs}ms`);
    this.name = "StreamIdleTimeoutError";
    this.idleMs = idleMs;
    this.bytesReceived = bytesReceived;
    this.ttfbMs = ttfbMs;
    this.sleptMs = sleptMs;
  }
}

/**
 * Błąd uśpienia systemu w trakcie strumienia; żądanie jest przerywane, aby ponowić je na
 * nowym połączeniu.
 */
class StreamSuspendedError extends DanacoError {
  readonly sleptMs: number;
  constructor(sleptMs: number) {
    super("StreamSuspended", "Stream watchdog detected system suspend; aborting to retry on a fresh connection");
    this.name = "StreamSuspendedError";
    this.sleptMs = sleptMs;
  }
}

// --- Progi bezczynności z ustawień ---
/** Ogranicza wartość do przedziału [min, max]. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Parsuje liczbę sekund z tekstu ustawienia; wartości niebędące skończoną liczbą dodatnią
 * dają `undefined`.
 */
function positiveSeconds(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * Próg bezczynności strumienia w milisekundach: jawne ustawienie omija dolny próg; w przeciwnym
 * razie wartość domyślna podniesiona do dolnego progu; wynik ograniczony do [minimum, maksimum].
 */
function streamIdleTimeoutMs(keys: SectorKeys): number {
  const explicit = positiveSeconds(keys.streamIdleTimeoutSeconds);
  const seconds = explicit ?? Math.max(keys.streamIdleDefaultSeconds, keys.streamIdleFloorSeconds);
  return clamp(seconds, keys.timeoutMinSeconds, keys.streamIdleMaxSeconds) * 1000;
}

/** Czas oczekiwania na pierwszy bajt: jawne ustawienie w granicach albo próg bezczynności. */
function firstByteTimeoutMs(keys: SectorKeys): number {
  const explicit = positiveSeconds(keys.streamFirstByteTimeoutSeconds);
  return explicit === undefined ? streamIdleTimeoutMs(keys) : clamp(explicit, keys.timeoutMinSeconds, keys.streamIdleMaxSeconds) * 1000;
}

// --- Rozpoznanie uśpienia systemu ---
/** Dane do oceny, czy odliczanie spóźniło się przez uśpienie systemu. */
interface SuspendCheck {
  armedAtMonotonic: number;
  armedAtWall: number;
  idleMs: number;
}

/**
 * Ocenia uśpienie: `lateMs` to opóźnienie odpalenia względem zegara monotonicznego, `sleptMs`
 * różnica między upływem czasu ściennego i monotonicznego; uśpienie, gdy odliczanie nie było
 * spóźnione o ponad połowę progu, a przeskok zegara ściennego przekracza połowę progu.
 */
function detectSuspend(clock: Clock, check: SuspendCheck): { lateMs: number; sleptMs: number; suspended: boolean } {
  const monotonicElapsed = clock.monotonicNow() - check.armedAtMonotonic;
  const wallElapsed = clock.now() - check.armedAtWall;
  const lateMs = Math.round(monotonicElapsed - check.idleMs);
  const sleptMs = Math.max(0, Math.round(wallElapsed - monotonicElapsed));
  return { lateMs, sleptMs, suspended: lateMs < -check.idleMs / 2 && sleptMs > check.idleMs / 2 };
}

// --- Owinięcie strumienia bajtów watchdogiem ---
/** Zależności watchdoga: progi, zegar, dziennik i funkcja przerwania żądania. */
interface WatchdogOptions {
  idleMs: number;
  stallStepsMs: readonly number[];
  clock?: Clock;
  logger?: Logger;
  abort: (error: Error) => void;
}

/**
 * Owija strumień bajtów: każdy odczyt ponownie uzbraja odliczanie; po kolejnych krokach zastoju
 * loguje ostrzeżenie; po upływie progu bez bajtów przerywa strumień błędem bezczynności albo,
 * gdy wykryto uśpienie systemu, błędem uśpienia. Pierwszy niepusty fragment ustala czas do
 * pierwszego bajtu.
 */
function watchStream(source: ReadableStream<Uint8Array>, options: WatchdogOptions): ReadableStream<Uint8Array> {
  const clock = options.clock ?? systemClock;
  const reader = source.getReader();
  const startedAt = clock.monotonicNow();
  let bytes = 0;
  let ttfb: number | null = null;
  let lastChunkAt = startedAt;
  let cancelIdle: (() => void) | null = null;
  const cancelStalls: Array<() => void> = [];
  const clear = (): void => {
    cancelIdle?.();
    cancelIdle = null;
    for (const cancel of cancelStalls.splice(0)) cancel();
  };
  const arm = (): void => {
    clear();
    const armedAtMonotonic = clock.monotonicNow();
    const armedAtWall = clock.now();
    for (const step of options.stallStepsMs) {
      if (step >= options.idleMs) continue;
      cancelStalls.push(
        clock.setTimeout(() => {
          const age = Math.round(clock.monotonicNow() - lastChunkAt);
          options.logger?.warn(`[Stall] stream_idle_partial lastChunkAgeMs=${age} bytesTotal=${bytes} idleDeadlineMs=${options.idleMs}`);
        }, step),
      );
    }
    cancelIdle = clock.setTimeout(() => {
      const verdict = detectSuspend(clock, { armedAtMonotonic, armedAtWall, idleMs: options.idleMs });
      const error = verdict.suspended
        ? new StreamSuspendedError(verdict.sleptMs)
        : new StreamIdleTimeoutError(options.idleMs, bytes, ttfb, verdict.sleptMs);
      options.logger?.warn(
        verdict.suspended
          ? `[byte-watchdog] aborting: late=${verdict.lateMs}ms slept=${verdict.sleptMs}ms (sleep/suspend)`
          : `[byte-watchdog] firing: idle=${options.idleMs}ms late=${verdict.lateMs}ms`,
      );
      clear();
      options.abort(error);
      void reader.cancel(error).catch(() => {});
    }, options.idleMs);
  };
  return new ReadableStream<Uint8Array>({
    start: () => arm(),
    async pull(controller) {
      let result: Awaited<ReturnType<typeof reader.read>>;
      try {
        result = await reader.read();
      } catch (error) {
        clear();
        controller.error(error);
        return;
      }
      if (result.done) {
        clear();
        controller.close();
        return;
      }
      if (result.value.byteLength > 0 && ttfb === null) ttfb = Math.round(clock.monotonicNow() - startedAt);
      bytes += result.value.byteLength;
      lastChunkAt = clock.monotonicNow();
      arm();
      controller.enqueue(result.value);
    },
    cancel(reason) {
      clear();
      return reader.cancel(reason);
    },
  });
}

export type { SuspendCheck, WatchdogOptions };
export { StreamIdleTimeoutError, StreamSuspendedError, streamIdleTimeoutMs, firstByteTimeoutMs, detectSuspend, watchStream, clamp, positiveSeconds };
