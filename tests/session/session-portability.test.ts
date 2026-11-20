// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł testowy: session-portability (sektor session Danaco Code).
// Odpowiedzialność: weryfikuje przenośność sesji między komputerami i systemami operacyjnymi:
//   położenie katalogu sesji per system operacyjny z zachowaniem pierwszeństwa jawnej konfiguracji,
//   stabilny identyfikator komputera niezależny od nazwy hosta, przejęcie martwej blokady na tym
//   samym komputerze, ostrożną ocenę blokady innego komputera oraz odczyt rekordów blokady
//   w starszym formacie.
// Zależności: biblioteka testowa środowiska uruchomieniowego, moduły sesji i platformy.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { EngineKeys } from "../../src/engine/keys.ts";
import { sessionsRoot } from "../../src/session/store.ts";
import { MACHINE_ID_FILE, machineId, machineIdPath } from "../../src/session/machine-id.ts";
import { FOREIGN_LOCK_MAX_AGE_MS, LOCK_FILE, SessionLock, assessLock, lockHolder } from "../../src/session/lock.ts";
import type { LockRecord } from "../../src/session/lock.ts";

let root = "";

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "session-portability-"));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function keysWith(explicit: string | undefined): EngineKeys {
  return { sessionsRoot: explicit } as EngineKeys;
}

function freshHome(): string {
  return mkdtempSync(join(root, "home-"));
}

describe("katalog sesji per system operacyjny", () => {
  test("system z konwencją XDG używa katalogu danych użytkownika", () => {
    const home = freshHome();
    expect(sessionsRoot(keysWith(undefined), { platform: "linux", env: {}, homeDir: home })).toBe(join(home, ".local", "share", "danaco-code", "sessions"));
    const xdg = join(home, "xdg");
    expect(sessionsRoot(keysWith(undefined), { platform: "linux", env: { XDG_DATA_HOME: xdg }, homeDir: home })).toBe(join(xdg, "danaco-code", "sessions"));
  });

  test("macOS używa katalogu Application Support", () => {
    const home = freshHome();
    expect(sessionsRoot(keysWith(undefined), { platform: "darwin", env: {}, homeDir: home })).toBe(
      join(home, "Library", "Application Support", "danaco-code", "sessions"),
    );
  });

  test("Windows używa katalogu danych roamingowych", () => {
    const home = freshHome();
    const roaming = join(home, "Roaming");
    expect(sessionsRoot(keysWith(undefined), { platform: "win32", env: { APPDATA: roaming }, homeDir: home })).toBe(join(roaming, "danaco-code", "sessions"));
    expect(sessionsRoot(keysWith(undefined), { platform: "win32", env: {}, homeDir: home })).toBe(join(home, "AppData", "Roaming", "danaco-code", "sessions"));
  });

  test("jawna konfiguracja ma pierwszeństwo przed katalogiem platformy", () => {
    const home = freshHome();
    const explicit = join(home, "wybrany");
    expect(sessionsRoot(keysWith(explicit), { platform: "win32", env: {}, homeDir: home })).toBe(explicit);
  });

  test("wcześniejszy układ w profilu użytkownika pozostaje używany, dopóki nowy katalog nie istnieje", () => {
    const home = freshHome();
    const legacy = join(home, ".danaco", "sessions");
    mkdirSync(legacy, { recursive: true });
    expect(sessionsRoot(keysWith(undefined), { platform: "linux", env: {}, homeDir: home })).toBe(legacy);
    const current = join(home, ".local", "share", "danaco-code", "sessions");
    mkdirSync(current, { recursive: true });
    expect(sessionsRoot(keysWith(undefined), { platform: "linux", env: {}, homeDir: home })).toBe(current);
  });
});

describe("identyfikator komputera", () => {
  test("jest tworzony przy pierwszym użyciu w katalogu danych i pozostaje stały", () => {
    const home = freshHome();
    const input = { platform: "linux" as const, env: {}, homeDir: home };
    const path = machineIdPath(input);
    expect(path).toBe(join(home, ".local", "share", "danaco-code", MACHINE_ID_FILE));
    expect(existsSync(path)).toBe(false);
    const first = machineId(input);
    expect(readFileSync(path, "utf8").trim()).toBe(first);
    expect(machineId(input)).toBe(first);
  });

  test("zmienna środowiskowa ma pierwszeństwo przed plikiem", () => {
    const home = freshHome();
    expect(machineId({ platform: "linux", env: { DANACO_MACHINE_ID: "komputer-jawny-01" }, homeDir: home })).toBe("komputer-jawny-01");
    expect(existsSync(machineIdPath({ platform: "linux", env: {}, homeDir: home }))).toBe(false);
  });

  test("plik uszkodzony jest zastępowany nową wartością", () => {
    const home = freshHome();
    const input = { platform: "linux" as const, env: {}, homeDir: home };
    const path = machineIdPath(input);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, "x\n");
    const repaired = machineId(input);
    expect(repaired).not.toBe("x");
    expect(machineId(input)).toBe(repaired);
  });

  test("niezapisywalny katalog danych daje identyfikator pochodny od nazwy hosta", () => {
    const blocker = join(freshHome(), "plik");
    writeFileSync(blocker, "");
    const value = machineId({ platform: "linux", env: { XDG_DATA_HOME: join(blocker, "pod") }, homeDir: blocker });
    expect(value).toMatch(/^host-/);
  });
});

describe("blokada sesji", () => {
  const NOW = Date.parse("2026-01-01T12:00:00.000Z");
  const OWN = "komputer-wlasny-0001";

  function record(over: Partial<LockRecord>): LockRecord {
    return { pid: 4242, startedAt: new Date(NOW - 60_000).toISOString(), hostname: "host-a", sessionId: "s", ...over };
  }

  const context = (alive: boolean, hostname = "host-a") => ({ machineId: OWN, hostname, now: () => NOW, alive: () => alive });

  test("ten sam komputer i nieistniejący proces oznaczają martwą blokadę niezależnie od nazwy hosta", () => {
    expect(assessLock(record({ machineId: OWN, hostname: "dawna-nazwa" }), context(false, "nowa-nazwa"))).toBe("stale");
  });

  test("ten sam komputer i istniejący proces oznaczają blokadę trzymaną także po zmianie nazwy hosta", () => {
    expect(assessLock(record({ machineId: OWN, hostname: "dawna-nazwa" }), context(true, "nowa-nazwa"))).toBe("held");
  });

  test("inny komputer jest oceniany według wieku, a nie według procesu", () => {
    const foreign = { machineId: "komputer-obcy-0002" };
    expect(assessLock(record(foreign), context(false))).toBe("held");
    const old = new Date(NOW - FOREIGN_LOCK_MAX_AGE_MS - 1).toISOString();
    expect(assessLock(record({ ...foreign, startedAt: old }), context(true))).toBe("stale");
    expect(assessLock(record({ ...foreign, startedAt: "nie-data" }), context(true))).toBe("stale");
  });

  test("rekord w starszym formacie bez identyfikatora komputera jest odczytywany po nazwie hosta", () => {
    expect(assessLock(record({}), context(false))).toBe("stale");
    expect(assessLock(record({}), context(true))).toBe("held");
    expect(assessLock(record({ hostname: "inny-host" }), context(true))).toBe("held");
    const old = new Date(NOW - FOREIGN_LOCK_MAX_AGE_MS - 1).toISOString();
    expect(assessLock(record({ hostname: "inny-host", startedAt: old }), context(true))).toBe("stale");
  });

  test("plik blokady w starszym formacie jest czytany z dysku, a martwa blokada przejmowana", () => {
    const id = randomUUID();
    const dir = join(root, id);
    mkdirSync(dir, { recursive: true });
    const legacy = { pid: 4242, startedAt: new Date(NOW - 1000).toISOString(), hostname: "host-a", sessionId: id };
    writeFileSync(join(dir, LOCK_FILE), JSON.stringify(legacy));
    expect(lockHolder(dir, context(true))?.pid).toBe(4242);
    expect(lockHolder(dir, context(false))).toBeUndefined();
    const lock = new SessionLock(context(false));
    lock.acquire(dir, id);
    const written = JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8")) as Record<string, unknown>;
    expect(written).toMatchObject({ pid: process.pid, hostname: "host-a", sessionId: id, machineId: OWN });
    lock.release();
    expect(existsSync(join(dir, LOCK_FILE))).toBe(false);
  });

  test("martwa blokada tego samego komputera zostaje przejęta, a świeża blokada innego komputera odrzucona", () => {
    const id = randomUUID();
    const dir = join(root, id);
    mkdirSync(dir, { recursive: true });
    const write = (over: Partial<LockRecord>): void => writeFileSync(join(dir, LOCK_FILE), JSON.stringify(record({ sessionId: id, ...over })));
    write({ machineId: OWN, hostname: "stara-nazwa" });
    const taker = new SessionLock(context(false, "nowa-nazwa"));
    taker.acquire(dir, id);
    taker.release();
    write({ machineId: "komputer-obcy-0002" });
    expect(() => new SessionLock(context(false)).acquire(dir, id)).toThrow(`Session ${id} is open in process 4242`);
    write({ machineId: "komputer-obcy-0002", startedAt: new Date(NOW - FOREIGN_LOCK_MAX_AGE_MS - 1).toISOString() });
    const late = new SessionLock(context(true));
    late.acquire(dir, id);
    late.release();
  });
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
