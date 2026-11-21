// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wspólne pomocnicze elementy testów sektora cloud: uruchomienie usługi zgodnej z umową, klient bramy z
// tokenem testowym, fabryka procesów sesji uruchamiająca proces testowy oraz zbieranie wyjścia.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodeApiClient } from "../../../src/cloud/client.ts";
import { createSpawnFactory } from "../../../src/cloud/process.ts";
import type { SessionProcessFactory, SessionSpec } from "../../../src/cloud/process.ts";
import { runRunner } from "../../../src/cloud/runner.ts";
import { FakeGateway } from "./fake-gateway.ts";

/** Ta stała zawiera ścieżkę procesu sesji używanego w testach. */
const FAKE_SESSION = new URL("./fake-session.ts", import.meta.url).pathname;

/** Ten interfejs opisuje uruchomioną usługę testową razem z adresem i klientem. */
interface Started {
  gateway: FakeGateway;
  url: string;
  env: Record<string, string>;
  client: () => CodeApiClient;
}

/** Ta funkcja uruchamia usługę testową z jednym środowiskiem chmury i zwraca jej opis. */
function startGateway(options: { withCloud?: boolean } = {}): Started {
  const gateway = new FakeGateway();
  const url = gateway.start();
  if (options.withCloud !== false) {
    gateway.addCloudEnvironment("env-linux", "Linux", "linux", true);
    gateway.addCloudEnvironment("env-windows", "Windows", "windows");
    gateway.addCloudEnvironment("env-android", "Android", "android");
    gateway.addCloudEnvironment("env-studio", "Design Studio", "design_studio");
  }
  const env = { DANACO_CODE_API_URL: url };
  return { gateway, url, env, client: () => new CodeApiClient({ env, token: async () => gateway.token }) };
}

/** Ta fabryka uruchamia proces sesji testowy i przekazuje mu specyfikację sesji jako pierwszy argument. */
const fakeSessionFactory: SessionProcessFactory = createSpawnFactory((spec: SessionSpec) => [process.execPath, FAKE_SESSION, JSON.stringify(spec)]);

/** Ta funkcja czeka na spełnienie warunku nie dłużej niż podaną liczbę milisekund i zgłasza błąd po przekroczeniu czasu. */
async function eventually(condition: () => boolean, label: string, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`przekroczono czas oczekiwania: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

/** Ten interfejs opisuje program wykonawczy uruchomiony w tle na czas testu. */
interface LaunchedRunner {
  readonly done: Promise<number>;
  stop(): Promise<number>;
}

/** Ta funkcja uruchamia program wykonawczy z procesem sesji testowym i zwraca uchwyt do jego zatrzymania. */
function launchRunnerFor(started: Started, environmentId?: string): LaunchedRunner {
  const workDir = mkdtempSync(join(tmpdir(), "danaco-runner-"));
  const abort = new AbortController();
  const done = runRunner({
    api: started.client(),
    ...(environmentId === undefined ? {} : { environmentId }),
    factory: fakeSessionFactory,
    workDir,
    version: "test",
    log: () => undefined,
    signal: abort.signal,
    pollWaitMs: 50,
    worker: { pollWaitMs: 100, heartbeatMs: 40 },
  }).finally(() => rmSync(workDir, { recursive: true, force: true }));
  return {
    done,
    stop: () => {
      abort.abort();
      return done;
    },
  };
}

/** Ten interfejs opisuje kolejkę wierszy wejścia, do której test dopisuje wiersze, a potem ją zamyka. */
interface LineQueue {
  readonly iterable: AsyncIterable<string>;
  push(line: string): void;
  close(): void;
}

/** Ta funkcja tworzy kolejkę wierszy wejścia czytaną jak standardowe wejście procesu. */
function lineQueue(): LineQueue {
  const lines: string[] = [];
  let closed = false;
  const iterable: AsyncIterable<string> = {
    async *[Symbol.asyncIterator]() {
      for (;;) {
        const next = lines.shift();
        if (next !== undefined) yield next;
        else if (closed) return;
        else await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
  };
  return { iterable, push: (line) => void lines.push(line), close: () => void (closed = true) };
}

export { FAKE_SESSION, eventually, fakeSessionFactory, launchRunnerFor, lineQueue, startGateway };
export type { LaunchedRunner, LineQueue, Started };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
