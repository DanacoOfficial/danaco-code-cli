// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: cloud/io (sektor cloud Danaco Code).
// Odpowiedzialność: moduł zawiera elementy wspólne trybów uruchamianych z wiersza poleceń: opis terminala
//   procesu (wyjścia tekstowe, informacja o terminalu interaktywnym, wejście), zamianę błędu na komunikat dla
//   użytkownika wraz z kodem wyjścia, sygnał przerwania powiązany z sygnałami procesu oraz odczyt całego
//   strumienia wejścia.
// Zależności: moduł cloud/endpoint.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
