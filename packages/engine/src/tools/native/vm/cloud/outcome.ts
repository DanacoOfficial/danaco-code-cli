// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/cloud/outcome.ts
// Responsibility:   Moduł outcome.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/cloud/outcome — składanie wyników operacji puli chmurowej.
 *
 * Odpowiedzialność: moduł tworzy znormalizowane wyniki operacji wykonywanych w puli chmurowej,
 * obejmujące dokumenty powodzenia, błędy odmowy oraz nagłówki żądań, a ponadto rozpakowuje archiwa
 * odpowiedzi usługi do katalogu docelowego z kontrolą ograniczeń.
 *
 * Zależności: moduł korzysta z operacji systemu plików i ścieżek środowiska uruchomieniowego, z modułu
 * archiwów oraz z typów żądań i błędów połączenia chmurowego.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { copyFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { ArchiveError, unpackFile } from "../archive.ts";
import type { ArchiveLimits, UnpackResult } from "../archive.ts";
import type { VmRequest } from "../requests.ts";
import { CloudError } from "./connection.ts";

/**
 * Znormalizowany wynik operacji chmurowej. Pole `code` niesie kod zakończenia, pola `stdout` i `stderr`
 * zawierają strumienie wyniku oraz błędu, a pole `timedOut` znacznik przekroczenia dopuszczalnego czasu.
 */
interface Outcome {
  code: number;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
}

/** Rekord pól o kluczach tekstowych i wartościach dowolnych, wykorzystywany przy składaniu dokumentów żądań. */
type Fields = Record<string, unknown>;

/**
 * Sprawdza, czy wartość jest rekordem pól, czyli obiektem niebędącym tablicą ani wartością pustą.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Prawda, gdy wartość jest rekordem pól; w przeciwnym razie fałsz.
 */
function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Tworzy wynik powodzenia operacji, zapisując przekazaną wartość jako dokument JSON w strumieniu wyniku,
 * zgodnie z formatem wypisywanym przez klienta maszyn.
 *
 * @param result Wartość wyniku serializowana do dokumentu JSON.
 * @param warnings Treść ostrzeżeń kierowana do strumienia błędu; domyślnie pusta.
 * @returns Wynik operacji z kodem zero oraz dokumentem JSON w strumieniu wyniku.
 */
function success(result: unknown, warnings = ""): Outcome {
  return { code: 0, stdout: JSON.stringify(result ?? null, null, 2), stderr: warnings };
}

/**
 * Tworzy błąd odmowy operacji chmurowej z podanym komunikatem.
 *
 * @param message Komunikat opisujący przyczynę odmowy.
 * @returns Obiekt błędu chmurowego o rodzaju odmowy.
 */
function refusal(message: string): CloudError {
  return new CloudError("refused", message);
}

/**
 * Składa nagłówek żądania kierowanego do puli, łącząc identyfikator puli, opcjonalny identyfikator zadania
 * sesji, nazwę operacji oraz dodatkowe pola.
 *
 * @param pool Identyfikator puli docelowej.
 * @param request Żądanie, z którego odczytywany jest identyfikator zadania sesji.
 * @param op Nazwa operacji protokołu.
 * @param fields Dodatkowe pola dołączane do nagłówka; domyślnie brak.
 * @returns Rekord pól nagłówka żądania.
 */
function poolHeader(pool: string, request: VmRequest, op: string, fields: Fields = {}): Fields {
  return { strefa: pool, ...(request.vmSession === "" ? {} : { zadanie: request.vmSession }), op, ...fields };
}

/**
 * Umieszcza plik pod wskazaną ścieżką, tworząc brakujące katalogi nadrzędne i kopiując dane źródłowe.
 *
 * @param path Ścieżka docelowa pliku.
 * @param data Ścieżka pliku źródłowego, którego zawartość jest kopiowana.
 * Efekty uboczne: tworzy katalogi nadrzędne oraz zapisuje plik docelowy.
 */
function placeFile(path: string, data: string): void {
  mkdirSync(dirname(path), { recursive: true });
  copyFileSync(data, path);
}

/**
 * Rozpakowuje archiwum odpowiedzi z pliku do katalogu docelowego, zastępując istniejące zwykłe pliki;
 * archiwum odrzucone przez kontrolę ograniczeń kończy się błędem bez zapisu.
 *
 * @param data Ścieżka pliku archiwum; wartość nieokreślona oznacza brak archiwum.
 * @param directory Katalog docelowy rozpakowania.
 * @param limits Ograniczenia rozpakowania archiwum.
 * @param what Nazwa archiwum używana w komunikacie błędu.
 * @returns Wynik rozpakowania archiwum.
 * @throws CloudError, gdy archiwum nie zostało przesłane albo zostało odrzucone przez kontrolę ograniczeń.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
