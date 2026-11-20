// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * ============================================================================
 *  Danaco Code — testy polityki dostępu do plików dostarczanych
 * ----------------------------------------------------------------------------
 *  Moduł:          delivery/policy (testy)
 *  Odpowiedzialność:
 *                  Weryfikuje kwalifikowanie plików do dostarczenia: katalogi
 *                  dozwolone, dowiązania symboliczne, rodzaj wpisu, limit
 *                  rozmiaru oraz normalizację nazwy dostarczanego pliku.
 *  Zależności:     bun:test, delivery/config, delivery/policy, tool.
 *  Autor:          Danaco Official — Danaco Agent
 *  Wersja:         1.1.0
 *  Licencja:       własnościowa (© Danaco Holding Group Sp. z o.o.)
 * ============================================================================
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveDeliveryConfig } from "../../../src/tools/delivery/config.ts";
import { deliveredName, resolveDeliverable } from "../../../src/tools/delivery/policy.ts";
import { ToolError } from "../../../src/tools/tool.ts";

let root = "";
let allowed = "";
let outside = "";

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "delivery-policy-")));
  allowed = join(root, "allowed");
  outside = join(root, "outside");
  await mkdir(allowed);
  await mkdir(outside);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function codeOf(action: Promise<unknown>): Promise<string> {
  try {
    await action;
  } catch (failure) {
    return failure instanceof ToolError ? failure.code : "other";
  }
  return "none";
}

describe("resolveDeliverable", () => {
  test("kwalifikuje plik z katalogu dozwolonego, także ze ścieżki względnej", async () => {
    await writeFile(join(allowed, "raport.txt"), "treść");
    const config = resolveDeliveryConfig({ DANACO_DELIVERY_DIRS: allowed }, allowed, root);
    const found = await resolveDeliverable("raport.txt", config, allowed);
    expect(found.path).toBe(join(allowed, "raport.txt"));
    expect(found.name).toBe("raport.txt");
    expect(found.size).toBe(Buffer.byteLength("treść"));
  });

  test("odrzuca plik spoza katalogów dozwolonych", async () => {
    await writeFile(join(outside, "tajne.txt"), "x");
    const config = resolveDeliveryConfig({ DANACO_DELIVERY_DIRS: allowed }, allowed, root);
    expect(await codeOf(resolveDeliverable(join(outside, "tajne.txt"), config, allowed))).toBe("protected_path");
  });

  test("odrzuca dowiązanie symboliczne wskazujące poza katalog dozwolony", async () => {
    await writeFile(join(outside, "cel.txt"), "x");
    await symlink(join(outside, "cel.txt"), join(allowed, "dowiazanie.txt"));
    const config = resolveDeliveryConfig({ DANACO_DELIVERY_DIRS: allowed }, allowed, root);
    expect(await codeOf(resolveDeliverable("dowiazanie.txt", config, allowed))).toBe("protected_path");
  });

  test("odrzuca sąsiedni katalog o wspólnym prefiksie nazwy", async () => {
    const sibling = join(root, "allowed-extra");
    await mkdir(sibling);
    await writeFile(join(sibling, "a.txt"), "x");
    const config = resolveDeliveryConfig({ DANACO_DELIVERY_DIRS: allowed }, allowed, root);
    expect(await codeOf(resolveDeliverable(join(sibling, "a.txt"), config, allowed))).toBe("protected_path");
  });

  test("zgłasza brak pliku, katalog, plik pusty i przekroczenie limitu", async () => {
    await mkdir(join(allowed, "katalog"));
    await writeFile(join(allowed, "pusty.txt"), "");
    await writeFile(join(allowed, "duzy.bin"), "0123456789");
    const config = resolveDeliveryConfig({ DANACO_DELIVERY_DIRS: allowed, DANACO_DELIVERY_MAX_BYTES: "5" }, allowed, root);
    expect(await codeOf(resolveDeliverable("brak.txt", config, allowed))).toBe("not_found");
    expect(await codeOf(resolveDeliverable("katalog", config, allowed))).toBe("invalid_argument");
    expect(await codeOf(resolveDeliverable("pusty.txt", config, allowed))).toBe("empty_file");
    expect(await codeOf(resolveDeliverable("duzy.bin", config, allowed))).toBe("file_too_large");
  });

  test("pomija nieistniejące katalogi dozwolone", async () => {
    await writeFile(join(allowed, "a.txt"), "x");
    const config = resolveDeliveryConfig({ DANACO_DELIVERY_DIRS: join(root, "brak") + "," + allowed }, allowed, root);
    expect((await resolveDeliverable("a.txt", config, allowed)).name).toBe("a.txt");
  });
});

describe("deliveredName", () => {
  test("usuwa składowe ścieżki i znaki sterujące", () => {
    expect(deliveredName("../../etc/plik.txt", "zrodlo.txt")).toBe("plik.txt");
    expect(deliveredName("a\\b\\c.txt", "zrodlo.txt")).toBe("c.txt");
    expect(deliveredName("na\u0000zwa.txt", "zrodlo.txt")).toBe("nazwa.txt");
  });

  test("zwraca nazwę źródłową dla wartości pustej albo niezdatnej", () => {
    expect(deliveredName(undefined, "zrodlo.txt")).toBe("zrodlo.txt");
    expect(deliveredName("  ", "zrodlo.txt")).toBe("zrodlo.txt");
    expect(deliveredName("..", "zrodlo.txt")).toBe("zrodlo.txt");
    expect(deliveredName("dir/", "zrodlo.txt")).toBe("dir");
  });
});

/**
 * ============================================================================
 *  (c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.].
 *  Wszelkie prawa zastrzeżone. Oprogramowanie własnościowe i poufne.
 *  Wsparcie: support@danaco-group.pl
 *  Danaco Code 1.1.0 — koniec pliku.
 * ============================================================================
 */
