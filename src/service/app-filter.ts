// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Reguły uprawnień nie obejmują serwerów MCP aplikacji, dlatego usługa usuwa z żądań serwery
// spoza listy profilu, a także prompt i hooki aplikacji, bo konfigurację sesji określa profil.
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

// Żądanie jest zmieniane w miejscu; wynik wskazuje, czy cokolwiek usunięto.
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
