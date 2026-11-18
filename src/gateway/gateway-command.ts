// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Polecenie `/gateway`, które zastępuje polecenia stanu dawnego procesu bramy: pokazuje blokady
// kont, zużycie okien limitów, dzisiejsze zużycie tokenów i zajętość limitów żądań.

import { keyValue, markdown, panel, table, viewModel } from "../view/index.ts";
import type { TableCell, ViewModel } from "../view/index.ts";
import type { EngineGateway } from "./engine-gateway.ts";

interface GatewayCommandResult {
  ok: boolean;
  text: string;
  view: ViewModel;
}

const USAGE = "usage: /gateway [status | clear <account>]";

function percent(value: number | null): string {
  return value === null ? "-" : `${Math.round(value * 100)}%`;
}

function statusOf(gateway: EngineGateway, account: string): string {
  const exclusions = gateway.pool.snapshot().exclusions.filter((entry) => entry.account === account);
  if (exclusions.some((entry) => entry.kind === "denied")) return "denied";
  if (exclusions.some((entry) => entry.kind === "replace")) return "needs new login";
  const until = exclusions.map((entry) => entry.until ?? 0).filter((value) => value > 0);
  return until.length > 0 ? `excluded until ${new Date(Math.max(...until) * 1000).toISOString()}` : "available";
}

/**
 * Zdjęcie blokad konta (`clear`) jest potrzebne po ręcznej wymianie poświadczenia, bo blokada
 * „replace” nie ma terminu i bez tego konto nie wróciłoby do wyboru.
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
