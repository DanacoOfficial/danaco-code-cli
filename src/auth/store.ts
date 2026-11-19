// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Magazyn poświadczeń w pliku (tryb 0600) z zapisem atomowym i wykrywaniem zmian dokonanych przez
// inny proces. Wariant pamięciowy służy do testów.

import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DanacoError } from "../shared/index.ts";
import { isStoredCredentials } from "./credentials.ts";
import type { OAuthCredentials, StoredCredentials } from "./credentials.ts";

const FILE_MODE = 0o600;

const DIR_MODE = 0o700;

type CompareAndWriteResult = "saved" | "adopted" | "save_failed";

interface CredentialStore {
  readonly path: string;
  read(): Promise<StoredCredentials | null>;
  readStrict(): Promise<StoredCredentials | null>;
  write(credentials: StoredCredentials): Promise<void>;
  compareAndWrite(expectedRefreshToken: string, next: OAuthCredentials): Promise<CompareAndWriteResult>;
  changedOnDisk(): Promise<boolean>;
}

function credentialsPath(explicit: string | undefined, accountConfigDir: string | undefined, home: string): string {
  if (explicit) return explicit;
  return join(accountConfigDir ?? join(home, ".danaco"), "credentials.json");
}

/**
 * Odczyt tolerancyjny zwraca null dla pliku brakującego lub uszkodzonego, a ścisły zgłasza błąd.
 * Zapis trafia najpierw do pliku tymczasowego i dopiero potem atomowo go podmienia.
 */
class FileCredentialStore implements CredentialStore {
  readonly path: string;
  #mtime = -1;
  #cached: StoredCredentials | null = null;
  constructor(path: string) {
    this.path = path;
  }
  async read(): Promise<StoredCredentials | null> {
    try {
      return await this.readStrict();
    } catch {
      return null;
    }
  }
  async readStrict(): Promise<StoredCredentials | null> {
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
    const temporary = `${this.path}.tmp.${process.pid.toString(16)}`;
    try {
      await writeFile(temporary, JSON.stringify(credentials, null, 2), { mode: FILE_MODE });
      await chmod(temporary, FILE_MODE);
      await rename(temporary, this.path);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
    this.#mtime = (await stat(this.path)).mtimeMs;
    this.#cached = credentials;
  }
  /** Rekord z innym tokenem odświeżenia pochodzi od innego procesu i nie jest nadpisywany. */
  async compareAndWrite(expectedRefreshToken: string, next: OAuthCredentials): Promise<CompareAndWriteResult> {
    try {
      const current = (await this.read())?.danacoOauth;
      if (current && current.refreshToken !== "" && current.refreshToken !== expectedRefreshToken) return "adopted";
      await this.write({ danacoOauth: next });
      return "saved";
    } catch {
      return "save_failed";
    }
  }
  async changedOnDisk(): Promise<boolean> {
    try {
      return (await stat(this.path)).mtimeMs !== this.#mtime;
    } catch {
      return this.#mtime !== -1;
    }
  }
}

class MemoryCredentialStore implements CredentialStore {
  readonly path = "memory:";
  #value: StoredCredentials | null;
  #version = 0;
  #seen = 0;
  constructor(initial: StoredCredentials | null = null) {
    this.#value = initial;
  }
  async read(): Promise<StoredCredentials | null> {
    this.#seen = this.#version;
    return this.#value;
  }
  async readStrict(): Promise<StoredCredentials | null> {
    return this.read();
  }
  async write(credentials: StoredCredentials): Promise<void> {
    this.#value = credentials;
    this.#version += 1;
    this.#seen = this.#version;
  }
  async compareAndWrite(expectedRefreshToken: string, next: OAuthCredentials): Promise<CompareAndWriteResult> {
    const current = this.#value?.danacoOauth;
    if (current && current.refreshToken !== "" && current.refreshToken !== expectedRefreshToken) return "adopted";
    await this.write({ danacoOauth: next });
    return "saved";
  }
  async changedOnDisk(): Promise<boolean> {
    return this.#version !== this.#seen;
  }
  externalWrite(credentials: StoredCredentials): void {
    this.#value = credentials;
    this.#version += 1;
  }
}

export type { CredentialStore, CompareAndWriteResult };
export { FILE_MODE, DIR_MODE, credentialsPath, FileCredentialStore, MemoryCredentialStore };
