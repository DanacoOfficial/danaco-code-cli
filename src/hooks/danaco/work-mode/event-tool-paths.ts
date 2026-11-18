// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Ścieżka rzeczywista jak `os.path.realpath`; ocena narzędzi obejmuje też pliki, które jeszcze nie istnieją.

import { lstatSync, readlinkSync } from "node:fs";
import { joinPath, normalizePath } from "../python-path.ts";

type SeenLinks = Map<string, string | null>;

function splitLast(path: string): [string, string] {
  const index = path.lastIndexOf("/") + 1;
  let head = path.slice(0, index);
  const tail = path.slice(index);
  if (head !== "" && head !== "/".repeat(head.length)) head = head.replace(/\/+$/, "");
  return [head, tail];
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function joinReal(start: string, rest: string, seen: SeenLinks): [string, boolean] {
  let path = start;
  let remaining = rest;
  if (remaining.startsWith("/")) {
    remaining = remaining.slice(1);
    path = "/";
  }
  while (remaining !== "") {
    const separator = remaining.indexOf("/");
    const name = separator < 0 ? remaining : remaining.slice(0, separator);
    remaining = separator < 0 ? "" : remaining.slice(separator + 1);
    if (name === "" || name === ".") continue;
    if (name === "..") {
      if (path !== "") {
        const [head, tail] = splitLast(path);
        path = head;
        if (tail === "..") path = joinPath(joinPath(path, ".."), "..");
      } else {
        path = "..";
      }
      continue;
    }
    const candidate = joinPath(path, name);
    if (!isLink(candidate)) {
      path = candidate;
      continue;
    }
    if (seen.has(candidate)) {
      const known = seen.get(candidate);
      if (known !== null && known !== undefined) {
        path = known;
        continue;
      }
      return [joinPath(candidate, remaining), false];
    }
    seen.set(candidate, null);
    const [resolved, ok] = joinReal(path, readlinkSync(candidate), seen);
    if (!ok) return [joinPath(resolved, remaining), false];
    path = resolved;
    seen.set(candidate, path);
  }
  return [path, true];
}

function realPath(path: string): string {
  const [resolved] = joinReal("", path, new Map());
  return normalizePath(resolved.startsWith("/") ? resolved : joinPath(process.cwd(), resolved));
}

export { realPath };
