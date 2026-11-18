// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł komunikatów hooków Danaco (standard DANACO NOTICE). Odpowiada za złożenie komunikatu
// z wpisu treści: znacznik grupy i nazwa modelu, wersja angielska, a w następnym wierszu polska,
// oraz za baner dla Danaco Official i wyniki hooka. Port modułu `hook_messages.py` serwera.

import { pythonRightStrip, pythonStrip, render } from "./python-format.ts";
import type { MessageValues } from "./python-format.ts";

// --- Stałe standardu ---
/** Znak rozdzielający wersję angielską i polską we wpisie typu fragment. */
const SEPARATOR = "\x1e";

/** Nazwa modelu wstawiana po znaczniku grupy. */
const MODEL_NAME = "Danaco Agent 5.0";

/** Grupy komunikatów; tylko one dostają znacznik `[DANACO_<GRUPA>_NOTICE]`. */
const GROUPS = ["MODE", "ACCESS", "GUARD", "SUPERVISION", "SESSION", "TRACKER", "GATE", "RESOURCES"] as const;

/** Pola wyniku hooka, w których szuka się tekstów modelu przy dołączaniu banerów. */
const RESULT_FIELDS = ["reason", "additionalContext", "permissionDecisionReason", "systemMessage"] as const;

/** Pola zagnieżdżonego wyniku hooka przeszukiwane przy dołączaniu banerów. */
const NESTED_FIELDS = ["additionalContext", "permissionDecisionReason", "reason"] as const;

/** Języki wersji komunikatu w kolejności składania. */
const LANGUAGES = ["en", "pl"] as const;

// --- Typy wpisu i wyniku hooka ---
/** Grupa komunikatu ze standardu. */
type NoticeGroup = (typeof GROUPS)[number];

/** Wpis treści komunikatu: pola `group`, `model_*`, `official_*`, `variants_*` i znaczniki. */
type MessageEntry = Record<string, unknown>;

/** Zagnieżdżona część wyniku hooka właściwa dla zdarzenia. */
interface HookSpecificOutput {
  hookEventName?: string;
  permissionDecision?: string;
  permissionDecisionReason?: string;
  additionalContext?: string;
  reason?: string;
  [key: string]: unknown;
}

/** Wynik hooka w postaci zwracanej klientowi: teksty dla modelu i baner w `systemMessage`. */
interface HookOutput {
  reason?: string;
  additionalContext?: string;
  permissionDecisionReason?: string;
  systemMessage?: string;
  hookSpecificOutput?: HookSpecificOutput;
  [key: string]: unknown;
}

// --- Funkcje pomocnicze składania ---
/** Czy wartość jest zwykłym obiektem (nie tablicą i nie wartością pustą). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Czy wartość jest jedną z grup standardu. */
function isGroup(value: unknown): value is NoticeGroup {
  return typeof value === "string" && (GROUPS as readonly string[]).includes(value);
}

/** Zwraca znacznik grupy w postaci `[DANACO_<GRUPA>_NOTICE]`. */
function tag(group: string): string {
  return "[DANACO_" + group + "_NOTICE]";
}

/**
 * Zwraca wartości dla wersji o podanym numerze: fragment z separatorem zawęża do swojej wersji
 * (albo ostatniej), a zmienna z końcówką języka nadpisuje zmienną bazową.
 */
function localize(values: MessageValues, index: number): MessageValues {
  const language = LANGUAGES[index] ?? "en";
  const result: MessageValues = {};
  for (const [name, original] of Object.entries(values)) {
    let value = original;
    if (typeof value === "string" && value.includes(SEPARATOR)) {
      const pieces = value.split(SEPARATOR);
      value = pieces[index] ?? pieces[pieces.length - 1] ?? "";
    }
    result[name] = value;
  }
  for (const [name, value] of Object.entries(result)) {
    if (name.endsWith("_" + language)) result[name.slice(0, -3)] = value;
  }
  return result;
}

/** Odczytuje pole tekstowe wpisu; lista daje wiersze, wartość innego typu daje pusty napis. */
function textField(item: MessageEntry, name: string): string {
  const value = item[name];
  if (Array.isArray(value)) return value.map((part) => String(part)).join("\n");
  return typeof value === "string" ? value : "";
}

/** Tekst dla modelu w danym języku; gdy go brak, tekst banera. */
function modelText(item: MessageEntry, language: string): string {
  return textField(item, "model_" + language) || textField(item, "official_" + language);
}

/** Tekst banera w danym języku; gdy go brak, tekst dla modelu. */
function bannerText(item: MessageEntry, language: string): string {
  return textField(item, "official_" + language) || textField(item, "model_" + language);
}

/** Czy wpis ma własny tekst banera. */
function hasBanner(item: MessageEntry): boolean {
  return Boolean(textField(item, "official_en") || textField(item, "official_pl"));
}

/** Zaczyna tekst wielką literą, gdy pierwszy znak jest małą literą. */
function capitalized(text: string): string {
  const first = text.codePointAt(0);
  if (first === undefined) return text;
  const head = String.fromCodePoint(first);
  const lower = head.toLowerCase() === head && head.toUpperCase() !== head;
  return lower ? head.toUpperCase() + text.slice(head.length) : text;
}

/**
 * Składa komunikat: znacznik grupy i nazwa modelu na początku, wersja angielska, a w następnym
 * wierszu wersja polska od wielkiej litery. Pusta wersja jest pomijana, a grupa spoza standardu
 * nie daje znacznika.
 */
function compose(group: unknown, english: string, polish: string): string {
  const pieces = [pythonStrip(english), capitalized(pythonStrip(polish))].filter((body) => body !== "");
  if (pieces.length > 0 && isGroup(group)) pieces[0] = tag(group) + " " + MODEL_NAME + ": " + pieces[0];
  return pieces.join("\n");
}

/** Składa baner dla Danaco Official w tym samym układzie co komunikat. */
function composeBanner(group: unknown, english: string, polish: string): string {
  return compose(group, english, polish);
}

/** Poprzedza gotowy tekst znacznikiem grupy i nazwą modelu. */
function tagged(group: string, text: string): string {
  return tag(group) + " " + MODEL_NAME + ": " + text;
}

/** Wzorzec znacznika dowolnej grupy standardu. */
const MARKER = new RegExp("\\[DANACO_(?:" + GROUPS.join("|") + ")_NOTICE\\]");

/** Czy tekst zawiera znacznik którejkolwiek grupy standardu. */
function hasMarker(text: string): boolean {
  return MARKER.test(text);
}

/** Zamienia pozostałe separatory fragmentów na ` / ` w całym wyniku (obiekt, lista, napis). */
function cleanSeparator(value: unknown): unknown {
  if (typeof value === "string") return value.replaceAll(SEPARATOR, " / ");
  if (Array.isArray(value)) return value.map((item) => cleanSeparator(item));
  if (isRecord(value)) {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) result[key] = cleanSeparator(item);
    return result;
  }
  return value;
}

/** Zbiera teksty z pól wyniku hooka, w których może wystąpić komunikat dla modelu. */
function resultFields(data: Record<string, unknown>): string[] {
  const found: string[] = [];
  for (const name of RESULT_FIELDS) {
    const value = data[name];
    if (typeof value === "string") found.push(value);
  }
  const nested = data["hookSpecificOutput"];
  if (isRecord(nested)) {
    for (const name of NESTED_FIELDS) {
      const value = nested[name];
      if (typeof value === "string") found.push(value);
    }
  }
  return found;
}

// --- Katalog komunikatów ---
/**
 * Katalog komunikatów z wpisami treści i rejestrem par (tekst modelu, baner). Brak klucza daje
 * tekst `[klucz]`. Rejestr par zapełnia `notice`, a zużywa `attachOfficial`.
 */
class HookMessages {
  readonly #entries = new Map<string, MessageEntry>();
  readonly #pairs = new Map<string, string>();

  /** Przyjmuje dane w postaci `{"messages": {klucz: wpis}}`; wpisy niebędące obiektami pomija. */
  constructor(data: unknown) {
    const section = isRecord(data) ? data["messages"] : undefined;
    if (!isRecord(section)) return;
    for (const [key, item] of Object.entries(section)) if (isRecord(item)) this.#entries.set(key, item);
  }

  /** Zwraca wpis klucza albo pusty wpis, gdy klucza nie ma. */
  entry(key: string): MessageEntry {
    return this.#entries.get(key) ?? {};
  }

  /** Czy katalog zawiera klucz. */
  has(key: string): boolean {
    return this.#entries.has(key);
  }

  /** Zwraca posortowane klucze zaczynające się od przedrostka. */
  keys(prefix = ""): string[] {
    return [...this.#entries.keys()].filter((key) => key.startsWith(prefix)).sort();
  }

  /** Czyści rejestr par; odpowiada ponownemu wczytaniu modułu na serwerze. */
  clearPairs(): void {
    this.#pairs.clear();
  }

  /** Zwraca wersje (angielską, polską) klucza osobno, bez znacznika. */
  parts(key: string, values: MessageValues = {}): [string, string] {
    const item = this.#entries.get(key);
    if (item === undefined) return ["[" + key + "]", "[" + key + "]"];
    const english = modelText(item, "en") ? render(modelText(item, "en"), localize(values, 0)) : "";
    const polish = modelText(item, "pl") ? render(modelText(item, "pl"), localize(values, 1)) : "";
    return [english, polish];
  }

  /** Zwraca dopisek do gotowego komunikatu: każda niepusta wersja w osobnym wierszu. */
  appended(key: string, values: MessageValues = {}): string {
    return this.parts(key, values)
      .filter((piece) => piece !== "")
      .map((piece) => "\n" + piece)
      .join("");
  }

  /**
   * Zwraca parę (tekst modelu, baner). Wpis `fragment` daje obie wersje rozdzielone separatorem,
   * wpis `plain` wersję polską albo angielską bez składania, wpis bez grupy standardu obie wersje
   * rozdzielone pustym wierszem; baner bez własnych pól `official_*` równa się tekstowi modelu.
   */
  pair(key: string, values: MessageValues = {}): [string, string] {
    const item = this.#entries.get(key);
    if (item === undefined) return ["[" + key + "]", "[" + key + "]"];
    const [english, polish] = this.parts(key, values);
    if (item["fragment"] === true) {
      const text = english && polish ? english + SEPARATOR + polish : english || polish;
      return [text, text];
    }
    if (item["plain"] === true) {
      const text = polish || english;
      return [text, text];
    }
    const group = item["group"];
    if (!isGroup(group)) {
      const text = [english, polish].filter((piece) => piece !== "").join("\n\n");
      return [text, text];
    }
    const model = compose(group, english, polish);
    if (!hasBanner(item)) return [model, composeBanner(group, english, polish)];
    const bannerEnglish = bannerText(item, "en") ? render(bannerText(item, "en"), localize(values, 0)) : "";
    const bannerPolish = bannerText(item, "pl") ? render(bannerText(item, "pl"), localize(values, 1)) : "";
    return [model, composeBanner(item["official_group"] || group, bannerEnglish, bannerPolish)];
  }

  /** Zapamiętuje parę (tekst modelu, baner), gdy oba teksty są niepuste. */
  remember(model: string, banner: string): void {
    if (model && banner) this.#pairs.set(pythonRightStrip(model), banner);
  }

  /** Zwraca komunikat dla modelu; przy `banner` zapamiętuje baner dla `attachOfficial`. */
  notice(key: string, values: MessageValues = {}, banner = true): string {
    const item = this.#entries.get(key);
    const [model, bannerValue] = this.pair(key, values);
    if (banner && item !== undefined && item["fragment"] !== true && item["plain"] !== true && isGroup(item["group"]))
      this.remember(model, bannerValue);
    return model;
  }

  /** Jak `notice`, lecz baner zapamiętuje tylko przy wpisie z polami `official_*`. */
  text(key: string, values: MessageValues = {}): string {
    const item = this.#entries.get(key);
    return this.notice(key, values, item !== undefined && hasBanner(item));
  }

  /** Zwraca sam baner klucza. */
  official(key: string, values: MessageValues = {}): string {
    return this.pair(key, values)[1];
  }

  /** Zwraca warianty (angielski, polski) kluczy `<przedrostek>.<numer>` w kolejności numerów. */
  variants(prefix: string): [string, string][] {
    const found: [number, string, string][] = [];
    for (const key of this.keys(prefix + ".")) {
      const rest = key.slice(prefix.length + 1);
      if (!/^[0-9]+$/.test(rest)) continue;
      const item = this.entry(key);
      found.push([Number(rest), textField(item, "model_en"), textField(item, "model_pl")]);
    }
    found.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0));
    return found.map(([, english, polish]) => [english, polish]);
  }

  /** Zwraca listy wariantów (angielskie, polskie) zapisane wprost we wpisie. */
  variantLists(key: string): [string[], string[]] {
    const item = this.entry(key);
    const list = (name: string): string[] => {
      const value = item[name];
      return Array.isArray(value) ? value.map((variant) => String(variant)) : [];
    };
    return [list("variants_en"), list("variants_pl")];
  }

  /** Dopisuje do rejestru pary po przekształceniu tekstu; błąd przekształcenia pomija parę. */
  transformPairs(transform: (text: string) => string): void {
    for (const [model, note] of [...this.#pairs]) {
      try {
        this.#pairs.set(transform(model), transform(note));
      } catch {
        continue;
      }
    }
  }

  /** Zwraca banery tych tekstów modelu, które występują w polach wyniku (bez powtórzeń). */
  officialNotes(data: unknown): string[] {
    if (this.#pairs.size === 0 || !isRecord(data)) return [];
    const blob = resultFields(data).join("\n");
    const notes: string[] = [];
    for (const [model, note] of this.#pairs) {
      if (!note || notes.includes(note)) continue;
      if (blob.includes(model) || blob.includes(model.replace(/\.+$/, ""))) notes.push(note);
    }
    return notes;
  }

  /** Dopisuje do `systemMessage` banery tekstów obecnych w wyniku; błąd nie zatrzymuje hooka. */
  attachOfficial(data: HookOutput): HookOutput {
    try {
      const notes = this.officialNotes(data);
      if (notes.length === 0) return data;
      const existing = data.systemMessage;
      const present = typeof existing === "string" ? existing : "";
      const fresh = notes.filter((note) => !present.includes(note));
      if (fresh.length > 0) data.systemMessage = [present, ...fresh].filter((part) => part !== "").join("\n");
    } catch {
      return data;
    }
    return data;
  }

  /** Zwraca wynik odmowy dla zdarzenia: powód dla modelu i baner w `systemMessage`. */
  denyResult(key: string, values: MessageValues = {}, event = "PreToolUse"): HookOutput {
    const [model, banner] = this.pair(key, values);
    const result: HookOutput = {
      hookSpecificOutput: { hookEventName: event, permissionDecision: "deny", permissionDecisionReason: model },
    };
    if (banner) result.systemMessage = banner;
    return result;
  }

  /** Zwraca wynik z kontekstem dla modelu; baner trafia do `systemMessage`, gdy jest włączony. */
  contextResult(key: string, event: string, values: MessageValues = {}, banner = true): HookOutput {
    const [model, bannerValue] = this.pair(key, values);
    const result: HookOutput = { hookSpecificOutput: { hookEventName: event, additionalContext: model } };
    if (banner && bannerValue) result.systemMessage = bannerValue;
    return result;
  }

  /** Zwraca wynik z samym banerem. */
  bannerResult(key: string, values: MessageValues = {}): HookOutput {
    return { systemMessage: this.official(key, values) };
  }
}

export {
  SEPARATOR,
  MODEL_NAME,
  GROUPS,
  RESULT_FIELDS,
  NESTED_FIELDS,
  LANGUAGES,
  HookMessages,
  tag,
  localize,
  capitalized,
  compose,
  composeBanner,
  tagged,
  hasMarker,
  cleanSeparator,
};
export type { NoticeGroup, MessageEntry, HookSpecificOutput, HookOutput };
