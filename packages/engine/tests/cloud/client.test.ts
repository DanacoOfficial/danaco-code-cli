// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cloud/client.test.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Testy klienta bramy danaco-code: odmowa bez tokenu i z tokenem błędnym, komunikaty „do dokończenia” przy pustym adresie interfejsu i przy braku odpowiedzi bramy na ścieżki umowy, odczyt adresu z zmiennej środowiska oraz domyślny dostawca tokenu z klucza dostępu konta.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { CloudApiError, CloudAuthError, CodeApiClient } from "@danaco-code-cli/engine/cloud/client.ts";
import { CloudUnavailableError, PENDING_ELEMENTS, requireCodeApiBase } from "@danaco-code-cli/engine/cloud/endpoint.ts";
import { startGateway } from "./support/helpers.ts";
import type { Started } from "./support/helpers.ts";

let started: Started | undefined;

afterEach(async () => {
  await started?.gateway.stop();
  started = undefined;
});

test("an empty interface address gives the pending message naming the address", async () => {
  const client = new CodeApiClient({ env: {}, token: async () => "token" });
  const failure = await client.listEnvironments().catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(CloudUnavailableError);
  expect((failure as Error).message).toBe(`usługa niedostępna (do dokończenia): ${PENDING_ELEMENTS.apiUrl}`);
  expect(() => requireCodeApiBase({})).toThrow("usługa niedostępna (do dokończenia)");
});

test("the interface address comes from the shared address module and a malformed one is an error", () => {
  expect(requireCodeApiBase({ DANACO_CODE_CLI_CODE_API_URL: "https://brama.example/" })).toBe("https://brama.example");
  expect(() => requireCodeApiBase({ DANACO_CODE_CLI_CODE_API_URL: "ftp://brama.example" })).toThrow("http albo https");
});

test("a request without a user token is refused before it leaves the client", async () => {
  started = startGateway();
  const client = new CodeApiClient({ env: started.env, token: async () => undefined });
  await expect(client.listEnvironments()).rejects.toBeInstanceOf(CloudAuthError);
  expect(started.gateway.requests).toHaveLength(0);
});

test("the gateway refuses a request with a wrong token with the authentication error", async () => {
  started = startGateway();
  const client = new CodeApiClient({ env: started.env, token: async () => "inny-token" });
  await expect(client.listEnvironments()).rejects.toBeInstanceOf(CloudAuthError);
  expect(started.gateway.requests).toHaveLength(1);
});

test("a token rejected by the gateway is invalidated and the request is repeated once with the renewed token", async () => {
  started = startGateway();
  let token = "stary-token";
  let invalidated = 0;
  const client = new CodeApiClient({
    env: started.env,
    token: async () => token,
    invalidate: () => {
      invalidated += 1;
      token = started!.gateway.token;
    },
  });
  expect((await client.listEnvironments()).environments).toHaveLength(4);
  expect(invalidated).toBe(1);
  expect(started.gateway.requests).toHaveLength(2);
  const stubborn = new CodeApiClient({ env: started.env, token: async () => "zly", invalidate: () => undefined });
  await expect(stubborn.listEnvironments()).rejects.toBeInstanceOf(CloudAuthError);
});

test("the default token provider reads the access key of the account", async () => {
  started = startGateway();
  const client = new CodeApiClient({ env: { ...started.env, DANACO_CODE_CLI_ACCESS_KEY: started.gateway.token } });
  const list = await client.listEnvironments();
  expect(list.environments).toHaveLength(4);
  expect(list.defaultEnvironmentId).toBe("env-linux");
});

test("a gateway that does not answer a contract path gives the pending message naming that path", async () => {
  started = startGateway();
  const client = started.client();
  const paths: [string, () => Promise<unknown>, string][] = [
    ["/v1/code/environments", () => client.listEnvironments(), PENDING_ELEMENTS.environments],
    ["/v1/code/sessions", () => client.listSessions(), PENDING_ELEMENTS.sessions],
    ["/v1/code/runners", () => client.registerRunner({ name: "n", platform: "linux", arch: "x64", version: "1", capabilities: [], maxSessions: 1 }), PENDING_ELEMENTS.runners],
    ["/v1/code/channels", () => client.listChannels(), PENDING_ELEMENTS.channels],
  ];
  for (const [prefix, call, element] of paths) {
    started.gateway.disabledPrefixes.add(prefix);
    const failure = await call().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(CloudUnavailableError);
    expect((failure as CloudUnavailableError).element).toBe(element);
    expect((failure as Error).message).toBe(`usługa niedostępna (do dokończenia): ${element}`);
  }
});

test("a gateway that is not reachable gives the pending message", async () => {
  started = startGateway();
  const env = started.env;
  await started.gateway.stop();
  const client = new CodeApiClient({ env, token: async () => "token" });
  const failure = await client.listEnvironments().catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(CloudUnavailableError);
});

test("an error envelope of the gateway is reported with its status and type", async () => {
  started = startGateway();
  const failure = await started.client().getSession("brak").catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(CloudApiError);
  expect((failure as CloudApiError).status).toBe(404);
  expect((failure as CloudApiError).type).toBe("not_found");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
