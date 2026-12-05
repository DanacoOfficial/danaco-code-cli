// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native-vm/minimal-boot.test.ts
// Responsibility:   Test integracyjny budowy i rozruchu minimalnego obrazu pod qemu z akceleracją kvm albo emulacją tcg. Test jest pomijany, gdy na hoście brak programów qemu-system-x86_64 i qemu-img. Część niezależna od qemu (sektor rozruchowy, argumenty) wykonuje się zawsze.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, expect, test } from "bun:test";
import { accessSync, constants, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BOOT_MARKER, bootArguments, bootMinimalImage, bootSector, buildMinimalImage, sectorDigest } from "@danaco-code-cli/engine/tools/native/vm/local/minimal-image.ts";

const qemu = Bun.which("qemu-system-x86_64");
const qemuImg = Bun.which("qemu-img");
const available = qemu !== null && qemuImg !== null;
const roots: string[] = [];

afterAll(() => {
  for (const path of roots) rmSync(path, { recursive: true, force: true });
});

/** Wybiera kvm, gdy urządzenie akceleracji jest dostępne dla konta, a w przeciwnym razie emulację tcg. */
function accelerator(): "kvm" | "tcg" {
  try {
    accessSync("/dev/kvm", constants.R_OK | constants.W_OK);
    return "kvm";
  } catch {
    return "tcg";
  }
}

test("sektor rozruchowy ma 512 bajtów, sygnaturę 55 AA i znacznik za kodem", () => {
  const sector = bootSector();
  expect(sector.length).toBe(512);
  expect([sector[510], sector[511]]).toEqual([0x55, 0xaa]);
  expect(Buffer.from(sector.slice(22, 22 + BOOT_MARKER.length)).toString("ascii")).toBe(BOOT_MARKER);
  expect(sector[22 + BOOT_MARKER.length]).toBe(0);
  expect(sector[0]).toBe(0xfa);
  expect(sector[6]).toBe(0x16);
  expect(sector[7]).toBe(0x7c);
  expect(sectorDigest(sector)).toBe(sectorDigest(bootSector()));
  expect(sectorDigest(bootSector("INNY"))).not.toBe(sectorDigest(sector));
});

test("argumenty rozruchu wybierają akcelerację i zapis portu szeregowego do pliku", () => {
  const kvm = bootArguments("/d.qcow2", "/s.log", "kvm");
  expect(kvm).toContain("pc,accel=kvm");
  expect(kvm[kvm.indexOf("-cpu") + 1]).toBe("host");
  const tcg = bootArguments("/d.qcow2", "/s.log", "tcg");
  expect(tcg).toContain("pc,accel=tcg");
  expect(tcg[tcg.indexOf("-cpu") + 1]).toBe("max");
  expect(tcg).toContain("file:/s.log");
  expect(tcg).toContain("file=/d.qcow2,format=qcow2");
});

test.skipIf(!available)("minimalny obraz Linux buduje się programem qemu-img i uruchamia pod qemu, wypisując znacznik na porcie szeregowym", async () => {
  const directory = mkdtempSync(join(tmpdir(), "danaco-qemu-"));
  roots.push(directory);
  const disk = await buildMinimalImage(directory, qemuImg as string);
  expect(existsSync(disk)).toBe(true);
  const output = await bootMinimalImage(qemu as string, disk, directory, accelerator(), 60_000);
  expect(output).toContain(BOOT_MARKER);
}, 90_000);

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
