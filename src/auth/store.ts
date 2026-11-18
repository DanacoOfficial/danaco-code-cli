// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł magazynu poświadczeń. Odpowiada za ścieżkę pliku, odczyt tolerancyjny i ścisły, pamięć
// podręczną po czasie modyfikacji z wykrywaniem zmiany z zewnątrz, zapis atomowy z trybem 0600
// i zapis warunkowy porównujący token odświeżenia, oraz wariant pamięciowy do testów.

import { chmod, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DanacoError } from "../shared/index.ts";
import { isStoredCredentials } from "./credentials.ts";
import type { OAuthCredentials, StoredCredentials } from "./credentials.ts";

// --- Tryby plików, kontrakt magazynu i wyznaczenie ścieżki ---
/** Tryb pliku poświadczeń. */
const FILE_MODE = 0o600;

/** Tryb katalogu poświadczeń. */
const DIR_MODE = 0o700;

/** Wynik zapisu warunkowego: zapisano, przyjęto nowszy zapis innego procesu, zapis się nie udał. */
type CompareAndWriteResult = "saved" | "adopted" | "save_failed";

/** Kontrakt magazynu poświadczeń. */
interface CredentialStore {
  readonly path: string;
  read(): Promise<StoredCredentials | null>;
  readStrict(): Promise<StoredCredentials | null>;
  write(credentials: StoredCredentials): Promise<void>;
  compareAndWrite(expectedRefreshToken: string, next: OAuthCredentials): Promise<CompareAndWriteResult>;
  changedOnDisk(): Promise<boolean>;
}

/** Ścieżka pliku: jawna albo `credentials.json` w katalogu konta (domyślnie `.danaco` w domu). */
function credentialsPath(explicit: string | undefined, accountConfigDir: string | undefined, home: string): string {
  if (explicit) return explicit;
  return join(accountConfigDir ?? join(home, ".danaco"), "credentials.json");
}

// --- Magazyn plikowy ---
/**
 * Magazyn plikowy. Odczyt tolerancyjny zwraca null dla pliku brakującego, nieczytelnego albo
 * uszkodzonego; odczyt ścisły zgłasza błąd dla uszkodzonego albo nieczytelnego pliku. Zapis
 * tworzy katalog, pisze do pliku tymczasowego z trybem 0600 i podmienia go atomowo.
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
    await writeFile(temporary, JSON.stringify(credentials, null, 2), { mode: FILE_MODE });
    await chmod(temporary, FILE_MODE);
    await rename(temporary, this.path);
    this.#mtime = (await stat(this.path)).mtimeMs;
    this.#cached = credentials;
  }
  /**
   * Zapis warunkowy: istniejący rekord musi mieć pusty token odświeżenia albo równy oczekiwanemu;
   * inaczej zapis innego procesu jest przyjęty bez nadpisywania. Wyjątek zapisu daje save_failed.
   */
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
  /** Zwraca prawdę, gdy czas modyfikacji pliku różni się od ostatnio odczytanego. */
  async changedOnDisk(): Promise<boolean> {
    try {
      return (await stat(this.path)).mtimeMs !== this.#mtime;
    } catch {
      return this.#mtime !== -1;
    }
  }
}

// --- Magazyn pamięciowy ---
/** Magazyn pamięciowy o tym samym kontrakcie, do testów i trybu bez dysku. */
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
  /** Symuluje zapis innego procesu. */
  externalWrite(credentials: StoredCredentials): void {
    this.#value = credentials;
    this.#version += 1;
  }
}

export type { CredentialStore, CompareAndWriteResult };
export { FILE_MODE, DIR_MODE, credentialsPath, FileCredentialStore, MemoryCredentialStore };
