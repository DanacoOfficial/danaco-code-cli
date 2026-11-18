// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Profil sesji może ograniczyć serwery MCP zgłaszane przez aplikację do listy
// `application.application_servers`. Reguły uprawnień nie obejmują serwerów aplikacji, dlatego
// usługa usuwa je z żądań, zanim trafią do silnika, tak jak robił to przekaźnik launchera.

// Konfigurację systemową i hooki sesji określa wyłącznie profil; hooki aplikacji zastąpiłyby
// hooki profilu, a prompt aplikacji jego konfigurację systemową.
const APPLICATION_SESSION_FIELDS = [
  "appendSystemPrompt",
  "appendSystemPromptFile",
  "systemPrompt",
  "customSystemPrompt",
  "hooks",
] as const;

function keepNames(mapping: unknown, allowed: ReadonlySet<string>): Record<string, unknown> | null {
  if (typeof mapping !== "object" || mapping === null || Array.isArray(mapping)) return null;
  const entries = Object.entries(mapping);
  if (entries.every(([name]) => allowed.has(name))) return null;
  return Object.fromEntries(entries.filter(([name]) => allowed.has(name)));
}

/** Zwraca `true`, gdy żądanie zostało zmienione; żądanie jest zmieniane w miejscu. */
function filterApplicationRequest(
  request: Record<string, unknown>,
  allowed: ReadonlySet<string>,
): boolean {
  let changed = false;
  if (request.subtype === "initialize") {
    for (const field of APPLICATION_SESSION_FIELDS) {
      if (request[field] !== undefined) {
        delete request[field];
        changed = true;
      }
    }
    const names = request.sdkMcpServers;
    if (Array.isArray(names)) {
      const kept = names.filter((name) => typeof name === "string" && allowed.has(name));
      if (kept.length !== names.length) {
        request.sdkMcpServers = kept;
        changed = true;
      }
    }
    for (const field of ["sdkMcpServerConfigs", "sdkMcpServerManifests"]) {
      const kept = keepNames(request[field], allowed);
      if (kept) {
        request[field] = kept;
        changed = true;
      }
    }
  } else if (request.subtype === "mcp_set_servers") {
    const kept = keepNames(request.servers, allowed);
    if (kept) {
      request.servers = kept;
      changed = true;
    }
  }
  return changed;
}

export { APPLICATION_SESSION_FIELDS, filterApplicationRequest };
