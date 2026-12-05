// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/attach/intake.ts
// Responsibility:   moduł zbiera treść z jednego lub wielu źródeł, sprawdza ją, zapisuje w magazynie załączników oraz publikuje zdarzenia o wyniku przyjęcia.
// Dependencies:     moduł korzysta z rdzenia narzędzi, z modułu bezpieczeństwa, z modułów common, contract, inspect i store programu załączników oraz z modułów node:fs i node:path.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { ToolError, isoStamp } from "../../core/index.ts";
import type { ToolContext } from "../../core/index.ts";
import { sha256 } from "../../safety/index.ts";
import { formatBytes, optionalService, safeName, strings } from "./common.ts";
import type { AttachLimits } from "./common.ts";
import type { AttachEvent, AttachSource, AttachUpload, AttachWindow } from "./contract.ts";
import { inspect, typeLabel } from "./inspect.ts";
import type { MediaAdvisor } from "./inspect.ts";
import type { AttachRecord, AttachStore } from "./store.ts";

/** Treść przyjęta z jednego źródła, przed zapisem. */
interface Loaded {
  name: string;
  source: AttachRecord["source"];
  origin: string;
  executableBit: boolean;
  bytes: Uint8Array;
}

/** Plik zgłoszony do przyjęcia: etykieta do komunikatów i odczyt treści. */
interface Incoming {
  label: string;
  load(): Promise<Loaded>;
}

/** Wynik przyjęcia jednego pliku: zapisany, duplikat albo inne rozstrzygnięcie. */
type Outcome =
  | { kind: "stored"; record: AttachRecord }
  | { kind: "duplicate"; record: AttachRecord; name: string }
  | { kind: "rejected"; name: string; code: string; reason: string };

/** Stan jednego wywołania `add`. */
interface Intake {
  context: ToolContext;
  store: AttachStore;
  limits: AttachLimits;
  present: AttachRecord[];
  note: string;
  window: AttachWindow | null;
  media: MediaAdvisor | null;
}

const PROGRESS_STEP = 1024 * 1024;

function tooLarge(name: string, limit: number): ToolError {
  return new ToolError("too_large", "Plik " + name + " przekracza limit rozmiaru " + formatBytes(limit) + ".", "Limit ustawia Operator: DANACO_CODE_CLI_TOOLS_SESSION_ATTACH_MAX_BYTES.");
}

function fromPath(intake: Intake, raw: string): Incoming {
  return {
    label: basename(raw),
    load: async () => {
      const path = intake.context.guard.check("read", raw, intake.context.cwd);
      const stat = statSync(path, { throwIfNoEntry: false });
      if (stat === undefined) throw new ToolError("not_found", "Plik " + raw + " nie istnieje.");
      if (!stat.isFile()) throw new ToolError("not_file", "Ścieżka " + raw + " nie jest zwykłym plikiem.", "Katalog należy spakować albo wskazać pliki pojedynczo.");
      if (stat.size > intake.limits.maxBytes) throw tooLarge(basename(path), intake.limits.maxBytes);
      return { name: basename(path), source: "path", origin: path, executableBit: (stat.mode & 0o111) !== 0, bytes: new Uint8Array(readFileSync(path)) };
    },
  };
}

function fromContent(name: string, encoded: string): Incoming {
  return { label: name, load: async () => ({ name, source: "content", origin: "", executableBit: false, bytes: new Uint8Array(Buffer.from(encoded, "base64")) }) };
}

/** Czyta strumień okna z kontrolą limitu w trakcie odbioru; postęp trafia do okna co megabajt. */
async function readUpload(intake: Intake, upload: AttachUpload): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let received = 0;
  let reported = 0;
  for await (const chunk of upload.chunks) {
    if (intake.context.signal.aborted) throw new ToolError("stopped", "Przyjmowanie pliku " + upload.name + " zostało zatrzymane.");
    received += chunk.length;
    if (received > intake.limits.maxBytes) throw tooLarge(upload.name, intake.limits.maxBytes);
    parts.push(chunk);
    if (received - reported >= PROGRESS_STEP) {
      reported = received;
      publish(intake, { type: "progress", work: intake.context.call.id, name: upload.name, received, total: upload.size ?? null });
    }
  }
  return new Uint8Array(Buffer.concat(parts));
}

function fromStream(intake: Intake, id: string): Incoming {
  return {
    label: id,
    load: async () => {
      const upload = intake.context.service<AttachSource>("attach_source").open(id);
      if (upload === null) throw new ToolError("stream_not_found", "Strumień " + id + " nie istnieje albo został już odebrany.");
      return { name: upload.name, source: "stream", origin: id, executableBit: false, bytes: await readUpload(intake, upload) };
    },
  };
}

/** Składa listę plików z trzech źródeł: ścieżek, treści wklejonej i strumieni okna. */
function collect(intake: Intake, input: Record<string, unknown>): Incoming[] {
  const incoming = strings(input["paths"]).map((path) => fromPath(intake, path));
  if (typeof input["content_base64"] === "string") incoming.push(fromContent(typeof input["name"] === "string" ? input["name"] : "wklejony", input["content_base64"]));
  incoming.push(...strings(input["stream_ids"]).map((id) => fromStream(intake, id)));
  if (incoming.length === 0) throw new ToolError("invalid_argument", "Polecenie add wymaga parametru paths, content_base64 albo stream_ids.");
  if (incoming.length > intake.limits.maxBatch) throw new ToolError("too_many", "Jedno wywołanie przyjmuje najwyżej " + String(intake.limits.maxBatch) + " plików.", "Limit ustawia Operator: DANACO_CODE_CLI_TOOLS_SESSION_ATTACH_MAX_BATCH.");
  return incoming;
}

/** Publikuje zdarzenie w oknie rozmowy, o ile okno jest podłączone. */
function publish(intake: Intake, event: AttachEvent): void {
  intake.window?.publish(event);
}

/**
 * Wyznacza etykiety cech załącznika, na przykład znacznik archiwum.
 *
 * @param record Opis załącznika.
 * @returns Tablica etykiet.
 */
function flagsOf(record: AttachRecord): string[] {
  const flags: string[] = [];
  if (record.archive) flags.push("archiwum");
  if (record.executable) flags.push("wykonywalny");
  if (record.secrets.length > 0) flags.push("sekrety");
  return flags;
}

function checkQuota(intake: Intake, loaded: Loaded): void {
  if (loaded.bytes.length > intake.limits.maxBytes) throw tooLarge(loaded.name, intake.limits.maxBytes);
  if (intake.present.length >= intake.limits.maxFiles) throw new ToolError("too_many", "Sesja ma już " + String(intake.present.length) + " załączników; limit wynosi " + String(intake.limits.maxFiles) + ".", "Limit ustawia Operator: DANACO_CODE_CLI_TOOLS_SESSION_ATTACH_MAX_FILES.");
  const total = intake.present.reduce((sum, record) => sum + record.size, 0) + loaded.bytes.length;
  if (total > intake.limits.maxTotalBytes) throw new ToolError("quota_exceeded", "Łączny rozmiar załączników przekroczyłby limit " + formatBytes(intake.limits.maxTotalBytes) + ".", "Limit ustawia Operator: DANACO_CODE_CLI_TOOLS_SESSION_ATTACH_MAX_TOTAL_BYTES.");
}

/** Zapisuje treść i rekord; opis mediów dokłada wskazanie narzędzia odczytu, gdy interfejs jest podłączony. */
function persist(intake: Intake, loaded: Loaded, digest: string): AttachRecord {
  const name = safeName(loaded.name);
  const inspection = inspect({ name, bytes: loaded.bytes, settings: intake.context.settings, executableBit: loaded.executableBit });
  const id = intake.store.allocate();
  const stored = intake.store.writeContent(id, name, loaded.bytes);
  const { category, format, mime, text } = inspection.detected;
  const record: AttachRecord = { id, name, stored, size: loaded.bytes.length, sha256: digest, category, format, mime, text, executable: inspection.executable, archive: inspection.archive, secrets: inspection.secrets, source: loaded.source, origin: loaded.origin, note: intake.note, at: isoStamp(intake.context.clock.now()), trash: null, summary: inspection.summary };
  const hint = intake.media?.hint({ path: intake.store.path(record), category, format, mime, size: record.size }) ?? null;
  if (hint !== null && hint !== "") record.summary.push(hint);
  intake.store.save(record);
  return record;
}

/** Przyjmuje jeden plik; błąd jednego pliku nie przerywa pozostałych. */
async function accept(intake: Intake, item: Incoming): Promise<Outcome> {
  const work = intake.context.call.id;
  try {
    const loaded = await item.load();
    const digest = sha256(loaded.bytes);
    const twin = intake.present.find((record) => record.sha256 === digest);
    if (twin !== undefined) {
      publish(intake, { type: "duplicate", work, id: twin.id, name: loaded.name });
      return { kind: "duplicate", record: twin, name: loaded.name };
    }
    checkQuota(intake, loaded);
    const record = persist(intake, loaded, digest);
    intake.present.push(record);
    intake.context.audit({ event: "attach", attachment: record.id, size: record.size, sha256: digest, kind: record.category });
    publish(intake, { type: "stored", work, id: record.id, name: record.name, size: record.size, kind: typeLabel(record.category, record.format), flags: flagsOf(record) });
    return { kind: "stored", record };
  } catch (failure) {
    if (!(failure instanceof ToolError)) throw failure;
    publish(intake, { type: "rejected", work, name: item.label, code: failure.code, reason: failure.message });
    return { kind: "rejected", name: item.label, code: failure.code, reason: failure.message };
  }
}

/**
 * Otwiera przyjęcie załączników: zbiera istniejące załączniki, limity, notatkę oraz opcjonalne usługi okna rozmowy i mediów.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param store Magazyn załączników.
 * @param limits Limity programu załączników.
 * @param note Notatka dołączana do przyjmowanych plików.
 * @returns Stan przyjęcia.
 */
function openIntake(context: ToolContext, store: AttachStore, limits: AttachLimits, note: string): Intake {
  const present = store.records().filter((record) => store.present(record));
  return { context, store, limits, present, note, window: optionalService<AttachWindow>(context, "attach_window"), media: optionalService<MediaAdvisor>(context, "media") };
}

export { openIntake, collect, accept, publish, flagsOf };
export type { Intake, Incoming, Outcome };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
