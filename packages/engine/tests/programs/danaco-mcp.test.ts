// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/danaco-mcp.test.ts
// Responsibility:   Testy wbudowanego połączenia Code CLI z serwerem MCP programów Danaco. Testy korzystają z tymczasowej lokalnej usługi zgodnej z kontraktem serwera MCP Danaco, uruchamianej tylko na czas testu. Sprawdzają połączenie z poświadczeniem użytkownika, wykaz narzędzi, uruchomienie przykładowego programu z plikiem wejściowym wraz z odbiorem pliku wynikowego, odmowę przy złym poświadczeniu, komunikat przy braku poświadczenia i przy pustym adresie, odnawianie poświadczenia po odpowiedzi 401, stan „do dokończenia” przekazywania plików oraz politykę serwerów.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { credentialFromKey } from "@danaco-code-cli/engine/auth/user-credential.ts";
import { connectPrograms } from "@danaco-code-cli/engine/programs/connectors.ts";
import type { ProgramConnectors } from "@danaco-code-cli/engine/programs/connectors.ts";
import { safeDestination } from "@danaco-code-cli/engine/programs/danaco-run.ts";
import { ToolRegistry } from "@danaco-code-cli/engine/tools/tool.ts";
import { toolContext } from "../tools/toolctx.ts";
import { startDanacoService } from "./danaco-service.ts";
import type { DanacoService } from "./danaco-service.ts";

const KEY = "klucz-uzytkownika-testowy";
let workspace = "";
let service: DanacoService;
let bare: DanacoService;
const opened: ProgramConnectors[] = [];

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), "danaco-mcp-test-"));
  service = startDanacoService({ token: KEY, files: true });
  bare = startDanacoService({ token: KEY });
});

afterAll(() => {
  for (const connectors of opened) connectors.close();
  service.stop();
  bare.stop();
  rmSync(workspace, { recursive: true, force: true });
});

async function connect(url: string, key: string | null, extra: Record<string, string> = {}, transferFetch?: typeof fetch) {
  const registry = new ToolRegistry();
  const credential = key === null ? async () => null : async () => credentialFromKey(key, "access-key-env");
  const connectors = await connectPrograms(registry, { DANACO_CODE_CLI_CODE_API_URL: url, ...extra }, { danaco: { credential, ...(transferFetch !== undefined ? { transferFetch } : {}) } });
  opened.push(connectors);
  return { registry, connectors };
}

test("the built-in Danaco server connects with the user credential and lists the program tools", async () => {
  const { registry, connectors } = await connect(service.url, KEY);
  expect(connectors.servers).toEqual([{ name: "Danaco", kind: "streamable-http", status: "connected", detail: `${service.url}/v1/code/mcp` }]);
  expect(connectors.tools).toEqual(
    ["mcp__Danaco__ProgramsCatalog", "mcp__Danaco__ProgramsCode", "mcp__Danaco__ProgramsDescribe", "mcp__Danaco__ProgramsRun", "mcp__Danaco__SearchPrograms"].sort(),
  );
  expect(registry.get("mcp__Danaco__ProgramsRun")).toBeDefined();
  expect(service.authorizations.every((value) => value === `Bearer ${KEY}`)).toBe(true);
  expect(connectors.notices).toEqual([]);
});

test("an example program runs on an input file from the user machine and the result file returns to it", async () => {
  const { registry } = await connect(service.url, KEY);
  const inputs = join(workspace, "wejscie");
  mkdirSync(inputs, { recursive: true });
  const input = join(inputs, "tekst.txt");
  writeFileSync(input, "alfa beta\n");
  const nested = join(inputs, "katalog");
  mkdirSync(join(nested, "pod"), { recursive: true });
  writeFileSync(join(nested, "pod", "b.txt"), "gamma\n");
  const results = join(workspace, "wyniki");
  const tool = registry.get("mcp__Danaco__ProgramsRun");
  const outcome = await tool!.run(
    { command: 'tr a-z A-Z < "$INPUT_DIR/tekst.txt" > wynik.txt && cat "$INPUT_DIR/katalog/pod/b.txt" > b-kopia.txt', files: [input, nested], results_dir: results },
    toolContext({ behavior: "allow" }, { cwd: workspace }),
  );
  expect(outcome.isError).toBe(false);
  expect(readFileSync(join(results, "wynik.txt"), "utf8")).toBe("ALFA BETA\n");
  expect(readFileSync(join(results, "b-kopia.txt"), "utf8")).toBe("gamma\n");
  expect(outcome.text).toContain(`w ${results}`);
  expect(outcome.text).not.toContain("danaco-service-");
  expect((outcome.data as { resultsDir: string }).resultsDir).toBe(results);
  expect(service.openTransfers()).toBe(0);
});

test("a program run without input files returns its result file to the default results directory", async () => {
  const { registry } = await connect(service.url, KEY);
  const outcome = await registry.get("mcp__Danaco__ProgramsRun")!.run({ command: "echo gotowe > raport.txt" }, toolContext({ behavior: "allow" }, { cwd: workspace }));
  expect(outcome.isError).toBe(false);
  const match = /Pliki wynikowe pobrano na tę maszynę: 1 plików, [^ ]+ B w (.+)\./.exec(outcome.text ?? "");
  expect(match).not.toBeNull();
  expect(readFileSync(join(match![1]!, "raport.txt"), "utf8")).toBe("gotowe\n");
  expect(match![1]!.startsWith(join(workspace, "program-results"))).toBe(true);
});

test("a missing input file is reported without contacting the server", async () => {
  const { registry } = await connect(service.url, KEY);
  const before = service.calls.length;
  const outcome = await registry.get("mcp__Danaco__ProgramsRun")!.run({ command: "true", files: [join(workspace, "nie-ma.txt")] }, toolContext({ behavior: "allow" }, { cwd: workspace }));
  expect(outcome.isError).toBe(true);
  expect(outcome.text).toContain("Nie ma plików wejściowych");
  expect(service.calls.length).toBe(before);
});

test("a wrong credential is refused with a message pointing to the login command", async () => {
  const { registry, connectors } = await connect(service.url, "zly-klucz");
  expect(connectors.tools).toEqual([]);
  expect(registry.get("mcp__Danaco__ProgramsRun")).toBeUndefined();
  expect(connectors.servers[0]?.status).toBe("failed");
  expect(connectors.failures["Danaco"]).toContain("odrzucił poświadczenie użytkownika");
  expect(connectors.failures["Danaco"]).toContain("danaco-code login");
});

test("a missing credential yields a clear message with the login command and does not block the session", async () => {
  const { connectors } = await connect(service.url, null);
  expect(connectors.tools).toEqual([]);
  expect(connectors.notices[0]).toContain("danaco-code access-key set");
  expect(connectors.servers[0]).toMatchObject({ name: "Danaco", status: "failed" });
});

test("an empty access point is reported as a missing parameter and does not block the session", async () => {
  const registry = new ToolRegistry();
  const connectors = await connectPrograms(registry, { DANACO_CODE_CLI_CODE_API_URL: "" }, { danaco: { credential: async () => credentialFromKey(KEY, "access-key-env") } });
  expect(connectors.notices).toEqual(["brak adresu interfejsu danaco-code (do dokończenia)"]);
  expect(connectors.servers).toEqual([]);
  expect(connectors.tools).toEqual([]);
});

test("a credential renewed after a 401 response is used for the retried request", async () => {
  let current = "przeterminowany";
  const credential = {
    getToken: async () => current,
    invalidate: () => {
      current = KEY;
    },
  };
  const registry = new ToolRegistry();
  const connectors = await connectPrograms(registry, { DANACO_CODE_CLI_CODE_API_URL: service.url }, { danaco: { credential: async () => credential } });
  opened.push(connectors);
  expect(connectors.servers[0]?.status).toBe("connected");
  expect(connectors.tools).toContain("mcp__Danaco__ProgramsRun");
});

test("an invalid API address is reported as a configuration problem", async () => {
  const { connectors } = await connect("ftp://adres", KEY);
  expect(connectors.servers[0]?.detail).toContain("http albo https");
});

test("a server without the file transfer point refuses runs with input files and marks the server side as pending", async () => {
  const { registry } = await connect(bare.url, KEY);
  const input = join(workspace, "dane.txt");
  writeFileSync(input, "x");
  const before = bare.calls.filter((call) => call === "call:ProgramsRun").length;
  const refused = await registry.get("mcp__Danaco__ProgramsRun")!.run({ command: "true", files: [input] }, toolContext({ behavior: "allow" }, { cwd: workspace }));
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("do dokończenia po stronie serwera");
  expect(bare.calls.filter((call) => call === "call:ProgramsRun").length).toBe(before);
  const plain = await registry.get("mcp__Danaco__ProgramsRun")!.run({ command: "echo ok", results_dir: join(workspace, "lokalny") }, toolContext({ behavior: "allow" }, { cwd: workspace }));
  expect(plain.isError).toBe(false);
  expect(plain.text).toContain("Pliki wynikowe pozostały na serwerze");
});

test("the deny list of servers removes the built-in Danaco server", async () => {
  const { connectors } = await connect(service.url, KEY, { DANACO_CODE_CLI_PROGRAMS_DENIED_SERVERS: "Danaco" });
  expect(connectors.servers).toEqual([]);
  expect(connectors.notices).toEqual([]);
});

test("a server entry named Danaco from the configuration takes precedence over the built-in server", async () => {
  const registry = new ToolRegistry();
  const connectors = await connectPrograms(registry, { DANACO_CODE_CLI_CODE_API_URL: service.url }, { pluginServers: { Danaco: { type: "http", url: `${service.url}/v1/code/mcp`, headers: { Authorization: `Bearer ${KEY}` } } }, danaco: { credential: async () => null } });
  opened.push(connectors);
  expect(connectors.servers.map((server) => server.name)).toEqual(["Danaco"]);
  expect(connectors.notices).toEqual([]);
});

test("a result path leaving the results directory is rejected", () => {
  const base = join(workspace, "wyniki-bezpieczne");
  expect(safeDestination(base, "../poza.txt")).toBeUndefined();
  expect(safeDestination(base, "a/../../poza.txt")).toBeUndefined();
  expect(safeDestination(base, "/etc/passwd")).toBeUndefined();
  expect(safeDestination(base, "a\\b.txt")).toBeUndefined();
  expect(safeDestination(base, "pod/plik.txt")).toBe(join(base, "pod", "plik.txt"));
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
