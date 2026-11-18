// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł biblioteki ról agentów. Odpowiada za edytowalny zbiór definicji ról wraz z zestawem
// startowym; role dodaje się, usuwa i odczytuje w trakcie pracy.

// --- Definicja roli i zestaw startowy ---
/** Definicja roli: nazwa, opis oraz opcjonalne domyślne ustawienia modelu i narzędzi. */
interface RoleDef {
  name: string;
  description: string;
  defaultModelCode?: string;
  defaultTools?: string[];
}

/** Startowy zestaw ról dostępny zanim operator doda własne. */
const STARTER_ROLES: RoleDef[] = [
  { name: "coordinator", description: "Plans the work and distributes tasks across the other agents." },
  { name: "researcher", description: "Gathers and analyses information needed for the task." },
  { name: "executor", description: "Carries out concrete tasks and changes." },
  { name: "controller", description: "Checks that results conform to the requirements." },
  { name: "reviewer", description: "Assesses quality and proposes corrections." },
];

// --- Edytowalna biblioteka ról ---
/** Biblioteka ról edytowalna w trakcie pracy; przechowuje definicje pod nazwą roli. */
class RoleLibrary {
  private readonly roles: Map<string, RoleDef>;
  /** Tworzy bibliotekę z podanego zestawu; domyślnie z zestawu startowego. */
  constructor(initial: RoleDef[] = STARTER_ROLES) {
    this.roles = new Map();
    for (const role of initial) this.roles.set(role.name, role);
  }
  /** Dodaje lub nadpisuje rolę o tej samej nazwie. */
  add(role: RoleDef): void {
    this.roles.set(role.name, role);
  }
  /** Usuwa rolę; zwraca informację, czy istniała. */
  remove(name: string): boolean {
    return this.roles.delete(name);
  }
  /** Zwraca definicję roli albo undefined, gdy nie istnieje. */
  get(name: string): RoleDef | undefined {
    return this.roles.get(name);
  }
  /** Sprawdza, czy rola o danej nazwie istnieje. */
  has(name: string): boolean {
    return this.roles.has(name);
  }
  /** Zwraca wszystkie zdefiniowane role. */
  list(): RoleDef[] {
    return [...this.roles.values()];
  }
}

export { RoleLibrary, STARTER_ROLES };
export type { RoleDef };
