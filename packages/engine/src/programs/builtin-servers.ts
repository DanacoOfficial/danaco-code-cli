// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/builtin-servers.ts
// Responsibility:   moduł prowadzi rejestr serwerów wbudowanych wraz z ich rejestracją i rozstrzyganiem dostępności. Dostępność serwera ustala dostarczona sonda zasobów; brak wymaganego zasobu oznacza serwer niedostępny wraz z podaniem przyczyny. Domyślny komplet obejmuje serwer automatyzacji przeglądarki oraz serwer pośredniczący do przeglądarki Chrome.
// Dependencies:     moduł korzysta z funkcji err i ok oraz typu Result modułu shared oraz z typów błędu i specyfikacji transportu.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { TransportError, TransportSpec } from "./transport-types.ts";

/** To sonda zasobów środowiska: obecność i położenie zasobu potrzebnego serwerowi wbudowanemu. */
interface ResourceProbe {
  has(resource: string): boolean;
  locate(resource: string): string | undefined;
}

/**
 * To rozstrzygnięcie dostępności serwera wbudowanego: dostępny wraz ze specyfikacją transportu albo
 * niedostępny wraz z przyczyną.
 */
type BuiltinAvailability =
  | { available: true; spec: TransportSpec }
  | { available: false; reason: string };

/** To opis serwera wbudowanego: nazwa, streszczenie, wymagane zasoby i rozstrzygnięcie dostępności. */
interface BuiltinServerDescriptor {
  name: string;
  summary: string;
  requires: string[];
  availability(probe: ResourceProbe): BuiltinAvailability;
}

/** To status serwera wbudowanego: gotowy do użycia, niedostępny albo nieznany dla rejestru. */
type BuiltinServerStatus = "ready" | "unavailable" | "unknown";

/** To wynik rozstrzygnięcia serwera wbudowanego: nazwa, status oraz opcjonalnie streszczenie, specyfikacja transportu i przyczyna. */
interface BuiltinResolution {
  name: string;
  status: BuiltinServerStatus;
  summary?: string;
  spec?: TransportSpec;
  reason?: string;
}

/**
 * To rejestr serwerów wbudowanych udostępniający rejestrację opisu serwera, wykaz nazw, odczyt opisu oraz
 * rozstrzyganie dostępności pojedynczego serwera i wyboru serwerów.
 */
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

/**
 * Tworzy pusty rejestr serwerów wbudowanych. Rejestracja opisu z pustą nazwą albo z nazwą już
 * zarejestrowaną jest odrzucana jako błąd konfiguracji.
 *
 * @returns Nowy, pusty rejestr serwerów wbudowanych.
 */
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

/**
 * Tworzy opis serwera automatyzacji przeglądarki uruchamianego jako proces potomny. Serwer wymaga
 * środowiska uruchomieniowego przeglądarki oraz skryptu serwera; brak któregokolwiek zasobu czyni
 * serwer niedostępnym wraz z podaniem przyczyny.
 *
 * @returns Opis serwera wbudowanego automatyzacji przeglądarki.
 */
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

/**
 * Tworzy opis serwera pośredniczącego do przeglądarki Chrome dostępnego przez bramę. Serwer wymaga
 * skonfigurowanego adresu serwera pośredniczącego; jego brak czyni serwer niedostępnym wraz z przyczyną.
 *
 * @returns Opis serwera wbudowanego pośredniczącego do przeglądarki Chrome.
 */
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

/**
 * Tworzy rejestr wypełniony domyślnym kompletem serwerów wbudowanych, obejmującym serwer automatyzacji
 * przeglądarki oraz serwer pośredniczący do przeglądarki Chrome.
 *
 * @returns Rejestr serwerów wbudowanych z domyślnym kompletem opisów.
 */
function defaultBuiltinServerRegistry(): BuiltinServerRegistry {
  const registry = createBuiltinServerRegistry();
  registry.register(browserServerDescriptor());
  registry.register(chromeServerDescriptor());
  return registry;
}

export { createBuiltinServerRegistry, defaultBuiltinServerRegistry, browserServerDescriptor, chromeServerDescriptor };
export type { ResourceProbe, BuiltinAvailability, BuiltinServerDescriptor, BuiltinServerStatus, BuiltinResolution, BuiltinServerRegistry };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
