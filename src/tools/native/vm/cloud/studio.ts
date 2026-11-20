// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { statSync } from "node:fs";
import { join, resolve } from "node:path";
import { environmentOf, STUDIO_PROFILES } from "../names.ts";
import type { OperationOf, RenderOptions, VmRequest } from "../requests.ts";
import type { CloudLink } from "./link.ts";
import { isFields, placeFile, poolHeader, refusal, success, unpackInto } from "./outcome.ts";
import type { Fields, Outcome } from "./outcome.ts";
import { megabytes } from "./settings.ts";

type RequestOf<N extends OperationOf<"render" | "sheet" | "profile">["op"]> = VmRequest & { operation: OperationOf<N> };

const SHEET_ID = /^[0-9]{8}-[0-9]{6}-[0-9a-f]{6}$/;
const RENDER_ID = /^[0-9a-f]{12}$/;
const SHEET_FIELDS = ["arkusz_id", "czas", "profil", "zrodlo", "ocena"];
const SHEET_EXTRAS = ["czas_generowania_s", "opoznienie_od_zapisu_s", "w_budowie", "w_budowie_zrodlo", "w_budowie_od"];
const MISSING_RENDER = "nie ma renderu";

/** Profile stref studia według punktu połączenia; strefy i ich profile podaje operacja `strefy`, bez konfiguracji brokera. */
const profileCache = new Map<string, { at: number; pools: Record<string, string[]> }>();

function brokerProfile(name: string): string {
  return STUDIO_PROFILES[name] ?? name;
}

/** `path`: chmura widzi katalog projektu na hoście (gniazdo uniksowe); `archive`: projekt jedzie archiwum do punktu zdalnego. */
function projectTransfer(link: CloudLink): "path" | "archive" {
  const mode = link.settings.common.PROJECT_TRANSFER;
  if (mode === "path" || mode === "archive") return mode;
  return link.target.endpoint.kind === "unix" ? "path" : "archive";
}

async function studioListing(link: CloudLink, request: VmRequest): Promise<Record<string, Fields>> {
  const reply = await link.send({ ...(request.vmSession === "" ? {} : { zadanie: request.vmSession }), op: "strefy" }, { readOnly: true });
  if (!reply.ok) throw refusal(reply.error);
  const all = isFields(reply.result) ? reply.result : {};
  const listing: Record<string, Fields> = {};
  for (const [name, item] of Object.entries(all)) if (environmentOf(name) === "design-studio" && isFields(item)) listing[name] = item;
  const pools = Object.fromEntries(Object.entries(listing).map(([name, item]) => [name, Array.isArray(item["profile"]) ? item["profile"].map(String) : []]));
  profileCache.set(link.target.endpoint.text, { at: link.call.context.clock.now(), pools });
  return listing;
}

async function profilePools(link: CloudLink, request: VmRequest): Promise<{ pools: Record<string, string[]>; fresh: boolean }> {
  const cached = profileCache.get(link.target.endpoint.text);
  if (cached !== undefined && link.call.context.clock.now() - cached.at < link.settings.common.POOLS_CACHE_S * 1000) return { pools: cached.pools, fresh: false };
  await studioListing(link, request);
  return { pools: profileCache.get(link.target.endpoint.text)?.pools ?? {}, fresh: true };
}

async function poolOfProfile(link: CloudLink, request: VmRequest, profile: string): Promise<string> {
  const find = (pools: Record<string, string[]>): string | undefined => Object.entries(pools).find(([, profiles]) => profiles.includes(profile))?.[0];
  let known = await profilePools(link, request);
  if (find(known.pools) === undefined && !known.fresh) {
    profileCache.delete(link.target.endpoint.text);
    known = await profilePools(link, request);
  }
  const pool = find(known.pools);
  if (pool !== undefined) return pool;
  throw refusal("nieznany profil studia " + JSON.stringify(profile) + "; profile: " + Object.values(known.pools).flat().join(", "));
}

function ownPools(listing: Record<string, Fields>, vmSession: string): string[] {
  return Object.entries(listing)
    .filter(([, item]) => Array.isArray(item["sesje"]) && item["sesje"].some((session) => isFields(session) && session["zadanie"] === vmSession))
    .map(([name]) => name);
}

async function ownPool(link: CloudLink, request: VmRequest): Promise<string> {
  const own = ownPools(await studioListing(link, request), request.vmSession);
  if (own.length === 1 && own[0] !== undefined) return own[0];
  if (own.length === 0) throw refusal("nie masz otwartego sandboxa studia — start z polami profile i project");
  throw refusal("masz kilka sandboxów studia (" + own.join(", ") + ") — wskaż profile");
}

/** Strefa operacji: nazwa środowiska, a w studiu strefa profilu albo jedyna strefa z sesją tego zadania. */
function targetPool(link: CloudLink, request: VmRequest, profile = request.profile): Promise<string> {
  if (request.environment !== "design-studio") return Promise.resolve(request.environment);
  return profile === "" ? ownPool(link, request) : poolOfProfile(link, request, brokerProfile(profile));
}

/** Katalogi z wieloma klatkami zastępuje wpisem o liczbie plików, jak klient maszyn Danaco. */
function shortenRenders(renders: readonly Fields[], listed: number): Fields[] {
  return renders.map((render) => {
    const byDirectory = new Map<string, string[]>();
    for (const path of Array.isArray(render["wyniki"]) ? render["wyniki"].map(String) : []) {
      const directory = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
      byDirectory.set(directory, [...(byDirectory.get(directory) ?? []), path]);
    }
    if (![...byDirectory.values()].some((files) => files.length > listed)) return render;
    const files = [...byDirectory.values()].filter((list) => list.length <= listed).flat();
    const directories = [...byDirectory.entries()].filter(([, list]) => list.length > listed).map(([katalog, list]) => ({ katalog, plikow: list.length }));
    return { ...render, wyniki: files, katalogi_klatek: directories };
  });
}

function tagged(listing: Record<string, Fields>, key: string): Fields[] {
  return Object.entries(listing).flatMap(([name, item]) => (Array.isArray(item[key]) ? item[key].filter(isFields).map((entry) => ({ ...entry, strefa: name })) : []));
}

/** Stan studia bez profilu: strefa jedynej sesji zadania albo stan zbiorczy wszystkich stref studia. */
async function studioStatus(link: CloudLink, request: VmRequest): Promise<Outcome> {
  const listing = await studioListing(link, request);
  const own = ownPools(listing, request.vmSession);
  if (own.length === 1 && own[0] !== undefined) return success(listing[own[0]]);
  const free = Object.values(listing)
    .map((item) => item["wolne_gb"])
    .filter((value): value is number => typeof value === "number");
  return success({
    strefa: request.environment,
    strefy: Object.keys(listing),
    gniazda: Object.values(listing).reduce((sum, item) => sum + Number(item["gniazda"] ?? 0), 0),
    ...(free.length === 0 ? {} : { wolne_gb: Math.min(...free) }),
    sesje: tagged(listing, "sesje"),
    kolejka: tagged(listing, "kolejka"),
    rendery: shortenRenders(tagged(listing, "rendery"), link.settings.common.RENDER_FRAMES_LISTED),
  });
}

function renderSettings(options: RenderOptions): Fields {
  const fields: Fields = { probki: options.samples, rozdzielczosc: options.resolution, klatki: options.frames, format: options.format, jakosc: options.quality, fps: options.fps, crf: options.crf };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null && value !== ""));
}

async function orderRender(link: CloudLink, request: VmRequest, path: string, options: RenderOptions): Promise<Outcome> {
  const pool = await targetPool(link, request);
  const reply = await link.send(poolHeader(pool, request, "renderuj", { sciezka: path, ustawienia: renderSettings(options) }), { readOnly: false });
  if (!reply.ok) throw refusal(reply.error);
  const result: Fields = isFields(reply.result) ? { ...reply.result } : {};
  const directory = String(result["katalog_wynikow"] ?? "");
  delete result["konto_uslugi"];
  const shared = projectTransfer(link) === "path";
  const pickup = "render z fetch_id=" + String(result["id"] ?? "") + " i target_dir";
  const warning = shared
    ? "uwaga: nie potwierdzono zapisu usługi w " + directory + "; jeśli usługa nie zapisze tam wyniku, wynik czeka w chmurze na odbiór: " + pickup
    : "wynik renderu czeka w chmurze na odbiór: " + pickup;
  return success({ ...result, katalog_wynikow: null, dostarczenie: shared ? "projekt albo pobranie" : "pobranie" }, warning);
}

async function listRenders(link: CloudLink, request: VmRequest, all: boolean): Promise<Outcome> {
  const renders: Fields[] = [];
  for (const pool of Object.keys((await profilePools(link, request)).pools)) {
    const reply = await link.send(poolHeader(pool, request, "render-lista", { wszystkie: all }), { readOnly: true });
    if (reply.ok && isFields(reply.result) && Array.isArray(reply.result["rendery"])) renders.push(...reply.result["rendery"].filter(isFields).map((render) => ({ ...render, strefa: pool })));
  }
  return success(shortenRenders(renders, link.settings.common.RENDER_FRAMES_LISTED));
}

async function cancelRender(link: CloudLink, request: VmRequest, id: string): Promise<Outcome> {
  let error = "nie znaleziono renderu";
  for (const pool of Object.keys((await profilePools(link, request)).pools)) {
    const reply = await link.send(poolHeader(pool, request, "render-anuluj", { render: id }), { readOnly: false });
    if (reply.ok) return success(reply.result);
    error = reply.error;
  }
  throw refusal(error);
}

/** Odbiór wyniku renderu do `<targetDir>/render-<id>`; strefa bez tego renderu odpowiada „nie ma renderu”. */
async function fetchRender(link: CloudLink, request: VmRequest, id: string, targetDir: string): Promise<Outcome> {
  if (!RENDER_ID.test(id)) throw refusal("identyfikator renderu: 12 znaków szesnastkowych");
  if (statSync(targetDir, { throwIfNoEntry: false })?.isDirectory() === false) throw refusal(targetDir + " nie jest katalogiem");
  const common = link.settings.common;
  const limits = { maxBytes: megabytes(common.RENDER_DOWNLOAD_MAX_MB), maxFiles: common.ARCHIVE_MAX_FILES };
  for (const pool of Object.keys((await profilePools(link, request)).pools)) {
    const reply = await link.send(poolHeader(pool, request, "render-pobierz", { render: id }), { readOnly: true, dataMax: limits.maxBytes });
    if (!reply.ok && reply.error.startsWith(MISSING_RENDER)) continue;
    if (!reply.ok) throw refusal(reply.error);
    const directory = join(targetDir, "render-" + id);
    const unpacked = await unpackInto(reply.data[0], directory, limits, "wyników renderu");
    return success({ render: id, strefa: pool, katalog: resolve(directory), plikow: unpacked.files, bajtow: unpacked.size });
  }
  throw refusal(MISSING_RENDER + " " + id + " tego konta w strefach studia (wynik wygasł albo trafił do projektu — wykaz z list i all pokazuje stan)");
}

function renderOperation(link: CloudLink, request: RequestOf<"render">): Promise<Outcome> {
  const render = request.operation.render;
  if (render.mode === "order") return orderRender(link, request, render.path, render.options);
  if (render.mode === "list") return listRenders(link, request, render.all);
  if (render.mode === "cancel") return cancelRender(link, request, render.id);
  return fetchRender(link, request, render.id, render.targetDir);
}

function sheetPath(target: string, id: string): string {
  if (target.endsWith("/") || statSync(target, { throwIfNoEntry: false })?.isDirectory() === true) return resolve(target, "studio-arkusz-" + id + ".png");
  return resolve(target);
}

/** Arkusz podglądu: odpowiedź w kształcie klienta, a bez trybu samego stanu obraz PNG w `targetFile`. */
async function sheetOperation(link: CloudLink, request: RequestOf<"sheet">): Promise<Outcome> {
  const { targetFile, file } = request.operation;
  const stateOnly = targetFile === "";
  const common = link.settings.common;
  const wait = file !== "" ? common.SHEET_FILE_WAIT_S : stateOnly ? common.SHEET_STATE_WAIT_S : common.SHEET_WAIT_S;
  const pool = await targetPool(link, request);
  const fields = { tylko_stan: stateOnly, czekaj_s: wait, profil: request.profile === "" ? "" : brokerProfile(request.profile), plik: file };
  const reply = await link.send(poolHeader(pool, request, "arkusz", fields), { readOnly: true, dataMax: megabytes(common.IMAGE_MAX_MB) });
  if (!reply.ok) throw refusal(reply.error);
  const result = isFields(reply.result) ? reply.result : {};
  const id = String(result["arkusz_id"]);
  if (!SHEET_ID.test(id)) throw refusal("usługa zwróciła niepoprawny identyfikator arkusza");
  const answer: Fields = Object.fromEntries(SHEET_FIELDS.map((key) => [key, result[key] ?? null]));
  if (!stateOnly) {
    const image = reply.data[0];
    if (image === undefined) throw refusal("usługa nie przesłała obrazu arkusza");
    answer["plik"] = sheetPath(targetFile, id);
    placeFile(String(answer["plik"]), image);
  }
  for (const key of SHEET_EXTRAS) if (key in result) answer[key] = result[key];
  return success({ ...answer, uzupelnienie: result["uzupelnienie"] ?? null, pliki_dodatkowe: result["pliki_dodatkowe"] ?? null });
}

/** Zmiana profilu w obrębie rodzaju sandboxa: strefę wyznacza profil docelowy. */
async function profileOperation(link: CloudLink, request: RequestOf<"profile">): Promise<Outcome> {
  const next = brokerProfile(request.operation.next);
  const pool = await poolOfProfile(link, request, next);
  const reply = await link.send(poolHeader(pool, request, "zmien-profil", { profil: next }), { readOnly: false });
  if (reply.ok) return success(reply.result);
  if (reply.error.includes("brak Twojej sesji")) throw refusal("profil " + next + " należy do sandboxa " + pool + ", w którym nie masz sesji — otwórz go obok bieżącego: start z profile " + request.operation.next + " i project");
  throw refusal(reply.error);
}

export { brokerProfile, projectTransfer, studioListing, targetPool, shortenRenders, studioStatus, renderOperation, sheetOperation, profileOperation, profileCache };
