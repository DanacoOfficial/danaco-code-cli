// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Identyfikatory (prefiks i 16 znaków szesnastkowych) oraz nazwy nadawane przez operatora.

const HEX_LENGTH = 16;
const SLUG = /^[a-zA-Z0-9._-]{1,64}$/;

type RandomBytes = (length: number) => Uint8Array;

const systemRandom: RandomBytes = (length) => crypto.getRandomValues(new Uint8Array(length));

function newId(prefix: string, random: RandomBytes = systemRandom): string {
  const bytes = random(HEX_LENGTH / 2);
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return prefix + hex;
}

function isId(value: string, prefix: string): boolean {
  if (!value.startsWith(prefix)) return false;
  const tail = value.slice(prefix.length);
  return tail.length === HEX_LENGTH && /^[0-9a-f]+$/.test(tail);
}

function isSlug(value: string): boolean {
  return SLUG.test(value);
}

export { newId, isId, isSlug };
export type { RandomBytes };
