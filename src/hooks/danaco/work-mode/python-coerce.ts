// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rzutowanie wartości z JSON na liczby jak `float()` i `int()` Pythona, z tym samym rodzajem
// wyjątku.

import { PyTypeError, PyValueError, pyRepr, pyTypeName } from "../gate/python.ts";
import { PythonOverflowError } from "./python-number.ts";
import { pythonFloatOrNull, pythonIntOrNull } from "./python-digits.ts";
import { PythonFloat } from "./python-value.ts";

function floatOf(value: unknown): number {
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof PythonFloat) return value.value;
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const parsed = pythonFloatOrNull(value);
    if (parsed === null) throw new PyValueError(`could not convert string to float: ${pyRepr(value)}`);
    return parsed;
  }
  throw new PyTypeError(`float() argument must be a string or a real number, not '${pyTypeName(value)}'`);
}

function intOf(value: unknown): number {
  if (typeof value === "boolean") return value ? 1 : 0;
  const number = value instanceof PythonFloat ? value.value : typeof value === "number" ? value : null;
  if (number !== null) {
    if (Number.isNaN(number)) throw new PyValueError("cannot convert float NaN to integer");
    if (!Number.isFinite(number)) throw new PythonOverflowError("cannot convert float infinity to integer");
    return Math.trunc(number);
  }
  if (typeof value === "string") {
    const parsed = pythonIntOrNull(value);
    if (parsed === null) throw new PyValueError(`invalid literal for int() with base 10: ${pyRepr(value)}`);
    return Number(parsed);
  }
  throw new PyTypeError(`int() argument must be a string, a bytes-like object or a real number, not '${pyTypeName(value)}'`);
}

export { floatOf, intOf };
