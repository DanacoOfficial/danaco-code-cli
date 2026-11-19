// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rejestr serwerów MCP dostarczanych z Code CLI (odpowiedniki przeglądarki Playwright i proxy do Chrome):
// sama rejestracja i cykl życia bez zależności od konkretnego produktu dostawcy. Dostępność serwera
// ustala wstrzykiwana sonda zasobów; brak zasobu oznacza serwer niedostępny z jasnym powodem, nie brak mechanizmu.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { TransportError, TransportSpec } from "./transport-types.ts";

/** Sonda zasobów środowiska: obecność i położenie zasobu potrzebnego serwerowi wbudowanemu. */
interface ResourceProbe {
  has(resource: string): boolean;
  locate(resource: string): string | undefined;
}

type BuiltinAvailability =
  | { available: true; spec: TransportSpec }
  | { available: false; reason: string };

/** Opis serwera wbudowanego: nazwa, streszczenie, wymagane zasoby i rozstrzygnięcie dostępności. */
interface BuiltinServerDescriptor {
  name: string;
  summary: string;
  requires: string[];
  availability(probe: ResourceProbe): BuiltinAvailability;
}

type BuiltinServerStatus = "ready" | "unavailable" | "unknown";

interface BuiltinResolution {
  name: string;
  status: BuiltinServerStatus;
  summary?: string;
  spec?: TransportSpec;
  reason?: string;
}

interface BuiltinServerRegistry {
  register(descriptor: BuiltinServerDescriptor): Result<void, TransportError>;
  names(): string[];
  describe(name: string): BuiltinServerDescriptor | undefined;
  resolve(name: string, probe: ResourceProbe): BuiltinResolution;
  select(names: string[], probe: ResourceProbe): BuiltinResolution[];
}

function resolveDescriptor(descriptor: BuiltinServerDescriptor, probe: ResourceProbe): BuiltinResolution {
  const availability = descriptor.availability(probe);
  if (availability.available) return { name: descriptor.name, status: "ready", summary: descriptor.summary, spec: availability.spec };
  return { name: descriptor.name, status: "unavailable", summary: descriptor.summary, reason: availability.reason };
}

/** Pusty rejestr serwerów wbudowanych; duplikat nazwy jest odrzucany jako błąd konfiguracji. */
function createBuiltinServerRegistry(): BuiltinServerRegistry {
  const descriptors = new Map<string, BuiltinServerDescriptor>();
  return {
    register(descriptor: BuiltinServerDescriptor): Result<void, TransportError> {
      if (descriptor.name.trim() === "") return err({ code: "config", message: "builtin server name is empty" });
      if (descriptors.has(descriptor.name)) return err({ code: "config", message: `builtin server "${descriptor.name}" is already registered` });
      descriptors.set(descriptor.name, descriptor);
      return ok(undefined);
    },
    names(): string[] {
      return [...descriptors.keys()];
    },
    describe(name: string): BuiltinServerDescriptor | undefined {
      return descriptors.get(name);
    },
    resolve(name: string, probe: ResourceProbe): BuiltinResolution {
      const descriptor = descriptors.get(name);
      if (descriptor === undefined) return { name, status: "unknown", reason: `builtin server "${name}" is not registered` };
      return resolveDescriptor(descriptor, probe);
    },
    select(names: string[], probe: ResourceProbe): BuiltinResolution[] {
      const seen = new Set<string>();
      const out: BuiltinResolution[] = [];
      for (const name of names) {
        if (seen.has(name)) continue;
        seen.add(name);
        const descriptor = descriptors.get(name);
        out.push(descriptor === undefined ? { name, status: "unknown", reason: `builtin server "${name}" is not registered` } : resolveDescriptor(descriptor, probe));
      }
      return out;
    },
  };
}

/** Serwer przeglądarki uruchamiany jako proces potomny; wymaga środowiska uruchomieniowego i skryptu serwera. */
function browserServerDescriptor(): BuiltinServerDescriptor {
  return {
    name: "browser",
    summary: "Automatyzacja przeglądarki jako serwer MCP uruchamiany w procesie potomnym.",
    requires: ["browser-runtime", "browser-server-script"],
    availability(probe: ResourceProbe): BuiltinAvailability {
      const runtime = probe.locate("browser-runtime");
      const script = probe.locate("browser-server-script");
      if (runtime === undefined) return { available: false, reason: "brak środowiska uruchomieniowego przeglądarki" };
      if (script === undefined) return { available: false, reason: "brak skryptu serwera przeglądarki" };
      return { available: true, spec: { kind: "stdio", command: runtime, args: [script] } };
    },
  };
}

/** Proxy do przeglądarki Chrome dostępne przez bramę; wymaga skonfigurowanego adresu proxy. */
function chromeServerDescriptor(): BuiltinServerDescriptor {
  return {
    name: "chrome",
    summary: "Proxy do przeglądarki Chrome jako serwer wbudowany dostępny przez bramę.",
    requires: ["chrome-proxy-url"],
    availability(probe: ResourceProbe): BuiltinAvailability {
      const url = probe.locate("chrome-proxy-url");
      if (url === undefined) return { available: false, reason: "brak adresu proxy do Chrome w konfiguracji" };
      return { available: true, spec: { kind: "proxy", url } };
    },
  };
}

/** Rejestr z domyślnym kompletem serwerów wbudowanych Code CLI (przeglądarka i proxy do Chrome). */
function defaultBuiltinServerRegistry(): BuiltinServerRegistry {
  const registry = createBuiltinServerRegistry();
  registry.register(browserServerDescriptor());
  registry.register(chromeServerDescriptor());
  return registry;
}

export { createBuiltinServerRegistry, defaultBuiltinServerRegistry, browserServerDescriptor, chromeServerDescriptor };
export type { ResourceProbe, BuiltinAvailability, BuiltinServerDescriptor, BuiltinServerStatus, BuiltinResolution, BuiltinServerRegistry };
