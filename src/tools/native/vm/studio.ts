// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: operacje właściwe dla puli studia projektowego maszyn wirtualnych.
// Odpowiedzialność: moduł składa opcje i warianty renderowania, zleca i odbiera wyniki renderu tym
// samym torem co pobranie, obsługuje arkusz podglądu wraz z obrazem, udostępnia adres podglądu
// sandboxa oraz zmienia profil sandboxa wraz z przeniesieniem stanu sesji i zegara bezczynności.
// Zależności: moduł korzysta z funkcji systemu plików środowiska wykonawczego, z typu ToolResult rdzenia
// narzędzi, z odczytu pól wejścia i rozsyłania wywołań, z przeniesienia sesji, z mapowania profili studia,
// z funkcji formatowania wyniku, z nazewnictwa zadania bezczynności, z typów renderu, z pomocniczych
// funkcji obrazu ekranu oraz z operacji na stanie maszyn i pobierania plików.

import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { ToolResult } from "../core/index.ts";
import { dispatch, flagOf, invalid, numberOf, profileOf, requestValue, serverPath, textOf } from "./call.ts";
import type { Call } from "./call.ts";
import { moveSession } from "./forms.ts";
import { STUDIO_PROFILES } from "./names.ts";
import { operationOutcome, compact, failure, isRecord, parseJson } from "./output.ts";
import type { Json } from "./output.ts";
import { idleName } from "./idle.ts";
import type { RenderOptions, RenderRequest } from "./requests.ts";
import { describeImage, referencePath, sessionImagePath } from "./screen.ts";
import { AREA, moveSandbox } from "./state.ts";
import { classifyIncoming, getSummary, storeIncoming } from "./transfer.ts";

function optionText(call: Call, name: string): string {
  const value = textOf(call.input, name);
  return value === "" ? "" : requestValue(value, name);
}

/** Opcje renderu pliku `.blend`, HyperFrames i `.kdenlive`; pole puste albo `null` zostawia wartość projektu. */
function renderOptions(call: Call): RenderOptions {
  return {
    samples: numberOf(call.input, "samples"),
    resolution: optionText(call, "resolution"),
    frames: optionText(call, "frames"),
    format: optionText(call, "format"),
    quality: optionText(call, "quality"),
    fps: numberOf(call.input, "fps"),
    crf: numberOf(call.input, "crf"),
  };
}

function renderRequest(call: Call, listing: boolean, cancel: string, fetch: string): RenderRequest {
  if (listing) return { mode: "list", all: flagOf(call.input, "all") };
  if (cancel !== "") return { mode: "cancel", id: requestValue(cancel, "cancel_id") };
  if (fetch !== "") return { mode: "fetch", id: requestValue(fetch, "fetch_id"), targetDir: serverPath(call.context, "write", textOf(call.input, "target_dir"), "target_dir") };
  return { mode: "order", path: requestValue(textOf(call.input, "path"), "path"), options: renderOptions(call) };
}

/**
 * Odbiór renderu tym samym torem co pobranie: backend zapisuje wyniki w katalogu sesji, a do `<target_dir>/render-<id>`
 * trafiają pliki nowe przeniesieniem i nadpisywane transakcją z migawką (`Undo`).
 */
async function fetchRender(call: Call, render: RenderRequest & { mode: "fetch" }): Promise<ToolResult> {
  const staging = join(call.context.session.area(AREA), "incoming", call.context.call.id);
  const result = await dispatch(call, { op: "render", render: { ...render, targetDir: staging } }, call.settings.numbers.RENDER_TIMEOUT_S);
  try {
    if (result.code !== 0) return failure(result);
    const name = "render-" + render.id;
    const source = join(staging, name);
    const target = join(render.targetDir, name);
    mkdirSync(source, { recursive: true });
    const items = classifyIncoming(call, source, target, false);
    const operationId = storeIncoming(call, source, items);
    const response = parseJson(result.stdout);
    const fields = isRecord(response) ? { ...response, katalog: target } : { katalog: target };
    return { text: getSummary(target, items, operationId, ""), data: { response: fields, operation: operationId } };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/** Funkcja dotyczy: render finalny poza gniazdem: dokładnie jeden tryb — zlecenie, wykaz, anulowanie albo odbiór. */
async function toolRender(call: Call): Promise<ToolResult> {
  const path = textOf(call.input, "path");
  const cancel = textOf(call.input, "cancel_id");
  const fetch = textOf(call.input, "fetch_id");
  const listing = flagOf(call.input, "list");
  if ([path !== "", cancel !== "", fetch !== "", listing].filter(Boolean).length !== 1) throw invalid("Podaj dokładnie jedno z pól: path (zlecenie renderu), list, cancel_id, fetch_id.");
  const render = renderRequest(call, listing, cancel, fetch);
  if (render.mode === "fetch") return fetchRender(call, render);
  return operationOutcome(await dispatch(call, { op: "render", render }, call.settings.numbers.RENDER_TIMEOUT_S), listing ? "brak renderów" : "OK");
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

/** Funkcja dotyczy: bieżący arkusz podglądu: domyślnie sam stan; obraz PNG przy `target`, `attach=true` albo `diff_since`. */
async function toolSheet(call: Call): Promise<ToolResult> {
  const image = sheetImage(call);
  const reference = image === "" ? "" : referencePath(call);
  const file = textOf(call.input, "file");
  const result = await dispatch(call, { op: "sheet", targetFile: image, file: file === "" ? "" : requestValue(file, "file") }, call.settings.numbers.SHEET_TIMEOUT_S);
  if (result.code !== 0) return failure(result);
  const response = parseJson(result.stdout);
  const head = sheetLine(response) || operationOutcome(result).text;
  if (image === "") return { text: head, data: { response } };
  const saved = isRecord(response) && typeof response["plik"] === "string" ? response["plik"] : image;
  const described = describeImage(call, saved, "plik", reference);
  return { text: head + "\n" + described.text, data: { response, ...(isRecord(described.data) ? described.data : {}) }, ...(described.isError === true ? { isError: true } : {}) };
}

/** Funkcja dotyczy: tunel i adres podglądu sandboxa w dwóch wierszach. */
async function toolPreview(call: Call): Promise<ToolResult> {
  const result = await dispatch(call, { op: "preview" }, call.settings.numbers.SHORT_TIMEOUT_S);
  const response = result.code === 0 ? parseJson(result.stdout) : undefined;
  if (!isRecord(response)) return operationOutcome(result);
  const links = Object.entries(response).filter(([, value]) => typeof value === "string" && /^ssh |https?:\/\//.test(value));
  return { text: links.length === 0 ? compact(response) : links.map(([key, value]) => key + ": " + String(value)).join("\n"), data: { response } };
}

/**
 * Stan sandboxa po zmianie profilu: wpis przechodzi pod klucz nowego profilu, a zadanie zegara starego profilu jest usuwane.
 * Wejście wywołania wskazuje odtąd nowy profil, więc koniec operacji ustawia zegar bezczynności nowego klucza.
 */
function followProfile(call: Call, next: string): void {
  moveSession(call, next);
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
  const result = await dispatch(call, { op: "profile", next }, call.settings.numbers.RUN_TIMEOUT_S);
  if (result.code !== 0) return failure(result);
  followProfile(call, next);
  const status = await dispatch({ ...call, input: { profile: next } }, { op: "status" }, call.settings.numbers.STATUS_TIMEOUT_S);
  const state = status.code === 0 ? parseJson(status.stdout) : undefined;
  const sessions = isRecord(state) && Array.isArray(state["sesje"]) ? state["sesje"].filter(isRecord) : [];
  const own = sessions.find((item) => item["zadanie"] === call.vmSession);
  const ready = own === undefined ? "gotowość niepotwierdzona (brak sesji w stanie puli)" : own["gotowa"] === false ? "sesja jeszcze się przełącza" : "sesja gotowa";
  return { text: "profil zmieniony na " + next + "; " + ready, data: { profile: next, ready: own !== undefined && own["gotowa"] !== false } };
}

export { renderOptions, toolRender, toolSheet, toolPreview, toolProfile };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
