// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Tryb dołączenia nasłuchuje na gnieździe uniksowym zamiast stdio.

import { createServer, type Socket } from "node:net";
import { rmSync } from "node:fs";

interface Connection {
  input: AsyncIterable<Uint8Array>;
  write(text: string): void;
  close(): void;
}

function createConnection(socket: Socket): Connection {
  return {
    input: socket as unknown as AsyncIterable<Uint8Array>,
    write: (text) => {
      socket.write(text);
    },
    close: () => socket.end(),
  };
}

async function serveOverSocket(
  path: string,
  run: (connection: Connection) => Promise<number>,
): Promise<number> {
  try {
    rmSync(path, { force: true });
  } catch {
    // brak pliku gniazda jest stanem oczekiwanym
  }
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, resolve);
  });
  let socket: Socket | undefined;
  try {
    socket = await new Promise<Socket>((resolve) => {
      server.once("connection", (connection) => {
        server.close();
        resolve(connection);
      });
    });
    return await run(createConnection(socket));
  } finally {
    socket?.end();
    try {
      rmSync(path, { force: true });
    } catch {
      // gniazdo mogło już zniknąć
    }
  }
}

export { serveOverSocket };
export type { Connection };
