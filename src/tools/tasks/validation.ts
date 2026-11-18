// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł walidacji pól zadania. Odpowiada za sprawdzanie tekstów, wyborów, tagów, list
// identyfikatorów, metadanych, terminu, szacunku i postępu oraz normalizację wsadu tworzenia
// i zmiany; każde naruszenie to ToolError z kodem invalid_argument.

import { ToolError } from "../tool.ts";
import { PRIORITIES, STATUSES } from "./graph.ts";
import type { TasksSettings } from "./settings.ts";

// --- Klucze pól tworzenia i zmiany ---
/** Nazwa pola wykonawcy; termin wymuszony zgodnością z narzędziami wbudowanymi pierwowzoru. */
const ASSIGNEE = "owner";

/** Pola dozwolone w zadaniu tworzonym (pojedynczo i we wsadzie). */
const CREATE_KEYS: readonly string[] = ["ref", "subject", "description", "activeForm", "status", "priority", "tags", "blockedBy", "blocks", ASSIGNEE, "metadata", "done_when", "due", "estimate_min", "parent_id", "progress"];

/** Pola dozwolone w zmianie zadania. */
const UPDATE_KEYS: readonly string[] = ["subject", "description", "activeForm", "status", "priority", "tags", "add_tags", "remove_tags", "addBlockedBy", "removeBlockedBy", "addBlocks", "removeBlocks", ASSIGNEE, "metadata", "done_when", "due", "estimate_min", "parent_id", "done_summary", "comment", "progress"];

/** Pola zmieniane wyłącznie dla jednego zadania. */
const SINGLE_ONLY: readonly string[] = ["subject", "description"];

/** Pola będące listami identyfikatorów zadań. */
const ID_LIST_KEYS: readonly string[] = ["blockedBy", "blocks", "addBlockedBy", "removeBlockedBy", "addBlocks", "removeBlocks"];

/** Wzorzec terminu `RRRR-MM-DD[T GG:MM[:SS]][Z]`. */
const DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?Z?)?$/;

// --- Wzorce zależne od ustawień ---
/** Wzorzec tagu: litery, cyfry i znaki `. : / # + @ -` do `TAG_MAX` znaków. */
function tagPattern(settings: TasksSettings): RegExp {
  return new RegExp("^[\\w.:/#+@-]{1," + settings.TAG_MAX + "}$");
}

/** Wzorzec numeru zadania: od 1 do `ID_DIGITS_MAX` cyfr. */
function idPattern(settings: TasksSettings): RegExp {
  return new RegExp("^\\d{1," + settings.ID_DIGITS_MAX + "}$");
}

/** Wzorzec `ref`: litera, potem litery, cyfry, `_ . -`, łącznie do `REF_MAX` znaków. */
function refPattern(settings: TasksSettings): RegExp {
  return new RegExp("^[A-Za-z][A-Za-z0-9_.-]{0," + (settings.REF_MAX - 1) + "}$");
}

// --- Walidatory pojedynczych wartości ---
/** Błąd walidacji argumentu z kodem `invalid_argument`. */
function invalid(message: string, hint = ""): ToolError {
  return new ToolError("invalid_argument", message, hint);
}

/** Sprawdza, czy wartość jest liczbą całkowitą (bez wartości logicznych). */
function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

/**
 * Tekst po przycięciu: `null`/`undefined` daje pusty napis (albo błąd, gdy wymagany), wartość
 * niebędąca napisem, pusty wymagany i tekst dłuższy niż `high` są błędem.
 */
function cleanText(value: unknown, name: string, high: number, required = false): string {
  if (value === null || value === undefined) {
    if (required) throw invalid("Field " + name + " is required.");
    return "";
  }
  if (typeof value !== "string") throw invalid("Field " + name + " must be a string.");
  const text = value.trim();
  if (required && !text) throw invalid("Field " + name + " must not be empty.");
  if (text.length > high) throw invalid("Field " + name + " may have at most " + high + " characters; " + text.length + " given.");
  return text;
}

/** Wartość z listy dozwolonych (plus `extra`); inna jest błędem z wykazem dopuszczonych. */
function cleanChoice(value: unknown, name: string, allowed: readonly string[], extra: readonly string[] = []): string {
  if (typeof value !== "string" || (!allowed.includes(value) && !extra.includes(value)))
    throw invalid("Field " + name + " accepts only: " + [...allowed, ...extra].join(", ") + "; " + JSON.stringify(value) + " given.");
  return value;
}

/** Wykonawca: napis albo liczba całkowita (numer agenta) zapisywana jako napis. */
function cleanAssignee(value: unknown, settings: TasksSettings): string {
  if (typeof value === "boolean" || !(typeof value === "string" || isInteger(value)))
    throw invalid("Field " + ASSIGNEE + " must be a string or an agent number.");
  return cleanText(String(value), ASSIGNEE, settings.ASSIGNEE_MAX);
}

/** Lista tagów: napisy pasujące do wzorca, bez duplikatów, najwyżej `TAGS_MAX`. */
function cleanTags(value: unknown, name: string, settings: TasksSettings): string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) throw invalid("Field " + name + " must be a list of strings.");
  const pattern = tagPattern(settings);
  const tags: string[] = [];
  for (const item of value as string[]) {
    const tag = item.trim();
    if (!pattern.test(tag)) throw invalid("Tag " + JSON.stringify(tag) + " is invalid: letters, digits and . : / # + @ - are allowed (up to " + settings.TAG_MAX + " characters).");
    if (!tags.includes(tag)) tags.push(tag);
  }
  if (tags.length > settings.TAGS_MAX) throw invalid("A task may have at most " + settings.TAGS_MAX + " tags.");
  return tags;
}

/**
 * Jeden identyfikator jako tekst: napis albo liczba całkowita bez wiodącego `#`; inne dają pusty
 * napis.
 */
function identifierText(item: unknown): string {
  if (typeof item === "boolean") return "";
  if (typeof item === "string") return item.trim().replace(/^#+/, "");
  if (isInteger(item)) return String(item);
  return "";
}

/**
 * Lista identyfikatorów zadań: numery (także z `#` i jako liczby) i przy `allowRefs` nazwy `ref`
 * z wsadu; duplikaty pomijane; niepoprawny element jest błędem.
 */
function cleanIdList(value: unknown, name: string, settings: TasksSettings, allowRefs = false): string[] {
  if (!Array.isArray(value)) throw invalid("Field " + name + " must be a list of task identifiers.");
  const ids = idPattern(settings);
  const refs = refPattern(settings);
  const result: string[] = [];
  for (const item of value) {
    const text = identifierText(item);
    if (!(ids.test(text) || (allowRefs && refs.test(text))))
      throw invalid("Identifier " + JSON.stringify(item) + " in field " + name + " is invalid; a task number" + (allowRefs ? " or a ref from this batch" : "") + " is expected.");
    if (!result.includes(text)) result.push(text);
  }
  return result;
}

/** Metadane: obiekt o serializacji nie dłuższej niż `METADATA_MAX_CHARS`. */
function cleanMetadata(value: unknown, settings: TasksSettings): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid("Field metadata must be an object.");
  if (JSON.stringify(value).length > settings.METADATA_MAX_CHARS) throw invalid("Field metadata may have at most " + settings.METADATA_MAX_CHARS + " characters after serialization.");
  return value as Record<string, unknown>;
}

/** Termin: pusty albo zgodny ze wzorcem daty. */
function cleanDue(value: unknown, settings: TasksSettings): string {
  const text = cleanText(value, "due", settings.DUE_MAX);
  if (text && !DATE_RE.test(text)) throw invalid("Field due must have the form YYYY-MM-DD or YYYY-MM-DDTHH:MM[:SS][Z].");
  return text;
}

/** Szacunek minut: liczba całkowita od 0 do `ESTIMATE_MAX`. */
function cleanEstimate(value: unknown, settings: TasksSettings): number {
  if (!isInteger(value) || value < 0 || value > settings.ESTIMATE_MAX) throw invalid("Field estimate_min must be an integer number of minutes from 0 to " + settings.ESTIMATE_MAX + ".");
  return value;
}

/**
 * Postęp w procentach: liczba całkowita 0–`PROGRESS_MAX`; napis z samymi cyframi jest przyjmowany.
 */
function cleanProgress(value: unknown, settings: TasksSettings): number {
  const parsed = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  if (!isInteger(parsed) || parsed < 0 || parsed > settings.PROGRESS_MAX) throw invalid("Field progress must be an integer from 0 to " + settings.PROGRESS_MAX + ".");
  return parsed;
}

/** Zadanie nadrzędne: numer zadania albo `ref`; pusty dozwolony. */
function cleanParent(value: unknown, settings: TasksSettings): string {
  const text = identifierText(value);
  if (text && !(idPattern(settings).test(text) || refPattern(settings).test(text))) throw invalid("Field parent_id must be a task number.");
  return text;
}

/** Nazwa `ref`: tekst zaczynający się literą, zgodny ze wzorcem. */
function cleanRef(value: unknown, key: string, settings: TasksSettings): string {
  const text = cleanText(value, key, settings.SHORT_MAX);
  if (text && !refPattern(settings).test(text)) throw invalid("Field ref must start with a letter (letters, digits, _ . -, up to " + settings.REF_MAX + " characters).");
  return text;
}

// --- Normalizacja jednego pola i całego zadania ---
/** Waliduje pojedyncze pole zadania zależnie od klucza i trybu (tworzenie albo zmiana). */
function normalizeField(key: string, value: unknown, creating: boolean, settings: TasksSettings): unknown {
  switch (key) {
    case "status":
      return cleanChoice(value, key, STATUSES, creating ? [] : ["deleted"]);
    case "subject":
      return cleanText(value, key, settings.SUBJECT_MAX, true);
    case "description":
      return cleanText(value, key, settings.DESCRIPTION_MAX);
    case "activeForm":
    case "done_when":
    case "comment":
      return cleanText(value, key, settings.SHORT_MAX);
    case "done_summary":
      return cleanText(value, key, settings.DONE_SUMMARY_MAX);
    case "ref":
      return cleanRef(value, key, settings);
    case "priority":
      return cleanChoice(value, key, PRIORITIES);
    case ASSIGNEE:
      return cleanAssignee(value, settings);
    case "tags":
    case "add_tags":
    case "remove_tags":
      return cleanTags(value, key, settings);
    case "metadata":
      return cleanMetadata(value, settings);
    case "due":
      return cleanDue(value, settings);
    case "estimate_min":
      return cleanEstimate(value, settings);
    case "progress":
      return cleanProgress(value, settings);
    default:
      return ID_LIST_KEYS.includes(key) ? cleanIdList(value, key, settings, creating) : cleanParent(value, settings);
  }
}

/**
 * Pola zadania po walidacji. Nieznane klucze są błędem z wykazem dozwolonych; pola `null` są
 * pomijane; przy tworzeniu `subject` jest wymagany.
 */
function normalize(spec: unknown, keys: readonly string[], creating: boolean, settings: TasksSettings): Record<string, unknown> {
  if (typeof spec !== "object" || spec === null || Array.isArray(spec)) throw invalid("A task must be an object.");
  const entries = Object.entries(spec as Record<string, unknown>);
  const unknown = entries.map(([key]) => key).filter((key) => !keys.includes(key)).sort();
  if (unknown.length > 0) throw invalid("Fields " + unknown.join(", ") + " do not belong to a task. Allowed: " + keys.join(", ") + ".");
  const out: Record<string, unknown> = {};
  for (const [key, value] of entries) {
    if (value === null || value === undefined) continue;
    out[key] = normalizeField(key, value, creating, settings);
  }
  if (creating && !out["subject"]) throw invalid("Field subject is required.");
  return out;
}

export { ASSIGNEE, CREATE_KEYS, UPDATE_KEYS, SINGLE_ONLY, ID_LIST_KEYS, DATE_RE, tagPattern, idPattern, refPattern, cleanText, cleanChoice, cleanAssignee, cleanTags, cleanIdList, cleanMetadata, cleanDue, cleanEstimate, cleanProgress, cleanParent, normalize };
