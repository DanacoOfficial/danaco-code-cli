// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł pobierania wsadowego narzędzia `Fetch`. Odpowiada za równoległe pobranie adresu głównego
// i adresów dodatkowych z ograniczoną liczbą pracowników, podział limitu bajtów na adres, wiersze
// błędów na adres oraz wynik z tabelą.

import { ToolError } from "../tool.ts";
import type { ToolResult } from "../tool.ts";
import { panel, table, viewModel } from "../../view/index.ts";
import { mask } from "./mask.ts";
import { etagOf } from "./runtime.ts";
import { paginate } from "./select.ts";
import { FETCH, fetchOne } from "./single.ts";
import type { FetchRequest, Run } from "./single.ts";

// --- Pobieranie wsadowe ---
/** Wynik jednego adresu pobrania wsadowego. */
interface BatchOutcome {
  url: string;
  status: number;
  body: string;
  error: string;
}

/** Uruchamia zadania równolegle z ograniczoną liczbą pracowników, zachowując kolejność wyników. */
async function parallel<T>(items: string[], workers: number, task: (item: string) => Promise<T>): Promise<T[]> {
  const results: T[] = new Array<T>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await task(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(workers, items.length)) }, worker));
  return results;
}

/**
 * Pobranie wsadowe: adres główny i `urls` równolegle, po `max(min, max_bytes / liczba)` bajtów na
 * adres.
 */
async function batch(first: string, extra: unknown, request: FetchRequest, run: Run, maxBytes: number): Promise<ToolResult> {
  if (!Array.isArray(extra) || !extra.every((item) => typeof item === "string" && item.trim())) throw new ToolError("invalid_argument", "Field urls must be a list of non-empty addresses.");
  const settings = run.settings;
  const urls = [first, ...(extra as string[])];
  if (urls.length > settings.FETCH_BATCH_MAX) throw new ToolError("limit", "Too many addresses (" + urls.length + "); at most " + settings.FETCH_BATCH_MAX + ".");
  const perAddress = Math.max(settings.FETCH_PAGE_MIN_BYTES, Math.floor(maxBytes / urls.length));
  const masked = request.options.resultFormat === "headers" || request.options.resultFormat === "raw";
  const outcomes = await parallel(urls, settings.FETCH_BATCH_WORKERS, async (address): Promise<BatchOutcome> => {
    try {
      const [resp, output] = await fetchOne(address, request, run, false);
      const text = masked ? mask(output.text) : output.text;
      const page = paginate(text, 0, perAddress);
      return { url: address, status: resp.status, body: page.chunk + (page.nextOffset ? "\n…[+" + page.omitted + "L]" : ""), error: "" };
    } catch (failure) {
      if (failure instanceof ToolError) return { url: address, status: 0, body: "ERR " + failure.code + ": " + failure.message, error: failure.code };
      throw failure;
    }
  });
  const text = outcomes.map((outcome) => outcome.url + "\n" + outcome.body).join("\n\n");
  const rows = outcomes.map((outcome) => ({ url: outcome.url, http_status: outcome.status, ...(outcome.error ? { error: outcome.error } : {}) }));
  const view = viewModel({
    ...panel(FETCH + " batch"),
    children: [table([{ key: "url", label: "url" }, { key: "http_status", label: "status" }, { key: "error", label: "error" }], outcomes.map((outcome) => [outcome.url, outcome.status, outcome.error || null]))],
  }, { source: FETCH + " " + first, createdAtMs: run.context.clock.now() });
  const etag = etagOf(text, settings.ETAG_LENGTH);
  return { view, data: { results: rows, count: rows.length, etag }, text: "@ etag=" + etag + "\n" + text };
}

export { batch, parallel };
