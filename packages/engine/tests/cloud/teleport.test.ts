// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cloud/teleport.test.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Testy przeniesienia sesji z chmury Danaco na urządzenie: migawka sesji z bramy jest zapisywana jako sesja lokalna do wznowienia, sesję można wskazać identyfikatorem albo wybrać z listy, a polecenie „/teleport” zwraca efekt wznowienia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodeApiClient } from "@danaco-code-cli/engine/cloud/client.ts";
import { EnvironmentChoiceError } from "@danaco-code-cli/engine/cloud/environments.ts";
import { configureCloud, defaultRuntime, resetCloud } from "@danaco-code-cli/engine/cloud/runtime.ts";
import { teleportSession } from "@danaco-code-cli/engine/cloud/teleport.ts";
import { runTeleport } from "@danaco-code-cli/engine/commands/builtin/cloud.ts";
import { readEngineKeys } from "@danaco-code-cli/engine/engine/keys.ts";
import { readSession, sessionExists } from "@danaco-code-cli/engine/session/locate.ts";
import { startGateway } from "./support/helpers.ts";
import type { Started } from "./support/helpers.ts";

let started: Started | undefined;
let root = "";

afterEach(async () => {
  await resetCloud();
  await started?.gateway.stop();
  started = undefined;
  if (root !== "") rmSync(root, { recursive: true, force: true });
  root = "";
});

/** Ta funkcja tworzy w usłudze sesję z rozmową i zwraca jej identyfikator. */
async function cloudSessionWithHistory(title: string): Promise<string> {
  const session = await started!.client().createSession({ environmentId: "env-linux", clientId: "terminal-1", title });
  started!.gateway.sessions.get(session.id)!.history = [
    { role: "user", content: "Co robi moduł płatności?" },
    { role: "assistant", content: [{ type: "text", text: "Moduł płatności rozlicza zamówienia." }] },
  ];
  return session.id;
}

test("the snapshot of a cloud session becomes a local session that Code CLI can resume", async () => {
  started = startGateway();
  root = mkdtempSync(join(tmpdir(), "danaco-teleport-"));
  const cloudId = await cloudSessionWithHistory("Płatności");
  const result = await teleportSession({ api: started.client(), io: { write: () => undefined }, root, cwd: "/projekt", selector: cloudId });
  expect(result.cloudSessionId).toBe(cloudId);
  expect(result.messageCount).toBe(2);
  expect(existsSync(join(root, result.localSessionId, "history.json"))).toBe(true);
  const place = { root, transcriptFile: readEngineKeys({}).transcriptFile };
  expect(sessionExists(place, result.localSessionId)).toBe(true);
  const summary = readSession(place, result.localSessionId)!;
  expect(summary.prompts).toBe(1);
  expect(summary.cwd).toBe("/projekt");
});

test("without an identifier the session is chosen from the list of the account", async () => {
  started = startGateway();
  root = mkdtempSync(join(tmpdir(), "danaco-teleport-"));
  await cloudSessionWithHistory("Pierwsza");
  const second = await cloudSessionWithHistory("Druga");
  const written: string[] = [];
  const result = await teleportSession({
    api: started.client(),
    io: { write: (text) => void written.push(text), ask: async () => "2" },
    root,
    cwd: "/projekt",
  });
  expect(result.cloudSessionId).toBe(second);
  expect(written.join("")).toContain("Sesje w chmurze:");
  const refused = await teleportSession({ api: started.client(), io: { write: () => undefined }, root, cwd: "/projekt" }).catch((error: unknown) => error);
  expect(refused).toBeInstanceOf(EnvironmentChoiceError);
  expect((refused as Error).message).toContain("--teleport <identyfikator>");
});

test("the teleport command lists sessions and returns the effect that resumes the local session", async () => {
  started = startGateway();
  root = mkdtempSync(join(tmpdir(), "danaco-teleport-"));
  const cloudId = await cloudSessionWithHistory("Płatności");
  const env = { ...started.env, DANACO_CODE_CLI_ENGINE_SESSIONS_ROOT: root };
  const runtime = defaultRuntime(env, "/projekt", "test");
  configureCloud({ ...runtime, createApi: () => new CodeApiClient({ env, token: async () => started!.gateway.token }), log: () => undefined });
  const listing = await runTeleport("");
  expect(listing.text).toContain(cloudId);
  expect(listing.text).toContain("/teleport <identyfikator>");
  const missing = await runTeleport("brak-takiej");
  expect(missing.text).toContain("not_found");
  expect(missing.effect).toBeUndefined();
  const moved = await runTeleport(cloudId);
  expect(moved.text).toContain(`Przeniesiono sesję ${cloudId} na to urządzenie (2 wiadomości).`);
  expect(moved.effect?.kind).toBe("resume");
  const localId = moved.effect?.kind === "resume" ? moved.effect.sessionId : undefined;
  expect(existsSync(join(root, String(localId), "history.json"))).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
