// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyboru treści głównej. Odpowiada za pomiar tekstu poddrzewa, usuwanie elementów ukrytych
// i szablonowych (nawigacja, stopki, formularze, bloki reklamowe) oraz wskazanie węzła treści
// głównej: `main`, pojedynczy `article` albo blok o największej gęstości tekstu.

import { HEADINGS, INLINE_TAGS } from "./html.ts";
import type { HtmlDocument, HtmlNode } from "./html.ts";

// --- Zbiory elementów szablonowych ---
/** Znaczniki usuwane przy wyborze treści głównej. */
const BOILER_TAGS = new Set(["nav", "aside", "footer", "dialog", "menu"]);
/** Role ARIA usuwane przy wyborze treści głównej. */
const BOILER_ROLES = new Set(["navigation", "banner", "contentinfo", "complementary", "search", "dialog", "alertdialog"]);
/** Tokeny klas i identyfikatorów wskazujące elementy szablonowe. */
const BOILER_TOKENS = new Set(["nav", "navbar", "navigation", "menu", "sidebar", "footer", "cookie", "cookies", "consent", "gdpr", "banner", "breadcrumb", "breadcrumbs", "share", "sharing", "social", "related", "comments", "comment", "advert", "ads", "ad", "promo", "popup", "modal", "newsletter", "subscribe", "skip", "toolbar", "masthead", "pagination"]);
/** Styl ukrywający element. */
const HIDDEN_STYLE = /display\s*:\s*none|visibility\s*:\s*hidden/i;
/** Znaczniki, przy których schodzenie do bloku dominującego się kończy. */
const LEAF_BLOCKS = new Set(["p", "li", "pre", "table", "ul", "ol", "blockquote"]);
/**
 * Progi wyboru treści głównej: najmniejszy tekst `main` i `article`, udział tekstu całości, do
 * którego element szablonowy jest usuwany, udział wyniku rodzica wymagany do zejścia do dziecka
 * oraz waga tekstu w odnośnikach odejmowana od wyniku bloku.
 */
interface MainThresholds {
  mainMinChars: number;
  articleMinChars: number;
  boilerShare: number;
  dominantShare: number;
  linkWeight: number;
}

// --- Pomiar tekstu ---
/** Pamięć wyników pomiaru tekstu po węźle. */
type TextMemo = Map<HtmlNode, [number, number]>;

/** Zwraca (długość tekstu, długość tekstu w odnośnikach) poddrzewa; wyniki trafiają do `memo`. */
function textOf(node: HtmlNode, memo: TextMemo): [number, number] {
  const cached = memo.get(node);
  if (cached) return cached;
  let total = 0;
  let links = 0;
  for (const child of node.children) {
    if (typeof child === "string") {
      const size = child.trim().length;
      total += size;
      if (node.tag === "a") links += size;
    } else {
      const [childTotal, childLinks] = textOf(child, memo);
      total += childTotal;
      links += node.tag === "a" ? childTotal : childLinks;
    }
  }
  const result: [number, number] = [total, links];
  memo.set(node, result);
  return result;
}

/** Tokeny małymi literami z klas i identyfikatora elementu. */
function tokens(value: string): Set<string> {
  return new Set(value.toLowerCase().split(/[^a-z0-9]+/).filter((token) => token.length > 0));
}

/** Czy element jest ukryty atrybutem, rolą ARIA, stylem albo typem pola. */
function isHidden(node: HtmlNode): boolean {
  const attrs = node.attrs;
  return "hidden" in attrs || (attrs["aria-hidden"] ?? "").toLowerCase() === "true" || HIDDEN_STYLE.test(attrs["style"] ?? "") || (attrs["type"] ?? "").toLowerCase() === "hidden";
}

/** Czy poddrzewo zawiera pola formularza. */
function hasInputs(node: HtmlNode): boolean {
  for (const child of node.children)
    if (typeof child !== "string" && (["input", "textarea", "select", "button"].includes(child.tag) || hasInputs(child))) return true;
  return false;
}

/** Czy zbiory mają wspólny element. */
function intersects(a: Set<string>, b: Set<string>): boolean {
  for (const item of a) if (b.has(item)) return true;
  return false;
}

// --- Usuwanie elementów szablonowych ---
/**
 * Usuwa z poddrzewa elementy ukryte oraz (przy `boilerplate`) nawigację, stopki, formularze z
 * polami
 * i bloki o klasach szablonowych, o ile ich tekst nie przekracza udziału `boilerShare` całości.
 */
function removeBoilerplate(root: HtmlNode, boilerplate: boolean, boilerShare: number): void {
  const memo: TextMemo = new Map();
  const total = Math.max(1, textOf(root, memo)[0]);
  const clean = (node: HtmlNode): void => {
    const kept: Array<HtmlNode | string> = [];
    for (const child of node.children) {
      if (typeof child === "string") {
        kept.push(child);
        continue;
      }
      let drop = isHidden(child);
      if (!drop && boilerplate && !["html", "body", "main", "article"].includes(child.tag)) {
        if (BOILER_TAGS.has(child.tag) || BOILER_ROLES.has((child.attrs["role"] ?? "").toLowerCase()) || (child.tag === "form" && hasInputs(child))) drop = true;
        else if (intersects(tokens((child.attrs["class"] ?? "") + " " + (child.attrs["id"] ?? "")), BOILER_TOKENS)) drop = textOf(child, memo)[0] <= total * boilerShare;
      }
      if (!drop) {
        clean(child);
        kept.push(child);
      }
    }
    node.children = kept;
  };
  clean(root);
}

// --- Wyszukiwanie i blok dominujący ---
/** Zwraca wszystkie węzły poddrzewa spełniające warunek, w kolejności dokumentu. */
function findAll(node: HtmlNode, predicate: (candidate: HtmlNode) => boolean, out: HtmlNode[] = []): HtmlNode[] {
  for (const child of node.children) {
    if (typeof child === "string") continue;
    if (predicate(child)) out.push(child);
    findAll(child, predicate, out);
  }
  return out;
}

/** Przodkowie węzła od rodzica do korzenia. */
function ancestors(node: HtmlNode): HtmlNode[] {
  const out: HtmlNode[] = [];
  for (let parent = node.parent; parent !== null; parent = parent.parent) out.push(parent);
  return out;
}

/**
 * Schodzi od `start` do dziecka o największym wyniku (tekst minus dwukrotny tekst odnośników), gdy
 * dziecko ma co najmniej 70 % wyniku rodzica; zatrzymuje się na blokach liściowych i nagłówkach.
 * Wraca do `start`, gdy znaleziony blok ma mniej niż `minChars` tekstu.
 */
function dominant(start: HtmlNode, thresholds: MainThresholds): HtmlNode {
  const memo: TextMemo = new Map();
  const score = (node: HtmlNode): number => {
    const [total, links] = textOf(node, memo);
    return Math.max(0, total - thresholds.linkWeight * links);
  };
  let current = start;
  for (;;) {
    let best: HtmlNode | undefined;
    let bestScore = -1;
    for (const child of current.children) {
      if (typeof child === "string" || INLINE_TAGS.has(child.tag)) continue;
      const value = score(child);
      if (value > bestScore) {
        best = child;
        bestScore = value;
      }
    }
    if (best === undefined || LEAF_BLOCKS.has(current.tag) || HEADINGS.has(current.tag)) break;
    if (score(current) > 0 && bestScore >= thresholds.dominantShare * score(current)) current = best;
    else break;
  }
  return textOf(current, memo)[0] >= thresholds.articleMinChars ? current : start;
}

/**
 * Węzeł treści głównej: po usunięciu elementów ukrytych (i szablonowych przy `mainOnly`) wybiera
 * `main`/`[role=main]` z największym tekstem, pojedynczy najwyższy `article` albo blok dominujący;
 * bez `mainOnly` zwraca całe `body`.
 */
function selectMain(doc: HtmlDocument, mainOnly: boolean, thresholds: MainThresholds): HtmlNode {
  const body = doc.body ?? doc.root;
  removeBoilerplate(body, mainOnly, thresholds.boilerShare);
  if (!mainOnly) return body;
  const memo: TextMemo = new Map();
  const mains = findAll(body, (node) => node.tag === "main" || (node.attrs["role"] ?? "").toLowerCase() === "main");
  if (mains.length > 0) {
    const chosen = mains.reduce((best, node) => (textOf(node, memo)[0] > textOf(best, memo)[0] ? node : best));
    if (textOf(chosen, memo)[0] >= thresholds.mainMinChars) return chosen;
  }
  const articles = findAll(body, (node) => node.tag === "article");
  const top = articles.filter((article) => !ancestors(article).some((parent) => parent.tag === "article"));
  if (top.length === 1 && textOf(top[0]!, memo)[0] >= thresholds.articleMinChars) return top[0]!;
  return dominant(body, thresholds);
}

export { textOf, isHidden, removeBoilerplate, findAll, selectMain };
export type { MainThresholds, TextMemo };
