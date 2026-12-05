// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/control-socket.ts
// Responsibility:   moduł udostępnia gniazdo lokalne, przez które klienci sterują nadzorcą zadań pracujących w tle. Każde żądanie stanowi jeden wiersz w formacie JSON, a odpowiedź wyznacza serwer sterujący; strumienie dołączenia oraz subskrypcji moduł przekazuje nadzorcy.
// Dependencies:     operacje gniazd i plików z bibliotek standardowych; uśpienie i zegar z modułu shared; funkcje oraz typy serwera sterującego i protokołu nadzorcy.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { unlink } from "node:fs/promises";
import { createServer } from "node:net";
import type { Server, Socket } from "node:net";
import { sleep, systemClock } from "@danaco-code-cli/shared/index.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";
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

/** Limity gniazda sterującego: rozmiar żądania, bezczynność, ponawianie wiązania, oczekiwanie na gotowość oraz limity potwierdzeń. */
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

/** Operacja dołączenia wyodrębniona spośród operacji protokołu nadzorcy. */
type AttachOp = Extract<DaemonOp, { op: "attach" }>;

/** Porty nadzorcy, z których gniazdo korzysta niezależnie od ich implementacji. */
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

/**
 * Zapisuje do gniazda pojedynczy wiersz w formacie JSON, o ile gniazdo nie zostało zniszczone.
 *
 * @param socket Gniazdo połączenia.
 * @param value Wartość serializowana do formatu JSON.
 * @remarks Metoda zapisuje dane do gniazda.
 */
function writeLine(socket: Socket, value: unknown): void {
  if (socket.destroyed) return;
  socket.write(JSON.stringify(value) + "\n");
}

/**
 * Zapisuje do gniazda odpowiedź i zamyka połączenie, o ile gniazdo nie zostało zniszczone.
 *
 * @param socket Gniazdo połączenia.
 * @param response Odpowiedź serwera sterującego.
 * @remarks Metoda zapisuje dane do gniazda i zamyka połączenie.
 */
function endWith(socket: Socket, response: ControlResponse): void {
  if (socket.destroyed) return;
  socket.end(JSON.stringify(response) + "\n");
}

/**
 * Zapisuje ramkę subskrypcji do gniazda. Wolny odbiorca, którego bufor zapisu przekracza limit,
 * jest odłączany, aby uniknąć nieograniczonego buforowania ramek.
 *
 * @param socket Gniazdo połączenia.
 * @param frame Ramka subskrypcji serializowana do formatu JSON.
 * @param maxBufferedBytes Maksymalny dopuszczalny rozmiar bufora zapisu w bajtach.
 * @remarks Metoda zapisuje dane do gniazda i może je zniszczyć przy przepełnieniu bufora.
 */
function writeFrame(socket: Socket, frame: unknown, maxBufferedBytes: number): void {
  if (socket.destroyed) return;
  if (socket.writableLength > maxBufferedBytes) {
    socket.destroy();
    return;
  }
  socket.write(JSON.stringify(frame) + "\n");
}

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

function ackDeps(socket: Socket, clock: Clock) {
  return {
    now: (): number => clock.now(),
    sleep: (ms: number): Promise<void> => sleep(ms, clock),
    destroyed: (): boolean => socket.destroyed,
  };
}

/**
 * Obsługuje pojedynczy wiersz żądania przesłany gniazdem, kierując operację do właściwej obsługi.
 * Kolejność obsługi jest istotna, a gniazdo dzierżawy pozostaje otwarte po odpowiedzi.
 *
 * @param socket Gniazdo połączenia.
 * @param line Wiersz żądania.
 * @param rest Pozostałe dane bufora po wierszu żądania.
 * @param ports Porty nadzorcy.
 * @param limits Limity gniazda sterującego.
 * @param clock Zegar sterujący oczekiwaniami czasowymi.
 * @returns Obietnica zakończenia obsługi żądania.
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

function errorText(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

function errorCode(failure: unknown): string | undefined {
  const code = (failure as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

/** Uchwyt gniazda sterującego udostępniający zamknięcie oraz liczbę połączeń. */
interface ControlSocket {
  close(options?: { skipUnlink?: boolean }): Promise<void>;
  connectionCount(): number;
}

/**
 * Przyjmuje połączenie na gnieździe sterującym i obsługuje pierwszy wiersz żądania. Połączenia
 * bezczynne, błędne lub od klienta o obcej tożsamości są zamykane bez odpowiedzi.
 *
 * @param socket Gniazdo połączenia.
 * @param ports Porty nadzorcy.
 * @param limits Limity gniazda sterującego.
 * @param clock Zegar sterujący oczekiwaniami czasowymi.
 * @remarks Metoda rejestruje obsługi zdarzeń gniazda.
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

/**
 * Wiąże serwer z gniazdem, ponawiając próby do limitu czasu. Zajęty adres może zwolnić poprzedni
 * nadzorca, dlatego wiązanie jest ponawiane.
 *
 * @param server Serwer gniazda.
 * @param path Ścieżka gniazda.
 * @param limits Limity gniazda sterującego.
 * @param clock Zegar sterujący odstępami ponawiania.
 * @returns Obietnica zakończenia wiązania.
 * @throws Błąd wiązania inny niż zajęty adres albo błąd po przekroczeniu limitu czasu.
 */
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
 * Uruchamia gniazdo sterujące nasłuchujące na podanej ścieżce. Przed wiązaniem usuwany jest pozostały
 * plik gniazda; opcja pominięcia usunięcia pozostawia plik następcy przejmującemu nasłuchiwanie,
 * a bez niej zamknięcie usuwa plik.
 *
 * @param path Ścieżka gniazda.
 * @param ports Porty nadzorcy.
 * @param limits Limity gniazda sterującego.
 * @param clock Zegar; domyślnie zegar systemowy.
 * @returns Uchwyt gniazda sterującego.
 * @remarks Metoda tworzy serwer gniazda i wiąże go ze ścieżką.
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
