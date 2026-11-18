// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł tekstu. Odpowiada za liczenie i przycinanie napisów po znakach widzianych przez
// człowieka, bez rozcinania znaków zapisanych dwiema jednostkami kodu.

// --- Długość napisu w znakach ---
function codePointLength(text: string): number {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

// --- Przycinanie od początku, od końca i ze środka ze znacznikiem pominięcia ---
function truncateHead(text: string, max: number): string {
  if (max <= 0) return "";
  let count = 0;
  let end = 0;
  for (const point of text) {
    if (count === max) return text.slice(0, end);
    end += point.length;
    count++;
  }
  return text;
}

function truncateTail(text: string, max: number): string {
  if (max <= 0) return "";
  const points = Array.from(text);
  return points.length <= max ? text : points.slice(points.length - max).join("");
}

function truncateMiddle(text: string, head: number, tail: number, marker: (omitted: number) => string): string {
  const total = codePointLength(text);
  if (total <= head + tail) return text;
  return truncateHead(text, head) + marker(total - head - tail) + truncateTail(text, tail);
}

// --- Wybór formy liczby pojedynczej albo mnogiej ---
function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

export { codePointLength, truncateHead, truncateTail, truncateMiddle, plural };
