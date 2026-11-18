// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł gniazda sterującego demona zadań w tle. Odpowiada za nasłuch na gnieździe lokalnym, odczyt
// żądania w postaci jednego wiersza JSON i odesłanie odpowiedzi wyznaczonej przez serwer
// sterujący; strumienie dołączenia i subskrypcji przekazuje portom nadzorcy.

import { unlink } from "node:fs/promises";
import { createServer } from "node:net";
import type { Server, Socket } from "node:net";
import { sleep, systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import {
  attachGate,
  awaitAck,
  dispatchAuthRefusal,
  earlyOp,
  gateOp,
  handleOp,
  oversizeRequest,
  parseRequestLine,
  replyOp,
  subscribeOpening,
} from "./control-server.ts";
import type {
  AckLimits,
  AttachGate,
  ControlResponse,
  EarlyHooks,
  ReplyPorts,
  ServerContext,
  WorkerHandle,
} from "./control-server.ts";
import type { DaemonOp, Dispatch, LeaseClient } from "./daemon-protocol.ts";

// --- Limity i porty gniazda ---
/** Limity gniazda sterującego: rozmiar i bezczynność żądania, ponawianie wiązania i czekanie. */
interface SocketLimits {
  requestMaxBytes: number;
  requestIdleMs: number;
  bindRetryMs: number;
  bindRetryStepMs: number;
  attachReadyWaitMs: number;
  subscribeTailLines: number;
  maxCells: number;
  ack: AckLimits;
}

/** Żądanie `attach` po odczycie i sprawdzeniu poprawności. */
type AttachOp = Extract<DaemonOp, { op: "attach" }>;

/**
 * Porty nadzorcy używane przez gniazdo: kontekst serwera, żądania wczesne i `reply`, kontrola
 * tożsamości klienta, rejestr dzierżaw, uruchomienie zlecenia oraz strumienie dołączenia i
 * subskrypcji.
 */
interface SocketPorts {
  context: ServerContext;
  hooks: EarlyHooks;
  reply: ReplyPorts;
  whenReady: Promise<void>;
  peerRejection(socket: Socket): string | undefined;
  onLease(socket: Socket, client: LeaseClient | null): void;
  onDispatch(dispatch: Dispatch): Promise<string>;
  onLegacyAttach(handle: WorkerHandle): Promise<boolean>;
  onAttach(socket: Socket, op: AttachOp, gate: AttachGate, rest: Buffer): void;
  onSubscribe(socket: Socket, handle: WorkerHandle): void;
}

// --- Zapis odpowiedzi ---
/** Zapisuje obiekt jako jeden wiersz JSON i zostawia gniazdo otwarte; pomija gniazdo zniszczone. */
function writeLine(socket: Socket, value: unknown): void {
  if (socket.destroyed) return;
  socket.write(JSON.stringify(value) + "\n");
}

/** Odsyła odpowiedź jako jeden wiersz JSON i kończy połączenie; pomija gniazdo zniszczone. */
function endWith(socket: Socket, response: ControlResponse): void {
  if (socket.destroyed) return;
  socket.end(JSON.stringify(response) + "\n");
}

/**
 * Zapisuje ramkę strumienia subskrypcji. Gniazdo, które zalega z odbiorem ponad limit żądania,
 * niszczy, zamiast buforować dalej.
 */
function writeFrame(socket: Socket, frame: unknown, maxBufferedBytes: number): void {
  if (socket.destroyed) return;
  if (socket.writableLength > maxBufferedBytes) {
    socket.destroy();
    return;
  }
  socket.write(JSON.stringify(frame) + "\n");
}

// --- Obsługa jednego żądania ---
/** Obsługuje `attach`: bramki, restart zadania starego typu albo przekazanie strumienia. */
async function serveAttach(
  socket: Socket,
  op: AttachOp,
  rest: Buffer,
  ports: SocketPorts,
): Promise<void> {
  const gate = await attachGate(op, ports.context);
  if (gate.kind === "refuse") return endWith(socket, gate.response);
  if (gate.kind === "legacy") {
    const unchanged = await ports.onLegacyAttach(gate.handle);
    if (!unchanged || socket.destroyed) {
      return endWith(socket, { ok: false, error: "supervisor restarting", code: "ERESPAWNING" });
    }
    return endWith(socket, gate.response);
  }
  if (socket.destroyed) return;
  ports.onLease(socket, null);
  ports.onAttach(socket, op, gate, rest);
}

/** Obsługuje `subscribe`: odmowa albo ramki początkowe, po których strumień trwa lub się kończy. */
function serveSubscribe(
  socket: Socket,
  op: Extract<DaemonOp, { op: "subscribe" }>,
  ports: SocketPorts,
  limits: SocketLimits,
): void {
  const opening = subscribeOpening(op, ports.context, limits.subscribeTailLines);
  if (!opening.ok) return endWith(socket, opening.response);
  ports.onLease(socket, null);
  for (const frame of opening.frames) writeFrame(socket, frame, limits.requestMaxBytes);
  if (opening.end) socket.end();
  else ports.onSubscribe(socket, opening.handle);
}

/** Obsługuje `dispatch`: klucz sterujący, porzucenie zerwanego połączenia i czekanie na worker. */
async function serveDispatch(
  socket: Socket,
  op: Extract<DaemonOp, { op: "dispatch" }>,
  ports: SocketPorts,
  limits: SocketLimits,
  clock: Clock,
): Promise<void> {
  if (!ports.context.keyMatches(op.auth)) return endWith(socket, dispatchAuthRefusal());
  await sleep(0, clock);
  if (socket.readableEnded || socket.destroyed) return;
  const deps = ackDeps(socket, clock);
  const dispatching = ports.onDispatch(op.d);
  const { short, nonce } = op.d;
  const context = ports.context;
  const response = await awaitAck(
    context,
    "dispatch",
    short,
    nonce,
    op.timeoutMs,
    limits.ack,
    deps,
    dispatching,
  );
  if (response) endWith(socket, response);
}

/** Zależności czekania na potwierdzenie oparte na zegarze i stanie gniazda klienta. */
function ackDeps(socket: Socket, clock: Clock) {
  return {
    now: (): number => clock.now(),
    sleep: (ms: number): Promise<void> => sleep(ms, clock),
    destroyed: (): boolean => socket.destroyed,
  };
}

/**
 * Obsługuje jedno żądanie w kolejności pierwowzoru: odczyt wiersza, żądania wczesne, czekanie na
 * gotowość przy `attach`, bramki, a potem żądanie właściwe. Dzierżawa zostawia gniazdo otwarte.
 */
async function serveLine(
  socket: Socket,
  line: string,
  rest: Buffer,
  ports: SocketPorts,
  limits: SocketLimits,
  clock: Clock,
): Promise<void> {
  const parsed = parseRequestLine(line);
  if (!parsed.ok) return endWith(socket, parsed.response);
  const request = parsed.request;
  const early = await earlyOp(request, ports.context, ports.hooks);
  if (early.kind === "response") return endWith(socket, early.response);
  if (early.kind === "lease") {
    ports.onLease(socket, early.client);
    return writeLine(socket, early.response);
  }
  if (!ports.context.ready() && request.op === "attach") {
    await Promise.race([ports.whenReady, sleep(limits.attachReadyWaitMs, clock)]);
    if (socket.destroyed) return;
  }
  const gate = gateOp(request, ports.context, limits.maxCells);
  if (!gate.ok) return endWith(socket, gate.response);
  const op = gate.op;
  switch (op.op) {
    case "await-ack": {
      const deps = ackDeps(socket, clock);
      const context = ports.context;
      const { short, nonce, timeoutMs } = op;
      const ack = limits.ack;
      const response = await awaitAck(context, "await-ack", short, nonce, timeoutMs, ack, deps);
      if (response) endWith(socket, response);
      return;
    }
    case "dispatch":
      return serveDispatch(socket, op, ports, limits, clock);
    case "reply":
      return endWith(socket, await replyOp(op, ports.context, ports.reply));
    case "attach":
      return serveAttach(socket, op, rest, ports);
    case "subscribe":
      return serveSubscribe(socket, op, ports, limits);
    default: {
      const response = await handleOp(op, ports.context);
      const unknown = { ok: false, error: "unknown op: " + op.op, code: "EUNKNOWN" };
      return endWith(socket, response ?? unknown);
    }
  }
}

// --- Serwer gniazda ---
/** Opis błędu do odpowiedzi: komunikat wyjątku albo jego postać tekstowa. */
function errorText(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

/** Zwraca kod błędu systemowego wyjątku albo `undefined`. */
function errorCode(failure: unknown): string | undefined {
  const code = (failure as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

/** Uchwyt uruchomionego gniazda sterującego: zamknięcie i liczba otwartych połączeń. */
interface ControlSocket {
  close(options?: { skipUnlink?: boolean }): Promise<void>;
  connectionCount(): number;
}

/**
 * Przyjmuje połączenie: po błędzie i po okresie bezczynności je niszczy, odrzuca klienta o obcej
 * tożsamości, zbiera dane do znaku końca wiersza i przekazuje żądanie do obsługi. Żądanie ponad
 * limit bez końca wiersza odrzuca jako zbyt duże.
 */
function acceptConnection(
  socket: Socket,
  ports: SocketPorts,
  limits: SocketLimits,
  clock: Clock,
): void {
  socket.on("error", () => socket.destroy());
  socket.setTimeout(limits.requestIdleMs, () => socket.destroy());
  const rejection = ports.peerRejection(socket);
  if (rejection !== undefined) {
    socket.once("data", () => endWith(socket, { ok: false, code: "EPEERUID", error: rejection }));
    return;
  }
  let buffered = Buffer.alloc(0);
  const onData = (chunk: Buffer): void => {
    buffered = Buffer.concat([buffered, chunk]);
    const newline = buffered.indexOf(10);
    if (newline < 0) {
      const refusal = oversizeRequest(buffered.length, limits.requestMaxBytes);
      if (refusal) {
        socket.off("data", onData);
        endWith(socket, refusal);
      }
      return;
    }
    socket.off("data", onData);
    socket.setTimeout(0);
    const line = buffered.subarray(0, newline).toString("utf8");
    const rest = buffered.subarray(newline + 1);
    serveLine(socket, line, rest, ports, limits, clock).catch((failure: unknown) => {
      endWith(socket, { ok: false, error: errorText(failure), code: "EUNKNOWN" });
    });
  };
  socket.on("data", onData);
}

/** Wiąże serwer z gniazdem; zajęty adres ponawia co krok aż do limitu, inne błędy zgłasza. */
async function bindWithRetry(
  server: Server,
  path: string,
  limits: SocketLimits,
  clock: Clock,
): Promise<void> {
  const deadline = clock.now() + limits.bindRetryMs;
  for (;;) {
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(path, () => {
          server.removeListener("error", reject);
          resolve();
        });
      });
      return;
    } catch (failure) {
      if (errorCode(failure) !== "EADDRINUSE" || clock.now() >= deadline) throw failure;
      server.removeAllListeners("listening");
      await sleep(limits.bindRetryStepMs, clock);
    }
  }
}

/**
 * Uruchamia gniazdo sterujące pod podaną ścieżką. Przed wiązaniem usuwa pozostały plik gniazda.
 * Zamknięcie niszczy otwarte połączenia; z opcją `skipUnlink` przestaje przyjmować nowe i zostawia
 * plik gniazda następcy, a bez niej zamyka serwer i usuwa plik.
 */
async function startControlSocket(
  path: string,
  ports: SocketPorts,
  limits: SocketLimits,
  clock: Clock = systemClock,
): Promise<ControlSocket> {
  await unlink(path).catch(() => {});
  const sockets = new Set<Socket>();
  let refusing = false;
  const server = createServer((socket) => {
    if (refusing) {
      socket.destroy();
      return;
    }
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    acceptConnection(socket, ports, limits, clock);
  });
  await bindWithRetry(server, path, limits, clock);
  return {
    connectionCount: () => sockets.size,
    close: (options) =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        if (options?.skipUnlink) {
          refusing = true;
          server.unref();
          resolve();
          return;
        }
        server.close(() => {
          unlink(path).catch(() => {});
          resolve();
        });
      }),
  };
}

export { startControlSocket, writeLine, endWith, writeFrame };
export type { SocketLimits, SocketPorts, ControlSocket, AttachOp };
