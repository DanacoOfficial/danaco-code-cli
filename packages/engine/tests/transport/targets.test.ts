// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/transport/targets.test.ts
// Responsibility:   Moduł targets.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  HOST_KEY_CHECKS,
  REMOTE,
  resolveRemoteSettings,
  resolveTarget,
  SSH_AUTH_METHODS,
  TargetConfigError,
  targetVariableNames,
} from "@danaco-code-cli/config/targets.ts";

test("targets: domyślny cel jest lokalny i neutralny", () => {
  const settings = resolveRemoteSettings({});
  expect(settings.kind).toBe("local");
  expect(settings.descriptor).toEqual({ kind: "local" });
  expect(settings.sshProgram).toBe("ssh");
  expect(settings.provision.enable).toBe(false);
  expect(settings.provision.installDir).toBe(".danaco-code/bin");
  expect(settings.provision.binaryName).toBe("danaco-code");
  expect(settings.provision.decodeCommand).toBe("base64 -d");
  expect(settings.provision.sourcePath).toBeUndefined();
  expect(settings.provision.programs).toEqual([]);
});

test("targets: cel SSH odczytuje adres, port, konto i politykę klucza hosta", () => {
  const descriptor = resolveTarget({
    DANACO_CODE_CLI_REMOTE_TARGET: "ssh",
    DANACO_CODE_CLI_REMOTE_SSH_HOST: "host.example",
    DANACO_CODE_CLI_REMOTE_SSH_PORT: "2222",
    DANACO_CODE_CLI_REMOTE_SSH_USER: "operator",
    DANACO_CODE_CLI_REMOTE_SSH_KEY_FILE: "/keys/id_ed25519",
    DANACO_CODE_CLI_REMOTE_SSH_HOST_KEY_CHECK: "yes",
    DANACO_CODE_CLI_REMOTE_SSH_AUTH_METHOD: "agent",
  });
  expect(descriptor.kind).toBe("ssh");
  if (descriptor.kind !== "ssh") throw new Error("oczekiwano celu ssh");
  expect(descriptor.host).toBe("host.example");
  expect(descriptor.port).toBe(2222);
  expect(descriptor.user).toBe("operator");
  expect(descriptor.keyFile).toBe("/keys/id_ed25519");
  expect(descriptor.hostKeyCheck).toBe("yes");
  expect(descriptor.authMethod).toBe("agent");
});

test("targets: tryb auto wybiera SSH po obecności hosta", () => {
  const descriptor = resolveTarget({ DANACO_CODE_CLI_REMOTE_TARGET: "auto", DANACO_CODE_CLI_REMOTE_SSH_HOST: "node.local" });
  expect(descriptor.kind).toBe("ssh");
});

test("targets: cel SSH bez hosta zgłasza błąd konfiguracji", () => {
  expect(() => resolveTarget({ DANACO_CODE_CLI_REMOTE_TARGET: "ssh" })).toThrow(TargetConfigError);
});

test("targets: cel chmury odczytuje adres, port i środowisko", () => {
  const descriptor = resolveTarget({
    DANACO_CODE_CLI_REMOTE_TARGET: "cloud",
    DANACO_CODE_CLI_REMOTE_CLOUD_ADDRESS: "cloud.example",
    DANACO_CODE_CLI_REMOTE_CLOUD_PORT: "8443",
    DANACO_CODE_CLI_REMOTE_CLOUD_ENVIRONMENT: "windows",
  });
  expect(descriptor.kind).toBe("cloud");
  if (descriptor.kind !== "cloud") throw new Error("oczekiwano celu cloud");
  expect(descriptor.address).toBe("cloud.example");
  expect(descriptor.port).toBe(8443);
  expect(descriptor.environment).toBe("windows");
});

test("targets: nieznana metoda uwierzytelnienia i polityka klucza wracają do wartości domyślnych", () => {
  const descriptor = resolveTarget({
    DANACO_CODE_CLI_REMOTE_TARGET: "ssh",
    DANACO_CODE_CLI_REMOTE_SSH_HOST: "host",
    DANACO_CODE_CLI_REMOTE_SSH_AUTH_METHOD: "nieznana",
    DANACO_CODE_CLI_REMOTE_SSH_HOST_KEY_CHECK: "zawsze",
  });
  if (descriptor.kind !== "ssh") throw new Error("oczekiwano celu ssh");
  expect(descriptor.authMethod).toBe("key");
  expect(descriptor.hostKeyCheck).toBe("accept-new");
});

test("targets: prowisjonowanie odczytuje konfigurację ze zmiennych", () => {
  const settings = resolveRemoteSettings({
    DANACO_CODE_CLI_REMOTE_PROVISION_ENABLE: "1",
    DANACO_CODE_CLI_REMOTE_PROVISION_INSTALL_DIR: "/opt/danaco/bin",
    DANACO_CODE_CLI_REMOTE_PROVISION_BINARY_NAME: "danaco-code",
    DANACO_CODE_CLI_REMOTE_PROVISION_SOURCE_PATH: "/local/danaco-code",
    DANACO_CODE_CLI_REMOTE_PROVISION_PROGRAMS: "git, rg",
  });
  expect(settings.provision.enable).toBe(true);
  expect(settings.provision.installDir).toBe("/opt/danaco/bin");
  expect(settings.provision.sourcePath).toBe("/local/danaco-code");
  expect(settings.provision.programs).toEqual(["git", "rg"]);
});

test("targets: grupa udostępnia zmienną główną i krótkie nazwy członków", () => {
  const names = targetVariableNames();
  expect(names[0]).toBe("DANACO_CODE_CLI_REMOTE");
  expect(names).toContain("DANACO_CODE_CLI_REMOTE_TARGET");
  expect(names).toContain("DANACO_CODE_CLI_REMOTE_SSH_HOST");
  expect(REMOTE.group).toBe("REMOTE");
  expect(SSH_AUTH_METHODS).toEqual(["key", "agent"]);
  expect(HOST_KEY_CHECKS).toEqual(["accept-new", "yes", "no"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
