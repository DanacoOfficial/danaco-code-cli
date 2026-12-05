// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/transport/factory.test.ts
// Responsibility:   Moduł factory.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { LocalTransport, SshTransport, TargetUnavailableError, transportFor, transportFromEnv } from "@danaco-code-cli/engine/transport/index.ts";
import type { TargetDescriptor } from "@danaco-code-cli/config/targets.ts";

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

test("factory: cel chmury zgłasza niedostępność", () => {
  expect(() => transportFor({ kind: "cloud", address: "cloud.example", port: 0, environment: "linux" })).toThrow(TargetUnavailableError);
});

test("factory: transport z konfiguracji środowiska wybiera cel lokalny domyślnie", () => {
  const transport = transportFromEnv({});
  expect(transport.kind).toBe("local");
});

test("factory: transport z konfiguracji środowiska rozpoznaje cel SSH", () => {
  const transport = transportFromEnv({ DANACO_CODE_CLI_REMOTE_TARGET: "ssh", DANACO_CODE_CLI_REMOTE_SSH_HOST: "node.example" });
  expect(transport.kind).toBe("ssh");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
