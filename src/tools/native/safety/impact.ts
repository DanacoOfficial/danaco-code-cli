// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: analiza wpływu zmiany na elementy pliku.
// Odpowiedzialność: moduł ustala, które elementy pliku zmiana modyfikuje, usuwa, narusza poza
// zadeklarowanym celem albo poza zakresem, wyznacza pozycje wymagające potwierdzenia oraz naruszenia
// zakresu plików, a także buduje treść alarmu przedstawianego agentowi przed zapisem.
// Zależności: moduł korzysta z operacji ścieżki modułu node:path oraz z konspektu elementów modułu
// structure.

import { sep } from "node:path";
import { outline, structureFormat } from "./structure.ts";
import type { Element, StructureFormat } from "./structure.ts";

/** Rodzaj skutku zmiany dla elementu: modyfikacja treści, usunięcie, naruszenie zakresu albo pozostawione odniesienie. */
type ImpactEffect = "changed" | "removed" | "out_of_scope" | "reference";

/** Element naruszony przez zmianę. */
interface ImpactItem {
  path: string;
  kind: string;
  line: number;
  endLine: number;
  effect: ImpactEffect;
  /** Miara rozmiaru zmiany w znakach; służy do wyboru celu domyślnego. */
  weight: number;
}

/** Żądanie analizy wpływu: ścieżka pliku, treść przed i po zmianie oraz deklaracje celu, potwierdzeń i trybu zapisu. */
interface ImpactRequest {
  path: string;
  before: string;
  after: string;
  /** Elementy wskazane przez agenta jako cel (ścieżka kwalifikowana albo nazwa); brak oznacza cel domyślny. */
  target?: readonly string[] | null;
  /** Elementy spoza celu potwierdzone przez agenta jako zamierzone. */
  intended?: readonly string[];
  /** Czy zmiana zastępuje całą treść pliku: oceniana jest wtedy także utrata treści elementów pozostających z nazwy. */
  whole?: boolean;
  /** Czy element znikający z wnętrza celu wymaga potwierdzenia: cel zastąpiony treścią bez części swoich elementów zagnieżdżonych. */
  nested?: boolean;
}

/** Raport wpływu: elementy naruszone, poza celem i wymagające potwierdzenia, elementy dodane, cel domyślny oraz znacznik blokady. */
interface ImpactReport {
  /** Czy plik ma format, w którym narzędzie wyznacza elementy. */
  structured: boolean;
  touched: ImpactItem[];
  outside: ImpactItem[];
  unconfirmed: ImpactItem[];
  /** Ścieżki elementów dodanych przez zmianę. */
  added: string[];
  /** Cel przyjęty domyślnie, gdy agent nie wskazał celu. */
  primary: string | null;
  blocked: boolean;
}

/** Grupa alarmu dla jednego pliku: ścieżka oraz elementy wymagające uwagi agenta przed zapisem. */
interface AlarmGroup {
  file: string;
  items: readonly ImpactItem[];
}

/** Dane wejściowe budowy alarmu: opis celu zmiany oraz grupy elementów wymagających potwierdzenia. */
interface AlarmInput {
  target: string;
  groups: readonly AlarmGroup[];
  /** Nazwa parametru potwierdzenia w narzędziu wywołującym. Domyślnie `intended`. */
  parameter?: string;
}

interface Shape {
  elements: Element[];
  byPath: Map<string, number>;
  own: string[];
  gap: string;
}

/** Nazwa pseudoelementu obejmującego treść pliku poza elementami (importy, kod luźny). */
const OUTSIDE_ELEMENTS = "(poza elementami)";
/** Nazwa pseudoelementu zgłaszanego, gdy plik po zmianie traci rozpoznawalną strukturę. */
const WHOLE_STRUCTURE = "(struktura pliku)";
/** Znacznik rozpoczynający pierwszy wiersz alarmu o zmianie wykraczającej poza wskazany cel. */
const ALARM_MARK = "!!! ALARM";
const ALARM_ITEMS_MAX = 20;
const EFFECT_LABELS: Readonly<Record<ImpactEffect, string>> = { changed: "zmieniony", removed: "usunięty", out_of_scope: "poza zakresem", reference: "miejsce użycia" };

function cutRanges(text: string, from: number, to: number, ranges: readonly Element[]): string {
  const parts: string[] = [];
  let cursor = from;
  for (const range of ranges) {
    parts.push(text.slice(cursor, Math.max(cursor, range.start)));
    cursor = Math.max(cursor, range.end);
  }
  parts.push(text.slice(cursor, Math.max(cursor, to)));
  return parts.join("");
}

/** Treść własna kontenera bez różnic nieistotnych: pustych wierszy, a w JSON także odstępów i przecinków. */
function normalizeOwn(text: string, format: StructureFormat): string {
  if (format === "json") return text.replace(/[\s,]/g, "");
  return text.split("\n").map((line) => line.trimEnd()).filter((line) => line !== "").join("\n");
}

function shapeOf(path: string, text: string, format: StructureFormat): Shape {
  const elements = outline(path, text);
  const children = new Map<number, Element[]>();
  elements.forEach((element) => children.set(element.parent, [...(children.get(element.parent) ?? []), element]));
  const own = elements.map((element, index) => {
    const nested = children.get(index);
    if (nested === undefined) return text.slice(element.start, element.end);
    return normalizeOwn(cutRanges(text, element.start, element.end, nested), format);
  });
  const byPath = new Map(elements.map((element, index) => [element.path, index]));
  return { elements, byPath, own, gap: normalizeOwn(cutRanges(text, 0, text.length, children.get(-1) ?? []), format) };
}

function changeWeight(before: string, after: string): number {
  const limit = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < limit && before.charCodeAt(prefix) === after.charCodeAt(prefix)) prefix += 1;
  let suffix = 0;
  while (suffix < limit - prefix && before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)) suffix += 1;
  return Math.max(1, Math.max(before.length, after.length) - prefix - suffix);
}

function itemOf(element: Element, effect: ImpactEffect, weight: number): ImpactItem {
  return { path: element.path, kind: element.kind, line: element.line, endLine: element.endLine, effect, weight };
}

function pseudoItem(path: string, effect: ImpactEffect, weight: number): ImpactItem {
  return { path, kind: "treść", line: 0, endLine: 0, effect, weight };
}

/** Elementy treści sprzed zmiany, które zmiana usuwa albo zmienia; element usunięty z kontenerem jest zgłaszany raz. */
function touchedItems(before: Shape, after: Shape): ImpactItem[] {
  const items: ImpactItem[] = [];
  const removed = new Set<number>();
  before.elements.forEach((element, index) => {
    if (removed.has(element.parent)) {
      removed.add(index);
      return;
    }
    const match = after.byPath.get(element.path);
    const own = before.own[index] ?? "";
    if (match === undefined) {
      removed.add(index);
      items.push(itemOf(element, "removed", element.end - element.start));
    } else if (own !== after.own[match]) {
      items.push(itemOf(element, "changed", changeWeight(own, after.own[match] ?? "")));
    }
  });
  if (before.gap !== after.gap) items.push(pseudoItem(OUTSIDE_ELEMENTS, "changed", changeWeight(before.gap, after.gap)));
  return items;
}

function addedPaths(before: Shape, after: Shape): string[] {
  const added = new Set<number>();
  const paths: string[] = [];
  after.elements.forEach((element, index) => {
    if (before.byPath.has(element.path)) return;
    added.add(index);
    if (!added.has(element.parent)) paths.push(element.path);
  });
  return paths;
}

/** Czy element albo jego przodek należy do celu wskazanego ścieżką albo nazwą. */
function inTarget(shape: Shape, item: ImpactItem, target: ReadonlySet<string>): boolean {
  if (target.has(item.path)) return true;
  let index = shape.byPath.get(item.path) ?? -1;
  while (index !== -1) {
    const element = shape.elements[index] as Element;
    if (target.has(element.path) || target.has(element.name)) return true;
    index = element.parent;
  }
  return false;
}

/** Cel domyślny: element o największej zmianie; pozostałe naruszone elementy wymagają potwierdzenia. */
function primaryOf(touched: readonly ImpactItem[]): string | null {
  let best: ImpactItem | null = null;
  for (const item of touched) if (best === null || item.weight > best.weight) best = item;
  return best?.path ?? null;
}

/** Elementy niewymienione w potwierdzeniu; akceptowana jest ścieżka elementu albo postać `plik::ścieżka`. */
function unconfirmedItems(file: string, items: readonly ImpactItem[], intended: readonly string[] = []): ImpactItem[] {
  return items.filter((item) => !intended.includes(item.path) && !intended.includes(file + "::" + item.path));
}

/** Pozycja alarmu dla utraty treści w pliku bez elementów struktury. */
const CONTENT_LOSS = "(utrata treści)";
const LOSS_LINES_MIN = 2;
const LOSS_SHARE_PERCENT = 50;
const LOSS_LINES_ALWAYS = 100;

function filledLines(text: string): number {
  return text.split("\n").filter((line) => line.trim() !== "").length;
}

/**
 * Plik bez elementów struktury (tekst, format spoza tabeli): zmiana, która usuwa znaczną część wierszy, wymaga
 * potwierdzenia, bo nadpisanie pliku uciętą treścią nie różni się tu od zamierzonego skrócenia.
 */
function plainImpact(request: ImpactRequest, structured: boolean): ImpactReport {
  const empty: ImpactReport = { structured, touched: [], outside: [], unconfirmed: [], added: [], primary: null, blocked: false };
  const before = filledLines(request.before);
  const lost = before - filledLines(request.after);
  const large = lost >= LOSS_LINES_ALWAYS || (lost >= LOSS_LINES_MIN && lost * 100 >= before * LOSS_SHARE_PERCENT);
  if (!large) return empty;
  const item: ImpactItem = { ...pseudoItem(CONTENT_LOSS, "removed", request.before.length - request.after.length), kind: "treść: wierszy " + String(lost) + " z " + String(before) };
  const outside = request.target?.includes(CONTENT_LOSS) === true ? [] : [item];
  const unconfirmed = unconfirmedItems(request.path, outside, request.intended);
  return { ...empty, touched: [item], outside, unconfirmed, blocked: unconfirmed.length > 0 };
}

/** Wiersz zastępujący pominiętą treść (`// ... istniejący kod bez zmian ...`), typowy skutek nadpisania pliku wersją skróconą. */
const PLACEHOLDER = /^[ \t]*(?:\/\/|#|\/\*|<!--|--|;|%)?[ \t]*(?:\.{3}|…)[^\n]{0,80}(?:bez zmian|unchanged|existing|istniej|pozosta|reszta|rest of|remaining|omitted|pomini|same as|jak wcze|jak dot)[^\n]{0,80}$/im;

/**
 * Utrata treści w pliku ze strukturą: wiersze, które znikają, choć ich elementy pozostają z nazwy, albo wiersz
 * zastępnika nieobecny wcześniej. Wiersze elementów usuniętych zgłasza osobno wykaz elementów.
 */
function survivingLoss(request: ImpactRequest, touched: readonly ImpactItem[]): ImpactItem | null {
  const gone = touched.filter((item) => item.effect === "removed" && item.line > 0).reduce((sum, item) => sum + item.endLine - item.line + 1, 0);
  const before = Math.max(0, filledLines(request.before) - gone);
  const lost = filledLines(request.before) - filledLines(request.after) - gone;
  const placeholder = PLACEHOLDER.test(request.after) && !PLACEHOLDER.test(request.before);
  const large = request.whole === true && (lost >= LOSS_LINES_ALWAYS || (lost >= LOSS_LINES_MIN && lost * 100 >= before * LOSS_SHARE_PERCENT));
  if (!large && !placeholder) return null;
  return { ...pseudoItem(CONTENT_LOSS, "removed", Math.max(1, request.before.length - request.after.length)), kind: placeholder ? "treść: wiersz zastępnika w miejscu treści, wierszy mniej o " + String(Math.max(0, lost)) : "treść: wierszy " + String(lost) + " z " + String(before) + " w elementach pozostających z nazwy" };
}

/** Analiza wpływu zmiany treści pliku: elementy naruszone, elementy poza celem i elementy wymagające potwierdzenia. */
/**
 * Elementy znikające z wnętrza celu, które same celem nie są: zastąpienie klasy, sekcji albo klucza treścią bez części
 * elementów zagnieżdżonych. Zmiana, która dodaje co najmniej tyle elementów, ile usuwa (zmiana nazwy), nie jest utratą.
 */
function droppedInside(shape: Shape, touched: readonly ImpactItem[], target: ReadonlySet<string>, added: number): Set<ImpactItem> {
  const named = (item: ImpactItem): boolean => {
    const element = shape.elements[shape.byPath.get(item.path) ?? -1];
    return target.has(item.path) || (element !== undefined && target.has(element.name));
  };
  const dropped = touched.filter((item) => item.effect === "removed" && !named(item) && inTarget(shape, item, target));
  return new Set(dropped.length > added ? dropped : []);
}

/**
 * Analizuje wpływ zmiany treści pliku na elementy jego struktury i porównuje go ze wskazanym celem.
 *
 * @param request Żądanie zawierające ścieżkę pliku, treść przed i po zmianie oraz cel zmiany.
 * @returns Raport z elementami zmienionymi, leżącymi poza celem, niepotwierdzonymi i dodanymi oraz
 * znacznikiem blokady. Dla identycznej treści raport nie zawiera żadnych elementów.
 */
function analyzeImpact(request: ImpactRequest): ImpactReport {
  const format = structureFormat(request.path);
  if (request.before === request.after) return { structured: format !== null, touched: [], outside: [], unconfirmed: [], added: [], primary: null, blocked: false };
  if (format === null) return plainImpact(request, false);
  const before = shapeOf(request.path, request.before, format);
  if (before.elements.length === 0) return plainImpact(request, false);
  const after = shapeOf(request.path, request.after, format);
  const lost = after.elements.length === 0;
  const touched = lost ? [pseudoItem(WHOLE_STRUCTURE, "removed", request.before.length)] : touchedItems(before, after);
  const explicit = request.target !== undefined && request.target !== null && request.target.length > 0;
  const primary = explicit ? null : primaryOf(touched);
  const target = new Set(explicit ? (request.target as readonly string[]) : primary === null ? [] : [primary]);
  const loss = lost || request.target?.includes(CONTENT_LOSS) === true ? null : survivingLoss(request, touched);
  if (loss !== null) touched.push(loss);
  const added = lost ? [] : addedPaths(before, after);
  const dropped = request.nested === true ? droppedInside(before, touched, target, added.length) : new Set<ImpactItem>();
  const outside = touched.filter((item) => item === loss || dropped.has(item) || !inTarget(before, item, target));
  const unconfirmed = unconfirmedItems(request.path, outside, request.intended);
  return { structured: true, touched, outside, unconfirmed, added, primary, blocked: unconfirmed.length > 0 };
}

/** Pliki leżące poza zadeklarowanymi katalogami albo plikami zakresu. */
function scopeViolations(files: readonly string[], roots: readonly string[]): ImpactItem[] {
  const inside = (file: string): boolean => roots.some((root) => file === root || file.startsWith(root.endsWith(sep) ? root : root + sep));
  return files.filter((file) => !inside(file)).map((file) => ({ path: file, kind: "plik", line: 0, endLine: 0, effect: "out_of_scope", weight: 0 }));
}

/**
 * Składa jednowierszowy opis elementu dotkniętego zmianą.
 *
 * @param item Element raportu wpływu wraz z rodzajem, ścieżką, zakresem wierszy i skutkiem.
 * @returns Tekst w postaci „rodzaj ścieżka (w. zakres): skutek”; zakres jest pomijany dla elementu bez wiersza.
 */
function describeItem(item: ImpactItem): string {
  const lines = item.line === 0 ? "" : item.line === item.endLine ? " (w. " + String(item.line) + ")" : " (w. " + String(item.line) + "–" + String(item.endLine) + ")";
  return item.kind + " " + item.path + lines + ": " + EFFECT_LABELS[item.effect];
}

/** Buduje wyróżniony blok alarmu z wykazem elementów poza celem i wzorem potwierdzenia. */
function buildAlarm(input: AlarmInput): string {
  const groups = input.groups.filter((group) => group.items.length > 0);
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  const lines = [ALARM_MARK + ": ZMIANA WYKRACZA POZA WSKAZANY CEL — ZAPIS WSTRZYMANY !!!", "Cel: " + input.target, "Elementy poza celem: " + String(total)];
  let shown = 0;
  for (const group of groups) {
    if (shown >= ALARM_ITEMS_MAX) break;
    lines.push(group.file);
    for (const item of group.items.slice(0, ALARM_ITEMS_MAX - shown)) lines.push("  - " + describeItem(item));
    shown += Math.min(group.items.length, ALARM_ITEMS_MAX - shown);
  }
  if (total > shown) lines.push("  … oraz " + String(total - shown) + " kolejnych");
  const single = groups.length === 1;
  const names = groups.flatMap((group) => group.items.map((item) => (single ? item.path : group.file + "::" + item.path)));
  lines.push("Żaden plik nie został zmieniony. Jeżeli te zmiany są zamierzone, powtórz wywołanie z " + (input.parameter ?? "intended") + "=" + JSON.stringify(names));
  lines.push("!!!");
  return lines.join("\n");
}

export { OUTSIDE_ELEMENTS, WHOLE_STRUCTURE, CONTENT_LOSS, ALARM_MARK, analyzeImpact, unconfirmedItems, scopeViolations, buildAlarm, describeItem };
export type { ImpactEffect, ImpactItem, ImpactRequest, ImpactReport, AlarmGroup, AlarmInput };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
