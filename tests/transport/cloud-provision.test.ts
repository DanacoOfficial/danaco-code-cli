// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: cloud-provision.test (testy prowisjonowania Code CLI w środowisku chmurowym).
// Odpowiedzialność: testy sprawdzają, że prowisjonowanie pomija dostarczanie programu, gdy środowisko
//   chmurowe ma Code CLI wbudowany, zgłasza błąd, gdy wbudowany program nie odpowiada, oraz dostarcza
//   program przez transport chmury, gdy środowisko go nie zawiera.
// Zależności: transport środowiska chmurowego (transport/cloud), prowisjonowanie (transport/provision)
//   oraz mock bramy (cloud-gateway).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CloudTransport } from "../../src/transport/cloud.ts";
import { ensureEngine, ProvisionError } from "../../src/transport/provision.ts";
import { GATEWAY_TOKEN, startGateway } from "./cloud-gateway.ts";
import type { GatewayHandle, GatewayOptions } from "./cloud-gateway.ts";
import type { ProvisionSettings } from "../../src/config/targets.ts";

const SCRIPT = "#!/bin/sh\necho 'danaco-code 1.1.0'\n";

let root: string;
let gateway: GatewayHandle | undefined;
let transport: CloudTransport | undefined;

function settings(overrides: Partial<ProvisionSettings> = {}): ProvisionSettings {
  return {
    enable: true,
    installDir: join(root, "bin"),
    binaryName: "danaco-code",
    decodeCommand: "base64 -d",
    sourcePath: "/lokalne/zrodlo",
    programs: [],
    ...overrides,
  };
}

function connect(options: GatewayOptions): CloudTransport {
  gateway = startGateway(options);
  transport = new CloudTransport({
    target: { kind: "cloud", environment: "linux", environmentId: undefined, profile: undefined },
    env: { DANACO_API_GATEWAY_URL: gateway.url, DANACO_ACCESS_KEY: GATEWAY_TOKEN },
    credentialDeps: { home: () => join(root, "dom") },
  });
  return transport;
}

function missingProgram(argv: string[]): unknown[] | undefined {
  const program = argv[0];
  if (program !== undefined && program.startsWith("/") && !existsSync(program))
    return [{ typ: "koniec", ok: true, wynik: { kod: 127, sygnal: null, przekroczono: false } }];
  return undefined;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "cloud-provision-"));
});

afterEach(async () => {
  await transport?.close();
  await gateway?.stop();
  transport = undefined;
  gateway = undefined;
  await rm(root, { recursive: true, force: true });
});

test("prowisjonowanie: środowisko z wbudowanym Code CLI pomija dostarczanie programu", async () => {
  const bundled = join(root, "wbudowany");
  await writeFile(bundled, SCRIPT);
  await chmod(bundled, 0o755);
  const cloud = connect({ bundledPath: bundled });
  const result = await ensureEngine(cloud, settings({ enable: false, sourcePath: undefined }), {
    readLocalBinary: async () => {
      throw new Error("dostarczanie nie powinno być wykonane");
    },
  });
  expect(result.status).toBe("bundled");
  expect(result.binaryPath).toBe(bundled);
  expect(result.version).toBe("danaco-code 1.1.0");
  expect(existsSync(join(root, "bin"))).toBe(false);
});

test("prowisjonowanie: wbudowany program, który nie odpowiada, kończy się błędem", async () => {
  const cloud = connect({ bundledPath: join(root, "nieistniejacy"), execOverride: missingProgram });
  try {
    await ensureEngine(cloud, settings());
    throw new Error("oczekiwano błędu prowisjonowania");
  } catch (error) {
    expect(error).toBeInstanceOf(ProvisionError);
    expect((error as ProvisionError).code).toBe("ERR_PROVISION_BUNDLED_UNAVAILABLE");
  }
});

test("prowisjonowanie: środowisko bez Code CLI i z wyłączonym prowisjonowaniem zgłasza błąd", async () => {
  const cloud = connect({ execOverride: missingProgram });
  try {
    await ensureEngine(cloud, settings({ enable: false }));
    throw new Error("oczekiwano błędu prowisjonowania");
  } catch (error) {
    expect((error as ProvisionError).code).toBe("ERR_PROVISION_DISABLED");
  }
});

test("prowisjonowanie: środowisko bez Code CLI otrzymuje program przez transport chmury", async () => {
  const cloud = connect({ execOverride: missingProgram });
  const result = await ensureEngine(cloud, settings(), { readLocalBinary: async () => new TextEncoder().encode(SCRIPT) });
  expect(result.status).toBe("provisioned");
  expect(result.binaryPath).toBe(join(root, "bin", "danaco-code"));
  expect(result.version).toBe("danaco-code 1.1.0");
  const second = await ensureEngine(cloud, settings(), {
    readLocalBinary: async () => {
      throw new Error("ponowne dostarczanie nie powinno być wykonane");
    },
  });
  expect(second.status).toBe("present");
});

function bodyWithoutEnv(body: Record<string, unknown>): string {
  const { env: _env, ...rest } = body;
  return JSON.stringify(rest);
}

test("prowisjonowanie: klucz dostępu konta trafia do zdalnego procesu wyłącznie w środowisku procesu", async () => {
  const bundled = join(root, "wbudowany-z-kluczem");
  await writeFile(bundled, "#!/bin/sh\necho \"danaco-code 1.1.0 klucz=$DANACO_ACCESS_KEY brama=$DANACO_API_GATEWAY_URL\"\n");
  await chmod(bundled, 0o755);
  const cloud = connect({ bundledPath: bundled });
  const result = await ensureEngine(cloud, settings({ enable: false, sourcePath: undefined }));
  expect(result.status).toBe("bundled");
  expect(result.version).toContain("brama=" + gateway?.url);
  expect(result.version).toContain("klucz=[MASKED: token]");
  expect(result.version).not.toContain(GATEWAY_TOKEN);
  expect(JSON.stringify(result)).not.toContain(GATEWAY_TOKEN);
  const probe = gateway?.requests.find((request) => request.body["op"] === "exec");
  expect(probe).toBeDefined();
  expect((probe?.body["env"] as Record<string, string>)["DANACO_ACCESS_KEY"]).toBe(GATEWAY_TOKEN);
  for (const request of gateway?.requests ?? []) expect(bodyWithoutEnv(request.body)).not.toContain(GATEWAY_TOKEN);
});

test("prowisjonowanie: dostarczanie programu przebiega bez klucza, a klucz otrzymuje tylko odczyt wersji", async () => {
  const cloud = connect({ execOverride: missingProgram });
  const result = await ensureEngine(cloud, settings(), { readLocalBinary: async () => new TextEncoder().encode(SCRIPT) });
  expect(result.status).toBe("provisioned");
  const requests = gateway?.requests ?? [];
  for (const request of requests) {
    expect(bodyWithoutEnv(request.body)).not.toContain(GATEWAY_TOKEN);
    const env = request.body["env"] as Record<string, string> | undefined;
    const argv = request.body["argv"] as string[] | undefined;
    if (env?.["DANACO_ACCESS_KEY"] !== undefined) expect(argv?.at(-1)).toBe("--version");
  }
  expect(requests.filter((request) => (request.body["env"] as Record<string, string> | undefined)?.["DANACO_ACCESS_KEY"] !== undefined)).toHaveLength(2);
});

test("prowisjonowanie: transport odrzuca żądanie, którego argumenty zawierają klucz dostępu", async () => {
  const cloud = connect({});
  await cloud.remoteCredentialEnv();
  try {
    await cloud.spawn({ argv: ["danaco-code", "--access-key", GATEWAY_TOKEN] });
    throw new Error("oczekiwano odrzucenia żądania");
  } catch (error) {
    expect((error as { code?: string }).code).toBe("ERR_TRANSPORT_CLOUD_SECRET_IN_ARGV");
    expect((error as Error).message).not.toContain(GATEWAY_TOKEN);
  }
  expect(gateway?.requests.filter((request) => request.body["op"] === "exec") ?? []).toHaveLength(0);
});

test("prowisjonowanie: wyjście zdalnego procesu z kluczem jest maskowane także w wierszach strumienia", async () => {
  const cloud = connect({});
  const env = await cloud.remoteCredentialEnv();
  const lines: string[] = [];
  const outcome = await cloud.spawn({
    argv: ["sh", "-c", "echo \"klucz: $DANACO_ACCESS_KEY\"; echo \"blad: $DANACO_ACCESS_KEY\" >&2"],
    env,
    onLine: (_stream, line) => lines.push(line),
  });
  expect(outcome.stdout).toBe("klucz: [MASKED: token]\n");
  expect(outcome.stderr).toBe("blad: [MASKED: token]\n");
  expect(lines.sort()).toEqual(["blad: [MASKED: token]", "klucz: [MASKED: token]"]);
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
