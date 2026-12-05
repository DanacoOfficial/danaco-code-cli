// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/android-image.ts
// Responsibility:   Moduł android-image.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/android-image — budowa obrazu kontenera stosu Android.
 *
 * Odpowiedzialność: moduł składa przepis obrazu kontenera stosu Android, obejmujący biblioteki emulatora
 * bez okna, środowisko Java, pakiety zestawu narzędzi oraz narzędzie pakietów, a następnie buduje ten
 * obraz w środowisku kontenerów, gdy nie jest on jeszcze dostępny.
 *
 * Zależności: moduł korzysta z operacji systemu plików i ścieżek, z modułu urządzenia Android, z konfiguracji
 * puli Android, z modułu kontenerów oraz z funkcji konfiguracji i cytowania powłoki.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { mkdirSync } from "node:fs";
import { join, posix } from "node:path";
import { AndroidError, containerRun, errorText } from "./android-device.ts";
import type { AndroidRun } from "./android-device.ts";
import type { AndroidSettings } from "./android-settings.ts";
import { BUILD_STEP, networkRefusal } from "./containers.ts";
import { argumentsOf } from "./settings.ts";
import { unixQuote } from "./access.ts";

/**
 * Składa przepis obrazu kontenera stosu Android, obejmujący biblioteki emulatora bez okna oraz — ponieważ
 * pula lokalna nie korzysta z zasobu programów hosta — środowisko Java, zestaw narzędzi z emulatorem i obrazem
 * systemu oraz narzędzie pakietów.
 *
 * @param settings Konfiguracja puli Android wskazująca obraz bazowy, katalogi, pakiety oraz adresy pobrania.
 * @returns Treść przepisu obrazu kontenera w formacie tekstowym.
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

/**
 * Zapewnia obecność obrazu kontenera stosu Android, budując go po udzieleniu uprawnienia dostępu do sieci,
 * gdy środowisko kontenerów go nie zawiera; przepis obrazu jest przekazywany na wejście budowy.
 *
 * @param run Kontekst uruchomienia Android dostarczający konfigurację, środowisko kontenerów oraz kanał postępu.
 * @returns Prawda, gdy obraz został zbudowany; fałsz, gdy był już dostępny.
 * @throws AndroidError, gdy dostęp do sieci zostanie odrzucony albo budowa obrazu nie powiedzie się.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
