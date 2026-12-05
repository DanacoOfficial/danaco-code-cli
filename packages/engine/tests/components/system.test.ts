// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/components/system.test.ts
// Responsibility:   Testy obsługi programów systemowych i startu: plan instalacji z wykrytych braków, wykonanie planu przy uprawnieniach administratora, dokładne polecenie bez uprawnień, katalog narzędzi w zmiennej PATH oraz wymuszanie komponentów przy starcie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { ComponentInstallError } from "@danaco-code-cli/engine/components/install.ts";
import { enforceComponents, reportSystemPrograms } from "@danaco-code-cli/engine/components/startup.ts";
import { applySystemPlan, planSystemPrograms, prependToolsPath } from "@danaco-code-cli/engine/components/system.ts";

const APT_ONLY = (binary: string): string | null => (binary === "apt-get" ? "/usr/bin/apt-get" : null);
const NOTHING = (): string | null => null;

describe("plan instalacji programów systemowych", () => {
  test("wylicza pakiety dla klienta ssh, git, gpg i rsync według menedżera pakietów systemu", () => {
    const plan = planSystemPrograms({ which: APT_ONLY, platform: "linux", arch: "x64" });
    expect(plan.packageManager).toBe("apt-get");
    expect(plan.systemPackages).toHaveLength(1);
    const group = plan.systemPackages[0];
    expect(group?.manager).toBe("apt-get");
    expect(group?.packages).toEqual(expect.arrayContaining(["openssh-client", "git", "gnupg", "rsync"]));
    expect(group?.command).toStartWith("apt-get install -y ");
    expect(group?.packages).not.toContain("p7zip-full");
  });

  test("nie planuje niczego, gdy programy są dostępne", () => {
    const plan = planSystemPrograms({ which: (binary) => `/usr/bin/${binary}`, platform: "linux", arch: "x64" });
    expect(plan.steps.filter((step) => step.need !== "optional")).toEqual([]);
    expect(plan.systemPackages).toEqual([]);
  });

  test("bez menedżera pakietów wskazuje kroki ręczne", () => {
    const plan = planSystemPrograms({ which: NOTHING, platform: "win32", arch: "x64" });
    expect(plan.systemPackages).toEqual([]);
    expect(plan.manual).toEqual(expect.arrayContaining(["git", "rsync"]));
  });
});

describe("wykonanie planu", () => {
  test("z uprawnieniami administratora uruchamia menedżer pakietów", async () => {
    const commands: string[][] = [];
    const plan = planSystemPrograms({ which: APT_ONLY, platform: "linux", arch: "x64" });
    const outcome = await applySystemPlan(plan, { isPrivileged: () => true, run: async (argv) => (commands.push([...argv]), 0) });
    expect(commands).toHaveLength(1);
    expect(commands[0]?.slice(0, 3)).toEqual(["apt-get", "install", "-y"]);
    expect(outcome.installed).toEqual(expect.arrayContaining(["git", "rsync"]));
    expect(outcome.pending).toEqual([]);
  });

  test("bez uprawnień podaje dokładne polecenie z sudo i niczego nie uruchamia", async () => {
    let started = false;
    const plan = planSystemPrograms({ which: APT_ONLY, platform: "linux", arch: "x64" });
    const outcome = await applySystemPlan(plan, { isPrivileged: () => false, run: async () => ((started = true), 0) });
    expect(started).toBe(false);
    expect(outcome.pending[0]?.command).toStartWith("sudo apt-get install -y ");
    expect(outcome.installed).toEqual([]);
  });

  test("po niepowodzeniu menedżera pakietów zwraca polecenie do wykonania ręcznego", async () => {
    const plan = planSystemPrograms({ which: APT_ONLY, platform: "linux", arch: "x64" });
    const outcome = await applySystemPlan(plan, { isPrivileged: () => true, run: async () => 100 });
    expect(outcome.installed).toEqual([]);
    expect(outcome.pending[0]?.command).toStartWith("apt-get install -y ");
  });

  test("raport wypisuje polecenia i kroki ręczne", async () => {
    const lines: string[] = [];
    await reportSystemPrograms({ which: APT_ONLY, platform: "linux", arch: "x64", isPrivileged: () => false }, (line) => void lines.push(line));
    expect(lines.some((line) => line.includes("polecenie instalacji: sudo apt-get install -y"))).toBe(true);
    const manual: string[] = [];
    await reportSystemPrograms({ which: NOTHING, platform: "win32", arch: "x64", isPrivileged: () => false }, (line) => void manual.push(line));
    expect(manual.some((line) => line.includes("ręcznie"))).toBe(true);
  });
});

describe("katalog narzędzi i start", () => {
  test("katalog narzędzi trafia na początek zmiennej PATH tylko raz", () => {
    const env: Record<string, string | undefined> = { PATH: ["/usr/bin", "/bin"].join(delimiter) };
    const tools = prependToolsPath("/komponenty", env);
    expect(tools).toBe(join("/komponenty", "bin"));
    expect(env["PATH"]?.split(delimiter)[0]).toBe(tools);
    prependToolsPath("/komponenty", env);
    expect(env["PATH"]?.split(delimiter).filter((item) => item === tools)).toHaveLength(1);
  });

  test("system bez zestawu komponentów kończy wymuszanie błędem", async () => {
    const directory = mkdtempSync(join(tmpdir(), "danaco-start-"));
    try {
      await expect(enforceComponents({}, { directory, platform: "freebsd", arch: "x64" })).rejects.toThrow(ComponentInstallError);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
