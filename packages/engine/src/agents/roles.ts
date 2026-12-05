// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/roles.ts
// Responsibility:   moduł udostępnia bibliotekę ról agentów wraz z zestawem startowym ról podstawowych oraz operacjami dodawania, usuwania i odczytu definicji ról w trakcie pracy.
// Dependencies:     brak zależności zewnętrznych.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Definicja roli agenta złożona z nazwy, opisu oraz opcjonalnych wartości domyślnych modelu
 * i zestawu narzędzi.
 */
interface RoleDef {
  name: string;
  description: string;
  defaultModelCode?: string;
  defaultTools?: string[];
}

/** Zestaw startowy ról podstawowych dostępnych od początku sesji. */
const STARTER_ROLES: RoleDef[] = [
  { name: "coordinator", description: "Plans the work and splits tasks across agents." },
  { name: "researcher", description: "Gathers and analyses information for the task." },
  { name: "executor", description: "Carries out concrete tasks and changes." },
  { name: "controller", description: "Checks results against the requirements." },
  { name: "reviewer", description: "Assesses quality and proposes corrections." },
];

/**
 * Biblioteka ról agentów utrzymywana w pamięci, inicjowana zestawem startowym i udostępniająca
 * operacje dodawania, usuwania oraz odczytu definicji ról.
 */
class RoleLibrary {
  private readonly roles: Map<string, RoleDef>;
  /**
   * Inicjuje bibliotekę ról początkowym zestawem definicji.
   *
   * @param initial Początkowy zestaw ról; domyślnie zestaw startowy ról podstawowych.
   */
  constructor(initial: RoleDef[] = STARTER_ROLES) {
    this.roles = new Map();
    for (const role of initial) this.roles.set(role.name, role);
  }
  /**
   * Dodaje definicję roli lub zastępuje istniejącą definicję o tej samej nazwie.
   *
   * @param role Definicja roli do zapisania.
   * @remarks Metoda modyfikuje zawartość biblioteki ról.
   */
  add(role: RoleDef): void {
    this.roles.set(role.name, role);
  }
  /**
   * Usuwa definicję roli o podanej nazwie.
   *
   * @param name Nazwa roli do usunięcia.
   * @returns Wartość prawdziwa, gdy rola istniała i została usunięta; w przeciwnym razie fałszywa.
   * @remarks Metoda modyfikuje zawartość biblioteki ról.
   */
  remove(name: string): boolean {
    return this.roles.delete(name);
  }
  /**
   * Zwraca definicję roli o podanej nazwie.
   *
   * @param name Nazwa poszukiwanej roli.
   * @returns Definicja roli lub wartość undefined, gdy rola nie istnieje.
   */
  get(name: string): RoleDef | undefined {
    return this.roles.get(name);
  }
  /**
   * Sprawdza, czy biblioteka zawiera rolę o podanej nazwie.
   *
   * @param name Nazwa sprawdzanej roli.
   * @returns Wartość prawdziwa, gdy rola istnieje; w przeciwnym razie wartość fałszywa.
   */
  has(name: string): boolean {
    return this.roles.has(name);
  }
  /**
   * Zwraca listę wszystkich zarejestrowanych definicji ról.
   *
   * @returns Nowa tablica zawierająca wszystkie definicje ról w bibliotece.
   */
  list(): RoleDef[] {
    return [...this.roles.values()];
  }
}

export { RoleLibrary, STARTER_ROLES };
export type { RoleDef };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
