// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/bindings/connections.test.ts
// Responsibility:   Testy połączeń przez rejestr Code CLI na zaślepkach: agent w tle, katalog programów, maszyny i lista zadań sesji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkStreamOptions, parseCliArguments } from "@danaco-code-cli/engine/service/cli-args.ts";
import { readAgentsSettings } from "@danaco-code-cli/engine/tools/native/agents/settings.ts";
import { openTestSession } from "./support.ts";
import type { TestSession } from "./support.ts";

/** Zaślepka procesu agenta: jedna tura w formacie stream-json z danymi środowiska w wyniku. */
const AGENT_STUB = `await Bun.stdin.text();
const emit = (event) => process.stdout.write(JSON.stringify(event) + "\\n");
emit({ type: "system", subtype: "init", session_id: "stub-session" });
emit({ type: "assistant", message: { content: [{ type: "text", text: "pracuję" }] } });
const seen = "sesja=" + process.env.DANACO_SESSION + " numer=" + process.env.DANACO_SUBAGENT_NUMBER + " zakres=" + process.env.DANACO_WRITE_SCOPE;
emit({ type: "result", subtype: "success", is_error: false, num_turns: 1, total_cost_usd: 0.02, result: "PODSUMOWANIE: " + seen });
`;


const TASK = "Sprawdź katalog projektu i opisz jego zawartość w raporcie.";

let session: TestSession;
let broker: { stop(): void } | undefined;
let headers: Record<string, unknown>[] = [];

/** Zaślepka brokera maszyn Danaco na gnieździe uniksowym: zapisuje nagłówek żądania i odpowiada ramką `koniec`. */
function startBroker(path: string): { stop(): void } {
  return Bun.listen({
    unix: path,
    socket: {
      data(socket, chunk) {
        const line = Buffer.from(chunk).toString("utf8").split("\n")[0] ?? "";
        const header = JSON.parse(line) as Record<string, unknown>;
        headers.push(header);
        socket.end(JSON.stringify({ typ: "koniec", ok: true, wynik: { strefa: header["strefa"], gniazda: 2, broker: "stub" } }) + "\n");
      },
    },
  });
}

function script(path: string, body: string): void {
  writeFileSync(path, "#!" + process.execPath + "\n" + body, { mode: 0o700 });
  chmodSync(path, 0o700);
}

function makeCatalog(dir: string): string {
  const catalog = join(dir, "catalog");
  mkdirSync(join(catalog, "registry"), { recursive: true });
  mkdirSync(join(catalog, "skills", "ffx"), { recursive: true });
  const program = {
    command: "ffx",
    path: "/opt/bin/ffx",
    purpose: "Kodowanie wideo AV1.",
    short_description: "Kodowanie wideo.",
    when_to_use: ["kodowanie av1"],
    invocation: "ffx --help",
    skill: "ffx",
    detailed_description: "Do czego: kodowanie wideo.\nWywołanie (przykład): ffx -i a b\nPułapki:\n- brak.",
  };
  writeFileSync(join(catalog, "registry", "video.json"), JSON.stringify({ category: "video", tools: [program] }));
  writeFileSync(join(catalog, "categories.json"), JSON.stringify({ video: "Kodowanie wideo." }));
  writeFileSync(join(catalog, "skills", "ffx", "SKILL.md"), '---\nname: ffx\ndescription: "Kodowanie wideo AV1."\n---\n\n# ffx\n\n## Kodowanie\n\nUżyj crf.\n');
  return catalog;
}

beforeEach(() => {
  session = openTestSession((dir) => {
    const bin = join(dir, "bin");
    mkdirSync(bin, { recursive: true });
    script(join(bin, "agent-stub.ts"), AGENT_STUB);
    const socket = join(dir, "broker.sock");
    headers = [];
    broker = startBroker(socket);
    return {
      DANACO_CODE_CLI_VM_CLOUD_LINUX_ENDPOINT: "unix://" + socket,
      PATH: bin + ":" + (process.env["PATH"] ?? "/usr/bin:/bin"),
      DANACO_CODE_CLI_TOOLS_AGENTS_CLI_COMMAND: join(bin, "agent-stub.ts"),
      DANACO_CODE_CLI_TOOLS_AGENTS_BASE_DIR_TEMPLATE: join(dir, "state", "{user}"),
      DANACO_CATALOG: makeCatalog(dir),
      DANACO_PROGRAMS_MODE: "local",
    };
  });
});

afterEach(async () => {
  await session.close();
  broker?.stop();
});

test("AgentStart returns at once and the end of the agent turn arrives as a delivery event; the agent process shares the session directory", async () => {
  const receipt = await session.call("AgentStart", { task: TASK, description: "przegląd katalogu", write_scope: [session.dir] });
  expect(receipt.text).toBe("work-1");
  const finished = await session.seen((delivered) => delivered.event.type === "result" && delivered.event.id === "work-1");
  expect(finished.text).toContain("#1 finished");
  expect(finished.text).toContain("sesja=" + session.dir + " numer=1 zakres=" + JSON.stringify([session.dir]));
  expect(readFileSync(join(session.dir, "native", "agents", "agent-1", "result.txt"), "utf8")).toContain("PODSUMOWANIE");
  const status = await session.run("Status", { sections: ["agents", "budget"] });
  expect(status.text).toContain("agents: working 0, done 1");
  expect(status.text).toContain("budget: 0.02");
  const cost = await session.run("SessionCost", {});
  expect(cost.text).toContain("agent-1 $0.0200");
});

test("the command line built for an agent process is accepted by the Code CLI argument parser", () => {
  const settings = readAgentsSettings({});
  const argv = [...settings.cliArgs, "--session-id", "ccf40b84-5554-4fd6-9ac8-7d81dd8026b8", settings.modelFlag, "model-a", settings.turnsFlag, "5", settings.effortFlag, "high", settings.budgetFlag, "1.00"];
  const options = parseCliArguments(argv);
  expect(options).toMatchObject({ print: true, outputFormat: "stream-json", verbose: true, sessionId: "ccf40b84-5554-4fd6-9ac8-7d81dd8026b8", model: "model-a", maxTurns: "5" });
  expect(checkStreamOptions(options).ok).toBe(true);
  expect(parseCliArguments([...settings.cliArgs, "--resume", "stub-session"]).resume).toBe("stub-session");
});

test("the programs catalog serves the search, the card and a background run with files in the results directory", async () => {
  const found = await session.run("SearchPrograms", { query: "kodowanie av1" });
  expect(found.text).toContain("ffx [video][karta]");
  const card = await session.run("ProgramsDescribe", { name: "ffx" });
  expect(card.text).toContain("Wywołanie (przykład): ffx -i a b");
  expect(card.text).toContain("--- SKILL ffx ---");
  expect(existsSync(join(session.dir, "native", "programs", "cards.json"))).toBe(true);
  const receipt = await session.call("ProgramsRun", { command: 'echo gotowe > "$OUTPUT_DIR/out.txt"' });
  expect(receipt.text).toMatch(/^work-\d+$/);
  const run = await session.seen((delivered) => delivered.event.type === "result" && delivered.event.id === receipt.text);
  expect(run.text).toContain("EXIT 0");
  expect(run.text).toContain("out.txt 7 B");
});

test("a machine tool in the cloud form reaches the Danaco machine endpoint and delivers its result", async () => {
  const status = await session.run("VmLinuxStatus", { form: "cloud" });
  expect(headers[0]).toMatchObject({ strefa: "linux", op: "stan" });
  expect(status.text).toContain("gniazda: wolne 2/2");
});

test("the session has one task list: the native store with its board, shown by Status", async () => {
  expect(session.registry.get("TaskStop")).toBeUndefined();
  const created = await session.run("TaskCreate", { subject: "Zadanie próbne", description: "Opis zadania próbnego" });
  expect(created.text).toContain("#1 pending");
  expect(readFileSync(join(session.dir, "native", "tasks", "tasks.md"), "utf8")).toContain("Zadanie próbne");
  expect(existsSync(join(session.dir, "tasks"))).toBe(false);
  const status = await session.run("Status", { sections: ["tasks"] });
  expect(status.text).toContain("tasks: open 1, ready 1");
});

test("Report and SessionAudit read the task list and the audit journal of the session", async () => {
  await session.run("TaskCreate", { subject: "Zadanie próbne", description: "Opis zadania próbnego" });
  const audit = await session.run("SessionAudit", {});
  expect(audit.text).toContain("OK łańcuch skrótów spójny");
  const report = await session.run("Report", {});
  expect(report.text).toContain("Do podjęcia 1: Zadanie próbne");
  expect(report.text).toContain("TaskCreate ×1");
  expect(existsSync(join(session.dir, "native", "session", "report", "report.md"))).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
