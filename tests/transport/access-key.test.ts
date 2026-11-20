// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: access-key.test (testy dziedziczenia klucza dostępu przez instancje zdalne).
// Odpowiedzialność: testy sprawdzają, że instancje zdalne uruchamiane przez SSH i chmurę dziedziczą klucz
//   dostępu konta Danaco przez środowisko procesu, niezależnie od lokalnego źródła klucza, oraz że klucz
//   nigdy nie trafia do wiersza poleceń ani do komunikatów błędów; sprawdzają też czytelne odmowy bramy
//   (401, 402, 403) w transporcie chmury.
// Zależności: transport SSH i chmury, zapis klucza do magazynu oraz mock bramy chmury.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inheritAccessKey } from "../../src/auth/access-key-inherit.ts";
import { storeAccessKey } from "../../src/auth/user-credential.ts";
import { readSectorKeys } from "../../src/sdk/keys.ts";
import { CloudTransport } from "../../src/transport/cloud.ts";
import { SshTransport } from "../../src/transport/ssh.ts";
import { isGatewayAccessError } from "../../src/sdk/gateway-access.ts";
import type { GatewayAccessError } from "../../src/sdk/gateway-access.ts";
import type { ExecutionTransport, SpawnOutcome, SpawnRequest, TransportFs } from "../../src/transport/transport.ts";
import type { CloudTargetDescriptor, SshTargetDescriptor } from "../../src/config/targets.ts";
import { GATEWAY_TOKEN, startGateway } from "./cloud-gateway.ts";
import type { GatewayHandle } from "./cloud-gateway.ts";

const root = mkdtempSync(join(tmpdir(), "danaco-transport-access-key-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const KEY = GATEWAY_TOKEN;
let counter = 0;

function configDir(): string {
  counter += 1;
  return join(root, `config-${counter}`);
}

const SSH_TARGET: SshTargetDescriptor = {
  kind: "ssh",
  host: "remote.example",
  port: 22,
  user: "operator",
  authMethod: "key",
  hostKeyCheck: "yes",
  connectTimeoutS: 10,
  aliveIntervalS: 15,
} as SshTargetDescriptor;

const unusedFs = new Proxy({}, { get: () => async () => undefined }) as unknown as TransportFs;

/** Transport hosta lokalnego zapisujący żądania klienta SSH zamiast je wykonywać. */
class RecordingHost implements ExecutionTransport {
  readonly kind = "local" as const;
  readonly descriptor = { kind: "local" } as const;
  readonly fs = unusedFs;
  readonly requests: SpawnRequest[] = [];
  async spawn(request: SpawnRequest): Promise<SpawnOutcome> {
    this.requests.push(request);
    return { exitCode: 0, signal: null, timedOut: false, stdout: "", stderr: "", durationMs: 0 };
  }
  async close(): Promise<void> {}
}

const productEnv = { DANACO_API_GATEWAY_URL: "https://gw.example.test", DANACO_AGENT_NUMBER: "3" };

describe("inheriting the access key", () => {
  test("only requests that launch the product receive the key and host-bound variables are dropped", async () => {
    const env = { DANACO_ACCESS_KEY: KEY };
    expect(await inheritAccessKey({ PATH: "/bin" }, env)).toEqual({ PATH: "/bin" });
    expect(await inheritAccessKey(undefined, env)).toBeUndefined();
    const launched = await inheritAccessKey({ ...productEnv, DANACO_ACCESS_KEY_FILE: "/local/key", DANACO_USER_TOKEN: "old" }, env);
    expect(launched).toEqual({ ...productEnv, DANACO_ACCESS_KEY: KEY });
  });

  test("the key is taken from a file or from the key store when the local environment holds no variable", async () => {
    const dir = configDir();
    const file = join(root, "inherit-key-file");
    writeFileSync(file, KEY + "\n");
    expect((await inheritAccessKey(productEnv, { DANACO_ACCESS_KEY_FILE: file }))?.["DANACO_ACCESS_KEY"]).toBe(KEY);
    const env = { DANACO_ACCOUNT_CONFIG_DIR: dir };
    await storeAccessKey(KEY, readSectorKeys(env));
    expect((await inheritAccessKey(productEnv, env))?.["DANACO_ACCESS_KEY"]).toBe(KEY);
  });
});

describe("ssh instances", () => {
  test("the key never appears in the client command line and travels through standard input", async () => {
    const host = new RecordingHost();
    const transport = new SshTransport({ target: SSH_TARGET, host, env: { DANACO_ACCESS_KEY: KEY } });
    await transport.spawn({ argv: ["danaco-code", "-p", "hi"], env: productEnv });
    const request = host.requests[0] as SpawnRequest;
    expect(request.argv.join(" ")).not.toContain(KEY);
    expect(request.stdin).toBe(KEY + "\n");
    const remote = request.argv.at(-1) ?? "";
    expect(remote).toContain("IFS= read -r DANACO_ACCESS_KEY && export DANACO_ACCESS_KEY;");
    expect(remote).toContain("export DANACO_API_GATEWAY_URL='https://gw.example.test';");
  });

  test("the remote shell exports the key to the program and the program still gets the original input", async () => {
    const host = new RecordingHost();
    const transport = new SshTransport({ target: SSH_TARGET, host, env: { DANACO_ACCESS_KEY: KEY } });
    await transport.spawn({ argv: ["sh", "-c", 'printf "%s|" "$DANACO_ACCESS_KEY"; cat'], env: productEnv, stdin: "payload" });
    const request = host.requests[0] as SpawnRequest;
    const remoteCommand = request.argv.at(-1) ?? "";
    const child = Bun.spawn(["sh", "-c", remoteCommand], { stdin: new Blob([request.stdin ?? ""]), stdout: "pipe", env: { PATH: process.env["PATH"] ?? "" } });
    expect(await new Response(child.stdout).text()).toBe(`${KEY}|payload`);
    await child.exited;
  });

  test("a key from the key store is inherited and a request without product variables is untouched", async () => {
    const dir = configDir();
    const env = { DANACO_ACCOUNT_CONFIG_DIR: dir };
    await storeAccessKey(KEY, readSectorKeys(env));
    const host = new RecordingHost();
    const transport = new SshTransport({ target: SSH_TARGET, host, env });
    await transport.spawn({ argv: ["danaco-code"], env: productEnv });
    expect((host.requests[0] as SpawnRequest).stdin).toBe(KEY + "\n");
    await transport.spawn({ argv: ["uname"], env: { A: "1" } });
    const plain = host.requests[1] as SpawnRequest;
    expect(plain.stdin).toBeUndefined();
    expect(plain.argv.at(-1)).not.toContain("read -r");
  });
});

describe("cloud instances", () => {
  let gateway: GatewayHandle;
  const transports: CloudTransport[] = [];
  beforeAll(async () => {
    gateway = await startGateway();
  });
  afterEach(async () => {
    for (const transport of transports.splice(0)) await transport.close();
  });
  afterAll(async () => {
    await gateway.stop();
  });

  const TARGET: CloudTargetDescriptor = { kind: "cloud", environment: "linux", environmentId: "env-1", profile: "build" };

  test("the gateway is addressed with the access key as bearer and the instance gets the key in its environment", async () => {
    const env = { DANACO_API_GATEWAY_URL: gateway.url, DANACO_ACCESS_KEY: KEY };
    const transport = new CloudTransport({ target: TARGET, env });
    transports.push(transport);
    const outcome = await transport.spawn({ argv: ["sh", "-c", 'printf "%s" "$DANACO_ACCESS_KEY"'], env: productEnv });
    expect(outcome.exitCode).toBe(0);
    const exec = gateway.requests.filter((entry) => entry.body["op"] === "exec").at(-1);
    expect(exec?.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect((exec?.body["argv"] as string[]).join(" ")).not.toContain(KEY);
    expect((exec?.body["env"] as Record<string, string>)["DANACO_ACCESS_KEY"]).toBe(KEY);
  });

  function deniedFetch(status: number, body: unknown): typeof fetch {
    return (async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
  }

  test("401, 402 and 403 become readable transport errors with the reason and without the key", async () => {
    const cases: Array<[number, unknown, string, string]> = [
      [401, { message: "unknown key " + KEY }, "GATEWAY_ACCESS_KEY_REJECTED", "unknown or has been revoked"],
      [402, { error: { message: "Limit used up" } }, "GATEWAY_QUOTA_EXHAUSTED", "exhausted: Limit used up."],
      [403, { reason: "Blocked" }, "GATEWAY_ACCOUNT_BLOCKED", "account is blocked: Blocked."],
    ];
    for (const [status, body, code, text] of cases) {
      const transport = new CloudTransport({ target: TARGET, env: { DANACO_API_GATEWAY_URL: "https://gw.example.test", DANACO_ACCESS_KEY: KEY }, fetch: deniedFetch(status, body) });
      transports.push(transport);
      const error = await transport.spawn({ argv: ["true"] }).then(
        () => undefined,
        (failure: unknown) => failure,
      );
      expect(isGatewayAccessError(error)).toBe(true);
      expect((error as GatewayAccessError).code).toBe(code);
      expect((error as GatewayAccessError).message).toContain(text);
      expect((error as GatewayAccessError).message).not.toContain(KEY);
    }
  });
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
