// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ścieżek w stylu `os.path` Pythona. Odpowiada za normalizację ścieżki, łączenie członów oraz
// rozwijanie zmiennych i katalogu domowego tak, jak robią to hooki serwera. Rozwinięcie
// `~użytkownik` (inny użytkownik niż bieżący) zostawia ścieżkę bez zmian, bo silnik nie czyta
// bazy kont.

import type { EnvSource } from "../../config/index.ts";

// --- Normalizacja i łączenie ---
/**
 * Normalizuje ścieżkę jak `os.path.normpath`: usuwa puste człony i kropki, cofa się przy `..`,
 * zachowuje dokładnie dwa ukośniki na początku, a pusty wynik zamienia na kropkę.
 */
function normalizePath(path: string): string {
  if (path === "") return ".";
  let leading = path.startsWith("/") ? 1 : 0;
  if (leading === 1 && path.startsWith("//") && !path.startsWith("///")) leading = 2;
  const kept: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== ".." || (leading === 0 && kept.length === 0) || kept[kept.length - 1] === "..") kept.push(part);
    else if (kept.length > 0) kept.pop();
  }
  const joined = "/".repeat(leading) + kept.join("/");
  return joined || ".";
}

/** Łączy dwa człony jak `os.path.join`: bezwzględny drugi człon zastępuje pierwszy. */
function joinPath(base: string, part: string): string {
  if (part.startsWith("/")) return part;
  if (base === "" || base.endsWith("/")) return base + part;
  return base + "/" + part;
}

// --- Rozwijanie zmiennych i katalogu domowego ---
/** Wzorzec zmiennej powłoki: `$nazwa` albo `${nazwa}`, z nazwą ze znaków ASCII. */
const VARIABLE = /\$([A-Za-z0-9_]+|\{[^}]*\})/g;

/** Rozwija `$nazwa` i `${nazwa}` wartościami środowiska; nieznana zmienna zostaje w tekście. */
function expandVariables(path: string, env: EnvSource): string {
  if (!path.includes("$")) return path;
  return path.replace(VARIABLE, (match, name: string) => {
    const key = name.startsWith("{") && name.endsWith("}") ? name.slice(1, -1) : name;
    const value = env[key];
    return value === undefined ? match : value;
  });
}

/**
 * Rozwija początkowe `~` do katalogu domowego bieżącego użytkownika, jak `os.path.expanduser`;
 * postać `~użytkownik` oraz brak znanego katalogu domowego zostawiają ścieżkę bez zmian.
 */
function expandUser(path: string, home: string | undefined): string {
  if (!path.startsWith("~")) return path;
  let index = path.indexOf("/", 1);
  if (index < 0) index = path.length;
  if (index !== 1 || home === undefined) return path;
  return home.replace(/\/+$/, "") + path.slice(index) || "/";
}

export { normalizePath, joinPath, expandVariables, expandUser };
