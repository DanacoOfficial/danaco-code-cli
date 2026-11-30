// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: magazyn planów operacji dwukrokowych.
// Odpowiedzialność: moduł utrwala w katalogu sesji podgląd operacji wymagającej potwierdzenia, odczytuje
// plan po jego identyfikatorze przy wykonaniu drugiego kroku oraz wyznacza odcisk treści planu, który wiąże
// potwierdzenie z niezmienionym stanem wejściowym.
// Zależności: moduł korzysta z operacji systemu plików modułu node:fs, z operacji ścieżki modułu node:path,
// z typu błędu narzędzia rdzenia oraz z kontekstu i funkcji skrótu modułów store i text.

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../core/index.ts";
import { entryStat } from "./store.ts";
import type { SafetyHost } from "./store.ts";
import { sha256 } from "./text.ts";

/** Plan operacji dwukrokowej: podgląd zapisany w sesji, wykonywany po podaniu identyfikatora. */
interface Plan<T> {
  id: string;
  tool: string;
  kind: string;
  summary: string;
  createdAt: number;
  expiresAt: number;
  /** Odciski plików z chwili podglądu; zmiana któregokolwiek unieważnia plan. */
  files: Record<string, string>;
  payload: T;
}

/** Dane zakładanego planu: narzędzie, rodzaj operacji, streszczenie, objęte pliki oraz ładunek właściwy dla narzędzia. */
interface PlanInput<T> {
  tool: string;
  kind: string;
  summary: string;
  files: readonly string[];
  payload: T;
}

const AREA = "safety";
const PLANS = "plans";
const TTL_S = 900;
const ABSENT = "brak";
const FINGERPRINT_ENTRIES_MAX = 5000;

function directoryListing(path: string, lines: string[]): void {
  for (const name of readdirSync(path).sort()) {
    if (lines.length >= FINGERPRINT_ENTRIES_MAX) return;
    const child = join(path, name);
    const stat = entryStat(child);
    if (stat === null) continue;
    lines.push(child + "\t" + String(stat.size) + "\t" + String(stat.mtimeMs));
    if (stat.isDirectory()) directoryListing(child, lines);
  }
}

/** Odcisk stanu ścieżki: skrót treści pliku, skrót wykazu katalogu albo znacznik braku. */
function fingerprint(path: string): string {
  const stat = entryStat(path);
  if (stat === null) return ABSENT;
  if (!stat.isDirectory()) return stat.isFile() ? sha256(readFileSync(path)) : "inny";
  const lines: string[] = [];
  directoryListing(path, lines);
  return "katalog:" + sha256(lines.join("\n"));
}

/** Magazyn planów dwukrokowych w katalogu sesji. */
class PlanStore {
  readonly #host: SafetyHost;
  readonly #directory: string;

  constructor(host: SafetyHost) {
    this.#host = host;
    host.session.area(AREA);
    this.#directory = host.session.path(AREA, PLANS);
    mkdirSync(this.#directory, { recursive: true, mode: 0o700 });
  }

  #ttlMs(): number {
    const seconds = Number(this.#host.env?.["DANACO_TOOLS_SAFETY_PLAN_TTL_S"] ?? TTL_S);
    return (Number.isFinite(seconds) && seconds > 0 ? seconds : TTL_S) * 1000;
  }

  #path(id: string, used = false): string {
    return join(this.#directory, id + (used ? ".used" : "") + ".json");
  }

  /** Zapisuje plan z odciskami plików i zwraca go z identyfikatorem `plan-N`. */
  create<T>(input: PlanInput<T>): Plan<T> {
    const now = this.#host.clock.now();
    const files: Record<string, string> = {};
    for (const path of input.files) files[path] = fingerprint(path);
    let number = readdirSync(this.#directory).reduce((highest, name) => Math.max(highest, Number(/^plan-(\d+)\./.exec(name)?.[1] ?? 0)), 0);
    for (;;) {
      number += 1;
      const plan: Plan<T> = { id: "plan-" + String(number), tool: input.tool, kind: input.kind, summary: input.summary, createdAt: now, expiresAt: now + this.#ttlMs(), files, payload: input.payload };
      if (existsSync(this.#path(plan.id, true))) continue;
      try {
        writeFileSync(this.#path(plan.id), JSON.stringify(plan), { mode: 0o600, flag: "wx" });
        return plan;
      } catch (failure) {
        if ((failure as NodeJS.ErrnoException).code !== "EEXIST") throw failure;
      }
    }
  }

  /** Odczytuje plan bez wykonania; plan wykorzystany albo nieznany jest błędem. */
  peek<T>(id: string): Plan<T> {
    if (!/^plan-\d+$/.test(id)) throw new ToolError("plan_not_found", "Niepoprawny identyfikator planu: " + id + ".");
    if (existsSync(this.#path(id, true))) throw new ToolError("plan_used", "Plan " + id + " został już wykonany.", "Wykonaj podgląd ponownie.");
    if (!existsSync(this.#path(id))) throw new ToolError("plan_not_found", "Brak planu " + id + ".", "Wykonaj podgląd, aby otrzymać identyfikator planu.");
    return JSON.parse(readFileSync(this.#path(id), "utf8")) as Plan<T>;
  }

  /** Pliki planu, których stan różni się od stanu z chwili podglądu. */
  changed(plan: Plan<unknown>): string[] {
    return Object.entries(plan.files).filter(([path, print]) => fingerprint(path) !== print).map(([path]) => path);
  }

  /** Sprawdza plan bez wykonania: narzędzie, ważność i niezmienność plików. */
  inspect<T>(id: string, tool: string): Plan<T> {
    const plan = this.peek<T>(id);
    if (plan.tool !== tool) throw new ToolError("plan_mismatch", "Plan " + id + " należy do narzędzia " + plan.tool + ".");
    if (this.#host.clock.now() >= plan.expiresAt) throw new ToolError("plan_expired", "Plan " + id + " utracił ważność.", "Wykonaj podgląd ponownie.");
    const changed = this.changed(plan);
    if (changed.length > 0) throw new ToolError("plan_stale", "Plan " + id + " jest nieaktualny, pliki zmieniły się po podglądzie: " + changed.join(", ") + ".", "Wykonaj podgląd ponownie.");
    return plan;
  }

  /** Oznacza plan jako wykorzystany; plan wykorzystany wcześniej jest błędem. */
  consume(id: string): void {
    try {
      renameSync(this.#path(id), this.#path(id, true));
    } catch {
      throw new ToolError("plan_used", "Plan " + id + " został już wykonany.", "Wykonaj podgląd ponownie.");
    }
  }

  /** Wydaje plan do wykonania: sprawdza narzędzie, ważność i niezmienność plików, po czym oznacza plan jako wykorzystany. */
  redeem<T>(id: string, tool: string): Plan<T> {
    const plan = this.inspect<T>(id, tool);
    this.consume(id);
    return plan;
  }
}

export { PlanStore, fingerprint };
export type { Plan, PlanInput };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
