// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pliki uruchomienia próbne wygenerował render w Pythonie, dlatego testy sprawdzają, że sumy
// sekcji liczone w TypeScript zgadzają się z sumami zapisanymi przez tamten kod.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sectionDigests } from "../../src/launcher/launch-file.ts";
import type { Launch } from "../../src/launcher/launch-file.ts";
import { sessionContext } from "../../src/launcher/session.ts";
import type { SessionContext } from "../../src/launcher/session.ts";

const FIXTURES = join(import.meta.dir, "fixtures");
const OVERLAY_PROFILE = "danaco-official/danaco-official";
const FULL_PROFILE = "danaco-official/subagent-executor-danaco-official";
const SESSION_DIR = "/run/danaco-code-cli/sessions/1a2b3c4d";
const TEST_CREDENTIAL = "test-credential-value";

function launch(full = false): Launch {
  const name = full ? "full" : "overlay";
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.launch.json`), "utf8")) as Launch;
}

function plugin(full = false): Record<string, Uint8Array> {
  const name = full ? "full" : "overlay";
  const data = JSON.parse(readFileSync(join(FIXTURES, `${name}.plugin.json`), "utf8")) as {
    plugin: Record<string, string>;
  };
  const files: Record<string, Uint8Array> = {};
  for (const [path, text] of Object.entries(data.plugin)) files[path] = Buffer.from(text, "base64");
  return files;
}

function refresh(value: Launch): Launch {
  (value.fingerprint as { sections: Record<string, string> }).sections = sectionDigests(value);
  return value;
}

function context(
  invocation = "application",
  changes: Partial<SessionContext> = {},
): SessionContext {
  return sessionContext(
    {
      sessionId: "1a2b3c4d",
      sessionDir: SESSION_DIR,
      account: "konto",
      home: "/srv/konto/files",
      accountDir: "/srv/konto",
      tmpdir: "/srv/cache/konto/tmp",
    },
    {
      gatewayAddress: "http://127.0.0.1:18999",
      credential: TEST_CREDENTIAL,
      invocation,
      pathEntries: [`${SESSION_DIR}/bin`, "/usr/bin", "/bin", "/usr/bin"],
      ...changes,
    },
  );
}

export {
  OVERLAY_PROFILE,
  FULL_PROFILE,
  SESSION_DIR,
  TEST_CREDENTIAL,
  launch,
  plugin,
  refresh,
  context,
};
