// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cloud/support/fake-session.ts
// Responsibility:   Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official Proces sesji używany w testach zamiast Code CLI. Proces czyta wiersze JSON protokołu usługi ze standardowego wejścia i odpowiada wierszami JSON: powtarza wiadomość użytkownika, a wiadomość zaczynająca się od „narzędzie:” poprzedza żądaniem uprawnienia i czeka na odpowiedź klienta. Pierwszy wiersz zawiera katalog roboczy, zmienną środowiska i specyfikację sesji z pierwszego argumentu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { createInterface } from "node:readline";

const spec = process.argv[2] ?? "{}";
const out = (row: Record<string, unknown>): void => void process.stdout.write(`${JSON.stringify(row)}\n`);
out({ type: "system", subtype: "init", cwd: process.cwd(), marker: process.env["DANACO_TEST"] ?? "", spec: JSON.parse(spec) });

let pending: ((behavior: string) => void) | undefined;

const answer = (text: string): void => {
  out({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } });
  out({ type: "result", subtype: "success" });
};

const lines = createInterface({ input: process.stdin });
for await (const line of lines) {
  const row = JSON.parse(line) as Record<string, any>;
  if (row["type"] === "user") {
    const content = row["message"]?.content;
    const text = typeof content === "string" ? content : "";
    if (text.startsWith("zakończ-błędem")) process.exit(3);
    if (text.startsWith("narzędzie:")) {
      out({ type: "control_request", request_id: "zadanie-1", request: { subtype: "can_use_tool", tool_name: "Bash", tool_use_id: "u1", input: { command: text.slice("narzędzie:".length) } } });
      pending = (behavior) => answer(`wynik: ${behavior}`);
    } else answer(`echo: ${text}`);
  } else if (row["type"] === "control_response" && pending !== undefined) {
    const behavior = String(row["response"]?.response?.behavior ?? "brak");
    const resolve = pending;
    pending = undefined;
    resolve(behavior);
  } else if (row["type"] === "control_request" && row["request"]?.subtype === "end_session") {
    out({ type: "control_response", response: { subtype: "success", request_id: row["request_id"] } });
    process.exit(0);
  } else if (row["type"] === "control_request" && row["request"]?.subtype === "interrupt") {
    answer("przerwano");
  }
}

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
