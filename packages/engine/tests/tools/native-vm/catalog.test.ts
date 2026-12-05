// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native-vm/catalog.test.ts
// Responsibility:   Testy katalogu wzorców pul maszyn: neutralne położenie względem programu i katalogu danych użytkownika, wybór transportu synchronizacji według dostępności oraz synchronizacja przez https bez SSH. Testy nie korzystają z sieci ani z procesów synchronizacji: pobieranie adresów i uruchamianie procesów są mockami.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolContext } from "@danaco-code-cli/engine/tools/native/core/contract.ts";
import { catalogDir, isLocal, syncCatalog } from "@danaco-code-cli/engine/tools/native/vm/catalog.ts";
import type { Fetcher } from "@danaco-code-cli/engine/tools/native/vm/catalog.ts";
import { catalogCandidates, localCatalogDir, syncTransports } from "@danaco-code-cli/engine/tools/native/vm/catalog-location.ts";
import { readVmSettings } from "@danaco-code-cli/engine/tools/native/vm/settings.ts";

const roots: string[] = [];
const neutral = { catalog: { CATALOG_DIR: "", CATALOG_HOST: "", CATALOG_SYNC_PROGRAM: "rsync" } } as const;
const VMS = JSON.stringify({ vms: { linux: { skill: "maszyna-linux" }, zle: { skill: "../ucieczka" } }, common_skill: "wspolny" });

function root(): string {
  const path = mkdtempSync(join(tmpdir(), "danaco-katalog-"));
  roots.push(path);
  return path;
}

afterEach(() => {
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true });
});

function context(env: Record<string, string>, behavior: "allow" | "deny", calls: { permissions: string[]; spawned: string[][] }, exitCode = 0): ToolContext {
  return {
    env,
    clock: { now: () => Date.now() },
    signal: new AbortController().signal,
    call: { id: "t", tool: "VmCatalog", command: null, role: null },
    permission: async (request: { target?: string }) => {
      calls.permissions.push(request.target ?? "");
      return { behavior };
    },
    spawn: async (request: { argv: string[] }) => {
      calls.spawned.push(request.argv);
      return { exitCode };
    },
  } as unknown as ToolContext;
}

function fetcher(urls: string[], answers: Record<string, string | undefined>): Fetcher {
  return async (url) => {
    urls.push(url);
    const text = answers[url];
    return { ok: text !== undefined, status: text === undefined ? 404 : 200, text: async () => text ?? "" };
  };
}

test("katalog wzorców jest szukany obok programu i w katalogu danych użytkownika bez stałej serwerowej", () => {
  const base = root();
  const env = { XDG_DATA_HOME: join(base, "dane"), HOME: join(base, "dom") };
  const executable = join(base, "bin", "danaco-code");
  expect(catalogCandidates(neutral, env, executable)).toEqual([join(base, "bin", "catalog"), join(base, "dane", "danaco-code", "catalog")]);
  expect(catalogCandidates(neutral, { HOME: join(base, "dom") }, executable)[1]).toBe(join(base, "dom", ".local", "share", "danaco-code", "catalog"));
  expect(localCatalogDir(neutral, env, executable)).toBeUndefined();
  mkdirSync(join(base, "dane", "danaco-code", "catalog"), { recursive: true });
  writeFileSync(join(base, "dane", "danaco-code", "catalog", "vms.json"), VMS);
  expect(localCatalogDir(neutral, env, executable)).toBe(join(base, "dane", "danaco-code", "catalog"));
  mkdirSync(join(base, "bin", "catalog"), { recursive: true });
  writeFileSync(join(base, "bin", "catalog", "vms.json"), VMS);
  expect(localCatalogDir(neutral, env, executable)).toBe(join(base, "bin", "catalog"));
  expect(catalogCandidates({ catalog: { ...neutral.catalog, CATALOG_DIR: "/wskazany" } }, env, executable)[0]).toBe("/wskazany");
});

test("katalog obok programu jest czytany wprost, a brak katalogu daje kopię w pamięci podręcznej", () => {
  const base = root();
  const executable = join(base, "bin", "danaco-code");
  const env = { XDG_DATA_HOME: join(base, "dane"), HOME: base, DANACO_CODE_CLI_VM_LOCAL_CATALOG_DIR: join(base, "brak"), DANACO_CODE_CLI_VM_LOCAL_CATALOG_CACHE_DIR: join(base, "kopia") };
  const settings = readVmSettings(env);
  expect(isLocal(settings, env, executable)).toBe(false);
  expect(catalogDir(settings, env, executable)).toBe(join(base, "kopia"));
  mkdirSync(join(base, "bin", "catalog"), { recursive: true });
  writeFileSync(join(base, "bin", "catalog", "vms.json"), VMS);
  expect(isLocal(settings, env, executable)).toBe(true);
  expect(catalogDir(settings, env, executable)).toBe(join(base, "bin", "catalog"));
});

test("transporty synchronizacji wynikają z dostępności: https przy adresie, rsync przy hoście, katalogu i programie", () => {
  const base = root();
  const program = join(base, "rsync");
  writeFileSync(program, "#!/bin/sh\n");
  chmodSync(program, 0o755);
  const env = { PATH: base, DANACO_CODE_CLI_VM_LOCAL_CATALOG_DIR: "/zrodlo", DANACO_CODE_CLI_VM_LOCAL_CATALOG_HOST: "host" };
  expect(syncTransports(readVmSettings(env), env)).toEqual(["rsync"]);
  expect(syncTransports(readVmSettings({ ...env, DANACO_CODE_CLI_VM_LOCAL_CATALOG_URL: "https://k.example/" }), { ...env, DANACO_CODE_CLI_VM_LOCAL_CATALOG_URL: "https://k.example/" })).toEqual(["https", "rsync"]);
  const none = { PATH: "", DANACO_CODE_CLI_VM_LOCAL_CATALOG_HOST: "host" };
  expect(syncTransports(readVmSettings(none), none)).toEqual([]);
  const onlyUrl = { PATH: "", DANACO_CODE_CLI_VM_LOCAL_CATALOG_URL: "https://k.example/" };
  expect(syncTransports(readVmSettings(onlyUrl), onlyUrl)).toEqual(["https"]);
});

test("synchronizacja przez https pobiera wykaz i skille bez SSH oraz pomija niedopuszczalne nazwy skilli", async () => {
  const base = root();
  const env = { PATH: "", HOME: base, XDG_DATA_HOME: join(base, "dane"), DANACO_CODE_CLI_VM_LOCAL_CATALOG_DIR: join(base, "brak"), DANACO_CODE_CLI_VM_LOCAL_CATALOG_CACHE_DIR: join(base, "kopia"), DANACO_CODE_CLI_VM_LOCAL_CATALOG_URL: "https://katalog.example/wzorce" };
  const calls = { permissions: [] as string[], spawned: [] as string[][] };
  const urls: string[] = [];
  const answers = {
    "https://katalog.example/wzorce/vms.json": VMS,
    "https://katalog.example/wzorce/skills/wspolny/SKILL.md": "# wspólny",
    "https://katalog.example/wzorce/skills/maszyna-linux/SKILL.md": "# linux",
  };
  await syncCatalog(context(env, "allow", calls), readVmSettings(env), fetcher(urls, answers));
  expect(calls.spawned).toEqual([]);
  expect(calls.permissions).toEqual(["https://katalog.example/wzorce"]);
  expect(urls).toEqual(Object.keys(answers));
  expect(readFileSync(join(base, "kopia", "vms.json"), "utf8")).toBe(VMS);
  expect(readFileSync(join(base, "kopia", "skills", "maszyna-linux", "SKILL.md"), "utf8")).toBe("# linux");
  expect(readFileSync(join(base, "kopia", "skills", "wspolny", "SKILL.md"), "utf8")).toBe("# wspólny");
  expect(existsSync(join(base, "kopia", ".synced-vm"))).toBe(true);
  expect(existsSync(join(base, "ucieczka"))).toBe(false);
});

test("odmowa zgody wstrzymuje obie formy synchronizacji, a adres bez https jest odrzucany", async () => {
  const base = root();
  const common = { PATH: "", HOME: base, DANACO_CODE_CLI_VM_LOCAL_CATALOG_DIR: join(base, "brak"), DANACO_CODE_CLI_VM_LOCAL_CATALOG_CACHE_DIR: join(base, "kopia") };
  const denied = { permissions: [] as string[], spawned: [] as string[][] };
  const urls: string[] = [];
  const env = { ...common, DANACO_CODE_CLI_VM_LOCAL_CATALOG_URL: "https://katalog.example/" };
  await syncCatalog(context(env, "deny", denied), readVmSettings(env), fetcher(urls, { "https://katalog.example/vms.json": VMS }));
  expect(urls).toEqual([]);
  expect(existsSync(join(base, "kopia", "vms.json"))).toBe(false);
  const insecure = { ...common, DANACO_CODE_CLI_VM_LOCAL_CATALOG_URL: "http://katalog.example/" };
  await syncCatalog(context(insecure, "allow", denied), readVmSettings(insecure), fetcher(urls, { "http://katalog.example/vms.json": VMS }));
  expect(urls).toEqual([]);
  expect(existsSync(join(base, "kopia", ".synced-vm"))).toBe(false);
});

test("niepowodzenie https przechodzi na rsync, a oba transporty wymagają zgody", async () => {
  const base = root();
  const program = join(base, "rsync");
  writeFileSync(program, "#!/bin/sh\n");
  chmodSync(program, 0o755);
  const env = { PATH: base, HOME: base, DANACO_CODE_CLI_VM_LOCAL_CATALOG_DIR: "/zrodlo/katalog", DANACO_CODE_CLI_VM_LOCAL_CATALOG_HOST: "host-zrodla", DANACO_CODE_CLI_VM_LOCAL_CATALOG_CACHE_DIR: join(base, "kopia"), DANACO_CODE_CLI_VM_LOCAL_CATALOG_URL: "https://katalog.example/" };
  const calls = { permissions: [] as string[], spawned: [] as string[][] };
  const urls: string[] = [];
  await syncCatalog(context(env, "allow", calls), readVmSettings(env), fetcher(urls, {}));
  expect(urls).toEqual(["https://katalog.example/vms.json"]);
  expect(calls.permissions).toEqual(["https://katalog.example/", "host-zrodla:/zrodlo/katalog/"]);
  expect(calls.spawned[0]?.[0]).toBe("rsync");
  expect(calls.spawned[0]?.at(-2)).toBe("host-zrodla:/zrodlo/katalog/");
  expect(existsSync(join(base, "kopia", ".synced-vm"))).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
