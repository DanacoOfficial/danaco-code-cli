// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, sep } from "node:path";
import { ToolError } from "./contract.ts";
import type { SessionAccess } from "./contract.ts";
import type { EnvSource } from "./settings.ts";

/** Podkatalog katalogu sesji zajmowany przez narzędzia natywne. */
const NATIVE_AREA = "native";

const SEGMENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function outside(detail: string): ToolError {
  return new ToolError("outside_session", "Zapis poza katalogiem sesji jest niedozwolony: " + detail + ".");
}

function isInside(path: string, root: string): boolean {
  return path === root || path.startsWith(root + sep);
}

/** Rozwiązuje najgłębszy istniejący przodek ścieżki i dokleja brakującą resztę. */
function resolveExisting(path: string): string {
  let current = path;
  const rest: string[] = [];
  while (!entryExists(current)) {
    const parent = dirname(current);
    if (parent === current) return path;
    rest.unshift(basename(current));
    current = parent;
  }
  try {
    return join(realpathSync(current), ...rest);
  } catch {
    throw outside(path);
  }
}

/** Czy wpis istnieje, także jako dowiązanie bez celu. */
function entryExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Magazyn plików w `$DANACO_SESSION/native`; każda ścieżka jest sprawdzana także po rozwiązaniu dowiązań. */
class SessionStore implements SessionAccess {
  readonly dir: string;
  readonly id: string;
  readonly root: string;

  constructor(env: EnvSource) {
    const raw = (env["DANACO_SESSION"] ?? "").trim();
    if (raw === "" || !isAbsolute(raw)) throw new ToolError("session_missing", "Zmienna DANACO_SESSION nie wskazuje bezwzględnej ścieżki katalogu sesji.");
    if (!existsSync(raw) || !statSync(raw).isDirectory()) throw new ToolError("session_missing", "Katalog sesji z DANACO_SESSION nie istnieje.");
    this.dir = realpathSync(raw);
    this.id = basename(this.dir);
    this.root = join(this.dir, NATIVE_AREA);
    this.#makeDirectory(this.root);
  }

  path(...segments: string[]): string {
    const joined = normalize(join(...segments));
    if (segments.length === 0 || isAbsolute(joined) || joined === ".." || joined.startsWith(".." + sep)) throw outside(segments.join("/"));
    const target = join(this.root, joined);
    if (!isInside(resolveExisting(target), this.root)) throw outside(joined);
    return target;
  }

  area(program: string): string {
    if (!SEGMENT_PATTERN.test(program)) throw new ToolError("invalid_argument", "Niepoprawna nazwa obszaru sesji: " + program + ".");
    const directory = this.path(program);
    this.#makeDirectory(directory);
    return directory;
  }

  /** Zapis przez plik tymczasowy o nazwie losowej, tworzony wyłącznie jako nowy plik (bez podążania za dowiązaniem). */
  write(relative: string, text: string): string {
    const target = this.target(relative);
    const temporary = target + "." + randomBytes(12).toString("hex") + ".tmp";
    writeFileSync(temporary, text, { mode: 0o600, flag: "wx" });
    try {
      renameSync(temporary, target);
    } catch (failure) {
      rmSync(temporary, { force: true });
      throw failure;
    }
    return target;
  }

  append(relative: string, text: string): string {
    const target = this.target(relative);
    appendFileSync(target, text, { mode: 0o600 });
    return target;
  }

  /** Tworzy plik wyłącznie wtedy, gdy nie istnieje; `false` oznacza zajętą nazwę. */
  create(relative: string, text: string): boolean {
    const target = this.target(relative);
    try {
      writeFileSync(target, text, { mode: 0o600, flag: "wx" });
      return true;
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw failure;
    }
  }

  read(relative: string): string | null {
    const target = this.path(relative);
    return existsSync(target) ? readFileSync(target, "utf8") : null;
  }

  /** Ścieżka pliku do zapisu: katalog nadrzędny istnieje, a cel nie jest dowiązaniem. */
  target(relative: string): string {
    const target = this.path(relative);
    this.#makeDirectory(dirname(target));
    if (entryExists(target) && lstatSync(target).isSymbolicLink()) throw outside(relative);
    return target;
  }

  #makeDirectory(directory: string): void {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (!isInside(realpathSync(directory), this.dir)) throw outside(directory);
  }
}

export { NATIVE_AREA, SessionStore };
