// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/cli/tests/cloud/remote-control.test.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Testy sterowania zdalnego: flagi `--remote-control` (z aliasem `--rc`) i przedrostek nazwy, opcje podpolecenia `remote-control`, polecenie „/remote-control”, włączenie trybu flagą, komunikat „do dokończenia” przy pustym adresie interfejsu oraz proces w tle zatrzymywany sygnałem, który wyrejestrowuje urządzenie w bramie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodeApiClient } from "@danaco-code-cli/engine/cloud/client.ts";
import { PENDING_ELEMENTS, UNAVAILABLE_EXIT_CODE } from "@danaco-code-cli/engine/cloud/endpoint.ts";
import type { LaunchIo } from "@danaco-code-cli/engine/cloud/io.ts";
import { extractRemoteControlFlags, parseRemoteControlArgs, resetRemoteControl, runRemoteControlSubcommand, startRemoteControlFromFlags } from "@danaco-code-cli/engine/cloud/remote-control.ts";
import { configureCloud, defaultRuntime, resetCloud } from "@danaco-code-cli/engine/cloud/runtime.ts";
import { runRemoteControl } from "@danaco-code-cli/engine/commands/builtin/remote-control.ts";
import { eventually, startGateway } from "../../../../packages/engine/tests/cloud/support/helpers.ts";
import type { Started } from "../../../../packages/engine/tests/cloud/support/helpers.ts";

let started: Started | undefined;
let home = "";

afterEach(async () => {
  await resetRemoteControl();
  resetCloud();
  await started?.gateway.stop();
  started = undefined;
  if (home !== "") rmSync(home, { recursive: true, force: true });
  home = "";
});

/** Ta funkcja ustawia zależności poleceń na usługę testową albo na pusty adres interfejsu. */
function configure(env: Record<string, string>, token: string | undefined): void {
  const runtime = defaultRuntime(env, process.cwd(), "test");
  configureCloud({ ...runtime, createApi: () => new CodeApiClient({ env, token: async () => token }), log: () => undefined });
}

/** Ta funkcja tworzy terminal procesu zbierający komunikaty z wyjścia błędów. */
function captureIo(): { io: LaunchIo; err: string[] } {
  const err: string[] = [];
  return { io: { stdout: () => undefined, stderr: (text) => void err.push(text), interactive: false, stdin: process.stdin }, err };
}

test("the remote-control flag accepts a name, the alias and the name prefix", () => {
  expect(extractRemoteControlFlags(["--remote-control", "laptop", "-p"])).toEqual({ argv: ["-p"], flags: { remoteControl: "laptop", prefix: undefined } });
  expect(extractRemoteControlFlags(["--rc", "--model", "m"])).toEqual({ argv: ["--model", "m"], flags: { remoteControl: true, prefix: undefined } });
  expect(extractRemoteControlFlags(["--rc=biuro", "--remote-control-session-name-prefix", "dom"]).flags).toEqual({ remoteControl: "biuro", prefix: "dom" });
  expect(extractRemoteControlFlags(["-p", "pytanie"])).toEqual({ argv: ["-p", "pytanie"], flags: { remoteControl: undefined, prefix: undefined } });
  const subcommand = ["remote-control", "--remote-control-session-name-prefix", "dom"];
  expect(extractRemoteControlFlags(subcommand)).toEqual({ argv: subcommand, flags: { remoteControl: undefined, prefix: undefined } });
});

test("the remote-control subcommand reads the name, the prefix and the directory", () => {
  expect(parseRemoteControlArgs(["telefon", "--prefix", "dom", "--cwd", "/projekt"])).toEqual({ name: "telefon", prefix: "dom", cwd: "/projekt" });
  expect(parseRemoteControlArgs(["--remote-control-session-name-prefix=p"])).toEqual({ name: undefined, prefix: "p", cwd: undefined });
});

test("the remote-control command answers with the pending message when the address is empty", async () => {
  configure({}, "token");
  expect((await runRemoteControl("")).text).toBe(`usługa niedostępna (do dokończenia): ${PENDING_ELEMENTS.apiUrl}`);
});

test("the remote-control command enables, describes and disables the device in the background", async () => {
  started = startGateway();
  configure(started.env, started.gateway.token);
  expect((await runRemoteControl("status")).text).toBe("Sterowanie zdalne jest wyłączone.");
  const enabled = await runRemoteControl("telefon-1");
  expect(enabled.text).toContain("urządzenie „telefon-1” czeka na polecenia z telefonu");
  const channels = [...started.gateway.channels.values()];
  expect(channels).toHaveLength(1);
  expect(channels[0]!.state).toBe("online");
  expect((await runRemoteControl("status")).text).toContain("urządzenie „telefon-1”");
  expect((await runRemoteControl("telefon-1")).text).toContain("Sterowanie zdalne jest włączone");
  expect((await runRemoteControl("off")).text).toBe("Sterowanie zdalne wyłączone.");
  expect(channels[0]!.state).toBe("offline");
  expect((await runRemoteControl("off")).text).toBe("Sterowanie zdalne jest wyłączone.");
});

test("the flag enables remote control and without the interface address leaves the local session running", async () => {
  const { io, err } = captureIo();
  configure({}, "token");
  const refused = await startRemoteControlFromFlags({ remoteControl: "laptop", prefix: undefined }, io);
  expect(refused).toBe(false);
  expect(err.join("")).toContain("usługa niedostępna (do dokończenia)");
  expect(await startRemoteControlFromFlags({ remoteControl: undefined, prefix: undefined }, io)).toBe(false);

  started = startGateway();
  configure(started.env, started.gateway.token);
  const accepted = await startRemoteControlFromFlags({ remoteControl: true, prefix: "dom" }, io);
  expect(accepted).toBe(true);
  expect([...started.gateway.channels.values()][0]!.name).toMatch(/^dom-/);
});

test("the remote-control subcommand without the interface address exits with the pending code", async () => {
  const { io, err } = captureIo();
  configure({}, "token");
  const code = await runRemoteControlSubcommand(["remote-control", "telefon"], defaultRuntime({}, process.cwd(), "test"), io);
  expect(code).toBe(UNAVAILABLE_EXIT_CODE);
  expect(err.join("")).toContain(`usługa niedostępna (do dokończenia): ${PENDING_ELEMENTS.apiUrl}`);
  expect(await runRemoteControlSubcommand(["runner"], defaultRuntime({}, process.cwd(), "test"), io)).toBeUndefined();
});

test("the background process registers the device and deregisters it after the termination signal", async () => {
  started = startGateway();
  home = mkdtempSync(join(tmpdir(), "danaco-rc-"));
  const cli = new URL("../../src/cli.ts", import.meta.url).pathname;
  const child = Bun.spawn([process.execPath, cli, "remote-control", "laptop-testowy"], {
    env: {
      PATH: process.env["PATH"] ?? "",
      HOME: home,
      XDG_CONFIG_HOME: join(home, "config"),
      XDG_DATA_HOME: join(home, "data"),
      XDG_CACHE_HOME: join(home, "cache"),
      XDG_STATE_HOME: join(home, "state"),
      ...started.env,
      DANACO_CODE_CLI_ACCESS_KEY: started.gateway.token,
    },
    cwd: home,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  await eventually(() => started!.gateway.channels.size === 1, "rejestracja urządzenia", 20000);
  const channel = [...started.gateway.channels.values()][0]!;
  expect(channel.name).toBe("laptop-testowy");
  expect(channel.state).toBe("online");
  child.kill("SIGTERM");
  expect(await child.exited).toBe(0);
  expect(channel.state).toBe("offline");
  expect(await new Response(child.stderr).text()).toContain("urządzenie czeka na polecenia z telefonu");
}, 60000);

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
