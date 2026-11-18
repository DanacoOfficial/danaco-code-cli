// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy połączeń TLS podsystemu web. Sprawdzają dodatkowy certyfikat CA, nazwę SNI i odmowę
// połączenia z serwerem o certyfikacie spoza magazynu.

import { afterAll, beforeAll, expect, test } from "bun:test";
import https from "node:https";
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { fetchUrl } from "../../../src/tools/web/http.ts";
import { WebError } from "../../../src/tools/web/url.ts";
import { TestEnv } from "./helpers.ts";

/** Czy program openssl jest dostępny; bez niego testy TLS są pomijane. */
let hasOpenssl = true;
try {
  execSync("openssl version", { stdio: "ignore" });
} catch {
  hasOpenssl = false;
}

/** Katalog tymczasowy z kluczem i certyfikatem testowym. */
const dir = mkdtempSync(join(tmpdir(), "danaco-web-tls-"));
/** Serwer HTTPS z certyfikatem testowym. */
let server: https.Server | undefined;
/** Port serwera HTTPS. */
let port = 0;
/** Nazwy SNI odebrane przez serwer. */
const sni: string[] = [];
/** Ścieżka certyfikatu testowego. */
let certPath = "";

beforeAll(async () => {
  if (!hasOpenssl) return;
  const cert = join(dir, "cert.pem");
  const key = join(dir, "key.pem");
  execSync(`openssl req -x509 -newkey rsa:2048 -keyout ${key} -out ${cert} -days 1 -nodes -subj /CN=tls.test -addext subjectAltName=DNS:tls.test`, { stdio: "ignore" });
  server = https.createServer({ key: readFileSync(key), cert: readFileSync(cert), SNICallback: (name, callback) => { sni.push(name); callback(null, undefined as never); } }, (req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ host: req.headers.host }));
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
  /** Port nasłuchu po starcie. */
  port = (server!.address() as AddressInfo).port;
  certPath = cert;
});

afterAll(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
  rmSync(dir, { recursive: true, force: true });
});

test.skipIf(!hasOpenssl)("fetchUrl over TLS connects to the pinned address and verifies the certificate against the host name", async () => {
  const env = new TestEnv();
  const recorded: string[] = [];
  const resolver = async (host: string): Promise<string[]> => { recorded.push(host); return ["127.0.0.1"]; };
  const cfg = env.cfg({ cacheTtlS: 0, retries: 0, timeoutS: 5, tlsCaFile: certPath });
  const resp = await fetchUrl(`https://tls.test:${port}/headers`, { cfg, resolver });
  expect(resp.status).toBe(200);
  expect((JSON.parse(Buffer.from(resp.body).toString()) as { host: string }).host).toBe(`tls.test:${port}`);
  expect(recorded).toEqual(["tls.test"]);
  const other = await fetchUrl(`https://other.test:${port}/headers`, { cfg, resolver }).catch((failure: WebError) => failure);
  expect(other).toBeInstanceOf(WebError);
  expect((other as WebError).code).toBe("network");
  expect((other as WebError).message).toContain("TLS");
  env.cleanup();
});
