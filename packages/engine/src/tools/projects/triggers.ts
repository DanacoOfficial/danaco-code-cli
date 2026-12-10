// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/projects/triggers.ts
// Responsibility:   Wyzwalacze zdalne (webhooki): magazyn wyzwalaczy, przebiegów i logów, podpis HMAC-SHA256, handler HTTP dla Bun.serve oraz narzędzie modelu RemoteTrigger.
// Dependencies:     moduły tool, tools/conversation/common; biblioteka standardowa (node:crypto, node:fs, node:path).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { conversationResult, enumField, textField } from "../conversation/common.ts";

const REMOTE_TRIGGER = "RemoteTrigger";
const TRIGGERS_FILE = "triggers.json";
const RUNS_FILE = "runs.jsonl";
const LOGS_DIRECTORY = "logs";
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const MAX_PAYLOAD_BYTES = 256 * 1024;
const SIGNATURE_HEADER = "x-danaco-signature";
const TIMESTAMP_HEADER = "x-danaco-timestamp";
const MAX_SKEW_MS = 5 * 60_000;

/** Wyzwalacz: nazwa, polecenie dla modelu, sekret podpisu i stan. */
interface Trigger {
  id: string;
  name: string;
  prompt: string;
  secret: string;
  enabled: boolean;
  createdAt: number;
  lastRunAt: number | null;
  runs: number;
}

/** Przebieg wyzwalacza: źródło, stan i plik logu. */
interface TriggerRun {
  id: string;
  trigger: string;
  source: "webhook" | "manual";
  state: "delivered" | "rejected" | "failed";
  reason: string;
  at: number;
  log: string;
}

/** Odbiorca wyzwolenia: dostarcza polecenie z ładunkiem do sesji (skrzynka odbiorcza, nowa tura). */
type TriggerDispatch = (trigger: Trigger, run: TriggerRun, payload: string) => Promise<void> | void;

function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = path + "." + randomBytes(4).toString("hex") + ".tmp";
  writeFileSync(temporary, text);
  renameSync(temporary, path);
}

/** Podpis HMAC-SHA256 treści `<timestamp>.<body>` w postaci `sha256=<hex>`. */
function signPayload(secret: string, timestamp: string, body: string): string {
  return "sha256=" + createHmac("sha256", secret).update(timestamp + "." + body).digest("hex");
}

function sameSignature(expected: string, received: string): boolean {
  const left = Buffer.from(expected);
  const right = Buffer.from(received);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Magazyn wyzwalaczy w katalogu głównym. */
class TriggerStore {
  readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  list(): Trigger[] {
    const path = join(this.root, TRIGGERS_FILE);
    if (!existsSync(path)) return [];
    return JSON.parse(readFileSync(path, "utf8")) as Trigger[];
  }

  #save(triggers: readonly Trigger[]): void {
    writeAtomic(join(this.root, TRIGGERS_FILE), JSON.stringify(triggers, null, 2) + "\n");
  }

  get(idOrName: string): Trigger {
    const found = this.list().find((trigger) => trigger.id === idOrName || trigger.name === idOrName);
    if (found === undefined) throw new ToolError("not_found", "No trigger " + idOrName + ".");
    return found;
  }

  create(name: string, prompt: string, now: number): Trigger {
    if (!NAME.test(name)) throw new ToolError("invalid_argument", "name must match [a-z0-9][a-z0-9-]{0,62}.");
    const triggers = this.list();
    if (triggers.some((trigger) => trigger.name === name)) throw new ToolError("exists", "Trigger " + name + " already exists.");
    const trigger: Trigger = { id: "trg-" + randomBytes(6).toString("hex"), name, prompt, secret: randomBytes(32).toString("hex"), enabled: true, createdAt: now, lastRunAt: null, runs: 0 };
    this.#save([...triggers, trigger]);
    return trigger;
  }

  update(id: string, change: Partial<Pick<Trigger, "prompt" | "enabled" | "secret" | "lastRunAt" | "runs">>): Trigger {
    const triggers = this.list();
    const index = triggers.findIndex((trigger) => trigger.id === id);
    if (index < 0) throw new ToolError("not_found", "No trigger " + id + ".");
    const updated = { ...(triggers[index] as Trigger), ...change };
    triggers[index] = updated;
    this.#save(triggers);
    return updated;
  }

  remove(id: string): void {
    const triggers = this.list();
    if (!triggers.some((trigger) => trigger.id === id)) throw new ToolError("not_found", "No trigger " + id + ".");
    this.#save(triggers.filter((trigger) => trigger.id !== id));
  }

  runs(trigger?: string, limit = 20): TriggerRun[] {
    const path = join(this.root, RUNS_FILE);
    if (!existsSync(path)) return [];
    const all = readFileSync(path, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as TriggerRun)
      .filter((run) => trigger === undefined || run.trigger === trigger);
    return all.slice(-limit).reverse();
  }

  log(runId: string): string {
    const run = this.runs(undefined, Number.MAX_SAFE_INTEGER).find((item) => item.id === runId);
    if (run === undefined) throw new ToolError("not_found", "No run " + runId + ".");
    return existsSync(run.log) ? readFileSync(run.log, "utf8") : "";
  }

  /** Zapisuje przebieg i jego log; licznik i czas ostatniego przebiegu dotyczą wyłącznie przebiegów doręczonych. */
  record(trigger: Trigger, source: TriggerRun["source"], state: TriggerRun["state"], reason: string, payload: string, now: number): TriggerRun {
    const id = "run-" + String(now) + "-" + randomBytes(3).toString("hex");
    const log = join(this.root, LOGS_DIRECTORY, id + ".log");
    writeAtomic(log, ["trigger: " + trigger.name + " (" + trigger.id + ")", "source: " + source, "state: " + state, "reason: " + (reason || "-"), "at: " + new Date(now).toISOString(), "", payload].join("\n") + "\n");
    const run: TriggerRun = { id, trigger: trigger.id, source, state, reason, at: now, log };
    mkdirSync(this.root, { recursive: true });
    appendFileSync(join(this.root, RUNS_FILE), JSON.stringify(run) + "\n");
    if (state === "delivered") this.update(trigger.id, { lastRunAt: now, runs: trigger.runs + 1 });
    return run;
  }

  /** Wyzwala przebieg: wyłączony wyzwalacz jest odrzucany, błąd odbiorcy daje przebieg `failed`. */
  async fire(trigger: Trigger, source: TriggerRun["source"], payload: string, dispatch: TriggerDispatch, now: number): Promise<TriggerRun> {
    if (!trigger.enabled) return this.record(trigger, source, "rejected", "trigger disabled", payload, now);
    const pending: TriggerRun = { id: "", trigger: trigger.id, source, state: "delivered", reason: "", at: now, log: "" };
    try {
      await dispatch(trigger, pending, payload);
    } catch (error) {
      return this.record(trigger, source, "failed", error instanceof Error ? error.message : String(error), payload, now);
    }
    return this.record(trigger, source, "delivered", "", payload, now);
  }
}

/**
 * Handler HTTP webhooków: `POST <prefix>/<nazwa>` z nagłówkami `X-Danaco-Timestamp` (ms) i
 * `X-Danaco-Signature: sha256=<HMAC(sekret, "<timestamp>.<body>")>`. Odpowiedzi: 202 przyjęto, 401 podpis,
 * 404 brak wyzwalacza, 405 metoda, 409 wyłączony, 413 za duży ładunek, 502 błąd odbiorcy.
 */
function createTriggerHandler(store: TriggerStore, dispatch: TriggerDispatch, options: { prefix?: string; now?: () => number } = {}): (request: Request) => Promise<Response> {
  const prefix = (options.prefix ?? "/triggers").replace(/\/+$/, "");
  const now = options.now ?? Date.now;
  const json = (status: number, body: Record<string, unknown>): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  return async (request) => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(prefix + "/")) return json(404, { error: "not_found" });
    if (request.method !== "POST") return json(405, { error: "method_not_allowed" });
    const name = decodeURIComponent(url.pathname.slice(prefix.length + 1));
    const trigger = store.list().find((item) => item.name === name);
    if (trigger === undefined) return json(404, { error: "not_found" });
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (declared > MAX_PAYLOAD_BYTES) return json(413, { error: "payload_too_large" });
    const body = await request.text();
    if (Buffer.byteLength(body) > MAX_PAYLOAD_BYTES) return json(413, { error: "payload_too_large" });
    const timestamp = request.headers.get(TIMESTAMP_HEADER) ?? "";
    const signature = request.headers.get(SIGNATURE_HEADER) ?? "";
    const at = Number(timestamp);
    if (!Number.isFinite(at) || Math.abs(now() - at) > MAX_SKEW_MS || !sameSignature(signPayload(trigger.secret, timestamp, body), signature)) {
      store.record(trigger, "webhook", "rejected", "invalid signature or timestamp", "", now());
      return json(401, { error: "invalid_signature" });
    }
    const run = await store.fire(trigger, "webhook", body, dispatch, now());
    if (run.state === "rejected") return json(409, { error: "trigger_disabled", run: run.id });
    if (run.state === "failed") return json(502, { error: "dispatch_failed", run: run.id });
    return json(202, { run: run.id });
  };
}

const ACTIONS = ["list", "get", "create", "update", "delete", "rotate_secret", "run", "runs", "logs"] as const;

/** Porty narzędzia RemoteTrigger. */
interface TriggerPorts {
  root(): string;
  dispatch: TriggerDispatch;
  /** Publiczny adres bazowy webhooków, gdy host go wystawia. */
  baseUrl?(): string | undefined;
}

function describe(trigger: Trigger, ports: TriggerPorts): string {
  const base = ports.baseUrl?.();
  return trigger.name + " (" + trigger.id + ") · " + (trigger.enabled ? "włączony" : "wyłączony") + " · przebiegi: " + String(trigger.runs) + (base === undefined ? "" : " · " + base.replace(/\/+$/, "") + "/" + trigger.name);
}

/** Widok wyzwalacza bez sekretu. */
function publicTrigger(trigger: Trigger): Omit<Trigger, "secret"> {
  const { secret: _secret, ...rest } = trigger;
  return rest;
}

async function runAction(action: (typeof ACTIONS)[number], input: Record<string, unknown>, context: ToolContext, ports: TriggerPorts): Promise<ToolResult> {
  const store = new TriggerStore(ports.root());
  const now = context.clock.now();
  const result = (text: string, data: unknown): ToolResult => conversationResult(REMOTE_TRIGGER + " " + action, [{ key: "akcja", value: action }], text, data);
  const permit = async (target: string): Promise<void> => {
    const decision = await context.permission({ tool: REMOTE_TRIGGER, sideEffects: "write", input, target });
    if (decision.behavior === "deny") throw new ToolError("permission_denied", decision.reason ?? "RemoteTrigger was denied.");
  };
  switch (action) {
    case "list": {
      const triggers = store.list();
      return result(triggers.length === 0 ? "Brak wyzwalaczy." : triggers.map((trigger) => describe(trigger, ports)).join("\n"), { triggers: triggers.map(publicTrigger) });
    }
    case "get": {
      const trigger = store.get(textField(input, "trigger", { required: true }));
      return result(describe(trigger, ports) + "\npolecenie: " + trigger.prompt, publicTrigger(trigger));
    }
    case "create": {
      const name = textField(input, "name", { required: true, max: 63 });
      await permit(name);
      const trigger = store.create(name, textField(input, "prompt", { required: true, max: 4000 }), now);
      const text = "Wyzwalacz utworzony: " + describe(trigger, ports) + ".\nSekret podpisu (pokazywany jednorazowo): " + trigger.secret + "\nWywołanie: POST /triggers/" + trigger.name + " z nagłówkami X-Danaco-Timestamp (ms) i X-Danaco-Signature: sha256=HMAC_SHA256(sekret, \"<timestamp>.<treść>\").";
      return result(text, { ...publicTrigger(trigger), secret: trigger.secret });
    }
    case "update": {
      const trigger = store.get(textField(input, "trigger", { required: true }));
      await permit(trigger.name);
      const change: Partial<Trigger> = {};
      if (input["prompt"] !== undefined) change.prompt = textField(input, "prompt", { required: true, max: 4000 });
      if (typeof input["enabled"] === "boolean") change.enabled = input["enabled"];
      const updated = store.update(trigger.id, change);
      return result("Wyzwalacz zmieniony: " + describe(updated, ports) + ".", publicTrigger(updated));
    }
    case "delete": {
      const trigger = store.get(textField(input, "trigger", { required: true }));
      await permit(trigger.name);
      store.remove(trigger.id);
      return result("Wyzwalacz usunięty: " + trigger.name + ".", { id: trigger.id });
    }
    case "rotate_secret": {
      const trigger = store.get(textField(input, "trigger", { required: true }));
      await permit(trigger.name);
      const updated = store.update(trigger.id, { secret: randomBytes(32).toString("hex") });
      return result("Nowy sekret podpisu " + trigger.name + " (pokazywany jednorazowo): " + updated.secret, { id: trigger.id, secret: updated.secret });
    }
    case "run": {
      const trigger = store.get(textField(input, "trigger", { required: true }));
      await permit(trigger.name);
      const run = await store.fire(trigger, "manual", textField(input, "payload", { max: MAX_PAYLOAD_BYTES }), ports.dispatch, now);
      return { ...result("Przebieg " + run.id + ": " + run.state + (run.reason === "" ? "" : " (" + run.reason + ")") + ".", run), ...(run.state === "delivered" ? {} : { isError: true }) };
    }
    case "runs": {
      const raw = textField(input, "trigger");
      const runs = store.runs(raw === "" ? undefined : store.get(raw).id, typeof input["limit"] === "number" ? Math.min(100, Math.max(1, Math.trunc(input["limit"]))) : 20);
      return result(runs.length === 0 ? "Brak przebiegów." : runs.map((run) => run.id + " · " + new Date(run.at).toISOString() + " · " + run.source + " · " + run.state + (run.reason === "" ? "" : " · " + run.reason)).join("\n"), { runs });
    }
    case "logs": {
      const id = textField(input, "run_id", { required: true });
      return result(store.log(id), { run: id });
    }
  }
}

function createRemoteTriggerTool(ports: TriggerPorts): ToolDefinition {
  return {
    name: REMOTE_TRIGGER,
    title: "Wyzwalacze zdalne",
    description:
      "Zarządza wyzwalaczami zdalnymi (webhookami), które uruchamiają polecenie w sesji po podpisanym żądaniu HTTP, oraz ich przebiegami i logami.\n\n" +
      "# Instrukcje\n" +
      "- action: list, get, create (name, prompt), update (prompt, enabled), delete, rotate_secret, run (ręczne wyzwolenie z payload), runs (historia, limit), logs (run_id).\n" +
      "- trigger to identyfikator albo nazwa; name w postaci [a-z0-9-]; sekret podpisu jest pokazywany tylko przy create i rotate_secret.\n" +
      "- Żądanie webhooka: POST /triggers/<name>, nagłówki X-Danaco-Timestamp (ms, odchyłka do 5 min) i X-Danaco-Signature: sha256=HMAC-SHA256(sekret, \"<timestamp>.<treść>\"); ładunek do 256 KiB.\n" +
      "- Przebieg doręczony trafia do skrzynki sesji jako powiadomienie z poleceniem wyzwalacza i ładunkiem.\n\n" +
      "NIE należy ujawniać sekretu poza odpowiedzią dla użytkownika ani tworzyć wyzwalaczy bez jego prośby.\n\n" +
      "Przykład: action „create”, name „deploy-done”, prompt „Sprawdź wynik wdrożenia i zgłoś błędy.”.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: [...ACTIONS], description: "Działanie." },
        trigger: { type: "string", description: "Identyfikator albo nazwa wyzwalacza." },
        name: { type: "string", description: "Nazwa nowego wyzwalacza." },
        prompt: { type: "string", description: "Polecenie wykonywane po wyzwoleniu." },
        enabled: { type: "boolean", description: "Włączenie albo wyłączenie (update)." },
        payload: { type: "string", description: "Ładunek ręcznego przebiegu (run)." },
        run_id: { type: "string", description: "Identyfikator przebiegu (logs)." },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "Liczba przebiegów (runs). Domyślnie 20." },
      },
      required: ["action"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    async run(input, context) {
      return runAction(enumField(input, "action", ACTIONS), input, context, ports);
    },
  };
}

export { MAX_PAYLOAD_BYTES, REMOTE_TRIGGER, SIGNATURE_HEADER, TIMESTAMP_HEADER, TriggerStore, createRemoteTriggerTool, createTriggerHandler, signPayload };
export type { Trigger, TriggerDispatch, TriggerPorts, TriggerRun };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
