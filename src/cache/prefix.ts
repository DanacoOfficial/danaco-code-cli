// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Hash bloku i łańcuch hashy prefiksów; wynika z niego, od którego bloku prefiks przestał być
// stabilny.

import type { Block } from "./block.ts";
import type { HashName } from "./keys.ts";

interface Hasher {
  hash(text: string): string;
}

interface PrefixNode {
  index: number;
  blockHash: string;
  prefixHash: string;
  tokens: number;
}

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

/**
 * Każdy hash zależy od poprzedniego, więc edycja bloku zmienia hashe od tego miejsca do końca.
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

function prefixHashAt(chain: readonly PrefixNode[], index: number): string | undefined {
  return chain[index]?.prefixHash;
}

export { blockHash, canonical, createHasher, prefixChain, prefixHashAt };
export type { Hasher, PrefixNode };
