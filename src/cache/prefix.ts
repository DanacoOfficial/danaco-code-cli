// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł hashowania prefiksu. Odpowiada za kanoniczny hash bloku oraz łańcuch
// hashy prefiksów, z którego wynika, od którego bloku prefiks przestał być stabilny.

import type { Block } from "./block.ts";
import type { HashName } from "./keys.ts";

// --- Kontrakt hashera i węzeł łańcucha ---
/** Kontrakt hasha tekstu na szesnastkowy skrót. */
interface Hasher {
  hash(text: string): string;
}

/**
 * Węzeł łańcucha prefiksów: indeks bloku, jego hash, hash prefiksu do tego bloku i suma tokenów.
 */
interface PrefixNode {
  index: number;
  blockHash: string;
  prefixHash: string;
  tokens: number;
}

// --- Hasher i kanoniczna postać bloku ---
/** Separator pól w postaci kanonicznej; znak NUL nie występuje w treści bloków. */
const SEPARATOR = "\u0000";

/** Tworzy hasher na Bun.CryptoHasher dla wybranego algorytmu. */
function createHasher(name: HashName): Hasher {
  const algorithm = name === "blake2b256" ? "blake2b256" : "sha256";
  return {
    hash(text) {
      const hasher = new Bun.CryptoHasher(algorithm);
      hasher.update(text);
      return hasher.digest("hex");
    },
  };
}

/** Postać kanoniczna bloku do hashowania: rodzaj i treść rozdzielone separatorem. */
function canonical(kind: string, text: string): string {
  return kind + SEPARATOR + text;
}

/** Hash pojedynczego bloku z jego rodzaju i treści; zmiana rodzaju zmienia hash. */
function blockHash(hasher: Hasher, kind: string, text: string): string {
  return hasher.hash(canonical(kind, text));
}

// --- Łańcuch hashy prefiksów i odczyt po indeksie ---
/**
 * Buduje łańcuch hashy prefiksów: każdy węzeł zależy od poprzedniego, więc edycja bloku
 * zmienia hashe od tego miejsca do końca.
 */
function prefixChain(hasher: Hasher, blocks: readonly Block[]): PrefixNode[] {
  const chain: PrefixNode[] = [];
  let running = "";
  let tokens = 0;
  blocks.forEach((block, index) => {
    running = hasher.hash(running + SEPARATOR + block.hash);
    tokens += block.tokens;
    chain.push({ index, blockHash: block.hash, prefixHash: running, tokens });
  });
  return chain;
}

/** Hash prefiksu kończącego się na podanym indeksie albo undefined poza zakresem. */
function prefixHashAt(chain: readonly PrefixNode[], index: number): string | undefined {
  return chain[index]?.prefixHash;
}

export { blockHash, canonical, createHasher, prefixChain, prefixHashAt };
export type { Hasher, PrefixNode };
