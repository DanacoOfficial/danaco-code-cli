// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// ACL, dziennik systemowy i znacznik zakresu systemd istnieją tylko na serwerze z Linuksem, dlatego
// hook dostaje je przez ten interfejs, a na Windows nie mają one skutku.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { userInfo } from "node:os";

interface SessionSystem {
  account(): string;
  homeOf(account: string): string | undefined;
  uid(): number;
  run(argv: readonly string[], timeoutMs: number): void;
  marker(): Record<string, string>;
}

// Oryginał pyta bazę kont przez getpwnam, więc pytamy usługę nazw, która widzi też konta
// katalogowe.
function homeFromNameService(account: string): string | undefined {
  if (process.platform === "win32") return account === userInfo().username ? userInfo().homedir : undefined;
  const result = spawnSync("getent", ["passwd", account], { encoding: "utf8", timeout: 3000 });
  if (result.status !== 0 || typeof result.stdout !== "string") return undefined;
  return result.stdout.split("\n")[0]?.split(":")[5];
}

// Profil sesji leży w polu `profile`, a w znacznikach dawnego launchera w polu `miejsce`.
function markerFromSystemd(): Record<string, string> {
  let scope: string | undefined;
  try {
    scope = /\/(danaco-agent-[A-Za-z0-9_.:-]+)\.scope/.exec(readFileSync("/proc/self/cgroup", "utf8"))?.[1];
    if (scope === undefined) return {};
    const data: unknown = JSON.parse(readFileSync(`/run/danaco-sessions/${scope}`, "utf8"));
    if (typeof data !== "object" || data === null || Array.isArray(data)) throw new TypeError("session marker is not an object");
    const record = data as Record<string, unknown>;
    const place = record["profile"] || record["miejsce"] || "";
    return { zakres: scope, miejsce: String(place) };
  } catch (error) {
    if (error instanceof TypeError) throw error;
    return {};
  }
}

const hostSystem: SessionSystem = {
  account: () => userInfo().username,
  homeOf: homeFromNameService,
  uid: () => (typeof process.getuid === "function" ? process.getuid() : -1),
  run(argv, timeoutMs) {
    if (process.platform === "win32") return;
    try {
      spawnSync(argv[0] ?? "", argv.slice(1), { timeout: timeoutMs, stdio: "ignore" });
    } catch {
      return;
    }
  },
  marker: () => (process.platform === "linux" ? markerFromSystemd() : {}),
};

export { hostSystem };
export type { SessionSystem };
