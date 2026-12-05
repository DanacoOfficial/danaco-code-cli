// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/roots.test.ts
// Responsibility:   Testy roots MCP: zwracanie katalogów z zakresu, odmowa zgody dająca pusty zbiór, mapowanie ścieżek na URI pliku z usuwaniem duplikatów oraz powiadomienie o zmianie zbioru katalogów.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, it } from "bun:test";
import { ok } from "@danaco-code-cli/shared/index.ts";
import type { McpClient } from "@danaco-code-cli/engine/programs/transport-types.ts";
import type { Root, ServerRequestConsent } from "@danaco-code-cli/engine/programs/mcp-types.ts";
import { notifyRootsListChanged, registerRoots, rootsHandler, sanitizeRoots, scopedRoots } from "@danaco-code-cli/engine/programs/roots.ts";

const signal = new AbortController().signal;

function denyingConsent(): ServerRequestConsent {
  return { confirm: async () => false };
}

function allowingConsent(): ServerRequestConsent {
  return { confirm: async () => true };
}

async function listRoots(handler: ReturnType<typeof rootsHandler>): Promise<Root[]> {
  const result = await handler(undefined, signal);
  if (!result.ok) throw new Error("expected ok");
  return (result.value as { roots: Root[] }).roots;
}

describe("roots handler", () => {
  it("returns sanitized scoped roots without consent", async () => {
    const handler = rootsHandler({ serverName: "srv", roots: () => scopedRoots(["/work", "/work", ""]) });
    const roots = await listRoots(handler);
    expect(roots).toHaveLength(1);
    expect(roots[0]?.uri.startsWith("file://")).toBe(true);
  });

  it("returns an empty set when consent is refused", async () => {
    const handler = rootsHandler({ serverName: "srv", consent: denyingConsent(), roots: () => scopedRoots(["/work"]) });
    const roots = await listRoots(handler);
    expect(roots).toHaveLength(0);
  });

  it("returns scoped roots when consent passes", async () => {
    const handler = rootsHandler({ serverName: "srv", consent: allowingConsent(), roots: () => scopedRoots(["/work"]) });
    const roots = await listRoots(handler);
    expect(roots).toHaveLength(1);
  });

  it("maps paths to file URIs and drops duplicates and empties", () => {
    const roots = scopedRoots(["/a", "/a", "", "/b"]);
    expect(roots.map((root) => root.uri)).toHaveLength(2);
    expect(roots.every((root) => root.uri.startsWith("file://"))).toBe(true);
  });

  it("sanitizes roots by removing invalid uris and duplicates while keeping names", () => {
    const roots = sanitizeRoots([
      { uri: "file:///a", name: "A" },
      { uri: "file:///a", name: "dup" },
      { uri: "", name: "empty" },
      { uri: "file:///b" },
    ]);
    expect(roots).toEqual([{ uri: "file:///a", name: "A" }, { uri: "file:///b" }]);
  });

  it("notifies the server when the root set changes", () => {
    const notified: { method: string }[] = [];
    const client = {
      serverName: "fake",
      capabilities: {},
      initialize: async () => ok({ protocolVersion: "x", capabilities: {}, serverInfo: { name: "f", version: "1" } }),
      request: async () => ok(undefined),
      notify: (method: string) => { notified.push({ method }); },
      onNotification: () => () => {},
      handleServerRequest: () => () => {},
      closed: false,
      close: () => {},
      diagnostics: () => "fake",
    } satisfies McpClient;
    notifyRootsListChanged(client);
    expect(notified).toEqual([{ method: "notifications/roots/list_changed" }]);
  });

  it("registers the handler on the client", () => {
    const registered: string[] = [];
    const client = {
      serverName: "fake",
      capabilities: {},
      initialize: async () => ok({ protocolVersion: "x", capabilities: {}, serverInfo: { name: "f", version: "1" } }),
      request: async () => ok(undefined),
      notify: () => {},
      onNotification: () => () => {},
      handleServerRequest: (method: string) => { registered.push(method); return () => {}; },
      closed: false,
      close: () => {},
      diagnostics: () => "fake",
    } satisfies McpClient;
    registerRoots(client, { serverName: "srv", roots: () => [] });
    expect(registered).toEqual(["roots/list"]);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
