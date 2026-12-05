// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/cloud/io.ts
// Responsibility:   moduł zawiera elementy wspólne trybów uruchamianych z wiersza poleceń: opis terminala procesu (wyjścia tekstowe, informacja o terminalu interaktywnym, wejście), zamianę błędu na komunikat dla użytkownika wraz z kodem wyjścia, sygnał przerwania powiązany z sygnałami procesu oraz odczyt całego strumienia wejścia.
// Dependencies:     moduł cloud/endpoint.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { CloudUnavailableError, UNAVAILABLE_EXIT_CODE } from "./endpoint.ts";

/** Interfejs opisuje terminal procesu: wyjścia tekstowe, informację o terminalu interaktywnym i wejście. */
interface LaunchIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly interactive: boolean;
  readonly stdin: NodeJS.ReadableStream;
}

/** Funkcja tworzy terminal procesu na podstawie standardowych strumieni bieżącego procesu. */
function processLaunchIo(): LaunchIo {
  return {
    stdout: (text) => void process.stdout.write(text),
    stderr: (text) => void process.stderr.write(text),
    interactive: process.stdin.isTTY === true,
    stdin: process.stdin,
  };
}

/** Funkcja zamienia błąd na komunikat dla użytkownika i kod wyjścia procesu. */
function failure(error: unknown, io: LaunchIo): number {
  io.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
  return error instanceof CloudUnavailableError ? UNAVAILABLE_EXIT_CODE : 1;
}

/** Funkcja tworzy sygnał przerwania uruchamiany sygnałami SIGINT i SIGTERM procesu. */
function processAbort(): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();
  const handler = (): void => controller.abort();
  process.once("SIGINT", handler);
  process.once("SIGTERM", handler);
  return {
    signal: controller.signal,
    dispose: () => {
      process.off("SIGINT", handler);
      process.off("SIGTERM", handler);
    },
  };
}

/** Funkcja czyta cały strumień wejścia jako tekst UTF-8. */
async function readAll(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks).toString("utf8");
}

export { failure, processAbort, processLaunchIo, readAll };
export type { LaunchIo };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
