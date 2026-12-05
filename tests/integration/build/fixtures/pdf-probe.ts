// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tests/integration/build/fixtures/pdf-probe.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Program sondujący odczyt PDF: otwiera minimalny dokument modułem odczytu PDF i wypisuje wynik albo kod błędu w formacie JSON. Służy testom budowy do sprawdzenia, że wątek roboczy PDF uruchamia się zarówno ze źródeł, jak i ze skompilowanego pliku wykonywalnego.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError } from "@danaco-code-cli/engine/tools/native/core/index.ts";
import { PdfiumPdf } from "@danaco-code-cli/engine/tools/native/media/backends/pdf.ts";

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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
