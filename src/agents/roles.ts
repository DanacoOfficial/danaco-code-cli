// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł agents/roles.
//
// Odpowiedzialność: moduł udostępnia bibliotekę ról agentów wraz z zestawem startowym ról
// podstawowych oraz operacjami dodawania, usuwania i odczytu definicji ról w trakcie pracy.
//
// Zależności: brak zależności zewnętrznych.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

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

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
