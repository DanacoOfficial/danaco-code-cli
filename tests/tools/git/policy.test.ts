// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy polityki zapisów podsystemu git: gałęzie chronione, pliki z poświadczeniami,
// komunikat rewizji i stopka autorstwa.

import { expect, test } from "bun:test";
import { FOOTER, checkBranch, checkFiles, checkMessage, ensureFooter, isProtectedBranch, isSensitive, readGitSettings } from "../../../src/tools/git/index.ts";

/** Ustawienia domyślne z pustego środowiska. */
const settings = readGitSettings({});

test("protected branches: defaults match main, master and release/*, the variable replaces the list and an empty list disables protection", () => {
  expect(isProtectedBranch("main", settings)).toBe(true);
  expect(isProtectedBranch("release/1.2", settings)).toBe(true);
  expect(isProtectedBranch("feat/e3", settings)).toBe(false);
  const custom = readGitSettings({ DANACO_TOOLS_GIT_PROTECTED_BRANCHES: "prod" });
  expect(isProtectedBranch("main", custom)).toBe(false);
  expect(isProtectedBranch("prod", custom)).toBe(true);
  const none = readGitSettings({ DANACO_TOOLS_GIT_PROTECTED_BRANCHES: " , " });
  expect(isProtectedBranch("main", none)).toBe(false);
  expect(() => checkBranch("main", none)).not.toThrow();
  try {
    checkBranch("master", settings);
    throw new Error("expected permission error");
  } catch (failure) {
    expect((failure as { code: string }).code).toBe("permission");
    expect((failure as { hint: string }).hint).toContain("DANACO_TOOLS_GIT_PROTECTED_BRANCHES");
  }
});

test("sensitive files: credential names match case-insensitively while templates, public keys and look-alikes do not", () => {
  for (const name of [".env", "config/.env.production", "key.pem", "id_rsa", "deploy/id_ed25519", "secrets.yaml", "x.kdbx", "KEY.PEM", "Id_Rsa", ".ENV", "dir/Credentials.json", ".credentials.json", "backups/.danaco-custom-oauth.json.backup.1794170792405", "Google-OAuth.json", "deploy.p12", ".netrc"])
    expect(isSensitive(name)).toBe(true);
  for (const name of [".env.example", "id_rsa.pub", "src/app.py", "README.md", "certs.example", "tokenizer.json", "oauth.md", "credentials.example"])
    expect(isSensitive(name)).toBe(false);
});

test("checkFiles: a sensitive file among the paths raises permission naming no more than five files while plain files pass", () => {
  try {
    checkFiles(["a.py", ".env"], settings);
    throw new Error("expected permission error");
  } catch (failure) {
    expect((failure as { code: string }).code).toBe("permission");
    expect((failure as { message: string }).message).toContain(".env");
  }
  expect(() => checkFiles(["a.py"], settings)).not.toThrow();
  try {
    checkFiles(["1.pem", "2.pem", "3.pem", "4.pem", "5.pem", "6.pem"], settings);
    throw new Error("expected permission error");
  } catch (failure) {
    expect((failure as { code: string }).code).toBe("permission");
    expect((failure as { message: string }).message).toContain("5.pem");
    expect((failure as { message: string }).message).not.toContain("6.pem");
  }
});

test("checkMessage: whitespace is trimmed, breaking and scope-less headers pass, bad headers and empty messages fail, and the variable disables the convention", () => {
  expect(checkMessage("  feat(cron): dodaj harmonogram  ", settings)).toBe("feat(cron): dodaj harmonogram");
  expect(() => checkMessage("fix!: zmiana łamiąca\n\nTreść.", settings)).not.toThrow();
  expect(() => checkMessage("chore: porządki", settings)).not.toThrow();
  for (const bad of ["", "   ", "dodaj coś", "feat(cron) brak dwukropka", "feat:brak spacji", "feature: x"]) {
    try {
      checkMessage(bad, settings);
      throw new Error("expected invalid_argument for " + JSON.stringify(bad));
    } catch (failure) {
      expect((failure as { code: string }).code).toBe("invalid_argument");
    }
  }
  const relaxed = readGitSettings({ DANACO_TOOLS_GIT_CONVENTIONAL_COMMITS: "0" });
  expect(checkMessage("dowolny opis", relaxed)).toBe("dowolny opis");
  expect(() => checkMessage("", relaxed)).toThrow("required");
  const long = "x".repeat(200);
  try {
    checkMessage(long, settings);
    throw new Error("expected invalid_argument");
  } catch (failure) {
    expect((failure as { code: string }).code).toBe("invalid_argument");
    expect((failure as { message: string }).message).toContain(JSON.stringify("x".repeat(80)));
  }
});

test("ensureFooter: the footer is appended after a blank line, after a trailer block without one, and never duplicated", () => {
  expect(ensureFooter("feat(x): a")).toBe("feat(x): a\n\n" + FOOTER + "\n");
  expect(ensureFooter("feat(x): a\n\nTreść")).toBe("feat(x): a\n\nTreść\n\n" + FOOTER + "\n");
  const withTrailer = "feat(x): a\n\nRefs: E3-1";
  expect(ensureFooter(withTrailer)).toBe(withTrailer + "\n" + FOOTER + "\n");
  const already = "feat(x): a\n\n" + FOOTER;
  expect(ensureFooter(already)).toBe(already + "\n");
  expect(ensureFooter(ensureFooter("feat(x): a")).split(FOOTER).length - 1).toBe(1);
});
