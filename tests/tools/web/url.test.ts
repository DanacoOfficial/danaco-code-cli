// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy adresów podsystemu web. Sprawdzają rozbiór adresu, blokady adresów prywatnych, lokalnych
// i metadanych chmury, listę odrzucanych hostów oraz filtr nagłówków.

import { expect, test } from "bun:test";
import { WebError, blockedReason, parseUrl, resolveHost, sanitizeHeaders } from "../../../src/tools/web/url.ts";
import { parseDenied } from "../../../src/tools/web/config.ts";
import { systemClock } from "../../../src/shared/index.ts";
import { TestEnv } from "./helpers.ts";

/** Środowisko z zablokowanymi adresami lokalnymi. */
const publicEnv = new TestEnv({ DANACO_TOOLS_WEB_LOCAL_ALLOWED: "0" });

test("blockedReason rejects loopback, private, link-local, metadata, multicast, reserved and embedded IPv4 addresses", () => {
  const blocked = ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "169.254.1.1", "100.64.0.1", "100.100.100.200", "0.0.0.0", "224.0.0.1", "240.0.0.1", "::1", "fe80::1", "fc00::1", "fd00:ec2::254", "::ffff:127.0.0.1", "::ffff:169.254.169.254", "64:ff9b::7f00:1", "2002:7f00:1::", "::", "192.0.2.1"];
  for (const address of blocked) expect(blockedReason(address), address).not.toBe("");
  expect(blockedReason("169.254.169.254")).toBe("cloud metadata address");
  expect(blockedReason("127.0.0.1")).toBe("loopback address");
  expect(blockedReason("::ffff:127.0.0.1")).toBe("loopback address");
});

test("blockedReason lets public IPv4, IPv6 and IPv4-mapped public addresses through", () => {
  for (const address of ["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) expect(blockedReason(address), address).toBe("");
});

test("parseUrl rejects empty, non-http, credential-bearing, control-character and malformed addresses with invalid_argument", () => {
  const invalid = ["", "ftp://example.org/", "file:///etc/passwd", "http://", "http://user:secret@example.org/", "http://exa mple.org:99999/", "http://example.org/\r\nX: y", "javascript:alert(1)", "http://example.org:abc/"];
  for (const url of invalid) {
    let code = "";
    try {
      parseUrl(url, 8192);
    } catch (failure) {
      code = failure instanceof WebError ? failure.code : "other";
    }
    expect(code, url).toBe("invalid_argument");
  }
  expect(() => parseUrl("http://example.org/" + "a".repeat(8200), 8192)).toThrow("longer than 8192");
  expect(() => parseUrl(42, 8192)).toThrow("Field url is required.");
});

test("parseUrl normalizes scheme and host case, drops the fragment and default port, encodes spaces and applies IDNA", () => {
  const target = parseUrl("HTTPS://Example.ORG:443/a b/ę?q=zażółć#frag", 8192);
  expect([target.scheme, target.host, target.port]).toEqual(["https", "example.org", 443]);
  expect(target.url).not.toContain("#");
  expect(target.url).toBe("https://example.org/a%20b/%C4%99?q=za%C5%BC%C3%B3%C5%82%C4%87");
  expect(target.pathQuery).toContain("%20");
  expect(parseUrl("http://[2001:db8::1]:8080/x", 8192).host).toBe("2001:db8::1");
  expect(parseUrl("http://[2001:db8::1]:8080/x", 8192).url).toBe("http://[2001:db8::1]:8080/x");
  const idna = parseUrl("http://zażółć.pl/", 8192).host;
  expect(idna.startsWith("xn--") && idna.endsWith(".pl")).toBe(true);
  expect(parseUrl("http://example.org.", 8192).host).toBe("example.org");
  expect(parseUrl("http://example.org", 8192).pathQuery).toBe("/");
});

test("resolveHost blocks numeric host forms, localhost names and cloud metadata names without a network policy exception", async () => {
  const cfg = publicEnv.cfg();
  for (const host of ["2130706433", "0x7f.1", "127.1", "0177.0.0.1", "[::1]", "localhost", "foo.localhost", "metadata.google.internal"]) {
    const target = parseUrl(`http://${host}/`, 8192);
    let code = "";
    await resolveHost(target.host, target.port, cfg, 1000, systemClock, async () => ["93.184.216.34"]).catch((failure: WebError) => {
      code = failure.code;
    });
    expect(code, host).toBe("ssrf_blocked");
  }
});

test("resolveHost blocks a public name when any of its addresses is private and checks all addresses", async () => {
  let code = "";
  await resolveHost("mixed.test", 80, publicEnv.cfg(), 1000, systemClock, async () => ["93.184.216.34", "10.0.0.5"]).catch((failure: WebError) => {
    code = failure.code;
  });
  expect(code).toBe("ssrf_blocked");
  expect(await resolveHost("public.test", 80, publicEnv.cfg(), 1000, systemClock, async () => ["93.184.216.34"])).toEqual(["93.184.216.34"]);
});

test("resolveHost with LOCAL_ALLOWED lifts the address check but keeps the denied host list in force", async () => {
  const local = new TestEnv().cfg();
  expect(await resolveHost("127.0.0.1", 80, local, 1000, systemClock)).toEqual(["127.0.0.1"]);
  expect(await resolveHost("169.254.169.254", 80, local, 1000, systemClock)).toEqual(["169.254.169.254"]);
  const denied = new TestEnv().cfg({ hostsDenied: parseDenied("blocked.test, .evil.example, 192.168.0.0/16") });
  for (const host of ["blocked.test", "a.blocked.test", "x.evil.example"]) {
    let code = "";
    await resolveHost(host, 80, denied, 1000, systemClock, async () => ["93.184.216.34"]).catch((failure: WebError) => {
      code = failure.code;
    });
    expect(code, host).toBe("ssrf_blocked");
  }
  await expect(resolveHost("192.168.4.4", 80, denied, 1000, systemClock)).rejects.toMatchObject({ code: "ssrf_blocked" });
  expect(parseDenied("a, B  c\n d")).toEqual(["a", "b", "c", "d"]);
  expect(parseDenied(["X", " ", "y"])).toEqual(["x", "y"]);
});

test("resolveHost maps resolver failures and timeouts to network errors and the config has no address check bypass", async () => {
  await expect(resolveHost("no-such-host.invalid", 80, publicEnv.cfg(), 1000, systemClock, async () => { throw new WebError("network", "The host name could not be resolved."); })).rejects.toMatchObject({ code: "network" });
  await expect(resolveHost("empty.test", 80, publicEnv.cfg(), 1000, systemClock, async () => [])).rejects.toMatchObject({ code: "network", message: "The host name could not be resolved." });
  expect(Object.keys(publicEnv.cfg())).not.toContain("trusted");
});

test("sanitizeHeaders accepts only the allowed header names and rejects control characters and long values", () => {
  expect(sanitizeHeaders({ "Accept-Language": "pl", Referer: "https://example.org/" }, 1024)).toEqual({ "accept-language": "pl", referer: "https://example.org/" });
  expect(sanitizeHeaders(undefined, 1024)).toEqual({});
  expect(sanitizeHeaders({}, 1024)).toEqual({});
  for (const name of ["Authorization", "Cookie", "X-Api-Token", "Host"]) expect(() => sanitizeHeaders({ [name]: "x" }, 1024), name).toThrow(/is not allowed/);
  expect(() => sanitizeHeaders({ Accept: "a\r\nX-Injected: 1" }, 1024)).toThrow(/is invalid/);
  expect(() => sanitizeHeaders({ Accept: "a".repeat(1025) }, 1024)).toThrow(/is invalid/);
  expect(() => sanitizeHeaders(["Accept"], 1024)).toThrow(/must be an object/);
});
