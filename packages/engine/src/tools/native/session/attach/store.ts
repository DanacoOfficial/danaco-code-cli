// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/attach/store.ts
// Responsibility:   moduł zapisuje i odczytuje trwałe opisy załączników w obszarze sesji.
// Dependencies:     moduł korzysta z rdzenia narzędzi, z modułów common i detect programu załączników oraz z modułów node:fs i node:path.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../../core/index.ts";
import type { SessionAccess } from "../../core/index.ts";
import { AREA } from "./common.ts";
import type { Category } from "./detect.ts";

/** Trwały opis załącznika w obszarze sesji. */
interface AttachRecord {
  id: string;
  name: string;
  stored: string;
  size: number;
  sha256: string;
  category: Category;
  format: string;
  mime: string;
  text: boolean;
  executable: boolean;
  archive: boolean;
  secrets: string[];
  source: "path" | "content" | "stream";
  origin: string;
  note: string;
  at: string;
  /** Operacja warstwy bezpieczeństwa, która przeniosła treść do kosza sesji. */
  trash: string | null;
  summary: string[];
}

const ID_PATTERN = /^att-(\d+)$/;

function numberOf(id: string): number {
  return Number(ID_PATTERN.exec(id)?.[1] ?? 0);
}

/** Magazyn trwałych opisów załączników w obszarze sesji: zapisuje je, odczytuje i sprawdza obecność plików załączników. */
class AttachStore {
  readonly #session: SessionAccess;

  constructor(session: SessionAccess) {
    this.#session = session;
  }

  #directory(name: string): string {
    const directory = this.#session.path(AREA, name);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    return directory;
  }

  /** Rekordy w kolejności identyfikatorów; plik nieczytelny jest pomijany. */
  records(): AttachRecord[] {
    const directory = this.#directory("records");
    const found: AttachRecord[] = [];
    for (const name of readdirSync(directory)) {
      if (!ID_PATTERN.test(name.replace(/\.json$/, ""))) continue;
      try {
        found.push(JSON.parse(readFileSync(join(directory, name), "utf8")) as AttachRecord);
      } catch {
        continue;
      }
    }
    return found.sort((left, right) => numberOf(left.id) - numberOf(right.id));
  }

  get(id: string): AttachRecord {
    const record = this.records().find((item) => item.id === id);
    if (record === undefined) throw new ToolError("not_found", "Załącznik " + id + " nie istnieje.", "Wykaz: SessionAttach action=list.");
    return record;
  }

  path(record: AttachRecord): string {
    return this.#session.path(AREA, record.stored);
  }

  /** Treść jest dostępna, dopóki nie trafiła do kosza sesji; cofnięcie usunięcia ją przywraca. */
  present(record: AttachRecord): boolean {
    return existsSync(this.path(record));
  }

  folder(record: AttachRecord): string {
    return this.#session.path(AREA, "files", record.id);
  }

  save(record: AttachRecord): void {
    this.#session.write(AREA + "/records/" + record.id + ".json", JSON.stringify(record));
  }

  /** Nadaje kolejny identyfikator; utworzenie katalogu rozstrzyga wyścig równoległych wywołań. */
  allocate(): string {
    const files = this.#directory("files");
    let number = this.records().reduce((highest, record) => Math.max(highest, numberOf(record.id)), 0);
    for (;;) {
      number += 1;
      try {
        mkdirSync(join(files, "att-" + String(number)), { mode: 0o700 });
        return "att-" + String(number);
      } catch (failure) {
        if ((failure as NodeJS.ErrnoException).code !== "EEXIST") throw failure;
      }
    }
  }

  /** Zapisuje treść z zachowaniem nazwy, bez prawa wykonania. */
  writeContent(id: string, name: string, bytes: Uint8Array): string {
    const stored = "files/" + id + "/" + name;
    writeFileSync(this.#session.path(AREA, stored), bytes, { mode: 0o600, flag: "wx" });
    return stored;
  }
}

export { AttachStore };
export type { AttachRecord };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
