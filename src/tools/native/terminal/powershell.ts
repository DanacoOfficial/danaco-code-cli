// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: powershell (program Danaco Terminal w sektorze narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie PowerShell, które wykonuje polecenie powłoki
//   PowerShell w tle na hoście sesji, zachowuje stan sesji między wywołaniami i doręcza wynik
//   po zakończeniu polecenia.
// Zależności: funkcja defineTool z modułu wspólnego narzędzi natywnych, funkcja executeCommand
//   z modułu execute oraz definicja parametrów wspólnych z modułu request.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineTool } from "../core/index.ts";
import { executeCommand } from "./execute.ts";
import { commonProperties } from "./request.ts";
import type { Input } from "./request.ts";

const DESCRIPTION = [
  "Wykonuje polecenie PowerShell (pwsh) w tle na hoście sesji; wynik (wiersz stanu, istotna część wyjścia) zostaje doręczony samoczynnie po zakończeniu.",
  "Sesję terminala prowadzi trwały proces pwsh: katalog roboczy, zmienne, funkcje i zmienne środowiska przechodzą do kolejnych poleceń; session_name daje niezależną sesję, restart czyści stan, a cwd albo env wykonuje polecenie jednorazowo bez zmiany stanu sesji. Katalog początkowy to katalog sesji bash o tej samej nazwie.",
  "Wiersz stanu: OK, ERRORS n (błędy niekończące, na przykład Write-Error), EXIT n, SIG, TIMEOUT albo STOP, czas, liczba wierszy i liczniki. Komunikaty postępu i sekwencje terminala są usuwane.",
  "Odrzucane są polecenia czekające (Start-Sleep, Wait-Process, Wait-Event, pętle odpytujące), interaktywne (Read-Host, Get-Credential) oraz masowa edycja i usuwanie (Remove-Item, potok -replace z Set-Content, zapis w pętli); służą do tego Edit, Write i Delete. Nadpisanie istniejącego pliku wstrzymuje alarm do potwierdzenia w intended. Polecenie wymieniające ścieżkę chronioną (sekrety, klucze, pliki .env) kończy się błędem protected_path.",
  "notify=error albo none wycisza zdarzenie końcowe; wynik zostaje w pliku sesji i w wykazie Work.",
  "Polecenia w maszynie Windows wykonuje VmWindowsExec, a polecenia bash narzędzie Bash.",
].join("\n");

/**
 * Definicja narzędzia PowerShell programu Danaco Terminal. Narzędzie wykonuje polecenie powłoki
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
