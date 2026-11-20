// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy skryptu wydawniczego: podnoszenie wersji, notatki z historii commitów, zbieranie artefaktów,
// zgodność podpisanego manifestu ze stroną weryfikującą w sektorze aktualizacji oraz powtarzalność manifestu.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EXIT_FAILED,
  EXIT_OK,
  EXIT_USAGE,
  MANIFEST_FILE,
  ReleaseError,
  applyVersion,
  buildUnsignedManifest,
  bumpVersion,
  collectArtifacts,
  generateReleaseNotes,
  main,
  parseCommit,
  prepareRelease,
  resolveNextVersion,
  signReleaseManifest,
  suggestLevel,
} from "../../scripts/release.ts";
import type { Runner } from "../../scripts/release.ts";
import { TrustStore, generateEd25519KeyPair, resolveCryptoConfig } from "../../src/crypto/index.ts";
import type { Keychain } from "../../src/crypto/index.ts";
import { checkForUpdate, runUpdate } from "../../src/update/index.ts";
import type { FetchLike } from "../../src/update/index.ts";

const KEY_NAME = "release-signing";
const HOST = "https://updates.example.test";
const BINARY = "#!/bin/sh\necho 'Danaco Code 1.3.0'\n";
const RECORD_SEPARATOR = "\x1e";
const FIELD_SEPARATOR = "\x1f";

let root = "";
const keys = generateEd25519KeyPair();

function memoryKeychain(secrets: Record<string, string>): Keychain {
  return {
    backend: "memory",
    get: async (account) => secrets[account],
    set: async (account, secret) => void (secrets[account] = secret),
    delete: async (account) => delete secrets[account],
    list: async () => Object.keys(secrets),
  };
}

function commitRecord(hash: string, subject: string, body = ""): string {
  return `${hash}${FIELD_SEPARATOR}${subject}${FIELD_SEPARATOR}${body}${RECORD_SEPARATOR}\n`;
}

const HISTORY = [
  commitRecord("a".repeat(40), "feat(update): dodaj kanał aktualizacji"),
  commitRecord("b".repeat(40), "fix(crypto): popraw weryfikację podpisu"),
  commitRecord("c".repeat(40), "chore(release): podnieś wersję"),
  commitRecord("d".repeat(40), "docs: opisz proces wydawniczy"),
  commitRecord("e".repeat(40), "zwykły temat bez konwencji"),
].join("");

const fakeRunner: Runner = (_command, args) => {
  if (args[0] === "tag") return "v1.2.0\nv1.1.0\n";
  if (args[0] === "rev-parse") return `${"f".repeat(40)}\n`;
  if (args[0] === "log" && args[1] === "-1") return "2026-01-01T00:00:00+00:00\n";
  if (args[0] === "log") return HISTORY;
  return "";
};

function writeProject(version: string): void {
  writeFileSync(join(root, "package.json"), `{\n  "name": "danaco-code",\n  "version": "${version}"\n}\n`);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "cli.ts"), `const PRODUCT = "Danaco Code";\nconst VERSION = "${version}";\n`);
}

function writeDist(): void {
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist", "danaco-code-linux-x64"), BINARY, { mode: 0o755 });
  writeFileSync(join(root, "dist", "danaco-code-windows-x64.exe"), "binarny-windows");
  writeFileSync(join(root, "dist", "danaco-code-darwin-arm64"), "binarny-darwin");
  writeFileSync(join(root, "dist", "notatki.txt"), "pomijany");
}

function deps(secrets: Record<string, string> = { [KEY_NAME]: keys.privateKeyPem }) {
  return { runner: fakeRunner, keychain: memoryKeychain(secrets), signKeyId: KEY_NAME, root, write: () => undefined };
}

const OPTIONS = { dist: "dist", out: "out", channel: "stable", baseUrl: undefined, bump: "auto", help: false };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "danaco-release-test-"));
  writeProject("1.3.0");
  writeDist();
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

test("the version is raised by level, by history or to an explicit newer version", () => {
  expect(bumpVersion("1.2.3", "patch")).toBe("1.2.4");
  expect(bumpVersion("1.2.3", "minor")).toBe("1.3.0");
  expect(bumpVersion("1.2.3-rc.1", "major")).toBe("2.0.0");
  const commits = HISTORY.split(RECORD_SEPARATOR)
    .filter((record) => record.trim() !== "")
    .map((record) => {
      const [hash = "", subject = "", body = ""] = record.replace(/^\n/, "").split(FIELD_SEPARATOR);
      return parseCommit({ hash, subject, body });
    });
  expect(suggestLevel(commits)).toBe("minor");
  expect(resolveNextVersion("1.2.3", "auto", commits)).toBe("1.3.0");
  expect(resolveNextVersion("1.2.3", "2.0.0")).toBe("2.0.0");
  expect(() => resolveNextVersion("1.2.3", "1.2.3")).toThrow(ReleaseError);
  expect(() => resolveNextVersion("1.2.3", "nie-wersja")).toThrow(ReleaseError);
  expect(() => bumpVersion("x", "patch")).toThrow(ReleaseError);
  const breaking = parseCommit({ hash: "1".repeat(40), subject: "feat(api)!: zmień kontrakt", body: "" });
  expect(breaking.breaking).toBe(true);
  expect(suggestLevel([breaking])).toBe("major");
  expect(parseCommit({ hash: "2".repeat(40), subject: "fix: x", body: "BREAKING CHANGE: zmiana" }).breaking).toBe(true);
});

test("the version is written to the package manifest and the entry constant without reformatting", () => {
  expect(applyVersion(root, "1.4.0")).toEqual(["package.json", "src/cli.ts"]);
  expect(readFileSync(join(root, "package.json"), "utf8")).toBe('{\n  "name": "danaco-code",\n  "version": "1.4.0"\n}\n');
  expect(readFileSync(join(root, "src", "cli.ts"), "utf8")).toContain('const VERSION = "1.4.0";');
  expect(applyVersion(root, "1.4.0")).toEqual([]);
});

test("release notes group commits by type, skip release commits and keep the history order", () => {
  const commits = [
    parseCommit({ hash: "a".repeat(40), subject: "feat(update): dodaj kanał", body: "" }),
    parseCommit({ hash: "b".repeat(40), subject: "fix(crypto): popraw podpis", body: "" }),
    parseCommit({ hash: "c".repeat(40), subject: "chore(release): wersja", body: "" }),
    parseCommit({ hash: "d".repeat(40), subject: "temat bez konwencji", body: "" }),
  ];
  const notes = generateReleaseNotes("1.3.0", commits);
  expect(notes).toBe(
    [
      "# Danaco Code 1.3.0",
      "",
      "## Nowe funkcje",
      "",
      "- **update:** dodaj kanał (aaaaaaa)",
      "",
      "## Poprawki błędów",
      "",
      "- **crypto:** popraw podpis (bbbbbbb)",
      "",
      "## Inne zmiany",
      "",
      "- temat bez konwencji (ddddddd)",
      "",
    ].join("\n"),
  );
  expect(generateReleaseNotes("1.3.0", [])).toContain("nie zawiera zmian");
});

test("artifacts are collected by name pattern with sums, sizes and targets", async () => {
  const artifacts = await collectArtifacts(join(root, "dist"));
  expect(artifacts.map((artifact) => artifact.target)).toEqual(["darwin-arm64", "linux-x64", "windows-x64"]);
  const linux = artifacts.find((artifact) => artifact.target === "linux-x64");
  expect(linux?.sha256).toBe(new Bun.CryptoHasher("sha256").update(BINARY).digest("hex"));
  expect(linux?.size).toBe(Buffer.byteLength(BINARY));
  expect(artifacts.find((artifact) => artifact.target === "windows-x64")?.name).toBe("danaco-code-windows-x64.exe");
  await expect(collectArtifacts(join(root, "brak"))).rejects.toThrow(ReleaseError);
  mkdirSync(join(root, "pusty"));
  await expect(collectArtifacts(join(root, "pusty"))).rejects.toThrow(ReleaseError);
});

test("a manifest signed by the release script passes verification in the update sector and installs", async () => {
  const prepared = await prepareRelease(OPTIONS, deps());
  expect(prepared.version).toBe("1.3.0");
  expect(prepared.manifest.signature.keyId).toBe(keys.keyId);
  expect(prepared.notes).toContain("## Nowe funkcje");

  const trustStore = new TrustStore();
  trustStore.add({ keyId: keys.keyId, algorithm: "ed25519", material: keys.publicKeyPem, source: "test" });
  const manifestUrl = `${HOST}/releases/download/v1.3.0/${MANIFEST_FILE}`;
  const manifestText = readFileSync(prepared.manifestPath, "utf8");
  const fetcher: FetchLike = async (input) => {
    if (input === manifestUrl) return new Response(manifestText);
    if (input === `${HOST}/releases/download/v1.3.0/danaco-code-linux-x64`) return new Response(BINARY);
    return new Response("brak", { status: 404 });
  };
  const target = join(root, "installed");
  writeFileSync(target, "#!/bin/sh\necho 'Danaco Code 1.0.0'\n", { mode: 0o755 });
  const options = {
    env: {},
    fetch: fetcher,
    manifestUrl,
    trustStore,
    cryptoConfig: resolveCryptoConfig({}),
    currentVersion: "1.0.0",
    target: "linux-x64",
    targetPath: target,
  };
  const check = await checkForUpdate(options);
  expect(check).toMatchObject({ available: true, latestVersion: "1.3.0", channel: "stable" });
  expect(check.artifact?.sha256).toBe(prepared.artifacts.find((artifact) => artifact.target === "linux-x64")?.sha256);
  expect((await runUpdate(options)).status).toBe("updated");
  expect(readFileSync(target, "utf8")).toBe(BINARY);
});

test("a manifest altered after signing is rejected by the verifying side", async () => {
  const prepared = await prepareRelease(OPTIONS, deps());
  const tampered = { ...prepared.manifest, version: "9.9.9" };
  const trustStore = new TrustStore();
  trustStore.add({ keyId: keys.keyId, algorithm: "ed25519", material: keys.publicKeyPem, source: "test" });
  const manifestUrl = `${HOST}/${MANIFEST_FILE}`;
  const fetcher: FetchLike = async () => new Response(JSON.stringify(tampered));
  await expect(
    checkForUpdate({ env: {}, fetch: fetcher, manifestUrl, trustStore, cryptoConfig: resolveCryptoConfig({}), currentVersion: "1.0.0", target: "linux-x64" }),
  ).rejects.toMatchObject({ code: "ERR_UPDATE_SIGNATURE_INVALID" });
});

test("the manifest is deterministic for the same inputs", async () => {
  const first = await prepareRelease({ ...OPTIONS, out: "out-1" }, deps());
  const second = await prepareRelease({ ...OPTIONS, out: "out-2" }, deps());
  expect(readFileSync(first.manifestPath, "utf8")).toBe(readFileSync(second.manifestPath, "utf8"));
  expect(readFileSync(first.notesPath, "utf8")).toBe(readFileSync(second.notesPath, "utf8"));
  const artifacts = await collectArtifacts(join(root, "dist"));
  const unsigned = buildUnsignedManifest({ version: "1.3.0", channel: "stable", artifacts, publishedAt: "p", notes: "n" });
  const reversed = buildUnsignedManifest({ version: "1.3.0", channel: "stable", artifacts: [...artifacts].reverse(), publishedAt: "p", notes: "n" });
  const keychain = memoryKeychain({ [KEY_NAME]: keys.privateKeyPem });
  const a = await signReleaseManifest(unsigned, keychain, KEY_NAME);
  const b = await signReleaseManifest(reversed, keychain, KEY_NAME);
  expect(a.signature.value).toBe(b.signature.value);
  expect(Object.keys(a.artifacts)).toEqual(["darwin-arm64", "linux-x64", "windows-x64"]);
});

test("a base address makes artifact addresses absolute and a missing signing key is an explicit error", async () => {
  const artifacts = await collectArtifacts(join(root, "dist"));
  const manifest = buildUnsignedManifest({ version: "1.3.0", channel: "stable", artifacts, baseUrl: `${HOST}/files/` });
  expect(manifest.artifacts["linux-x64"]?.url).toBe(`${HOST}/files/danaco-code-linux-x64`);
  await expect(prepareRelease(OPTIONS, deps({}))).rejects.toThrow(ReleaseError);
});

test("the command line bumps the version and prepares the release or reports usage errors", async () => {
  const output: string[] = [];
  const base = { ...deps(), write: (text: string) => void output.push(text) };
  expect(await main(["bump", "minor"], {}, base)).toBe(EXIT_OK);
  expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version).toBe("1.4.0");
  expect(await main(["bump"], {}, base)).toBe(EXIT_USAGE);
  expect(await main(["bump", "1.0.0"], {}, base)).toBe(EXIT_FAILED);
  expect(await main(["--nieznany"], {}, base)).toBe(EXIT_USAGE);
  expect(await main(["--help"], {}, base)).toBe(EXIT_OK);
  expect(await main(["--dist", "dist", "--out", "wyjscie"], {}, base)).toBe(EXIT_OK);
  expect(existsSync(join(root, "wyjscie", MANIFEST_FILE))).toBe(true);
  const noKey = { ...base };
  delete (noKey as { signKeyId?: string }).signKeyId;
  expect(await main(["--dist", "dist"], {}, noKey)).toBe(EXIT_FAILED);
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
