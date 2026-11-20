// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Test wyboru stylu odpowiedzi w sesji: rozpoznanie nazwy bez względu na wielkość liter oraz czytelny
// komunikat i powrót do stylu domyślnego dla nazwy nieznanej, przy starcie sesji i przy zmianie stylu.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngine } from "../../src/engine/index.ts";
import type { EngineHooks } from "../../src/hooks/engine-hooks.ts";
import type { ViewModel } from "../../src/view/index.ts";

let dir = "";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "danaco-style-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function quietHooks(): EngineHooks {
  const hooks = {
    async delivered() {
      return [];
    },
    registry: {},
    bind: () => {},
    run: async () => ({ notices: [], contexts: [], action: "allow" }),
    prompt: async (text: string) => ({ blocked: false, content: text }),
    wrapExecute: (execute: unknown) => execute,
    permissionRequest: async () => undefined,
    variables: () => ({}),
    attachTranscript: () => {},
  };
  return hooks as unknown as EngineHooks;
}

function environment(extra: Record<string, string> = {}): Record<string, string> {
  return {
    PATH: process.env["PATH"] ?? "/usr/bin:/bin",
    HOME: dir,
    DANACO_AUTH_API_KEY: "test-key",
    DANACO_AUTH_API_URL: "http://127.0.0.1:1",
    DANACO_ENGINE_SESSIONS_ROOT: join(dir, "sessions"),
    DANACO_MEMORY_EXTRACT_ENABLED: "false",
    ...extra,
  };
}

/** Teksty widoków wyemitowanych przez sesję z podanym źródłem. */
function noticesFrom(views: ViewModel[], source: string): string[] {
  return views
    .filter((view) => view.meta?.source === source && view.root.kind === "markdown")
    .map((view) => (view.root.kind === "markdown" ? view.root.props.text : ""));
}

test("an unknown style selected at start falls back to the default style with a readable notice", async () => {
  const views: ViewModel[] = [];
  const engine = await createEngine({
    env: environment({ DANACO_OUTPUT_STYLE_SELECTED: "nonexistent" }),
    cwd: dir,
    permission: async () => ({ behavior: "allow" }),
    hooks: quietHooks(),
    emit: (view) => void views.push(view),
  });
  try {
    const notices = noticesFrom(views, "output-style");
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('Unknown output style "nonexistent"');
    expect(notices[0]).toContain("Available styles:");
    expect(notices[0]).toContain("Concise");
    expect(notices[0]).toContain("Falling back to the default style.");
  } finally {
    await engine.close("test finished");
  }
});

test("a known style selected at start emits no notice", async () => {
  const views: ViewModel[] = [];
  const engine = await createEngine({
    env: environment({ DANACO_OUTPUT_STYLE_SELECTED: "concise" }),
    cwd: dir,
    permission: async () => ({ behavior: "allow" }),
    hooks: quietHooks(),
    emit: (view) => void views.push(view),
  });
  try {
    expect(noticesFrom(views, "output-style")).toEqual([]);
  } finally {
    await engine.close("test finished");
  }
});

test("changing the style resolves names without regard to case and reports an unknown name before returning to the default", async () => {
  const engine = await createEngine({
    env: environment(),
    cwd: dir,
    permission: async () => ({ behavior: "allow" }),
    hooks: quietHooks(),
  });
  try {
    expect(engine.setOutputStyle("EXPLANATORY")).toBe("Output style set to Explanatory.");
    const unknown = engine.setOutputStyle("missing-style");
    expect(unknown).toContain('Unknown output style "missing-style"');
    expect(unknown).toContain("Falling back to the default style.");
    expect(unknown).toEndWith("Output style set to default.");
    expect(engine.setOutputStyle("default")).toBe("Output style set to default.");
  } finally {
    await engine.close("test finished");
  }
});
