// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Program sondujący odczyt PDF: otwiera minimalny dokument modułem odczytu PDF i wypisuje wynik
// albo kod błędu w formacie JSON. Służy testom budowy do sprawdzenia, że wątek roboczy PDF
// uruchamia się zarówno ze źródeł, jak i ze skompilowanego pliku wykonywalnego.

import { ToolError } from "../../../src/tools/native/core/index.ts";
import { PdfiumPdf } from "../../../src/tools/native/media/backends/pdf.ts";

const MINIMAL_PDF = [
  "%PDF-1.4",
  "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
  "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
  "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >> endobj",
  "trailer << /Root 1 0 R /Size 4 >>",
  "%%EOF",
  "",
].join("\n");

const backend = new PdfiumPdf();
try {
  const document = await backend.open(new TextEncoder().encode(MINIMAL_PDF), "sonda");
  process.stdout.write(JSON.stringify({ ok: true, pages: document.pages }) + "\n");
  document.close();
} catch (error) {
  const code = error instanceof ToolError ? error.code : "unexpected";
  process.stdout.write(JSON.stringify({ ok: false, code, message: error instanceof Error ? error.message : String(error) }) + "\n");
} finally {
  await backend.close();
}

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
