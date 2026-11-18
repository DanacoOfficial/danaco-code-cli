// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzia PowerShell: rejestracja zależna od programu pwsh, wybór programu i wykonanie
// polecenia w osobnym procesie.

import { afterAll, expect, test } from "bun:test";
import { createShellTools, powershellBinary, readShellSettings } from "../../../src/tools/shell/index.ts";
import { closeRuntimes } from "../../../src/tools/shell/state.ts";
import { makeHarness } from "./helpers.ts";

/** Zestaw testowy z osobnym katalogiem i sesją. */
const harness = makeHarness("pwsh");
/** Czy na hoście jest program pwsh. */
const available = powershellBinary(harness.settings, harness.env) !== "";

afterAll(async () => {
  await closeRuntimes();
});

test("PowerShell is registered only when pwsh exists and the binary comes from the variable, PATH or the fallback", () => {
  const names = createShellTools({ DANACO_TOOLS_SHELL_POWERSHELL_FALLBACK: "/nonexistent/pwsh", PATH: "/nonexistent" }).map((tool) => tool.name);
  expect(names).toEqual(["Bash", "Jobs", "Monitor"]);
  expect(powershellBinary(readShellSettings({ DANACO_TOOLS_SHELL_POWERSHELL_PATH: "/opt/pwsh" }), {})).toBe("/opt/pwsh");
  expect(powershellBinary(readShellSettings({ DANACO_TOOLS_SHELL_POWERSHELL_FALLBACK: "/nonexistent/pwsh" }), { PATH: "/nonexistent" })).toBe("");
  expect(harness.tools.map((tool) => tool.name).includes("PowerShell")).toBe(available);
});

test.if(available)("PowerShell runs each call in a separate pwsh process without state, reports the exit code and hands long commands to the background", async () => {
  const result = await harness.call("PowerShell", { command: "$x = 1; Write-Output ('value ' + $x)" });
  expect(result.text).toBe("value 1");
  const stateless = await harness.call("PowerShell", { command: "Write-Output ('again ' + $x)" });
  expect(stateless.text.trim()).toBe("again");
  const failed = await harness.call("PowerShell", { command: "Write-Output err; exit 3" });
  expect(failed.isError).toBe(true);
  expect(failed.text).toMatch(/^EXIT 3 /);
  const handed = await harness.call("PowerShell", { command: "Start-Sleep -Seconds 3; Write-Output late", background: true });
  expect(handed.text).toMatch(/^JOB job-\d+$/);
  const jobId = (handed.data as Record<string, unknown>)["jobId"] as string;
  const list = await harness.call("Jobs", { action: "list" });
  expect(list.text).toContain(jobId + " - ");
  expect(list.text).toContain("pwsh");
  const denied = await harness.callError("PowerShell", { command: "Start-Sleep -Seconds 1" });
  expect(denied.code).toBe("denied");
  const long = await harness.call("PowerShell", { command: "Write-Output early; [System.Threading.Thread]::Sleep(8000); Write-Output late", label: "slow" });
  expect(long.text).toMatch(/^BG job-\d+ after 3s\n/);
  expect(long.text).toContain("--- output so far ---\nearly");
  await harness.call("Jobs", { action: "stop", job_id: (long.data as Record<string, unknown>)["jobId"] as string, signal: "KILL", grace_s: 1 });
  await harness.call("Jobs", { action: "stop", job_id: jobId, signal: "KILL", grace_s: 1 });
}, 30000);
