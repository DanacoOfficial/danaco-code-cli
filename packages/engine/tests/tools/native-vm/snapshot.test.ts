// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native-vm/snapshot.test.ts
// Responsibility:   Testy migawek maszyn puli lokalnej: tworzenie, lista, przywrócenie i usunięcie dla backendu dysku qcow2 (qemu-img) oraz backendu kontenera (commit obrazu). Testy nie uruchamiają maszyn ani środowiska kontenerów: środowisko kontenerów i program qemu-img są mockami zapisującymi wywołania.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import type { SpawnOutcome } from "@danaco-code-cli/engine/tools/native/core/contract.ts";
import { runOperation } from "@danaco-code-cli/engine/tools/native/vm/cloud/operations.ts";
import type { CloudLink } from "@danaco-code-cli/engine/tools/native/vm/cloud/link.ts";
import type { VmRequest } from "@danaco-code-cli/engine/tools/native/vm/requests.ts";
import { parseContainerList, parseQcow2List, snapshotFields, snapshotOperation, snapshotRepository } from "@danaco-code-cli/engine/tools/native/vm/local/snapshot.ts";
import type { ContainerBackend, Qcow2Backend } from "@danaco-code-cli/engine/tools/native/vm/local/snapshot.ts";
import { readLocalSettings } from "@danaco-code-cli/engine/tools/native/vm/local/settings.ts";
import type { LocalContext } from "@danaco-code-cli/engine/tools/native/vm/local/stack.ts";

function outcome(partial: Partial<SpawnOutcome> = {}): SpawnOutcome {
  return { pid: 1, exitCode: 0, signal: null, timedOut: false, stopped: false, stdout: "", stderr: "", stdoutPath: "", stderrPath: "", stdoutChars: 0, stderrChars: 0, durationMs: 1, ...partial };
}

const QCOW2_LIST = [
  "Snapshot list:",
  "ID        TAG               VM SIZE                DATE     VM CLOCK     ICOUNT",
  "1         przed-zmiana          0 B 2026-11-20 21:00:00 00:00:00.000          0",
  "2         po.instalacji         0 B 2026-11-20 21:05:30 00:00:00.000          0",
  "",
].join("\n");

interface Harness {
  local: LocalContext;
  runtime: string[][];
  events: string[];
}

/** Składa kontekst z mockiem środowiska kontenerów; odpowiedzi na `images` wynikają z przekazanego wyjścia. */
function harness(imagesOutput = ""): Harness {
  const runtime: string[][] = [];
  const events: string[] = [];
  const local = {
    call: { context: { env: {} }, settings: { numbers: {} } },
    runtime: {
      kind: "docker",
      program: "docker",
      run: async (args: readonly string[]) => {
        runtime.push([...args]);
        events.push("runtime:" + args[0]);
        return outcome({ stdout: args[0] === "images" ? imagesOutput : "" });
      },
    },
    settings: readLocalSettings({}),
  } as unknown as LocalContext;
  return { local, runtime, events };
}

function qcow2Backend(h: Harness, list: () => string, failOn?: string): { backend: Qcow2Backend; calls: string[][] } {
  const calls: string[][] = [];
  const backend: Qcow2Backend = {
    strategy: "qcow2",
    container: "maszyna-1",
    disk: "/sesja/dysk.qcow2",
    img: async (args) => {
      calls.push([...args]);
      h.events.push("img:" + args[1]);
      if (args[1] === failOn) return outcome({ exitCode: 1, stderr: "blad dysku" });
      return outcome({ stdout: args.includes("-l") ? list() : "" });
    },
    ready: async () => void h.events.push("ready"),
  };
  return { backend, calls };
}

test("wyjście qemu-img i środowiska kontenerów jest wyprowadzane do listy migawek", () => {
  expect(parseQcow2List(QCOW2_LIST)).toEqual([
    { name: "przed-zmiana", size: "0 B", created: "2026-11-20 21:00:00" },
    { name: "po.instalacji", size: "0 B", created: "2026-11-20 21:05:30" },
  ]);
  expect(parseQcow2List("")).toEqual([]);
  expect(parseContainerList("a|2026-11-20 21:00:00 +0000 UTC|1.2GB\n<none>|x|y\n\nb|t|2MB\n")).toEqual([
    { name: "a", created: "2026-11-20 21:00:00 +0000 UTC", size: "1.2GB" },
    { name: "b", created: "t", size: "2MB" },
  ]);
});

test("qcow2: lista nie zatrzymuje maszyny i czyta obraz ze współdzieleniem", async () => {
  const h = harness();
  const { backend, calls } = qcow2Backend(h, () => QCOW2_LIST);
  const result = await snapshotOperation(h.local, backend, "list", "");
  expect(result.snapshots.map((item) => item.name)).toEqual(["przed-zmiana", "po.instalacji"]);
  expect(result.restarted).toBe(false);
  expect(h.runtime).toEqual([]);
  expect(calls).toEqual([["snapshot", "-U", "-l", "/sesja/dysk.qcow2"]]);
});

test("qcow2: utworzenie zatrzymuje maszynę, tworzy migawkę i uruchamia maszynę ponownie", async () => {
  const h = harness();
  let created = false;
  const { backend, calls } = qcow2Backend(h, () => (created ? QCOW2_LIST + "3  nowa 0 B 2026-11-20 22:00:00 00:00:00.000 0\n" : QCOW2_LIST));
  const original = backend.img;
  backend.img = async (args) => {
    if (args[1] === "-c") created = true;
    return original(args);
  };
  const result = await snapshotOperation(h.local, backend, "create", "nowa");
  expect(result.restarted).toBe(true);
  expect(result.snapshots.map((item) => item.name)).toContain("nowa");
  expect(h.runtime.map((args) => args[0])).toEqual(["stop", "start"]);
  expect(h.runtime[0]).toEqual(["stop", "-t", "120", "maszyna-1"]);
  expect(h.runtime[1]).toEqual(["start", "maszyna-1"]);
  expect(calls.some((args) => args.join(" ") === "snapshot -c nowa /sesja/dysk.qcow2")).toBe(true);
  expect(h.events.indexOf("runtime:stop")).toBeLessThan(h.events.indexOf("img:-c"));
  expect(h.events.indexOf("img:-c")).toBeLessThan(h.events.indexOf("runtime:start"));
  expect(h.events.indexOf("runtime:start")).toBeLessThan(h.events.indexOf("ready"));
});

test("qcow2: przywrócenie i usunięcie używają przełączników -a i -d, a nieistniejąca albo zduplikowana migawka jest odrzucana", async () => {
  const h = harness();
  const { backend, calls } = qcow2Backend(h, () => QCOW2_LIST);
  await snapshotOperation(h.local, backend, "restore", "przed-zmiana");
  await snapshotOperation(h.local, backend, "delete", "po.instalacji");
  expect(calls.filter((args) => args[1] !== "-U").map((args) => args.slice(0, 3).join(" "))).toEqual(["snapshot -a przed-zmiana", "snapshot -d po.instalacji"]);
  await expect(snapshotOperation(h.local, backend, "create", "przed-zmiana")).rejects.toThrow("już istnieje");
  await expect(snapshotOperation(h.local, backend, "restore", "brak")).rejects.toThrow("nie istnieje");
  await expect(snapshotOperation(h.local, backend, "delete", "brak")).rejects.toThrow("nie istnieje");
});

test("qcow2: błąd programu qemu-img nie zostawia maszyny zatrzymanej", async () => {
  const h = harness();
  const { backend } = qcow2Backend(h, () => QCOW2_LIST, "-c");
  await expect(snapshotOperation(h.local, backend, "create", "nowa")).rejects.toThrow("blad dysku");
  expect(h.runtime.map((args) => args[0])).toEqual(["stop", "start"]);
  expect(h.events).not.toContain("ready");
});

test("nazwa migawki jest walidowana przed jakimkolwiek działaniem", async () => {
  const h = harness();
  const { backend, calls } = qcow2Backend(h, () => QCOW2_LIST);
  for (const bad of ["", "-x", "a b", "a/b", "../x", "a;b", "x".repeat(65)]) await expect(snapshotOperation(h.local, backend, "create", bad)).rejects.toThrow("niepoprawna");
  expect(calls).toEqual([]);
  expect(h.runtime).toEqual([]);
});

function containerBackend(h: Harness): { backend: ContainerBackend; recreated: string[] } {
  const recreated: string[] = [];
  const backend: ContainerBackend = {
    strategy: "container",
    container: "sandbox-1",
    repository: snapshotRepository(h.local, "Sandbox-1"),
    recreate: async (reference) => {
      recreated.push(reference);
      return ["run", "-d", "--name", "sandbox-1", reference, "program", "start"];
    },
    ready: async () => void h.events.push("ready"),
  };
  return { backend, recreated };
}

test("kontener: repozytorium migawek ma przedrostek puli i małe litery", () => {
  expect(snapshotRepository(harness().local, "Sandbox-1")).toBe(readLocalSettings({}).CONTAINER_PREFIX + "-migawka/sandbox-1");
});

test("kontener: utworzenie zatwierdza obraz kontenera pod znacznikiem nazwy migawki", async () => {
  const h = harness("stara|2026-11-20 21:00:00 +0000 UTC|1GB\n");
  const { backend } = containerBackend(h);
  const result = await snapshotOperation(h.local, backend, "create", "nowa");
  expect(h.runtime.find((args) => args[0] === "commit")).toEqual(["commit", "--pause=true", "sandbox-1", backend.repository + ":nowa"]);
  expect(result.strategy).toBe("container");
  expect(result.restarted).toBe(false);
  expect(h.events).not.toContain("ready");
});

test("kontener: lista czyta obrazy repozytorium, a usunięcie usuwa obraz znacznika", async () => {
  const h = harness("stara|2026-11-20 21:00:00 +0000 UTC|1GB\ndruga|t|2MB\n");
  const { backend } = containerBackend(h);
  const listed = await snapshotOperation(h.local, backend, "list", "");
  expect(listed.snapshots.map((item) => item.name)).toEqual(["stara", "druga"]);
  expect(h.runtime.find((args) => args[0] === "images")).toEqual(["images", "--format", "{{.Tag}}|{{.CreatedAt}}|{{.Size}}", backend.repository]);
  await snapshotOperation(h.local, backend, "delete", "stara");
  expect(h.runtime.find((args) => args[0] === "rmi")).toEqual(["rmi", backend.repository + ":stara"]);
  await expect(snapshotOperation(h.local, backend, "delete", "brak")).rejects.toThrow("nie istnieje");
  await expect(snapshotOperation(h.local, backend, "create", "stara")).rejects.toThrow("już istnieje");
});

test("kontener: przywrócenie usuwa kontener, odtwarza go z obrazu migawki i czeka na gotowość", async () => {
  const h = harness("stara|t|1GB\n");
  const { backend, recreated } = containerBackend(h);
  const result = await snapshotOperation(h.local, backend, "restore", "stara");
  expect(result.restarted).toBe(true);
  expect(recreated).toEqual([backend.repository + ":stara"]);
  expect(h.runtime.filter((args) => args[0] === "rm" || args[0] === "run").map((args) => args.slice(0, 2).join(" "))).toEqual(["rm -f", "run -d"]);
  expect(h.events).toContain("ready");
  expect(h.events.indexOf("runtime:run")).toBeLessThan(h.events.indexOf("ready"));
});

test("forma chmurowa odmawia operacji migawki jawnym komunikatem", async () => {
  const request = { environment: "linux", vmSession: "s", profile: "", timeoutS: 5, operation: { op: "snapshot", action: "list", name: "" } } as unknown as VmRequest;
  await expect(Promise.resolve().then(() => runOperation({} as unknown as CloudLink, request))).rejects.toThrow("tylko w formie lokalnej");
});

test("pola odpowiedzi opisują działanie, backend i listę migawek", () => {
  expect(snapshotFields({ action: "list", name: "", strategy: "qcow2", snapshots: [], restarted: false })).toEqual({ migawka: null, dzialanie: "list", backend: "qcow2", migawki: [], uruchomiono_ponownie: false });
  expect(snapshotFields({ action: "create", name: "a", strategy: "container", snapshots: [{ name: "a", created: "", size: "" }], restarted: false }).migawka).toBe("a");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
