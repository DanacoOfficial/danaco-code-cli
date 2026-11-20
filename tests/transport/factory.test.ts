// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { expect, test } from "bun:test";
import { CloudTransport, LocalTransport, SshTransport, transportFor, transportFromEnv } from "../../src/transport/index.ts";
import type { TargetDescriptor } from "../../src/config/targets.ts";

test("factory: cel lokalny buduje transport lokalny", () => {
  const transport = transportFor({ kind: "local" });
  expect(transport).toBeInstanceOf(LocalTransport);
  expect(transport.kind).toBe("local");
});

test("factory: cel SSH buduje transport SSH z deskryptorem", () => {
  const descriptor: TargetDescriptor = {
    kind: "ssh",
    host: "host",
    port: 22,
    user: "operator",
    keyFile: undefined,
    knownHosts: undefined,
    authMethod: "key",
    hostKeyCheck: "accept-new",
    remoteCwd: undefined,
    connectTimeoutS: 15,
    aliveIntervalS: 30,
  };
  const transport = transportFor(descriptor);
  expect(transport).toBeInstanceOf(SshTransport);
  expect(transport.kind).toBe("ssh");
  expect(transport.descriptor).toBe(descriptor);
});

test("factory: cel chmury buduje transport chmury z deskryptorem", () => {
  const descriptor: TargetDescriptor = { kind: "cloud", environment: "linux", environmentId: undefined, profile: undefined };
  const transport = transportFor(descriptor);
  expect(transport).toBeInstanceOf(CloudTransport);
  expect(transport.kind).toBe("cloud");
  expect(transport.descriptor).toBe(descriptor);
});

test("factory: transport z konfiguracji środowiska rozpoznaje cel chmury", () => {
  const transport = transportFromEnv({ DANACO_REMOTE_TARGET: "cloud", DANACO_REMOTE_CLOUD_ENVIRONMENT: "studio" });
  expect(transport.kind).toBe("cloud");
  expect(transport.descriptor).toMatchObject({ kind: "cloud", environment: "studio" });
});

test("factory: transport z konfiguracji środowiska wybiera cel lokalny domyślnie", () => {
  const transport = transportFromEnv({});
  expect(transport.kind).toBe("local");
});

test("factory: transport z konfiguracji środowiska rozpoznaje cel SSH", () => {
  const transport = transportFromEnv({ DANACO_REMOTE_TARGET: "ssh", DANACO_REMOTE_SSH_HOST: "node.example" });
  expect(transport.kind).toBe("ssh");
});
