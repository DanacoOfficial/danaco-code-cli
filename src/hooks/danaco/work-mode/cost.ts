// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Koszt sesji z transkryptu: przyrost od zapisanego przesunięcia, bez podwójnego liczenia
// odpowiedzi (jedna odpowiedź API ma w transkrypcie kilka wpisów o tym samym `message.id`;
// liczona jest raz, z wpisu o największym `output_tokens`). Stawki USD za 1 mln tokenów:
// `cost-rates.json`.

import { closeSync, fstatSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { pythonSplitLines, pythonStrip } from "../python-format.ts";
import { AttributeFailure } from "./state.ts";
import { decodeReplace, decodeUtf8, isOsError } from "./python-io.ts";
import { PythonFloat, deepCopy, isPyDict, parsePythonJson, pyFloat, pyNumber, pyStr, pyTruthy, setKey } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";

/** Grupa COST: ścieżka pliku stawek. */
const COST = defineGroup("COST", { RATES: { kind: "optional" } });

/** Liczba identyfikatorów odpowiedzi pamiętanych w stanie. */
const LIMIT_IDENTIFIERS = 400;

/** Stawki domyślne (USD za 1 mln tokenów). */
const DEFAULT_RATES: PyDict = {
  version: 1,
  unknown_model_rates: "sonnet-5-5",
  models: {
    "sonnet-5-5": { input: 2, output: 10, cache_read: 0.1, cache_creation: 4, cache_creation_5m: 2.5 },
    "opus-5-5": { input: 4, output: 20, cache_read: 0.2, cache_creation: 8, cache_creation_5m: 5 },
    "opus-4-8": { input: 4, output: 20, cache_read: 0.2, cache_creation: 8, cache_creation_5m: 5 },
    haiku: { input: 1, output: 5, cache_read: 0.05, cache_creation: 2, cache_creation_5m: 1.25 },
  },
};

/** Etykiety cennika. */
const LABELS: readonly string[] = ["sonnet-5-5", "opus-5-5", "opus-4-8", "haiku"];

/** Środowisko i katalog kodu hooka z plikiem stawek. */
interface CostDeps {
  readonly env: EnvSource;
  readonly codeDirectory: string;
}

/** Błąd wartości odpowiadający ValueError i TypeError Pythona. */
class PythonValueError extends Error {
  override name = "ValueError";
}

/** Liczba całkowita jak `int()` Pythona dla liczby, napisu i wartości logicznej. */
function pyInt(value: PyValue | undefined): number {
  if (typeof value === "string") {
    const text = pythonStrip(value);
    if (!/^[+-]?\d+(?:_\d+)*$/.test(text)) throw new PythonValueError(`invalid literal for int(): '${value}'`);
    return Number(text.replaceAll("_", ""));
  }
  if (value === null || value === undefined || Array.isArray(value) || (isPyDict(value))) throw new TypeError("int() argument");
  const number = pyNumber(value);
  if (!Number.isFinite(number)) throw new PythonValueError("cannot convert to integer");
  return Math.trunc(number);
}

/** Liczba całkowita z wartości lub 0 dla wartości fałszywej (`int(x or 0)`). */
function intOrZero(value: PyValue | undefined): number {
  return pyTruthy(value) ? pyInt(value) : 0;
}

/** Wartość własnego klucza słownika albo undefined. */
function own(target: PyDict, key: string): PyValue | undefined {
  return Object.hasOwn(target, key) ? target[key] : undefined;
}

/** Wartość liczbowa stawki; inny typ zgłasza TypeError. */
function rate(value: PyValue | undefined): number {
  if (value === undefined || value === null || typeof value === "string" || Array.isArray(value) || isPyDict(value)) {
    throw new TypeError("unsupported operand type for rate");
  }
  return pyNumber(value);
}

/** Stawki z pliku `cost-rates.json` albo domyślne. */
function loadRates(deps: CostDeps): PyDict {
  const result = deepCopy(DEFAULT_RATES);
  const file = readGroup(COST, deps.env).RATES || join(deps.codeDirectory, "cost-rates.json");
  try {
    const data = parsePythonJson(decodeUtf8(readFileSync(file)));
    if (!isPyDict(data)) throw new AttributeFailure("object has no attribute 'get'");
    const models = data["models"];
    if (isPyDict(models) && Object.keys(models).length > 0 && Object.values(models).every((item) => isPyDict(item))) result["models"] = models;
    if (typeof data["unknown_model_rates"] === "string") result["unknown_model_rates"] = data["unknown_model_rates"];
  } catch (failure) {
    const name = (failure as Error).name;
    if (!isOsError(failure) && name !== "JSONDecodeError" && name !== "UnicodeDecodeError" && name !== "AttributeError") throw failure;
  }
  return result;
}

/**
 * Etykieta cennika z identyfikatora modelu; `inny:<nazwa>` dla nieznanego, pusty napis dla
 * syntetycznego.
 */
function modelLabel(model: PyValue | undefined): string {
  const text = (pyTruthy(model) ? pyStr(model) : "").toLowerCase();
  for (const key of LABELS) if (text.includes(key)) return key;
  if (!text || text.startsWith("<")) return "";
  return "inny:" + text.replace(/^[a-z]+-/, "");
}

/** Koszt jednej odpowiedzi w USD z pola `usage`. */
function costUsage(deps: CostDeps, label: string, usage: PyDict, rates?: PyDict): number {
  const table = rates && pyTruthy(rates) ? rates : loadRates(deps);
  const models = table["models"] as PyDict;
  const unknown = table["unknown_model_rates"];
  const found = own(models, label) ?? (label.startsWith("inny:") && typeof unknown === "string" ? own(models, unknown) : undefined);
  if (!pyTruthy(found)) return 0;
  const spec = found as PyDict;
  const created = pyTruthy(usage["cache_creation"]) ? (usage["cache_creation"] as PyDict) : {};
  if (!isPyDict(created)) throw new AttributeFailure("object has no attribute 'get'");
  let hour = intOrZero(created["ephemeral_1h_input_tokens"]);
  const five = intOrZero(created["ephemeral_5m_input_tokens"]);
  const total = intOrZero(usage["cache_creation_input_tokens"]);
  if (hour + five < total) hour += total - (hour + five);
  const writeFive = Object.hasOwn(spec, "cache_creation_5m") ? rate(spec["cache_creation_5m"]) : rate(spec["cache_creation"]);
  return (
    (intOrZero(usage["input_tokens"]) * rate(spec["input"]) +
      intOrZero(usage["output_tokens"]) * rate(spec["output"]) +
      intOrZero(usage["cache_read_input_tokens"]) * rate(spec["cache_read"]) +
      hour * rate(spec["cache_creation"]) +
      five * writeFive) /
    1e6
  );
}

/** Suma tokenów odpowiedzi. */
function tokensUsage(usage: PyDict): number {
  return ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"].reduce(
    (sum, key) => sum + intOrZero(usage[key]),
    0,
  );
}

/** Odpowiedzi asystenta z wierszy JSONL jako (id, model, usage); uszkodzone wiersze pomijane. */
function* answers(text: string): Generator<[string, PyValue | undefined, PyDict]> {
  for (const line of pythonSplitLines(text)) {
    if (!line.includes('"assistant"')) continue;
    let entry: PyValue;
    try {
      entry = parsePythonJson(line);
    } catch (failure) {
      if ((failure as Error).name === "JSONDecodeError") continue;
      throw failure;
    }
    if (!isPyDict(entry) || entry["type"] !== "assistant") continue;
    const message = pyTruthy(entry["message"]) ? entry["message"] : {};
    if (!isPyDict(message)) throw new AttributeFailure("object has no attribute 'get'");
    const usage = message["usage"];
    if (!isPyDict(usage)) continue;
    const identifier = pyTruthy(message["id"]) ? message["id"] : pyTruthy(entry["uuid"]) ? entry["uuid"] : "";
    yield [pyStr(identifier), message["model"], usage];
  }
}

/** Rozmiar pliku w bajtach; 0, gdy go nie ma. */
function transcriptSize(path: string): number {
  try {
    return statSync(path).size;
  } catch (failure) {
    if (isOsError(failure)) return 0;
    throw failure;
  }
}

/** Dodaje liczbę do pola słownika, zachowując zapis zmiennoprzecinkowy. */
function addFloat(target: PyDict, key: string, delta: number): void {
  setKey(target, key, pyFloat(pyNumber(target[key]) + delta));
}

/** Dodaje liczbę całkowitą do pola słownika. */
function addInt(target: PyDict, key: string, delta: number): void {
  setKey(target, key, pyNumber(target[key]) + delta);
}

/** Bajty transkryptu od przesunięcia; null przy błędzie systemu plików. */
function readFrom(path: string, offset: number): { bytes: Buffer; offset: number } | null {
  let descriptor: number;
  try {
    descriptor = openSync(path, "r");
  } catch (failure) {
    if (isOsError(failure)) return null;
    throw failure;
  }
  try {
    const size = fstatSync(descriptor).size;
    const start = size < offset ? 0 : offset;
    const bytes = Buffer.alloc(size - start);
    let filled = 0;
    while (filled < bytes.length) {
      const read = readSync(descriptor, bytes, filled, bytes.length - filled, start + filled);
      if (read === 0) break;
      filled += read;
    }
    return { bytes: bytes.subarray(0, filled), offset: start };
  } catch (failure) {
    if (isOsError(failure)) return null;
    throw failure;
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Dolicza do `cost` odpowiedzi dopisane od ostatniego odczytu; zwraca przyrost {usd, tokens,
 * turns}.
 */
function incrementCost(deps: CostDeps, transcript: string, cost: PyDict, rates?: PyDict): PyDict {
  const increase: PyDict = { usd: new PythonFloat(0), tokens: 0, turns: 0 };
  if (!transcript) return increase;
  const table = rates && pyTruthy(rates) ? rates : loadRates(deps);
  const stored = own(cost["offsets"] as PyDict, transcript);
  const loaded = readFrom(transcript, intOrZero(stored));
  if (loaded === null) return increase;
  const end = loaded.bytes.lastIndexOf(0x0a);
  if (end < 0) return increase;
  const complete = loaded.bytes.subarray(0, end + 1);
  const ids = cost["ids"] as PyDict;
  for (const [identifier, model, usage] of answers(decodeReplace(complete))) {
    const label = modelLabel(model);
    if (!label) continue;
    const output = intOrZero(usage["output_tokens"]);
    const usd = costUsage(deps, label, usage, table);
    const tokens = tokensUsage(usage);
    const known = identifier ? own(ids, identifier) : undefined;
    let usdDelta = usd;
    let tokensDelta = tokens;
    let turns = 1;
    if (known !== undefined) {
      const previous = known as PyDict;
      if (output <= pyNumber(previous["out"])) continue;
      usdDelta = usd - pyNumber(previous["usd"]);
      tokensDelta = tokens - pyNumber(previous["tokens"]);
      turns = 0;
    }
    if (identifier) {
      delete ids[identifier];
      setKey(ids, identifier, { out: output, usd: pyFloat(usd), tokens });
    }
    addFloat(cost, "usd", usdDelta);
    addInt(cost, "tokens", tokensDelta);
    addInt(cost, "turns", turns);
    addFloat(increase, "usd", usdDelta);
    addInt(increase, "tokens", tokensDelta);
    addInt(increase, "turns", turns);
    const byModel = cost["by_model"] as PyDict;
    if (!Object.hasOwn(byModel, label)) setKey(byModel, label, { usd: new PythonFloat(0), turns: 0, tokens: 0 });
    const row = byModel[label] as PyDict;
    addFloat(row, "usd", usdDelta);
    addInt(row, "tokens", tokensDelta);
    addInt(row, "turns", turns);
  }
  while (Object.keys(ids).length > LIMIT_IDENTIFIERS) delete ids[Object.keys(ids)[0] as string];
  setKey(cost["offsets"] as PyDict, transcript, loaded.offset + complete.length);
  return increase;
}

export { COST, LIMIT_IDENTIFIERS, DEFAULT_RATES, LABELS, PythonValueError, loadRates, modelLabel, costUsage, tokensUsage };
export { answers, transcriptSize, incrementCost };
export type { CostDeps };
