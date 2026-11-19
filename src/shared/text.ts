// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Liczenie i przycinanie napisów po znakach, bez rozcinania par zastępczych.

function codePointLength(text: string): number {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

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

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

export { codePointLength, truncateHead, truncateTail, truncateMiddle, plural };
