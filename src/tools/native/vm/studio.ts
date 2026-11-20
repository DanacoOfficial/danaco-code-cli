// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolResult } from "../core/index.ts";
import { clientValue, flagOf, invalid, numberOf, profileOf, runClient, serverPath, studioProfile, textOf } from "./call.ts";
import type { Call } from "./call.ts";
import { CLIENT_FLAGS, CLIENT_OPERATIONS, STUDIO_PROFILES } from "./names.ts";
import { clientOutcome, compact, failure, isRecord, parseJson } from "./output.ts";
import type { Json } from "./output.ts";
import { idleName } from "./idle.ts";
import { describeImage, sessionImagePath } from "./screen.ts";
import { moveSandbox } from "./state.ts";

/** Opcje renderu pliku `.blend`, HyperFrames i `.kdenlive` jako pary flaga–wartość. */
function renderOptions(call: Call): string[] {
  const pairs: [string, number | string | null][] = [
    [CLIENT_FLAGS.samples, numberOf(call.input, "samples")],
    [CLIENT_FLAGS.resolution, textOf(call.input, "resolution")],
    [CLIENT_FLAGS.frames, textOf(call.input, "frames")],
    [CLIENT_FLAGS.format, textOf(call.input, "format")],
    [CLIENT_FLAGS.quality, textOf(call.input, "quality")],
    [CLIENT_FLAGS.fps, numberOf(call.input, "fps")],
    [CLIENT_FLAGS.crf, numberOf(call.input, "crf")],
  ];
  return pairs.flatMap(([flag, value]) => (value === null || value === "" ? [] : [flag, clientValue(String(value), flag)]));
}

/** Render finalny poza gniazdem: dokładnie jeden tryb — zlecenie, wykaz, anulowanie albo odbiór. */
async function toolRender(call: Call): Promise<ToolResult> {
  const path = textOf(call.input, "path");
  const cancel = textOf(call.input, "cancel_id");
  const fetch = textOf(call.input, "fetch_id");
  const listing = flagOf(call.input, "list");
  if ([path !== "", cancel !== "", fetch !== "", listing].filter(Boolean).length !== 1) throw invalid("Podaj dokładnie jedno z pól: path (zlecenie renderu), list, cancel_id, fetch_id.");
  const operation: string[] = [CLIENT_OPERATIONS.render];
  if (listing) operation.push(CLIENT_FLAGS.list, ...(flagOf(call.input, "all") ? [CLIENT_FLAGS.all] : []));
  else if (cancel !== "") operation.push(CLIENT_FLAGS.cancel, clientValue(cancel, "cancel_id"));
  else if (fetch !== "") operation.push(CLIENT_FLAGS.fetch, clientValue(fetch, "fetch_id"), CLIENT_FLAGS.target, serverPath(call.context, "write", textOf(call.input, "target_dir"), "target_dir"));
  else operation.push(clientValue(path, "path"), ...renderOptions(call));
  operation.push(...studioProfile(call));
  return clientOutcome(await runClient(call, operation, call.settings.numbers.RENDER_TIMEOUT_S), listing ? "brak renderów" : "OK");
}

function sheetLine(response: Json | undefined): string {
  if (!isRecord(response)) return "";
  const rest = Object.fromEntries(Object.entries(response).filter(([key]) => !["arkusz_id", "ocena", "plik"].includes(key)));
  const head = "arkusz " + String(response["arkusz_id"] ?? "?") + ": ocena " + (isRecord(response["ocena"]) || Array.isArray(response["ocena"]) ? compact({ ocena: response["ocena"] }).replace(/^ocena: /, "") : String(response["ocena"] ?? "?"));
  const tail = compact(rest);
  return tail === "" ? head : head + "\n" + tail;
}

/** Ścieżka obrazu arkusza albo pusty napis, gdy wywołanie żąda samego stanu. */
function sheetImage(call: Call): string {
  const target = textOf(call.input, "target");
  const wantsImage = target !== "" || flagOf(call.input, "attach") || textOf(call.input, "diff_since") !== "";
  if (flagOf(call.input, "state") && wantsImage) throw invalid("Pole state=true wyklucza pola target, attach i diff_since.");
  if (!wantsImage) return "";
  return target === "" ? sessionImagePath(call, "arkusz") : serverPath(call.context, "write", target, "target");
}

function sheetOperation(call: Call, image: string): string[] {
  const file = textOf(call.input, "file");
  return [
    CLIENT_OPERATIONS.sheet,
    ...(image === "" ? [CLIENT_FLAGS.state] : [CLIENT_FLAGS.target, image]),
    ...(file === "" ? [] : [CLIENT_FLAGS.file, clientValue(file, "file")]),
    ...studioProfile(call),
  ];
}

/** Bieżący arkusz podglądu: domyślnie sam stan; obraz PNG przy `target`, `attach=true` albo `diff_since`. */
async function toolSheet(call: Call): Promise<ToolResult> {
  const image = sheetImage(call);
  const operation = sheetOperation(call, image);
  const result = await runClient(call, operation, call.settings.numbers.SHEET_TIMEOUT_S);
  if (result.code !== 0) return failure(result);
  const response = parseJson(result.stdout);
  const head = sheetLine(response) || clientOutcome(result).text;
  if (image === "") return { text: head, data: { response } };
  const saved = isRecord(response) && typeof response["plik"] === "string" ? response["plik"] : image;
  const described = describeImage(call, saved, "plik");
  return { text: head + "\n" + described.text, data: { response, ...(isRecord(described.data) ? described.data : {}) }, ...(described.isError === true ? { isError: true } : {}) };
}

/** Tunel i adres podglądu sandboxa w dwóch wierszach. */
async function toolPreview(call: Call): Promise<ToolResult> {
  const result = await runClient(call, [CLIENT_OPERATIONS.preview, ...studioProfile(call)], call.settings.numbers.SHORT_TIMEOUT_S);
  const response = result.code === 0 ? parseJson(result.stdout) : undefined;
  if (!isRecord(response)) return clientOutcome(result);
  const links = Object.entries(response).filter(([, value]) => typeof value === "string" && /^ssh |https?:\/\//.test(value));
  return { text: links.length === 0 ? compact(response) : links.map(([key, value]) => key + ": " + String(value)).join("\n"), data: { response } };
}

/**
 * Stan sandboxa po zmianie profilu: wpis przechodzi pod klucz nowego profilu, a zadanie zegara starego profilu jest usuwane.
 * Wejście wywołania wskazuje odtąd nowy profil, więc koniec operacji ustawia zegar bezczynności nowego klucza.
 */
function followProfile(call: Call, next: string): void {
  const previous = moveSandbox(call.context, call.vmSession, profileOf(call), next);
  if (previous === undefined) return;
  call.context.deferred.cancel(idleName(call.pool, call.vmSession, previous));
  call.input["profile"] = next;
}

/** Zmienia narzędzie główne sandboxa i potwierdza gotowość sesji stanem puli. */
async function toolProfile(call: Call): Promise<ToolResult> {
  const next = textOf(call.input, "new_profile");
  const value = STUDIO_PROFILES[next];
  if (value === undefined) throw invalid("Pole new_profile przyjmuje: " + Object.keys(STUDIO_PROFILES).join(", ") + ".");
  const result = await runClient(call, [CLIENT_OPERATIONS.changeProfile, value, ...studioProfile(call)], call.settings.numbers.RUN_TIMEOUT_S);
  if (result.code !== 0) return failure(result);
  followProfile(call, next);
  const status = await runClient({ ...call, input: { profile: next } }, [CLIENT_OPERATIONS.status, CLIENT_FLAGS.profile, value], call.settings.numbers.STATUS_TIMEOUT_S);
  const state = status.code === 0 ? parseJson(status.stdout) : undefined;
  const sessions = isRecord(state) && Array.isArray(state["sesje"]) ? state["sesje"].filter(isRecord) : [];
  const own = sessions.find((item) => item["zadanie"] === call.vmSession);
  const ready = own === undefined ? "gotowość niepotwierdzona (brak sesji w stanie puli)" : own["gotowa"] === false ? "sesja jeszcze się przełącza" : "sesja gotowa";
  return { text: "profil zmieniony na " + next + "; " + ready, data: { profile: next, ready: own !== undefined && own["gotowa"] !== false } };
}

export { renderOptions, toolRender, toolSheet, toolPreview, toolProfile };
