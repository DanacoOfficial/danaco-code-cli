// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/cloud/studio.ts
// Responsibility:   Moduł studio.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/cloud/studio — operacje sandboxa projektowego w puli chmurowej.
 *
 * Odpowiedzialność: moduł rozpoznaje pule sandboxa projektowego i ich profile, buforuje wykaz pul, wyznacza pulę
 * docelową operacji, składa stan sandboxa oraz obsługuje renderowanie, arkusze podglądu i zmianę profilu.
 *
 * Zależności: moduł korzysta z operacji systemu plików i ścieżek, z rozpoznania puli i wykazu profili, z typów
 * operacji i żądania, z typu łącza, ze składania wyników i nagłówków oraz z przeliczenia rozmiaru.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { statSync } from "node:fs";
import { join, resolve } from "node:path";
import { environmentOf, STUDIO_PROFILES } from "../names.ts";
import type { OperationOf, RenderOptions, VmRequest } from "../requests.ts";
import type { CloudLink } from "./link.ts";
import { isFields, placeFile, poolHeader, refusal, success, unpackInto } from "./outcome.ts";
import type { Fields, Outcome } from "./outcome.ts";
import { megabytes } from "./settings.ts";

/** Żądanie zawężone do operacji sandboxa projektowego o wskazanej nazwie. */
type RequestOf<N extends OperationOf<"render" | "sheet" | "profile">["op"]> = VmRequest & { operation: OperationOf<N> };

const SHEET_ID = /^[0-9]{8}-[0-9]{6}-[0-9a-f]{6}$/;
const RENDER_ID = /^[0-9a-f]{12}$/;
const SHEET_FIELDS = ["arkusz_id", "czas", "profil", "zrodlo", "ocena"];
const SHEET_EXTRAS = ["czas_generowania_s", "opoznienie_od_zapisu_s", "w_budowie", "w_budowie_zrodlo", "w_budowie_od"];
const MISSING_RENDER = "nie ma renderu";

/**
 * Pamięć podręczna profili pul sandboxa projektowego według adresu usługi. Pule i ich profile dostarcza operacja
 * wykazu pul, niezależnie od konfiguracji po stronie usługi.
 */
const profileCache = new Map<string, { at: number; pools: Record<string, string[]> }>();

/**
 * Odwzorowuje nazwę profilu publicznego na nazwę profilu w usłudze.
 *
 * @param name Nazwa profilu publicznego albo nazwa profilu usługi.
 * @returns Nazwa profilu w usłudze.
 */
function brokerProfile(name: string): string {
  return STUDIO_PROFILES[name] ?? name;
}

/**
 * Rozstrzyga sposób przekazania projektu: ścieżka hosta, gdy pula widzi system plików hosta, albo archiwum dla
 * adresu sieciowego.
 *
 * @param link Łącze z pulą chmurową.
 * @returns Sposób przekazania projektu: ścieżka albo archiwum.
 */
function projectTransfer(link: CloudLink): "path" | "archive" {
  const mode = link.settings.common.PROJECT_TRANSFER;
  if (mode === "path" || mode === "archive") return mode;
  return link.target.endpoint.kind === "unix" ? "path" : "archive";
}

/**
 * Pobiera wykaz pul sandboxa projektowego i zapisuje ich profile w pamięci podręcznej.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji.
 * @returns Wykaz pul sandboxa projektowego wraz z ich opisami.
 * @throws CloudError, gdy żądanie wykazu zostanie odrzucone.
 */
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

/**
 * Udostępnia profile pul z pamięci podręcznej albo pobiera świeży wykaz, gdy pamięć podręczna wygasła.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji.
 * @returns Profile pul wraz ze znacznikiem świeżości wykazu.
 */
async function profilePools(link: CloudLink, request: VmRequest): Promise<{ pools: Record<string, string[]>; fresh: boolean }> {
  const cached = profileCache.get(link.target.endpoint.text);
  if (cached !== undefined && link.call.context.clock.now() - cached.at < link.settings.common.POOLS_CACHE_S * 1000) return { pools: cached.pools, fresh: false };
  await studioListing(link, request);
  return { pools: profileCache.get(link.target.endpoint.text)?.pools ?? {}, fresh: true };
}

/**
 * Wyznacza pulę obsługującą wskazany profil, odświeżając wykaz pul przy braku dopasowania.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji.
 * @param profile Nazwa profilu w usłudze.
 * @returns Nazwa puli obsługującej profil.
 * @throws CloudError, gdy profil nie jest znany w żadnej puli.
 */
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

/**
 * Wyprowadza pule, w których istnieje sesja wskazanego zadania.
 *
 * @param listing Wykaz pul sandboxa projektowego.
 * @param vmSession Identyfikator zadania sesji.
 * @returns Lista nazw pul zawierających sesję zadania.
 */
function ownPools(listing: Record<string, Fields>, vmSession: string): string[] {
  return Object.entries(listing)
    .filter(([, item]) => Array.isArray(item["sesje"]) && item["sesje"].some((session) => isFields(session) && session["zadanie"] === vmSession))
    .map(([name]) => name);
}

/**
 * Wyznacza jedyną pulę z sesją bieżącego zadania.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji.
 * @returns Nazwa puli z sesją zadania.
 * @throws CloudError, gdy brak sesji albo istnieje kilka pul z sesją zadania.
 */
async function ownPool(link: CloudLink, request: VmRequest): Promise<string> {
  const own = ownPools(await studioListing(link, request), request.vmSession);
  if (own.length === 1 && own[0] !== undefined) return own[0];
  if (own.length === 0) throw refusal("nie masz otwartego sandboxa studia — start z polami profile i project");
  throw refusal("masz kilka sandboxów studia (" + own.join(", ") + ") — wskaż profile");
}

/**
 * Wyznacza pulę docelową operacji: nazwę puli, a w sandboxie projektowym pulę profilu albo jedyną pulę z sesją
 * bieżącego zadania.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji.
 * @param profile Nazwa profilu; domyślnie profil żądania.
 * @returns Nazwa puli docelowej.
 */
function targetPool(link: CloudLink, request: VmRequest, profile = request.profile): Promise<string> {
  if (request.environment !== "design-studio") return Promise.resolve(request.environment);
  return profile === "" ? ownPool(link, request) : poolOfProfile(link, request, brokerProfile(profile));
}

/**
 * Zastępuje katalogi o dużej liczbie klatek wpisem o liczbie plików, ograniczając rozmiar wykazu wyników renderu.
 *
 * @param renders Lista opisów renderów.
 * @param listed Maksymalna liczba plików wymienianych dla katalogu.
 * @returns Lista opisów renderów z ograniczonymi wykazami plików.
 */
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

/**
 * Zbiera wpisy wskazanego klucza ze wszystkich pul, oznaczając każdy wpis nazwą jego puli.
 *
 * @param listing Wykaz pul sandboxa projektowego.
 * @param key Klucz wpisów do zebrania.
 * @returns Lista wpisów oznaczonych nazwą puli.
 */
function tagged(listing: Record<string, Fields>, key: string): Fields[] {
  return Object.entries(listing).flatMap(([name, item]) => (Array.isArray(item[key]) ? item[key].filter(isFields).map((entry) => ({ ...entry, strefa: name })) : []));
}

/**
 * Składa stan sandboxa projektowego bez profilu: stan jedynej puli z sesją zadania albo stan zbiorczy wszystkich pul.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji.
 * @returns Wynik ze stanem sandboxa projektowego.
 */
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

/**
 * Składa pola ustawień renderu, pomijając wartości nieokreślone.
 *
 * @param options Opcje renderu.
 * @returns Pola ustawień renderu.
 */
function renderSettings(options: RenderOptions): Fields {
  const fields: Fields = { probki: options.samples, rozdzielczosc: options.resolution, klatki: options.frames, format: options.format, jakosc: options.quality, fps: options.fps, crf: options.crf };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null && value !== ""));
}

/**
 * Zleca render w puli docelowej oraz składa odpowiedź z informacją o sposobie dostarczenia wyniku.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji.
 * @param path Ścieżka pliku do renderu.
 * @param options Opcje renderu.
 * @returns Wynik zlecenia renderu.
 * @throws CloudError, gdy zlecenie renderu zostanie odrzucone.
 */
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

/**
 * Zbiera wykaz renderów ze wszystkich pul sandboxa projektowego.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji.
 * @param all Znacznik wykazu obejmującego wszystkie rendery.
 * @returns Wynik z wykazem renderów.
 */
async function listRenders(link: CloudLink, request: VmRequest, all: boolean): Promise<Outcome> {
  const renders: Fields[] = [];
  for (const pool of Object.keys((await profilePools(link, request)).pools)) {
    const reply = await link.send(poolHeader(pool, request, "render-lista", { wszystkie: all }), { readOnly: true });
    if (reply.ok && isFields(reply.result) && Array.isArray(reply.result["rendery"])) renders.push(...reply.result["rendery"].filter(isFields).map((render) => ({ ...render, strefa: pool })));
  }
  return success(shortenRenders(renders, link.settings.common.RENDER_FRAMES_LISTED));
}

/**
 * Anuluje render o wskazanym identyfikatorze, przeszukując pule sandboxa projektowego.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji.
 * @param id Identyfikator renderu.
 * @returns Wynik anulowania renderu.
 * @throws CloudError, gdy render nie zostanie znaleziony.
 */
async function cancelRender(link: CloudLink, request: VmRequest, id: string): Promise<Outcome> {
  let error = "nie znaleziono renderu";
  for (const pool of Object.keys((await profilePools(link, request)).pools)) {
    const reply = await link.send(poolHeader(pool, request, "render-anuluj", { render: id }), { readOnly: false });
    if (reply.ok) return success(reply.result);
    error = reply.error;
  }
  throw refusal(error);
}

/**
 * Odbiera wynik renderu do podkatalogu katalogu docelowego; pula bez tego renderu jest pomijana.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji.
 * @param id Identyfikator renderu.
 * @param targetDir Katalog docelowy odbioru wyniku.
 * @returns Wynik odbioru renderu.
 * @throws CloudError, gdy identyfikator jest niepoprawny, katalog docelowy nie istnieje albo render nie zostanie znaleziony.
 */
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

/**
 * Kieruje operację renderu do właściwej procedury: zlecenia, wykazu, anulowania albo odbioru.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji renderu.
 * @returns Wynik operacji renderu.
 */
function renderOperation(link: CloudLink, request: RequestOf<"render">): Promise<Outcome> {
  const render = request.operation.render;
  if (render.mode === "order") return orderRender(link, request, render.path, render.options);
  if (render.mode === "list") return listRenders(link, request, render.all);
  if (render.mode === "cancel") return cancelRender(link, request, render.id);
  return fetchRender(link, request, render.id, render.targetDir);
}

/**
 * Wyznacza ścieżkę pliku arkusza podglądu; cel wskazujący katalog otrzymuje nazwę pochodną identyfikatora arkusza.
 *
 * @param target Cel zapisu arkusza.
 * @param id Identyfikator arkusza.
 * @returns Ścieżka pliku arkusza podglądu.
 */
function sheetPath(target: string, id: string): string {
  if (target.endsWith("/") || statSync(target, { throwIfNoEntry: false })?.isDirectory() === true) return resolve(target, "studio-arkusz-" + id + ".png");
  return resolve(target);
}

/**
 * Obsługuje operację arkusza podglądu: składa odpowiedź opisu, a poza trybem samego stanu zapisuje obraz arkusza pod
 * wskazaną ścieżką.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji arkusza.
 * @returns Wynik operacji arkusza podglądu.
 * @throws CloudError, gdy żądanie zostanie odrzucone, identyfikator arkusza jest niepoprawny albo obraz nie zostanie przesłany.
 */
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

/**
 * Obsługuje operację zmiany profilu w obrębie rodzaju sandboxa projektowego; pulę wyznacza profil docelowy.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji zmiany profilu.
 * @returns Wynik operacji zmiany profilu.
 * @throws CloudError, gdy zmiana profilu zostanie odrzucona albo profil należy do puli bez sesji bieżącego zadania.
 */
async function profileOperation(link: CloudLink, request: RequestOf<"profile">): Promise<Outcome> {
  const next = brokerProfile(request.operation.next);
  const pool = await poolOfProfile(link, request, next);
  const reply = await link.send(poolHeader(pool, request, "zmien-profil", { profil: next }), { readOnly: false });
  if (reply.ok) return success(reply.result);
  if (reply.error.includes("brak Twojej sesji")) throw refusal("profil " + next + " należy do sandboxa " + pool + ", w którym nie masz sesji — otwórz go obok bieżącego: start z profile " + request.operation.next + " i project");
  throw refusal(reply.error);
}

export { brokerProfile, projectTransfer, studioListing, targetPool, shortenRenders, studioStatus, renderOperation, sheetOperation, profileOperation, profileCache };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
