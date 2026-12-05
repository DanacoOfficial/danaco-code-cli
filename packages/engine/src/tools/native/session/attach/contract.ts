// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/attach/contract.ts
// Responsibility:   moduł definiuje źródło strumieni, zdarzenia okna rozmowy i akcje załączników oraz rejestr plików przesłanych przez klienta okienkowego.
// Dependencies:     moduł korzysta z modułu common programu załączników.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { TOOL } from "./common.ts";

/** To plik przesłany przez klienta okienkowego: nazwa, rozmiar i pozostałe dane. */
interface AttachUpload {
  name: string;
  size?: number;
  chunks: AsyncIterable<Uint8Array>;
}

/** To źródło strumieni; usługa `attach_source` podłączana przez klienta okienkowego. */
interface AttachSource {
  open(id: string): AttachUpload | null;
}

/** Zdarzenie dla okna rozmowy; pole `work` to identyfikator wywołania. */
type AttachEvent =
  | { type: "progress"; work: string; name: string; received: number; total: number | null }
  | { type: "stored"; work: string; id: string; name: string; size: number; kind: string; flags: string[] }
  | { type: "duplicate"; work: string; id: string; name: string }
  | { type: "rejected"; work: string; name: string; code: string; reason: string }
  | { type: "done"; work: string; stored: number; duplicates: number; rejected: number };

/** To odbiorca zdarzeń; usługa `attach_window` podłączana przez klienta okienkowego. */
interface AttachWindow {
  publish(event: AttachEvent): void;
}

/** To akcja załącznika zgłoszona przez klienta: upuszczenie plików wskazanych ścieżkami albo wklejenie bajtów, z opcjonalną notatką. */
type AttachAction =
  | { kind: "drop"; paths: string[]; note?: string }
  | { kind: "paste"; name: string; bytes: Uint8Array; note?: string }
  | { kind: "upload"; uploads: AttachUpload[]; note?: string }
  | { kind: "remove"; attachment_ids: string[]; plan_id?: string };

/** Rejestr strumieni okna: każdy strumień jest wydawany narzędziu jeden raz. */
class UploadRegistry implements AttachSource {
  readonly #pending = new Map<string, AttachUpload>();
  #next = 0;

  register(upload: AttachUpload): string {
    this.#next += 1;
    const id = "upload-" + String(this.#next);
    this.#pending.set(id, upload);
    return id;
  }

  open(id: string): AttachUpload | null {
    const upload = this.#pending.get(id) ?? null;
    this.#pending.delete(id);
    return upload;
  }

  get size(): number {
    return this.#pending.size;
  }
}

function withNote(input: Record<string, unknown>, note: string | undefined): Record<string, unknown> {
  return note === undefined || note === "" ? input : { ...input, note };
}

/** Zamienia akcję okna na wejście wywołania. */
function actionInput(action: AttachAction, registry: UploadRegistry): Record<string, unknown> {
  if (action.kind === "drop") return withNote({ action: "add", paths: action.paths }, action.note);
  if (action.kind === "paste") return withNote({ action: "add", name: action.name, content_base64: Buffer.from(action.bytes).toString("base64") }, action.note);
  if (action.kind === "upload") return withNote({ action: "add", stream_ids: action.uploads.map((upload) => registry.register(upload)) }, action.note);
  return action.plan_id === undefined ? { action: "remove", attachment_ids: action.attachment_ids } : { action: "remove", plan_id: action.plan_id };
}

/** Stałe wywołania z okna; rolę nadaje kod klienta. */
const WINDOW_CALL = { tool: TOOL, options: { role: "operator" } } as const;

export { UploadRegistry, actionInput, WINDOW_CALL };
export type { AttachUpload, AttachSource, AttachEvent, AttachWindow, AttachAction };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
