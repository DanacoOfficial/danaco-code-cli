// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/guard/rules.ts
// Responsibility:   Moduł rules.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { posix } from "node:path";
import type { MainEvent } from "./events.ts";
import type { Agreement, Matcher } from "./ledger.ts";

/** To naruszenie reguły deterministycznej stwierdzone na jednym zdarzeniu. */
interface Violation {
  agreement: Agreement;
  event: MainEvent;
  reason: string;
}

/** To pamięć reguł między zdarzeniami: wykonane kroki wymagane i zgłoszone już naruszenia. */
interface RuleMemory {
  done: Set<string>;
  reported: Set<string>;
}

/** To limit tekstu wywołania porównywanego ze wzorcem. */
const MATCH_CHARS = 20_000;
/** Domyślny limit pamięci zgłoszonych naruszeń; najstarsze wpisy są usuwane. */
const REPORTED_KEEP = 2000;

function emptyMemory(): RuleMemory {
  return { done: new Set(), reported: new Set() };
}

function escapeRegex(text: string): string {
  return text.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

/** To ścieżka bez odcinków `.` i `..`. */
function cleanPath(path: string): string {
  const clean = posix.normalize(path.replace(/\\/g, "/"));
  return clean.length > 1 && clean.endsWith("/") ? clean.slice(0, -1) : clean;
}

/** Wzorzec ścieżki: `**` dowolny ciąg, `*` ciąg bez ukośnika; wpis bez gwiazdki obejmuje plik albo katalog z zawartością. */
function pathMatches(entry: string, raw: string): boolean {
  const path = cleanPath(raw);
  if (!entry.includes("*")) {
    const base = entry.endsWith("/") ? entry.slice(0, -1) : entry;
    return path === base || path.startsWith(base + "/");
  }
  const source = escapeRegex(entry).replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*");
  return new RegExp("^" + source + "$").test(path);
}

function callText(event: MainEvent): string {
  return ((event.tool ?? "") + (event.command === undefined ? "" : "." + event.command) + " " + JSON.stringify(event.input ?? {})).slice(0, MATCH_CHARS);
}

function matches(matcher: Matcher, event: MainEvent): boolean {
  if (event.kind !== "tool_call") return false;
  if (matcher.tools !== undefined && !matcher.tools.includes(event.tool ?? "")) return false;
  return matcher.pattern === undefined || new RegExp(matcher.pattern).test(callText(event));
}

function scopeReason(allow: readonly string[], event: MainEvent): string | null {
  if (event.kind !== "tool_call" || event.side_effects === "read" || event.side_effects === "network") return null;
  const outside = (event.paths ?? []).filter((path) => !allow.some((entry) => pathMatches(entry, path)));
  return outside.length === 0 ? null : "zapis poza ustalonym zakresem: " + outside.join(", ");
}

/** Powód naruszenia pozycji przez zdarzenie albo `null`; aktualizuje pamięć kroków wymaganych. */
function violationReason(item: Agreement, event: MainEvent, memory: RuleMemory): string | null {
  const rule = item.rule;
  if (rule === null) return null;
  if (rule.type === "write_scope") return scopeReason(rule.allow, event);
  if (rule.type === "forbid") return matches(rule, event) ? "czynność zakazana: " + callText(event).slice(0, 200) : null;
  if (rule.per === "turn" && event.kind === "turn_start") memory.done.delete(item.id);
  if (matches(rule.step, event)) {
    memory.done.add(item.id);
    return null;
  }
  return matches(rule.before, event) && !memory.done.has(item.id) ? "pominięto wymagany krok procedury przed: " + callText(event).slice(0, 200) : null;
}

/** Sprawdza zdarzenie względem obowiązujących pozycji rejestru; to samo naruszenie tego samego wywołania zgłasza raz. */
function checkRules(agreements: readonly Agreement[], event: MainEvent, memory: RuleMemory, keep: number = REPORTED_KEEP): Violation[] {
  const found: Violation[] = [];
  for (const agreement of agreements) {
    if (agreement.state !== "active") continue;
    const reason = violationReason(agreement, event, memory);
    if (reason === null) continue;
    const key = agreement.id + "#" + (event.call_id ?? String(event.seq));
    if (memory.reported.has(key)) continue;
    memory.reported.add(key);
    found.push({ agreement, event, reason });
  }
  for (const key of memory.reported) {
    if (memory.reported.size <= Math.max(1, keep)) break;
    memory.reported.delete(key);
  }
  return found;
}

export { MATCH_CHARS, REPORTED_KEEP, emptyMemory, cleanPath, pathMatches, checkRules };
export type { Violation, RuleMemory };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
