// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł hashowania prefiksu. Odpowiada za kanoniczny hash bloku oraz łańcuch
// hashy prefiksów, z którego wynika, od którego bloku prefiks przestał być stabilny.

import type { Block } from "./block.ts";
import type { HashName } from "./keys.ts";

// --- Kontrakt hashera i węzeł łańcucha ---
interface Hasher {
  hash(text: string): string;
}

interface PrefixNode {
  index: number;
  blockHash: string;
  prefixHash: string;
  tokens: number;
}

// --- Hasher i kanoniczna postać bloku ---
const SEPARATOR = "\u0000";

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

function canonical(kind: string, text: string): string {
  return kind + SEPARATOR + text;
}

function blockHash(hasher: Hasher, kind: string, text: string): string {
  return hasher.hash(canonical(kind, text));
}

// --- Łańcuch hashy prefiksów i odczyt po indeksie ---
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

function prefixHashAt(chain: readonly PrefixNode[], index: number): string | undefined {
  return chain[index]?.prefixHash;
}

export { blockHash, canonical, createHasher, prefixChain, prefixHashAt };
export type { Hasher, PrefixNode };
