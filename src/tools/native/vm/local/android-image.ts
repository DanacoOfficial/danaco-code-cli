// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { mkdirSync } from "node:fs";
import { join, posix } from "node:path";
import { AndroidError, containerRun, errorText } from "./android-device.ts";
import type { AndroidRun } from "./android-device.ts";
import type { AndroidSettings } from "./android-settings.ts";
import { BUILD_STEP, networkRefusal } from "./containers.ts";
import { argumentsOf } from "./settings.ts";
import { unixQuote } from "./ssh.ts";

/**
 * Przepis obrazu stosu android według kontenera maszyn Danaco: biblioteki emulatora bez okna, a ponadto (bo forma
 * lokalna nie ma półki programów hosta) Java, Android SDK z emulatorem i obrazem systemu oraz bundletool.
 */
function androidDockerfile(settings: AndroidSettings): string {
  const sdk = settings.CONTAINER_SDK_DIR;
  const tools = sdk + "/cmdline-tools";
  const sdkmanager = tools + "/latest/bin/sdkmanager --sdk_root=" + sdk;
  const packages = [...argumentsOf(settings.SDK_PACKAGES), settings.SYSTEM_IMAGE].map(unixQuote).join(" ");
  const bundletoolDir = posix.dirname(settings.CONTAINER_BUNDLETOOL);
  return [
    "FROM " + settings.BASE_IMAGE,
    "ARG DEBIAN_FRONTEND=noninteractive",
    "RUN apt-get update \\",
    " && apt-get install -y --no-install-recommends " + [...argumentsOf(settings.SYSTEM_PACKAGES), ...argumentsOf(settings.JAVA_PACKAGE)].join(" ") + " \\",
    " && rm -rf /var/lib/apt/lists/*",
    "ENV ANDROID_SDK_ROOT=" + sdk + " ANDROID_HOME=" + sdk,
    "RUN mkdir -p " + tools + " \\",
    " && curl -fsSL -o /tmp/cmdline-tools.zip " + unixQuote(settings.CMDLINE_TOOLS_URL) + " \\",
    " && unzip -q /tmp/cmdline-tools.zip -d " + tools + " \\",
    " && mv " + tools + "/cmdline-tools " + tools + "/latest \\",
    " && rm /tmp/cmdline-tools.zip",
    "RUN yes | " + sdkmanager + " --licenses >/dev/null \\",
    " && " + sdkmanager + " " + packages,
    "RUN mkdir -p " + bundletoolDir + " \\",
    " && curl -fsSL -o " + settings.CONTAINER_BUNDLETOOL + " " + unixQuote(settings.BUNDLETOOL_URL),
    "RUN chmod -R a+rX " + sdk + " " + bundletoolDir,
    'LABEL org.opencontainers.image.title="danaco-vm-local-android" org.opencontainers.image.description="Emulator Androida bez okna formy lokalnej maszyn Danaco"',
    "",
  ].join("\n");
}

/** Buduje obraz stosu po zgodzie bramki sieci, gdy środowisko kontenerów go nie zna; przepis idzie na wejście `build -f -`. */
async function ensureImage(run: AndroidRun): Promise<boolean> {
  const settings = run.settings;
  const present = await containerRun(run, ["image", "inspect", settings.IMAGE], settings.STEP_TIMEOUT_S);
  if (present.exitCode === 0) return false;
  const refused = await networkRefusal(run.local, [settings.BASE_IMAGE, settings.CMDLINE_TOOLS_URL, settings.BUNDLETOOL_URL].join(" "));
  if (refused !== "") throw new AndroidError("budowa obrazu " + settings.IMAGE + " z sieci " + refused);
  const call = run.local.call;
  call.progress("Budowa obrazu " + settings.IMAGE + " (jednorazowo: Android SDK, emulator, obraz systemu, Java, bundletool)");
  const context = join(run.local.stateDir, "image-context");
  mkdirSync(context, { recursive: true });
  const onLine = (_stream: "stdout" | "stderr", line: string): void => {
    if (BUILD_STEP.test(line)) call.progress("obraz android: " + line.trim());
  };
  const built = await containerRun(run, ["build", "-t", settings.IMAGE, "-f", "-", context], settings.BUILD_TIMEOUT_S, { stdin: androidDockerfile(settings), onLine });
  if (built.exitCode !== 0) throw new AndroidError("budowa obrazu " + settings.IMAGE + " nie powiodła się: " + errorText(run, built.stdout + "\n" + built.stderr));
  return true;
}

export { androidDockerfile, ensureImage };
