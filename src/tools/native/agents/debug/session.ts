// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { errorText, issuesText, validateInput } from "../../core/index.ts";
import type { JsonSchemaObject } from "../../core/index.ts";
import { FINDINGS_FORMAT, collectFindings, findingsText, mergeFindings } from "./findings.ts";
import type { Collected } from "./findings.ts";
import { percent, unreadText } from "./ledger.ts";
import { RUNNERS, TOOL_SPECS, refreshScope } from "./toolbox.ts";
import type { Workspace } from "./toolbox.ts";
import { ALLOWED_TOOLS } from "./types.ts";
import type { CallResult, CoverageTotals, Finding, ToolSpec, TurnEndLock, TurnVerdict } from "./types.ts";

const UNREAD_LISTED = 30;
const FINDINGS_ATTEMPTS = 3;
const NAME_SHOWN = 60;

function coverageLine(totals: CoverageTotals): string {
  return "pokrycie " + percent(totals) + "% (wierszy " + totals.linesRead + " z " + totals.lines + ", plików " + totals.filesRead + " z " + totals.files + ")";
}

/** Jeden przebieg agenta debugowania: narzędzia, rejestr pokrycia i blokada końca tury. */
class DebugSession implements TurnEndLock {
  readonly ws: Workspace;
  findings: Finding[] = [];
  findingsSeen = false;
  rejectedEnds = 0;
  blockedCalls = 0;
  private findingsRequests = 0;

  constructor(ws: Workspace) {
    this.ws = ws;
  }

  tools(): ToolSpec[] {
    return [...TOOL_SPECS];
  }

  /** Wykonuje jedno z czterech narzędzi; każda inna nazwa jest odrzucana bez wykonania. */
  async call(name: string, input: unknown): Promise<CallResult> {
    const spec = TOOL_SPECS.find((item) => item.name === name);
    if (spec === undefined) {
      this.blockedCalls += 1;
      this.ws.context.audit({ event: "debug_tool_blocked", run: this.ws.run, name: String(name).slice(0, NAME_SHOWN) });
      return { text: "ERR tool_blocked: Narzędzie " + String(name).slice(0, NAME_SHOWN) + " jest zablokowane. Dozwolone: " + ALLOWED_TOOLS.join(", ") + ".", isError: true };
    }
    const issues = validateInput(spec.inputSchema as unknown as JsonSchemaObject, input);
    if (issues.length > 0) return { text: "ERR invalid_argument: " + issuesText(issues), isError: true };
    try {
      return { text: await RUNNERS[spec.name](this.ws, input as Record<string, unknown>), isError: false };
    } catch (error) {
      return { text: errorText(error), isError: true };
    }
  }

  /** Zbiera ustalenia z dowolnej odpowiedzi agenta. */
  note(text: string): Collected {
    const collected = collectFindings(text, {
      linesOf: (path) => this.ws.ledger.get(path)?.lines ?? null,
      hasEdit: (operation) => this.ws.edits.some((edit) => edit.operation === operation),
    });
    if (collected.present) this.findingsSeen = true;
    this.findings = mergeFindings(this.findings, collected.accepted);
    return collected;
  }

  totals(): CoverageTotals {
    return this.ws.ledger.totals();
  }

  complete(): boolean {
    return this.ws.ledger.complete();
  }

  /** Uzgadnia rejestr z plikami na dysku; zmiana pliku unieważnia pokrycie zmienionych wierszy. */
  refresh(): void {
    refreshScope(this.ws);
  }

  unreadText(limit = UNREAD_LISTED): string {
    return unreadText(this.ws.ledger.unread(), limit);
  }

  /** Rozstrzyga próbę zakończenia tury; deklaracje agenta nie mają znaczenia, liczy się rejestr. */
  endTurn(text: string): TurnVerdict {
    const collected = this.note(text);
    this.refresh();
    if (!this.complete()) {
      this.rejectedEnds += 1;
      return { allowed: false, text: "Tura nie może się zakończyć: " + coverageLine(this.totals()) + ". Nieodczytane:\n" + this.unreadText() + "\nKontynuuj: odczytaj wskazane wiersze narzędziem Read." };
    }
    const problem = collected.rejected.length > 0 ? "Ustalenia odrzucone: " + collected.rejected.slice(0, 10).join("; ") + "." : this.findingsSeen ? null : "Pokrycie pełne, brak bloku ustaleń.";
    if (problem === null || this.findingsRequests >= FINDINGS_ATTEMPTS) return { allowed: true, text: "" };
    this.findingsRequests += 1;
    return { allowed: false, text: problem + " Podaj ustalenia w schemacie (pusta lista jest dopuszczalna):\n" + FINDINGS_FORMAT };
  }

  /** Streszczenie stanu wstawiane do rozmowy po usunięciu najstarszych kroków. */
  summary(): string {
    const edits = this.ws.edits.map((edit) => edit.operation + " " + edit.path).join(", ");
    return ["[Wcześniejsze kroki usunięto z rozmowy.] Stan: " + coverageLine(this.totals()) + ".", "Nieodczytane:\n" + (this.unreadText() || "brak"), "Ustalenia przyjęte:\n" + findingsText(this.findings, false), "Edycje: " + (edits || "brak")].join("\n");
  }

  /** Wprowadzenie agenta: cel, reguły pracy i schemat ustaleń. */
  briefing(goal: string): string {
    const totals = this.totals();
    return [
      "Jesteś agentem debugowania. Cel: " + goal,
      "Repozytorium: " + this.ws.boundary.root + ". Zakres: plików " + totals.files + ", wierszy " + totals.lines + ".",
      "Masz wyłącznie narzędzia " + ALLOWED_TOOLS.join(", ") + "; ścieżki podawaj względem repozytorium.",
      "Praca kończy się dopiero po odczytaniu narzędziem Read wszystkich wierszy wszystkich plików zakresu; wcześniejsza próba zakończenia jest odrzucana z wykazem braków.",
      "Edit zmienia wyłącznie odczytane wiersze istniejących plików; zmienione wiersze odczytaj ponownie.",
      "Ustalenia zgłaszaj w dowolnej odpowiedzi blokiem:\n" + FINDINGS_FORMAT,
      "Pierwsze pliki zakresu:\n" + this.unreadText(),
    ].join("\n");
  }
}

export { DebugSession, coverageLine };
