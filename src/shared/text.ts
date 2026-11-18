// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł tekstu. Odpowiada za liczenie i przycinanie napisów po znakach widzianych przez
// człowieka, bez rozcinania znaków zapisanych dwiema jednostkami kodu.

// --- Długość napisu w znakach ---
/** Liczy znaki napisu; znak zapisany dwiema jednostkami kodu (np. emoji) liczy się jako jeden. */
function codePointLength(text: string): number {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

// --- Przycinanie od początku, od końca i ze środka ze znacznikiem pominięcia ---
/** Zostawia najwyżej `max` pierwszych znaków, nie rozcinając znaku dwujednostkowego. */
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

/** Zostawia najwyżej `max` ostatnich znaków, nie rozcinając znaku dwujednostkowego. */
function truncateTail(text: string, max: number): string {
  if (max <= 0) return "";
  const points = Array.from(text);
  return points.length <= max ? text : points.slice(points.length - max).join("");
}

/**
 * Zostawia `head` znaków początku i `tail` znaków końca, a środek zastępuje tekstem z funkcji
 * `marker`, która dostaje liczbę pominiętych znaków.
 */
function truncateMiddle(text: string, head: number, tail: number, marker: (omitted: number) => string): string {
  const total = codePointLength(text);
  if (total <= head + tail) return text;
  return truncateHead(text, head) + marker(total - head - tail) + truncateTail(text, tail);
}

// --- Wybór formy liczby pojedynczej albo mnogiej ---
/** Zwraca formę pojedynczą dla liczby 1, a w pozostałych przypadkach mnogą. */
function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

export { codePointLength, truncateHead, truncateTail, truncateMiddle, plural };
