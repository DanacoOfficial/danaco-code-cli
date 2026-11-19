// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pamięć definicji agenta: odczyt i zapis plików pamięci w wyznaczonym katalogu z kontrolą ścieżek,
// która odrzuca ścieżki bezwzględne, wyjścia poza katalog oraz znaki sterujące.

import { mkdir, readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize } from "node:path";
import { err, ok, writeFileAtomic } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { AgentMemoryRef } from "./shared-types.ts";

type MemoryReject = "disabled" | "invalid_store" | "invalid_path" | "not_found" | "io_error";

const ALLOWED_STORES: readonly string[] = ["file"];

const MAX_PATH_BYTES = 1024;

const MAX_SEGMENTS = 16;

function validatePath(path: string): Result<string, MemoryReject> {
  if (path === "" || isAbsolute(path)) return err("invalid_path");
  if (Buffer.byteLength(path, "utf8") > MAX_PATH_BYTES) return err("invalid_path");
  const segments = path.split("/");
  if (segments.length > MAX_SEGMENTS) return err("invalid_path");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) return err("invalid_path");
  if (/[\p{Cc}\p{Cf}]/u.test(path)) return err("invalid_path");
  if (path.normalize("NFC") !== path) return err("invalid_path");
  return ok(path);
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT";
}

class AgentMemoryStore {
  private readonly root: string;
  constructor(root: string) {
    this.root = root;
  }

  enabled(): boolean {
    return this.root !== "";
  }

  resolve(ref: AgentMemoryRef): Result<string, MemoryReject> {
    if (this.root === "") return err("disabled");
    if (!ALLOWED_STORES.includes(ref.store)) return err("invalid_store");
    const valid = validatePath(ref.path);
    if (!valid.ok) return valid;
    const full = normalize(join(this.root, valid.value));
    const base = normalize(this.root).replace(/\/*$/, "") + "/";
    if (full !== base.slice(0, -1) && !full.startsWith(base)) return err("invalid_path");
    return ok(full);
  }

  async read(ref: AgentMemoryRef): Promise<Result<string, MemoryReject>> {
    const target = this.resolve(ref);
    if (!target.ok) return target;
    try {
      return ok(await readFile(target.value, "utf8"));
    } catch (error) {
      return err(isNotFound(error) ? "not_found" : "io_error");
    }
  }

  async write(ref: AgentMemoryRef, content: string): Promise<Result<void, MemoryReject>> {
    const target = this.resolve(ref);
    if (!target.ok) return target;
    try {
      await mkdir(dirname(target.value), { recursive: true });
      await writeFileAtomic(target.value, content);
      return ok(undefined);
    } catch {
      return err("io_error");
    }
  }
}

function createAgentMemory(root: string | undefined): AgentMemoryStore {
  return new AgentMemoryStore(root ?? "");
}

export { AgentMemoryStore, createAgentMemory, validatePath };
export type { MemoryReject };
