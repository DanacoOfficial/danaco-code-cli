// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy modułu hasła: ustawienie, odblokowanie, zmiana i usunięcie hasła, przyjęcie stanu z
// drugiego serwera, wysyłka, licznik nieudanych prób, dostęp doraźny, odblokowanie podagenta i
// przebieg programu z wierszami wyniku. Oczekiwane wartości pochodzą z uruchomienia skryptu
// `password.py`.

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CODE_TOO_MANY_ATTEMPTS,
  CODE_TOO_SHORT,
  CommandTimeout,
  INTERNAL_ERROR_CODE,
  NO_PASSWORD_CODE,
  PASSWORD_SET_CODE,
  SESSION_LOCKED_CODE,
  USAGE_ERROR_CODE,
  WRONG_PASSWORD_CODE,
  attemptsLocked,
  broadcast,
  execute,
  failedAttempts,
  load,
  parseResultRows,
  passwordMain,
  passwordState,
  receive,
  removeComputerAccess,
  resultRows,
  run,
  runFlow,
  save,
  unlockPath,
  unlockedFlag,
  unlockedForGuard,
  writeComputerAccess,
} from "../../../src/hooks/danaco/guards/password.ts";
import type { PasswordContext } from "../../../src/hooks/danaco/guards/password.ts";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import { pythonJson } from "../../../src/shared/python-json.ts";

// Ta sekcja dotyczy tematu „Otoczenie prób”.
/** Katalog tymczasowy prób usuwany po testach. */
const ROOT = mkdtempSync(join(tmpdir(), "guards-password-"));

afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

/** Stały czas prób (sekundy). */
const NOW = Date.now() / 1000;

/** Sesje próbne. */
const [A, B, C] = ["sesja-test-a001", "sesja-test-b002", "sesja-test-c003"];

/** Otoczenie hasła w katalogu prób z zapisem dziennika, wywołań i wyjścia błędów. */
interface Fixture {
  context: PasswordContext;
  logs: string[];
  calls: unknown[];
  errors: string[];
  reply: { value: string };
  base: string;
}

/** Tworzy otoczenie hasła: mały koszt scrypt, stała sól, stały czas i polecenia w postaci mock. */
function fixture(name: string): Fixture {
  const base = join(ROOT, name);
  const logs: string[] = [];
  const calls: unknown[] = [];
  const errors: string[] = [];
  const reply = { value: "wynik=0\n" };
  const accounts = {
    alwaysUnlocked: (account: string) => account === "alwaysuser",
    computerAccess: () => ["tester"],
    sshPasswordAccount: () => "sshacct",
    identityGroups: () => ["idgroup"],
  };
  const context: PasswordContext = {
    hashFile: join(base, "haslo", "hash"),
    removalFile: join(base, "haslo", "usunieto"),
    unlocksDirectory: join(base, "odblokowania"),
    computerAccessDirectory: join(base, "pc-access"),
    attemptsFile: join(base, "attempts.json"),
    remoteHelper: "/usr/local/sbin/danaco-password",
    servers: ["danaco-nexus", "serwer-b"],
    sendTime: 12,
    scrypt: { n: 16, r: 8, p: 1 },
    minLength: 8,
    validity: 7 * 86400,
    pauseAfterError: 0,
    policy: { lockEnabled: false, limit: 5, windowS: 900, lockS: 900 },
    interlocutorAccount: null,
    interlocutorPid: null,
    env: {},
    marker: { directory: join(base, "markers"), procRoot: join(base, "proc"), cgroupFile: "/dev/null", requireRoot: true, now: () => NOW, syslog: null, accounts },
    accounts,
    messages: danacoMessages(),
    now: () => NOW,
    sleep: (seconds) => calls.push(["sleep", seconds]),
    hostname: () => "danaco-nexus.local",
    pid: 4242,
    randomBytes: (size) => Uint8Array.from({ length: size }, (_, index) => index),
    run: (argv, input, timeout) => {
      calls.push([argv, input, timeout]);
      if (reply.value === "timeout") throw new CommandTimeout(argv, timeout);
      return { exitCode: 3, stdout: reply.value };
    },
    syslog: (_ident, _facility, _priority, text) => logs.push(text),
    writeError: (text) => errors.push(text),
  };
  return { context, logs, calls, errors, reply, base };
}

// Ta sekcja dotyczy tematu „Przebieg poleceń”.
test("The password commands return the codes of the original program in a full set, unlock, change and delete cycle.", () => {
  const { context, logs } = fixture("cycle");
  expect(execute(context, "unlock", A, "haslo-testowe-1")).toBe(NO_PASSWORD_CODE);
  expect(execute(context, "change", A, "haslo-testowe-1")).toBe(NO_PASSWORD_CODE);
  expect(execute(context, "delete", A, "")).toBe(NO_PASSWORD_CODE);
  expect(execute(context, "set", A, "krotkie")).toBe(CODE_TOO_SHORT);
  expect(existsSync(context.hashFile)).toBe(false);
  expect(execute(context, "set", A, "haslo-testowe-1")).toBe(0);
  expect(unlockedFlag(context, A)).toBe(true);
  expect(statSync(context.hashFile).mode & 0o777).toBe(0o600);
  expect(statSync(join(context.hashFile, "..")).mode & 0o777).toBe(0o700);
  expect(execute(context, "set", B, "inne-haslo-2")).toBe(SESSION_LOCKED_CODE);
  expect(save(context, "haslo-testowe-9", true)).toBe(false);
  expect(readdirSync(join(context.hashFile, ".."))).toEqual(["hash"]);
  expect(unlockedFlag(context, B)).toBe(false);
  expect(execute(context, "unlock", B, "zle-haslo-xx")).toBe(WRONG_PASSWORD_CODE);
  expect(execute(context, "unlock", B, "haslo-testowe-1")).toBe(0);
  expect(execute(context, "change", C, "nowe-haslo-3")).toBe(SESSION_LOCKED_CODE);
  expect(execute(context, "delete", C, "")).toBe(SESSION_LOCKED_CODE);
  expect(execute(context, "change", A, "krotkie")).toBe(CODE_TOO_SHORT);
  expect(execute(context, "set", A, "nowe-haslo-2")).toBe(0);
  expect(execute(context, "unlock", C, "haslo-testowe-1")).toBe(WRONG_PASSWORD_CODE);
  const state = passwordState(context) as Record<string, unknown>;
  expect([state["sol"], state["skrot"]]).toEqual(["000102030405060708090a0b0c0d0e0f", "fb7beed97fb6bb47320222cfee146b2a5e45f94a39d2e60368a346e0248bbd0c"]);
  context.interlocutorAccount = "rozmowca";
  expect(execute(context, "delete", A, "")).toBe(0);
  expect([unlockedFlag(context, A), unlockedFlag(context, B)]).toEqual([true, false]);
  expect((passwordState(context) as Record<string, unknown>)["usuniete"]).toBe(true);
  expect(logs[0]).toBe("ustawiono hasło w sesji sesja-test-a001 (konto root)");
  expect(logs).toContain("usunięto hasło w sesji sesja-test-a001; unieważniono odblokowania innych sesji: 1 (konto rozmowca)");
});

test("A session identifier with a trailing newline still matches, as with the dollar anchor of Python.", () => {
  const { context } = fixture("newline");
  expect(execute(context, "set", A, "haslo-testowe-1")).toBe(0);
  expect(unlockedFlag(context, A + "\n")).toBe(false);
  expect(unlockedFlag(context, A)).toBe(true);
  writeFileSync(unlockPath(context, A + "\n"), "");
  expect(unlockedFlag(context, A + "\n")).toBe(true);
});

// Ta sekcja dotyczy tematu „Stan z drugiego serwera”.
test("A received password state is accepted only when it is valid and newer than the local state.", () => {
  const { context, logs } = fixture("receive");
  const hashState = (changed: string, n: unknown = 1024) => pythonJson({ algorytm: "scrypt", n, r: 8, p: 1, sol: "0".repeat(32), skrot: "1".repeat(64), zmieniono: changed });
  expect(receive(context, hashState("2099-01-01T00:00:00+00:00"))).toBe(0);
  expect(receive(context, hashState("2000-01-01T00:00:00+00:00"))).toBe(0);
  expect((load(context) as Record<string, unknown>)["zmieniono"]).toBe("2099-01-01T00:00:00+00:00");
  expect(receive(context, "{bad")).toBe(USAGE_ERROR_CODE);
  expect(receive(context, hashState("2099-01-02T00:00:00+00:00", true))).toBe(USAGE_ERROR_CODE);
  expect(receive(context, pythonJson({ usuniete: true, zmieniono: "2099-01-03T00:00:00+00:00" }))).toBe(0);
  expect(load(context)).toBeNull();
  expect(receive(context, hashState("2099-01-02T12:00:00+00:00"))).toBe(0);
  expect(load(context)).toBeNull();
  expect(receive(context, pythonJson({ unlock: {}, x: 1 }))).toBe(USAGE_ERROR_CODE);
  expect(receive(context, pythonJson({ unlock: { session: C, account: "konto-a", since: "2000-01-01T00:00:00+00:00" } }))).toBe(USAGE_ERROR_CODE);
  const since = new Date(Math.floor(NOW - 100) * 1000).toISOString().slice(0, 19) + "+00:00";
  expect(receive(context, pythonJson({ unlock: { session: C, account: "konto-a", since } }))).toBe(0);
  expect(unlockedFlag(context, C)).toBe(true);
  expect(logs).toContain("przyjęto z drugiego serwera hasło zmienione 2099-01-01T00:00:00+00:00 (konto root)");
  expect(logs).toContain("odrzucono niepoprawny stan hasła z drugiego serwera (konto root)");
});

// Ta sekcja dotyczy tematu „Wysyłka”.
test("Broadcasting skips the local server and logs a rejection, a timeout and a missing program like the original.", () => {
  const { context, logs, reply } = fixture("broadcast");
  expect(execute(context, "set", A, "haslo-testowe-1")).toBe(0);
  reply.value = "wynik=1\n";
  expect(broadcast(context)).toEqual(["serwer-b"]);
  reply.value = "timeout";
  expect(broadcast(context)).toEqual(["serwer-b"]);
  reply.value = "x\nwynik=0\n";
  expect(run(context, ["p", "send"], "")).toEqual([0, []]);
  expect(logs).toContain("serwer serwer-b nie przyjął stanu hasła (kod ssh 3, wynik ['1']) (konto root)");
  expect(logs).toContain(
    "nie wysłano stanu hasła do serwera serwer-b: TimeoutExpired(['runuser', '-u', 'sshacct', '--', 'ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', 'serwer-b', 'sudo', '-n', '/usr/local/sbin/danaco-password', 'receive'], 12) (konto root)",
  );
});

// Ta sekcja dotyczy tematu „Licznik nieudanych prób”.
test("Failed attempts suspend password acceptance after the policy limit within the window.", () => {
  const { context, logs } = fixture("attempts");
  context.policy = { lockEnabled: true, limit: 3, windowS: 900, lockS: 900 };
  expect(execute(context, "set", A, "haslo-testowe-1")).toBe(0);
  const codes = [0, 1, 2, 3].map((index) => execute(context, "unlock", C, "zle-haslo-" + String(index)));
  expect(codes).toEqual([WRONG_PASSWORD_CODE, WRONG_PASSWORD_CODE, WRONG_PASSWORD_CODE, CODE_TOO_MANY_ATTEMPTS]);
  expect(attemptsLocked(context)).toBe(true);
  expect(attemptsLocked(context, NOW + 10000)).toBe(false);
  expect(logs).toContain("przyjmowanie hasła wstrzymano na 15 min po 3 nieudanych próbach (konto root)");
  writeFileSync(context.attemptsFile, "[1, true, \"x\", " + String(NOW - 1) + ", " + String(NOW - 2.5) + ", 1e+20]");
  expect(failedAttempts(context)).toEqual([NOW - 1, NOW - 2.5, 1e20]);
});

// Ta sekcja dotyczy tematu „Dostęp doraźny i odblokowanie podagenta”.
test("Computer access entries are written per account and removed for every other session.", () => {
  const { context, base } = fixture("access");
  expect(() => writeComputerAccess(context, "x", "konto-a")).toThrow("nieprawidłowa sesja albo konto");
  const path = writeComputerAccess(context, A, "konto-a");
  expect(path).toBe(join(base, "pc-access", "konto-a", A + ".json"));
  const stamp = (seconds: number) => new Date(Math.floor(seconds) * 1000).toISOString().slice(0, 19) + "Z";
  expect(readFileSync(path, "utf8")).toBe(pythonJson({ account: "konto-a", session: A, server: "danaco-nexus", since: stamp(NOW), expires: stamp(NOW + 7 * 86400) }));
  expect(removeComputerAccess(context, A)).toBe(0);
  expect(removeComputerAccess(context, B)).toBe(1);
});

test("A subagent inherits the unlock of its parent session and an always unlocked account needs no unlock.", () => {
  const { context } = fixture("parent");
  expect(execute(context, "set", A, "haslo-testowe-1")).toBe(0);
  context.env = { DANACO_SUBAGENT: "1", DANACO_PARENT_SESSION: A };
  expect(unlockedForGuard(context, "sesja-inna-9999", "nobody")).toBe(true);
  context.env = { DANACO_SUBAGENT: "0", DANACO_PARENT_SESSION: A };
  expect(unlockedForGuard(context, "sesja-inna-9999", "nobody")).toBe(false);
  expect(unlockedForGuard(context, "sesja-inna-9999", "alwaysuser")).toBe(true);
});

// Ta sekcja dotyczy tematu „Program i wiersze wyniku”.
test("The program prints result rows, refuses non-root callers and reports an internal error with code eight.", () => {
  const { context, errors, reply } = fixture("main");
  expect(passwordMain(context, ["p", "status"], 1000, () => "")).toEqual({ exitCode: 2, stdout: "", stderr: "danaco-password działa wyłącznie jako root (sudo -n).\n" });
  reply.value = "wynik=5\n";
  expect(passwordMain(context, ["p", "set", A], 0, () => "  haslo-testowe-1 \n")).toEqual({ exitCode: 0, stdout: "niewyslane=serwer-b\nwynik=0\n", stderr: "" });
  expect(passwordMain(context, ["p", "unlock", B], 0, () => "haslo-testowe-1")).toEqual({ exitCode: 0, stdout: "wynik=0\n", stderr: "" });
  expect(run(context, ["p", "unlock", "bad session!"], "x")).toEqual([USAGE_ERROR_CODE, []]);
  expect(errors.splice(0)).toEqual(["Użycie: danaco-password unlock|set|change|delete <sesja> (hasło na stdin), danaco-password status|receive|send lub danaco-password --test\n"]);
  writeFileSync(context.hashFile, "{broken");
  expect(runFlow(context, ["p", "unlock", A], "x")).toEqual([INTERNAL_ERROR_CODE, []]);
  expect(errors).toEqual(["danaco-password: błąd wewnętrzny: JSONDecodeError('Expecting property name enclosed in double quotes: line 1 column 2 (char 1)')\n"]);
});

test("Result rows are parsed from the last code line and the last unsent line, including Unicode digits.", () => {
  expect(resultRows(0, ["a", "b"])).toBe("niewyslane=a,b\nwynik=0\n");
  expect(resultRows(PASSWORD_SET_CODE, [])).toBe("wynik=6\n");
  expect(parseResultRows("niewyslane=a,b\nwynik=0\n")).toEqual([0, ["a", "b"]]);
  expect(parseResultRows("garbage")).toEqual([-1, []]);
  expect(parseResultRows("wynik=4\nwynik=٣\nniewyslane=x\n")).toEqual([3, ["x"]]);
});
