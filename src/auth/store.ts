// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł magazynu poświadczeń. Odpowiada za ścieżkę pliku, odczyt z pamięcią podręczną po czasie
// modyfikacji, walidację zawartości, zapis atomowy z trybem 0600 oraz wariant pamięciowy do testów.

import { chmod, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DanacoError } from "../shared/index.ts";
import { isStoredCredentials } from "./credentials.ts";
import type { StoredCredentials } from "./credentials.ts";

// --- Tryby plików, kontrakt magazynu i wyznaczenie ścieżki ---
const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

interface CredentialStore {
  readonly path: string;
  read(): Promise<StoredCredentials | null>;
  write(credentials: StoredCredentials): Promise<void>;
}

function credentialsPath(explicit: string | undefined, accountConfigDir: string | undefined, home: string): string {
  if (explicit) return explicit;
  return join(accountConfigDir ?? join(home, ".danaco"), "credentials.json");
}

// --- Magazyn plikowy ---
class FileCredentialStore implements CredentialStore {
  readonly path: string;
  #mtime = -1;
  #cached: StoredCredentials | null = null;
  constructor(path: string) {
    this.path = path;
  }
  async read(): Promise<StoredCredentials | null> {
    let mtime: number;
    try {
      mtime = (await stat(this.path)).mtimeMs;
    } catch {
      this.#mtime = -1;
      this.#cached = null;
      return null;
    }
    if (mtime === this.#mtime && this.#cached) return this.#cached;
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(this.path, "utf8"));
    } catch (cause) {
      throw new DanacoError("CREDENTIALS_UNREADABLE", `credentials file is unreadable: ${this.path}`, { cause });
    }
    if (!isStoredCredentials(parsed)) throw new DanacoError("CREDENTIALS_MALFORMED", `credentials file is malformed: ${this.path}`);
    this.#mtime = mtime;
    this.#cached = parsed;
    return parsed;
  }
  async write(credentials: StoredCredentials): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: DIR_MODE });
    const temporary = `${this.path}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(credentials, null, 2), { mode: FILE_MODE });
    await chmod(temporary, FILE_MODE);
    await rename(temporary, this.path);
    this.#mtime = (await stat(this.path)).mtimeMs;
    this.#cached = credentials;
  }
}

// --- Magazyn pamięciowy ---
class MemoryCredentialStore implements CredentialStore {
  readonly path = "memory:";
  #value: StoredCredentials | null;
  constructor(initial: StoredCredentials | null = null) {
    this.#value = initial;
  }
  async read(): Promise<StoredCredentials | null> {
    return this.#value;
  }
  async write(credentials: StoredCredentials): Promise<void> {
    this.#value = credentials;
  }
}

export type { CredentialStore };
export { FILE_MODE, DIR_MODE, credentialsPath, FileCredentialStore, MemoryCredentialStore };
