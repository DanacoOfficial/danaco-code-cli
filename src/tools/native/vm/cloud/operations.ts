// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { basename } from "node:path";
import { ArchiveError, packToFile } from "../archive.ts";
import type { ArchiveLimits, PackResult } from "../archive.ts";
import { ANDROID_PROFILES } from "../names.ts";
import type { OperationName, OperationOf, PointerAction, TouchAction, VmRequest } from "../requests.ts";
import { CloudError } from "./connection.ts";
import type { CloudLink } from "./link.ts";
import { isFields, placeFile, poolHeader, refusal, success, unpackInto } from "./outcome.ts";
import type { Fields, Outcome } from "./outcome.ts";
import { megabytes } from "./settings.ts";
import { brokerProfile, profileOperation, projectTransfer, renderOperation, sheetOperation, studioStatus, targetPool } from "./studio.ts";

type RequestOf<N extends OperationName> = VmRequest & { operation: OperationOf<N> };
type Handler<N extends OperationName> = (link: CloudLink, request: RequestOf<N>) => Promise<Outcome>;

const TIMED_OUT = "przekroczony czas";

/** Operacje, które niczego nie zmieniają w maszynie; tylko one ponawiają nieudane nawiązanie połączenia. */
const READ_ONLY: ReadonlySet<OperationName> = new Set<OperationName>(["pools", "status", "download", "screenshot", "ui", "logcat", "sheet", "preview"]);

async function simple(link: CloudLink, request: VmRequest, op: string, fields: Fields = {}): Promise<Outcome> {
  const pool = await targetPool(link, request);
  const reply = await link.send(poolHeader(pool, request, op, fields), { readOnly: READ_ONLY.has(request.operation.op) });
  if (!reply.ok) throw refusal(reply.error);
  return success(reply.result);
}

/** Archiwum katalogu w pliku przesyłu łącza; plik znika po zakończeniu operacji. */
async function packed(link: CloudLink, source: string, limits: ArchiveLimits): Promise<PackResult> {
  try {
    return await packToFile(source, link.transferFile(".tar.gz"), limits);
  } catch (error) {
    if (error instanceof ArchiveError) throw new CloudError("archive", error.message);
    throw error;
  }
}

function skippedNote(skipped: readonly string[]): string {
  return skipped.length === 0 ? "" : "pominięte dowiązania i pliki specjalne: " + skipped.join(", ");
}

/** Projekt sandboxa: ścieżka hosta, gdy chmura widzi system plików hosta, inaczej archiwum z polem `projekt_archiwum`. */
async function projectFields(link: CloudLink, project: string): Promise<{ fields: Fields; upload?: string }> {
  if (project === "") return { fields: {} };
  if (projectTransfer(link) === "path") return { fields: { projekt: project } };
  const common = link.settings.common;
  const archive = await packed(link, project, { maxBytes: megabytes(common.PROJECT_MAX_MB), maxFiles: common.ARCHIVE_MAX_FILES });
  return { fields: { projekt: basename(project), projekt_archiwum: true }, upload: archive.path };
}

const start: Handler<"start"> = async (link, request) => {
  const { queueS, device, project } = request.operation;
  if (request.environment === "design-studio" && (request.profile === "" || project === "")) throw refusal("start sandboxa studia wymaga profile (graphics, web, 3d, animation, video) i project");
  const profile = request.environment === "android" ? (ANDROID_PROFILES[device] ?? "") : request.environment === "design-studio" ? brokerProfile(request.profile) : "";
  const pool = await targetPool(link, request);
  const transfer = await projectFields(link, project);
  const header = poolHeader(pool, request, "start", { tryb: "praca", czekaj_s: queueS, profil: profile, ...transfer.fields });
  const reply = await link.send(header, { readOnly: false, ...(transfer.upload === undefined ? {} : { upload: transfer.upload }) });
  if (!reply.ok) throw refusal(reply.error);
  return success(reply.result);
};

const status: Handler<"status"> = (link, request) => (request.environment === "design-studio" && request.profile === "" ? studioStatus(link, request) : simple(link, request, "stan"));

/** Polecenie w maszynie: wyjście z ramek `wyjscie`, kod z pola `kod`; przerwanie po limicie polecenia daje wynik limitu czasu. */
const exec: Handler<"exec"> = async (link, request) => {
  const { command, commandTimeoutS, desktop } = request.operation;
  const pool = await targetPool(link, request);
  const reply = await link.send(poolHeader(pool, request, "polecenie", { polecenie: command, czas_s: commandTimeoutS, pulpit: desktop }), { readOnly: false });
  link.output.finish();
  if (!reply.ok) throw refusal(reply.error);
  const result = isFields(reply.result) ? reply.result : {};
  const stdout = link.output.text + (desktop ? JSON.stringify(result) : "");
  if (result["przerwanie"] === TIMED_OUT) return { code: link.call.settings.numbers.TIMEOUT_CODE, stdout, stderr: "polecenie przekroczyło limit " + commandTimeoutS + " s", timedOut: true };
  const code = Number(result["kod"] ?? 0);
  return { code: Number.isInteger(code) ? code : link.settings.common.FAILURE_CODE, stdout, stderr: typeof result["przerwanie"] === "string" ? "przerwanie polecenia: " + result["przerwanie"] : "" };
};

const upload: Handler<"upload"> = async (link, request) => {
  const common = link.settings.common;
  const archive = await packed(link, request.operation.sourceDir, { maxBytes: megabytes(common.UPLOAD_MAX_MB), maxFiles: common.ARCHIVE_MAX_FILES });
  const pool = await targetPool(link, request);
  const reply = await link.send(poolHeader(pool, request, "przeslij", { zastap: request.operation.replace }), { readOnly: false, upload: archive.path });
  if (!reply.ok) throw refusal(reply.error);
  return success(reply.result, skippedNote(archive.skipped));
};

const download: Handler<"download"> = async (link, request) => {
  const common = link.settings.common;
  const limits = { maxBytes: megabytes(common.DOWNLOAD_MAX_MB), maxFiles: common.ARCHIVE_MAX_FILES };
  const pool = await targetPool(link, request);
  const reply = await link.send(poolHeader(pool, request, "pobierz", { sciezki: request.operation.paths }), { readOnly: true, dataMax: limits.maxBytes });
  if (!reply.ok) throw refusal(reply.error);
  await unpackInto(reply.data[0], request.operation.targetDir, limits, "wyników");
  return success(reply.result);
};

const screenshot: Handler<"screenshot"> = async (link, request) => {
  const pool = await targetPool(link, request);
  const reply = await link.send(poolHeader(pool, request, "ekran"), { readOnly: true, dataMax: megabytes(link.settings.common.IMAGE_MAX_MB) });
  if (!reply.ok) throw refusal(reply.error);
  const image = reply.data[0];
  if (image === undefined) throw refusal("usługa nie przesłała obrazu ekranu");
  placeFile(request.operation.targetFile, image);
  return success(reply.result);
};

/** Akcja ekranu w zapisie sterowania maszyn Danaco (`ruch`, `klik`, `prawy`, `pisz`, `wklej`, `klawisz`, `czekaj`). */
function pointerAction(action: PointerAction): Fields {
  switch (action.action) {
    case "move":
      return { ruch: [action.x, action.y] };
    case "click":
      return { [action.button === 3 ? "prawy" : "klik"]: [action.x, action.y] };
    case "type":
      return { pisz: action.text };
    case "paste":
      return { wklej: action.text };
    case "key":
      return { klawisz: action.key };
    case "pause":
      return { czekaj: action.seconds };
  }
}

function touchAction(action: TouchAction, swipeMs: number): Fields {
  switch (action.action) {
    case "tap":
      return { klik: [action.x, action.y] };
    case "swipe":
      return { przesun: { od: [action.x, action.y], do: [action.x2, action.y2], ms: swipeMs } };
    case "type":
      return { pisz: action.text };
    case "key":
      return { klawisz: action.key };
  }
}

const pointer: Handler<"pointer"> = (link, request) => simple(link, request, "sterowanie", { akcje: request.operation.actions.map(pointerAction) });
const touch: Handler<"touch"> = (link, request) => simple(link, request, "sterowanie", { akcje: [touchAction(request.operation.action, link.settings.common.SWIPE_MS)] });
const install: Handler<"install"> = (link, request) => simple(link, request, "instaluj", { plik: request.operation.file });
const launch: Handler<"launch"> = (link, request) => simple(link, request, "uruchom", { pakiet: request.operation.packageName, aktywnosc: request.operation.activity });

/** Dziennik urządzenia jako tekst; bufor awarii dopisany po wierszu rozdzielającym, jak w kliencie maszyn Danaco. */
const logcat: Handler<"logcat"> = async (link, request) => {
  const { packageName, lines, filter } = request.operation;
  const pool = await targetPool(link, request);
  const reply = await link.send(poolHeader(pool, request, "dziennik", { pakiet: packageName, linie: lines ?? link.settings.common.LOGCAT_LINES, filtr: filter }), { readOnly: true });
  if (!reply.ok) throw refusal(reply.error);
  const result = isFields(reply.result) ? reply.result : {};
  const crashes = typeof result["awarie"] === "string" && result["awarie"] !== "" ? "\n--- bufor awarii ---\n" + result["awarie"] : "";
  return { code: 0, stdout: String(result["dziennik"] ?? "") + crashes, stderr: "" };
};

const pools: Handler<"pools"> = async (link, request) => {
  const reply = await link.send({ ...(request.vmSession === "" ? {} : { zadanie: request.vmSession }), op: "strefy" }, { readOnly: true });
  if (!reply.ok) throw refusal(reply.error);
  return success(reply.result);
};

const HANDLERS: { [N in OperationName]: Handler<N> } = {
  pools,
  status,
  start,
  stop: (link, request) => simple(link, request, "koniec", { wymus: false, gniazdo: 0 }),
  exec,
  upload,
  download,
  screenshot,
  pointer,
  touch,
  install,
  launch,
  ui: (link, request) => simple(link, request, "ui"),
  logcat,
  render: renderOperation,
  sheet: sheetOperation,
  preview: (link, request) => simple(link, request, "podglad"),
  profile: profileOperation,
};

function runOperation(link: CloudLink, request: VmRequest): Promise<Outcome> {
  const handler = HANDLERS[request.operation.op] as Handler<OperationName>;
  return handler(link, request);
}

export { READ_ONLY, pointerAction, touchAction, runOperation };
