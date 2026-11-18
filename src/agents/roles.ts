// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Biblioteka ról agentów. Operator może dodawać i usuwać role w trakcie pracy, a zestaw startowy
// zapewnia, że od początku sesji dostępne są role podstawowe.

interface RoleDef {
  name: string;
  description: string;
  defaultModelCode?: string;
  defaultTools?: string[];
}

const STARTER_ROLES: RoleDef[] = [
  { name: "coordinator", description: "Plans the work and splits tasks across agents." },
  { name: "researcher", description: "Gathers and analyses information for the task." },
  { name: "executor", description: "Carries out concrete tasks and changes." },
  { name: "controller", description: "Checks results against the requirements." },
  { name: "reviewer", description: "Assesses quality and proposes corrections." },
];

class RoleLibrary {
  private readonly roles: Map<string, RoleDef>;
  constructor(initial: RoleDef[] = STARTER_ROLES) {
    this.roles = new Map();
    for (const role of initial) this.roles.set(role.name, role);
  }
  add(role: RoleDef): void {
    this.roles.set(role.name, role);
  }
  remove(name: string): boolean {
    return this.roles.delete(name);
  }
  get(name: string): RoleDef | undefined {
    return this.roles.get(name);
  }
  has(name: string): boolean {
    return this.roles.has(name);
  }
  list(): RoleDef[] {
    return [...this.roles.values()];
  }
}

export { RoleLibrary, STARTER_ROLES };
export type { RoleDef };
