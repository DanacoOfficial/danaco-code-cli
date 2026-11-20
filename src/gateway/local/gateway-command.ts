// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/gateway-command (sektor bramy Danaco Code).
// Odpowiedzialność: moduł obsługuje polecenie `/gateway`, prezentując stan sektora bramy: blokady
//   kont, zużycie okien limitów dostawcy, bieżące dzienne zużycie tokenów oraz zajętość limitów
//   żądań, a także umożliwia ręczne zdjęcie blokad konta po wymianie poświadczenia.
// Zależności: konstruktory modelu widoku z sektora widoku oraz typ `EngineGateway` opisujący
//   złożenie funkcji bramy wbudowanej w Code CLI.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { keyValue, markdown, panel, table, viewModel } from "../../view/index.ts";
import type { TableCell, ViewModel } from "../../view/index.ts";
import type { EngineGateway } from "./engine-gateway.ts";

/**
 * Wynik wykonania polecenia `/gateway`. Pole `ok` informuje o powodzeniu wywołania, pole `text`
 * zawiera reprezentację tekstową przeznaczoną dla terminala, a pole `view` model widoku dla klienta
 * okienkowego.
 */
interface GatewayCommandResult {
  ok: boolean;
  text: string;
  view: ViewModel;
}

/** Komunikat opisujący poprawną składnię polecenia `/gateway`. */
const USAGE = "usage: /gateway [status | clear <account>]";

/**
 * Formatuje udział wyrażony ułamkiem jako wartość procentową zaokrągloną do liczby całkowitej.
 * Wartość `null` reprezentująca brak danych zwracana jest jako wartość zastępcza `-`.
 *
 * @param value Udział w zakresie od zera do jedności albo wartość `null`.
 * @returns Wartość procentowa z symbolem procentu albo wartość zastępcza `-`.
 */
function percent(value: number | null): string {
  return value === null ? "-" : `${Math.round(value * 100)}%`;
}

/**
 * Ustala opis stanu konta na podstawie jego blokad w puli. Konto z blokadą typu `denied` jest
 * opisywane jako odrzucone, konto z blokadą typu `replace` jako wymagające ponownego logowania,
 * a konto z blokadą terminową jako wykluczone do wskazanego momentu; w pozostałych przypadkach
 * konto jest dostępne.
 *
 * @param gateway Złożenie funkcji bramy, z którego pobierana jest migawka puli kont.
 * @param account Nazwa konta, którego stan jest ustalany.
 * @returns Tekstowy opis stanu konta.
 */
function statusOf(gateway: EngineGateway, account: string): string {
  const exclusions = gateway.pool.snapshot().exclusions.filter((entry) => entry.account === account);
  if (exclusions.some((entry) => entry.kind === "denied")) return "denied";
  if (exclusions.some((entry) => entry.kind === "replace")) return "needs new login";
  const until = exclusions.map((entry) => entry.until ?? 0).filter((value) => value > 0);
  return until.length > 0 ? `excluded until ${new Date(Math.max(...until) * 1000).toISOString()}` : "available";
}

/**
 * Wykonuje polecenie `/gateway`. Wariant `status` prezentuje stan sektora bramy: liczbę żądań w
 * toku i oczekujących, bieżący dzień rozliczeniowy oraz zestawienie kont wraz z ich stanem, zużyciem
 * okien limitów i dziennym zużyciem tokenów. Wariant `clear` zdejmuje blokady wskazanego konta;
 * operacja jest konieczna po ręcznej wymianie poświadczenia, ponieważ blokada typu `replace` nie ma
 * terminu i bez jej zdjęcia konto nie wróciłoby do wyboru.
 *
 * @param args Argumenty polecenia w postaci łańcucha znaków albo listy tokenów.
 * @param gateway Złożenie funkcji bramy udostępniające pulę kont, rejestr, licznik oraz limity.
 * @returns Wynik polecenia z tekstem dla terminala oraz modelem widoku dla klienta okienkowego.
 * @remarks Wariant `clear` modyfikuje stan sektora bramy, zdejmując blokady konta oraz zerując jego
 *   pomiar limitów.
 */
function runGatewayCommand(args: string | readonly string[], gateway: EngineGateway): GatewayCommandResult {
  const parts = (typeof args === "string" ? args.trim().split(/\s+/) : [...args]).filter((part) => part.length > 0);
  const [verb = "status", name, extra] = parts;
  let message = "Gateway status";
  let ok = true;
  if (extra !== undefined || (verb !== "status" && verb !== "clear") || (verb === "clear" && name === undefined) || (verb === "status" && name !== undefined)) {
    message = USAGE;
    ok = false;
  } else if (verb === "clear" && name !== undefined) {
    const removed = gateway.pool.clear(name);
    gateway.limits.forget(name);
    message = `Removed ${removed.length} exclusion(s) of account ${name}.`;
  }
  const accounts = gateway.registry.usableNames();
  const [day, totals] = gateway.ledger.day();
  const limiter = gateway.clientLimits.state();
  const rows: TableCell[][] = accounts.map((account) => {
    const usage = gateway.usageWindow(account);
    const today = totals[account];
    return [
      account,
      statusOf(gateway, account),
      percent(usage["5h"]),
      percent(usage["7d"]),
      gateway.pool.snapshot().inflight[account] ?? 0,
      today?.requests ?? 0,
      (today?.input_tokens ?? 0) + (today?.cache_read_input_tokens ?? 0) + (today?.cache_creation_input_tokens ?? 0),
      today?.output_tokens ?? 0,
    ];
  });
  const lines = rows.map((row) => row.map((cell) => String(cell)).join("  "));
  const text = ok && verb === "status"
    ? [`requests in progress: ${limiter.inflight}, queued: ${limiter.queued}, day: ${day}`, ...lines].join("\n")
    : message;
  const root = panel("Gateway");
  root.children = [
    markdown(message),
    keyValue([
      { key: "requests in progress", value: String(limiter.inflight) },
      { key: "queued", value: String(limiter.queued) },
      { key: "day (UTC)", value: day },
    ]),
    table(
      [
        { key: "account", label: "Account" },
        { key: "status", label: "Status" },
        { key: "5h", label: "5h", align: "right" },
        { key: "7d", label: "7d", align: "right" },
        { key: "inflight", label: "Requests", align: "right" },
        { key: "today", label: "Today", align: "right" },
        { key: "input", label: "Input tokens", align: "right" },
        { key: "output", label: "Output tokens", align: "right" },
      ],
      rows,
    ),
  ];
  return { ok, text, view: viewModel(root, { source: "gateway" }) };
}

export { USAGE as GATEWAY_USAGE, runGatewayCommand };
export type { GatewayCommandResult };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
