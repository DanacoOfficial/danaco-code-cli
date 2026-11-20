// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł testowy: disk-guard-slots (sektor guardów hooków Danaco Code).
// Odpowiedzialność: weryfikuje, że guard dysku nie zawiera literałów położenia infrastruktury
//   serwera, a ścieżka pliku zasad pochodzi ze slotu konfiguracji obsługiwanego tak jak pozostałe
//   sloty położenia infrastruktury.
// Zależności: biblioteka testowa środowiska uruchomieniowego, guard dysku, sloty hosta i wspólne
//   dane testowe guardów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { rulesFile } from "../../../src/hooks/danaco/guards/disk-guard.ts";
import { SERVER_PROFILE_DEFAULTS, rulesRelativePath } from "../../../src/hooks/danaco/guards/host-slots.ts";
import type { Mount } from "../../../src/hooks/danaco/guards/disk-guard.ts";
import { messages, mockSystem } from "./guard-fixtures.ts";

const STANDALONE = { DANACO_PROFILE: "standalone" };
const SERVER = { DANACO_PROFILE: "server" };
const MOUNTS: Mount[] = [["/", "8:1"], ["/srv/dane", "8:2"]];

function rulesIn(env: Record<string, string | undefined>): string {
  return rulesFile({ messages, env, system: { ...mockSystem({}), isFile: () => false }, cwd: "/root", mounts: MOUNTS });
}

describe("guard dysku nie zawiera literałów infrastruktury serwera", () => {
  test("źródło guardu nie zawiera nazw serwerów ani ich katalogów głównych", () => {
    const source = readFileSync(join(import.meta.dir, "..", "..", "..", "src", "hooks", "danaco", "guards", "disk-guard.ts"), "utf8");
    expect(source).not.toMatch(/danaco-nexus/);
    expect(source).not.toMatch(/danaco-server/);
  });
});

describe("ścieżka pliku zasad pochodzi ze slotu konfiguracji", () => {
  test("bez slotu w profilu standalone nie ma ścieżki względnej", () => {
    expect(rulesRelativePath(STANDALONE)).toBe("");
    expect(rulesIn({ ...STANDALONE, DANACO_HOST_NEXUS_ROOT: "/srv/dane" })).toBe("/etc/danaco/rules/server.md");
  });

  test("slot ustawia ścieżkę względną pod katalogiem głównym danych", () => {
    const env = { ...STANDALONE, DANACO_HOST_NEXUS_ROOT: "/srv/dane", DANACO_HOST_RULES_PATH: "/zasady/serwer.md" };
    expect(rulesRelativePath(env)).toBe("zasady/serwer.md");
    expect(rulesIn(env)).toBe("/srv/dane/zasady/serwer.md");
  });

  test("profil server zachowuje wartość historyczną, a slot ją zastępuje", () => {
    expect(rulesRelativePath(SERVER)).toBe(SERVER_PROFILE_DEFAULTS.rulesRelative);
    expect(rulesRelativePath({ ...SERVER, DANACO_HOST_RULES_PATH: "inne/zasady.md" })).toBe("inne/zasady.md");
  });
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
