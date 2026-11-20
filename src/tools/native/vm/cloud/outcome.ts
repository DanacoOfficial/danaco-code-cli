// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { copyFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { ArchiveError, unpackFile } from "../archive.ts";
import type { ArchiveLimits, UnpackResult } from "../archive.ts";
import type { VmRequest } from "../requests.ts";
import { CloudError } from "./connection.ts";

interface Outcome {
  code: number;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
}

type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Pole `wynik` udanej odpowiedzi jako dokument JSON, jak wypisuje je klient maszyn Danaco. */
function success(result: unknown, warnings = ""): Outcome {
  return { code: 0, stdout: JSON.stringify(result ?? null, null, 2), stderr: warnings };
}

function refusal(message: string): CloudError {
  return new CloudError("refused", message);
}

function poolHeader(pool: string, request: VmRequest, op: string, fields: Fields = {}): Fields {
  return { strefa: pool, ...(request.vmSession === "" ? {} : { zadanie: request.vmSession }), op, ...fields };
}

function placeFile(path: string, data: string): void {
  mkdirSync(dirname(path), { recursive: true });
  copyFileSync(data, path);
}

/** Rozpakowuje archiwum odpowiedzi z pliku z zastąpieniem zwykłych plików; odrzucone jest błędem bez zapisu. */
async function unpackInto(data: string | undefined, directory: string, limits: ArchiveLimits, what: string): Promise<UnpackResult> {
  if (data === undefined) throw refusal("usługa nie przesłała archiwum " + what);
  try {
    return await unpackFile(data, directory, limits, true);
  } catch (error) {
    if (error instanceof ArchiveError) throw new CloudError("archive", "pobrane wyniki odrzucone: " + error.message);
    throw error;
  }
}

export { isFields, success, refusal, poolHeader, placeFile, unpackInto };
export type { Outcome, Fields };
