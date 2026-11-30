// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session (składowa debugowania programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł prowadzi pojedynczy przebieg agenta debugowania: udostępnia dozwolone
//   narzędzia, zbiera ustalenia, uzgadnia rejestr pokrycia z plikami na dysku oraz rozstrzyga próby
//   zakończenia tury na podstawie pokrycia, a także składa wprowadzenie i streszczenie stanu.
// Zależności: funkcje rdzenia narzędzi natywnych oraz funkcje i typy modułów `findings`, `ledger`,
//   `toolbox` i `types`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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

/**
 * Składa wiersz pokrycia: udział procentowy oraz liczby odczytanych i wszystkich wierszy i plików.
 *
 * @param totals Sumy pokrycia przebiegu.
 * @returns Wiersz pokrycia.
 */
function coverageLine(totals: CoverageTotals): string {
  return "pokrycie " + percent(totals) + "% (wierszy " + totals.linesRead + " z " + totals.lines + ", plików " + totals.filesRead + " z " + totals.files + ")";
}

/**
 * Prowadzi pojedynczy przebieg agenta debugowania, udostępniając dozwolone narzędzia, rejestr
 * pokrycia oraz blokadę końca tury rozstrzyganą na podstawie pokrycia.
 */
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

  /**
   * Wykonuje jedno z dozwolonych narzędzi agenta debugowania; każda inna nazwa jest odrzucana bez wykonania.
   *
   * @param name Nazwa narzędzia do wykonania.
   * @param input Wejście narzędzia.
   * @returns Wynik wywołania narzędzia wraz ze znacznikiem błędu.
   */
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

  /**
   * Rozstrzyga próbę zakończenia tury wyłącznie na podstawie rejestru pokrycia i ustaleń; deklaracje
   * agenta nie mają znaczenia.
   *
   * @param text Tekst odpowiedzi agenta, z którego zbierane są ustalenia.
   * @returns Rozstrzygnięcie z informacją, czy tura może się zakończyć, oraz treścią uzasadnienia.
   */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
