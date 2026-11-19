// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy sprawdzają kontrolę pliku uruchomienia, środowisko sesji, pliki katalogu sesji i argumenty
// Code CLI.

import { describe, expect, test } from "bun:test";
import { LaunchError, parseJson, schemaErrors } from "../../src/launcher/json.ts";
import { validateLaunch } from "../../src/launcher/launch-file.ts";
import type { Launch } from "../../src/launcher/launch-file.ts";
import {
  ROLE_BACKGROUND,
  buildEnvironment,
  materializedFiles,
  merge,
  sessionMaxHours,
  substitute,
} from "../../src/launcher/session.ts";
import { buildArguments, relayServers, removeFlag } from "../../src/launcher/arguments.ts";
import {
  FULL_PROFILE,
  OVERLAY_PROFILE,
  SESSION_DIR,
  TEST_CREDENTIAL,
  context,
  launch,
  plugin,
  refresh,
} from "./helpers.ts";

function rejects(action: () => unknown, pattern: RegExp): void {
  expect(action).toThrow(LaunchError);
  expect(action).toThrow(pattern);
}

describe("validation", () => {
  test("the rendered overlay and full launch files pass with their plugins", () => {
    validateLaunch(launch(), OVERLAY_PROFILE, { pluginFiles: plugin() });
    validateLaunch(launch(true), FULL_PROFILE, { pluginFiles: plugin(true) });
  });

  test("a missing schema version asks for a render", () => {
    const value = launch();
    delete value.schema_version;
    rejects(
      () => validateLaunch(value, OVERLAY_PROFILE),
      /schema_version field\. Run the required render: danaco-code-cli-admin render/,
    );
  });

  test("another schema version or a string version asks for a render", () => {
    const value = launch();
    value.schema_version = 2;
    rejects(() => validateLaunch(value, OVERLAY_PROFILE), /schema_version 2.*required render/);
    rejects(() => validateLaunch({ schema_version: "1" }, OVERLAY_PROFILE), /required render/);
  });

  test("the schema version must be the first key", () => {
    const value = launch();
    const { profile, ...rest } = value;
    rejects(() => validateLaunch({ profile, ...rest } as Launch, OVERLAY_PROFILE), /first key/);
  });

  test("an unknown key and a profile mismatch are rejected", () => {
    const value = launch();
    value.polecenie = {};
    rejects(
      () => validateLaunch(value, OVERLAY_PROFILE),
      /polecenie: the field does not occur in the schema/,
    );
    rejects(() => validateLaunch(launch(), "inny/profil"), /does not match the profile directory/);
  });

  test("a changed section without a new fingerprint is rejected", () => {
    const value = launch();
    (value.environment as Record<string, string>).MCP_TIMEOUT = "1";
    rejects(
      () => validateLaunch(value, OVERLAY_PROFILE),
      /section sums do not match the fingerprint field: environment/,
    );
  });

  test("a plugin with an extra file does not match the fingerprint", () => {
    const files = { ...plugin(), "skills/obcy/SKILL.md": Buffer.from("x") };
    rejects(
      () => validateLaunch(launch(), OVERLAY_PROFILE, { pluginFiles: files }),
      /profile plugin does not match/,
    );
  });

  test("an appended system prompt flag in the profile is rejected", () => {
    const value = launch();
    const application = value.application as { enforced_flags: Record<string, string> };
    application.enforced_flags["--append-system-prompt-file"] = "/tmp/x";
    rejects(
      () => validateLaunch(refresh(value), OVERLAY_PROFILE),
      /supplied only by the flag --system-prompt-file/,
    );
  });

  test("the system prompt file flag and the setting sources flag are required", () => {
    for (const [flag, pattern] of [
      ["--system-prompt-file", /does not contain the flag --system-prompt-file/],
      ["--setting-sources", /does not contain the flag --setting-sources/],
    ] as const) {
      const value = launch();
      delete (value.application as { enforced_flags: Record<string, string> }).enforced_flags[flag];
      rejects(() => validateLaunch(refresh(value), OVERLAY_PROFILE), pattern);
    }
  });

  test("variables computed by the launcher cannot appear in the environment section", () => {
    const value = launch();
    (value.environment as Record<string, string>).DANACO_AUTH_API_URL = "http://example.invalid";
    rejects(
      () => validateLaunch(refresh(value), OVERLAY_PROFILE),
      /computed by the launcher: DANACO_AUTH_API_URL/,
    );
  });

  test("unknown marks are rejected", () => {
    const value = launch();
    (value.environment as Record<string, string>).MCP_TIMEOUT = "<katalog>";
    rejects(() => validateLaunch(refresh(value), OVERLAY_PROFILE), /unsubstituted marks <katalog>/);
  });

  test("the program must match the stage", () => {
    const value = launch();
    value.stage = "staging";
    rejects(
      () => validateLaunch(refresh(value), OVERLAY_PROFILE),
      /does not correspond to the stage staging/,
    );
  });
});

describe("environment", () => {
  test("the environment is built from an empty state with launcher variables", () => {
    const environment = buildEnvironment(launch(), context(), new Set(["HTTPS_PROXY"]));
    const computed = [
      "PATH",
      "HOME",
      "USER",
      "TERM",
      "LANG",
      "TMPDIR",
      "DANACO_ACCOUNT_CONFIG_DIR",
      "DANACO_MANAGED_SOURCE",
      "DANACO_PROFILE",
      "DANACO_CODE_SESSIONS_ID",
      "DANACO_SESSION_ROLE",
      "DANACO_AUTH_API_URL",
      "DANACO_OAUTH_BASE_URL",
      "DANACO_AUTH_TOKEN",
    ];
    const expected = new Set([...Object.keys(launch().environment as object), ...computed]);
    expect(new Set(Object.keys(environment))).toEqual(expected);
    expect(environment.PATH).toBe(`${SESSION_DIR}/bin:/usr/bin:/bin`);
    expect(environment.DANACO_MANAGED_SOURCE).toBe(`${SESSION_DIR}/managed-settings.json`);
    expect(environment.DANACO_ACCOUNT_CONFIG_DIR).toBe("/srv/cache/konto/code-cli");
    expect(environment.DANACO_AUTH_API_URL).toBe("http://127.0.0.1:18999");
    expect(environment.DANACO_AUTH_TOKEN).toBe(TEST_CREDENTIAL);
    expect(environment.DANACO_SESSION_ROLE).toBe("main");
    expect("DANACO_PARENT_SESSION" in environment).toBe(false);
  });

  test("the background role records the parent session", () => {
    const environment = buildEnvironment(
      launch(),
      context("application", { role: ROLE_BACKGROUND, parentSession: "9f9f9f9f" }),
      new Set(),
    );
    expect([environment.DANACO_SESSION_ROLE, environment.DANACO_PARENT_SESSION]).toEqual([
      "background",
      "9f9f9f9f",
    ]);
  });

  test("a variable of the forbid class aborts the start", () => {
    rejects(
      () => buildEnvironment(launch(), context(), new Set(["MCP_TIMEOUT"])),
      /forbid class were detected in the launch file: MCP_TIMEOUT\. The session start was aborted/,
    );
  });

  test("gateway variables are set by the launcher even when they are forbidden", () => {
    const environment = buildEnvironment(launch(), context(), new Set(["DANACO_AUTH_TOKEN"]));
    expect("DANACO_AUTH_TOKEN" in environment).toBe(true);
  });

  test("background variables are refused for the main role", () => {
    const changes = { extraEnvironment: { DANACO_AGENT_DEFAULT_MODEL: "x" } };
    rejects(
      () => buildEnvironment(launch(), context("application", changes), new Set()),
      /only for the background role/,
    );
  });

  test("the unset environment list removes a launcher variable", () => {
    const value = launch();
    (value.unset_environment as string[]).push("DANACO_PROFILE");
    expect("DANACO_PROFILE" in buildEnvironment(value, context(), new Set())).toBe(false);
  });

  test("the session limit comes from the profile or falls back to the default", () => {
    expect(sessionMaxHours(launch())).toBe(24);
    const value = launch();
    (value.environment as Record<string, string>).DANACO_MAIN_AGENT_SESSION_MAX_HOURS = "x";
    expect(sessionMaxHours(value)).toBe(168);
  });
});

describe("materialization", () => {
  test("the session directory files contain merged settings and assignments", () => {
    const files = materializedFiles(launch(true), context(), { language: "english" });
    expect(new Set(Object.keys(files))).toEqual(
      new Set([
        "settings.json",
        "system-prompt.conf",
        "managed-settings.json",
        "mcp.json",
        "assignment-danaco-programs-mcp.json",
      ]),
    );
    expect(files["system-prompt.conf"]?.toString()).toBe(
      "Dyrektywa próbna.\n\n---\n\nPolityka próbna.\n\n---\n\nKonfiguracja systemowa próbna.\n",
    );
    const settings = JSON.parse(String(files["settings.json"]));
    expect(settings.language).toBe("english");
    expect(settings.model).toBe("claude-opus-5-5");
    const mcp = JSON.parse(String(files["mcp.json"])).mcpServers["danaco-programs-mcp"];
    expect(mcp.env.DANACO_ASSIGNMENT).toBe(`${SESSION_DIR}/assignment-danaco-programs-mcp.json`);
    expect(JSON.parse(String(files["managed-settings.json"])).disableRemoteControl).toBe(true);
  });
});

describe("arguments", () => {
  function build(caller: string[], full = false, invocation = "application") {
    const notes: string[] = [];
    const [arguments_, settings] = buildArguments(
      launch(full),
      caller,
      context(invocation),
      notes,
      "uuid-0000-new",
    );
    return { arguments_, settings, notes };
  }

  test("an application call in overlay mode keeps only allowed caller flags", () => {
    const caller = [
      "--output-format",
      "stream-json",
      "--append-system-prompt",
      "dopisek aplikacji",
      "--system-prompt-file",
      "/tmp/aplikacja.txt",
      "--plugin-dir",
      "/home/x/.claude/remote/plugins/a",
      "--tools",
      "Read",
      "--allowedTools",
      "mcp__danaco-programs-mcp__list,mcp__obcy__x,Read",
      "--setting-sources",
      "user",
      "--settings",
      '{"language": "english"}',
    ];
    const { arguments_, settings, notes } = build(caller);
    const joined = arguments_.join(" ");
    expect(joined).not.toContain("--append-system-prompt");
    expect(joined).not.toContain("/tmp/aplikacja.txt");
    expect(joined).not.toContain("/home/x/");
    expect(arguments_).toContain(`--system-prompt-file=${SESSION_DIR}/system-prompt.conf`);
    expect(arguments_).toContain("--setting-sources=");
    expect(arguments_).toContain("--tools=Read,Bash,Agent");
    expect(arguments_).not.toContain("user");
    expect(arguments_[arguments_.indexOf("--settings") + 1]).toBe(`${SESSION_DIR}/settings.json`);
    expect(settings).toEqual({ language: "english" });
    expect(arguments_).toContain("--session-id=uuid-0000-new");
    expect(arguments_).toContain("--name=uuid-0000-new");
    expect(arguments_.slice(-3)).toEqual([
      "--output-format",
      "stream-json",
      "--allowedTools=mcp__danaco-programs-mcp__list,Read",
    ]);
    expect(
      notes.some((note) => note.includes("the profile supplies the system configuration")),
    ).toBe(true);
  });

  test("a terminal call keeps the caller flags and does not name a resumed session", () => {
    const { arguments_ } = build(["--tools", "Read", "--resume", "abcdef12"], false, "terminal");
    expect(arguments_).toContain("--tools");
    expect(arguments_).not.toContain("--tools=Read,Bash,Agent");
    expect(arguments_).toContain(`--system-prompt-file=${SESSION_DIR}/system-prompt.conf`);
    expect(arguments_.some((arg) => arg.startsWith("--session-id="))).toBe(false);
  });

  test("in full mode the profile flags win except for protocol flags", () => {
    const caller = ["--model", "inny", "--output-format", "json", "--max-turns", "3", "pytanie"];
    const { arguments_ } = build(caller, true, "service");
    expect(arguments_.filter((arg) => arg === "--model").length).toBe(1);
    expect(arguments_[arguments_.indexOf("--model") + 1]).toBe("claude-opus-5-5");
    expect(arguments_[arguments_.indexOf("--output-format") + 1]).toBe("json");
    expect(arguments_[arguments_.indexOf("--max-turns") + 1]).toBe("50");
    expect(arguments_.at(-1)).toBe("pytanie");
    expect(arguments_[0]).toBe("-p");
    expect(arguments_.some((arg) => arg.startsWith("--name="))).toBe(false);
  });

  test("the session relay runs only for an application stream", () => {
    const value = launch();
    (value.application as { application_servers: string[] }).application_servers = ["ccd_session"];
    expect(relayServers(value, ["--input-format", "stream-json"], context())).toEqual([
      "ccd_session",
    ]);
    expect(relayServers(value, ["--input-format", "text"], context())).toBeNull();
    expect(relayServers(value, ["--input-format", "stream-json"], context("terminal"))).toBeNull();
  });

  test("removing a flag takes its values according to the flag kind", () => {
    const arguments_ = ["--strict-mcp-config", "pytanie", "--mcp-config", "a.json", "b.json", "-p"];
    expect(removeFlag(arguments_, "--strict-mcp-config")).toBe(1);
    expect(removeFlag(arguments_, "--mcp-config")).toBe(1);
    expect(arguments_).toEqual(["pytanie", "-p"]);
  });
});

describe("JSON schema subset", () => {
  test("schema errors name the missing field, the minimum, the type and the extra field", () => {
    const schema = {
      type: "object",
      additionalProperties: false,
      required: ["a"],
      properties: {
        a: { enum: ["x"] },
        b: { type: "array", items: { type: "integer", minimum: 1 } },
      },
    };
    expect(schemaErrors({ a: "x", b: [1, 2] }, schema)).toEqual([]);
    const errors = schemaErrors({ b: [0, true], c: 1 }, schema);
    expect(errors.some((error) => error.includes("the required field a is missing"))).toBe(true);
    expect(errors.some((error) => error.includes("b[0]: the value is less than 1"))).toBe(true);
    expect(errors.some((error) => error.includes("b[1]: expected the type integer"))).toBe(true);
    expect(
      errors.some((error) => error.includes("c: the field does not occur in the schema")),
    ).toBe(true);
  });

  test("duplicate keys are rejected", () => {
    rejects(() => parseJson('{"a": 1, "a": 2}', "x"), /occurs more than once/);
  });

  test("a key named __proto__ is kept as an own property and its duplicate is rejected", () => {
    const parsed = parseJson('{"__proto__": {"a": 1}, "b": 2}', "x") as Record<string, unknown>;
    expect(Object.keys(parsed)).toEqual(["__proto__", "b"]);
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    rejects(() => parseJson('{"__proto__": 1, "__proto__": 2}', "x"), /occurs more than once/);
  });
});

describe("a key named __proto__ in the session settings", () => {
  const given = (text: string): Record<string, unknown> =>
    parseJson(text, "x") as Record<string, unknown>;

  test("substitution keeps the key as an own property and does not change the prototype", () => {
    const result = substitute(given('{"__proto__": {"a": "x"}, "b": 2}'), context());
    expect(Object.keys(result)).toEqual(["__proto__", "b"]);
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(JSON.stringify(result)).toBe('{"__proto__":{"a":"x"},"b":2}');
  });

  test("a deep merge keeps the key from either side as an own property", () => {
    const base = given('{"__proto__": {"a": 1}, "k": 1}');
    const upper = given('{"__proto__": {"b": 2}, "m": 3}');
    const merged = merge(base, upper);
    expect(JSON.stringify(merged)).toBe('{"__proto__":{"a":1,"b":2},"k":1,"m":3}');
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    expect(JSON.stringify(merge({ k: 1 }, upper))).toBe('{"k":1,"__proto__":{"b":2},"m":3}');
  });
});
