// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Roots MCP: serwer pyta o katalogi robocze (`roots/list`); udostępniane są tylko katalogi z zakresu Code CLI,
// opcjonalna zgoda operatora może je zablokować, a zmiana zbioru jest zgłaszana serwerowi powiadomieniem.

import { ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import { pathToFileURL } from "node:url";
import type { JsonRpcError, McpClient, ServerRequestHandler } from "./transport-types.ts";
import type { Root, ServerRequestConsent } from "./mcp-types.ts";

interface RootsDeps {
  serverName: string;
  roots(): Root[];
  consent?: ServerRequestConsent;
}

function sanitizeRoots(roots: readonly Root[]): Root[] {
  const seen = new Set<string>();
  const out: Root[] = [];
  for (const root of roots) {
    if (typeof root.uri !== "string" || root.uri === "" || seen.has(root.uri)) continue;
    seen.add(root.uri);
    out.push(root.name !== undefined && root.name !== "" ? { uri: root.uri, name: root.name } : { uri: root.uri });
  }
  return out;
}

function scopedRoots(dirs: readonly string[]): Root[] {
  const roots: Root[] = [];
  for (const dir of dirs) {
    if (dir === "") continue;
    roots.push({ uri: pathToFileURL(dir).href });
  }
  return sanitizeRoots(roots);
}

function rootsHandler(deps: RootsDeps): ServerRequestHandler {
  return async (): Promise<Result<unknown, JsonRpcError>> => {
    if (deps.consent !== undefined) {
      const approved = await deps.consent.confirm("roots", deps.serverName, "roots/list");
      if (!approved) return ok({ roots: [] });
    }
    return ok({ roots: sanitizeRoots(deps.roots()) });
  };
}

function registerRoots(client: McpClient, deps: RootsDeps): () => void {
  return client.handleServerRequest("roots/list", rootsHandler(deps));
}

function notifyRootsListChanged(client: McpClient): void {
  client.notify("notifications/roots/list_changed");
}

export { rootsHandler, registerRoots, notifyRootsListChanged, scopedRoots, sanitizeRoots };
export type { RootsDeps };
