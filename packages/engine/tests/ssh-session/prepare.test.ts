// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/ssh-session/prepare.test.ts
// Responsibility:   Testy integracyjne przygotowania hosta do pracy przez SSH na tymczasowym serwerze OpenSSH: instalacja na czystym hoście, drugi start bez instalacji, zgodna i niezgodna wersja, instalacja z punktu dystrybucji dla innego celu oraz komunikaty błędów (brak hosta, odrzucony klucz, niezaufany klucz hosta, nieobsługiwany system, za stary ssh).
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, statSync, writeFileSync, chmodSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { API_URL_VARIABLE } from "@danaco-code-cli/engine/components/distribution.ts";
import { generateEd25519KeyPair, signEd25519 } from "@danaco-code-cli/crypto/ed25519.ts";
import { SshSessionError } from "@danaco-code-cli/engine/ssh-session/errors.ts";
import { prepareHost } from "@danaco-code-cli/engine/ssh-session/prepare.ts";
import type { PrepareOptions, PreparedHost } from "@danaco-code-cli/engine/ssh-session/prepare.ts";
import { sshdAvailable, startSshFixture } from "./ssh-fixture.ts";
import type { SshFixture } from "./ssh-fixture.ts";

const available = sshdAvailable();
const suite = available ? describe : describe.skip;
const SECRET = "klucz-dostepu-testowy-7f3a9";
const VERSION = "1.1.0";

let fixture: SshFixture;
let own: string;
const opened: PreparedHost[] = [];

function options(overrides: Partial<PrepareOptions> = {}): PrepareOptions {
  return {
    host: "proba",
    env: { DANACO_CODE_CLI_ACCESS_KEY: SECRET },
    home: fixture.userHome,
    version: VERSION,
    sshProgram: fixture.sshProgram,
    controlDirectory: fixture.controlDirectory,
    ownExecutable: own,
    ownTarget: "linux-x64",
    ...overrides,
  };
}

async function prepare(overrides: Partial<PrepareOptions> = {}, lines: string[] = []): Promise<PreparedHost> {
  const prepared = await prepareHost(options({ log: (line) => lines.push(line), ...overrides }));
  opened.push(prepared);
  return prepared;
}

async function failure(overrides: Partial<PrepareOptions>): Promise<SshSessionError> {
  try {
    opened.push(await prepareHost(options(overrides)));
  } catch (error) {
    if (error instanceof SshSessionError) return error;
    throw error;
  }
  throw new Error("przygotowanie hosta powinno zakończyć się błędem");
}

beforeAll(async () => {
  if (!available) return;
  fixture = await startSshFixture();
  own = join(fixture.root, "own", "danaco-code");
  fixture.writeStub(own, VERSION);
  fixture.pretendHost("Linux", "x86_64");
});

afterAll(async () => {
  for (const prepared of opened) await prepared.connection.close();
  if (available) fixture.stop();
});

suite("instalacja na hoście przez SSH", () => {
  test("na czystym hoście kopiuje własny plik wykonywalny do katalogu użytkownika i nie zostawia plików tymczasowych", async () => {
    const lines: string[] = [];
    const prepared = await prepare({}, lines);
    const path = join(fixture.home, ".danaco-code", "ssh", VERSION, "danaco-code");
    expect(prepared.engine).toEqual({ path, state: "copied" });
    expect(prepared.info.target).toBe("linux-x64");
    expect((statSync(path).mode & 0o111) !== 0).toBe(true);
    expect(readFileSync(path, "utf8")).toBe(readFileSync(own, "utf8"));
    expect(readdirSync(join(fixture.home, ".danaco-code", "ssh", VERSION))).toEqual(["danaco-code"]);
    expect(lines.some((line) => line.includes("Instalacja Code CLI na hoście"))).toBe(true);
  });

  test("drugi start przy tej samej wersji niczego nie instaluje", async () => {
    const path = join(fixture.home, ".danaco-code", "ssh", VERSION, "danaco-code");
    const before = statSync(path);
    const lines: string[] = [];
    const prepared = await prepare({}, lines);
    expect(prepared.engine.state).toBe("present");
    expect(lines.some((line) => line.includes("Instalacja"))).toBe(false);
    const after = statSync(path);
    expect(after.ino).toBe(before.ino);
    expect(after.mtimeMs).toBe(before.mtimeMs);
  });

  test("inna wersja Code CLI instaluje się obok poprzedniej, a poprzednia zostaje nietknięta", async () => {
    const next = join(fixture.root, "own2", "danaco-code");
    fixture.writeStub(next, "1.2.0");
    const prepared = await prepare({ version: "1.2.0", ownExecutable: next });
    expect(prepared.engine.state).toBe("copied");
    expect(prepared.engine.path.endsWith("/ssh/1.2.0/danaco-code")).toBe(true);
    expect(existsSync(join(fixture.home, ".danaco-code", "ssh", VERSION, "danaco-code"))).toBe(true);
  });

  test("plik w katalogu wersji, który podaje inną wersję, jest zastępowany", async () => {
    const path = join(fixture.home, ".danaco-code", "ssh", "1.3.0", "danaco-code");
    fixture.writeStub(path, "0.9.0");
    const next = join(fixture.root, "own3", "danaco-code");
    fixture.writeStub(next, "1.3.0");
    const prepared = await prepare({ version: "1.3.0", ownExecutable: next });
    expect(prepared.engine.state).toBe("copied");
    expect(readFileSync(path, "utf8")).toContain('VERSION="1.3.0"');
  });

  test("klucz dostępu trafia na host wyłącznie przez środowisko procesu i nie zapisuje się na dysku hosta", async () => {
    await prepare();
    const files: string[] = [];
    const walk = (directory: string): void => {
      for (const name of readdirSync(directory, { withFileTypes: true })) {
        const full = join(directory, name.name);
        if (name.isDirectory()) walk(full);
        else files.push(full);
      }
    };
    walk(fixture.home);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(readFileSync(file, "utf8")).not.toContain(SECRET);
  });

  test("dla innego celu niż własny, bez punktu dystrybucji, zgłasza pozycję do dokończenia z poleceniem instalacji ręcznej", async () => {
    fixture.pretendHost("Linux", "aarch64");
    try {
      const error = await failure({ version: "1.4.0" });
      expect(error.code).toBe("ERR_SSH_INSTALL_PENDING");
      expect(error.message).toContain("do dokończenia");
      expect(error.message).toContain("linux-arm64");
      expect(error.message).toContain("/ssh/1.4.0/danaco-code");
      expect(error.message).toContain("scp");
    } finally {
      fixture.pretendHost("Linux", "x86_64");
    }
  });

  test("dla innego celu pobiera podpisany plik z punktu dystrybucji, sprawdza sumę i instaluje go na hoście", async () => {
    fixture.pretendHost("Linux", "aarch64");
    const pair = generateEd25519KeyPair();
    const payload = new TextEncoder().encode('#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Danaco Code 1.5.0"; fi\n');
    const manifest = new TextEncoder().encode(
      JSON.stringify({ format: 1, target: "linux-arm64", version: "1.5.0", id: "plik-5", size: payload.byteLength, sha256: createHash("sha256").update(payload).digest("hex") }),
    );
    const requests: string[] = [];
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        const url = new URL(request.url);
        requests.push(`${url.pathname} ${request.headers.get("authorization") ?? ""}`);
        if (url.pathname === "/v1/code/engine/manifest") return new Response(manifest, { headers: { "x-danaco-signature": signEd25519(pair.privateKeyPem, manifest) } });
        if (url.pathname === "/v1/code/engine/files/plik-5") return new Response(payload);
        return new Response("brak", { status: 404 });
      },
    });
    try {
      const prepared = await prepare({
        version: "1.5.0",
        env: { DANACO_CODE_CLI_ACCESS_KEY: SECRET, [API_URL_VARIABLE]: `http://127.0.0.1:${server.port}` },
        publicKey: pair.publicKeyPem,
      });
      expect(prepared.engine.state).toBe("downloaded");
      expect(requests.every((request) => request.endsWith(`Bearer ${SECRET}`))).toBe(true);
      expect(readFileSync(prepared.engine.path)).toEqual(Buffer.from(payload));
    } finally {
      server.stop(true);
      fixture.pretendHost("Linux", "x86_64");
    }
  });

  test("pobrany plik o niezgodnej sumie kontrolnej jest odrzucany i nie trafia do katalogu docelowego", async () => {
    fixture.pretendHost("Linux", "aarch64");
    const pair = generateEd25519KeyPair();
    const manifest = new TextEncoder().encode(JSON.stringify({ format: 1, target: "linux-arm64", version: "1.6.0", id: "plik-6", size: 5, sha256: "0".repeat(64) }));
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === "/v1/code/engine/manifest") return new Response(manifest, { headers: { "x-danaco-signature": signEd25519(pair.privateKeyPem, manifest) } });
        return new Response("inne!");
      },
    });
    try {
      const error = await failure({ version: "1.6.0", env: { DANACO_CODE_CLI_ACCESS_KEY: SECRET, [API_URL_VARIABLE]: `http://127.0.0.1:${server.port}` }, publicKey: pair.publicKeyPem });
      expect(error.code).toBe("ERR_SSH_INSTALL_FAILED");
      expect(existsSync(join(fixture.home, ".danaco-code", "ssh", "1.6.0", "danaco-code"))).toBe(false);
      const left = existsSync(join(fixture.home, ".danaco-code", "ssh", "1.6.0")) ? readdirSync(join(fixture.home, ".danaco-code", "ssh", "1.6.0")) : [];
      expect(left).toEqual([]);
    } finally {
      server.stop(true);
      fixture.pretendHost("Linux", "x86_64");
    }
  });
});

suite("komunikaty błędów pracy przez SSH", () => {
  test("host spoza konfiguracji SSH jest zgłaszany przed połączeniem", async () => {
    const error = await failure({ host: "nieistniejacy" });
    expect(error.code).toBe("ERR_SSH_HOST_UNKNOWN");
    expect(error.message).toContain("nie występuje w konfiguracji SSH");
    expect(error.message).toContain("użytkownik@adres");
  });

  test("odrzucony klucz kończy się komunikatem o kluczu", async () => {
    const error = await failure({ host: "zlykey" });
    expect(error.code).toBe("ERR_SSH_KEY_REJECTED");
    expect(error.message).toContain("odrzucił klucz SSH");
  });

  test("niezaufany klucz hosta kończy się komunikatem z poleceniem potwierdzenia w terminalu", async () => {
    const error = await failure({ host: "obcy" });
    expect(error.code).toBe("ERR_SSH_HOST_KEY_UNTRUSTED");
    expect(error.message).toContain("nie jest zaufany");
    expect(error.message).toContain("ssh obcy");
  });

  test("nieobsługiwany system hosta kończy się komunikatem o systemie", async () => {
    fixture.pretendHost("FreeBSD", "amd64");
    try {
      const error = await failure({});
      expect(error.code).toBe("ERR_SSH_HOST_UNSUPPORTED");
      expect(error.message).toContain("FreeBSD amd64");
    } finally {
      fixture.pretendHost("Linux", "x86_64");
    }
  });

  test("nieobsługiwana architektura hosta kończy się komunikatem o architekturze", async () => {
    fixture.pretendHost("Linux", "riscv64");
    try {
      const error = await failure({});
      expect(error.code).toBe("ERR_SSH_HOST_UNSUPPORTED");
      expect(error.message).toContain("Linux riscv64");
    } finally {
      fixture.pretendHost("Linux", "x86_64");
    }
  });

  test("za stara wersja programu ssh kończy się komunikatem o wersji, a brak programu komunikatem o braku", async () => {
    const old = join(fixture.root, "ssh-stary");
    writeFileSync(old, '#!/bin/sh\necho "OpenSSH_7.4p1, OpenSSL 1.0.2k" >&2\n');
    chmodSync(old, 0o755);
    const tooOld = await failure({ sshProgram: old });
    expect(tooOld.code).toBe("ERR_SSH_CLIENT_OLD");
    expect(tooOld.message).toContain("OpenSSH 7.4");
    const missing = await failure({ sshProgram: join(fixture.root, "nie-ma-takiego-ssh") });
    expect(missing.code).toBe("ERR_SSH_CLIENT_MISSING");
  });

  test("niedostępny serwer SSH kończy się komunikatem o połączeniu", async () => {
    fixture.stopServer();
    await Bun.sleep(300);
    const error = await failure({ connectTimeoutS: 3 });
    expect(error.code).toBe("ERR_SSH_UNREACHABLE");
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
