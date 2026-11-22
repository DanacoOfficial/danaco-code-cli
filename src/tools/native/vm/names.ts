// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: nazewnictwo i wykazy stałych pul maszyn wirtualnych.
// Odpowiedzialność: moduł definiuje zbiór pul maszyn wirtualnych, kolejność i dostępność ich
// operacji, nazwy systemów, dozwolone formaty i jakości renderowania, akcje wejściowe, mapowania
// publicznych nazw profili na nazwy wewnętrzne, katalogi skilli i katalogi pracy oraz funkcje
// pomocnicze wyznaczające pulę i budujące nazwy narzędzi.
// Zależności: moduł nie korzysta z innych modułów pakietu.

/** Zbiór pul maszyn wirtualnych rozpoznawanych przez pakiet. */
const POOLS = ["linux", "windows", "android", "design-studio"] as const;
/** Pula maszyn wirtualnych. */
type Pool = (typeof POOLS)[number];

/** Kolejność operacji w wykazie narzędzi jednej puli. */
const OPERATION_ORDER = [
  "info", "status", "start", "stop", "exec", "upload", "get", "screenshot", "input",
  "install", "run", "ui", "logcat", "sheet", "render", "preview", "profile",
] as const;
/** Operacja narzędzia puli maszyn wirtualnych. */
type Operation = (typeof OPERATION_ORDER)[number];

const BASE: readonly Operation[] = ["info", "status", "start", "stop", "exec", "upload", "get"];
const SCREEN: readonly Operation[] = ["screenshot", "input"];

/** Operacje dostępne w każdej puli; linux nie ma ekranu, android ma emulator, studio ma render. */
const OPERATIONS: Record<Pool, readonly Operation[]> = {
  linux: BASE,
  windows: [...BASE, ...SCREEN],
  android: [...BASE, ...SCREEN, "install", "run", "ui", "logcat"],
  "design-studio": [...BASE, ...SCREEN, "sheet", "render", "preview", "profile"],
};

/** Nazwa systemu operacyjnego lub środowiska udostępnianego przez każdą pulę. */
const SYSTEMS: Record<Pool, string> = { linux: "Debian 13", windows: "Windows 11", android: "Android 15", "design-studio": "sandbox projektowy" };

/** Dozwolone formaty wyniku renderowania. */
const RENDER_FORMATS = ["png", "exr", "mp4", "webm", "mov"] as const;
/** Dozwolone poziomy jakości renderowania. */
const RENDER_QUALITY = ["draft", "looks", "delivery"] as const;
/** Akcje wejściowe pulpitu obsługiwane przez pule z ekranem graficznym. */
const VNC_ACTIONS = ["move", "click", "type", "paste", "key", "pause", "key_combo", "drag", "scroll"] as const;
/** Akcje wejściowe ekranu dotykowego obsługiwane przez pulę android. */
const TOUCH_ACTIONS = ["tap", "swipe", "type", "key", "drag", "scroll"] as const;

/** Mapowanie publicznej nazwy profilu puli studia na jego nazwę wewnętrzną. */
const STUDIO_PROFILES: Record<string, string> = { graphics: "grafika", web: "strony", "3d": "3d", animation: "animacja", video: "wideo" };
/** Mapowanie publicznej nazwy profilu puli android na jego nazwę wewnętrzną. */
const ANDROID_PROFILES: Record<string, string> = { phone: "telefon", tablet: "tablet" };

/** Katalogi skilli maszyn w katalogu programów. */
const POOL_SKILLS: Record<Pool, string> = { linux: "maszyna-linux", windows: "maszyna-windows", android: "android-emulator", "design-studio": "vm-design-studio" };
/** Katalog skilla wspólnego wszystkim pulom maszyn wirtualnych. */
const COMMON_SKILL = "maszyny-wirtualne";

/** Katalog pracy maszyny, względem którego liczone są ścieżki przesyłu. */
const WORK_DIRECTORIES: Record<Pool, string> = { linux: "/home/danaco/praca", windows: "C:\\praca", android: "wejscie", "design-studio": "/praca" };

/**
 * Wyznacza pulę odpowiadającą podanej nazwie.
 *
 * @param pool Nazwa puli albo nazwa rozszerzona o przyrostek oddzielony znakiem „-”.
 * @returns Dopasowana pula albo wartość `undefined`, gdy żadna pula nie odpowiada nazwie.
 */
function environmentOf(pool: string): Pool | undefined {
  return POOLS.find((name) => pool === name || pool.startsWith(name + "-"));
}

/**
 * Składa nazwę w notacji PascalCase z ciągu słów rozdzielonych odstępami, podkreśleniami lub myślnikami.
 *
 * @param words Ciąg słów źródłowych.
 * @returns Nazwa złożona z pierwszych liter wielkich poszczególnych słów bez separatorów.
 */
function buildName(words: string): string {
  return words
    .trim()
    .split(/[\s_-]+/)
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

/**
 * Składa nazwę narzędzia puli według wzorca `Vm` + nazwa puli + nazwa operacji.
 *
 * @param pool Pula maszyn wirtualnych.
 * @param operation Operacja narzędzia.
 * @returns Nazwa narzędzia w notacji PascalCase, na przykład `VmDesignStudioStart`.
 */
function toolName(pool: Pool, operation: Operation): string {
  return buildName("Vm " + pool + " " + operation);
}

export {
  POOLS, OPERATION_ORDER, OPERATIONS, SYSTEMS, RENDER_FORMATS, RENDER_QUALITY, VNC_ACTIONS, TOUCH_ACTIONS, STUDIO_PROFILES, ANDROID_PROFILES, POOL_SKILLS,
  COMMON_SKILL, WORK_DIRECTORIES, environmentOf, buildName, toolName,
};
export type { Pool, Operation };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
