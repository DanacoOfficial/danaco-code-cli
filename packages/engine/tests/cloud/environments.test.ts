// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cloud/environments.test.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Testy wyboru Danaco Environments: lista środowisk konta pobrana z bramy, wybór przy starcie flagą, środowiskiem domyślnym i pytaniem w terminalu, ustawienie środowiska domyślnego oraz polecenia „/remote-env” z komunikatem „do dokończenia” przy pustym adresie interfejsu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { CodeApiClient } from "@danaco-code-cli/engine/cloud/client.ts";
import { PENDING_ELEMENTS } from "@danaco-code-cli/engine/cloud/endpoint.ts";
import { EnvironmentChoiceError, chooseEnvironment, formatEnvironmentList, setDefaultEnvironment } from "@danaco-code-cli/engine/cloud/environments.ts";
import { configureCloud, defaultRuntime, resetCloud } from "@danaco-code-cli/engine/cloud/runtime.ts";
import { runRemoteEnv } from "@danaco-code-cli/engine/commands/builtin/cloud.ts";
import { startGateway } from "./support/helpers.ts";
import type { Started } from "./support/helpers.ts";

let started: Started | undefined;

afterEach(async () => {
  await resetCloud();
  await started?.gateway.stop();
  started = undefined;
});

/** Ta funkcja ustawia zależności poleceń na usługę testową albo na pusty adres interfejsu. */
function configure(env: Record<string, string>, token: string | undefined): void {
  const runtime = defaultRuntime(env, process.cwd(), "test");
  configureCloud({ ...runtime, createApi: () => new CodeApiClient({ env, token: async () => token }), log: () => undefined });
}

test("the list of environments of the account shows the kind, the name and the default", async () => {
  started = startGateway();
  const list = await started.client().listEnvironments();
  const text = formatEnvironmentList(list);
  expect(text).toContain("1. Linux [Linux] env-linux (domyślne)");
  expect(text).toContain("2. Windows [Windows] env-windows");
  expect(text).toContain("4. Design Studio [Design Studio] env-studio");
  expect(list.environments.map((environment) => environment.machine)).toEqual(["linux", "windows", "android", "design_studio"]);
});

test("the environment is chosen by the flag by identifier, by name or by number", async () => {
  started = startGateway();
  const api = started.client();
  expect((await chooseEnvironment(api, { write: () => undefined }, "env-android")).id).toBe("env-android");
  expect((await chooseEnvironment(api, { write: () => undefined }, "design studio")).id).toBe("env-studio");
  expect((await chooseEnvironment(api, { write: () => undefined }, "2")).id).toBe("env-windows");
  const failure = await chooseEnvironment(api, { write: () => undefined }, "nie-ma").catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(EnvironmentChoiceError);
  expect((failure as Error).message).toContain("nie ma środowiska „nie-ma”");
  expect((failure as Error).message).toContain("env-linux");
});

test("without the flag the default environment of the account is used", async () => {
  started = startGateway();
  expect((await chooseEnvironment(started.client(), { write: () => undefined }, undefined)).id).toBe("env-linux");
});

test("without a default environment the terminal asks for a number and refuses without a terminal", async () => {
  started = startGateway();
  started.gateway.defaultEnvironmentId = undefined;
  const written: string[] = [];
  const asked: string[] = [];
  const chosen = await chooseEnvironment(
    started.client(),
    {
      write: (text) => void written.push(text),
      ask: async (question) => {
        asked.push(question);
        return "3";
      },
    },
    undefined,
  );
  expect(chosen.id).toBe("env-android");
  expect(written.join("")).toContain("Wybierz środowisko Danaco Environments");
  expect(asked[0]).toContain("[1-4]");
  const refused = await chooseEnvironment(started.client(), { write: () => undefined }, undefined).catch((error: unknown) => error);
  expect((refused as Error).message).toContain("--environment");
});

test("an answer that is not on the list gives no environment", async () => {
  started = startGateway();
  started.gateway.defaultEnvironmentId = undefined;
  const failure = await chooseEnvironment(started.client(), { write: () => undefined, ask: async () => "9" }, undefined).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(EnvironmentChoiceError);
});

test("the default environment is set in the gateway and survives a new list", async () => {
  started = startGateway();
  const api = started.client();
  const chosen = await setDefaultEnvironment(api, "Windows");
  expect(chosen.id).toBe("env-windows");
  expect(started.gateway.defaultEnvironmentId).toBe("env-windows");
  expect((await api.listEnvironments()).defaultEnvironmentId).toBe("env-windows");
  await expect(setDefaultEnvironment(api, "brak")).rejects.toBeInstanceOf(EnvironmentChoiceError);
});

test("the remote-env command lists the environments and sets the default one", async () => {
  started = startGateway();
  configure(started.env, started.gateway.token);
  const listing = await runRemoteEnv("");
  expect(listing.text).toContain("env-linux (domyślne)");
  expect(listing.text).toContain("/remote-env <identyfikator|nazwa|numer>");
  const set = await runRemoteEnv("android");
  expect(set.text).toContain("Środowisko domyślne dla agentów w chmurze: Android (env-android).");
  expect(started.gateway.defaultEnvironmentId).toBe("env-android");
  expect((await runRemoteEnv("brak")).text).toContain("nie ma środowiska „brak”");
});

test("the remote-env command answers with the pending message when the address is empty", async () => {
  configure({}, "token");
  expect((await runRemoteEnv("")).text).toBe(`usługa niedostępna (do dokończenia): ${PENDING_ELEMENTS.apiUrl}`);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
