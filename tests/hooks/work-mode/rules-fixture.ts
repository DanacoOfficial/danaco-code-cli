// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import { PythonFloat } from "../../../src/hooks/danaco/work-mode/python-value.ts";

export const FIXTURES = join(import.meta.dir, "fixtures");
export const SERVER_TREE = join(FIXTURES, "server-tree");
export const MODES_DIRECTORY = join(SERVER_TREE, "danaco-server-config/hooks/work-mode");
export const SCRIPTS_DIRECTORY = join(MODES_DIRECTORY, "scripts");

/** Wyniki oryginału zapisane w pliku `.json.gz`. */
export function expected(name: string): any {
  return JSON.parse(gunzipSync(readFileSync(join(FIXTURES, name))).toString("utf8"));
}

export function cases(name: string): any {
  return JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));
}

const FILES: Record<string, string> = {
  "script.sh": "#!/bin/bash\nsleep 1\nrm -rf x\n",
  "plain.sh": "echo hi\n",
  "script.py": "import os\nopen('a','w').write('x')\nfor f in os.listdir('.'):\n    os.remove(f)\n",
  "net.py": "import requests\nrequests.get('http://x')\n",
  "sleepy.py": "import time\ntime.sleep(5)\n",
  exe: "#!/usr/bin/env python3\nprint(1)\n",
  "report.md": "alpha beta gamma delta\n",
  "d/inner.txt": "inner\n",
  "a.txt": "a\n",
  "b.txt": "b\n",
};

/** Katalog roboczy z plikami używanymi przez przypadki porównawcze; ścieżki w wynikach zamieniane są na `<B>`. */
export function createBase(): { base: string; fs: string } {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "wm-rules-")));
  const fs = join(base, "fs");
  mkdirSync(join(fs, "d"), { recursive: true });
  mkdirSync(join(base, "tmp"), { recursive: true });
  for (let index = 0; index < 25; index++) writeFileSync(join(fs, `f${String(index).padStart(2, "0")}.txt`), "x\n");
  for (const [name, body] of Object.entries(FILES)) writeFileSync(join(fs, name), body);
  chmodSync(join(fs, "exe"), 0o755);
  writeFileSync(join(base, "gw.json"), JSON.stringify({ variables: { DANACO_API_GATEWAY_ADDRESS: { value: "127.0.0.1" }, DANACO_API_GATEWAY_PORT: { value: 9180 } } }));
  return { base, fs };
}

export function noticeDeps(): { messages: ReturnType<typeof danacoMessages>; modernize: (text: string) => string } {
  return { messages: danacoMessages(), modernize: (text: string) => text };
}

/** Sprowadza wynik do postaci JSON porównywalnej z oryginałem: liczby zmiennoprzecinkowe, zbiory, mapy i wartości nieskończone. */
export function plain(value: unknown, base: string): any {
  const walk = (item: unknown): unknown => {
    if (item instanceof PythonFloat) return walk(item.value);
    if (typeof item === "number" && !Number.isFinite(item)) return Number.isNaN(item) ? "NaN" : item > 0 ? "Infinity" : "-Infinity";
    if (item instanceof Set) return [...item].map(walk).sort();
    if (item instanceof Map) return Object.fromEntries([...item].map(([key, entry]) => [key, walk(entry)]));
    if (Array.isArray(item)) return item.map(walk);
    if (item !== null && typeof item === "object") return Object.fromEntries(Object.entries(item).map(([key, entry]) => [key, walk(entry)]));
    return item;
  };
  return JSON.parse(JSON.stringify(walk(value)).replaceAll(base, "<B>"));
}

/** Wynik wywołania w postaci `{v}` albo `{e}` z nazwą wyjątku, jak w programie porównującym z oryginałem. */
export function outcome(base: string, run: () => unknown): { v?: unknown; e?: string } {
  try {
    const value = run();
    return { v: plain(value === undefined ? null : value, base) };
  } catch (failure) {
    return { e: (failure as Error).name };
  }
}
