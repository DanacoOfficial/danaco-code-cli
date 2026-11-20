// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy adaptera kanału chmurowego: odwzorowanie puli i profilu na deskryptor celu chmury warstwy wykonania,
// zgodność ramek łącza z protokołem chmury warstwy wykonania, jeden protokół wymiany dla każdego rodzaju
// transportu adresu oraz współistnienie obu form maszyn. Testy nie nawiązują połączeń: kanał korzysta z mocka łącza.

import { expect, test } from "bun:test";
import type { CloudTargetDescriptor } from "../../../src/config/targets.ts";
import { parseCloudFrame } from "../../../src/transport/cloud-protocol.ts";
import { CloudTransport } from "../../../src/transport/cloud.ts";
import { FORMS, createBackends } from "../../../src/tools/native/vm/backend.ts";
import { channelOf, descriptorOf, environmentName, poolOfEnvironment } from "../../../src/tools/native/vm/cloud/channel.ts";
import { parseEndpoint, resolveTarget } from "../../../src/tools/native/vm/cloud/endpoint.ts";
import type { CloudLink } from "../../../src/tools/native/vm/cloud/link.ts";
import { readCloudSettings } from "../../../src/tools/native/vm/cloud/settings.ts";
import { POOLS } from "../../../src/tools/native/vm/names.ts";

test("pula i profil odwzorowują się na deskryptor celu chmury warstwy wykonania", () => {
  expect(descriptorOf("linux", "")).toEqual({ kind: "cloud", environment: "linux", environmentId: undefined, profile: undefined });
  expect(descriptorOf("windows", "ci")).toEqual({ kind: "cloud", environment: "windows", environmentId: undefined, profile: "ci" });
  expect(descriptorOf("design-studio", "render")).toMatchObject({ environment: "studio", profile: "render" });
  expect(environmentName("android")).toBe("android");
});

test("nazwa środowiska chmury wraca do puli maszyn wirtualnych", () => {
  for (const pool of POOLS) expect(poolOfEnvironment(environmentName(pool))).toBe(pool);
  expect(poolOfEnvironment("studio")).toBe("design-studio");
  expect(poolOfEnvironment("nieznane")).toBeUndefined();
});

test("deskryptor jest przyjmowany przez transport chmurowy warstwy wykonania", () => {
  const descriptor: CloudTargetDescriptor = descriptorOf("linux", "");
  expect(new CloudTransport({ target: descriptor, env: {} }).descriptor).toEqual(descriptor);
});

test("ramki łącza puli chmurowej są rozpoznawane przez protokół chmury warstwy wykonania", () => {
  expect(parseCloudFrame({ typ: "wyjscie", strumien: "stdout", tekst: "a" })).toEqual({ typ: "wyjscie", strumien: "stdout", tekst: "a" });
  expect(parseCloudFrame({ typ: "postep", tekst: "krok" })).toEqual({ typ: "postep", tekst: "krok" });
  expect(parseCloudFrame({ typ: "koniec", ok: true, wynik: { strefy: [] } })).toEqual({ typ: "koniec", ok: true, wynik: { strefy: [] } });
});

test("kanał niesie deskryptor i przekazuje żądania do łącza jednym protokołem dla każdego transportu adresu", async () => {
  const sent: Array<Record<string, unknown>> = [];
  for (const text of ["unix:///tmp/usluga.sock", "tls://chmura.example:8443", "tcp://127.0.0.1:7000"]) {
    const endpoint = parseEndpoint(text);
    expect(endpoint.value).toBeDefined();
    const link = { settings: readCloudSettings({}, "design-studio"), send: async (header: Record<string, unknown>) => (sent.push(header), { ok: true }) } as unknown as CloudLink;
    const channel = channelOf(link, "render");
    expect(channel.descriptor).toEqual({ kind: "cloud", environment: "studio", environmentId: undefined, profile: "render" });
    await channel.send({ op: "stan", strefa: "design-studio" }, { readOnly: true });
  }
  expect(sent).toHaveLength(3);
  expect(new Set(sent.map((header) => JSON.stringify(header))).size).toBe(1);
});

test("adres chmury jest neutralny, a niedostępność wskazuje zmienną adresu środowiska", () => {
  const settings = readCloudSettings({}, "design-studio");
  expect(settings.endpoint).toBe("");
  const resolved = resolveTarget(settings);
  expect(resolved.reasons?.[0]).toContain("DANACO_VM_CLOUD_DESIGN_STUDIO_ENDPOINT");
  expect(resolveTarget(readCloudSettings({ DANACO_VM_CLOUD_LINUX_ENDPOINT: "http://x" }, "linux")).reasons?.[0]).toContain("DANACO_VM_CLOUD_LINUX_ENDPOINT");
});

test("obie formy współistnieją: zestaw backendów zawiera formę lokalną i chmurową", () => {
  const backends = createBackends();
  expect([...FORMS]).toEqual(["local", "cloud"]);
  expect(backends.local.form).toBe("local");
  expect(backends.cloud.form).toBe("cloud");
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Koniec pliku.
// -----------------------------------------------------------------------------
