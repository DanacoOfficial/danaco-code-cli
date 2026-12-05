// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/api/endpoint.test.ts
// Responsibility:   Testy adresu interfejsu danaco-code: wartość produktu, nadpisanie zmienną, stan „do dokończenia”, normalizacja adresu i ścieżki usług z umowy.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { API_PATHS, API_URL_MISSING_MESSAGE, ApiUrlError, PRODUCT_API_URL, RESERVED_API_PATHS, apiUrl, findApiBase, requireApiBase } from "@danaco-code-cli/engine/api/endpoint.ts";

test("the product value is the only built-in address and stays empty until it is filled in", () => {
  expect(PRODUCT_API_URL).toBe("");
  expect(findApiBase({})).toBeUndefined();
});

test("a missing address is reported as the pending state", () => {
  expect(API_URL_MISSING_MESSAGE).toBe("brak adresu interfejsu danaco-code (do dokończenia)");
  expect(() => requireApiBase({})).toThrow(API_URL_MISSING_MESSAGE);
  expect(() => apiUrl({}, "messages")).toThrow(ApiUrlError);
});

test("the environment variable overrides the product value", () => {
  expect(findApiBase({ DANACO_CODE_CLI_CODE_API_URL: "https://api.example.test/" })).toEqual({ url: "https://api.example.test", source: "environment" });
  expect(findApiBase({}, "https://produkt.example.test")).toEqual({ url: "https://produkt.example.test", source: "product" });
  expect(findApiBase({ DANACO_CODE_CLI_CODE_API_URL: "http://127.0.0.1:9/" }, "https://produkt.example.test")?.url).toBe("http://127.0.0.1:9");
  expect(findApiBase({ DANACO_CODE_CLI_CODE_API_URL: "  " }, "https://produkt.example.test")?.source).toBe("product");
});

test("an address that is not http or https is rejected", () => {
  expect(() => findApiBase({ DANACO_CODE_CLI_CODE_API_URL: "ftp://adres" })).toThrow("http albo https");
  expect(() => findApiBase({ DANACO_CODE_CLI_CODE_API_URL: "to nie jest adres" })).toThrow("niepoprawny");
});

test("every service path derives from the single base address according to the contract", () => {
  const env = { DANACO_CODE_CLI_CODE_API_URL: "https://api.example.test" };
  expect(apiUrl(env, "authDevice")).toBe("https://api.example.test/v1/auth/device");
  expect(apiUrl(env, "authToken")).toBe("https://api.example.test/v1/auth/token");
  expect(apiUrl(env, "authRefresh")).toBe("https://api.example.test/v1/auth/refresh");
  expect(apiUrl(env, "authLogout")).toBe("https://api.example.test/v1/auth/logout");
  expect(apiUrl(env, "authMe")).toBe("https://api.example.test/v1/auth/me");
  expect(apiUrl(env, "messages")).toBe("https://api.example.test/v1/messages");
  expect(apiUrl(env, "models")).toBe("https://api.example.test/v1/models");
  expect(apiUrl(env, "mcp")).toBe("https://api.example.test/v1/code/mcp");
  expect(apiUrl(env, "files", "/transfers")).toBe("https://api.example.test/v1/code/files/transfers");
  expect(apiUrl(env, "componentsManifest", "", { target: "linux-x64", version: "1.1.0" })).toBe("https://api.example.test/v1/code/components/manifest?target=linux-x64&version=1.1.0");
  expect(apiUrl(env, "componentsPackages", "/abc")).toBe("https://api.example.test/v1/code/components/packages/abc");
});

test("the paths reserved for later stages are constants only", () => {
  expect(RESERVED_API_PATHS).toEqual({
    environments: "/v1/code/environments",
    sessions: "/v1/code/sessions",
    runners: "/v1/code/runners",
    channels: "/v1/code/channels",
    marketplace: "/v1/code/marketplace",
  });
  expect(Object.keys(API_PATHS)).not.toContain("environments");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
