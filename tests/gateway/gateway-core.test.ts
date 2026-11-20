// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy funkcji bramy wbudowanych w Code CLI: ustawienia, nagłówki, informacje o żądaniu, alias
// modeli i wykluczanie kont. Wyniki są porównywane z wynikami oryginalnej bramy zapisanymi w
// pliku original-outputs.json przez generate-fixtures.py.

import { describe, expect, test } from "bun:test";
import original from "./fixtures/original-outputs.json";
import {
  aliasRequestModel,
  aliasResponse,
  aliasResponsePattern,
  errorBodySummary,
  exclusionFor,
  headersToClient,
  headersToProvider,
  headersToProviderWebsocket,
  internalHeaders,
  organizationDenial,
  organizationHeader,
  providerAcceptEncoding,
  providerRejection,
  providerError,
  readGatewayKeys,
  rejectionReason,
  requestModel,
  requestShape,
  websocketHeadersToClient,
  websocketUpgrade,
} from "../../src/gateway/local/index.ts";
import type { HeaderPair } from "../../src/gateway/local/index.ts";

function pairs(list: string[][]): HeaderPair[] {
  return list.map((pair) => [pair[0] ?? "", pair[1] ?? ""] as HeaderPair);
}

/** Dekoduje bajty jako tekst UTF-8. */
function text(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

describe("gateway settings", () => {
  test("defaults match the registry values of the original gateway", () => {
    const keys = readGatewayKeys({});
    expect(keys.excludingStatusCodes).toEqual([401, 403, 429]);
    expect(keys.replaceStatusCodes).toEqual([401, 403]);
    expect(keys.exclusionMaxSeconds).toBe(3024000);
    expect(keys.rotationMaxSeconds).toBe(120);
    expect(keys.balancePolicy).toBe("even-utilization");
    expect(keys.modelAliasEnabled).toBe(false);
    expect(keys.stripRequestHeaderPrefixes).toEqual(["x-danaco-"]);
  });

  test("the short variable names override the defaults", () => {
    const keys = readGatewayKeys({
      DANACO_API_GATEWAY_EXCLUDING_STATUS_CODES: "401, 429",
      DANACO_API_GATEWAY_MODEL_ALIAS_ENABLED: "true",
    });
    expect(keys.excludingStatusCodes).toEqual([401, 429]);
    expect(keys.modelAliasEnabled).toBe(true);
  });
});

describe("account exclusion compared with the original gateway", () => {
  for (const [index, entry] of original.exclusions.entries()) {
    test(`exclusion case ${index + 1} gives the same block as the original`, () => {
      const input = entry.input;
      const options: Record<string, unknown> = {
        errorType: input.errorType,
        errorMessage: input.errorMessage,
      };
      if ("replace_codes" in input.options) options["replaceCodes"] = (input.options as { replace_codes: number[] }).replace_codes;
      const result = exclusionFor(input.status, input.headers, input.now, input.model, input.unknownCount, options);
      expect(String(result.kind)).toBe(entry.output.kind);
      expect(result.model).toBe(entry.output.model);
      expect(result.window).toBe(entry.output.window);
      if (entry.output.infinite) expect(result.until).toBe(Number.POSITIVE_INFINITY);
      else expect(result.until).toBeCloseTo(entry.output.until ?? 0, 6);
      const prefix = entry.output.reason.split("; ")[0] ?? "";
      expect(result.reason.split("; ")[0]).toBe(prefix);
    });
  }

  test("a 401 or 403 without a permission error blocks the account without an end date", () => {
    for (const status of [401, 403]) {
      const result = exclusionFor(status, {}, 100, "danaco-opus-4-1", 0);
      expect(result.kind).toBe("replace");
      expect(result.until).toBe(Number.POSITIVE_INFINITY);
      expect(result.model).toBe("");
    }
  });

  test("a rejection claim named like an object property is treated as an unknown claim", () => {
    const headers = (claim: string): Record<string, string> => ({
      "anthropic-ratelimit-unified-status": "rejected",
      "anthropic-ratelimit-unified-representative-claim": claim,
      "anthropic-ratelimit-unified-reset": "5000",
    });
    const known = exclusionFor(429, headers("five_hour"), 100, "danaco-opus-4-1", 0);
    expect(known.window).toBe("5h");
    expect(known.model).toBe("");
    const unknown = exclusionFor(429, headers("not_a_window"), 100, "danaco-opus-4-1", 0);
    expect(unknown.window).toBe("not_a_window");
    expect(unknown.model).toBe("danaco-opus-4-1");
    for (const claim of ["constructor", "toString", "hasOwnProperty"]) {
      const result = exclusionFor(429, headers(claim), 100, "danaco-opus-4-1", 0);
      expect(result.window).toBe(claim);
      expect(result.model).toBe("danaco-opus-4-1");
      expect(result.until).toBe(5000);
    }
  });

  test("provider rejection matches the original for every status and header combination", () => {
    for (const entry of original.rejections) {
      const input = entry.input as { status: number; headers: Record<string, string>; codes?: number[] };
      const result = input.codes ? providerRejection(input.status, input.headers, input.codes) : providerRejection(input.status, input.headers);
      expect(result).toBe(entry.output);
    }
  });

  test("the rejection description is built from the limit headers only", () => {
    expect(rejectionReason({})).toBe("response without rate-limit headers");
    for (const entry of original.reasons.slice(1)) expect(rejectionReason(entry.input as Record<string, string>)).toBe(entry.output);
  });
});

describe("request information compared with the original gateway", () => {
  test("model name and request shape match the original", () => {
    for (const entry of original.bodies) {
      expect(requestModel(entry.input)).toBe(entry.model);
      expect(requestShape(entry.input).replace("params=", "parametry=")).toBe(entry.shape);
    }
  });

  test("provider error fields and summary match the original", () => {
    for (const entry of original.errors) {
      expect([...providerError(entry.input)]).toEqual(entry.output);
      expect(errorBodySummary(entry.input).replace(", provider error:", ", błąd dostawcy:")).toBe(entry.summary);
    }
  });

  test("organization denial matches the original", () => {
    for (const entry of original.organization) expect(organizationDenial(entry.input[0] ?? "", entry.input[1] ?? "")).toBe(entry.output);
  });
});

describe("model alias compared with the original gateway", () => {
  test("the request model prefix is replaced exactly as in the original", () => {
    for (const entry of original.aliases) {
      const result = text(aliasRequestModel(new TextEncoder().encode(entry.input), "danaco-", "claude-"));
      expect(result).toBe(entry.output);
    }
  });

  test("the response prefix is replaced only in model and id fields", () => {
    const pattern = aliasResponsePattern("claude-");
    for (const entry of original.aliasResponses) {
      const result = aliasResponse(new TextEncoder().encode(entry.input), pattern, "danaco-");
      expect(text(result)).toBe(entry.output);
    }
  });
});

describe("headers compared with the original gateway", () => {
  test("provider request headers match the original", () => {
    for (const entry of original.providerHeaders) {
      const args = entry.args as { headers: string[][]; token: string; host: string; length: number; userAgent: string; websocket?: boolean };
      const options = args.userAgent ? { userAgent: args.userAgent } : {};
      const result = args.websocket
        ? headersToProviderWebsocket(pairs(args.headers), args.token, args.host, options)
        : headersToProvider(pairs(args.headers), args.token, args.host, args.length, options);
      expect(result).toEqual(pairs(entry.output));
    }
  });

  test("client response headers match the original", () => {
    const entry = original.clientHeaders;
    expect(headersToClient(pairs(entry.headers), entry.allow)).toEqual(pairs(entry.output));
    expect(websocketHeadersToClient(pairs(entry.headers), entry.allow)).toEqual(pairs(entry.websocket));
  });

  test("accept-encoding, websocket detection, internal headers and organization names match", () => {
    for (const entry of original.accepts) expect(providerAcceptEncoding(entry.input)).toBe(entry.output);
    for (const entry of original.upgrades) expect(websocketUpgrade(entry.input as Record<string, string>)).toBe(entry.output);
    expect(internalHeaders(pairs(original.internals.headers))).toEqual(original.internals.output);
    for (const entry of original.organizationHeaders) expect(organizationHeader(entry.input)).toBe(entry.output);
  });

  test("the account token is the only credential sent to the provider", () => {
    const result = headersToProvider([["Authorization", "Bearer client"], ["X-Api-Key", "client"]], "ACCOUNT", "host", 1);
    expect(result.map(([name]) => name)).toEqual(["Host", "Authorization", "Content-Length", "Connection"]);
    expect(result[1]?.[1]).toBe("Bearer ACCOUNT");
  });
});
