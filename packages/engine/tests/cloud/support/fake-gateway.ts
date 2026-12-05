// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cloud/support/fake-gateway.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Tymczasowa lokalna usługa zgodna z zapisaną umową ścieżek bramy danaco-code. Usługa trzyma stan w pamięci i obsługuje środowiska, sesje, programy wykonawcze oraz kanały urządzeń, dzięki czemu testy sprawdzają Code CLI bez prawdziwej bramy. Każde żądanie wymaga nagłówka Authorization z tokenem testowym.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Ten interfejs opisuje środowisko przechowywane przez usługę. */
interface FakeEnvironment {
  id: string;
  kind: "danaco_cloud" | "device";
  name: string;
  description: string;
  machine: string | null;
  state: string;
}

/** Ten interfejs opisuje sesję przechowywaną przez usługę razem z jej zdarzeniami i wejściem programu wykonawczego. */
interface FakeSession {
  id: string;
  environmentId: string;
  environmentKind: string;
  title: string;
  status: string;
  createdAt: string;
  events: { seq: number; kind: string; payload: Record<string, unknown> }[];
  inputs: { seq: number; row: Record<string, unknown> }[];
  config: Record<string, unknown>;
  assigned: boolean;
  messageIds: Set<string>;
  presence: Map<string, Record<string, unknown>>;
  history: { role: string; content: unknown }[];
  workerStates: string[];
  heartbeats: number;
}

/** Ten interfejs opisuje kanał urządzenia przechowywany przez usługę. */
interface FakeChannel {
  id: string;
  name: string;
  environmentId: string;
  state: string;
  platform: string;
  localSessions: unknown[];
  commands: Record<string, unknown>[];
  acks: { commandId: string; status: string; reason?: string }[];
}

/** Ten interfejs opisuje program wykonawczy zarejestrowany w usłudze. */
interface FakeRunner {
  id: string;
  environmentId: string;
  capacity: number;
  registration: Record<string, unknown>;
  released: { sessionId: string; outcome: string; exitCode: number }[];
  failures: { sessionId: string; reason: string; kind: string }[];
  deregistered: boolean;
}

/** Ta funkcja zwraca odpowiedź JSON o podanym kodzie. */
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** Ta funkcja zwraca odpowiedź z kopertą błędu bramy. */
function failure(status: number, type: string, message: string): Response {
  return json({ error: { type, message } }, status);
}

/** Ta funkcja czeka na spełnienie warunku nie dłużej niż podaną liczbę milisekund. */
async function waitUntil(condition: () => boolean, waitMs: number): Promise<void> {
  const deadline = Date.now() + waitMs;
  while (!condition() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
}

/** Ta klasa opisuje usługę zgodną z umową ścieżek bramy danaco-code. */
class FakeGateway {
  readonly token = "token-testowy";
  readonly environments: FakeEnvironment[] = [];
  readonly sessions = new Map<string, FakeSession>();
  readonly runners = new Map<string, FakeRunner>();
  readonly channels = new Map<string, FakeChannel>();
  readonly requests: { method: string; path: string }[] = [];
  readonly disabledPrefixes = new Set<string>();
  defaultEnvironmentId: string | undefined;
  resetAfterRelease = false;
  #server: ReturnType<typeof Bun.serve> | undefined;
  #counter = 0;

  /** Ta metoda uruchamia usługę na wolnym porcie i zwraca jej adres bazowy. */
  start(): string {
    this.#server = Bun.serve({ port: 0, fetch: (request) => this.#handle(request) });
    return `http://127.0.0.1:${this.#server.port}`;
  }

  /** Ta metoda zatrzymuje usługę. */
  async stop(): Promise<void> {
    await this.#server?.stop(true);
  }

  /** Ta metoda zwraca kolejny identyfikator z podanym przedrostkiem. */
  nextId(prefix: string): string {
    this.#counter += 1;
    return `${prefix}${String(this.#counter).padStart(4, "0")}abcd`;
  }

  /** Ta metoda dodaje środowisko chmury Danaco. */
  addCloudEnvironment(id: string, name: string, machine: string, isDefault = false): void {
    this.environments.push({ id, kind: "danaco_cloud", name, description: `Maszyna ${machine}`, machine, state: "available" });
    if (isDefault) this.defaultEnvironmentId = id;
  }

  /** Ta metoda dopisuje zdarzenie do sesji i zwraca jego numer. */
  #event(session: FakeSession, kind: string, payload: Record<string, unknown>): number {
    const seq = session.events.length + 1;
    session.events.push({ seq, kind, payload });
    return seq;
  }

  /** Ta metoda dopisuje wiersz wejścia programu wykonawczego sesji. */
  #input(session: FakeSession, row: Record<string, unknown>): void {
    session.inputs.push({ seq: session.inputs.length + 1, row });
  }

  #sessionWire(session: FakeSession): Record<string, unknown> {
    return {
      id: session.id,
      environment_id: session.environmentId,
      environment_kind: session.environmentKind,
      title: session.title,
      status: session.status,
      created_at: session.createdAt,
      updated_at: new Date().toISOString(),
      last_event_seq: session.events.length,
    };
  }

  #environmentWire(environment: FakeEnvironment): Record<string, unknown> {
    return { ...environment, is_default: environment.id === this.defaultEnvironmentId };
  }

  async #handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    this.requests.push({ method: request.method, path });
    for (const prefix of this.disabledPrefixes) if (path.startsWith(prefix)) return new Response("Not Found", { status: 404 });
    if (request.headers.get("Authorization") !== `Bearer ${this.token}`) return failure(401, "authentication_error", "Brak ważnego tokenu.");
    const body = request.method === "GET" || request.method === "DELETE" ? {} : ((await request.json().catch(() => ({}))) as Record<string, unknown>);
    const query = url.searchParams;
    const parts = path.split("/").filter((part) => part !== "");
    if (parts[0] !== "v1" || parts[1] !== "code") return new Response("Not Found", { status: 404 });
    const [, , area, id, sub, extra, last] = parts;
    if (area === "environments") return this.#environments(request.method, id, body);
    if (area === "sessions") return this.#sessions(request.method, id, sub, extra, last, body, query);
    if (area === "runners") return this.#runners(request.method, id, sub, extra, last, body);
    if (area === "channels") return this.#channelRoutes(request.method, id, sub, extra, last, body);
    return new Response("Not Found", { status: 404 });
  }

  #environments(method: string, id: string | undefined, body: Record<string, unknown>): Response {
    if (method === "GET" && id === undefined) return json({ data: this.environments.map((environment) => this.#environmentWire(environment)), default_environment_id: this.defaultEnvironmentId ?? null });
    if (method === "PUT" && id === "default") {
      const wanted = String(body["environment_id"] ?? "");
      if (!this.environments.some((environment) => environment.id === wanted)) return failure(404, "not_found", "Nie ma takiego środowiska.");
      this.defaultEnvironmentId = wanted;
      return json({ default_environment_id: wanted });
    }
    const found = this.environments.find((environment) => environment.id === id);
    if (method === "GET" && found !== undefined) return json(this.#environmentWire(found));
    return failure(404, "not_found", "Nie ma takiego środowiska.");
  }

  async #sessions(method: string, id: string | undefined, sub: string | undefined, extra: string | undefined, last: string | undefined, body: Record<string, unknown>, query: URLSearchParams): Promise<Response> {
    if (id === undefined) {
      if (method === "POST") return this.#createSession(body);
      return json({ data: [...this.sessions.values()].map((session) => this.#sessionWire(session)), next_cursor: null });
    }
    const session = this.sessions.get(id);
    if (session === undefined) return failure(404, "not_found", "Nie ma takiej sesji.");
    if (sub === undefined) return json(this.#sessionWire(session));
    const route = [sub, extra, last].filter((part) => part !== undefined).join("/");
    const wait = Number(query.get("wait_ms") ?? 0);
    const after = Number(query.get("after") ?? 0);
    if (route === "messages") {
      const messageId = String(body["client_message_id"] ?? "");
      const deduplicated = session.messageIds.has(messageId);
      if (!deduplicated) {
        session.messageIds.add(messageId);
        const text = String(body["text"] ?? "");
        this.#event(session, "input", { type: "user", message: { role: "user", content: text }, client_id: body["client_id"] });
        this.#input(session, { type: "user", message: { role: "user", content: text }, parent_tool_use_id: null, uuid: messageId });
        session.status = "running";
      }
      return json({ message_id: messageId, deduplicated });
    }
    if (route === "approvals") {
      const response: Record<string, unknown> = { behavior: body["behavior"] };
      if (body["updated_input"] !== undefined) response["updatedInput"] = body["updated_input"];
      if (body["message"] !== undefined) response["message"] = body["message"];
      this.#input(session, { type: "control_response", response: { subtype: "success", request_id: body["request_id"], response } });
      this.#event(session, "input", { type: "approval", request_id: body["request_id"], behavior: body["behavior"], client_id: body["client_id"] });
      return json({ delivered: true });
    }
    if (route === "interrupt") {
      this.#input(session, { type: "control_request", request_id: this.nextId("int"), request: { subtype: "interrupt" } });
      return json({ ok: true });
    }
    if (route === "archive") {
      session.status = "archived";
      this.#event(session, "state", { status: "archived" });
      this.#input(session, { type: "control_request", request_id: this.nextId("end"), request: { subtype: "end_session" } });
      return json({ ok: true });
    }
    if (route === "client/presence") {
      if (body["clear"] === true) session.presence.delete(String(body["client_id"]));
      else session.presence.set(String(body["client_id"]), body);
      return json({ ok: true });
    }
    if (route === "events") {
      await waitUntil(() => session.events.some((event) => event.seq > after), wait);
      return json({ data: session.events.filter((event) => event.seq > after), last_seq: session.events.length });
    }
    if (route === "teleport") return json({ session_id: session.id, title: session.title, cwd: "/projekt", model: "model-testowy", messages: session.history });
    if (route === "remote") return json({ session_id: session.id, environment_id: session.environmentId, ...session.config, environment_variables: { DANACO_TEST: "1" } });
    if (route === "worker/events") {
      for (const item of (body["events"] as { payload: Record<string, unknown> }[]) ?? []) this.#event(session, "output", item.payload);
      return json({ last_seq: session.events.length });
    }
    if (route === "worker/input") {
      await waitUntil(() => session.inputs.some((input) => input.seq > after), wait);
      return json({ data: session.inputs.filter((input) => input.seq > after), last_seq: session.inputs.length });
    }
    if (route === "worker") {
      const status = String(body["worker_status"]);
      session.workerStates.push(status);
      if (session.status !== "archived") session.status = status === "stopped" ? "idle" : status;
      return json({ ok: true });
    }
    if (route === "worker/heartbeat") {
      session.heartbeats += 1;
      return json({ ok: true });
    }
    return new Response("Not Found", { status: 404 });
  }

  #createSession(body: Record<string, unknown>): Response {
    const environment = this.environments.find((candidate) => candidate.id === body["environment_id"]);
    if (environment === undefined) return failure(404, "not_found", "Nie ma takiego środowiska.");
    const id = this.nextId("ses");
    const session: FakeSession = {
      id,
      environmentId: environment.id,
      environmentKind: environment.kind,
      title: String(body["title"] ?? ""),
      status: "pending",
      createdAt: new Date().toISOString(),
      events: [],
      inputs: [],
      config: {
        ...(body["cwd"] === undefined ? {} : { cwd: body["cwd"] }),
        ...(body["model"] === undefined ? {} : { model: body["model"] }),
        ...(body["permission_mode"] === undefined ? {} : { permission_mode: body["permission_mode"] }),
        ...(body["resume_local_session_id"] === undefined ? {} : { resume_local_session_id: body["resume_local_session_id"] }),
      },
      assigned: false,
      messageIds: new Set(),
      presence: new Map(),
      history: [],
      workerStates: [],
      heartbeats: 0,
    };
    this.sessions.set(id, session);
    if (typeof body["prompt"] === "string") {
      this.#event(session, "input", { type: "user", message: { role: "user", content: body["prompt"] }, client_id: body["client_id"] });
      this.#input(session, { type: "user", message: { role: "user", content: body["prompt"] }, parent_tool_use_id: null });
    }
    if (environment.kind === "device") {
      const channel = [...this.channels.values()].find((candidate) => candidate.environmentId === environment.id);
      channel?.commands.push({
        id: this.nextId("cmd"),
        type: "start_session",
        session_id: id,
        ...(body["cwd"] === undefined ? {} : { cwd: body["cwd"] }),
        ...(body["model"] === undefined ? {} : { model: body["model"] }),
        ...(body["permission_mode"] === undefined ? {} : { permission_mode: body["permission_mode"] }),
        ...(body["resume_local_session_id"] === undefined ? {} : { resume_local_session_id: body["resume_local_session_id"] }),
      });
    }
    return json(this.#sessionWire(session), 201);
  }

  async #runners(method: string, id: string | undefined, sub: string | undefined, extra: string | undefined, last: string | undefined, body: Record<string, unknown>): Promise<Response> {
    if (id === "register" && method === "POST") {
      const environmentId = typeof body["environment_id"] === "string" ? body["environment_id"] : this.environments.find((environment) => environment.kind === "danaco_cloud")?.id;
      if (environmentId === undefined) return failure(404, "not_found", "Nie ma środowiska chmury.");
      const runner: FakeRunner = { id: this.nextId("run"), environmentId, capacity: 0, registration: body, released: [], failures: [], deregistered: false };
      this.runners.set(runner.id, runner);
      return json({ runner_id: runner.id, environment_id: environmentId, poll_wait_ms: 100 });
    }
    const runner = this.runners.get(String(id));
    if (runner === undefined) return failure(404, "not_found", "Nie ma takiego programu wykonawczego.");
    if (sub === "poll") {
      const capacity = Number(body["available_capacity"] ?? 1);
      const pending = (): FakeSession[] => [...this.sessions.values()].filter((session) => session.environmentId === runner.environmentId && !session.assigned && session.status !== "archived");
      await waitUntil(() => pending().length > 0, Number(body["wait_ms"] ?? 0));
      const taken = pending().slice(0, capacity);
      for (const session of taken) session.assigned = true;
      return json({ assignments: taken.map((session) => ({ session_id: session.id, attempt: 1 })) });
    }
    if (sub === "sessions" && extra !== undefined && last === "release") {
      runner.released.push({ sessionId: extra, outcome: String(body["outcome"]), exitCode: Number(body["exit_code"]) });
      return json({ released: true, reset: this.resetAfterRelease });
    }
    if (sub === "sessions" && extra !== undefined && last === "report-failure") {
      runner.failures.push({ sessionId: extra, reason: String(body["reason"]), kind: String(body["failure_kind"]) });
      return json({ retry: false });
    }
    if (sub === "deregister") {
      runner.deregistered = true;
      return json({ ok: true });
    }
    return new Response("Not Found", { status: 404 });
  }

  async #channelRoutes(method: string, id: string | undefined, sub: string | undefined, extra: string | undefined, last: string | undefined, body: Record<string, unknown>): Promise<Response> {
    if (id === undefined && method === "POST") {
      const existing = [...this.channels.values()].find((channel) => channel.name === body["name"]);
      const channel: FakeChannel = existing ?? {
        id: this.nextId("chn"),
        name: String(body["name"]),
        environmentId: this.nextId("dev"),
        state: "online",
        platform: String(body["platform"] ?? ""),
        localSessions: [],
        commands: [],
        acks: [],
      };
      channel.state = "online";
      channel.localSessions = (body["local_sessions"] as unknown[]) ?? [];
      if (existing === undefined) {
        this.channels.set(channel.id, channel);
        this.environments.push({ id: channel.environmentId, kind: "device", name: channel.name, description: "Urządzenie użytkownika", machine: null, state: "available" });
      }
      return json({ channel_id: channel.id, environment_id: channel.environmentId, poll_wait_ms: 100 }, 201);
    }
    if (id === undefined) {
      return json({ data: [...this.channels.values()].map((channel) => ({ id: channel.id, name: channel.name, state: channel.state, platform: channel.platform, last_seen_at: new Date().toISOString(), environment_id: channel.environmentId })) });
    }
    const channel = this.channels.get(id);
    if (channel === undefined) return failure(404, "not_found", "Nie ma takiego kanału.");
    if (method === "DELETE") {
      channel.state = "offline";
      return json({ ok: true });
    }
    if (sub === "poll") {
      if (Array.isArray(body["local_sessions"])) channel.localSessions = body["local_sessions"];
      await waitUntil(() => channel.commands.length > 0, Number(body["wait_ms"] ?? 0));
      return json({ commands: channel.commands.splice(0, channel.commands.length) });
    }
    if (sub === "commands" && extra !== undefined && last === "ack") {
      channel.acks.push({ commandId: extra, status: String(body["status"]), ...(typeof body["reason"] === "string" ? { reason: body["reason"] } : {}) });
      return json({ ok: true });
    }
    return new Response("Not Found", { status: 404 });
  }
}

export { FakeGateway };
export type { FakeChannel, FakeEnvironment, FakeRunner, FakeSession };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
