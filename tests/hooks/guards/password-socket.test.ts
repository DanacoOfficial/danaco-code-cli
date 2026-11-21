// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy modułu gniazda hasła: konto rozmówcy, kształt żądania, odmowy usługi z wpisem w dzienniku,
// obsługa połączenia z wierszem wyniku oraz klient łączący się z gniazdem w katalogu tymczasowym.
// Oczekiwane wartości pochodzą z uruchomienia `guards/password_socket.py`.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accountAllowed, executeTask, handleConnection, invokeSocket, parseTask } from "../../../src/hooks/danaco/guards/password-socket.ts";
import type { PeerCredentials, SocketConnection, SocketService } from "../../../src/hooks/danaco/guards/password-socket.ts";
import type { PasswordContext } from "../../../src/hooks/danaco/guards/password.ts";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import { flockFileLock } from "../../../src/shared/file-lock.ts";

// Ta sekcja dotyczy tematu „Otoczenie prób”.
/** Katalog tymczasowy prób usuwany po testach. */
const ROOT = mkdtempSync(join(tmpdir(), "guards-socket-"));

afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

/** Konta próbne: nazwa i grupa główna według UID. */
const USERS: Record<number, [string, number]> = { 0: ["root", 0], 1000: ["member", 2000], 1001: ["primary", 3000], 1002: ["outsider", 4000] };

/** Tworzy usługę gniazda z hasłem w katalogu prób i dziennikiem w pamięci. */
function service(name: string): { service: SocketService; logs: string[] } {
  const base = join(ROOT, name);
  const logs: string[] = [];
  const accounts = { alwaysUnlocked: () => false, computerAccess: () => [], sshPasswordAccount: () => "sshacct", identityGroups: () => ["idgroup"] };
  const password: PasswordContext = {
    hashFile: join(base, "haslo", "hash"),
    removalFile: join(base, "haslo", "usunieto"),
    unlocksDirectory: join(base, "odblokowania"),
    computerAccessDirectory: join(base, "pc-access"),
    attemptsFile: join(base, "attempts.json"),
    remoteHelper: "/usr/local/sbin/danaco-password",
    servers: ["danaco-nexus"],
    sendTime: 12,
    scrypt: { n: 16, r: 8, p: 1 },
    minLength: 8,
    validity: 7 * 86400,
    pauseAfterError: 0,
    policy: { lockEnabled: false, limit: 5, windowS: 900, lockS: 900 },
    interlocutorAccount: null,
    interlocutorPid: null,
    env: {},
    marker: { directory: join(base, "markers"), procRoot: join(base, "proc"), cgroupFile: "/dev/null", requireRoot: true, now: () => Date.now() / 1000, syslog: null, accounts },
    accounts,
    messages: danacoMessages(),
    now: () => Date.now() / 1000,
    sleep: () => {},
    hostname: () => "danaco-nexus",
    pid: 4242,
    randomBytes: (size) => new Uint8Array(size),
    run: () => ({ exitCode: 0, stdout: "wynik=0\n" }),
    syslog: (_ident, _facility, _priority, text) => logs.push(text),
    writeError: () => {},
  };
  const result: SocketService = {
    password,
    users: {
      userById: (uid) => (USERS[uid] ? { name: USERS[uid][0], gid: USERS[uid][1] } : null),
      groupByName: (group) => (group === "idgroup" ? { gid: 3000, members: ["member"] } : null),
    },
    identityGroups: () => ["idgroup"],
    lockFile: join(ROOT, name + ".lock"),
    lock: flockFileLock,
    monotonic: () => performance.now() / 1000,
    sleep: () => {},
  };
  return { service: result, logs };
}

/** Zwraca połączenie mock z gotowym żądaniem i zapisem odpowiedzi. */
function connection(raw: Buffer, credentials: () => PeerCredentials): { connection: SocketConnection; sent: Buffer[] } {
  const sent: Buffer[] = [];
  return {
    sent,
    connection: {
      credentials,
      readToEnd: async () => raw,
      sendAll: async (data) => {
        sent.push(Buffer.from(data));
      },
      shutdownWrite: () => {},
      close: () => {},
    },
  };
}

// Ta sekcja dotyczy tematu „Konto rozmówcy i kształt żądania”.
test("Only root and members of an identity group, by supplementary or primary group, may use the socket.", () => {
  const { service: value } = service("accounts");
  expect([0, 1000, 1001, 1002, 4242].map((uid) => accountAllowed(value, uid))).toEqual(["root", "member", "primary", null, null]);
});

test("A request must have a known command and a session separated by one space before the first newline.", () => {
  const encode = (text: string) => Buffer.from(text, "utf8");
  expect(parseTask(encode("set abcdefgh\n x \n"))).toEqual(["set", "abcdefgh", "x"]);
  expect(parseTask(encode("set abcdefgh"))).toEqual(["set", "abcdefgh", ""]);
  expect(parseTask(encode("set  abcdefgh\nx"))).toBeNull();
  expect(parseTask(encode("status sesja-test-a001\n"))).toBeNull();
  expect(parseTask(Buffer.from([0xff, 0xfe]))).toBeNull();
});

// Ta sekcja dotyczy tematu „Odmowy i wykonanie żądań”.
test("Refused requests return the usage code and are logged with the account of the caller.", () => {
  const { service: value, logs } = service("refusals");
  expect(executeTask(value, Buffer.from("unlock"), 1002)).toEqual([2, []]);
  expect(executeTask(value, null, 1000)).toEqual([2, []]);
  expect(executeTask(value, Buffer.from("unlock a b\nx"), 1000)).toEqual([2, []]);
  expect(logs).toEqual([
    "odmowa: uid 1002 nie może używać gniazda hasła (konto root)",
    "odmowa: żądanie konta member za duże albo niedokończone (konto root)",
    "odmowa: żądanie konta member w złym kształcie (konto root)",
  ]);
});

test("Accepted requests run the password flow with the caller account recorded as the interlocutor.", () => {
  const { service: value, logs } = service("accepted");
  expect(executeTask(value, Buffer.from("set sesja-test-a001\n  haslo-testowe-1 \n"), 1000)).toEqual([0, []]);
  expect(value.password.interlocutorAccount).toBe("member");
  expect(executeTask(value, Buffer.from("unlock sesja-test-b002\nhaslo-testowe-1"), 1000)).toEqual([0, []]);
  expect(executeTask(value, Buffer.from("unlock sesja-test-b002\nzle"), 1000)).toEqual([1, []]);
  expect(executeTask(value, Buffer.from("delete sesja-test-b002\n"), 1000)).toEqual([0, []]);
  expect(logs).toContain("odblokowano sesję sesja-test-b002 (konto member)");
});

test("Handling a connection always answers with result rows, also after an internal error.", async () => {
  const { service: value, logs } = service("handle");
  const accepted = connection(Buffer.from("set sesja-test-c003\nhaslo-testowe-2"), () => [77, 1000, 0]);
  expect(await handleConnection(value, accepted.connection)).toBe(0);
  expect(Buffer.concat(accepted.sent).toString("utf8")).toBe("wynik=0\n");
  expect(value.password.interlocutorPid).toBe(77);
  const oversize = connection(Buffer.alloc(5000, 0x78), () => [77, 1000, 0]);
  expect(await handleConnection(value, oversize.connection)).toBe(2);
  const failing = connection(Buffer.alloc(0), () => {
    throw Object.assign(new Error("peer"), { name: "RuntimeError" });
  });
  expect(await handleConnection(value, failing.connection)).toBe(8);
  expect(Buffer.concat(failing.sent).toString("utf8")).toBe("wynik=8\n");
  expect(logs).toContain("błąd wewnętrzny gniazda: RuntimeError('peer') (konto member)");
});

// Ta sekcja dotyczy tematu „Klient”.
test("The client returns null without a socket, parses rows from a root server and rejects a non-root server.", async () => {
  const path = join(ROOT, "srv.sock");
  let credentials: PeerCredentials = [1, 0, 0];
  const client = { socketPath: path, procRoot: join(ROOT, "proc"), credentials: () => credentials };
  expect(await invokeSocket(client, "unlock", "sesja-test-a001", "x")).toBeNull();
  const answers = ["niewyslane=a,b\nwynik=0\n", "garbage", "wynik=1\n"];
  const received: string[] = [];
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    const chunks: Buffer[] = [];
    socket.on("data", (chunk: Buffer) => chunks.push(chunk));
    socket.on("error", () => {});
    socket.on("end", () => {
      received.push(Buffer.concat(chunks).toString("utf8"));
      socket.end(answers.shift() ?? "");
    });
  });
  await new Promise<void>((resolve) => server.listen(path, resolve));
  try {
    expect(await invokeSocket(client, "unlock", "sesja-test-a001", "tajne")).toEqual([0, ["a", "b"]]);
    expect(await invokeSocket(client, "set", "sesja-test-a001", "")).toEqual([-1, []]);
    credentials = [1, 65534, 0];
    expect(await invokeSocket(client, "delete", "sesja-test-a001", "")).toEqual([1, []]);
    credentials = [1, 1000, 0];
    expect(await invokeSocket(client, "delete", "sesja-test-a001", "")).toEqual([-1, []]);
    expect(received.slice(0, 3)).toEqual(["unlock sesja-test-a001\ntajne", "set sesja-test-a001\n", "delete sesja-test-a001\n"]);
  } finally {
    server.close();
  }
});
