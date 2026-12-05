// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/cloud/operations.ts
// Responsibility:   Moduł operations.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/cloud/operations — procedury operacji puli chmurowej.
 *
 * Odpowiedzialność: moduł przekłada operacje żądania na żądania protokołu puli chmurowej, pakuje projekty oraz
 * przesyłki, składa odpowiedzi oraz kieruje żądaną operację do właściwej procedury obsługi.
 *
 * Zależności: moduł korzysta z operacji ścieżek, z modułu archiwów, z wykazu profili urządzenia, z typów operacji
 * i żądania, z obsługi błędów połączenia, z typu łącza, ze składania wyników i nagłówków, z przeliczenia rozmiaru
 * oraz z procedur sandboxa projektowego.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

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

/** Żądanie zawężone do operacji o wskazanej nazwie. */
type RequestOf<N extends OperationName> = VmRequest & { operation: OperationOf<N> };
/** Procedura obsługi operacji o wskazanej nazwie, składająca odpowiedź na podstawie łącza i żądania. */
type Handler<N extends OperationName> = (link: CloudLink, request: RequestOf<N>) => Promise<Outcome>;

const TIMED_OUT = "przekroczony czas";

/** Zbiór operacji niezmieniających stanu maszyny; tylko one ponawiają nieudane nawiązanie połączenia. */
const READ_ONLY: ReadonlySet<OperationName> = new Set<OperationName>(["pools", "status", "download", "screenshot", "ui", "logcat", "sheet", "preview"]);

/**
 * Wykonuje prostą operację puli chmurowej, składając nagłówek żądania oraz zwracając wynik powodzenia.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji.
 * @param op Nazwa operacji protokołu.
 * @param fields Dodatkowe pola nagłówka; domyślnie brak.
 * @returns Wynik operacji.
 * @throws CloudError, gdy pula odrzuci żądanie.
 */
async function simple(link: CloudLink, request: VmRequest, op: string, fields: Fields = {}): Promise<Outcome> {
  const pool = await targetPool(link, request);
  const reply = await link.send(poolHeader(pool, request, op, fields), { readOnly: READ_ONLY.has(request.operation.op) });
  if (!reply.ok) throw refusal(reply.error);
  return success(reply.result);
}

/**
 * Pakuje katalog do pliku przesyłu łącza; plik jest usuwany po zakończeniu operacji.
 *
 * @param link Łącze z pulą chmurową.
 * @param source Katalog źródłowy do spakowania.
 * @param limits Ograniczenia archiwum.
 * @returns Wynik pakowania archiwum.
 * @throws CloudError, gdy archiwum zostanie odrzucone przez kontrolę ograniczeń.
 */
async function packed(link: CloudLink, source: string, limits: ArchiveLimits): Promise<PackResult> {
  try {
    return await packToFile(source, link.transferFile(".tar.gz"), limits);
  } catch (error) {
    if (error instanceof ArchiveError) throw new CloudError("archive", error.message);
    throw error;
  }
}

/**
 * Składa notatkę o pominiętych dowiązaniach i plikach specjalnych.
 *
 * @param skipped Lista pominiętych pozycji.
 * @returns Notatka o pominiętych pozycjach albo ciąg pusty, gdy nic nie pominięto.
 */
function skippedNote(skipped: readonly string[]): string {
  return skipped.length === 0 ? "" : "pominięte dowiązania i pliki specjalne: " + skipped.join(", ");
}

/**
 * Składa pola projektu sandboxa: ścieżkę hosta, gdy pula widzi system plików hosta, albo archiwum przekazywane jako
 * dane żądania.
 *
 * @param link Łącze z pulą chmurową.
 * @param project Ścieżka projektu albo ciąg pusty.
 * @returns Pola projektu wraz z opcjonalną ścieżką archiwum przesyłu.
 */
async function projectFields(link: CloudLink, project: string): Promise<{ fields: Fields; upload?: string }> {
  if (project === "") return { fields: {} };
  if (projectTransfer(link) === "path") return { fields: { projekt: project } };
  const common = link.settings.common;
  const archive = await packed(link, project, { maxBytes: megabytes(common.PROJECT_MAX_MB), maxFiles: common.ARCHIVE_MAX_FILES });
  return { fields: { projekt: basename(project), projekt_archiwum: true }, upload: archive.path };
}

/**
 * Obsługuje operację startu maszyny: ustala profil oraz pola projektu i wysyła żądanie startu.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji startu.
 * @returns Wynik operacji startu.
 * @throws CloudError, gdy żądanie startu zostanie odrzucone albo parametry są niekompletne.
 */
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

/** Obsługuje operację stanu: dla sandboxa projektowego bez profilu zwraca stan sandboxa, w pozostałych przypadkach stan maszyny. */
const status: Handler<"status"> = (link, request) => (request.environment === "design-studio" && request.profile === "" ? studioStatus(link, request) : simple(link, request, "stan"));

/**
 * Obsługuje operację wykonania polecenia w maszynie: składa wyjście z ramek wyjścia oraz kod z pola odpowiedzi;
 * przerwanie po przekroczeniu limitu polecenia daje wynik przekroczenia czasu.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji wykonania polecenia.
 * @returns Wynik wykonania polecenia.
 * @throws CloudError, gdy żądanie zostanie odrzucone.
 */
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

/**
 * Obsługuje operację przesłania projektu: pakuje katalog źródłowy i wysyła żądanie przesłania.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji przesłania.
 * @returns Wynik operacji przesłania wraz z notatką o pominiętych pozycjach.
 * @throws CloudError, gdy archiwum albo żądanie zostanie odrzucone.
 */
const upload: Handler<"upload"> = async (link, request) => {
  const common = link.settings.common;
  const archive = await packed(link, request.operation.sourceDir, { maxBytes: megabytes(common.UPLOAD_MAX_MB), maxFiles: common.ARCHIVE_MAX_FILES });
  const pool = await targetPool(link, request);
  const reply = await link.send(poolHeader(pool, request, "przeslij", { zastap: request.operation.replace }), { readOnly: false, upload: archive.path });
  if (!reply.ok) throw refusal(reply.error);
  return success(reply.result, skippedNote(archive.skipped));
};

/**
 * Obsługuje operację pobrania wyników: wysyła żądanie oraz rozpakowuje otrzymane archiwum do katalogu docelowego.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji pobrania.
 * @returns Wynik operacji pobrania.
 * @throws CloudError, gdy żądanie albo archiwum zostanie odrzucone.
 */
const download: Handler<"download"> = async (link, request) => {
  const common = link.settings.common;
  const limits = { maxBytes: megabytes(common.DOWNLOAD_MAX_MB), maxFiles: common.ARCHIVE_MAX_FILES };
  const pool = await targetPool(link, request);
  const reply = await link.send(poolHeader(pool, request, "pobierz", { sciezki: request.operation.paths }), { readOnly: true, dataMax: limits.maxBytes });
  if (!reply.ok) throw refusal(reply.error);
  await unpackInto(reply.data[0], request.operation.targetDir, limits, "wyników");
  return success(reply.result);
};

/**
 * Obsługuje operację zrzutu ekranu: wysyła żądanie oraz zapisuje otrzymany obraz pod wskazaną ścieżką.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji zrzutu ekranu.
 * @returns Wynik operacji zrzutu ekranu.
 * @throws CloudError, gdy żądanie zostanie odrzucone albo obraz nie zostanie przesłany.
 */
const screenshot: Handler<"screenshot"> = async (link, request) => {
  const pool = await targetPool(link, request);
  const reply = await link.send(poolHeader(pool, request, "ekran"), { readOnly: true, dataMax: megabytes(link.settings.common.IMAGE_MAX_MB) });
  if (!reply.ok) throw refusal(reply.error);
  const image = reply.data[0];
  if (image === undefined) throw refusal("usługa nie przesłała obrazu ekranu");
  placeFile(request.operation.targetFile, image);
  return success(reply.result);
};

/**
 * Przekłada akcję wskaźnika na pola żądania protokołu: ruch, kliknięcie, kliknięcie prawym przyciskiem, wpisanie,
 * wklejenie, zdarzenie klawisza albo oczekiwanie.
 *
 * @param action Akcja wskaźnika.
 * @returns Pola żądania odpowiadające akcji.
 */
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

/**
 * Przekłada akcję dotyku na pola żądania protokołu: dotknięcie, przeciągnięcie, wpisanie albo zdarzenie klawisza.
 *
 * @param action Akcja dotyku.
 * @param swipeMs Czas trwania przeciągnięcia w milisekundach.
 * @returns Pola żądania odpowiadające akcji.
 */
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

/** Obsługuje operację sterowania wskaźnikiem, przekładając akcje na żądanie protokołu. */
const pointer: Handler<"pointer"> = (link, request) => simple(link, request, "sterowanie", { akcje: request.operation.actions.map(pointerAction) });
/** Obsługuje operację sterowania dotykiem, przekładając akcję na żądanie protokołu. */
const touch: Handler<"touch"> = (link, request) => simple(link, request, "sterowanie", { akcje: [touchAction(request.operation.action, link.settings.common.SWIPE_MS)] });
/** Obsługuje operację instalacji pakietu w maszynie. */
const install: Handler<"install"> = (link, request) => simple(link, request, "instaluj", { plik: request.operation.file });
/** Obsługuje operację uruchomienia aplikacji w maszynie. */
const launch: Handler<"launch"> = (link, request) => simple(link, request, "uruchom", { pakiet: request.operation.packageName, aktywnosc: request.operation.activity });

/**
 * Obsługuje operację dziennika urządzenia: zwraca treść dziennika oraz bufor awarii dopisany po wierszu rozdzielającym.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji dziennika.
 * @returns Wynik operacji dziennika.
 * @throws CloudError, gdy żądanie zostanie odrzucone.
 */
const logcat: Handler<"logcat"> = async (link, request) => {
  const { packageName, lines, filter } = request.operation;
  const pool = await targetPool(link, request);
  const reply = await link.send(poolHeader(pool, request, "dziennik", { pakiet: packageName, linie: lines ?? link.settings.common.LOGCAT_LINES, filtr: filter }), { readOnly: true });
  if (!reply.ok) throw refusal(reply.error);
  const result = isFields(reply.result) ? reply.result : {};
  const crashes = typeof result["awarie"] === "string" && result["awarie"] !== "" ? "\n--- bufor awarii ---\n" + result["awarie"] : "";
  return { code: 0, stdout: String(result["dziennik"] ?? "") + crashes, stderr: "" };
};

/**
 * Obsługuje operację wykazu pul, zwracając listę pul dostępnych w usłudze.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji wykazu pul.
 * @returns Wynik operacji wykazu pul.
 * @throws CloudError, gdy żądanie zostanie odrzucone.
 */
const pools: Handler<"pools"> = async (link, request) => {
  const reply = await link.send({ ...(request.vmSession === "" ? {} : { zadanie: request.vmSession }), op: "strefy" }, { readOnly: true });
  if (!reply.ok) throw refusal(reply.error);
  return success(reply.result);
};

/** Odwzorowanie nazw operacji na procedury ich obsługi. */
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
  snapshot: () => {
    throw refusal("migawki maszyn są dostępne tylko w formie lokalnej; usługa chmurowa nie udostępnia operacji migawki");
  },
};

/**
 * Kieruje żądaną operację do właściwej procedury obsługi.
 *
 * @param link Łącze z pulą chmurową.
 * @param request Żądanie operacji.
 * @returns Wynik żądanej operacji.
 */
function runOperation(link: CloudLink, request: VmRequest): Promise<Outcome> {
  const handler = HANDLERS[request.operation.op] as Handler<OperationName>;
  return handler(link, request);
}

export { READ_ONLY, pointerAction, touchAction, runOperation };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
