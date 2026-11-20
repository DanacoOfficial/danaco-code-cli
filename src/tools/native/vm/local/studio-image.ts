// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { join } from "node:path";
import { BUILD_STEP, networkRefusal, shortHash } from "./containers.ts";
import { filled } from "./settings.ts";
import { checked, ensureDirectory, runtime, StudioError } from "./studio-host.ts";
import type { StudioRun } from "./studio-host.ts";
import { COMPOSITION_WRAPPER, STUDIO_PROGRAM } from "./studio-program.ts";
import type { StudioSettings } from "./studio-settings.ts";
import { words } from "./studio-settings.ts";

function installFile(path: string, content: string): string {
  return "RUN echo " + Buffer.from(content, "utf8").toString("base64") + " | base64 -d > " + path + " && chmod 0755 " + path;
}

function imageDirectories(settings: StudioSettings): string[] {
  return [
    settings.WORK_DIR, settings.PROJECT_DIR, settings.HOME_DIR, settings.SETTINGS_DIR, settings.EXCHANGE_DIR,
    settings.RENDER_INPUT_DIR, settings.RENDER_OUTPUT_DIR, settings.RENDER_STATE_DIR, settings.RENDER_LOCK_DIR,
  ];
}

/** Plik budowy obrazu sandboxa: system bazowy, pakiety z konfiguracji, konto sesji i programy studia. */
function dockerfile(settings: StudioSettings, uid: number, gid: number): string {
  const directories = imageDirectories(settings).join(" ");
  const npm = words(settings.NPM_PACKAGES);
  const lines = [
    "FROM " + settings.BASE_IMAGE,
    "ENV DEBIAN_FRONTEND=noninteractive LANG=" + settings.LANG,
    "RUN " + filled(settings.PACKAGE_INSTALL, { packages: words(settings.PACKAGES).join(" ") }),
    ...(npm.length === 0 ? [] : ["RUN " + filled(settings.NPM_INSTALL, { packages: npm.join(" ") })]),
    "RUN mkdir -p " + directories + " && chmod 1777 " + directories + " && touch " + settings.RENDER_ORDER_FILE,
    ...(uid === 0 ? [] : ["RUN " + filled(settings.USER_SETUP, { uid, gid, home: settings.HOME_DIR })]),
    installFile(settings.PROGRAM_PATH, STUDIO_PROGRAM),
    installFile(settings.COMPOSITION_TOOL_PATH, COMPOSITION_WRAPPER),
  ];
  return lines.join("\n") + "\n";
}

/** Znacznik obrazu: nazwa z konfiguracji i skrót pliku budowy, więc zmiana pakietów albo programu daje nowy obraz. */
function imageTag(settings: StudioSettings): string {
  return settings.IMAGE + ":" + shortHash(dockerfile(settings, process.getuid?.() ?? 0, process.getgid?.() ?? 0), 12);
}

/** Obraz sandboxa: istniejący lokalnie albo zbudowany po zgodzie bramki sieci ze strumienia wejścia (bez kontekstu budowy). */
async function ensureImage(run: StudioRun): Promise<string> {
  const tag = imageTag(run.settings);
  const present = await runtime(run, ["image", "inspect", "--format", "{{.Id}}", tag]);
  if (present.exitCode === 0) return tag;
  const refused = await networkRefusal(run.local, run.settings.BASE_IMAGE);
  if (refused !== "") throw new StudioError("budowa obrazu sandboxa " + tag + " z sieci (obraz bazowy, pakiety systemu i npm) " + refused);
  const progress = run.local.call.progress;
  progress("budowa obrazu sandboxa " + tag + " (" + run.local.runtime.kind + ")");
  const context = ensureDirectory(join(run.root, "build"));
  const content = dockerfile(run.settings, process.getuid?.() ?? 0, process.getgid?.() ?? 0);
  await checked(run, ["build", "-t", tag, "-f", "-", context], "budowa obrazu sandboxa " + tag, {
    stdin: content,
    timeoutS: run.settings.BUILD_TIMEOUT_S,
    onLine: (_stream, line) => {
      if (BUILD_STEP.test(line)) progress(line.trim());
    },
  });
  return tag;
}

export { dockerfile, imageTag, ensureImage, imageDirectories };
