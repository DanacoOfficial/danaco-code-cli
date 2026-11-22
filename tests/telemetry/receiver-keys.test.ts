// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy konfiguracji odbiorcy eksportu i jawnego wyłączenia telemetrii: pierwszeństwo zmiennej
// DISABLED, walidacja adresu odbiornika, nagłówki żądań i limit czasu.

import { expect, test } from "bun:test";
import { resolveTelemetryConfig } from "../../src/telemetry/keys.ts";

test("explicit disable wins over the head variable and the ENABLED switch", () => {
  expect(resolveTelemetryConfig({ DANACO_TELEMETRY_DISABLED: "true", DANACO_TELEMETRY_ENABLED: "true" }).enabled).toBe(false);
  expect(resolveTelemetryConfig({ DANACO_TELEMETRY_DISABLED: "1", DANACO_CODE_CLI_TELEMETRY: "on" }).enabled).toBe(false);
  expect(resolveTelemetryConfig({ DANACO_TELEMETRY_DISABLED: "true" }).disabled).toBe(true);
  expect(resolveTelemetryConfig({ DANACO_TELEMETRY_DISABLED: "false", DANACO_TELEMETRY_ENABLED: "true" }).enabled).toBe(true);
  expect(resolveTelemetryConfig({}).disabled).toBe(false);
});

test("the endpoint accepts only http and https addresses without embedded credentials", () => {
  expect(resolveTelemetryConfig({}).endpoint).toBe("");
  expect(resolveTelemetryConfig({ DANACO_TELEMETRY_ENDPOINT: "https://collector.example.test:4318/" }).endpoint).toBe("https://collector.example.test:4318");
  expect(resolveTelemetryConfig({ DANACO_TELEMETRY_ENDPOINT: "http://localhost:4318/base/" }).endpoint).toBe("http://localhost:4318/base");
  expect(resolveTelemetryConfig({ DANACO_TELEMETRY_ENDPOINT: "ftp://collector.example.test" }).endpoint).toBe("");
  expect(resolveTelemetryConfig({ DANACO_TELEMETRY_ENDPOINT: "not a url" }).endpoint).toBe("");
  expect(resolveTelemetryConfig({ DANACO_TELEMETRY_ENDPOINT: "https://user:pass@collector.example.test" }).endpoint).toBe("");
});

test("headers parse key=value pairs and ignore malformed entries", () => {
  const config = resolveTelemetryConfig({ DANACO_TELEMETRY_HEADERS: "x-tenant=alpha, authorization=Bearer abc ,broken,=empty" });
  expect(config.headers).toEqual({ "x-tenant": "alpha", authorization: "Bearer abc" });
  expect(resolveTelemetryConfig({}).headers).toEqual({});
});

test("the request timeout defaults to ten seconds and rejects negative values", () => {
  expect(resolveTelemetryConfig({}).timeoutMs).toBe(10000);
  expect(resolveTelemetryConfig({ DANACO_TELEMETRY_TIMEOUT_MS: "250" }).timeoutMs).toBe(250);
  expect(resolveTelemetryConfig({ DANACO_TELEMETRY_TIMEOUT_MS: "-5" }).timeoutMs).toBe(10000);
});

test("the otlp exporter name is recognised", () => {
  expect(resolveTelemetryConfig({ DANACO_TELEMETRY_EXPORTERS: "otlp,jsonl,otlp,bogus" }).exporters).toEqual(["otlp", "jsonl"]);
});

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz modyfikacja wymagają pisemnej
// zgody Danaco Holding Group Sp. z o.o. Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
