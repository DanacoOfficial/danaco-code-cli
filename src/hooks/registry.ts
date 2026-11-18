// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł rejestru hooków. Odpowiada za przechowywanie handlerów przypisanych do celu,
// ich wyrejestrowanie oraz kolejność, w której handlery rdzenia trafiają za handlery wtyczek.

// --- Rejestr handlerów przypisanych do celu ---
import type { HookHandler, HookTarget } from "./types.ts";

/** Rejestr handlerów hooków per cel; zwraca je z rdzeniem na końcu łańcucha. */
class HookRegistry {
  #byTarget = new Map<HookTarget, HookHandler[]>();

  /** Dodaje handler do celu i zwraca funkcję, która go wyrejestrowuje. */
  register(target: HookTarget, handler: HookHandler): () => void {
    const list = this.#byTarget.get(target) ?? [];
    list.push(handler);
    this.#byTarget.set(target, list);
    return () => {
      this.forget(target, handler);
    };
  }

  /** Usuwa wskazany handler z celu; zwraca, czy coś zostało usunięte. */
  forget(target: HookTarget, handler: HookHandler): boolean {
    const list = this.#byTarget.get(target);
    if (list === undefined) return false;
    const index = list.indexOf(handler);
    if (index === -1) return false;
    list.splice(index, 1);
    return true;
  }

  /** Zwraca handlery celu w kolejności wykonania: najpierw wtyczki, na końcu rdzeń. */
  handlersFor(target: HookTarget): HookHandler[] {
    const list = this.#byTarget.get(target) ?? [];
    return [...list].sort((a, b) => Number(a.isCore === true) - Number(b.isCore === true));
  }
}

export { HookRegistry };
