// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

/** Pule maszyn w kolejności wystawiania narzędzi. */
const POOLS = ["linux", "windows", "android", "design-studio"] as const;
type Pool = (typeof POOLS)[number];

/** Kolejność operacji w wykazie narzędzi jednej puli. */
const OPERATION_ORDER = [
  "info", "status", "start", "stop", "exec", "upload", "get", "screenshot", "input",
  "install", "run", "ui", "logcat", "sheet", "render", "preview", "profile",
] as const;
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

const SYSTEMS: Record<Pool, string> = { linux: "Debian 13", windows: "Windows 11", android: "Android 15", "design-studio": "sandbox projektowy" };

const RENDER_FORMATS = ["png", "exr", "mp4", "webm", "mov"] as const;
const RENDER_QUALITY = ["draft", "looks", "delivery"] as const;
const VNC_ACTIONS = ["move", "click", "type", "paste", "key", "pause", "key_combo", "drag", "scroll"] as const;
const TOUCH_ACTIONS = ["tap", "swipe", "type", "key", "drag", "scroll"] as const;

/** Operacje klienta danaco-vm; literały należą do interfejsu klienta i nie są widoczne dla agenta. */
const CLIENT_OPERATIONS = {
  pools: "strefy",
  status: "stan",
  start: "start",
  stop: "stop",
  windowsExec: "ssh",
  unixExec: "shell",
  download: "pobierz",
  upload: "przeslij",
  install: "instaluj",
  launch: "uruchom",
  ui: "ui",
  logcat: "logcat",
  render: "renderuj",
  sheet: "arkusz",
  preview: "podglad",
  changeProfile: "zmien-profil",
  screen: "ekran",
  vnc: "vnc",
  tap: "dotknij",
  swipe: "przesun",
  type: "pisz",
  key: "klawisz",
} as const;

const CLIENT_FLAGS = {
  session: "--zadanie",
  queue: "--czekaj",
  profile: "--profil",
  project: "--projekt",
  time: "--czas",
  desktop: "--pulpit",
  target: "--do",
  replace: "--zastap",
  lines: "--linie",
  filter: "--filtr",
  list: "--lista",
  all: "--wszystkie",
  cancel: "--anuluj",
  fetch: "--pobierz",
  samples: "--probki",
  resolution: "--rozdzielczosc",
  frames: "--klatki",
  format: "--format",
  quality: "--jakosc",
  fps: "--fps",
  crf: "--crf",
  state: "--stan",
  file: "--plik",
} as const;

const EXEC_VERBS: Record<Pool, string> = {
  linux: CLIENT_OPERATIONS.unixExec,
  windows: CLIENT_OPERATIONS.windowsExec,
  android: CLIENT_OPERATIONS.unixExec,
  "design-studio": CLIENT_OPERATIONS.unixExec,
};

/** Nazwy publiczne profili sandboxa studia i wartości przekazywane klientowi. */
const STUDIO_PROFILES: Record<string, string> = { graphics: "grafika", web: "strony", "3d": "3d", animation: "animacja", video: "wideo" };
const ANDROID_PROFILES: Record<string, string> = { phone: "telefon", tablet: "tablet" };

/** Katalogi skilli maszyn w katalogu programów. */
const POOL_SKILLS: Record<Pool, string> = { linux: "maszyna-linux", windows: "maszyna-windows", android: "android-emulator", "design-studio": "vm-design-studio" };
const COMMON_SKILL = "maszyny-wirtualne";

/** Katalog pracy maszyny, względem którego liczone są ścieżki przesyłu. */
const WORK_DIRECTORIES: Record<Pool, string> = { linux: "/home/danaco/praca", windows: "C:\\praca", android: "wejscie", "design-studio": "/praca" };

function buildName(words: string): string {
  return words
    .trim()
    .split(/[\s_-]+/)
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

/** Nazwa narzędzia puli: `Vm` + pula + operacja, na przykład `VmDesignStudioStart`. */
function toolName(pool: Pool, operation: Operation): string {
  return buildName("Vm " + pool + " " + operation);
}

export {
  POOLS, OPERATION_ORDER, OPERATIONS, SYSTEMS, RENDER_FORMATS, RENDER_QUALITY, VNC_ACTIONS, TOUCH_ACTIONS, CLIENT_OPERATIONS, CLIENT_FLAGS,
  EXEC_VERBS, STUDIO_PROFILES, ANDROID_PROFILES, POOL_SKILLS, COMMON_SKILL, WORK_DIRECTORIES, buildName, toolName,
};
export type { Pool, Operation };
