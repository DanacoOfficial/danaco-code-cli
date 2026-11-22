// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: web/html (program web narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł parsuje dokument HTML do drzewa węzłów, dekoduje encje znakowe,
//   rozkłada atrybuty znaczników oraz udostępnia tokenizację tekstu na potrzeby dalszego
//   przetwarzania treści strony.
// Zależności: brak zależności zewnętrznych; moduł korzysta wyłącznie z wbudowanych
//   mechanizmów języka wykonawczego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Element drzewa HTML: nazwa znacznika małymi literami, atrybuty, rodzic i dzieci (węzły albo
 * tekst).
 */
interface HtmlNode {
  tag: string;
  attrs: Record<string, string>;
  parent: HtmlNode | null;
  children: Array<HtmlNode | string>;
}

/**
 * Dokument: korzeń, węzeł `body`, tytuł, znaczniki meta, `base`, język, alternatywy, adres
 * kanoniczny.
 */
interface HtmlDocument {
  root: HtmlNode;
  body: HtmlNode | null;
  title: string;
  meta: Record<string, string>;
  base: string;
  lang: string;
  alternates: Array<[string, string, string]>;
  canonical: string;
  dropped: boolean;
}

/**
 * Limity budowy drzewa: głębokość, liczba węzłów, liczba zbieranych alternatyw i liczba poziomów
 * stosu przeszukiwanych przy znaczniku zamykającym.
 */
interface ParseLimits {
  maxDepth: number;
  maxNodes: number;
  alternatesMax: number;
  closeLookback: number;
}

/** Znaczniki HTML bez zawartości i bez znacznika zamykającego. */
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
/** Znaczniki HTML, których zawartość jest pomijana przy wydobywaniu treści. */
const SKIP_TAGS = new Set(["script", "style", "noscript", "template", "svg", "iframe", "object", "canvas", "select", "datalist", "math", "audio", "video"]);
/** Znaczniki nagłówków od h1 do h6. */
const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
/** Znaczniki blokowe, przy których tekst jest rozdzielany podziałem wiersza. */
const BLOCK_TAGS = new Set(["address", "article", "aside", "body", "details", "dd", "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form", "header", "main", "nav", "p", "section", "summary", "center", "caption", "thead", "tbody", "tfoot", "tr", "legend", "hgroup", "menu", "dir"]);
const CLOSES_P = new Set(["address", "article", "aside", "blockquote", "details", "div", "dl", "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "main", "nav", "ol", "p", "pre", "section", "table", "ul"]);
/** Znaczniki śródwierszowe, których zawartość pozostaje w bieżącym wierszu. */
const INLINE_TAGS = new Set(["a", "span", "b", "i", "em", "strong", "code", "small", "sub", "sup", "abbr", "time", "mark", "u", "s", "del", "ins", "label"]);
/** Znaczniki HTML, których zawartość nie jest uwzględniana w tekście strony. */
const IGNORED_TAGS = new Set(["input", "button", "textarea", "option", "optgroup", "head", "script", "style"]);
const RAW_TEXT_TAGS = new Set(["script", "style"]);

const IMPLIED: Record<string, { same: string[]; stop: string[] }> = {
  li: { same: ["li"], stop: ["ul", "ol"] },
  dt: { same: ["dt", "dd"], stop: ["dl"] },
  dd: { same: ["dt", "dd"], stop: ["dl"] },
  td: { same: ["td", "th"], stop: ["tr", "table"] },
  th: { same: ["td", "th"], stop: ["tr", "table"] },
  tr: { same: ["tr"], stop: ["table"] },
  thead: { same: ["thead", "tbody", "tfoot"], stop: ["table"] },
  tbody: { same: ["thead", "tbody", "tfoot"], stop: ["table"] },
  tfoot: { same: ["thead", "tbody", "tfoot"], stop: ["table"] },
  option: { same: ["option"], stop: ["select"] },
};

const LATIN1_NAMES = "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml".split(" ");

const ENTITIES: Record<string, string> = Object.fromEntries([
  ...LATIN1_NAMES.map((name, index): [string, string] => [name, String.fromCodePoint(160 + index)]),
  ["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["apos", "'"], ["hellip", "…"], ["mdash", "—"], ["ndash", "–"],
  ["lsquo", "‘"], ["rsquo", "’"], ["ldquo", "“"], ["rdquo", "”"], ["sbquo", "‚"], ["bdquo", "„"], ["bull", "•"], ["dagger", "†"],
  ["Dagger", "‡"], ["permil", "‰"], ["lsaquo", "‹"], ["rsaquo", "›"], ["euro", "€"], ["trade", "™"], ["larr", "←"], ["rarr", "→"],
  ["uarr", "↑"], ["darr", "↓"], ["harr", "↔"], ["minus", "−"], ["ensp", " "], ["emsp", " "], ["thinsp", " "], ["zwnj", "‌"], ["zwj", "‍"],
  ["Scaron", "Š"], ["scaron", "š"], ["Zcaron", "Ž"], ["zcaron", "ž"], ["OElig", "Œ"], ["oelig", "œ"], ["Yuml", "Ÿ"], ["fnof", "ƒ"],
  ["circ", "ˆ"], ["tilde", "˜"], ["ne", "≠"], ["le", "≤"], ["ge", "≥"], ["infin", "∞"], ["deg", "°"], ["check", "✓"],
]);

/**
 * Wzorzec encji nazwanej albo liczbowej; średnik końcowy jest opcjonalny dla encji liczbowych.
 */
const ENTITY = /&(#x[0-9a-fA-F]+|#\d+|[A-Za-z][A-Za-z0-9]*);?/g;

/**
 * Zamienia encje HTML, nazwane i liczbowe, na odpowiadające im znaki.
 *
 * @param text Tekst zawierający encje.
 * @returns Tekst z rozwiniętymi encjami.
 */
function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(ENTITY, (whole, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const point = parseInt(body.slice(2), 16);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
    }
    if (body.startsWith("#")) {
      const point = Number(body.slice(1));
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
    }
    const known = ENTITIES[body];
    return known === undefined || !whole.endsWith(";") ? (known ?? whole) : known;
  });
}

const ATTRIBUTE = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?/g;

/**
 * Rozkłada tekst atrybutów znacznika na mapę z nazwami małymi literami i wartościami bez encji.
 */
function parseAttributes(text: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of text.matchAll(ATTRIBUTE)) {
    const name = match[1]!.toLowerCase();
    if (name in attrs) continue;
    attrs[name] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attrs;
}

interface TokenSink {
  start(tag: string, attrs: Record<string, string>, selfClosing: boolean): void;
  end(tag: string): void;
  text(data: string): void;
}

/**
 * Wzorzec nazwy znacznika (z opcjonalnym ukośnikiem zamknięcia) dopasowywany od pozycji
 * `lastIndex`.
 */
const TAG_NAME = /\/?([A-Za-z][^\s\/>]*)/y;

/** Pozycja za komentarzem, deklaracją albo instrukcją przetwarzania zaczynającą się w `open`; -1 dla znacznika. */
function skipDeclaration(html: string, open: number): number {
  if (html.startsWith("<!--", open)) {
    const close = html.indexOf("-->", open + 4);
    return close === -1 ? html.length : close + 3;
  }
  if (html.startsWith("<!", open) || html.startsWith("<?", open)) {
    const close = html.indexOf(">", open + 2);
    return close === -1 ? html.length : close + 1;
  }
  return -1;
}

const RAW_TEXT_END = new Map<string, RegExp>();

/** Pozycja znacznika zamykającego treść surową (bez rozróżniania wielkości liter) albo koniec dokumentu. */
function rawTextEnd(html: string, tag: string, from: number): number {
  let pattern = RAW_TEXT_END.get(tag);
  if (!pattern) {
    pattern = new RegExp("</" + tag, "gi");
    RAW_TEXT_END.set(tag, pattern);
  }
  pattern.lastIndex = from;
  return pattern.exec(html)?.index ?? html.length;
}

/** Zgłasza znacznik zaczynający się w `open` i zwraca pozycję za nim; -1, gdy znacznik nie ma końca. */
function emitTag(html: string, open: number, nameMatch: RegExpExecArray, sink: TokenSink): number {
  const close = findTagEnd(html, open + 1);
  if (close === -1) return -1;
  const inner = html.slice(open + 1, close);
  const tag = nameMatch[1]!.toLowerCase();
  if (inner.startsWith("/")) {
    sink.end(tag);
    return close + 1;
  }
  const selfClosing = inner.endsWith("/");
  sink.start(tag, parseAttributes(inner.slice(nameMatch[0].length, selfClosing ? -1 : undefined)), selfClosing);
  if (!RAW_TEXT_TAGS.has(tag) || selfClosing) return close + 1;
  const rawEnd = rawTextEnd(html, tag, close + 1);
  if (rawEnd > close + 1) sink.text(html.slice(close + 1, rawEnd));
  return rawEnd;
}

/**
 * Przechodzi HTML znak po znaku i zgłasza znaczniki oraz tekst; komentarze, deklaracje i
 * instrukcje przetwarzania są pomijane, treść `script` i `style` jest przekazywana jako tekst do
 * znacznika zamykającego, a tekst niezamkniętego znacznika na końcu trafia do wyniku jako tekst.
 */
function tokenize(html: string, sink: TokenSink): void {
  let position = 0;
  const length = html.length;
  while (position < length) {
    const open = html.indexOf("<", position);
    if (open === -1) {
      sink.text(decodeEntities(html.slice(position)));
      return;
    }
    if (open > position) sink.text(decodeEntities(html.slice(position, open)));
    const skipped = skipDeclaration(html, open);
    if (skipped !== -1) {
      position = skipped;
      continue;
    }
    TAG_NAME.lastIndex = open + 1;
    const nameMatch = TAG_NAME.exec(html);
    if (!nameMatch) {
      sink.text("<");
      position = open + 1;
      continue;
    }
    const next = emitTag(html, open, nameMatch, sink);
    if (next === -1) {
      sink.text(decodeEntities(html.slice(open)));
      return;
    }
    position = next;
  }
}

/**
 * Indeks znaku `>` kończącego znacznik z poszanowaniem wartości atrybutów w cudzysłowach; -1 gdy
 * brak.
 */
function findTagEnd(html: string, from: number): number {
  let quote = "";
  for (let index = from; index < html.length; index++) {
    const char = html[index]!;
    if (quote) {
      if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === ">") return index;
  }
  return -1;
}

/**
 * Buduje drzewo dokumentu ze zdarzeń tokenizera: znaczniki nagłówka zapisują dane dokumentu
 * zamiast węzłów, pomijane poddrzewa są liczone do domknięcia, głębokość ponad limit jest
 * spłaszczana, węzły ponad limit są odrzucane z oznaczeniem `dropped`.
 */
class TreeBuilder implements TokenSink {
  readonly doc: HtmlDocument;
  readonly #limits: ParseLimits;
  readonly #stack: HtmlNode[];
  #skip = "";
  #skipCount = 0;
  #inTitle = false;
  #titleParts: string[] = [];
  #nodes = 0;

  /** Pusty dokument z korzeniem `#root` na stosie. */
  constructor(limits: ParseLimits) {
    const root: HtmlNode = { tag: "#root", attrs: {}, parent: null, children: [] };
    this.doc = { root, body: null, title: "", meta: {}, base: "", lang: "", alternates: [], canonical: "", dropped: false };
    this.#limits = limits;
    this.#stack = [root];
  }

  #metaTag(attrs: Record<string, string>): void {
    const name = (attrs["name"] || attrs["property"] || attrs["itemprop"] || "").toLowerCase();
    const content = (attrs["content"] ?? "").trim();
    if (name && content && !(name in this.doc.meta)) this.doc.meta[name] = content;
    if (attrs["charset"] && !("charset" in this.doc.meta)) this.doc.meta["charset"] = attrs["charset"];
  }

  #linkTag(attrs: Record<string, string>): void {
    const rel = (attrs["rel"] ?? "").toLowerCase();
    if (rel.includes("canonical") && !this.doc.canonical) this.doc.canonical = attrs["href"] ?? "";
    else if (rel.includes("alternate") && attrs["href"] && this.doc.alternates.length < this.#limits.alternatesMax)
      this.doc.alternates.push([attrs["type"] ?? "", attrs["title"] ?? "", attrs["href"]]);
  }

  /**
   * Znaczniki html, head, title, base, meta i link zapisują dane dokumentu; true, gdy obsłużono.
   */
  #headTag(tag: string, attrs: Record<string, string>): boolean {
    if (tag === "html") this.doc.lang = attrs["lang"] ?? this.doc.lang;
    else if (tag === "title") this.#inTitle = true;
    else if (tag === "base") this.doc.base = attrs["href"] ?? this.doc.base;
    else if (tag === "meta") this.#metaTag(attrs);
    else if (tag === "link") this.#linkTag(attrs);
    else if (tag !== "head") return false;
    return true;
  }

  /** Domknięcia domyślne: `p` przed blokiem oraz li/dt/dd/td/th/tr/thead/tbody/tfoot/option. */
  #impliedClose(tag: string): void {
    const stack = this.#stack;
    if (CLOSES_P.has(tag) && stack[stack.length - 1]!.tag === "p") stack.pop();
    const rule = IMPLIED[tag];
    if (!rule) return;
    for (let index = stack.length - 1; index > 0; index--) {
      const current = stack[index]!.tag;
      if (rule.same.includes(current)) {
        stack.length = index;
        break;
      }
      if (rule.stop.includes(current)) break;
    }
  }

  /** Znacznik otwierający: pominięcie, dane nagłówka, limit węzłów, domknięcia, nowy węzeł. */
  start(tag: string, attrs: Record<string, string>, selfClosing: boolean): void {
    if (this.#skip) {
      if (tag === this.#skip && !VOID_TAGS.has(tag)) this.#skipCount++;
      return;
    }
    if (this.#headTag(tag, attrs)) return;
    if (SKIP_TAGS.has(tag)) {
      this.#skip = tag;
      this.#skipCount = 1;
      return;
    }
    if (this.#nodes >= this.#limits.maxNodes) {
      this.doc.dropped = true;
      return;
    }
    this.#impliedClose(tag);
    const parent = this.#stack[this.#stack.length - 1]!;
    const node: HtmlNode = { tag, attrs, parent, children: [] };
    parent.children.push(node);
    this.#nodes++;
    if (tag === "body" && this.doc.body === null) this.doc.body = node;
    if (!VOID_TAGS.has(tag) && !selfClosing && this.#stack.length < this.#limits.maxDepth) this.#stack.push(node);
  }

  /** Znacznik zamykający: koniec pominięcia, tytuł albo zdjęcie stosu do pasującego węzła. */
  end(tag: string): void {
    if (this.#skip) {
      if (tag === this.#skip) {
        this.#skipCount--;
        if (this.#skipCount <= 0) this.#skip = "";
      }
      return;
    }
    if (tag === "title") {
      this.#inTitle = false;
      this.doc.title = this.#titleParts.join("").replace(/\s+/g, " ").trim();
      return;
    }
    if (VOID_TAGS.has(tag) || tag === "html" || tag === "head") return;
    const stack = this.#stack;
    for (let index = stack.length - 1; index >= Math.max(1, stack.length - this.#limits.closeLookback - 1); index--) {
      if (stack[index]!.tag === tag) {
        stack.length = index;
        break;
      }
    }
  }

  /** Tekst: do tytułu albo do bieżącego węzła; pominięty w pomijanym poddrzewie. */
  text(data: string): void {
    if (this.#skip || !data) return;
    if (this.#inTitle) {
      this.#titleParts.push(data);
      return;
    }
    this.#stack[this.#stack.length - 1]!.children.push(data);
  }
}

/** Rozbiera HTML na dokument z drzewem i danymi nagłówka według podanych limitów. */
function parseHtml(html: string, limits: ParseLimits): HtmlDocument {
  const builder = new TreeBuilder(limits);
  tokenize(html, builder);
  return builder.doc;
}

export { VOID_TAGS, SKIP_TAGS, HEADINGS, BLOCK_TAGS, INLINE_TAGS, IGNORED_TAGS, decodeEntities, tokenize, parseHtml };
export type { HtmlNode, HtmlDocument, ParseLimits };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
