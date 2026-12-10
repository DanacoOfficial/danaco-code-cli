// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/cloud/runner-health.ts
// Responsibility:   Liczniki programu wykonawczego oraz lokalny serwer stanu (`/healthz`, `/metrics`) nasłuchujący na 127.0.0.1, czytany przez narzędzia self_hosted_runner_read_health i self_hosted_runner_read_metrics.
// Dependencies:     środowisko Bun (Bun.serve).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Liczniki pracy programu wykonawczego; mutowane przez pętlę programu. */
interface RunnerMetrics {
  readonly startedAt: number;
  runnerId: string | undefined;
  capacity: number;
  active: number;
  polls: number;
  pollErrors: number;
  completed: number;
  failed: number;
  stopping: boolean;
}

function createRunnerMetrics(capacity: number, now: () => number = Date.now): RunnerMetrics {
  return { startedAt: now(), runnerId: undefined, capacity, active: 0, polls: 0, pollErrors: 0, completed: 0, failed: 0, stopping: false };
}

/** Treść `/healthz`: stan zdrowia w JSON. */
function renderHealth(metrics: RunnerMetrics, now: number): Record<string, unknown> {
  return {
    status: metrics.stopping ? "stopping" : metrics.runnerId === undefined ? "registering" : "ok",
    runner_id: metrics.runnerId ?? null,
    uptime_s: Math.max(0, Math.round((now - metrics.startedAt) / 1000)),
    active_sessions: metrics.active,
    capacity: metrics.capacity,
  };
}

/** Treść `/metrics` w formacie tekstowym Prometheus. */
function renderMetrics(metrics: RunnerMetrics, now: number): string {
  const lines: [string, string, string, number][] = [
    ["danaco_runner_uptime_seconds", "gauge", "Seconds since the runner started.", Math.max(0, Math.round((now - metrics.startedAt) / 1000))],
    ["danaco_runner_capacity", "gauge", "Sessions the runner accepts at once.", metrics.capacity],
    ["danaco_runner_active_sessions", "gauge", "Sessions running now.", metrics.active],
    ["danaco_runner_polls_total", "counter", "Polls sent to the gateway.", metrics.polls],
    ["danaco_runner_poll_errors_total", "counter", "Polls that failed.", metrics.pollErrors],
    ["danaco_runner_sessions_completed_total", "counter", "Sessions finished normally.", metrics.completed],
    ["danaco_runner_sessions_failed_total", "counter", "Sessions that failed.", metrics.failed],
  ];
  return lines.map(([name, type, help, value]) => "# HELP " + name + " " + help + "\n# TYPE " + name + " " + type + "\n" + name + " " + String(value)).join("\n") + "\n";
}

/** Uruchomiony serwer stanu. */
interface HealthServer {
  port: number;
  stop(): void;
}

/** Uruchamia serwer stanu na 127.0.0.1; port 0 wybiera wolny port. */
function startHealthServer(port: number, metrics: RunnerMetrics, now: () => number = Date.now): HealthServer {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    fetch(request) {
      const path = new URL(request.url).pathname;
      if (request.method !== "GET") return new Response("method not allowed", { status: 405 });
      if (path === "/healthz") return Response.json(renderHealth(metrics, now()));
      if (path === "/metrics") return new Response(renderMetrics(metrics, now()), { headers: { "Content-Type": "text/plain; version=0.0.4" } });
      return new Response("not found", { status: 404 });
    },
  });
  return { port: server.port ?? port, stop: () => void server.stop(true) };
}

export { createRunnerMetrics, renderHealth, renderMetrics, startHealthServer };
export type { HealthServer, RunnerMetrics };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
