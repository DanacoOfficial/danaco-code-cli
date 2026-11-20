// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { expect, test } from "bun:test";
import {
  HOST_KEY_CHECKS,
  REMOTE,
  resolveRemoteSettings,
  resolveTarget,
  SSH_AUTH_METHODS,
  TargetConfigError,
  targetVariableNames,
} from "../../src/config/targets.ts";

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
    DANACO_REMOTE_TARGET: "ssh",
    DANACO_REMOTE_SSH_HOST: "host.example",
    DANACO_REMOTE_SSH_PORT: "2222",
    DANACO_REMOTE_SSH_USER: "operator",
    DANACO_REMOTE_SSH_KEY_FILE: "/keys/id_ed25519",
    DANACO_REMOTE_SSH_HOST_KEY_CHECK: "yes",
    DANACO_REMOTE_SSH_AUTH_METHOD: "agent",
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
  const descriptor = resolveTarget({ DANACO_REMOTE_TARGET: "auto", DANACO_REMOTE_SSH_HOST: "node.local" });
  expect(descriptor.kind).toBe("ssh");
});

test("targets: cel SSH bez hosta zgłasza błąd konfiguracji", () => {
  expect(() => resolveTarget({ DANACO_REMOTE_TARGET: "ssh" })).toThrow(TargetConfigError);
});

test("targets: cel chmury odczytuje rodzaj środowiska, identyfikator i profil", () => {
  const descriptor = resolveTarget({
    DANACO_REMOTE_TARGET: "cloud",
    DANACO_REMOTE_CLOUD_ENVIRONMENT: "Windows",
    DANACO_REMOTE_CLOUD_ENVIRONMENT_ID: "env-17",
    DANACO_REMOTE_CLOUD_PROFILE: "build",
  });
  expect(descriptor.kind).toBe("cloud");
  if (descriptor.kind !== "cloud") throw new Error("oczekiwano celu cloud");
  expect(descriptor.environment).toBe("windows");
  expect(descriptor.environmentId).toBe("env-17");
  expect(descriptor.profile).toBe("build");
});

test("targets: cel chmury bez parametrów używa środowiska linux bez identyfikatora i profilu", () => {
  const descriptor = resolveTarget({ DANACO_REMOTE_TARGET: "cloud" });
  if (descriptor.kind !== "cloud") throw new Error("oczekiwano celu cloud");
  expect(descriptor.environment).toBe("linux");
  expect(descriptor.environmentId).toBeUndefined();
  expect(descriptor.profile).toBeUndefined();
});

test("targets: tryb auto wybiera chmurę po obecności identyfikatora środowiska", () => {
  const descriptor = resolveTarget({ DANACO_REMOTE_TARGET: "auto", DANACO_REMOTE_CLOUD_ENVIRONMENT_ID: "env-17" });
  expect(descriptor.kind).toBe("cloud");
});

test("targets: nieznana metoda uwierzytelnienia i polityka klucza wracają do wartości domyślnych", () => {
  const descriptor = resolveTarget({
    DANACO_REMOTE_TARGET: "ssh",
    DANACO_REMOTE_SSH_HOST: "host",
    DANACO_REMOTE_SSH_AUTH_METHOD: "nieznana",
    DANACO_REMOTE_SSH_HOST_KEY_CHECK: "zawsze",
  });
  if (descriptor.kind !== "ssh") throw new Error("oczekiwano celu ssh");
  expect(descriptor.authMethod).toBe("key");
  expect(descriptor.hostKeyCheck).toBe("accept-new");
});

test("targets: prowisjonowanie odczytuje konfigurację ze zmiennych", () => {
  const settings = resolveRemoteSettings({
    DANACO_REMOTE_PROVISION_ENABLE: "1",
    DANACO_REMOTE_PROVISION_INSTALL_DIR: "/opt/danaco/bin",
    DANACO_REMOTE_PROVISION_BINARY_NAME: "danaco-code",
    DANACO_REMOTE_PROVISION_SOURCE_PATH: "/local/danaco-code",
    DANACO_REMOTE_PROVISION_PROGRAMS: "git, rg",
  });
  expect(settings.provision.enable).toBe(true);
  expect(settings.provision.installDir).toBe("/opt/danaco/bin");
  expect(settings.provision.sourcePath).toBe("/local/danaco-code");
  expect(settings.provision.programs).toEqual(["git", "rg"]);
});

test("targets: grupa udostępnia zmienną główną i krótkie nazwy członków", () => {
  const names = targetVariableNames();
  expect(names[0]).toBe("DANACO_CODE_CLI_REMOTE");
  expect(names).toContain("DANACO_REMOTE_TARGET");
  expect(names).toContain("DANACO_REMOTE_SSH_HOST");
  expect(REMOTE.group).toBe("REMOTE");
  expect(SSH_AUTH_METHODS).toEqual(["key", "agent"]);
  expect(HOST_KEY_CHECKS).toEqual(["accept-new", "yes", "no"]);
});
