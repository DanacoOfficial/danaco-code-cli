// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/src/stream-monitor.ts
// Responsibility:   moduł wykrywa zamarcie strumienia odpowiedzi, odróżnia uśpienie systemu operacyjnego od zastoju przesyłu, wyznacza progi bezczynności oraz emituje ostrzeżenia o częściowym zastoju.
// Dependencies:     sektor współdzielony (typ zegara oraz zegar systemowy), typ SectorKeys z modułu keys oraz typ dziennika z modułu log.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { DanacoError, systemClock } from "@danaco-code-cli/shared/index.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";
import type { SectorKeys } from "./keys.ts";
import type { Logger } from "./log.ts";

/** To błąd zamarcia strumienia: brak bajtów przez `idleMs`. */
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

/** Błąd uśpienia systemu w trakcie strumienia; żądanie jest ponawiane na nowym połączeniu. */
class StreamSuspendedError extends DanacoError {
  readonly sleptMs: number;
  constructor(sleptMs: number) {
    super("StreamSuspended", "Stream monitor detected system suspend; aborting to retry on a fresh connection");
    this.name = "StreamSuspendedError";
    this.sleptMs = sleptMs;
  }
}

/** Ogranicza liczbę do przedziału domkniętego między wartością najmniejszą i największą. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Zwraca liczbę sekund tylko dla skończonej liczby dodatniej. */
function positiveSeconds(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * Próg bezczynności w ms: jawne ustawienie omija dolny próg, wartość domyślna jest do niego
 * podnoszona; wynik mieści się w granicach [minimum, maksimum].
 */
function streamIdleTimeoutMs(keys: SectorKeys): number {
  const explicit = positiveSeconds(keys.streamIdleTimeoutSeconds);
  const seconds = explicit ?? Math.max(keys.streamIdleDefaultSeconds, keys.streamIdleFloorSeconds);
  return clamp(seconds, keys.timeoutMinSeconds, keys.streamIdleMaxSeconds) * 1000;
}

/** To czas oczekiwania na pierwszy bajt: jawne ustawienie w granicach albo próg bezczynności. */
function firstByteTimeoutMs(keys: SectorKeys): number {
  const explicit = positiveSeconds(keys.streamFirstByteTimeoutSeconds);
  return explicit === undefined ? streamIdleTimeoutMs(keys) : clamp(explicit, keys.timeoutMinSeconds, keys.streamIdleMaxSeconds) * 1000;
}

/**
 * To dane sprawdzenia uśpienia procesu: chwile uzbrojenia według zegara monotonicznego i ściennego
 * oraz okres bezczynności.
 */
interface SuspendCheck {
  armedAtMonotonic: number;
  armedAtWall: number;
  idleMs: number;
}

/**
 * Ocenia uśpienie: `lateMs` to różnica między upływem czasu monotonicznego a progiem, `sleptMs`
 * to nadwyżka czasu ściennego nad monotonicznym. Uśpienie zachodzi, gdy czas monotoniczny upłynął
 * krócej niż połowa progu, a nadwyżka czasu ściennego przekracza połowę progu.
 */
function detectSuspend(clock: Clock, check: SuspendCheck): { lateMs: number; sleptMs: number; suspended: boolean } {
  const monotonicElapsed = clock.monotonicNow() - check.armedAtMonotonic;
  const wallElapsed = clock.now() - check.armedAtWall;
  const lateMs = Math.round(monotonicElapsed - check.idleMs);
  const sleptMs = Math.max(0, Math.round(wallElapsed - monotonicElapsed));
  return { lateMs, sleptMs, suspended: lateMs < -check.idleMs / 2 && sleptMs > check.idleMs / 2 };
}

/** To opcje czuwaka bezczynności strumienia: okres bezczynności, stopnie zwłoki i zegar. */
interface StreamMonitorOptions {
  idleMs: number;
  stallStepsMs: readonly number[];
  clock?: Clock;
  logger?: Logger;
  abort: (error: Error) => void;
}

/**
 * Owija strumień bajtów: każdy odczyt ponownie uzbraja odliczanie, kolejne kroki zastoju dają
 * ostrzeżenie, a po upływie progu strumień jest przerywany błędem bezczynności albo uśpienia.
 */
function watchStream(source: ReadableStream<Uint8Array>, options: StreamMonitorOptions): ReadableStream<Uint8Array> {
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
          ? `[byte-monitor] aborting: late=${verdict.lateMs}ms slept=${verdict.sleptMs}ms (sleep/suspend)`
          : `[byte-monitor] firing: idle=${options.idleMs}ms late=${verdict.lateMs}ms`,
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

export type { SuspendCheck, StreamMonitorOptions };
export { StreamIdleTimeoutError, StreamSuspendedError, streamIdleTimeoutMs, firstByteTimeoutMs, detectSuspend, watchStream, clamp, positiveSeconds };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
