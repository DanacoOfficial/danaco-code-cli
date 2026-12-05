// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native/fake-transport.ts
// Responsibility:   Mock transportu wykonania celu zdalnego do testów narzędzi natywnych: zapisuje żądania uruchomienia procesów, odpowiada według przekazanej funkcji i udostępnia system plików w pamięci. Nie nawiązuje żadnego połączenia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { SshTargetDescriptor } from "@danaco-code-cli/config/targets.ts";
import { TransportError } from "@danaco-code-cli/engine/transport/transport.ts";
import type { ExecutionTransport, FileStat, SpawnOutcome, SpawnRequest, TransportFs } from "@danaco-code-cli/engine/transport/transport.ts";

/** Katalog domowy konta na mocku celu zdalnego. */
const HOME = "/home/agent";

const DESCRIPTOR: SshTargetDescriptor = {
  kind: "ssh",
  host: "host.example",
  port: 22,
  user: "agent",
  keyFile: undefined,
  knownHosts: undefined,
  authMethod: "key",
  hostKeyCheck: "accept-new",
  remoteCwd: undefined,
  connectTimeoutS: 5,
  aliveIntervalS: 30,
};

function outcome(partial: Partial<SpawnOutcome> = {}): SpawnOutcome {
  return { exitCode: 0, signal: null, timedOut: false, stdout: "", stderr: "", durationMs: 1, ...partial };
}

/** Odpowiedź mocka na żądanie procesu; `undefined` oznacza odpowiedź domyślną (kod 0, puste wyjście). */
type Responder = (request: SpawnRequest, index: number) => Partial<SpawnOutcome> | undefined;

/** Transport zdalny w pamięci (mock): pliki w mapie, procesy przez funkcję odpowiadającą. */
class FakeTransport implements ExecutionTransport {
  readonly kind = "ssh" as const;
  readonly descriptor: SshTargetDescriptor;
  readonly fs: TransportFs;
  readonly calls: SpawnRequest[] = [];
  readonly files = new Map<string, string>();
  readonly directories = new Set<string>([HOME, "/", "/tmp"]);
  readonly modes = new Map<string, number>();
  #responder: Responder;

  constructor(responder: Responder = () => undefined, descriptor: SshTargetDescriptor = DESCRIPTOR) {
    this.#responder = responder;
    this.descriptor = descriptor;
    this.fs = this.#buildFs();
  }

  respond(responder: Responder): void {
    this.#responder = responder;
  }

  /** Wywołania pomijające sondowanie katalogu domowego. */
  work(): SpawnRequest[] {
    return this.calls.filter((call) => !isProbe(call));
  }

  async spawn(request: SpawnRequest): Promise<SpawnOutcome> {
    this.calls.push(request);
    if (isProbe(request)) return outcome({ stdout: HOME });
    const answer = this.#responder(request, this.work().length - 1);
    for (const [stream, text] of [["stdout", answer?.stdout], ["stderr", answer?.stderr]] as const) {
      if (text === undefined || text === "") continue;
      for (const line of text.replace(/\n$/, "").split("\n")) request.onLine?.(stream, line);
    }
    return outcome(answer);
  }

  async close(): Promise<void> {}

  #buildFs(): TransportFs {
    const missing = (path: string): TransportError => new TransportError("ERR_TRANSPORT_FS_STAT", "brak wpisu: " + path);
    return {
      readFile: async (path) => {
        const text = this.files.get(path);
        if (text === undefined) throw missing(path);
        return text;
      },
      writeFile: async (path, content) => {
        this.files.set(path, content);
      },
      stat: async (path): Promise<FileStat> => {
        const text = this.files.get(path);
        if (text !== undefined) return { path, size: Buffer.byteLength(text), isDirectory: false, isFile: true, mode: this.modes.get(path) ?? 0o644, modifiedMs: 1_700_000_000_000 };
        if (this.directories.has(path)) return { path, size: 0, isDirectory: true, isFile: false, mode: 0o755, modifiedMs: 1_700_000_000_000 };
        throw missing(path);
      },
      list: async () => [],
      remove: async (path) => {
        this.files.delete(path);
      },
      mkdir: async (path) => {
        this.directories.add(path);
      },
      exists: async (path) => this.files.has(path) || this.directories.has(path),
      realpath: async (path) => path,
    };
  }
}

function isProbe(request: SpawnRequest): boolean {
  return request.argv[0] === "sh" && request.argv[2] === 'printf "%s" "$HOME"';
}

export { DESCRIPTOR, FakeTransport, HOME, outcome };
export type { Responder };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
