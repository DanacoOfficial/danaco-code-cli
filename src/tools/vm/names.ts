// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pule maszyn, ich operacje, nazwy narzędzi i literały interfejsu klienta danaco-vm.

/** Pule maszyn w kolejności narzędzi. */
const POOLS = ["windows", "android", "linux", "design-studio"] as const;

type Pool = (typeof POOLS)[number];

/** Pule z ekranem (zrzut ekranu i wejście myszy, klawiatury albo dotyku). */
const GUI_POOLS: readonly Pool[] = ["windows", "android", "design-studio"];

const OPERATION_ORDER = [
  "info", "status", "start", "stop", "exec", "upload", "get", "screenshot", "input",
  "install", "run", "ui", "logcat", "sheet", "render", "preview", "profile",
] as const;

type Operation = (typeof OPERATION_ORDER)[number];

/** Operacje dostępne w każdej puli (linux bez ekranu, android z emulatorem, studio z renderem). */
const OPERATIONS: Record<Pool, readonly Operation[]> = {
  windows: ["info", "status", "start", "stop", "exec", "upload", "get", "screenshot", "input"],
  android: ["info", "status", "start", "stop", "exec", "upload", "get", "screenshot", "input", "install", "run", "ui", "logcat"],
  linux: ["info", "status", "start", "stop", "exec", "upload", "get"],
  "design-studio": ["info", "status", "start", "stop", "exec", "upload", "get", "screenshot", "input", "sheet", "render", "preview", "profile"],
};

/** Operacje zasilające panel maszyn podglądu operatora. */
const PREVIEW_OPERATIONS: readonly Operation[] = ["status", "start", "stop", "screenshot", "sheet", "preview"];

const SYSTEMS: Record<Pool, string> = {
  windows: "Windows 11",
  android: "Android 15",
  linux: "Debian 13",
  "design-studio": "design sandbox",
};

const RENDER_FORMATS = ["png", "exr", "mp4", "webm", "mov"] as const;
const RENDER_QUALITY = ["draft", "looks", "delivery"] as const;
/** Akcje wejścia VNC (windows, design-studio). */
const VNC_ACTIONS = ["move", "click", "type", "paste", "key", "pause"] as const;
const TOUCH_ACTIONS = ["tap", "swipe", "type", "key"] as const;

/** Operacje polecenia danaco-vm; literały polskie należą do interfejsu klienta. */
const CLIENT_OPERATIONS = {
  status: "stan",
  start: "start",
  stop: "stop",
  windowsExec: "ssh",
  shellExec: "shell",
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
  job: "--zadanie",
  wait: "--czekaj",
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

/** Czasownik exec w kliencie: PowerShell przez ssh dla windows, powłoka dla reszty. */
const EXEC_VERBS: Record<Pool, string> = {
  windows: CLIENT_OPERATIONS.windowsExec,
  android: CLIENT_OPERATIONS.shellExec,
  linux: CLIENT_OPERATIONS.shellExec,
  "design-studio": CLIENT_OPERATIONS.shellExec,
};

/** Nazwy publiczne profili studia i wartości `--profil` klienta. */
const STUDIO_PROFILES: Record<string, string> = {
  graphics: "grafika",
  web: "strony",
  "3d": "3d",
  animation: "animacja",
  video: "wideo",
};

/** Nazwy publiczne profili android i wartości `--profil`. */
const ANDROID_PROFILES: Record<string, string> = { phone: "telefon", tablet: "tablet" };

const POOL_SKILLS: Record<Pool, string> = {
  windows: "maszyna-windows",
  android: "android-emulator",
  linux: "maszyna-linux",
  "design-studio": "vm-design-studio",
};

const COMMON_SKILL = "maszyny-wirtualne";

/** Buduje nazwę PascalCase ze słów rozdzielonych odstępem, `_` albo `-`; fragment zaczynający się cyfrą zachowuje małe litery. */
function buildName(words: string): string {
  return words
    .trim()
    .split(/[\s_-]+/)
    .filter((part) => part.length > 0)
    .map((part) => (/^\d/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join("");
}

/** Nazwa narzędzia puli po zbudowaniu: `Vm` + pula + operacja, np. `VmDesignStudioStart`. */
function toolName(pool: Pool, operation: Operation): string {
  return buildName("Vm " + pool + " " + operation);
}

function namesOf(pool: Pool): Record<string, string> {
  const names: Record<string, string> = {};
  for (const operation of OPERATIONS[pool]) names[operation] = toolName(pool, operation);
  return names;
}

function ref(pool: Pool, operation: Operation): string {
  return "`" + toolName(pool, operation) + "`";
}

export {
  POOLS,
  GUI_POOLS,
  OPERATION_ORDER,
  OPERATIONS,
  PREVIEW_OPERATIONS,
  SYSTEMS,
  RENDER_FORMATS,
  RENDER_QUALITY,
  VNC_ACTIONS,
  TOUCH_ACTIONS,
  CLIENT_OPERATIONS,
  CLIENT_FLAGS,
  EXEC_VERBS,
  STUDIO_PROFILES,
  ANDROID_PROFILES,
  POOL_SKILLS,
  COMMON_SKILL,
  buildName,
  toolName,
  namesOf,
  ref,
};
export type { Pool, Operation };
