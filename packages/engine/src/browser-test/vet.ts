// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/browser-test/vet.ts
// Responsibility:   Kontrola wywołań narzędzi przeglądarki w testach E2E: odmowa narzędzi niebezpiecznych, ochrona sekretów wpisywanych w formularze, poprawność klawiszy i kliknięć, ścieżki plików w katalogu przebiegów projektu oraz dozwolone adresy.
// Dependencies:     biblioteka standardowa (node:path).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { isAbsolute, relative, resolve, sep } from "node:path";

/** Konfiguracja kontroli. */
interface VetConfig {
  /** Katalog projektu aplikacji. */
  projectDir: string;
  /** Katalog przebiegów (`<projekt>/.danaco-test/runs`). */
  runsDir: string;
  /** Dozwolone źródła (`https://host`, `http://localhost:3000`); wartość `*` dopuszcza wszystkie. */
  allowedOrigins: readonly string[];
}

/** Stan kontekstu przeglądarki zmieniany przez kontrolę. */
interface VetState {
  /** Wartości sekretów; wpisanie ich wolno tylko w polach tekstowych po odwołaniu do elementu. */
  secrets: ReadonlySet<string>;
  secretsUnreadable: boolean;
  /** Okno przeglądarki widoczne na pulpicie: schowek i środkowy przycisk są wyłączone. */
  headed: boolean;
  /** Sekret wpisany w bieżącym kontekście (do zamknięcia przeglądarki). */
  secretTyped: boolean;
  /** Sekret wpisany kiedykolwiek w sesji. */
  secretEver: boolean;
  /** Skrypt strony uruchomiony w bieżącym kontekście. */
  scripted: boolean;
}

/** Wywołanie JSON-RPC `tools/call` przekazywane do serwera przeglądarki. */
interface ToolCallMessage {
  id?: string | number;
  method?: string;
  params?: { name?: string; arguments?: Record<string, unknown> };
}

const REFUSED: ReadonlyMap<string, string> = new Map([
  ["browser_drop", "dropping files or data onto a page is not part of a test run"],
  ["browser_file_upload", "uploading local files to a page is not part of a test run"],
  ["browser_install", "browser downloads go through the test installer, not the browser server"],
  ["browser_run_code_unsafe", "arbitrary code with page access is never needed to test a page"],
  ["browser_route", "request rewriting is not part of a test run"],
  ["browser_unroute", "request rewriting is not part of a test run"],
]);

const REF = /^(f\d+)?e\d+$/;
const MODIFIER = /^((Shift|Control|Alt|Meta)(Left|Right)?|ControlOrMeta)$/;
const KEY =
  /^([\x20-\x7e]|Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2])|Numpad([0-9]|Add|Subtract|Multiply|Divide|Decimal|Enter)|Escape|Backquote|Minus|Equal|Backslash|Backspace|Tab|BracketLeft|BracketRight|CapsLock|Semicolon|Quote|Enter|Comma|Period|Slash|Space|AltGraph|ContextMenu|PrintScreen|ScrollLock|Pause|PageUp|PageDown|Insert|Delete|Home|End|Arrow(Left|Up|Right|Down)|AudioVolume(Mute|Down|Up)|MediaTrack(Next|Previous)|MediaPlayPause|NumLock)$/;
const FILE_KEYS = ["filename", "fileName"] as const;

function splitChord(chord: string): string[] {
  const parts: string[] = [];
  let current = "";
  for (const ch of chord) {
    if (ch === "+" && current !== "") {
      parts.push(current);
      current = "";
    } else current += ch;
  }
  parts.push(current);
  return parts;
}

/** Ocena klawisza: `null` poprawny, `"malformed"` błędna nazwa, `"clipboard"` skrót schowka przy wyłączonym schowku. */
function pressKeyProblem(key: unknown, clipboardOff: boolean): "malformed" | "clipboard" | null {
  if (typeof key !== "string") return "malformed";
  const parts = splitChord(key);
  const last = parts[parts.length - 1] ?? "";
  if (!parts.slice(0, -1).every((part) => MODIFIER.test(part)) || !(KEY.test(last) || MODIFIER.test(last))) return "malformed";
  if (!clipboardOff) return null;
  const alias: Record<string, string> = { keyc: "c", keyx: "x", keyv: "v", numpad0: "insert", numpaddecimal: "delete" };
  const norm = parts.map((part) => {
    const base = part.toLowerCase().replace(/(left|right)$/, "");
    return alias[base] ?? base;
  });
  const has = (...names: string[]): boolean => names.some((name) => norm.includes(name));
  return (has("control", "meta", "controlormeta") && has("c", "x", "v", "insert")) || (has("shift") && has("insert", "delete")) ? "clipboard" : null;
}

function isSecretField(state: VetState, field: unknown): field is { value: string; type: string; target?: unknown; ref?: unknown } {
  if (typeof field !== "object" || field === null) return false;
  const item = field as { value?: unknown; type?: unknown };
  return typeof item.value === "string" && state.secrets.has(item.value) && (item.type === "textbox" || item.type === "slider");
}

/** Wartość sekretu użytego w wywołaniu albo `null`. */
function namedSecret(state: VetState, tool: string, args: Record<string, unknown>): string | null {
  if (state.secretsUnreadable && (tool === "browser_type" || tool === "browser_fill_form")) return "(unknown: the secrets file could not be read)";
  if (state.secrets.size === 0) return null;
  if (tool === "browser_type" && typeof args["text"] === "string" && state.secrets.has(args["text"])) return args["text"];
  if (tool === "browser_fill_form" && Array.isArray(args["fields"])) {
    const found = args["fields"].find((field) => isSecretField(state, field));
    if (found !== undefined) return (found as { value: string }).value;
  }
  return null;
}

/** Odwołania do elementów (`target`, `ref`) w argumentach i polach formularza. */
function elementTargets(args: Record<string, unknown>, state: VetState, secretOnly: boolean, tool: string): unknown[] {
  const found: unknown[] = [];
  const take = (object: Record<string, unknown>): void => {
    for (const [key, value] of Object.entries(object)) if (/(target|ref)$/i.test(key) && value !== undefined) found.push(value);
  };
  if (!secretOnly || tool === "browser_type") take(args);
  if (Array.isArray(args["fields"])) {
    for (const field of args["fields"]) if (typeof field === "object" && field !== null && (!secretOnly || isSecretField(state, field))) take(field as Record<string, unknown>);
  }
  return found;
}

function insideRuns(config: VetConfig, path: string): boolean {
  const rel = relative(config.runsDir, path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function originAllowed(config: VetConfig, url: string): boolean {
  if (config.allowedOrigins.includes("*")) return true;
  try {
    return config.allowedOrigins.includes(new URL(url).origin);
  } catch {
    return false;
  }
}

/**
 * Ocenia jedną wiadomość kierowaną do serwera przeglądarki.
 *
 * @returns `null`, gdy wywołanie jest dozwolone, w przeciwnym razie powód odmowy do pokazania agentowi.
 *          Funkcja uzupełnia `state` (sekret wpisany, skrypt uruchomiony).
 */
function vetBrowserCall(message: unknown, config: VetConfig, state: VetState): string | null {
  if (Array.isArray(message)) return "JSON-RPC batch requests are refused (send one request per line)";
  const call = message as ToolCallMessage | null;
  if (call === null || typeof call !== "object" || call.method !== "tools/call" || call.params === undefined) return null;
  const tool = call.params.name ?? "";
  const refusal = REFUSED.get(tool);
  if (refusal !== undefined) return `${tool} is refused: ${refusal}`;
  const args = call.params.arguments;
  if (typeof args !== "object" || args === null) return null;

  const secret = namedSecret(state, tool, args);
  if (secret !== null) {
    if (call.id === undefined) return "a call that types a secret must carry a request id";
    if (Array.isArray(args["fields"]) && args["fields"].some((field) => isSecretField(state, field) && field.type === "slider")) return "a secret goes into a text field, not a slider";
    if (args["submit"] === true) return "a secret is typed without submit:true: type it, then press Enter or click the sign-in button";
    if (state.secretsUnreadable) return "the secrets file could not be read, so no secret is typed this session";
    const targets = elementTargets(args, state, true, tool);
    const bad = elementTargets(args, state, false, tool).find((target) => typeof target !== "string" || !REF.test(target)) ?? targets.find((target) => typeof target !== "string" || !REF.test(target));
    if (bad !== undefined || targets.length === 0) return `a secret is typed only into an element named by its snapshot ref (e12 / f1e12), never by a selector: ${JSON.stringify(String(bad ?? "").slice(0, 60))}`;
    if (state.scripted) return "page script already ran in this browser context, so the secret is not typed into it: close the browser, open the page fresh and sign in first";
    if (FILE_KEYS.some((key) => args[key] !== undefined)) return "a call that types a secret does not also save a file: take the picture or snapshot in a call of its own";
    if (tool === "browser_type" && args["slowly"] === true) return "a secret is filled, never typed key by key";
    state.secretTyped = true;
    state.secretEver = true;
  }
  if (state.secretTyped) {
    if (tool === "browser_wait_for" && (args["text"] !== undefined || args["textGone"] !== undefined)) return "a secret was typed in this browser context, so browser_wait_for with text is off until the browser is closed: wait a fixed time or use browser_snapshot";
    if (tool === "browser_network_request") return "a secret was typed in this browser context, so request details are off until the browser is closed; the numbered list stays available";
    if (tool === "browser_network_requests" && args["filter"] !== undefined) return "a secret was typed in this browser context, so browser_network_requests is used without filter until the browser is closed";
    if (tool === "browser_find") return "a secret was typed in this browser context, so browser_find is off until the browser is closed: use browser_snapshot";
    if (tool === "browser_evaluate") return "a secret was typed in this browser context, so page script is off until the browser is closed";
    const selector = elementTargets(args, state, false, tool).find((target) => typeof target !== "string" || !REF.test(target));
    if (selector !== undefined && secret === null) return `a secret was typed in this browser context, so elements are named by snapshot ref only: ${JSON.stringify(String(selector).slice(0, 60))}`;
  }
  const moved = state.secretEver || state.secretTyped;
  if (tool === "browser_press_key") {
    const problem = pressKeyProblem(args["key"], moved || state.headed);
    if (problem === "clipboard") return moved ? "a secret was typed in this browser, so clipboard chords are off for the rest of the session: press single keys" : "the test browser has a window on this desktop, so clipboard chords are off: press single keys";
    if (problem !== null) return `browser_press_key takes a key name exactly as the browser tool spells it ("Enter", "Control+A"): ${JSON.stringify(String(args["key"]).slice(0, 40))} is not one`;
  }
  if (tool === "browser_click" && args["button"] !== undefined && args["button"] !== "left" && (moved || state.headed)) return "only plain left-button clicks are made in this browser (a middle click can paste the current selection)";
  if (tool === "browser_drag" && moved) return "a secret was typed in this browser, so browser_drag is off for the rest of the session";
  if (tool === "browser_evaluate") state.scripted = true;
  if (args["paths"] !== undefined) return "paths: local file lists are refused";
  for (const key of FILE_KEYS) {
    const value = args[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || value === "") return `${key} must be a file path under ${relative(config.projectDir, config.runsDir)}/`;
    const absolute = isAbsolute(value) ? resolve(value) : resolve(config.projectDir, value);
    if (!insideRuns(config, absolute) || absolute.split(sep).includes("..")) return `${key} ${JSON.stringify(value)} must be a file under ${config.runsDir}/<run>/`;
    if (call.id === undefined) return `${key}: a call that saves a file must carry a request id`;
  }
  const url = args["url"];
  if (url !== undefined) {
    if (typeof url !== "string") return "url must be a URL";
    if (/[\u0000-\u001f\u007f\u0085\u2028\u2029]/.test(url)) return "url holds a control character (a tab or a line break), which a URL parser drops silently";
    if (url !== "about:blank") {
      const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(url) || /^(about|blob|data|file|javascript|view-source):/i.test(url);
      const full = hasScheme ? url : (/^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(url) ? "http://" : "https://") + url;
      if (!originAllowed(config, full)) return `url ${JSON.stringify(url.slice(0, 200))} is not an allowed origin (${config.allowedOrigins.join(" ")})`;
    }
  }
  return null;
}

/** Stan początkowy kontekstu przeglądarki. */
function newVetState(secrets: Iterable<string> = [], options: { headed?: boolean; secretsUnreadable?: boolean } = {}): VetState {
  return { secrets: new Set(secrets), secretsUnreadable: options.secretsUnreadable ?? false, headed: options.headed ?? false, secretTyped: false, secretEver: false, scripted: false };
}

/** Zamknięcie przeglądarki zdejmuje ograniczenia kontekstu; ograniczenia całej sesji zostają. */
function resetBrowserContext(state: VetState): void {
  state.secretTyped = false;
  state.scripted = false;
}

export { newVetState, pressKeyProblem, resetBrowserContext, vetBrowserCall };
export type { ToolCallMessage, VetConfig, VetState };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
