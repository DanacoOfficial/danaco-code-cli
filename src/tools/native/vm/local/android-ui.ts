// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { AndroidError } from "./android-device.ts";

const NODE = /<node\b([^>]*?)\/?>/g;
const ATTRIBUTE = /([\w:.-]+)="([^"]*)"/g;
const ENTITIES: Readonly<Record<string, string>> = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
const HEX = 16;
const DECIMAL = 10;

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|quot|apos|amp);/g, (whole, name: string) => {
    if (name.startsWith("#x")) return String.fromCodePoint(Number.parseInt(name.slice(2), HEX));
    if (name.startsWith("#")) return String.fromCodePoint(Number.parseInt(name.slice(1), DECIMAL));
    return ENTITIES[name] ?? whole;
  });
}

function attributesOf(source: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of source.matchAll(ATTRIBUTE)) result[match[1] ?? ""] = decodeXml(match[2] ?? "");
  return result;
}

/**
 * Elementy drzewa `uiautomator dump` jak w maszynach Danaco: z tekstem, opisem albo klikalne, ze środkiem do akcji
 * dotyku i granicami; pola puste są pomijane.
 */
function uiElements(dump: string, limit: number): { elementy: Record<string, unknown>[]; liczba: number } {
  const start = dump.indexOf("<?xml");
  if (start < 0 || !dump.includes("<hierarchy")) throw new AndroidError("zrzut drzewa interfejsu (uiautomator) nie powiódł się: " + dump.trim().slice(-200));
  const elements: Record<string, unknown>[] = [];
  for (const match of dump.slice(start).matchAll(NODE)) {
    const node = attributesOf(match[1] ?? "");
    const text = node["text"] ?? "";
    const description = node["content-desc"] ?? "";
    const clickable = node["clickable"] === "true";
    if (text === "" && description === "" && !clickable) continue;
    const bounds = (node["bounds"] ?? "").match(/\d+/g)?.map(Number) ?? [];
    const [left = 0, top = 0, right = 0, bottom = 0] = bounds;
    const element: Record<string, unknown> = {
      tekst: text,
      opis: description,
      id: node["resource-id"] ?? "",
      klasa: (node["class"] ?? "").split(".").pop() ?? "",
      klikalny: clickable || null,
      srodek: bounds.length === 4 ? [Math.floor((left + right) / 2), Math.floor((top + bottom) / 2)] : null,
      granice: bounds.length === 4 ? bounds : null,
    };
    elements.push(Object.fromEntries(Object.entries(element).filter(([, value]) => value !== "" && value !== null)));
  }
  return { elementy: elements.slice(0, limit), liczba: elements.length };
}

export { decodeXml, uiElements };
