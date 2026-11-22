// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: remote/target-tool (program remote, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie SessionTarget, którym agent i Operator wskazują cel wykonania
//   narzędzi sesji: wykaz celów, rejestracja celu SSH (także za hostami pośrednimi), próba połączenia,
//   przygotowanie celu (provisioning Code CLI i programów) oraz przełączenie celu sesji. Operacje sieciowe
//   przechodzą przez kontrolę uprawnień jako działania sieciowe z hostem celu.
// Zależności: rdzeń narzędzi natywnych, wybór celu z modułu selection oraz procedura przygotowania celu
//   z warstwy transportu wykonania i odczyt konfiguracji celu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { resolveRemoteSettings } from "../../../config/targets.ts";
import { ProvisionError, ensureEngine } from "../../../transport/provision.ts";
import { ToolError, defineCommandTool } from "../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolDefinition, ToolResult } from "../core/index.ts";
import { LOCAL_NAME, TargetSelection } from "./selection.ts";
import type { TargetInfo, TargetSpec } from "./selection.ts";

/** Nazwa interfejsu wyboru celu w `context.service`. */
const SELECTION_SERVICE = "target";
const PROBE_TIMEOUT_MS = 30_000;

const NAME: JsonSchemaProperty = { type: "string", minLength: 1, maxLength: 32, description: "Nazwa celu (litera, potem litery, cyfry, myślnik lub podkreślenie); local oznacza host lokalny. Domyślnie brak (wymagana poza poleceniem test, które używa celu bieżącego)." };

type Input = Record<string, unknown>;

function selectionOf(context: ToolContext): TargetSelection {
  return context.service<TargetSelection>(SELECTION_SERVICE);
}

function text(input: Input, key: string): string | undefined {
  const value = input[key];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function nameOf(input: Input): string {
  const name = text(input, "name");
  if (name === undefined) throw new ToolError("invalid_argument", "Wymagane jest pole name.");
  return name;
}

function describeInfo(info: TargetInfo, active = false): string {
  const via = info.via.length > 0 ? " przez " + info.via.join(" → ") : "";
  return (active ? "* " : "  ") + info.name + (info.kind === "local" ? " (host lokalny)" : " " + info.kind + " " + info.host + via);
}

/** Zgoda na operację sieciową wobec celu: host celu jest podany w żądaniu, więc reguły domen i klasyfikator go widzą. */
async function requireNetwork(context: ToolContext, input: Input, info: TargetInfo): Promise<void> {
  const decision = await context.permission({ tool: context.call.tool, sideEffects: "network", input, target: info.host === "" ? info.name : info.host });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na operację sieciową wobec celu " + info.name + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
}

function specOf(input: Input): TargetSpec {
  const host = text(input, "host");
  if (host === undefined) throw new ToolError("invalid_argument", "Rejestracja celu wymaga pola host.");
  const spec: TargetSpec = { host };
  const port = input["port"];
  if (typeof port === "number") spec.port = port;
  const user = text(input, "user");
  if (user !== undefined) spec.user = user;
  const keyFile = text(input, "key_file");
  if (keyFile !== undefined) spec.keyFile = keyFile;
  const knownHosts = text(input, "known_hosts");
  if (knownHosts !== undefined) spec.knownHosts = knownHosts;
  if (input["auth_method"] === "key" || input["auth_method"] === "agent") spec.authMethod = input["auth_method"];
  const check = input["host_key_check"];
  if (check === "accept-new" || check === "yes" || check === "no") spec.hostKeyCheck = check;
  const cwd = text(input, "remote_cwd");
  if (cwd !== undefined) spec.remoteCwd = cwd;
  if (typeof input["connect_timeout_s"] === "number") spec.connectTimeoutS = input["connect_timeout_s"];
  if (Array.isArray(input["via"])) spec.via = input["via"].filter((item): item is string => typeof item === "string");
  return spec;
}

async function runList(_input: Input, context: ToolContext): Promise<ToolResult> {
  const targets = selectionOf(context).list();
  return { text: targets.map((info) => describeInfo(info, info.active)).join("\n"), data: { targets } };
}

async function runRegister(input: Input, context: ToolContext): Promise<ToolResult> {
  const info = selectionOf(context).register(nameOf(input), specOf(input));
  context.audit({ event: "target_register", target: info.name, host: info.host });
  return { text: "Zarejestrowano cel " + describeInfo(info).trim() + ". Próba połączenia: action=test; wybór celu: action=select.", data: { target: info } };
}

async function runRemove(input: Input, context: ToolContext): Promise<ToolResult> {
  const name = nameOf(input);
  selectionOf(context).remove(name);
  context.audit({ event: "target_remove", target: name });
  return { text: "Usunięto cel " + name + ".", data: { removed: name } };
}

async function runTest(input: Input, context: ToolContext): Promise<ToolResult> {
  const selection = selectionOf(context);
  const name = text(input, "name") ?? selection.info().name;
  const info = selection.list().find((item) => item.name === name);
  if (info === undefined) throw new ToolError("not_found", "Cel " + name + " nie jest zarejestrowany.");
  await requireNetwork(context, input, info);
  const outcome = await selection.transportOf(name).spawn({ argv: ["sh", "-c", 'printf "%s %s" "$(uname -sm)" "$(id -un)"'], timeoutMs: PROBE_TIMEOUT_MS });
  const ok = outcome.exitCode === 0 && !outcome.timedOut;
  const detail = ok ? outcome.stdout.trim() : outcome.timedOut ? "przekroczono limit czasu" : (outcome.stderr.trim().split("\n")[0] ?? "kod " + String(outcome.exitCode));
  return { text: (ok ? "Połączenie z celem " + name + " działa: " : "Połączenie z celem " + name + " nie powiodło się: ") + detail + " (" + String(Math.round(outcome.durationMs)) + " ms).", isError: !ok, data: { target: name, ok, exit_code: outcome.exitCode, detail, duration_ms: outcome.durationMs } };
}

async function runProvision(input: Input, context: ToolContext): Promise<ToolResult> {
  const selection = selectionOf(context);
  const name = nameOf(input);
  const info = selection.list().find((item) => item.name === name);
  if (info === undefined || info.kind === "local") throw new ToolError("invalid_argument", "Przygotowanie dotyczy zarejestrowanego celu zdalnego.");
  await requireNetwork(context, input, info);
  const settings = resolveRemoteSettings(context.env).provision;
  try {
    const result = await ensureEngine(selection.transportOf(name), settings);
    const missing = result.missingPrograms.length > 0 ? "; brakujące programy: " + result.missingPrograms.join(", ") : "";
    return { text: "Cel " + name + ": " + result.status + ", " + result.binaryPath + " (" + result.version + ")" + missing + ".", data: { target: name, ...result } };
  } catch (failure) {
    if (failure instanceof ProvisionError) return { text: "Przygotowanie celu " + name + " nie powiodło się: " + failure.message + ".", isError: true, data: { target: name, code: failure.code } };
    throw failure;
  }
}

async function runSelect(input: Input, context: ToolContext): Promise<ToolResult> {
  const selection = selectionOf(context);
  const name = nameOf(input);
  const target = selection.list().find((item) => item.name === name);
  if (target === undefined) throw new ToolError("not_found", "Cel " + name + " nie jest zarejestrowany.", "Wykaz celów zwraca action=list.");
  if (target.kind !== "local") await requireNetwork(context, input, target);
  const info = selection.select(name);
  context.audit({ event: "target_select", target: info.name, host: info.host });
  return { text: "Bieżący cel sesji: " + describeInfo(info).trim() + ". Kolejne wywołania narzędzi działają na tym celu.", data: { target: info } };
}

/** Narzędzie `SessionTarget`: wybór i obsługa celu wykonania narzędzi sesji. */
const sessionTarget: ToolDefinition = defineCommandTool({
  name: "SessionTarget",
  title: "Cel wykonania",
  description:
    "Wskazuje, gdzie wykonują się narzędzia sesji: na hoście lokalnym albo na hoście SSH (także za hostami pośrednimi). list pokazuje cele, register zapisuje cel SSH (host, port, user, key_file, remote_cwd, via), test sprawdza połączenie, provision zapewnia Code CLI i programy na celu, select przełącza cel sesji, remove usuwa zapis. Po select Bash, Read, Write, Edit, SearchFile, SearchContent i Stat działają na wybranym celu, a ścieżki odnoszą się do niego. Operacje na celu zdalnym są działaniami sieciowymi.",
  sideEffects: "network",
  annotations: { openWorldHint: true },
  defaultCommand: "list",
  commands: {
    list: { description: "wykaz celów z oznaczeniem celu bieżącego", sideEffects: "read", properties: {}, run: runList },
    register: {
      description: "zapisuje albo zastępuje cel SSH; połączenia nie nawiązuje",
      sideEffects: "write",
      properties: {
        name: NAME,
        host: { type: "string", minLength: 1, description: "Nazwa albo adres hosta SSH. Domyślnie brak (wymagany)." },
        port: { type: "integer", minimum: 1, maximum: 65535, description: "Port SSH. Domyślnie 22." },
        user: { type: "string", minLength: 1, description: "Konto na hoście. Domyślnie konto z konfiguracji klienta SSH." },
        key_file: { type: "string", minLength: 1, description: "Plik klucza prywatnego na hoście lokalnym albo na hoście poprzedzającym w kaskadzie. Domyślnie klucz domyślny klienta." },
        known_hosts: { type: "string", minLength: 1, description: "Plik znanych hostów. Domyślnie plik klienta SSH." },
        auth_method: { type: "string", enum: ["key", "agent"], description: "Uwierzytelnienie: klucz albo agent kluczy. Domyślnie key." },
        host_key_check: { type: "string", enum: ["accept-new", "yes", "no"], description: "Polityka klucza hosta (StrictHostKeyChecking). Domyślnie accept-new." },
        remote_cwd: { type: "string", minLength: 1, description: "Katalog roboczy narzędzi na hoście; ścieżka względna liczy się od katalogu domowego. Domyślnie katalog domowy." },
        connect_timeout_s: { type: "integer", minimum: 1, maximum: 600, description: "Limit nawiązania połączenia w sekundach. Domyślnie 15." },
        via: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 8, description: "Nazwy zarejestrowanych celów pośrednich kaskady, od najbliższego. Domyślnie brak." },
      },
      required: ["name", "host"],
      run: runRegister,
    },
    remove: { description: "usuwa zapis celu; cel bieżący i cel pośredni innego celu zostają", sideEffects: "write", properties: { name: NAME }, required: ["name"], run: runRemove },
    test: { description: "sprawdza połączenie z celem krótkim poleceniem", sideEffects: "network", properties: { name: NAME }, run: runTest },
    provision: { description: "zapewnia Code CLI i programy zdalne na celu zgodnie z konfiguracją przygotowania", sideEffects: "network", properties: { name: NAME }, required: ["name"], run: runProvision },
    select: { description: "przełącza cel sesji; local wraca do hosta lokalnego", sideEffects: "network", properties: { name: NAME }, required: ["name"], run: runSelect },
  },
});

export { LOCAL_NAME, SELECTION_SERVICE, sessionTarget };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
