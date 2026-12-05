// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/terminal/powershell.ts
// Responsibility:   moduł definiuje narzędzie PowerShell, które wykonuje polecenie powłoki PowerShell w tle na hoście sesji, zachowuje stan sesji między wywołaniami i doręcza wynik po zakończeniu polecenia.
// Dependencies:     funkcja defineTool z modułu wspólnego narzędzi natywnych, funkcja executeCommand z modułu execute oraz definicja parametrów wspólnych z modułu request.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { defineTool } from "../core/index.ts";
import { executeCommand } from "./execute.ts";
import { commonProperties } from "./request.ts";
import type { Input } from "./request.ts";

const DESCRIPTION = [
  "Wykonuje polecenie PowerShell (pwsh) w tle na hoście sesji; wynik (wiersz stanu, istotna część wyjścia) zostaje doręczony samoczynnie po zakończeniu.",
  "Sesję terminala prowadzi trwały proces pwsh: katalog roboczy, zmienne, funkcje i zmienne środowiska przechodzą do kolejnych poleceń; session_name daje niezależną sesję, restart czyści stan, a cwd albo env wykonuje polecenie jednorazowo bez zmiany stanu sesji. Katalog początkowy to katalog sesji bash o tej samej nazwie.",
  "Wiersz stanu: OK, ERRORS n (błędy niekończące, na przykład Write-Error), EXIT n, SIG, TIMEOUT albo STOP, czas, liczba wierszy i liczniki. Komunikaty postępu i sekwencje terminala są usuwane.",
  "Odrzucane są polecenia czekające (Start-Sleep, Wait-Process, Wait-Event, pętle odpytujące), interaktywne (Read-Host, Get-Credential). Stan plików zmienianych poleceniem przed jego uruchomieniem trafia do migawki cofanej przez Undo.",
  "notify=error albo none wycisza zdarzenie końcowe; wynik zostaje w pliku sesji i w wykazie Work.",
  "Polecenia w maszynie Windows wykonuje VmWindowsExec, a polecenia bash narzędzie Bash.",
].join("\n");

/**
 * Stała dotyczy: definicja narzędzia PowerShell programu Danaco Terminal. Narzędzie wykonuje polecenie powłoki
 * PowerShell w tle na hoście sesji, zachowuje stan sesji między wywołaniami i doręcza wynik po
 * zakończeniu polecenia.
 */
const powershell = defineTool<Input>({
  name: "PowerShell",
  title: "PowerShell",
  description: DESCRIPTION,
  sideEffects: "exec",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  limitParameter: "max_output_chars",
  inputSchema: {
    type: "object",
    properties: {
      ...commonProperties("powershell"),
      on_error: { type: "string", enum: ["continue", "stop"], description: "Wartość $ErrorActionPreference: continue (błąd niekończący nie przerywa polecenia) albo stop (pierwszy błąd przerywa). Domyślnie continue." },
    },
    required: ["command"],
    additionalProperties: false,
  },
  run: (input, context) => executeCommand("powershell", input, context),
});

export { powershell };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
