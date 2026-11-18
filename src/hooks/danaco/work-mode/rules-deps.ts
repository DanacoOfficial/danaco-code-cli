// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { isDict, pyStr, pyTruthy } from "../gate/python.ts";
import type { MessageValues } from "../python-format.ts";
import { routeNotice } from "./notice.ts";
import type { NoticeDeps } from "./notice.ts";
import { PythonFloat, pyNumber } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import type { ParseDeps } from "./rules-parse.ts";
import { parseFloatText } from "./rules-text.ts";

/** Zależności reguł: komunikaty, środowisko, katalog kodu i nazwa serwera. */
interface RulesDeps extends ParseDeps {
  readonly notice: NoticeDeps;
  readonly codeDirectory: string;
  readonly hostname: string;
}

/** Błąd konwersji jak ValueError z `float()`. */
class FloatConversionError extends Error {
  override name = "ValueError";
}

/** Jak `hook_messages.text`. */
function msg(deps: RulesDeps, key: string, values: MessageValues = {}): string {
  return deps.notice.messages.text(key, values);
}

/** Jak `notice.route`. */
function route(deps: RulesDeps, key: string, values: MessageValues = {}): string {
  return routeNotice(deps.notice, key, values);
}

function field(input: PyDict | null | undefined, key: string): PyValue | undefined {
  return input !== null && input !== undefined && Object.hasOwn(input, key) ? input[key] : undefined;
}

function textOf(input: PyDict | null | undefined, key: string): string {
  const value = field(input, key);
  return pyTruthy(value) ? pyStr(value) : "";
}

function stringField(input: PyDict | null | undefined, key: string): string | null {
  const value = field(input, key);
  return typeof value === "string" ? value : null;
}

function dictOrEmpty(value: PyValue | undefined | null): PyDict {
  return value !== undefined && value !== null && isDict(value) ? (value as PyDict) : {};
}

/** Jak `float(wartosc)` dla wartości JSON. */
function floatOf(value: PyValue | undefined): number {
  if (typeof value === "string") {
    const parsed = parseFloatText(value);
    if (parsed === null) throw new FloatConversionError(`could not convert string to float: '${value}'`);
    return parsed;
  }
  if (typeof value === "number" || typeof value === "boolean" || value instanceof PythonFloat) return pyNumber(value);
  throw new FloatConversionError("float() argument must be a string or a real number");
}

function innerOfParentheses(text: string): string {
  const index = text.indexOf("(");
  const rest = index < 0 ? text : text.slice(index + 1);
  return rest.split(")")[0] as string;
}

export { FloatConversionError, msg, route, field, textOf, stringField, dictOrEmpty, floatOf, innerOfParentheses };
export type { RulesDeps };
