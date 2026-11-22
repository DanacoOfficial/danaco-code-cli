// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: narzędzie TaskUpdate programu zadań.
// Odpowiedzialność: moduł zmienia zadania pojedynczo i wsadowo, prowadzi dwuetapowe usunięcie z planem
// i kontrolą skutków dla zadań powiązanych, przywraca zadania z kosza sesji oraz egzekwuje wymóg
// aktualnego dowodu przy zamknięciu zadania ze sprawdzalnym kryterium ukończenia.
// Zależności: moduł korzysta z warstwy narzędzi natywnych, warstwy bezpieczeństwa oraz modułów input,
// model, mutations, render, runtime i store.

import { ToolError, defineCommandTool } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { openSafety } from "../safety/index.ts";
import { OUTPUT, UPDATE_FIELDS, idList, idProperty, normalizeUpdate, targetIds } from "./input.ts";
import type { Raw } from "./input.ts";
import { TOOL_UPDATE, hashed } from "./model.ts";
import type { DoneWhen, StoreState, TaskRecord } from "./model.ts";
import { applyDelete, applyRestore, applyUpdate, deleteImpact, impactLine } from "./mutations.ts";
import type { DeleteImpact, UpdateChange, UpdateOutcome, UpdatedItem } from "./mutations.ts";
import { doneWhenText } from "./render.ts";
import { finish, limitsOf, openStore, optionalService, withEvent } from "./runtime.ts";
import type { EvidenceItem, VerifyService } from "./runtime.ts";
import type { TaskStore } from "./store.ts";

const ALARM = "!!! ALARM";

function changeOf(raw: Raw): UpdateChange {
  const change: UpdateChange = { ids: targetIds(raw), fields: normalizeUpdate(raw) };
  if (typeof raw["expect_rev"] === "number") change.expect_rev = raw["expect_rev"];
  return change;
}

/** Zbiera zmianę główną wywołania i elementy wsadu `updates` w jedną listę transakcji. */
function collectChanges(input: Raw): UpdateChange[] {
  const main = changeOf(input);
  const hasFields = Object.keys(main.fields).length > 0;
  if (hasFields && main.ids.length === 0) throw new ToolError("invalid_argument", "Podaj taskId albo ids zmienianych zadań.");
  const changes = hasFields ? [main] : [];
  for (const item of (input["updates"] as Raw[] | undefined) ?? []) {
    const change = changeOf(item);
    if (change.ids.length === 0) throw new ToolError("invalid_argument", "Każdy element updates wymaga taskId albo ids.");
    if (item["status"] === "deleted") throw new ToolError("invalid_argument", "Usunięcie nie łączy się z wsadem updates.", "Użyj action=plan z numerami zadań.");
    changes.push(change);
  }
  if (changes.length === 0) throw new ToolError("invalid_argument", "Brak zmian do wykonania.", "Podaj pola do zmiany albo wsad updates.");
  return changes;
}

function evidenceMatches(item: EvidenceItem, criterion: Exclude<DoneWhen, string>): boolean {
  if ("command" in criterion) return item.command === criterion.command;
  return item.id === criterion.evidence || item.name === criterion.evidence || item.claim === criterion.evidence;
}

function evidenceGap(items: readonly EvidenceItem[], criterion: Exclude<DoneWhen, string>): string | null {
  const matching = items.filter((item) => evidenceMatches(item, criterion));
  if (matching.some((item) => item.passed && item.fresh)) return null;
  if (matching.length === 0) return "brak";
  return matching.some((item) => item.passed) ? "nieaktualny" : "niezaliczony";
}

/** Zadania zamykane tą zmianą, których kryterium ukończenia jest sprawdzalne maszynowo. */
function checkableClosures(state: StoreState, changes: readonly UpdateChange[]): Array<[TaskRecord, Exclude<DoneWhen, string>]> {
  const found: Array<[TaskRecord, Exclude<DoneWhen, string>]> = [];
  for (const change of changes) {
    if (change.fields.status !== "completed") continue;
    for (const id of change.ids) {
      const task = state.tasks[id];
      const criterion = change.fields.done_when ?? task?.done_when;
      if (task !== undefined && task.status !== "completed" && typeof criterion === "object") found.push([task, criterion]);
    }
  }
  return found;
}

/**
 * Kontrola dowodów: zamknięcie zadania ze sprawdzalnym `done_when` wymaga aktualnego, zaliczonego dowodu
 * z usługi `verify`. Brak usługi pomija kontrolę z notą; Operator wyłącza ją ustawieniem REQUIRE_EVIDENCE.
 */
async function requireEvidence(context: ToolContext, store: TaskStore, changes: readonly UpdateChange[]): Promise<string[]> {
  if (!store.settings.requireEvidence) return [];
  const closures = checkableClosures(store.read(), changes);
  if (closures.length === 0) return [];
  const verify = optionalService<VerifyService>(context, "verify");
  if (verify === null) return ["dowody niesprawdzone (brak usługi verify): " + hashed(closures.map(([task]) => task.id))];
  const gaps: string[] = [];
  for (const [task, criterion] of closures) {
    const gap = evidenceGap(await verify.evidence(task.id), criterion);
    if (gap !== null) gaps.push("#" + task.id + " — " + doneWhenText(criterion) + " (" + gap + ")");
  }
  if (gaps.length > 0) throw new ToolError("evidence_missing", "Zamknięcie wymaga aktualnego dowodu: " + gaps.join("; ") + ".", "Zapisz dowód (EvidenceRecord) i ponów wywołanie.");
  return [];
}

function itemTail(item: UpdatedItem): string {
  if (item.from !== undefined && item.to !== undefined) {
    const others = item.fields.filter((field) => field !== "status");
    return item.from + "→" + item.to + (others.length > 0 ? " " + others.join(",") : "");
  }
  if (item.fields.length > 0) return item.fields.join(",");
  return item.commented === true ? "komentarz" : "bez zmian";
}

/** Potwierdzenie zmiany: `#12 in_progress→completed; odblokowane: #13 #14`; zadania o tej samej zmianie w jednym wierszu. */
function updateLines(outcome: UpdateOutcome, showUnblocked: boolean): string[] {
  const groups = new Map<string, string[]>();
  for (const item of outcome.updated) groups.set(itemTail(item), [...(groups.get(itemTail(item)) ?? []), item.id]);
  const lines = [...groups.entries()].map(([tail, ids]) => hashed(ids) + " " + tail);
  if (showUnblocked && outcome.unblocked.length > 0) lines[lines.length - 1] += "; odblokowane: " + hashed(outcome.unblocked);
  return lines;
}

function planLines(state: StoreState, impact: DeleteImpact, planId: string): string[] {
  const lines: string[] = [];
  const outside = [...impact.dependents, ...impact.children];
  if (outside.length > 0) lines.push(ALARM + ": usunięcie zmieni zadania spoza celu — " + impactLine(impact) + ". Wykonanie wymaga intended z tymi numerami.");
  lines.push(planId + " usunięcie " + String(impact.ids.length) + ": " + impact.ids.map((id) => "#" + id + " " + (state.tasks[id] as TaskRecord).subject).join("; "));
  if (impact.mentions.length > 0) lines.push("pozostaną wzmianki o usuwanych numerach w: " + hashed(impact.mentions));
  lines.push("wykonanie: TaskUpdate action=apply plan_id=" + planId + (outside.length > 0 ? " intended=[" + outside.join(",") + "]" : ""));
  return lines;
}

/** Pierwszy krok usunięcia: plan z wykazem zadań tracących zależność; niczego nie zmienia. */
function planDelete(input: Raw, context: ToolContext): ToolResult {
  const ids = targetIds(input);
  if (ids.length === 0) throw new ToolError("invalid_argument", "Podaj taskId albo ids usuwanych zadań.");
  const state = openStore(context).read();
  const impact = deleteImpact(state, ids);
  const plan = openSafety(context).plans.create({ tool: TOOL_UPDATE, kind: "delete", summary: "usunięcie zadań " + hashed(ids), files: [], payload: impact });
  return finish(input["format"], planLines(state, impact, plan.id), { plan_id: plan.id, ...impact });
}

function staleError(planId: string): ToolError {
  return new ToolError("plan_stale", "Plan " + planId + " jest nieaktualny: zadania zmieniły się po podglądzie.", "Wykonaj podgląd ponownie (action=plan).");
}

function currentImpact(state: StoreState, planned: DeleteImpact, planId: string): DeleteImpact {
  if (planned.ids.some((id) => state.tasks[id] === undefined)) throw staleError(planId);
  const current = deleteImpact(state, planned.ids);
  if (JSON.stringify(current.revs) !== JSON.stringify(planned.revs)) throw staleError(planId);
  return current;
}

/** Plan usunięcia zadań o podanym identyfikatorze; plan innego narzędzia albo rodzaju jest odrzucany przed użyciem danych. */
function plannedImpact(safety: ReturnType<typeof openSafety>, planId: string): DeleteImpact {
  const plan = safety.plans.peek<DeleteImpact>(planId);
  if (plan.tool !== TOOL_UPDATE || plan.kind !== "delete") throw new ToolError("plan_mismatch", "Plan " + planId + " należy do narzędzia " + plan.tool + ".", "Plan usunięcia zadań tworzy TaskUpdate action=plan.");
  return plan.payload;
}

function alarmResult(impact: DeleteImpact, unconfirmed: readonly string[]): ToolResult {
  const outside = [...impact.dependents, ...impact.children];
  return { text: ALARM + ": wstrzymano, " + impactLine(impact) + ". Niepotwierdzone: " + hashed(unconfirmed) + "; ponów z intended=[" + outside.join(",") + "].", isError: true, data: { blocked: true, unconfirmed } };
}

function deletedLines(impact: DeleteImpact, operation: string | null, unblocked: readonly string[]): string[] {
  const mark = operation === null ? "" : " (" + operation + ")";
  const lines = ["usunięto " + hashed(impact.ids) + mark + (unblocked.length > 0 ? "; odblokowane: " + hashed(unblocked) : "")];
  if (impact.mentions.length > 0) lines.push("pozostały wzmianki o usuniętych numerach w: " + hashed(impact.mentions));
  lines.push("cofnięcie: TaskUpdate action=restore ids=[" + impact.ids.join(",") + "]" + (operation === null ? "" : " albo Undo " + operation));
  return lines;
}

/** Drugi krok usunięcia: kontrola planu, alarmu i zgody, potem przeniesienie do kosza jako operacja cofalna przez `Undo`. */
async function applyPlan(input: Raw, context: ToolContext): Promise<ToolResult> {
  const planId = String(input["plan_id"]);
  const safety = openSafety(context);
  const store = openStore(context);
  const impact = currentImpact(store.read(), plannedImpact(safety, planId), planId);
  const confirmed = new Set(targetIds({ ids: input["intended"] ?? [] }));
  const unconfirmed = [...impact.dependents, ...impact.children].filter((id) => !confirmed.has(id));
  if (unconfirmed.length > 0) return alarmResult(impact, unconfirmed);
  const decision = await context.permission({ tool: TOOL_UPDATE, sideEffects: "write", input, target: "zadania " + hashed(impact.ids) });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na usunięcie zadań" + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
  safety.plans.redeem<DeleteImpact>(planId, TOOL_UPDATE);
  let operation: string | null = null;
  const outcome = store.mutate(
    (state, now) => applyDelete(state, impact.ids, planId, limitsOf(store), now),
    (path, text) => {
      const transaction = safety.changes.begin({ summary: "usunięcie zadań " + hashed(impact.ids), tool: TOOL_UPDATE });
      transaction.write(path, text);
      operation = transaction.commit()?.id ?? null;
    },
  );
  context.audit({ event: "task_delete", ids: impact.ids, plan: planId, operation });
  const lines = deletedLines(impact, operation, outcome.value);
  const data = { deleted: impact.ids, unblocked: outcome.value, operation, mentions: impact.mentions, rev: outcome.state.rev };
  return withEvent(finish(input["format"], input["verbosity"] === "quiet" ? lines.slice(0, 1) : lines, data, outcome.warnings), store, "delete", impact.ids, outcome.state.rev);
}

async function restore(input: Raw, context: ToolContext): Promise<ToolResult> {
  const ids = targetIds(input);
  if (ids.length === 0) throw new ToolError("invalid_argument", "Podaj taskId albo ids zadań z kosza.");
  const store = openStore(context);
  const outcome = store.mutate((state, now) => applyRestore(state, ids, limitsOf(store), now));
  context.audit({ event: "task_restore", ids });
  return withEvent(finish(input["format"], ["przywrócono " + hashed(outcome.value)], { restored: outcome.value, rev: outcome.state.rev }, outcome.warnings), store, "restore", outcome.value, outcome.state.rev);
}

async function update(input: Raw, context: ToolContext): Promise<ToolResult> {
  if (input["status"] === "deleted") {
    if (input["updates"] !== undefined) throw new ToolError("invalid_argument", "Usunięcie nie łączy się z wsadem updates.", "Użyj action=plan z numerami zadań.");
    return planDelete(input, context);
  }
  const changes = collectChanges(input);
  const store = openStore(context);
  const notes = await requireEvidence(context, store, changes);
  const outcome = store.mutate((state, now) => applyUpdate(state, changes, limitsOf(store), now));
  const lines = updateLines(outcome.value, store.settings.autoUnblock);
  const data = { updated: outcome.value.updated, unblocked: outcome.value.unblocked, rev: outcome.state.rev };
  const result = finish(input["format"], input["verbosity"] === "quiet" ? lines.slice(0, 1) : lines, data, [...notes, ...outcome.warnings]);
  return outcome.changed ? withEvent(result, store, "update", outcome.value.updated.map((item) => item.id), outcome.state.rev) : result;
}

const TARGETS = {
  taskId: idProperty("Numer zadania (do 9 cyfr). Domyślnie brak (wymagany, gdy ids i updates są pominięte)."),
  ids: idList("Dodatkowe numery zadań objętych tym samym poleceniem. Domyślnie brak."),
};

/**
 * Definicja narzędzia TaskUpdate, które zmienia status, pola i zależności zadań sesji oraz zwraca potwierdzenie z listą odblokowanych zadań. Usunięcie zadania wymaga planu zwracanego w pierwszym kroku. Błędy argumentów są zgłaszane jako `ToolError`, a efektem ubocznym jest zapis zmian w magazynie sesji.
 */
const taskUpdate = defineCommandTool({
  name: TOOL_UPDATE,
  description:
    "Zmienia status, pola i zależności zadań sesji; potwierdzenie ma postać `#12 in_progress→completed; odblokowane: #13 #14`. " +
    "ids stosuje tę samą zmianę do wielu zadań, updates wykonuje różne zmiany wielu zadań jako jedną transakcję (wszystko albo nic); cykl zależności jest odrzucany. " +
    "Zamknięcie zadania ze sprawdzalnym done_when wymaga aktualnego dowodu. " +
    "Usunięcie ma dwa kroki: action=plan (albo status=deleted) zwraca plan i wykaz zadań tracących zależność, action=apply z plan_id przenosi zadania do kosza sesji; action=restore albo Undo je przywraca. " +
    "Do tworzenia zadań służy TaskCreate. Nie zamykaj zadania bez wykonania jego kryterium i nie zmieniaj zadań innych agentów.",
  sideEffects: "write",
  defaultCommand: "update",
  shared: { ...OUTPUT },
  commands: {
    update: {
      description: "zmiana pól, statusu i zależności",
      properties: {
        ...TARGETS,
        ...UPDATE_FIELDS,
        updates: {
          type: "array",
          minItems: 1,
          maxItems: 200,
          items: { type: "object", properties: { ...TARGETS, ...UPDATE_FIELDS }, additionalProperties: false },
          description: "Wsad różnych zmian wielu zadań: elementy z taskId albo ids i polami jak w zmianie pojedynczej; wykonywany jako jedna transakcja. Domyślnie brak.",
        },
      },
      run: update,
    },
    plan: { description: "podgląd usunięcia zadań z identyfikatorem planu", sideEffects: "read", properties: { ...TARGETS }, run: (input, context) => Promise.resolve(planDelete(input, context)) },
    apply: {
      description: "wykonanie planu usunięcia",
      properties: {
        plan_id: { type: "string", pattern: "^plan-[0-9]+$", description: "Identyfikator planu z polecenia plan. Domyślnie brak (wymagany)." },
        intended: idList("Numery zadań spoza celu, których zmianę (utratę zależności albo zadania nadrzędnego) potwierdzasz jako zamierzoną. Domyślnie brak."),
      },
      required: ["plan_id"],
      run: applyPlan,
    },
    restore: { description: "przywrócenie zadań z kosza sesji", properties: { ...TARGETS }, run: restore },
  },
});

export { taskUpdate };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
