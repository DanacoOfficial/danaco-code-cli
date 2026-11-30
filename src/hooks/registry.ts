// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: rejestr handlerów hooków (sektor hooków Danaco Code).
// Odpowiedzialność: moduł udostępnia rejestr handlerów przypisanych do celów hooków: dodawanie
//   handlera z funkcją wycofującą, usuwanie handlera oraz pobieranie handlerów celu w kolejności
//   wykonania, w której handlery warstwy rozszerzeń poprzedzają handlery rdzenia.
// Zależności: typy handlera hooka oraz celu hooka.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { HookHandler, HookTarget } from "./types.ts";

/** Rejestr handlerów hooków przypisanych do celu. */
class HookRegistry {
  #byTarget = new Map<HookTarget, HookHandler[]>();

  /** Dodaje handler do wskazanego celu i zwraca funkcję wycofującą to przypisanie. */
  register(target: HookTarget, handler: HookHandler): () => void {
    const list = this.#byTarget.get(target) ?? [];
    list.push(handler);
    this.#byTarget.set(target, list);
    return () => {
      this.forget(target, handler);
    };
  }

  /** Usuwa handler z celu i zwraca informację, czy przypisanie istniało. */
  forget(target: HookTarget, handler: HookHandler): boolean {
    const list = this.#byTarget.get(target);
    if (list === undefined) return false;
    const index = list.indexOf(handler);
    if (index === -1) return false;
    list.splice(index, 1);
    return true;
  }

  /** Zwraca handlery celu w kolejności wykonania: najpierw plugin, na końcu rdzeń. */
  handlersFor(target: HookTarget): HookHandler[] {
    const list = this.#byTarget.get(target) ?? [];
    return [...list].sort((a, b) => Number(a.isCore === true) - Number(b.isCore === true));
  }
}

export { HookRegistry };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
