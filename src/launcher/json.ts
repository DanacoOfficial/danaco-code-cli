// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: launcher/json (kanoniczna postać JSON, ścisły odczyt i walidacja schematu).
// Odpowiedzialność: moduł wyznacza kanoniczną postać tekstową i sumy kontrolne sekcji pliku
//   uruchomienia, odczytuje dokumenty JSON z odrzuceniem powtórzonych kluczy oraz waliduje wartości
//   wobec obsługiwanego podzbioru standardu JSON Schema. Zachowanie tych procedur odpowiada ściśle
//   generatorowi profili, który oblicza sumy kontrolne tą samą metodą.
// Zależności: moduł korzysta z funkcji skrótu biblioteki standardowej.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHash } from "node:crypto";

/** Rekurencyjny typ wartości dokumentu JSON. */
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Błąd zgłaszany, gdy plik uruchomienia jest niepoprawny albo nie spełnia wymagań schematu. */
class LaunchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LaunchError";
  }
}

/**
 * Rozstrzyga, czy wartość jest słownikiem JSON, czyli obiektem niepustym niebedącym listą.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Wartość logiczna wskazująca, czy wartość jest słownikiem właściwości.
 */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Odpowiednik `json.dumps(..., sort_keys=True, separators=(",", ":"), ensure_ascii=False)`.
function canonicalText(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalText).join(",")}]`;
  if (isObject(value)) {
    const keys = Object.keys(value).sort();
    const pairs = keys.map((key) => `${JSON.stringify(key)}:${canonicalText(value[key])}`);
    return `{${pairs.join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * Wyznacza kanoniczną postać bajtową wartości JSON w kodowaniu UTF-8.
 *
 * @param value Wartość poddawana kanonizacji.
 * @returns Bufor bajtów zawierający kanoniczną postać tekstową wartości.
 */
function canonical(value: unknown): Buffer {
  return Buffer.from(canonicalText(value), "utf8");
}

/**
 * Oblicza sumę kontrolną SHA-256 podanych danych i zwraca ją w postaci szesnastkowej.
 *
 * @param data Dane bajtowe poddawane obliczeniu sumy kontrolnej.
 * @returns Suma kontrolna SHA-256 zapisana szesnastkowo.
 */
function digest(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * Oblicza sumę kontrolną sekcji pliku uruchomienia z jej kanonicznej postaci bajtowej.
 *
 * @param value Wartość sekcji pliku uruchomienia.
 * @returns Suma kontrolna sekcji zapisana szesnastkowo.
 */
function sectionDigest(value: unknown): string {
  return digest(canonical(value));
}

/**
 * Formatuje wartość do postaci cytowanej zgodnej z reprezentacją generatora profili, aby treść
 * komunikatu błędu pozostała rozpoznawalna po obu stronach.
 *
 * @param value Wartość poddawana formatowaniu.
 * @returns Tekstowa reprezentacja wartości w ustalonej postaci cytowanej.
 */
function pyRepr(value: unknown): string {
  if (typeof value === "string") return `'${value}'`;
  if (value === true) return "True";
  if (value === false) return "False";
  if (value === null || value === undefined) return "None";
  return JSON.stringify(value);
}

/**
 * Porównuje dwie wartości JSON z regułą zgodną z generatorem profili, w której wartości logiczne są
 * traktowane jak odpowiadające im liczby podczas porównań słów kluczowych `const` i `enum`.
 *
 * @param left Pierwsza porównywana wartość.
 * @param right Druga porównywana wartość.
 * @returns Wartość logiczna wskazująca, czy wartości są równe według przyjętej reguły.
 */
function pyEqual(left: unknown, right: unknown): boolean {
  const scalar = (value: unknown): unknown => (typeof value === "boolean" ? Number(value) : value);
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => pyEqual(item, right[index]));
  }
  if (isObject(left) && isObject(right)) {
    const keys = Object.keys(left);
    return (
      keys.length === Object.keys(right).length &&
      keys.every((key) => key in right && pyEqual(left[key], right[key]))
    );
  }
  return scalar(left) === scalar(right);
}

// Ta sekcja zawiera odczyt JSON z odrzuceniem powtórzonych kluczy.
class StrictParser {
  private index = 0;

  constructor(private readonly text: string) {}

  parse(): Json {
    this.space();
    const value = this.value();
    this.space();
    if (this.index < this.text.length) this.fail("Extra data");
    return value;
  }

  private fail(reason: string): never {
    throw new Error(`${reason}: char ${this.index}`);
  }

  private space(): void {
    while (/[ \t\n\r]/.test(this.text[this.index] ?? "")) this.index++;
  }

  private value(): Json {
    const char = this.text[this.index];
    if (char === "{") return this.object();
    if (char === "[") return this.array();
    if (char === '"') return this.string();
    for (const [word, value] of [
      ["true", true],
      ["false", false],
      ["null", null],
    ] as const) {
      if (this.text.startsWith(word, this.index)) {
        this.index += word.length;
        return value;
      }
    }
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(this.text.slice(this.index));
    if (!match) this.fail("Expecting value");
    this.index += match[0].length;
    return Number(match[0]);
  }

  private object(): Json {
    this.index++;
    const result: Record<string, Json> = {};
    this.space();
    if (this.text[this.index] === "}") {
      this.index++;
      return result;
    }
    for (;;) {
      this.space();
      if (this.text[this.index] !== '"')
        this.fail("Expecting property name enclosed in double quotes");
      const key = this.string();
      this.space();
      if (this.text[this.index] !== ":") this.fail("Expecting ':' delimiter");
      this.index++;
      this.space();
      const item = this.value();
      if (Object.hasOwn(result, key)) throw new Error(`key ${pyRepr(key)} occurs more than once`);
      Object.defineProperty(result, key, {
        value: item,
        enumerable: true,
        writable: true,
        configurable: true,
      });
      this.space();
      const next = this.text[this.index++];
      if (next === "}") return result;
      if (next !== ",") this.fail("Expecting ',' delimiter");
    }
  }

  private array(): Json {
    this.index++;
    const result: Json[] = [];
    this.space();
    if (this.text[this.index] === "]") {
      this.index++;
      return result;
    }
    for (;;) {
      this.space();
      result.push(this.value());
      this.space();
      const next = this.text[this.index++];
      if (next === "]") return result;
      if (next !== ",") this.fail("Expecting ',' delimiter");
    }
  }

  private string(): string {
    const match = /^"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/.exec(
      this.text.slice(this.index),
    );
    if (!match) this.fail("Unterminated string starting at");
    this.index += match[0].length;
    return JSON.parse(match[0]) as string;
  }
}

/**
 * Odczytuje dokument JSON w trybie ścisłym, odrzucając powtórzone klucze obiektów.
 *
 * @param text Tekst albo dane bajtowe dokumentu JSON.
 * @param label Etykieta źródła dokumentu używana w komunikacie błędu.
 * @returns Wartość odczytanego dokumentu JSON.
 * @throws LaunchError, gdy dokument nie jest poprawnym dokumentem JSON lub zawiera powtórzony klucz.
 */
function parseJson(text: string | Uint8Array, label: string): Json {
  const source = typeof text === "string" ? text : Buffer.from(text).toString("utf8");
  try {
    return new StrictParser(source).parse();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new LaunchError(`${label}: the content is not a valid JSON document: ${reason}.`);
  }
}

// Ta sekcja zawiera obsługę podzbioru JSON Schema w wersji draft 2020-12.
/** Węzeł schematu w obsługiwanym podzbiorze standardu JSON Schema. */
type Schema = Record<string, unknown>;

function resolveRef(ref: string, root: Schema): Schema {
  if (!ref.startsWith("#/")) {
    throw new Error(
      `The reference ${ref} is not supported. The schema ` +
        `may contain only local references starting with #/.`,
    );
  }
  let node: unknown = root;
  for (const part of ref.slice(2).split("/")) node = (node as Record<string, unknown>)[part];
  return node as Schema;
}

function typeOk(value: unknown, kind: string): boolean {
  switch (kind) {
    case "object":
      return isObject(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "boolean":
      return typeof value === "boolean";
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "number":
      return typeof value === "number";
    case "null":
      return value === null;
    default:
      throw new Error(`unknown type ${kind}`);
  }
}

function scalarErrors(value: unknown, schema: Schema, where: string): string[] {
  const errors: string[] = [];
  if (typeof value === "string") {
    const min = (schema.minLength as number | undefined) ?? 0;
    if (value.length < min) errors.push(`${where}: the text is shorter than ${min} characters`);
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${where}: the value ${pyRepr(value)} does not match the pattern`);
    }
  }
  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) {
      errors.push(`${where}: the value is less than ${schema.minimum}`);
    }
    if (typeof schema.maximum === "number" && value > schema.maximum) {
      errors.push(`${where}: the value is greater than ${schema.maximum}`);
    }
  }
  return errors;
}

function arrayErrors(
  value: unknown[],
  schema: Schema,
  root: Schema,
  path: string,
  where: string,
): string[] {
  const errors: string[] = [];
  const minItems = (schema.minItems as number | undefined) ?? 0;
  if (value.length < minItems) errors.push(`${where}: the list has fewer than ${minItems} items`);
  if (typeof schema.maxItems === "number" && value.length > schema.maxItems) {
    errors.push(`${where}: the list has more than ${schema.maxItems} items`);
  }
  if (schema.uniqueItems && new Set(value.map(canonicalText)).size !== value.length) {
    errors.push(`${where}: the list contains repeated items`);
  }
  if (isObject(schema.items)) {
    value.forEach((item, index) =>
      errors.push(...schemaErrors(item, schema.items as Schema, root, `${path}[${index}]`)),
    );
  }
  return errors;
}

function objectErrors(
  value: Record<string, unknown>,
  schema: Schema,
  root: Schema,
  path: string,
  where: string,
): string[] {
  const errors: string[] = [];
  for (const key of (schema.required as string[] | undefined) ?? []) {
    if (!(key in value)) errors.push(`${where}: the required field ${key} is missing`);
  }
  const properties = (schema.properties as Record<string, Schema> | undefined) ?? {};
  const extra = schema.additionalProperties ?? true;
  for (const [key, item] of Object.entries(value)) {
    const child = path ? `${path}.${key}` : key;
    const names = schema.propertyNames as Schema | undefined;
    if (names && schemaErrors(key, names, root, child).length > 0) {
      errors.push(`${child}: the field name does not match the schema`);
    }
    if (key in properties)
      errors.push(...schemaErrors(item, properties[key] as Schema, root, child));
    else if (extra === false) errors.push(`${child}: the field does not occur in the schema`);
    else if (isObject(extra)) errors.push(...schemaErrors(item, extra, root, child));
  }
  return errors;
}

/**
 * Pusta lista oznacza zgodność; obsługiwane są tylko słowa kluczowe używane w schemacie launchera.
 */
function schemaErrors(value: unknown, schema: Schema, root: Schema = schema, path = ""): string[] {
  const where = path || "document root";
  if (typeof schema.$ref === "string")
    return schemaErrors(value, resolveRef(schema.$ref, root), root, path);
  if (Array.isArray(schema.oneOf)) {
    const matching = (schema.oneOf as Schema[]).filter(
      (variant) => schemaErrors(value, variant, root, path).length === 0,
    );
    return matching.length === 1
      ? []
      : [`${where}: the value must match exactly one variant of the schema`];
  }
  if ("const" in schema && !pyEqual(value, schema.const)) {
    return [`${where}: expected the value ${JSON.stringify(schema.const)}`];
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((item) => pyEqual(value, item))) {
    return [
      `${where}: the value ${pyRepr(value)} is not in the set ${JSON.stringify(schema.enum)}`,
    ];
  }
  if (schema.type !== undefined) {
    const kinds = typeof schema.type === "string" ? [schema.type] : (schema.type as string[]);
    if (!kinds.some((kind) => typeOk(value, kind)))
      return [`${where}: expected the type ${kinds.join("/")}`];
  }
  const errors = scalarErrors(value, schema, where);
  if (Array.isArray(value)) errors.push(...arrayErrors(value, schema, root, path, where));
  if (isObject(value)) errors.push(...objectErrors(value, schema, root, path, where));
  return errors;
}

export {
  LaunchError,
  isObject,
  canonical,
  canonicalText,
  digest,
  sectionDigest,
  pyRepr,
  pyEqual,
  parseJson,
  schemaErrors,
};
export type { Json, Schema };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
