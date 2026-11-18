// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł identyfikatorów. Odpowiada za tworzenie i sprawdzanie identyfikatorów sesji,
// agentów i przepływów oraz nazw nadawanych przez operatora.

// --- Stałe formatu: długość części losowej i dozwolone znaki nazwy ---
/** Liczba znaków szesnastkowych w części losowej identyfikatora. */
const HEX_LENGTH = 16;
/**
 * Dozwolony kształt nazwy nadawanej przez operatora: litery, cyfry, kropka, podkreślenie, myślnik;
 * od 1 do 64 znaków.
 */
const SLUG = /^[a-zA-Z0-9._-]{1,64}$/;

// --- Źródło losowości, wymienne w testach ---
/** Funkcja zwracająca podaną liczbę losowych bajtów; podmieniana w testach na przewidywalną. */
type RandomBytes = (length: number) => Uint8Array;

/** Losowość systemowa używana domyślnie. */
const systemRandom: RandomBytes = (length) => crypto.getRandomValues(new Uint8Array(length));

// --- Tworzenie identyfikatora: prefiks z separatorem i 16 znaków szesnastkowych ---
/**
 * Tworzy identyfikator: prefiks podany razem z separatorem (np. `agent-`, `wf_`) i 16 losowych
 * znaków szesnastkowych.
 */
function newId(prefix: string, random: RandomBytes = systemRandom): string {
  const bytes = random(HEX_LENGTH / 2);
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return prefix + hex;
}

// --- Walidacja identyfikatora i nazwy ---
/** Sprawdza, czy wartość jest identyfikatorem o podanym prefiksie i poprawnej części losowej. */
function isId(value: string, prefix: string): boolean {
  if (!value.startsWith(prefix)) return false;
  const tail = value.slice(prefix.length);
  return tail.length === HEX_LENGTH && /^[0-9a-f]+$/.test(tail);
}

/** Sprawdza, czy nazwa nadana przez operatora ma dozwolony kształt. */
function isSlug(value: string): boolean {
  return SLUG.test(value);
}

export { newId, isId, isSlug };
export type { RandomBytes };
