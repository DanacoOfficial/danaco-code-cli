// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy transportu HTTP podsystemu web. Sprawdzają przekierowania, kompresję, limity, powtórzenia,
// pamięć podręczną z rewalidacją, limity czasu i ochronę przed adresami lokalnymi.

import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import net from "node:net";
import http from "node:http";
import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { fetchUrl } from "../../../src/tools/web/http.ts";
import type { FetchOptions } from "../../../src/tools/web/http.ts";
import { WebError } from "../../../src/tools/web/url.ts";
import { DEFAULT_USER_AGENT } from "../../../src/tools/web/config.ts";
import type { Clock } from "../../../src/shared/index.ts";
import { systemClock } from "../../../src/shared/index.ts";
import { TestEnv, TestServer } from "./helpers.ts";

/** Lokalny serwer HTTP wspólny dla testów pliku. */
const server = new TestServer();
/** Środowisko i katalog tymczasowy bieżącego testu. */
let env: TestEnv;

beforeAll(async () => {
  await server.start();
});
afterAll(async () => {
  await server.stop();
});
beforeEach(() => {
  server.hits.length = 0;
  server.flaky = 0;
  env = new TestEnv();
});
afterEach(() => env.cleanup());

/** Pobiera ścieżkę serwera testowego transportem z konfiguracją testu. */
function get(path: string, options: Partial<FetchOptions> = {}) {
  return fetchUrl(server.base + path, { cfg: env.cfg(), ...options });
}

/** Zwraca błąd transportu zgłoszony przez obietnicę; brak błędu kończy test niepowodzeniem. */
async function failure(promise: Promise<unknown>): Promise<WebError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof WebError) return error;
    throw error;
  }
  throw new Error("expected a WebError");
}

test("fetchUrl connects to the validated address while keeping the original host header and resolves the name once", async () => {
  const calls: string[] = [];
  const port = Number(new URL(server.base).port);
  const resp = await fetchUrl(`http://public.test:${port}/headers`, { cfg: env.cfg({ cacheTtlS: 0 }), resolver: async (host) => { calls.push(host); return ["127.0.0.1"]; } });
  expect(resp.status).toBe(200);
  expect(JSON.parse(Buffer.from(resp.body).toString())["host"]).toBe(`public.test:${port}`);
  expect(calls).toEqual(["public.test"]);
});

test("fetchUrl checks the redirect target again and blocks internal or metadata hosts without connecting to them", async () => {
  const calls: string[] = [];
  const port = Number(new URL(server.base).port);
  const resolver = async (host: string): Promise<string[]> => { calls.push(host); return host === "internal.test" ? ["10.0.0.5"] : ["127.0.0.1"]; };
  const cfg = env.cfg({ cacheTtlS: 0, hostsDenied: ["10.0.0.0/8", "169.254.0.0/16"] });
  const error = await failure(fetchUrl(`http://public.test:${port}/to-internal`, { cfg, resolver }));
  expect(error.code).toBe("ssrf_blocked");
  expect(calls).toEqual(["public.test", "internal.test"]);
  expect(server.hits.length).toBe(1);
  const metadata = await failure(fetchUrl(`http://public.test:${port}/to-metadata`, { cfg, resolver }));
  expect(metadata.code).toBe("ssrf_blocked");
});

test("fetchUrl applies the host policy even when the response would come from the cache", async () => {
  const cfg = env.cfg();
  await get("/article", { cfg });
  const denied = env.cfg({ hostsDenied: ["127.0.0.1"] });
  expect((await failure(get("/article", { cfg: denied }))).code).toBe("ssrf_blocked");
});

test("fetchUrl blocks loopback without the local flag and makes no request", async () => {
  const error = await failure(get("/article", { cfg: env.cfg({ allowLocal: false }) }));
  expect(error.code).toBe("ssrf_blocked");
  expect(error.hint).toBe("Do not look for a workaround.");
  expect(server.hits).toEqual([]);
});

test("fetchUrl follows redirects, records them and reports the final address", async () => {
  const resp = await get("/redirect");
  expect(resp.status).toBe(200);
  expect(resp.url.endsWith("/article")).toBe(true);
  expect(resp.redirects[0]?.[0]).toBe(302);
});

test("fetchUrl returns the 3xx response with its location when redirects are not followed", async () => {
  const resp = await get("/redirect", { followRedirects: false });
  expect([resp.status, resp.headers["location"]]).toEqual([302, "/article"]);
  expect(resp.body.length).toBe(0);
});

test("fetchUrl stops a redirect loop with the loop error after max_redirects + 1 requests", async () => {
  const error = await failure(get("/loop"));
  expect(error.code).toBe("loop");
  expect(error.message).toBe("Redirect limit exceeded (5).");
  expect(server.hits.length).toBe(6);
});

test("fetchUrl decompresses gzip bodies and truncates a deflate bomb at the decompressed byte limit", async () => {
  const resp = await get("/gzip");
  expect(Buffer.from(resp.body).toString()).toBe("zażółć gęślą jaźń".repeat(3));
  const bomb = await get("/bomb", { maxBytes: 10000 });
  expect([bomb.body.length, bomb.truncated]).toEqual([10000, true]);
});

test("fetchUrl reports a slow server as a network timeout within the total limit", async () => {
  const started = Date.now();
  const error = await failure(get("/slow", { timeoutS: 0.5 }));
  expect(error.code).toBe("network");
  expect(error.message).toMatch(/timed out/i);
  expect(Date.now() - started).toBeLessThan(1900);
});

test("fetchUrl reports a refused connection and an unresolvable host as network errors", async () => {
  const free = net.createServer();
  await new Promise<void>((resolve) => free.listen(0, "127.0.0.1", () => resolve()));
  const port = (free.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => free.close(() => resolve()));
  const refused = await failure(fetchUrl(`http://127.0.0.1:${port}/`, { cfg: env.cfg() }));
  expect(refused.code).toBe("network");
  expect(refused.retryable).toBe(true);
  const unresolved = await failure(fetchUrl("http://no-such-host.invalid/", { cfg: env.cfg() }));
  expect(unresolved.code).toBe("network");
});

test("fetchUrl retries after a 503 with Retry-After and succeeds on the second attempt", async () => {
  const resp = await get("/flaky", { retries: 1 });
  expect(resp.status).toBe(200);
  expect(server.hits.filter((hit) => hit[1] === "/flaky").length).toBe(2);
});

test("fetchUrl sends default headers, forwards allowed custom headers and rejects forbidden or injected ones", async () => {
  const resp = await get("/headers", { headers: { "Accept-Language": "pl", Referer: "https://example.org/" } });
  const sent = JSON.parse(Buffer.from(resp.body).toString()) as Record<string, string>;
  expect([sent["accept-language"], sent["user-agent"]]).toEqual(["pl", DEFAULT_USER_AGENT]);
  expect(sent["accept-encoding"]).toContain("gzip");
  expect(sent["accept"]).toContain("text/html");
  for (const name of ["Authorization", "Cookie", "X-Api-Token", "Host"]) expect((await failure(get("/headers", { headers: { [name]: "x" } }))).code, name).toBe("invalid_argument");
  expect((await failure(get("/headers", { headers: { Accept: "a\r\nX-Injected: 1" } }))).code).toBe("invalid_argument");
  const identity = await get("/headers", { cfg: env.cfg({ compression: false }) });
  expect((JSON.parse(Buffer.from(identity.body).toString()) as Record<string, string>)["accept-encoding"]).toBe("identity");
});

test("fetchUrl sends HEAD without reading a body and rejects other methods and unknown cache modes", async () => {
  const resp = await get("/article", { method: "HEAD" });
  expect([resp.status, resp.body.length]).toEqual([200, 0]);
  expect(server.hits[server.hits.length - 1]?.[0]).toBe("HEAD");
  expect((await failure(get("/article", { method: "POST" }))).message).toBe("Method must be GET or HEAD.");
  expect((await failure(get("/article", { cacheMode: "always" }))).code).toBe("invalid_argument");
});

test("fetchUrl merges repeated headers with commas and set-cookie with newlines", async () => {
  const multi = http.createServer((_req, res) => {
    res.setHeader("Set-Cookie", ["a=1", "b=2"]);
    res.setHeader("X-Many", ["x", "y"]);
    res.end("ok");
  });
  await new Promise<void>((resolve) => multi.listen(0, "127.0.0.1", () => resolve()));
  const port = (multi.address() as net.AddressInfo).port;
  const resp = await fetchUrl(`http://127.0.0.1:${port}/`, { cfg: env.cfg({ cacheTtlS: 0 }) });
  expect(resp.headers["set-cookie"]).toBe("a=1\nb=2");
  expect(resp.headers["x-many"]).toBe("x, y");
  await new Promise<void>((resolve) => multi.close(() => resolve()));
});

test("fetchUrl serves the second request from the cache without a network hit", async () => {
  const first = await get("/etag");
  const second = await get("/etag");
  expect([first.cache, second.cache]).toEqual(["miss", "hit"]);
  expect(Buffer.from(second.body).equals(Buffer.from(first.body))).toBe(true);
  expect(server.hits.length).toBe(1);
});

test("fetchUrl revalidates an expired entry with a conditional GET and reports revalidated on 304", async () => {
  await get("/etag");
  const later: Clock = { ...systemClock, now: () => Date.now() + (900 + 100) * 1000 };
  const resp = await get("/etag", { clock: later });
  expect(resp.cache).toBe("revalidated");
  expect(server.hits[server.hits.length - 1]?.[2]["if-none-match"]).toBe('"v1"');
  expect(Buffer.from(resp.body).toString()).toContain("ETag");
});

test("fetchUrl in revalidate mode always sends a conditional GET and in bypass or only modes behaves as documented", async () => {
  await get("/etag");
  expect((await get("/etag", { cacheMode: "revalidate" })).cache).toBe("revalidated");
  expect(server.hits.length).toBe(2);
  expect((await get("/etag", { cacheMode: "bypass" })).cache).toBe("bypass");
  expect(server.hits.length).toBe(3);
  const missing = await failure(get("/article", { cacheMode: "only" }));
  expect(missing.code).toBe("not_found");
  expect(missing.hint).toBe('Use cache="use" or cache="bypass".');
  expect((await get("/etag", { cacheMode: "only" })).cache).toBe("hit");
});

test("fetchUrl does not cache no-store responses, requests with custom headers, HEAD requests or non-200 statuses", async () => {
  await get("/nostore");
  await get("/nostore");
  expect(server.hits.length).toBe(2);
  await get("/article", { headers: { "Accept-Language": "pl" } });
  await get("/article", { headers: { "Accept-Language": "pl" } });
  expect(server.hits.length).toBe(4);
  await get("/article", { method: "HEAD" });
  expect((await get("/article", { method: "HEAD" })).cache).toBe("bypass");
  await get("/status/404");
  expect((await get("/status/404")).cache).toBe("miss");
  expect(server.hits.length).toBe(8);
});

test("fetchUrl does not reuse a truncated entry for a request with a larger limit", async () => {
  await get("/article", { maxBytes: 200 });
  const resp = await get("/article", { maxBytes: 100000 });
  expect(resp.cache).toBe("miss");
  expect(resp.truncated).toBe(false);
});

test("fetchUrl treats cache TTL 0 and an empty cache directory as a disabled cache", async () => {
  await get("/etag", { cfg: env.cfg({ cacheTtlS: 0 }) });
  await get("/etag", { cfg: env.cfg({ cacheTtlS: 0 }) });
  expect((await get("/etag", { cfg: env.cfg({ cacheDir: "" }) })).cache).toBe("bypass");
  expect(server.hits.length).toBe(3);
});

test("fetchUrl keeps cache files private, restricts an open directory and never stores cookies", async () => {
  const directory = env.cfg().cacheDir;
  mkdirSync(directory, { recursive: true, mode: 0o755 });
  chmodSync(directory, 0o755);
  await get("/etag");
  await get("/cookie");
  expect(statSync(directory).mode & 0o777).toBe(0o700);
  for (const name of readdirSync(directory)) expect(statSync(join(directory, name)).mode & 0o777, name).toBe(0o600);
  const stored = readdirSync(directory).filter((name) => name.endsWith(".json")).map((name) => readFileSync(join(directory, name), "utf-8")).join("");
  expect(stored.length).toBeGreaterThan(0);
  expect(stored).not.toContain("abcdef123456");
  expect(readdirSync(directory).filter((name) => name.endsWith(".tmp"))).toEqual([]);
});

test("fetchUrl prunes the cache directory to its size limit and ignores a corrupt entry", async () => {
  const cfg = env.cfg({ cacheMaxBytes: 1500 });
  for (const path of ["/article", "/nomain", "/etag", "/json"]) await get(path, { cfg });
  const size = readdirSync(cfg.cacheDir).reduce((sum, name) => sum + statSync(join(cfg.cacheDir, name)).size, 0);
  expect(size).toBeLessThanOrEqual(1500);
  await get("/etag");
  for (const name of readdirSync(env.cfg().cacheDir)) if (name.endsWith(".bin")) writeFileSync(join(env.cfg().cacheDir, name), "x");
  expect((await get("/etag")).cache).toBe("miss");
});

/** Serwer TCP wysyłający odpowiedź po jednym bajcie w odstępach (powolne źródło). */
class DripServer {
  /** Gniazdo nasłuchujące serwera. */
  readonly listener = net.createServer();
  /** Otwarte połączenia klientów. */
  readonly clients = new Set<net.Socket>();
  /** Port nasłuchu po starcie. */
  port = 0;
  stopped = false;

  /** Tworzy obiekt z podanymi parametrami. */
  constructor(readonly headerDelay: number, readonly bodyDelay: number, readonly bodyLength: number) {}

  /** Uruchamia nasłuch na wolnym porcie adresu lokalnego. */
  async start(): Promise<void> {
    this.listener.on("connection", (client) => this.serve(client));
    await new Promise<void>((resolve) => this.listener.listen(0, "127.0.0.1", () => resolve()));
    this.port = (this.listener.address() as net.AddressInfo).port;
  }

  /** Wysyła dane po bajcie z opóźnieniem między bajtami. */
  async drip(client: net.Socket, data: Buffer, delay: number): Promise<void> {
    for (let index = 0; index < data.length && !this.stopped && !client.destroyed; index++) {
      client.write(data.subarray(index, index + 1));
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  /** Obsługuje jedno połączenie: nagłówki, a potem treść. */
  async serve(client: net.Socket): Promise<void> {
    this.clients.add(client);
    client.on("error", () => client.destroy());
    client.on("close", () => this.clients.delete(client));
    const head = Buffer.from(`HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: ${this.bodyLength}\r\nConnection: close\r\n\r\n`);
    if (this.headerDelay) await this.drip(client, head, this.headerDelay);
    else client.write(head);
    await this.drip(client, Buffer.alloc(this.bodyLength, "x"), this.bodyDelay);
    client.end();
  }

  /** Zamyka połączenia klientów i nasłuch. */
  async close(): Promise<void> {
    this.stopped = true;
    for (const client of this.clients) client.destroy();
    await new Promise<void>((resolve) => this.listener.close(() => resolve()));
  }
}

/** Pobiera adres powolnego serwera i zwraca czas trwania oraz zgłoszony błąd. */
async function fetchSlowly(drip: DripServer, timeoutS: number, retries = 0): Promise<[number, WebError]> {
  const started = Date.now();
  const error = await failure(fetchUrl(`http://127.0.0.1:${drip.port}/`, { cfg: env.cfg({ cacheTtlS: 0, retries, timeoutS: 30 }), timeoutS }));
  return [Date.now() - started, error];
}

test("fetchUrl stops a slowly dripping body at the total time limit", async () => {
  const drip = new DripServer(0, 300, 1000);
  await drip.start();
  const [elapsed, error] = await fetchSlowly(drip, 1.5);
  expect(error.code).toBe("network");
  expect(error.message).toMatch(/timed out/i);
  expect(elapsed).toBeLessThan(3500);
  await drip.close();
}, 10000);

test("fetchUrl stops slowly dripping headers at the total time limit", async () => {
  const drip = new DripServer(200, 300, 1000);
  await drip.start();
  const [elapsed, error] = await fetchSlowly(drip, 1.5);
  expect(error.code).toBe("network");
  expect(elapsed).toBeLessThan(3500);
  await drip.close();
}, 10000);

test("fetchUrl retries share one total time limit", async () => {
  const drip = new DripServer(0, 300, 1000);
  await drip.start();
  const [elapsed] = await fetchSlowly(drip, 1.5, 3);
  expect(elapsed).toBeLessThan(3500);
  await drip.close();
}, 10000);

test("fetchUrl returns the complete body of a fast response within the limit", async () => {
  const drip = new DripServer(0, 0, 2000);
  await drip.start();
  const resp = await fetchUrl(`http://127.0.0.1:${drip.port}/`, { cfg: env.cfg({ cacheTtlS: 0, timeoutS: 5 }) });
  expect(resp.body.length).toBe(2000);
  await drip.close();
});

test("fetchUrl rejects unsupported content encodings, tolerates corrupt compression after partial output, skips 204 bodies and survives a throwing progress hook", async () => {
  const odd = http.createServer((req, res) => {
    if (req.url === "/br") {
      res.setHeader("Content-Encoding", "br");
      res.end("x");
    } else if (req.url === "/corrupt") {
      res.setHeader("Content-Encoding", "gzip");
      res.end(Buffer.from("not gzip at all"));
    } else if (req.url === "/empty") {
      res.statusCode = 204;
      res.end();
    } else res.end("body");
  });
  await new Promise<void>((resolve) => odd.listen(0, "127.0.0.1", () => resolve()));
  const port = (odd.address() as net.AddressInfo).port;
  const cfg = env.cfg({ cacheTtlS: 0 });
  expect((await failure(fetchUrl(`http://127.0.0.1:${port}/br`, { cfg }))).code).toBe("binary");
  expect((await failure(fetchUrl(`http://127.0.0.1:${port}/corrupt`, { cfg }))).message).toBe("The content has invalid compression.");
  const empty = await fetchUrl(`http://127.0.0.1:${port}/empty`, { cfg });
  expect([empty.status, empty.body.length]).toEqual([204, 0]);
  const resp = await fetchUrl(`http://127.0.0.1:${port}/ok`, { cfg, onProgress: () => { throw new Error("hook failure"); } });
  expect(Buffer.from(resp.body).toString()).toBe("body");
  odd.closeAllConnections();
  await new Promise<void>((resolve) => odd.close(() => resolve()));
});

test("fetchUrl treats a cache directory that is a symbolic link as unusable and bypasses the cache", async () => {
  const { symlinkSync, mkdirSync: makeDir } = await import("node:fs");
  const real = join(env.root, "real-cache");
  makeDir(real, { recursive: true });
  const link = join(env.root, "linked-cache");
  symlinkSync(real, link);
  const resp = await get("/etag", { cfg: env.cfg({ cacheDir: link }) });
  expect(resp.cache).toBe("bypass");
  expect(readdirSync(real)).toEqual([]);
});
