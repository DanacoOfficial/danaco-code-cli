// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { pyTypeName } from "../gate/python.ts";
import { PythonTypeError, PythonValueError } from "../guards/python-os.ts";
import { isPyDict, setKey } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";

/** Zawartość iterowana jak w Pythonie: znaki napisu, elementy listy albo klucze słownika. */
function elementsOf(value: PyValue): PyValue[] | null {
  if (typeof value === "string") return Array.from(value);
  if (Array.isArray(value)) return value;
  if (isPyDict(value)) return Object.keys(value);
  return null;
}

/**
 * Odpowiednik `target.update(source)`: słownik dopisuje klucze, a lista lub napis musi składać się z par.
 * Wyjątki mają treść Pythona, bo trafiają do komunikatów o błędach konfiguracji.
 */
function dictUpdate(target: PyDict, source: PyValue): void {
  if (isPyDict(source)) {
    for (const [key, value] of Object.entries(source)) setKey(target, key, value);
    return;
  }
  const items = elementsOf(source);
  if (items === null) throw new PythonTypeError(`'${pyTypeName(source)}' object is not iterable`);
  items.forEach((item, index) => {
    const pair = elementsOf(item);
    if (pair === null) throw new PythonTypeError(`cannot convert dictionary update sequence element #${String(index)} to a sequence`);
    if (pair.length !== 2) throw new PythonValueError(`dictionary update sequence element #${String(index)} has length ${String(pair.length)}; 2 is required`);
    if (typeof pair[0] !== "string") throw new PythonTypeError(`unhashable or unsupported key type '${pyTypeName(pair[0])}'`);
    setKey(target, pair[0], pair[1] as PyValue);
  });
}

export { elementsOf, dictUpdate };
